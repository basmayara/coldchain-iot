"""REST API views (Django REST Framework + SimpleJWT)."""
from django.contrib.auth import get_user_model
from django.db.models import Q
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.views import TokenObtainPairView

from . import analytics
from .filters import (
    ConnectivityLogFilter,
    DeviceFilter,
    IncidentFilter,
    MeasurementFilter,
    ResourceFilter,
)
from .models import (
    ConnectivityLog,
    Device,
    DeviceAssignment,
    Incident,
    IncidentStatus,
    Measurement,
    Resource,
)
from .permissions import (
    IsAdmin,
    IsSupervisorOrAdmin,
    ReadOnlyOrAdmin,
    ReadOnlyOrSupervisor,
    is_admin,
    visible_devices,
)
from .serializers import (
    ConnectivityLogSerializer,
    DeviceAssignmentSerializer,
    DeviceSerializer,
    IncidentActionSerializer,
    IncidentSerializer,
    LedCommandSerializer,
    MeasurementSerializer,
    ResourceSerializer,
    RoleTokenObtainPairSerializer,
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


# --- Auth -----------------------------------------------------------------------

class LoginView(TokenObtainPairView):
    serializer_class = RoleTokenObtainPairSerializer
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"


class MeView(APIView):
    def get(self, request):
        return Response(UserSerializer(request.user).data)


class HealthView(APIView):
    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response({"status": "ok", "time": timezone.now()})


# --- Devices --------------------------------------------------------------------

class DeviceViewSet(viewsets.ModelViewSet):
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
        return Response({"topic": topic, "payload": payload, "led_state": device.led_state})

    @action(detail=True, methods=["patch"], permission_classes=[IsSupervisorOrAdmin])
    def thresholds(self, request, pk=None):
        """Supervisors may tune thresholds of devices assigned to them."""
        device = self.get_object()
        allowed = {"temp_min", "temp_max", "humidity_min", "humidity_max"}
        data = {k: v for k, v in request.data.items() if k in allowed}
        serializer = DeviceSerializer(device, data=data, partial=True, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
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


class DeviceAssignmentViewSet(viewsets.ModelViewSet):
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
        ).select_related("device", "acknowledged_by__profile", "resolved_by__profile")

    @action(detail=True, methods=["post"])
    def acknowledge(self, request, pk=None):
        incident = self.get_object()
        if incident.status != IncidentStatus.OPEN:
            return Response({"detail": "Only open incidents can be acknowledged."}, status=400)
        body = IncidentActionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        incident.status = IncidentStatus.ACKNOWLEDGED
        incident.acknowledged_at = timezone.now()
        incident.acknowledged_by = request.user
        if body.validated_data.get("comment"):
            incident.comment = body.validated_data["comment"]
        incident.save()
        return Response(IncidentSerializer(incident).data)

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
        return Response(IncidentSerializer(incident).data)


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


# --- Users & resources ----------------------------------------------------------

class UserViewSet(viewsets.ModelViewSet):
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


class ResourceViewSet(viewsets.ModelViewSet):
    serializer_class = ResourceSerializer
    permission_classes = [ReadOnlyOrSupervisor]
    filterset_class = ResourceFilter
    search_fields = ["name", "location", "description"]

    def get_queryset(self):
        qs = Resource.objects.select_related("device")
        if is_admin(self.request.user):
            return qs
        return qs.filter(Q(device__isnull=True) | Q(device__in=visible_devices(self.request.user)))

    def perform_create(self, serializer):
        self._check_device(serializer.validated_data.get("device"))
        serializer.save()

    def perform_update(self, serializer):
        self._check_device(serializer.validated_data.get("device"))
        serializer.save()

    def _check_device(self, device):
        if device and not visible_devices(self.request.user).filter(pk=device.pk).exists():
            raise ValidationError({"device": "You can only link devices assigned to you."})
