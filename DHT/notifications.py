import json
import logging
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.conf import settings
from django.utils import timezone

logger = logging.getLogger("DHT.notifications")

TELEGRAM_HINTS = {
    400: "Telegram did not find the chat. Check TELEGRAM_CHAT_ID and send a message to the bot first.",
    401: "Telegram refused the bot token. Check TELEGRAM_BOT_TOKEN.",
    403: "The bot is blocked or not in the chat. Open the bot in Telegram and press Start.",
    404: "Telegram refused the bot token. Check TELEGRAM_BOT_TOKEN.",
}


def is_configured():
    return bool(settings.TELEGRAM_BOT_TOKEN and settings.TELEGRAM_CHAT_ID)


def call_telegram(method, payload=None):
    """Call the Bot API and return (result, error). Errors never contain the token."""
    request = Request(
        f"{settings.TELEGRAM_API_BASE}/bot{settings.TELEGRAM_BOT_TOKEN}/{method}",
        data=json.dumps(payload or {}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=5) as response:
            result = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        return None, TELEGRAM_HINTS.get(exc.code, f"Telegram answered HTTP {exc.code}.")
    except (URLError, OSError, ValueError) as exc:
        return None, f"Telegram is unreachable ({type(exc).__name__})."
    if not isinstance(result, dict) or result.get("ok") is not True:
        description = result.get("description") if isinstance(result, dict) else None
        return None, f"Telegram refused the message: {description or 'invalid API response'}"
    return result.get("result"), None


def send_telegram_text(text):
    """Send one message to the configured chat. Returns True when Telegram accepted it."""
    if not is_configured():
        return False
    _, error = call_telegram("sendMessage", {"chat_id": settings.TELEGRAM_CHAT_ID, "text": text[:4000]})
    if error:
        logger.error("Telegram message not sent: %s", error)
    return error is None


def send_telegram_incident_alert(incident, reminder=False):
    if not is_configured():
        logger.warning(
            "Telegram alert skipped for incident %s: configure TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID",
            incident.pk,
        )
        return False

    incident.last_telegram_alert_at = timezone.now()
    incident.save(update_fields=["last_telegram_alert_at"])

    device = incident.device
    lines = [
        f"🟠 Not seen yet: {incident.reference}" if reminder else f"🔴 New incident: {incident.reference}",
        f"Type: {incident.get_kind_display()}",
        f"Device: {device.name} ({device.uid})",
    ]
    if device.location:
        lines.append(f"Location: {device.location}")
    if incident.first_value is not None:
        unit = " C" if incident.kind.startswith("temp_") else "%"
        lines.append(f"Reading: {incident.first_value:.1f}{unit}")
    if incident.threshold is not None:
        unit = " C" if incident.kind.startswith("temp_") else (
            "%" if incident.kind.startswith("humidity_") else " seconds"
        )
        lines.append(f"Limit: {incident.threshold:.1f}{unit}")
    lines.append(f"Opened: {timezone.localtime(incident.opened_at).isoformat(timespec='seconds')}")
    diagnosis = getattr(incident, "diagnosis", None)
    if diagnosis:
        lines += ["", f"Probable cause: {diagnosis.get_cause_display()}", f"What to do: {diagnosis.action}"]

    sent = send_telegram_text("\n".join(lines))
    if sent:
        logger.info("Telegram alert sent for incident %s", incident.pk)
    return sent
