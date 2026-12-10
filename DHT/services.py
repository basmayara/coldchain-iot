"""
MQTT ingestion and device control.

`process_mqtt_message` is the single entry point used by the MQTT client
command. It is deliberately free of network code so it can be unit tested.
"""
import json
import logging
import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone as dt_timezone

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from .models import ConnectivityLog, ConnectivityStatus, Device, Measurement

logger = logging.getLogger(__name__)

TEMPERATURE_RANGE = (-50.0, 100.0)
HUMIDITY_RANGE = (0.0, 100.0)
MAX_PAYLOAD_BYTES = 1024


class PayloadError(ValueError):
    """Raised when an MQTT payload is not a valid sensor reading."""


@dataclass
class ProcessResult:
    status: str  # "stored" | "duplicate" | "rejected"
    reason: str = ""
    measurement: Measurement | None = None

    @property
    def stored(self):
        return self.status == "stored"


def _number(data, key, low, high):
    value = data.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise PayloadError(f"'{key}' must be a number")
    value = float(value)
    if math.isnan(value) or math.isinf(value):
        raise PayloadError(f"'{key}' must be finite")
    if not low <= value <= high:
        raise PayloadError(f"'{key}' out of range [{low}, {high}]")
    return value


def parse_payload(raw):
    """Validate a raw MQTT payload and return a normalised dict."""
    if isinstance(raw, (bytes, bytearray)):
        if len(raw) > MAX_PAYLOAD_BYTES:
            raise PayloadError("payload too large")
        try:
            raw = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise PayloadError("payload is not UTF-8") from exc
    try:
        data = json.loads(raw)
    except (TypeError, ValueError) as exc:
        raise PayloadError("payload is not valid JSON") from exc
    if not isinstance(data, dict):
        raise PayloadError("payload must be a JSON object")

    uid = data.get("uid")
    if not isinstance(uid, str) or not uid.strip() or len(uid) > 64:
        raise PayloadError("'uid' must be a non-empty string (max 64 chars)")

    result = {
        "uid": uid.strip(),
        "temperature": _number(data, "temperature", *TEMPERATURE_RANGE),
        "humidity": _number(data, "humidity", *HUMIDITY_RANGE),
        "seq": None,
        "boot": "",
        "ts": None,
        "led": None,
    }

    seq = data.get("seq")
    if seq is not None:
        if isinstance(seq, bool) or not isinstance(seq, int) or seq < 0:
            raise PayloadError("'seq' must be a non-negative integer")
        result["seq"] = seq

    boot = data.get("boot", "")
    if boot is not None:
        if not isinstance(boot, str) or len(boot) > 32:
            raise PayloadError("'boot' must be a string (max 32 chars)")
        result["boot"] = boot

    ts = data.get("ts")
    if ts not in (None, 0):
        if isinstance(ts, bool) or not isinstance(ts, (int, float)) or ts < 0:
            raise PayloadError("'ts' must be a positive UNIX timestamp")
        result["ts"] = float(ts)

    led = data.get("led")
    if led is not None:
        if isinstance(led, bool):
            result["led"] = led
        elif isinstance(led, str) and led.lower() in {"on", "off"}:
            result["led"] = led.lower() == "on"
        else:
            raise PayloadError("'led' must be a boolean or 'on'/'off'")
    return result


def _recorded_at(ts, received_at):
    """Trust the device clock only when it is close to the server clock."""
    if ts is None:
        return received_at
    try:
        device_time = datetime.fromtimestamp(ts, tz=dt_timezone.utc)
    except (OverflowError, OSError, ValueError):
        return received_at
    skew = timedelta(seconds=settings.MEASUREMENT_MAX_CLOCK_SKEW_SECONDS)
    if abs(device_time - received_at) > skew:
        return received_at
    return device_time


def _dedup_key(data):
    if data["seq"] is not None:
        return f"s:{data['boot']}:{data['seq']}"
    if data["ts"] is not None:
        return f"t:{int(data['ts'])}"
    return None


def mark_device_online(device, when):
    """Record a communication from `device` and close an offline incident."""
    from .analytics import resolve_offline_incident

    previous = device.connectivity_status
    device.last_seen_at = when
    device.connectivity_status = ConnectivityStatus.ONLINE
    device.save(update_fields=["last_seen_at", "connectivity_status", "updated_at"])
    if previous != ConnectivityStatus.ONLINE:
        ConnectivityLog.objects.create(
            device=device, status=ConnectivityStatus.ONLINE, changed_at=when, note="Message received"
        )
    if previous == ConnectivityStatus.OFFLINE:
        resolve_offline_incident(device, when)


def process_mqtt_message(topic, payload, retain=False, received_at=None):
    """Validate, de-duplicate, store and analyse one MQTT sensor message."""
    from .analytics import evaluate_measurement

    received_at = received_at or timezone.now()

    if retain:
        logger.info("Rejected retained message on %s", topic)
        return ProcessResult("rejected", "retained message")

    try:
        data = parse_payload(payload)
    except PayloadError as exc:
        logger.warning("Invalid payload on %s: %s", topic, exc)
        return ProcessResult("rejected", f"invalid payload: {exc}")

    device = Device.objects.filter(uid=data["uid"]).first()
    if device is None:
        logger.warning("Unknown device uid=%s on %s", data["uid"], topic)
        return ProcessResult("rejected", "unknown device")
    if not device.is_active:
        return ProcessResult("rejected", "inactive device")
    if device.mqtt_topic != topic:
        logger.warning("Device %s published on %s, expected %s", device.uid, topic, device.mqtt_topic)
        return ProcessResult("rejected", "topic mismatch")

    try:
        with transaction.atomic():
            measurement = Measurement.objects.create(
                device=device,
                temperature=data["temperature"],
                humidity=data["humidity"],
                sequence=data["seq"],
                boot_id=data["boot"],
                dedup_key=_dedup_key(data),
                recorded_at=_recorded_at(data["ts"], received_at),
                received_at=received_at,
            )
    except IntegrityError:
        return ProcessResult("duplicate", "duplicate measurement")

    mark_device_online(device, received_at)
    if data["led"] is not None and data["led"] != device.led_state:
        device.led_state = data["led"]
        device.save(update_fields=["led_state", "updated_at"])

    evaluate_measurement(measurement)
    return ProcessResult("stored", measurement=measurement)


# --- Device control -------------------------------------------------------------

def mqtt_publish(topic, payload, qos=1, retain=False):
    """Publish one message to the broker (separate function so tests can patch it)."""
    import paho.mqtt.publish as publish

    auth = None
    if settings.MQTT_USERNAME:
        auth = {"username": settings.MQTT_USERNAME, "password": settings.MQTT_PASSWORD}
    publish.single(
        topic,
        payload=payload,
        qos=qos,
        retain=retain,
        hostname=settings.MQTT_BROKER_HOST,
        port=settings.MQTT_BROKER_PORT,
        client_id=f"{settings.MQTT_CLIENT_ID}-cmd",
        auth=auth,
    )


class ControlError(RuntimeError):
    pass


def publish_led_command(device, state, user=None):
    """
    Publish an LED command to the device control topic.

    `state` is "on", "off" or "toggle". The command is retained so a device
    that reconnects receives the last desired state.
    Returns (topic, payload_dict).
    """
    state = str(state).lower()
    if state not in {"on", "off", "toggle"}:
        raise ValueError("state must be 'on', 'off' or 'toggle'")
    desired = (not device.led_state) if state == "toggle" else state == "on"
    payload = {
        "uid": device.uid,
        "led": "on" if desired else "off",
        "ts": int(timezone.now().timestamp()),
        "by": getattr(user, "username", "system"),
    }
    topic = device.control_topic
    try:
        mqtt_publish(topic, json.dumps(payload), qos=1, retain=True)
    except Exception as exc:  # broker down, DNS error...
        logger.error("LED publish failed for %s: %s", device.uid, exc)
        raise ControlError(f"Could not reach MQTT broker: {exc}") from exc
    device.led_state = desired
    device.save(update_fields=["led_state", "updated_at"])
    return topic, payload
