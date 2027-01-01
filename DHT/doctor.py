"""
Incident Doctor: suggests the probable cause of an incident and what to do.

How it works
1. `extract_features` describes how temperature and humidity moved before the alert.
2. A random forest, trained on simulated incidents (`simulate`), scores each cause.
3. Workers confirm or correct the suggestion. Every answer becomes a real training
   example that weighs more than a simulated one, so the doctor adapts to the room.

Everything runs locally: no internet access and no external AI service.
"""
import logging
import random
import threading
from datetime import timedelta
from statistics import median

from django.utils import timezone

from .models import Cause, Diagnosis, IncidentKind

logger = logging.getLogger(__name__)

WINDOW_MINUTES = 45
MIN_READINGS = 3
REFRESH_MINUTES = 15  # keep refining a new diagnosis while readings arrive
SPANS = (2, 5, 15, 45)
SAMPLES_PER_CAUSE = 260
FEEDBACK_WEIGHT = 15
SEED = 7

# Causes that make physical sense for each kind of incident.
CANDIDATES = {
    IncidentKind.TEMP_HIGH: (Cause.DOOR_OPEN, Cause.WARM_LOAD, Cause.COOLING_FAILURE, Cause.SENSOR_FAULT),
    IncidentKind.TEMP_LOW: (Cause.OVERCOOLING, Cause.SENSOR_FAULT),
    IncidentKind.HUMIDITY_HIGH: (Cause.DOOR_OPEN, Cause.MOISTURE, Cause.SENSOR_FAULT),
    IncidentKind.TEMP_ANOMALY: (
        Cause.DOOR_OPEN, Cause.WARM_LOAD, Cause.COOLING_FAILURE, Cause.OVERCOOLING, Cause.SENSOR_FAULT,
    ),
    IncidentKind.HUMIDITY_ANOMALY: (
        Cause.DOOR_OPEN, Cause.WARM_LOAD, Cause.MOISTURE, Cause.OVERCOOLING, Cause.SENSOR_FAULT,
    ),
    IncidentKind.HUMIDITY_LOW: (Cause.WARM_LOAD, Cause.OVERCOOLING, Cause.SENSOR_FAULT),
}

ADVICE = {
    Cause.DOOR_OPEN: "Close the door, check that it seals, then look at the temperature again in 10 minutes.",
    Cause.WARM_LOAD: "Check for warm goods or a heat source near the sensor. Spread the goods out and watch the next readings.",
    Cause.COOLING_FAILURE: "Check that the cooling unit is running and its fan is not blocked. Move the products if the temperature keeps rising.",
    Cause.OVERCOOLING: "Check the thermostat setting and raise it slightly. Protect products that must not freeze.",
    Cause.MOISTURE: "Look for water on the floor, a blocked drain or a damaged door seal.",
    Cause.SENSOR_FAULT: "Check the sensor wiring and compare with another thermometer before moving any product.",
    Cause.CONNECTION_LOST: "Check the sensor's power, the Wi-Fi and that Mosquitto is running.",
    Cause.UNKNOWN: "Check the room on site. The doctor will look again when more readings arrive.",
}


# --- Features -------------------------------------------------------------------

def extract_features(series):
    """`series` is a list of (minutes, temperature, humidity), oldest first."""
    now, temp, hum = series[-1]
    features = []
    for span in SPANS:
        past = next((p for p in reversed(series) if p[0] <= now - span), series[0])
        features += [temp - past[1], hum - past[2]]
    steps = [
        (max(b[0] - a[0], 1 / 6), b[1] - a[1], b[2] - a[2])
        for a, b in zip(series, series[1:])
    ]
    flips = sum(
        1 for a, b in zip(steps, steps[1:])
        if a[1] * b[1] < 0 and min(abs(a[1]), abs(b[1])) > 1.5
    )
    features += [
        max(abs(s[1]) for s in steps),
        max(abs(s[2]) for s in steps),
        max(abs(s[1]) / s[0] for s in steps),
        max(abs(s[2]) / s[0] for s in steps),
        flips,
        1.0 if hum <= 1 or hum >= 99.5 else 0.0,
        median(s[0] for s in steps),
    ]
    return [round(float(f), 4) for f in features]


def simulate(rng, cause):
    """One synthetic incident, as the sensor would have recorded it."""
    cadence = rng.choice([1 / 6, 1 / 6, 0.5, 1, 5])
    before = rng.uniform(0, 30)
    dt = dh = 0.0          # change per minute once the event starts
    dt_cap = dh_cap = 99.0
    jump = None
    erratic = False
    length = rng.uniform(1, 12)
    if cause == Cause.DOOR_OPEN:
        dt, dt_cap = rng.uniform(0.25, 2.0), rng.uniform(2, 14)
        dh, dh_cap = rng.uniform(1.0, 8.0), rng.uniform(8, 40)
    elif cause == Cause.WARM_LOAD:
        dt, dt_cap = rng.uniform(0.25, 2.5), rng.uniform(2, 18)
        dh, dh_cap = rng.uniform(-4.0, 0.2), rng.uniform(1, 25)
    elif cause == Cause.COOLING_FAILURE:
        length = rng.uniform(12, 60)
        dt, dh = rng.uniform(0.03, 0.2), rng.uniform(-0.25, 0.25)
    elif cause == Cause.OVERCOOLING:
        length = rng.uniform(5, 60)
        dt, dh = -rng.uniform(0.04, 0.6), rng.uniform(-0.4, 0.2)
    elif cause == Cause.MOISTURE:
        length = rng.uniform(8, 60)
        dt, dh = rng.uniform(-0.02, 0.02), rng.uniform(0.25, 1.8)
    else:  # sensor fault: a jump no real room can make, or erratic values
        length = rng.uniform(0, 4) * cadence
        erratic = rng.random() < 0.35
        which = rng.random()
        sign = rng.choice([-1, 1])
        jump = (
            sign * rng.uniform(5, 40) if which < 0.7 else 0.0,
            rng.choice([-1, 1]) * rng.uniform(20, 60) if which > 0.45 else rng.uniform(-3, 3),
        )

    base_t, base_h = rng.uniform(-20, 20), rng.uniform(35, 65)
    resolution = rng.choice([0.1, 0.1, 1.0])  # DHT11 clones report whole degrees
    total = min(before + length, WINDOW_MINUTES)
    count = max(int(total / cadence) + 1, MIN_READINGS)
    series = []
    for i in range(count):
        minute = i * cadence
        elapsed = max(0.0, minute - ((count - 1) * cadence - length))
        t = base_t + max(-dt_cap, min(dt * elapsed, dt_cap))
        h = base_h + max(-dh_cap, min(dh * elapsed, dh_cap))
        if jump and (elapsed > 0 or i == count - 1):
            active = not erratic or rng.random() < 0.6 or i == count - 1
            t, h = (t + jump[0], h + jump[1]) if active else (t, h)
        t = round((t + rng.gauss(0, 0.08)) / resolution) * resolution
        h = min(100.0, max(0.0, round(h + rng.gauss(0, 0.6))))
        series.append((minute, t, h))
    return series


TRAINED_CAUSES = (
    Cause.DOOR_OPEN, Cause.WARM_LOAD, Cause.COOLING_FAILURE,
    Cause.OVERCOOLING, Cause.MOISTURE, Cause.SENSOR_FAULT,
)


def simulated_dataset(seed, per_cause):
    rng = random.Random(seed)
    rows, labels = [], []
    for cause in TRAINED_CAUSES:
        for _ in range(per_cause):
            rows.append(extract_features(simulate(rng, cause)))
            labels.append(str(cause))
    return rows, labels


# --- Model ----------------------------------------------------------------------

_lock = threading.Lock()
_cache = {"key": None, "model": None}


def _confirmed():
    """Real examples: diagnoses a person confirmed or corrected."""
    return list(
        Diagnosis.objects.filter(feedback_cause__in=[str(c) for c in TRAINED_CAUSES])
        .exclude(features=[]).order_by("pk").values_list("pk", "feedback_cause", "features")
    )


def get_model():
    """Train on first use, then again only when someone gave new feedback."""
    real = _confirmed()
    key = tuple((pk, cause) for pk, cause, _ in real)
    with _lock:
        if _cache["model"] is None or _cache["key"] != key:
            from sklearn.ensemble import RandomForestClassifier

            rows, labels = simulated_dataset(SEED, SAMPLES_PER_CAUSE)
            weights = [1.0] * len(rows) + [float(FEEDBACK_WEIGHT)] * len(real)
            model = RandomForestClassifier(n_estimators=120, min_samples_leaf=2, random_state=SEED)
            model.fit(rows + [r[2] for r in real], labels + [r[1] for r in real], sample_weight=weights)
            _cache.update(key=key, model=model)
        return _cache["model"]


def predict(features, kind):
    """Return [(cause, probability)], best first, limited to causes that fit `kind`."""
    model = get_model()
    scores = dict(zip(model.classes_, model.predict_proba([features])[0]))
    allowed = {str(c): float(scores.get(str(c), 0.0)) for c in CANDIDATES[kind]}
    total = sum(allowed.values())
    if total <= 0:
        return []
    return sorted(((c, p / total) for c, p in allowed.items()), key=lambda item: -item[1])


# --- Diagnosis ------------------------------------------------------------------

def _series(device, until):
    rows = list(
        device.measurements.filter(
            recorded_at__lte=until, recorded_at__gte=until - timedelta(minutes=WINDOW_MINUTES)
        ).order_by("-recorded_at", "-id").values_list("recorded_at", "temperature", "humidity")[:300]
    )[::-1]
    if not rows:
        return []
    start = rows[0][0]
    return [((at - start).total_seconds() / 60, t, h) for at, t, h in rows]


def _moved(value, unit):
    if abs(value) < 0.5:
        return "stayed stable"
    return f"{'rose' if value > 0 else 'fell'} {abs(value):.1f}{unit}"


def explain(series):
    """Plain sentence with the numbers the suggestion is based on."""
    now, temp, hum = series[-1]
    pasts = [next((p for p in reversed(series) if p[0] <= now - s), series[0]) for s in SPANS]
    # The shortest span that already shows most of the movement is the clearest one.
    full = max(abs(temp - p[1]) + abs(hum - p[2]) / 5 for p in pasts)
    past = next(p for p in pasts if abs(temp - p[1]) + abs(hum - p[2]) / 5 >= 0.7 * full)
    minutes = now - past[0]
    period = f"{minutes:.0f} min" if minutes >= 1.5 else f"{max(minutes * 60, 1):.0f} s"
    return (
        f"In the last {period}, temperature {_moved(temp - past[1], ' °C')} "
        f"and humidity {_moved(hum - past[2], ' points')}."
    )


def diagnose(incident, until=None):
    """Create or refresh the diagnosis of `incident`. Human feedback is never overwritten."""
    current = Diagnosis.objects.filter(incident=incident).first()
    if current and current.feedback_at:
        return current

    features, alternatives, confidence = [], [], None
    if incident.kind == IncidentKind.OFFLINE:
        cause = Cause.CONNECTION_LOST
        explanation = "The sensor stopped sending readings."
    else:
        series = _series(incident.device, until or timezone.now())
        ranked = []
        if len(series) >= MIN_READINGS:
            features = extract_features(series)
            ranked = predict(features, incident.kind)
        if ranked:
            cause, confidence = Cause(ranked[0][0]), round(min(ranked[0][1], 0.95), 2)
            alternatives = [
                {"cause": c, "label": Cause(c).label, "confidence": round(p, 2)}
                for c, p in ranked[1:] if p >= 0.1
            ]
            explanation = explain(series)
        else:
            cause = Cause.UNKNOWN
            explanation = "Not enough recent readings to suggest a cause yet."

    diagnosis, _ = Diagnosis.objects.update_or_create(
        incident=incident,
        defaults=dict(
            cause=cause, confidence=confidence, explanation=explanation,
            action=ADVICE[cause], features=features, alternatives=alternatives,
        ),
    )
    if current is None or current.cause != cause:
        from .alerts import record_event

        record_event(incident, "diagnosis", f"Incident Doctor suggests: {cause.label}", at=until)
    return diagnosis


def safe_diagnose(incident, until=None):
    """A problem in the doctor must never stop ingestion or alerts."""
    try:
        return diagnose(incident, until)
    except Exception:
        logger.exception("Incident Doctor failed for incident %s", incident.pk)
        return None


def model_info():
    """Facts about the model, for the reports page."""
    answered = Diagnosis.objects.exclude(feedback_cause="")
    total = answered.count()
    from django.db.models import F

    agreed = answered.filter(feedback_cause=F("cause")).count()
    return {
        "algorithm": "Random forest",
        "simulated_examples": SAMPLES_PER_CAUSE * len(TRAINED_CAUSES),
        "confirmed_examples": len(_confirmed()),
        "answers": total,
        "agreement_rate": round(agreed / total * 100, 1) if total else None,
    }
