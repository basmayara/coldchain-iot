from dataclasses import dataclass
from datetime import timedelta
from statistics import median

from .models import IncidentKind, Measurement

BASELINE_SIZE = 20
MIN_DEVIATION = {"temperature": 2.0, "humidity": 10.0}
CONFIRMATION_READINGS = 2
RECOVERY_READINGS = 3


@dataclass(frozen=True)
class AnomalySignal:
    kind: str
    metric: str
    value: float
    baseline: float
    deviation_limit: float
    unit: str
    confirmed: bool
    recovered: bool


def _baseline(history, metric):
    offset = RECOVERY_READINGS - 1
    samples = history[offset:offset + BASELINE_SIZE]
    if len(samples) < BASELINE_SIZE:
        return None

    values = [getattr(item, metric) for item in samples]
    center = median(values)
    mad = median([abs(value - center) for value in values])
    return center, max(MIN_DEVIATION[metric], 3 * 1.4826 * mad)


def detect_anomalies(measurement):
    """Return robust outlier signals using only recent, non-demo device readings."""
    history = list(
        Measurement.objects.filter(
            device=measurement.device,
            received_at__gte=measurement.received_at - timedelta(days=7),
            received_at__lte=measurement.received_at,
        )
        .exclude(pk=measurement.pk)
        .exclude(boot_id="demo")
        .order_by("-received_at", "-id")[:BASELINE_SIZE + RECOVERY_READINGS - 1]
    )
    if len(history) < BASELINE_SIZE + RECOVERY_READINGS - 1:
        return []

    signals = []
    for metric, kind, unit in (
        ("temperature", IncidentKind.TEMP_ANOMALY, "°C"),
        ("humidity", IncidentKind.HUMIDITY_ANOMALY, "%"),
    ):
        baseline = _baseline(history, metric)
        if baseline is None:
            continue

        center, deviation_limit = baseline
        recent_values = [
            getattr(measurement, metric),
            getattr(history[0], metric),
            getattr(history[1], metric),
        ]
        outliers = [abs(value - center) > deviation_limit for value in recent_values]
        signals.append(
            AnomalySignal(
                kind=kind,
                metric=metric,
                value=recent_values[0],
                baseline=center,
                deviation_limit=deviation_limit,
                unit=unit,
                confirmed=all(outliers[:CONFIRMATION_READINGS]),
                recovered=not any(outliers),
            )
        )

    return signals
