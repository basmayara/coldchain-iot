import json
import logging
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.conf import settings
from django.utils import timezone

logger = logging.getLogger("DHT.notifications")


def send_telegram_incident_alert(incident):
    token = settings.TELEGRAM_BOT_TOKEN
    chat_id = settings.TELEGRAM_CHAT_ID
    if not token or not chat_id:
        logger.warning(
            "Telegram alert skipped for incident %s: configure TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID",
            incident.pk,
        )
        return False

    incident.last_telegram_alert_at = timezone.now()
    incident.save(update_fields=["last_telegram_alert_at"])

    device = incident.device
    lines = [
        "Cold-chain incident opened",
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

    body = json.dumps({"chat_id": chat_id, "text": "\n".join(lines)}).encode("utf-8")
    request = Request(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=5) as response:
            result = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        logger.error("Telegram alert failed for incident %s: HTTP %s", incident.pk, exc.code)
        return False
    except (URLError, OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        logger.error("Telegram alert failed for incident %s: %s", incident.pk, type(exc).__name__)
        return False

    if not isinstance(result, dict) or result.get("ok") is not True:
        description = result.get("description", "invalid API response") if isinstance(result, dict) else "invalid API response"
        logger.error("Telegram rejected incident %s: %s", incident.pk, description)
        return False

    logger.info("Telegram alert sent for incident %s", incident.pk)
    return True
