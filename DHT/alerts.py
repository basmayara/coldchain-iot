"""Incident timeline, in-app notifications, escalation and product exposure."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone

from .models import (
    EscalationSettings,
    Incident,
    IncidentEvent,
    IncidentKind,
    IncidentStatus,
    Notification,
    Resource,
    Role,
)
from .notifications import send_telegram_text

User = get_user_model()


def record_event(incident, kind, text, actor=None, at=None):
    return IncidentEvent.objects.create(
        incident=incident, kind=kind, text=text[:500], actor=actor, at=at or timezone.now()
    )


def _people(device, role):
    users = User.objects.filter(is_active=True)
    if role == Role.ADMIN:
        return list(users.filter(profile__role=Role.ADMIN))
    return list(users.filter(device_assignments__device=device, device_assignments__role=role).distinct())


def _first_responders(device):
    """Workers first; if nobody is assigned the alert goes one step up."""
    for role in (Role.WORKER, Role.SUPERVISOR, Role.ADMIN):
        people = _people(device, role)
        if people:
            return people
    return []


def notify(users, title, body="", incident=None, level="info"):
    Notification.objects.bulk_create([
        Notification(user=user, title=title[:200], body=body[:500], incident=incident, level=level)
        for user in users
    ])


def _responders(incident):
    people = [incident.assigned_to] if incident.assigned_to and incident.assigned_to.is_active else []
    return people or _first_responders(incident.device)


def incident_opened(incident, notify_people=True):
    record_event(incident, "created", incident.message or incident.get_kind_display(), at=incident.opened_at)
    if not notify_people:
        return
    diagnosis = getattr(incident, "diagnosis", None)
    lines = [incident.message]
    if diagnosis:
        label = diagnosis.get_cause_display()
        lines += [f"Probable cause: {label}", f"What to do: {diagnosis.action}"]
    title = f"{incident.reference}: {incident.get_kind_display()} in {incident.device.name}"
    notify(_responders(incident), title, "\n".join(filter(None, lines)), incident, "critical")


def incident_resolved(incident, notify_people=True):
    if incident.auto_resolved:
        text = "Back to normal, closed automatically."
    else:
        text = "Resolved" + (f": {incident.comment}" if incident.comment else ".")
    record_event(incident, "resolved", text, actor=incident.resolved_by, at=incident.resolved_at)
    if notify_people:
        title = f"{incident.reference}: {incident.device.name} is back to normal" if incident.auto_resolved \
            else f"{incident.reference}: resolved by {incident.resolved_by}"
        notify(_responders(incident), title, text, incident, "info")
        send_telegram_text(f"🟢 {title}")


# (level, settings field, role)
STEPS = (
    (3, "admin_minutes", Role.ADMIN),
    (2, "supervisor_minutes", Role.SUPERVISOR),
    (1, "reminder_minutes", Role.WORKER),
)


def escalate(now=None):
    """Alert the next person up while nobody has marked an incident as seen."""
    now = now or timezone.now()
    config = EscalationSettings.load()
    escalated = []
    for incident in Incident.objects.filter(status=IncidentStatus.OPEN).select_related("device", "assigned_to"):
        age = now - incident.opened_at
        step = next((s for s in STEPS if age >= timedelta(minutes=getattr(config, s[1]))), None)
        if not step or step[0] <= incident.escalation_level:
            continue
        level, _, role = step
        updated = Incident.objects.filter(
            pk=incident.pk, status=IncidentStatus.OPEN, escalation_level=incident.escalation_level
        ).update(escalation_level=level)
        if not updated:
            continue  # seen, or handled by another monitor, in the meantime
        people = _responders(incident) if role == Role.WORKER else _people(incident.device, role)
        minutes = int(age.total_seconds() // 60)
        title = f"{incident.reference}: not seen after {minutes} min in {incident.device.name}"
        what = "Reminder sent" if level == 1 else f"Escalated to {role.label.lower()}"
        record_event(incident, "escalated", f"{what}: not seen after {minutes} min.", at=now)
        notify(people, title, incident.message, incident, "critical")
        send_telegram_text(f"🟠 {title}\n{what}.")
        escalated.append(incident)
    return escalated


def check_exposure(now=None):
    """Flag products kept out of range longer than their storage allows."""
    now = now or timezone.now()
    flagged = []
    active = Incident.objects.filter(
        kind__in=[IncidentKind.TEMP_HIGH, IncidentKind.TEMP_LOW], products_at_risk=False
    ).exclude(status=IncidentStatus.RESOLVED).select_related("device", "assigned_to")
    for incident in active:
        places = Resource.objects.filter(
            device=incident.device, is_active=True, exposure_limit_minutes__isnull=False
        )
        over = [p for p in places if now - incident.opened_at >= timedelta(minutes=p.exposure_limit_minutes)]
        if not over:
            continue
        if not Incident.objects.filter(pk=incident.pk, products_at_risk=False).update(products_at_risk=True):
            continue
        place = min(over, key=lambda p: p.exposure_limit_minutes)
        text = (
            f"{place.product or 'Products'} in {place.name} out of range for more than "
            f"{place.exposure_limit_minutes} min. Check before use."
        )
        record_event(incident, "exposure", text, at=now)
        title = f"{incident.reference}: products at risk"
        notify({*_responders(incident), *_people(incident.device, Role.SUPERVISOR)}, title, text, incident, "critical")
        send_telegram_text(f"🔴 {title}\n{text}")
        flagged.append(incident)
    return flagged
