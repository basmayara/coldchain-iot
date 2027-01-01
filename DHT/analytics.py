"""Threshold analysis, hysteresis based recovery, offline detection and statistics."""
import logging
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Avg, Count, F, Max, Min, Q
from django.db.models.functions import TruncDate, TruncHour
from django.utils import timezone

from . import alerts, doctor
from .models import (
    Cause,
    ConnectivityLog,
    ConnectivityStatus,
    Device,
    Incident,
    IncidentKind,
    IncidentStatus,
    Measurement,
)
from .anomaly_detection import detect_anomalies
from .notifications import send_telegram_incident_alert

logger = logging.getLogger(__name__)

# metric -> (value attr, min attr, max attr, low kind, high kind, hysteresis setting, unit)
METRICS = (
    ("temperature", "temp_min", "temp_max", IncidentKind.TEMP_LOW, IncidentKind.TEMP_HIGH,
     "INCIDENT_HYSTERESIS_TEMPERATURE", "°C"),
    ("humidity", "humidity_min", "humidity_max", IncidentKind.HUMIDITY_LOW, IncidentKind.HUMIDITY_HIGH,
     "INCIDENT_HYSTERESIS_HUMIDITY", "%"),
)

def active_incidents(device):
    return Incident.objects.filter(device=device).exclude(status=IncidentStatus.RESOLVED)


def _open_incident(device, kind, value, threshold, when, message, notify=True):
    existing = active_incidents(device).filter(kind=kind).first()
    if existing:
        return existing, False
    try:
        with transaction.atomic():
            incident = Incident.objects.create(
                device=device, kind=kind, threshold=threshold, first_value=value,
                peak_value=value, last_value=value, opened_at=when, message=message,
            )
    except IntegrityError:  # opened concurrently by another worker
        return active_incidents(device).filter(kind=kind).first(), False
    logger.warning("Incident opened: %s", incident)
    incident.diagnosis = doctor.safe_diagnose(incident, when)
    alerts.incident_opened(incident, notify)
    if notify:
        send_telegram_incident_alert(incident)
    return incident, True


def _resolve(incident, when, auto=True, user=None, comment="", notify=True):
    incident.status = IncidentStatus.RESOLVED
    incident.resolved_at = when
    incident.auto_resolved = auto
    incident.resolved_by = user
    if comment:
        incident.comment = comment
    # Only these fields: a worker may mark the incident as seen at the same moment.
    incident.save(update_fields=[
        "status", "resolved_at", "auto_resolved", "resolved_by", "comment", "last_value",
    ])
    alerts.incident_resolved(incident, notify)
    logger.info("Incident resolved: %s", incident)
    return incident


def evaluate_measurement(measurement, notify=True):
    """
    Open incidents on threshold breaches and auto-resolve them with hysteresis.

    A high incident is resolved only once value <= max - hysteresis; a low
    incident only once value >= min + hysteresis. Values inside the hysteresis
    band keep the incident open, which avoids flapping around the threshold.
    `notify=False` records incidents without alerting anyone (historical data).
    Returns a dict {"opened": [...], "resolved": [...]}.
    """
    device = measurement.device
    when = measurement.recorded_at
    opened, resolved = [], []
    active = {i.kind: i for i in active_incidents(device)}

    for attr, min_attr, max_attr, low_kind, high_kind, hyst_setting, unit in METRICS:
        value = getattr(measurement, attr)
        low, high = getattr(device, min_attr), getattr(device, max_attr)
        hysteresis = abs(getattr(settings, hyst_setting))

        # Recovery / update of existing incidents
        for kind, recovered in (
            (high_kind, value <= high - hysteresis),
            (low_kind, value >= low + hysteresis),
        ):
            incident = active.get(kind)
            if not incident:
                continue
            if recovered:
                incident.last_value = value
                resolved.append(_resolve(incident, when, notify=notify))
            else:
                incident.last_value = value
                peak = value if incident.peak_value is None else incident.peak_value
                incident.peak_value = max(peak, value) if kind == high_kind else min(peak, value)
                incident.save(update_fields=["last_value", "peak_value"])
                if when - incident.opened_at <= timedelta(minutes=doctor.REFRESH_MINUTES):
                    doctor.safe_diagnose(incident, when)

        # New breaches
        if value > high and high_kind not in active:
            incident, created = _open_incident(
                device, high_kind, value, high, when,
                f"{attr.capitalize()} {value:.1f}{unit} above max {high:.1f}{unit}", notify,
            )
            if created:
                opened.append(incident)
        elif value < low and low_kind not in active:
            incident, created = _open_incident(
                device, low_kind, value, low, when,
                f"{attr.capitalize()} {value:.1f}{unit} below min {low:.1f}{unit}", notify,
            )
            if created:
                opened.append(incident)

    anomaly_result = _evaluate_anomalies(measurement, notify)
    opened.extend(anomaly_result["opened"])
    resolved.extend(anomaly_result["resolved"])
    return {"opened": opened, "resolved": resolved}


def _evaluate_anomalies(measurement, notify=True):
    """Open or recover anomaly incidents from signals returned by the detector."""
    device = measurement.device
    opened, resolved = [], []
    for signal in detect_anomalies(measurement):
        incident = active_incidents(device).filter(kind=signal.kind).first()

        if incident:
            if signal.recovered:
                resolved.append(_resolve(incident, measurement.recorded_at, notify=notify))
                continue
            incident.last_value = signal.value
            if (
                incident.peak_value is None
                or abs(signal.value - signal.baseline) > abs(incident.peak_value - signal.baseline)
            ):
                incident.peak_value = signal.value
            incident.save(update_fields=["last_value", "peak_value"])
            continue

        if not signal.confirmed:
            continue

        boundary = (
            signal.baseline + signal.deviation_limit
            if signal.value > signal.baseline
            else signal.baseline - signal.deviation_limit
        )
        message = (
            f"{signal.metric.capitalize()} {signal.value:.1f}{signal.unit} is unusual; "
            f"baseline {signal.baseline:.1f}{signal.unit}, expected deviation at most "
            f"{signal.deviation_limit:.1f}{signal.unit}"
        )
        new_incident, created = _open_incident(
            device, signal.kind, signal.value, boundary, measurement.recorded_at, message, notify,
        )
        if created:
            opened.append(new_incident)

    return {"opened": opened, "resolved": resolved}


def resolve_offline_incident(device, when):
    for incident in active_incidents(device).filter(kind=IncidentKind.OFFLINE):
        _resolve(incident, when)


def send_due_incident_reminders(now=None):
    """Remind Telegram at the configured interval until someone marks the incident as seen."""
    if not settings.TELEGRAM_BOT_TOKEN or not settings.TELEGRAM_CHAT_ID:
        return []

    now = now or timezone.now()
    cutoff = now - timedelta(seconds=settings.TELEGRAM_ALERT_REPEAT_SECONDS)
    due = (
        Incident.objects.filter(status=IncidentStatus.OPEN)
        .filter(Q(last_telegram_alert_at__isnull=True) | Q(last_telegram_alert_at__lte=cutoff))
        .select_related("device")
    )
    sent = []
    for incident in due:
        incident.last_telegram_alert_at = now
        incident.save(update_fields=["last_telegram_alert_at"])
        if send_telegram_incident_alert(incident, reminder=True):
            sent.append(incident.pk)
    return sent


def detect_offline_devices(now=None, timeout_seconds=None):
    """Mark active devices offline when silent for longer than the timeout."""
    now = now or timezone.now()
    timeout = timeout_seconds if timeout_seconds is not None else settings.DEVICE_OFFLINE_TIMEOUT_SECONDS
    cutoff = now - timedelta(seconds=timeout)
    stale = Device.objects.filter(is_active=True, last_seen_at__lt=cutoff).exclude(
        connectivity_status=ConnectivityStatus.OFFLINE
    )
    marked = []
    for device in stale:
        device.connectivity_status = ConnectivityStatus.OFFLINE
        device.save(update_fields=["connectivity_status", "updated_at"])
        ConnectivityLog.objects.create(
            device=device, status=ConnectivityStatus.OFFLINE, changed_at=now,
            note=f"No message for more than {timeout}s",
        )
        _open_incident(
            device, IncidentKind.OFFLINE, None, float(timeout), now,
            f"No data since {device.last_seen_at:%Y-%m-%d %H:%M:%S %Z}",
        )
        marked.append(device)
    return marked


def run_monitoring_cycle(now=None):
    """One pass of the background monitor (used by monitor_incidents)."""
    offline = detect_offline_devices(now=now)
    at_risk = alerts.check_exposure(now=now)
    escalated = alerts.escalate(now=now)
    reminders = send_due_incident_reminders(now=now)
    return {
        "offline": [d.uid for d in offline],
        "telegram_reminders": reminders,
        "escalated": [i.reference for i in escalated],
        "at_risk": [i.reference for i in at_risk],
    }


# --- Statistics -----------------------------------------------------------------

def _within_thresholds_q(prefix=""):
    return Q(**{
        f"{prefix}temperature__gte": F("device__temp_min"),
        f"{prefix}temperature__lte": F("device__temp_max"),
        f"{prefix}humidity__gte": F("device__humidity_min"),
        f"{prefix}humidity__lte": F("device__humidity_max"),
    })


def _round(value, digits=2):
    return round(value, digits) if value is not None else None


def overview(devices, hours=24, now=None):
    """KPIs for the given device queryset over the last `hours` hours."""
    now = now or timezone.now()
    since = now - timedelta(hours=hours)
    measurements = Measurement.objects.filter(device__in=devices, recorded_at__gte=since)
    incidents = Incident.objects.filter(device__in=devices)

    agg = measurements.aggregate(
        count=Count("id"),
        temp_avg=Avg("temperature"), temp_min=Min("temperature"), temp_max=Max("temperature"),
        hum_avg=Avg("humidity"), hum_min=Min("humidity"), hum_max=Max("humidity"),
    )
    in_range = measurements.filter(_within_thresholds_q()).count()
    compliance = (in_range / agg["count"] * 100) if agg["count"] else None

    resolved_window = incidents.filter(status=IncidentStatus.RESOLVED, resolved_at__gte=since)
    durations = [
        (i.resolved_at - i.opened_at).total_seconds() for i in resolved_window.only("opened_at", "resolved_at")
    ]
    mttr = (sum(durations) / len(durations) / 60) if durations else None

    by_status = dict(devices.values_list("connectivity_status").annotate(n=Count("id")))
    by_kind = dict(
        incidents.exclude(status=IncidentStatus.RESOLVED).values_list("kind").annotate(n=Count("id"))
    )
    return {
        "window_hours": hours,
        "generated_at": now,
        "devices": {
            "total": devices.count(),
            "active": devices.filter(is_active=True).count(),
            "online": by_status.get(ConnectivityStatus.ONLINE, 0),
            "offline": by_status.get(ConnectivityStatus.OFFLINE, 0),
            "unknown": by_status.get(ConnectivityStatus.UNKNOWN, 0),
        },
        "measurements": {
            "count": agg["count"],
            "in_range": in_range,
            "compliance_rate": _round(compliance, 1),
        },
        "temperature": {k: _round(agg[f"temp_{k}"]) for k in ("avg", "min", "max")},
        "humidity": {k: _round(agg[f"hum_{k}"]) for k in ("avg", "min", "max")},
        "incidents": {
            "open": incidents.filter(status=IncidentStatus.OPEN).count(),
            "acknowledged": incidents.filter(status=IncidentStatus.ACKNOWLEDGED).count(),
            "resolved_in_window": len(durations),
            "products_at_risk": incidents.exclude(status=IncidentStatus.RESOLVED).filter(products_at_risk=True).count(),
            "opened_in_window": incidents.filter(opened_at__gte=since).count(),
            "active_by_kind": by_kind,
            "mttr_minutes": _round(mttr, 1),
        },
    }


def per_device(devices, hours=24, now=None):
    now = now or timezone.now()
    since = now - timedelta(hours=hours)
    rows = []
    for device in devices:
        qs = device.measurements.filter(recorded_at__gte=since)
        agg = qs.aggregate(
            count=Count("id"), temp_avg=Avg("temperature"), temp_min=Min("temperature"),
            temp_max=Max("temperature"), hum_avg=Avg("humidity"),
        )
        latest = device.measurements.order_by("-recorded_at", "-id").first()
        in_range = qs.filter(_within_thresholds_q()).count()
        rows.append({
            "device_id": device.id,
            "uid": device.uid,
            "name": device.name,
            "connectivity_status": device.connectivity_status,
            "last_seen_at": device.last_seen_at,
            "latest": {
                "temperature": latest.temperature,
                "humidity": latest.humidity,
                "recorded_at": latest.recorded_at,
            } if latest else None,
            "count": agg["count"],
            "temperature": {"avg": _round(agg["temp_avg"]), "min": agg["temp_min"], "max": agg["temp_max"]},
            "humidity_avg": _round(agg["hum_avg"]),
            "compliance_rate": _round(in_range / agg["count"] * 100, 1) if agg["count"] else None,
            "active_incidents": active_incidents(device).count(),
        })
    return rows


def timeseries(devices, hours=24, now=None):
    """Hourly aggregates per device, ready for charting."""
    now = now or timezone.now()
    since = now - timedelta(hours=hours)
    rows = (
        Measurement.objects.filter(device__in=devices, recorded_at__gte=since)
        .annotate(bucket=TruncHour("recorded_at"))
        .values("bucket", "device_id", "device__name")
        .annotate(
            temp_avg=Avg("temperature"), temp_min=Min("temperature"), temp_max=Max("temperature"),
            hum_avg=Avg("humidity"), count=Count("id"),
        )
        .order_by("bucket", "device_id")
    )
    return [
        {
            "bucket": r["bucket"],
            "device_id": r["device_id"],
            "device_name": r["device__name"],
            "temperature_avg": _round(r["temp_avg"]),
            "temperature_min": r["temp_min"],
            "temperature_max": r["temp_max"],
            "humidity_avg": _round(r["hum_avg"]),
            "count": r["count"],
        }
        for r in rows
    ]


def _minutes_between(rows, start, end):
    values = [(getattr(r, end) - getattr(r, start)).total_seconds() / 60 for r in rows if getattr(r, end)]
    return _round(sum(values) / len(values), 1) if values else None


def report(devices, hours=24 * 7, now=None):
    """Incident, response and sensor figures for the reports page."""
    now = now or timezone.now()
    since = now - timedelta(hours=hours)
    incidents = Incident.objects.filter(device__in=devices, opened_at__gte=since)
    rows = list(incidents.select_related("acknowledged_by", "diagnosis"))

    causes, people = {}, {}
    for incident in rows:
        diagnosis = getattr(incident, "diagnosis", None)
        if diagnosis:
            label = Cause(diagnosis.feedback_cause or diagnosis.cause).label
            causes[label] = causes.get(label, 0) + 1
        if incident.acknowledged_by:
            people.setdefault(incident.acknowledged_by.username, []).append(incident)

    sensors = []
    for device in devices:
        latest = device.measurements.order_by("-recorded_at", "-id").first()
        sensors.append({
            "device_id": device.id, "name": device.name, "uid": device.uid,
            "connectivity_status": device.connectivity_status, "last_seen_at": device.last_seen_at,
            "readings": device.measurements.filter(recorded_at__gte=since).count(),
            "disconnections": device.connectivity_logs.filter(
                status=ConnectivityStatus.OFFLINE, changed_at__gte=since).count(),
            "temperature": latest.temperature if latest else None,
        })
    return {
        "window_hours": hours,
        "generated_at": now,
        "totals": {
            "incidents": len(rows),
            "resolved": sum(1 for i in rows if i.status == IncidentStatus.RESOLVED),
            "not_seen": sum(1 for i in rows if i.status == IncidentStatus.OPEN),
            "escalated": sum(1 for i in rows if i.escalation_level >= 2),
            "products_at_risk": sum(1 for i in rows if i.products_at_risk),
            "minutes_to_seen": _minutes_between(rows, "opened_at", "acknowledged_at"),
            "minutes_to_resolve": _minutes_between(rows, "opened_at", "resolved_at"),
        },
        "by_day": [
            {"day": r["day"], "count": r["count"]}
            for r in incidents.order_by().annotate(day=TruncDate("opened_at"))
            .values("day").annotate(count=Count("id")).order_by("day")
        ],
        "by_cause": sorted(
            ({"cause": c, "count": n} for c, n in causes.items()), key=lambda r: -r["count"]
        ),
        "by_person": [
            {"username": name, "seen": len(items), "minutes_to_seen": _minutes_between(items, "opened_at", "acknowledged_at")}
            for name, items in sorted(people.items())
        ],
        "sensors": sensors,
        "doctor": doctor.model_info(),
    }
