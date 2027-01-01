"""REST API views (Django REST Framework + SimpleJWT)."""
import csv
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import Count, ProtectedError, Q
from django.http import StreamingHttpResponse
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.views import TokenObtainPairView

from . import alerts, analytics
from .filters import (
    ConnectivityLogFilter,
    DeviceFilter,
    IncidentFilter,
    MeasurementFilter,
    NotificationFilter,
    ResourceFilter,
)
from .models import (
    Agency,
    AuditLog,
    Cause,
    City,
    ConnectivityLog,
    Device,
    DeviceAssignment,
    Diagnosis,
    EscalationSettings,
    Incident,
    IncidentStatus,
    Measurement,
    Notification,
    Resource,
)
from .notifications import call_telegram, is_configured
from .permissions import (
    IsAdmin,
    IsSupervisorOrAdmin,
    ReadOnlyOrAdmin,
    ReadOnlyOrSupervisor,
    is_admin,
    visible_devices,
)
from .serializers import (
    AgencySerializer,
    AssignIncidentSerializer,
    AuditLogSerializer,
    CitySerializer,
    ConnectivityLogSerializer,
    DeviceAssignmentSerializer,
    DeviceSerializer,
    DiagnosisFeedbackSerializer,
    EscalationSettingsSerializer,
    IncidentActionSerializer,
    IncidentEventSerializer,
    IncidentMessageSerializer,
    IncidentSerializer,
    LedCommandSerializer,
    MeasurementSerializer,
    NotificationSerializer,
    ResourceSerializer,
    RoleTokenObtainPairSerializer,
    UserBriefSerializer,
    UserSerializer,
)
from .services import ControlError, publish_led_command

User = get_user_model()


def _hours_param(request, default=24):
    try:
        hours = int(request.query_params.get("hours", default))
    except (TypeError, ValueError):
        raise ValidationError({"hours": "Must be an integer."})
    if not 1 <= hours <= 24 * 90:
        raise ValidationError({"hours": "Must be between 1 and 2160."})
    return hours


MAX_EXPORT_ROWS = 50_000


class _Echo:
    def write(self, value):
        return value


def _csv_cell(value):
    """Spreadsheets run text that starts like a formula, so neutralise it."""
    if isinstance(value, str) and value[:1] in "=+-@\t\r" and value:
        return "'" + value
    return "" if value is None else value


def csv_response(filename, header, rows):
    writer = csv.writer(_Echo())
    lines = (writer.writerow([_csv_cell(v) for v in row]) for row in _chain(header, rows))
    response = StreamingHttpResponse(lines, content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    return response


def _chain(header, rows):
    yield header
    yield from rows


def audit(request, action, target):
    AuditLog.objects.create(actor=request.user, action=action, target=str(target)[:200])


class AuditedMixin:
    """Keep a record of who created, changed or deleted configuration."""

    audit_name = ""

    def perform_create(self, serializer):
        audit(self.request, f"Created {self.audit_name}", serializer.save())

    def perform_update(self, serializer):
        audit(self.request, f"Changed {self.audit_name}", serializer.save())

    def perform_destroy(self, instance):
        target = str(instance)
        instance.delete()
        audit(self.request, f"Deleted {self.audit_name}", target)


# --- Auth -----------------------------------------------------------------------

class LoginView(TokenObtainPairView):
    serializer_class = RoleTokenObtainPairSerializer
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"


class MeView(APIView):
    def get(self, request):
        return Response(UserSerializer(request.user).data)


class ChangePasswordView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "password"

    def post(self, request):
        if not request.user.check_password(str(request.data.get("current_password", ""))):
            raise ValidationError({"current_password": "This is not your current password."})
        new = str(request.data.get("new_password", ""))
        try:
            validate_password(new, request.user)
        except DjangoValidationError as exc:
            raise ValidationError({"new_password": exc.messages})
        request.user.set_password(new)
        request.user.save(update_fields=["password"])
        return Response({"detail": "Password changed."})


class HealthView(APIView):
    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response({"status": "ok", "time": timezone.now()})


# --- Devices --------------------------------------------------------------------

class DeviceViewSet(AuditedMixin, viewsets.ModelViewSet):
    audit_name = "device"
    serializer_class = DeviceSerializer
    permission_classes = [ReadOnlyOrAdmin]
    filterset_class = DeviceFilter
    search_fields = ["name", "uid", "location"]
    ordering_fields = ["name", "uid", "last_seen_at", "created_at"]

    def get_queryset(self):
        return visible_devices(self.request.user).prefetch_related("assignments__user__profile")

    @action(detail=True, methods=["post"], permission_classes=[IsSupervisorOrAdmin])
    def led(self, request, pk=None):
        """Publish an LED command (on/off/toggle) to the device control topic."""
        device = self.get_object()
        serializer = LedCommandSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            topic, payload = publish_led_command(device, serializer.validated_data["state"], request.user)
        except ControlError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        audit(request, f"LED {payload['led']}", device)
        return Response({"topic": topic, "payload": payload, "led_state": device.led_state})

    @action(detail=True, methods=["patch"], permission_classes=[IsSupervisorOrAdmin])
    def thresholds(self, request, pk=None):
        """Supervisors may tune thresholds of devices assigned to them."""
        device = self.get_object()
        allowed = {"temp_min", "temp_max", "humidity_min", "humidity_max"}
        data = {k: v for k, v in request.data.items() if k in allowed}
        serializer = DeviceSerializer(device, data=data, partial=True, context={"request": request})
        serializer.is_valid(raise_exception=True)
        audit(request, "Changed limits", serializer.save())
        return Response(serializer.data)

    @action(detail=True, methods=["get"])
    def measurements(self, request, pk=None):
        device = self.get_object()
        try:
            limit = max(1, min(int(request.query_params.get("limit", 100)), 1000))
        except ValueError:
            raise ValidationError({"limit": "Must be an integer."})
        rows = device.measurements.order_by("-recorded_at", "-id")[:limit]
        return Response(MeasurementSerializer(rows, many=True).data)


class DeviceAssignmentViewSet(AuditedMixin, viewsets.ModelViewSet):
    audit_name = "assignment"
    serializer_class = DeviceAssignmentSerializer
    filterset_fields = ["device", "user", "role"]

    def get_permissions(self):
        if self.request.method in permissions.SAFE_METHODS:
            return [IsSupervisorOrAdmin()]
        return [IsAdmin()]

    def get_queryset(self):
        qs = DeviceAssignment.objects.select_related("device", "user__profile")
        if is_admin(self.request.user):
            return qs
        return qs.filter(device__in=visible_devices(self.request.user))


# --- Data -----------------------------------------------------------------------

class MeasurementViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = MeasurementSerializer
    filterset_class = MeasurementFilter
    ordering_fields = ["recorded_at", "temperature", "humidity"]

    def get_queryset(self):
        return Measurement.objects.filter(
            device__in=visible_devices(self.request.user)
        ).select_related("device")

    @action(detail=False, methods=["get"])
    def export(self, request):
        rows = self.filter_queryset(self.get_queryset())[:MAX_EXPORT_ROWS]
        return csv_response(
            "measurements.csv",
            ["recorded_at", "received_at", "device", "uid", "temperature_c", "humidity_percent"],
            ([m.recorded_at.isoformat(), m.received_at.isoformat(), m.device.name, m.device.uid,
              m.temperature, m.humidity] for m in rows.iterator()),
        )


class ConnectivityLogViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = ConnectivityLogSerializer
    filterset_class = ConnectivityLogFilter

    def get_queryset(self):
        return ConnectivityLog.objects.filter(
            device__in=visible_devices(self.request.user)
        ).select_related("device")


class IncidentViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = IncidentSerializer
    filterset_class = IncidentFilter
    ordering_fields = ["opened_at", "resolved_at", "status"]
    search_fields = ["device__name", "device__uid", "message"]

    def get_queryset(self):
        return Incident.objects.filter(
            device__in=visible_devices(self.request.user)
        ).select_related(
            "device", "acknowledged_by__profile", "resolved_by__profile", "assigned_to__profile",
            "diagnosis__feedback_by__profile",
        ).annotate(message_count=Count("messages")).order_by("-opened_at", "-id")

    def _fresh(self, incident):
        return Response(IncidentSerializer(self.get_queryset().get(pk=incident.pk)).data)

    @action(detail=True, methods=["post"])
    def acknowledge(self, request, pk=None):
        """Mark the alert as seen. Writing in the discussion is a separate action."""
        incident = self.get_object()
        now = timezone.now()
        seen = Incident.objects.filter(pk=incident.pk, status=IncidentStatus.OPEN).update(
            status=IncidentStatus.ACKNOWLEDGED, acknowledged_at=now, acknowledged_by=request.user
        )
        if not seen:
            return Response({"detail": "This alert was already seen."}, status=400)
        alerts.record_event(incident, "seen", "Alert seen.", actor=request.user, at=now)
        Notification.objects.filter(user=request.user, incident=incident, read_at=None).update(read_at=now)
        return self._fresh(incident)

    @action(detail=True, methods=["post"])
    def start(self, request, pk=None):
        """Someone started the corrective work."""
        incident = self.get_object()
        if incident.status != IncidentStatus.ACKNOWLEDGED:
            return Response({"detail": "Mark the alert as seen before starting work."}, status=400)
        if not Incident.objects.filter(pk=incident.pk, work_started_at=None).update(work_started_at=timezone.now()):
            return Response({"detail": "Work has already started."}, status=400)
        alerts.record_event(incident, "started", "Corrective work started.", actor=request.user)
        return self._fresh(incident)

    @action(detail=True, methods=["get"], permission_classes=[IsSupervisorOrAdmin])
    def assignees(self, request, pk=None):
        """People who can take this incident."""
        people = User.objects.filter(is_active=True).filter(
            Q(device_assignments__device=self.get_object().device) | Q(profile__role="admin")
        ).distinct().select_related("profile").order_by("username")
        return Response(UserBriefSerializer(people, many=True).data)

    @action(detail=True, methods=["post"], permission_classes=[IsSupervisorOrAdmin])
    def assign(self, request, pk=None):
        incident = self.get_object()
        if incident.status == IncidentStatus.RESOLVED:
            return Response({"detail": "Incident already resolved."}, status=400)
        body = AssignIncidentSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        user = body.validated_data["user"]
        if not visible_devices(user).filter(pk=incident.device_id).exists():
            raise ValidationError({"user": "This person is not assigned to the device."})
        Incident.objects.filter(pk=incident.pk).update(assigned_to=user)
        alerts.record_event(incident, "assigned", f"Assigned to {user.username}.", actor=request.user)
        alerts.notify([user], f"{incident.reference}: assigned to you", incident.message, incident, "critical")
        return self._fresh(incident)

    @action(detail=True, methods=["post"], permission_classes=[IsSupervisorOrAdmin])
    def resolve(self, request, pk=None):
        incident = self.get_object()
        if incident.status == IncidentStatus.RESOLVED:
            return Response({"detail": "Incident already resolved."}, status=400)
        body = IncidentActionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        analytics._resolve(
            incident, timezone.now(), auto=False, user=request.user,
            comment=body.validated_data.get("comment", ""),
        )
        return self._fresh(incident)

    @action(detail=True, methods=["get", "post"])
    def messages(self, request, pk=None):
        """The discussion about this incident."""
        incident = self.get_object()
        if request.method == "POST":
            body = IncidentMessageSerializer(data=request.data)
            body.is_valid(raise_exception=True)
            message = body.save(incident=incident, author=request.user)
            others = User.objects.filter(is_active=True).filter(
                Q(pk__in=incident.messages.values("author")) | Q(pk=incident.assigned_to_id)
                | Q(pk=incident.acknowledged_by_id)
            ).exclude(pk=request.user.pk).distinct()
            alerts.notify(others, f"{incident.reference}: message from {request.user.username}", message.body[:500], incident)
            return Response(IncidentMessageSerializer(message).data, status=201)
        rows = incident.messages.select_related("author__profile")
        return Response(IncidentMessageSerializer(rows, many=True).data)

    @action(detail=True, methods=["get"])
    def timeline(self, request, pk=None):
        rows = self.get_object().events.select_related("actor__profile")
        return Response(IncidentEventSerializer(rows, many=True).data)

    @action(detail=True, methods=["get"])
    def readings(self, request, pk=None):
        """Readings from 30 minutes before the alert until it closed (latest 500)."""
        incident = self.get_object()
        rows = incident.device.measurements.filter(
            recorded_at__gte=incident.opened_at - timedelta(minutes=30),
            recorded_at__lte=incident.resolved_at or timezone.now(),
        ).order_by("-recorded_at", "-id")[:500]
        return Response(MeasurementSerializer(rows, many=True).data)

    @action(detail=True, methods=["post"])
    def diagnosis(self, request, pk=None):
        """Confirm or correct the Incident Doctor; the answer trains it."""
        incident = self.get_object()
        body = DiagnosisFeedbackSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        cause = Cause(body.validated_data["cause"])
        diagnosis = Diagnosis.objects.filter(incident=incident).first()
        if not diagnosis:
            return Response({"detail": "There is no diagnosis for this incident."}, status=400)
        diagnosis.feedback_cause = cause
        diagnosis.feedback_by = request.user
        diagnosis.feedback_at = timezone.now()
        diagnosis.save(update_fields=["feedback_cause", "feedback_by", "feedback_at"])
        verb = "confirmed" if cause == diagnosis.cause else "corrected to"
        alerts.record_event(incident, "feedback", f"Cause {verb}: {cause.label}", actor=request.user)
        return self._fresh(incident)

    @action(detail=False, methods=["get"])
    def export(self, request):
        rows = self.filter_queryset(self.get_queryset())[:MAX_EXPORT_ROWS]

        def line(i):
            diagnosis = getattr(i, "diagnosis", None)
            cause = Cause(diagnosis.feedback_cause or diagnosis.cause).label if diagnosis else ""
            return [
                i.reference, i.device.name, i.get_kind_display(), i.severity, i.get_status_display(),
                i.threshold, i.peak_value, i.opened_at.isoformat(),
                i.acknowledged_at.isoformat() if i.acknowledged_at else "",
                i.acknowledged_by.username if i.acknowledged_by else "",
                i.resolved_at.isoformat() if i.resolved_at else "", cause, i.comment,
            ]

        return csv_response(
            "incidents.csv",
            ["incident", "device", "type", "severity", "status", "limit", "peak", "opened_at",
             "seen_at", "seen_by", "resolved_at", "cause", "resolution_note"],
            (line(i) for i in rows),
        )


class NotificationViewSet(viewsets.ReadOnlyModelViewSet):
    """The signed-in person's own alerts."""

    serializer_class = NotificationSerializer
    filterset_class = NotificationFilter

    def get_queryset(self):
        return Notification.objects.filter(user=self.request.user).select_related("incident")

    @action(detail=False, methods=["get"])
    def unread(self, request):
        return Response({"count": self.get_queryset().filter(read_at=None).count()})

    @action(detail=True, methods=["post"])
    def read(self, request, pk=None):
        notification = self.get_object()
        if not notification.read_at:
            notification.read_at = timezone.now()
            notification.save(update_fields=["read_at"])
        return Response(NotificationSerializer(notification).data)

    @action(detail=False, methods=["post"], url_path="read-all")
    def read_all(self, request):
        return Response({"read": self.get_queryset().filter(read_at=None).update(read_at=timezone.now())})


# --- Settings ---------------------------------------------------------------------

class EscalationSettingsView(APIView):
    permission_classes = [ReadOnlyOrAdmin]

    def get(self, request):
        return Response(EscalationSettingsSerializer(EscalationSettings.load()).data)

    def put(self, request):
        serializer = EscalationSettingsSerializer(EscalationSettings.load(), data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        audit(request, "Changed", "alert delays")
        return Response(serializer.data)


class TelegramView(APIView):
    permission_classes = [IsAdmin]

    def get(self, request):
        last = Incident.objects.filter(last_telegram_alert_at__isnull=False).order_by("-last_telegram_alert_at").first()
        return Response({
            "configured": is_configured(),
            "last_attempt_at": last.last_telegram_alert_at if last else None,
        })

    def post(self, request):
        """Send a test message and report exactly what Telegram answered."""
        if not is_configured():
            return Response({"detail": "Telegram is not set up yet. Fill in the two Telegram lines in .env."}, status=400)
        _, error = call_telegram("sendMessage", {
            "chat_id": settings.TELEGRAM_CHAT_ID, "text": "✅ Cold chain alerts are connected.",
        })
        if error:
            return Response({"detail": error}, status=status.HTTP_502_BAD_GATEWAY)
        return Response({"detail": "Test message sent. Check Telegram."})


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = AuditLogSerializer
    permission_classes = [IsAdmin]
    search_fields = ["actor__username", "action", "target"]
    queryset = AuditLog.objects.select_related("actor")


# --- Statistics -------------------------------------------------------------------

class _StatsBase(APIView):
    def devices(self, request):
        qs = visible_devices(request.user)
        device_id = request.query_params.get("device")
        if device_id:
            qs = qs.filter(pk=device_id)
        return qs


class StatisticsOverviewView(_StatsBase):
    def get(self, request):
        return Response(analytics.overview(self.devices(request), hours=_hours_param(request)))


class StatisticsDevicesView(_StatsBase):
    def get(self, request):
        return Response(analytics.per_device(self.devices(request), hours=_hours_param(request)))


class StatisticsTimeseriesView(_StatsBase):
    def get(self, request):
        return Response(analytics.timeseries(self.devices(request), hours=_hours_param(request)))


class StatisticsReportView(_StatsBase):
    def get(self, request):
        return Response(analytics.report(self.devices(request), hours=_hours_param(request, default=24 * 7)))


# --- Users & resources ----------------------------------------------------------

class UserViewSet(AuditedMixin, viewsets.ModelViewSet):
    audit_name = "user"
    serializer_class = UserSerializer
    permission_classes = [IsAdmin]
    search_fields = ["username", "first_name", "last_name"]
    filterset_fields = ["is_active", "profile__role"]
    ordering_fields = ["username", "date_joined"]

    def get_queryset(self):
        return User.objects.select_related("profile").order_by("username")

    def destroy(self, request, *args, **kwargs):
        if self.get_object() == request.user:
            return Response({"detail": "You cannot delete your own account."}, status=400)
        return super().destroy(request, *args, **kwargs)


class _SiteViewSet(AuditedMixin, viewsets.ModelViewSet):
    permission_classes = [ReadOnlyOrAdmin]
    search_fields = ["name", "code"]

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response({"detail": "Delete or move its agencies first."}, status=400)


class CityViewSet(_SiteViewSet):
    audit_name = "city"
    serializer_class = CitySerializer
    queryset = City.objects.annotate(agency_count=Count("agencies"))


class AgencyViewSet(_SiteViewSet):
    audit_name = "agency"
    serializer_class = AgencySerializer
    filterset_fields = ["city"]
    queryset = Agency.objects.select_related("city")


class ResourceViewSet(AuditedMixin, viewsets.ModelViewSet):
    audit_name = "room"
    serializer_class = ResourceSerializer
    permission_classes = [ReadOnlyOrSupervisor]
    filterset_class = ResourceFilter
    search_fields = ["name", "location", "description"]

    def get_queryset(self):
        qs = Resource.objects.select_related("device", "agency__city")
        if is_admin(self.request.user):
            return qs
        return qs.filter(Q(device__isnull=True) | Q(device__in=visible_devices(self.request.user)))

    def perform_create(self, serializer):
        self._check_device(serializer.validated_data.get("device"))
        super().perform_create(serializer)

    def perform_update(self, serializer):
        self._check_device(serializer.validated_data.get("device"))
        super().perform_update(serializer)

    def _check_device(self, device):
        if device and not visible_devices(self.request.user).filter(pk=device.pk).exists():
            raise ValidationError({"device": "You can only link devices assigned to you."})
