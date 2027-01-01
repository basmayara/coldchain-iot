"""Incident Doctor, discussion, seen / not seen, escalation and Telegram."""
import json
from datetime import timedelta
from io import BytesIO
from unittest import mock
from urllib.error import HTTPError

from django.core.cache import cache
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from . import alerts, analytics, doctor
from .models import (
    Agency, AuditLog, Cause, City, Device, DeviceAssignment, Diagnosis, Incident, IncidentKind,
    IncidentStatus, Measurement, Notification, Resource, Role,
)
from .tests import make_user

NO_TELEGRAM = override_settings(TELEGRAM_BOT_TOKEN="", TELEGRAM_CHAT_ID="")
TELEGRAM = override_settings(TELEGRAM_BOT_TOKEN="secret-token", TELEGRAM_CHAT_ID="42")


class DoctorModelTests(SimpleTestCase):
    """The model alone, on situations it never saw in training."""

    databases = {"default"}

    def best(self, kind, reading, cadence=1 / 6, count=60):
        series = [(i * cadence, *reading(i * cadence)) for i in range(count)]
        return doctor.predict(doctor.extract_features(series), kind)[0][0]

    def test_recognises_typical_situations(self):
        after = lambda m: max(0, m - 8)  # noqa: E731 - minutes since the event started
        self.assertEqual(self.best("temp_high", lambda m: (6 + after(m) * 1.5, 50 + after(m) * 6)), "door_open")
        self.assertEqual(self.best("temp_high", lambda m: (6 + after(m) * 1.5, 50 - after(m) * 3)), "warm_load")
        self.assertEqual(self.best("temp_high", lambda m: (5 + m * 0.08, 50), cadence=0.5), "cooling_failure")
        self.assertEqual(self.best("temp_high", lambda m: (5 if m < 9.7 else 32, 50)), "sensor_fault")
        self.assertEqual(self.best("humidity_high", lambda m: (5, 50 + m * 0.7), cadence=0.5), "moisture")
        self.assertEqual(self.best("temp_low", lambda m: (5 - m * 0.1, 50), cadence=0.5), "overcooling")

    def test_accuracy_on_new_simulated_incidents(self):
        rows, labels = doctor.simulated_dataset(seed=2024, per_cause=60)
        predicted = doctor.get_model().predict(rows)
        accuracy = sum(a == b for a, b in zip(predicted, labels)) / len(labels)
        self.assertGreater(accuracy, 0.9)


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.admin = make_user("admin", Role.ADMIN)
        self.supervisor = make_user("supervisor1", Role.SUPERVISOR)
        self.worker = make_user("worker1", Role.WORKER)
        self.device = Device.objects.create(uid="dev-1", name="Cold room", mqtt_topic="coldchain/sensors/dev-1")
        DeviceAssignment.objects.create(device=self.device, user=self.worker, role=Role.WORKER)
        DeviceAssignment.objects.create(device=self.device, user=self.supervisor, role=Role.SUPERVISOR)
        self.now = timezone.now()

    def read(self, temperature, humidity=50, at=None):
        at = at or self.now
        m = Measurement.objects.create(
            device=self.device, temperature=temperature, humidity=humidity, recorded_at=at, received_at=at
        )
        return analytics.evaluate_measurement(m)

    def door_incident(self):
        start = self.now - timedelta(minutes=8)
        for i in range(48):
            moved = max(0, i * 10 / 60 - 6)
            self.read(6 + moved * 1.4, 50 + moved * 6, start + timedelta(seconds=10 * i))
        return Incident.objects.get(kind=IncidentKind.TEMP_HIGH)

    def api(self, user):
        client = APIClient()
        client.force_authenticate(type(user).objects.get(pk=user.pk))  # fresh role
        return client

    def url(self, incident, action):
        return f"/api/v1/incidents/{incident.id}/{action}/"


@NO_TELEGRAM
class DiagnosisTests(Base):
    def test_diagnoses_an_open_door_with_an_explanation(self):
        diagnosis = self.door_incident().diagnosis
        self.assertEqual(diagnosis.cause, Cause.DOOR_OPEN)
        self.assertIn("temperature rose", diagnosis.explanation)
        self.assertIn("Close the door", diagnosis.action)
        self.assertLessEqual(diagnosis.confidence, 0.95)

    def test_says_so_when_there_is_not_enough_data(self):
        self.read(12)
        diagnosis = Diagnosis.objects.get()
        self.assertEqual(diagnosis.cause, Cause.UNKNOWN)
        self.assertIsNone(diagnosis.confidence)

    def test_offline_device(self):
        Device.objects.update(last_seen_at=self.now - timedelta(hours=1))
        analytics.detect_offline_devices(now=self.now, timeout_seconds=300)
        self.assertEqual(Diagnosis.objects.get().cause, Cause.CONNECTION_LOST)

    def test_answer_is_kept_and_teaches_the_model(self):
        incident = self.door_incident()
        response = self.api(self.worker).post(self.url(incident, "diagnosis"), {"cause": "warm_load"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["diagnosis"]["feedback_cause"], "warm_load")
        before = doctor.get_model()
        self.read(9.5, 60, self.now + timedelta(seconds=10))  # new readings do not overwrite the answer
        self.assertEqual(Diagnosis.objects.get(incident=incident).feedback_cause, "warm_load")
        self.assertEqual(doctor.model_info()["confirmed_examples"], 1)
        self.assertIs(doctor.get_model(), before)  # no needless retraining

    def test_repeated_corrections_change_the_suggestion(self):
        features = self.door_incident().diagnosis.features
        self.assertEqual(doctor.predict(features, "temp_high")[0][0], "door_open")
        for i in range(8):
            incident = Incident.objects.create(
                device=self.device, kind=IncidentKind.TEMP_HIGH, status=IncidentStatus.RESOLVED, opened_at=self.now
            )
            Diagnosis.objects.create(
                incident=incident, cause="door_open", explanation="x", action="x", features=features,
                feedback_cause="warm_load", feedback_at=self.now,
            )
        self.assertEqual(doctor.predict(features, "temp_high")[0][0], "warm_load")

    def test_a_doctor_failure_never_blocks_the_alert(self):
        with mock.patch("DHT.doctor.diagnose", side_effect=RuntimeError("boom")):
            self.read(12)
        self.assertEqual(Incident.objects.count(), 1)
        self.assertTrue(Notification.objects.filter(user=self.worker).exists())


@NO_TELEGRAM
class DiscussionTests(Base):
    def setUp(self):
        super().setUp()
        self.read(12)
        self.incident = Incident.objects.get()

    def test_seen_and_message_are_two_different_things(self):
        worker = self.api(self.worker)
        sent = worker.post(self.url(self.incident, "messages"), {"body": "I am checking the door"}, format="json")
        self.assertEqual(sent.status_code, 201)
        self.incident.refresh_from_db()
        self.assertEqual(self.incident.status, IncidentStatus.OPEN)  # a message is not "seen"

        seen = worker.post(self.url(self.incident, "acknowledge"), {"comment": "ignored"}, format="json")
        self.assertEqual(seen.data["status"], "acknowledged")
        self.assertEqual(seen.data["acknowledged_by"]["username"], "worker1")
        self.assertEqual(seen.data["message_count"], 1)  # and "seen" writes no message
        self.assertEqual(worker.post(self.url(self.incident, "acknowledge")).status_code, 400)

    def test_discussion_notifies_the_other_people_in_it(self):
        self.api(self.worker).post(self.url(self.incident, "messages"), {"body": "Door closed"}, format="json")
        self.api(self.supervisor).post(self.url(self.incident, "messages"), {"body": "Thanks"}, format="json")
        rows = self.api(self.worker).get(self.url(self.incident, "messages")).data
        self.assertEqual([(r["author"]["username"], r["body"]) for r in rows],
                         [("worker1", "Door closed"), ("supervisor1", "Thanks")])
        self.assertTrue(Notification.objects.filter(user=self.worker, title__contains="message from supervisor1").exists())
        self.assertEqual(
            self.api(self.worker).post(self.url(self.incident, "messages"), {"body": "  "}, format="json").status_code, 400)

    def test_only_people_on_the_device_can_read_or_write(self):
        stranger = self.api(make_user("worker2", Role.WORKER))
        for action in ("messages", "timeline", "readings"):
            self.assertEqual(stranger.get(self.url(self.incident, action)).status_code, 404)
        self.assertEqual(stranger.post(self.url(self.incident, "messages"), {"body": "x"}).status_code, 404)
        self.assertEqual(stranger.post(self.url(self.incident, "diagnosis"), {"cause": "other"}).status_code, 404)

    def test_work_assignment_and_timeline(self):
        worker, supervisor = self.api(self.worker), self.api(self.supervisor)
        self.assertEqual(worker.post(self.url(self.incident, "start")).status_code, 400)  # seen first
        worker.post(self.url(self.incident, "acknowledge"))
        self.assertEqual(worker.post(self.url(self.incident, "start")).status_code, 200)
        self.assertEqual(worker.post(self.url(self.incident, "assign"), {"user": self.worker.id}).status_code, 403)
        outsider = make_user("worker3", Role.WORKER)
        self.assertEqual(supervisor.post(self.url(self.incident, "assign"), {"user": outsider.id}).status_code, 400)
        self.assertEqual(supervisor.post(self.url(self.incident, "assign"), {"user": self.worker.id}).status_code, 200)
        supervisor.post(self.url(self.incident, "resolve"), {"comment": "Seal replaced"}, format="json")
        kinds = [e["kind"] for e in worker.get(self.url(self.incident, "timeline")).data]
        for kind in ("created", "diagnosis", "seen", "started", "assigned", "resolved"):
            self.assertIn(kind, kinds)

    def test_notifications_are_personal(self):
        worker = self.api(self.worker)
        self.assertEqual(worker.get("/api/v1/notifications/unread/").data["count"], 1)
        self.assertEqual(self.api(self.admin).get("/api/v1/notifications/unread/").data["count"], 0)
        item = worker.get("/api/v1/notifications/?unread=true").data["results"][0]
        self.assertEqual(self.api(self.admin).post(f"/api/v1/notifications/{item['id']}/read/").status_code, 404)
        worker.post(f"/api/v1/notifications/{item['id']}/read/")
        self.assertEqual(worker.get("/api/v1/notifications/unread/").data["count"], 0)


@NO_TELEGRAM
class EscalationTests(Base):
    def setUp(self):
        super().setUp()
        self.read(12)
        self.incident = Incident.objects.get()
        Notification.objects.all().delete()

    def at(self, minutes):
        alerts.escalate(now=self.now + timedelta(minutes=minutes))
        return sorted(Notification.objects.values_list("user__username", flat=True))

    def test_unseen_incident_climbs_one_person_at_a_time(self):
        self.assertEqual(self.at(19), [])
        self.assertEqual(self.at(21), ["worker1"])
        self.assertEqual(self.at(22), ["worker1"])  # once per step
        self.assertEqual(self.at(61), ["supervisor1", "worker1"])
        self.assertEqual(self.at(121), ["admin", "supervisor1", "worker1"])

    def test_seen_stops_escalation(self):
        self.api(self.worker).post(self.url(self.incident, "acknowledge"))
        self.assertEqual(self.at(500), [])

    def test_products_at_risk(self):
        Resource.objects.create(name="Room", device=self.device, product="Milk", exposure_limit_minutes=30)
        self.assertEqual(alerts.check_exposure(now=self.now + timedelta(minutes=29)), [])
        self.assertEqual(len(alerts.check_exposure(now=self.now + timedelta(minutes=31))), 1)
        self.assertEqual(alerts.check_exposure(now=self.now + timedelta(minutes=32)), [])
        self.incident.refresh_from_db()
        self.assertEqual(self.incident.severity, "critical")

    def test_only_admin_changes_the_delays(self):
        url, body = "/api/v1/settings/alerts/", {"reminder_minutes": 5, "supervisor_minutes": 10, "admin_minutes": 15}
        self.assertEqual(self.api(self.worker).put(url, body, format="json").status_code, 403)
        self.assertEqual(self.api(self.admin).put(url, body, format="json").status_code, 200)
        body["admin_minutes"] = 1
        self.assertEqual(self.api(self.admin).put(url, body, format="json").status_code, 400)
        self.assertEqual(self.at(6), ["worker1"])


def telegram_ok(*_args, **_kwargs):
    response = mock.MagicMock()
    response.__enter__.return_value.read.return_value = b'{"ok": true, "result": {}}'
    return response


@TELEGRAM
class TelegramTests(Base):
    def texts(self, urlopen):
        return [json.loads(c.args[0].data)["text"] for c in urlopen.call_args_list]

    @mock.patch("DHT.notifications.urlopen", side_effect=telegram_ok)
    def test_new_and_closed_incidents_reach_telegram(self, urlopen):
        incident = self.door_incident()
        self.read(5, 50, self.now + timedelta(minutes=1))
        texts = self.texts(urlopen)
        opened = next(t for t in texts if f"New incident: {incident.reference}" in t)
        self.assertIn("Probable cause", opened)
        self.assertIn("What to do", opened)
        self.assertTrue(any("back to normal" in t for t in texts))

    @mock.patch("DHT.notifications.urlopen", side_effect=telegram_ok)
    def test_reminders_stop_once_seen(self, urlopen):
        self.read(12)
        later = self.now + timedelta(minutes=10)
        self.assertEqual(len(analytics.send_due_incident_reminders(now=later)), 1)
        self.assertIn("Not seen yet", self.texts(urlopen)[-1])
        self.api(self.worker).post(self.url(Incident.objects.get(), "acknowledge"))
        self.assertEqual(analytics.send_due_incident_reminders(now=later + timedelta(minutes=10)), [])

    def test_errors_are_explained_without_the_token(self):
        error = HTTPError("https://api.telegram.org/botsecret-token/x", 401, "Unauthorized", {}, BytesIO(b"{}"))
        with mock.patch("DHT.notifications.urlopen", side_effect=error):
            response = self.api(self.admin).post("/api/v1/settings/telegram/")
            self.assertEqual(response.status_code, 502)
            self.assertIn("TELEGRAM_BOT_TOKEN", response.data["detail"])
            with self.assertLogs("DHT.notifications", level="ERROR") as logs:
                self.read(12)  # the alert is still recorded
        self.assertNotIn("secret-token", str(response.data) + "".join(logs.output))
        self.assertEqual(Incident.objects.count(), 1)
        self.assertEqual(self.api(self.worker).get("/api/v1/settings/telegram/").status_code, 403)

    def test_setup_command_finds_the_chat(self):
        from io import StringIO

        out = StringIO()
        updates = mock.MagicMock()
        updates.__enter__.return_value.read.return_value = json.dumps(
            {"ok": True, "result": [{"message": {"chat": {"id": 99, "first_name": "Me"}}}]}).encode()
        with override_settings(TELEGRAM_CHAT_ID=""), mock.patch("DHT.notifications.urlopen", return_value=updates):
            call_command("telegram_setup", stdout=out)
        self.assertIn("TELEGRAM_CHAT_ID=99", out.getvalue())
        with override_settings(TELEGRAM_BOT_TOKEN=""), self.assertRaises(CommandError):
            call_command("telegram_setup")


@NO_TELEGRAM
class ReportsAndSitesTests(Base):
    def test_journal_shows_newest_incident_first(self):
        for hours in (3, 1, 2):
            Incident.objects.create(
                device=self.device, kind=IncidentKind.OFFLINE, status=IncidentStatus.RESOLVED,
                opened_at=self.now - timedelta(hours=hours),
            )
        data = self.api(self.admin).get("/api/v1/incidents/").data
        opened = [row["opened_at"] for row in data["results"]]
        self.assertEqual(opened, sorted(opened, reverse=True))

    def test_exports_respect_access_and_neutralise_formulas(self):
        self.device.name = "=cmd()"
        self.device.save()
        self.read(12)
        for name in ("incidents", "measurements"):
            response = self.api(self.worker).get(f"/api/v1/{name}/export/")
            self.assertEqual(response.status_code, 200)
            body = b"".join(response.streaming_content).decode()
            self.assertEqual(len(body.strip().splitlines()), 2)
            self.assertIn("'=cmd()", body)
        stranger = self.api(make_user("worker2", Role.WORKER))
        body = b"".join(stranger.get("/api/v1/incidents/export/").streaming_content).decode()
        self.assertEqual(len(body.strip().splitlines()), 1)

    def test_report(self):
        self.read(12)
        data = self.api(self.worker).get("/api/v1/statistics/report/").data
        self.assertEqual(data["totals"]["incidents"], 1)
        self.assertEqual(data["totals"]["not_seen"], 1)
        self.assertEqual(len(data["sensors"]), 1)
        self.assertEqual(data["doctor"]["algorithm"], "Random forest")

    def test_cities_agencies_and_activity_log(self):
        admin = self.api(self.admin)
        city = admin.post("/api/v1/cities/", {"code": "01", "name": "City"}, format="json").data
        agency = admin.post("/api/v1/agencies/", {"code": "A", "name": "Agency", "city": city["id"]}, format="json").data
        self.assertEqual(agency["city_name"], "City")
        self.assertEqual(admin.delete(f"/api/v1/cities/{city['id']}/").status_code, 400)
        self.assertEqual(self.api(self.worker).post("/api/v1/cities/", {"code": "2", "name": "x"}).status_code, 403)
        self.assertEqual(admin.get("/api/v1/audit-logs/").data["count"], 2)
        self.assertEqual(AuditLog.objects.first().actor, self.admin)
        self.assertEqual(self.api(self.supervisor).get("/api/v1/audit-logs/").status_code, 403)
        self.assertEqual((City.objects.count(), Agency.objects.count()), (1, 1))

    def test_change_password(self):
        worker, url = self.api(self.worker), "/api/v1/auth/change-password/"
        new = "N3w-strong-pass"
        self.assertEqual(worker.post(url, {"current_password": "no", "new_password": new}).status_code, 400)
        self.assertEqual(worker.post(url, {"current_password": "S3cure-pass-1", "new_password": "123"}).status_code, 400)
        self.assertEqual(worker.post(url, {"current_password": "S3cure-pass-1", "new_password": new}).status_code, 200)
        self.worker.refresh_from_db()
        self.assertTrue(self.worker.check_password(new))
