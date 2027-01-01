import json
from datetime import timedelta
from io import StringIO
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .analytics import detect_offline_devices, evaluate_measurement, overview, send_due_incident_reminders
from .models import (
    ConnectivityLog,
    ConnectivityStatus,
    Device,
    DeviceAssignment,
    Incident,
    IncidentKind,
    IncidentStatus,
    Measurement,
    Notification,
    Resource,
    Role,
    UserProfile,
)
from .notifications import send_telegram_incident_alert
from .services import PayloadError, parse_payload, process_mqtt_message

User = get_user_model()
TOPIC = "coldchain/sensors/dev-1"


def payload(**overrides):
    data = {"uid": "dev-1", "temperature": 5.0, "humidity": 50.0, "seq": 1, "boot": "b1"}
    data.update(overrides)
    return json.dumps(data).encode()


def make_user(username, role):
    user = User.objects.create_user(username=username, password="S3cure-pass-1")
    UserProfile.objects.update_or_create(user=user, defaults={"role": role})
    return user


class PayloadValidationTests(TestCase):
    def test_valid_payload(self):
        data = parse_payload(payload())
        self.assertEqual(data["uid"], "dev-1")
        self.assertEqual(data["temperature"], 5.0)

    def test_invalid_payloads(self):
        bad = [
            b"not json", b"[1,2]", json.dumps({"temperature": 1, "humidity": 2}).encode(),
            payload(temperature="hot"), payload(humidity=150), payload(temperature=True),
            payload(seq=-1), b'{"uid":"x","temperature":NaN,"humidity":1}',
            b"\xff\xfe", b"{" + b" " * 2000 + b"}",
        ]
        for raw in bad:
            with self.subTest(raw=raw[:40]):
                with self.assertRaises(PayloadError):
                    parse_payload(raw)


class IngestionTests(TestCase):
    def setUp(self):
        self.device = Device.objects.create(
            uid="dev-1", name="Fridge", mqtt_topic=TOPIC,
            temp_min=2, temp_max=8, humidity_min=30, humidity_max=70,
        )

    def test_stores_measurement_and_marks_online(self):
        result = process_mqtt_message(TOPIC, payload())
        self.assertEqual(result.status, "stored")
        self.device.refresh_from_db()
        self.assertEqual(self.device.connectivity_status, ConnectivityStatus.ONLINE)
        self.assertIsNotNone(self.device.last_seen_at)
        self.assertEqual(Measurement.objects.count(), 1)
        self.assertEqual(ConnectivityLog.objects.filter(status="online").count(), 1)

    def test_rejects_retained_messages(self):
        result = process_mqtt_message(TOPIC, payload(), retain=True)
        self.assertEqual(result.status, "rejected")
        self.assertEqual(Measurement.objects.count(), 0)

    def test_rejects_unknown_inactive_and_wrong_topic(self):
        self.assertEqual(process_mqtt_message(TOPIC, payload(uid="ghost")).reason, "unknown device")
        self.assertEqual(process_mqtt_message("coldchain/sensors/other", payload()).reason, "topic mismatch")
        self.device.is_active = False
        self.device.save()
        self.assertEqual(process_mqtt_message(TOPIC, payload()).reason, "inactive device")
        self.assertEqual(Measurement.objects.count(), 0)

    def test_rejects_invalid_json(self):
        self.assertEqual(process_mqtt_message(TOPIC, b"{oops").status, "rejected")

    def test_duplicates_are_ignored(self):
        self.assertEqual(process_mqtt_message(TOPIC, payload(seq=7)).status, "stored")
        self.assertEqual(process_mqtt_message(TOPIC, payload(seq=7)).status, "duplicate")
        # same sequence after a reboot (new boot id) is a new reading
        self.assertEqual(process_mqtt_message(TOPIC, payload(seq=7, boot="b2")).status, "stored")
        self.assertEqual(Measurement.objects.count(), 2)

    def test_reception_timestamp_and_clock_skew(self):
        received = timezone.now()
        far_future = int((received + timedelta(days=3)).timestamp())
        m = process_mqtt_message(TOPIC, payload(ts=far_future), received_at=received).measurement
        self.assertEqual(m.received_at, received)
        self.assertEqual(m.recorded_at, received)  # untrusted device clock ignored
        close = int((received - timedelta(seconds=30)).timestamp())
        m2 = process_mqtt_message(TOPIC, payload(seq=2, ts=close), received_at=received).measurement
        self.assertEqual(int(m2.recorded_at.timestamp()), close)

    def test_led_state_reported_by_device(self):
        process_mqtt_message(TOPIC, payload(led="on"))
        self.device.refresh_from_db()
        self.assertTrue(self.device.led_state)


@override_settings(
    INCIDENT_HYSTERESIS_TEMPERATURE=0.5,
    INCIDENT_HYSTERESIS_HUMIDITY=2.0,
    TELEGRAM_BOT_TOKEN="",
    TELEGRAM_CHAT_ID="",
)
class IncidentTests(TestCase):
    def setUp(self):
        self.device = Device.objects.create(
            uid="dev-1", name="Fridge", mqtt_topic=TOPIC,
            temp_min=2, temp_max=8, humidity_min=30, humidity_max=70,
        )
        self.seq = 0

    def send(self, temperature, humidity=50.0):
        self.seq += 1
        return process_mqtt_message(TOPIC, payload(seq=self.seq, temperature=temperature, humidity=humidity))

    def test_breach_opens_single_incident_and_tracks_peak(self):
        self.send(9.0)
        self.send(10.5)
        self.send(9.2)
        incidents = Incident.objects.filter(kind=IncidentKind.TEMP_HIGH)
        self.assertEqual(incidents.count(), 1)
        incident = incidents.get()
        self.assertEqual(incident.status, IncidentStatus.OPEN)
        self.assertEqual(incident.peak_value, 10.5)
        self.assertEqual(incident.last_value, 9.2)

    def test_persistent_anomaly_opens_and_recovers_after_normal_readings(self):
        for _ in range(22):
            self.send(5.0, 50.0)

        self.send(7.5, 65.0)
        self.assertFalse(Incident.objects.filter(kind__in=[
            IncidentKind.TEMP_ANOMALY, IncidentKind.HUMIDITY_ANOMALY,
        ]).exists())

        self.send(7.5, 65.0)
        temp_incident = Incident.objects.get(kind=IncidentKind.TEMP_ANOMALY)
        humidity_incident = Incident.objects.get(kind=IncidentKind.HUMIDITY_ANOMALY)
        self.assertEqual(temp_incident.status, IncidentStatus.OPEN)
        self.assertEqual(humidity_incident.status, IncidentStatus.OPEN)
        self.assertIn("baseline 5.0°C", temp_incident.message)

        self.send(5.0, 50.0)
        self.send(5.0, 50.0)
        self.send(5.0, 50.0)
        temp_incident.refresh_from_db()
        humidity_incident.refresh_from_db()
        self.assertEqual(temp_incident.status, IncidentStatus.RESOLVED)
        self.assertEqual(humidity_incident.status, IncidentStatus.RESOLVED)

    def test_demo_measurements_are_not_used_as_anomaly_baseline(self):
        now = timezone.now()
        for index in range(22):
            recorded_at = now - timedelta(seconds=10 * (22 - index))
            Measurement.objects.create(
                device=self.device,
                temperature=5.0,
                humidity=50.0,
                boot_id="demo",
                dedup_key=f"demo:{index}",
                recorded_at=recorded_at,
                received_at=recorded_at,
            )

        self.send(7.5, 65.0)
        self.send(7.5, 65.0)
        self.assertFalse(Incident.objects.filter(kind__in=[
            IncidentKind.TEMP_ANOMALY, IncidentKind.HUMIDITY_ANOMALY,
        ]).exists())

    @mock.patch("DHT.analytics.send_telegram_incident_alert")
    def test_new_incident_sends_one_telegram_alert(self, send_alert):
        self.send(9.0)
        self.send(10.5)
        send_alert.assert_called_once()
        self.assertEqual(send_alert.call_args.args[0].kind, IncidentKind.TEMP_HIGH)

    def test_hysteresis_before_resolution(self):
        self.send(9.0)
        self.send(7.8)  # back under max but inside the 0.5 hysteresis band
        incident = Incident.objects.get(kind=IncidentKind.TEMP_HIGH)
        self.assertEqual(incident.status, IncidentStatus.OPEN)
        self.send(7.4)  # below max - hysteresis -> resolved
        incident.refresh_from_db()
        self.assertEqual(incident.status, IncidentStatus.RESOLVED)
        self.assertTrue(incident.auto_resolved)
        # a new breach later opens a new incident
        self.send(8.6)
        self.assertEqual(Incident.objects.filter(kind=IncidentKind.TEMP_HIGH).count(), 2)

    def test_low_and_humidity_incidents(self):
        self.send(1.0, humidity=80)
        kinds = set(Incident.objects.values_list("kind", flat=True))
        self.assertEqual(kinds, {IncidentKind.TEMP_LOW, IncidentKind.HUMIDITY_HIGH})
        self.send(2.2, humidity=69)  # inside bands: still open
        self.assertEqual(Incident.objects.exclude(status="resolved").count(), 2)
        self.send(3.0, humidity=60)
        self.assertEqual(Incident.objects.exclude(status="resolved").count(), 0)

    def test_offline_detection_and_recovery(self):
        self.send(5.0)
        later = timezone.now() + timedelta(seconds=301)
        marked = detect_offline_devices(now=later, timeout_seconds=300)
        self.assertEqual([d.uid for d in marked], ["dev-1"])
        self.device.refresh_from_db()
        self.assertEqual(self.device.connectivity_status, ConnectivityStatus.OFFLINE)
        offline = Incident.objects.get(kind=IncidentKind.OFFLINE)
        self.assertEqual(offline.status, IncidentStatus.OPEN)
        # second pass does not duplicate
        self.assertEqual(detect_offline_devices(now=later, timeout_seconds=300), [])
        # a new message brings it back online and resolves the incident
        self.send(5.0)
        offline.refresh_from_db()
        self.assertEqual(offline.status, IncidentStatus.RESOLVED)

    def test_monitor_command_once(self):
        out = StringIO()
        call_command("monitor_incidents", "--once", stdout=out)
        self.assertIn("Monitoring pass complete", out.getvalue())

    @override_settings(
        TELEGRAM_BOT_TOKEN="test-token",
        TELEGRAM_CHAT_ID="test-chat",
        TELEGRAM_ALERT_REPEAT_SECONDS=300,
    )
    @mock.patch("DHT.analytics.send_telegram_incident_alert", return_value=True)
    def test_telegram_reminders_repeat_only_after_five_minutes(self, send_alert):
        now = timezone.now()
        incident = Incident.objects.create(
            device=self.device,
            kind=IncidentKind.TEMP_HIGH,
            status=IncidentStatus.OPEN,
            opened_at=now - timedelta(minutes=10),
            last_telegram_alert_at=now - timedelta(minutes=5),
        )

        self.assertEqual(send_due_incident_reminders(now=now - timedelta(seconds=1)), [])
        self.assertEqual(send_due_incident_reminders(now=now), [incident.pk])
        self.assertEqual(send_due_incident_reminders(now=now + timedelta(seconds=299)), [])
        self.assertEqual(send_due_incident_reminders(now=now + timedelta(seconds=300)), [incident.pk])
        self.assertEqual(send_alert.call_count, 2)
        self.assertEqual(send_alert.call_args.args[0], incident)


@override_settings(TELEGRAM_BOT_TOKEN="", TELEGRAM_CHAT_ID="")
class ApiTests(TestCase):
    def setUp(self):
        cache.clear()  # reset login throttling between tests
        self.client = APIClient()
        self.admin = make_user("admin", Role.ADMIN)
        self.supervisor = make_user("supervisor1", Role.SUPERVISOR)
        self.worker = make_user("worker1", Role.WORKER)
        self.other_worker = make_user("worker2", Role.WORKER)
        self.device = Device.objects.create(uid="dev-1", name="Fridge", mqtt_topic=TOPIC)
        self.hidden = Device.objects.create(uid="dev-2", name="Hidden", mqtt_topic="coldchain/sensors/dev-2")
        DeviceAssignment.objects.create(device=self.device, user=self.worker, role=Role.WORKER)
        DeviceAssignment.objects.create(device=self.device, user=self.supervisor, role=Role.SUPERVISOR)
        process_mqtt_message(TOPIC, payload(temperature=12.0))

    def login(self, username):
        response = self.client.post(
            "/api/v1/auth/token/", {"username": username, "password": "S3cure-pass-1"}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.data['access']}")
        return response.data

    def test_unauthenticated_requests_return_401(self):
        for url in ["/api/v1/devices/", "/api/v1/measurements/", "/api/v1/incidents/",
                    "/api/v1/statistics/overview/", "/api/v1/users/", "/api/v1/resources/"]:
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).status_code, 401)
        self.assertEqual(self.client.get("/api/v1/health/").status_code, 200)

    def test_login_refresh_and_me(self):
        data = self.login("supervisor1")
        self.assertEqual(data["user"]["role"], "supervisor")
        refreshed = self.client.post("/api/v1/auth/token/refresh/", {"refresh": data["refresh"]}, format="json")
        self.assertEqual(refreshed.status_code, 200)
        self.assertEqual(self.client.get("/api/v1/auth/me/").data["username"], "supervisor1")

    def test_bad_credentials(self):
        response = self.client.post("/api/v1/auth/token/", {"username": "admin", "password": "nope"}, format="json")
        self.assertEqual(response.status_code, 401)

    def test_admin_sees_all_devices_paginated(self):
        self.login("admin")
        response = self.client.get("/api/v1/devices/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 2)
        self.assertIn("results", response.data)

    def test_worker_sees_only_assigned_devices(self):
        self.login("worker1")
        response = self.client.get("/api/v1/devices/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([d["uid"] for d in response.data["results"]], ["dev-1"])
        self.assertEqual(self.client.get(f"/api/v1/devices/{self.hidden.id}/").status_code, 404)
        self.login("worker2")
        self.assertEqual(self.client.get("/api/v1/devices/").data["count"], 0)

    def test_only_admin_can_create_devices(self):
        body = {"uid": "dev-3", "name": "New", "mqtt_topic": "coldchain/sensors/dev-3"}
        self.login("worker1")
        self.assertEqual(self.client.post("/api/v1/devices/", body, format="json").status_code, 403)
        self.login("supervisor1")
        self.assertEqual(self.client.post("/api/v1/devices/", body, format="json").status_code, 403)
        self.login("admin")
        self.assertEqual(self.client.post("/api/v1/devices/", body, format="json").status_code, 201)

    def test_device_validation(self):
        self.login("admin")
        bad = {"uid": "d", "name": "x", "mqtt_topic": "coldchain/#", "temp_min": 5, "temp_max": 1}
        response = self.client.post("/api/v1/devices/", bad, format="json")
        self.assertEqual(response.status_code, 400)

    def test_supervisor_can_tune_thresholds(self):
        self.login("supervisor1")
        response = self.client.patch(
            f"/api/v1/devices/{self.device.id}/thresholds/", {"temp_max": 9.5, "name": "hack"}, format="json"
        )
        self.assertEqual(response.status_code, 200)
        self.device.refresh_from_db()
        self.assertEqual(self.device.temp_max, 9.5)
        self.assertEqual(self.device.name, "Fridge")

    @mock.patch("DHT.services.mqtt_publish")
    def test_led_control_publishes_to_control_topic(self, publish):
        self.login("worker1")
        url = f"/api/v1/devices/{self.device.id}/led/"
        self.assertEqual(self.client.post(url, {"state": "on"}, format="json").status_code, 403)
        self.login("supervisor1")
        response = self.client.post(url, {"state": "on"}, format="json")
        self.assertEqual(response.status_code, 200)
        topic, body = publish.call_args.args[:2]
        self.assertEqual(topic, "coldchain/control/dev-1/led")
        self.assertEqual(json.loads(body)["led"], "on")
        self.assertTrue(publish.call_args.kwargs["retain"])
        response = self.client.post(url, {"state": "toggle"}, format="json")
        self.assertFalse(response.data["led_state"])
        self.assertEqual(self.client.post(url, {"state": "blink"}, format="json").status_code, 400)

    @mock.patch("DHT.services.mqtt_publish", side_effect=OSError("connection refused"))
    def test_led_control_broker_down(self, _publish):
        self.login("admin")
        response = self.client.post(f"/api/v1/devices/{self.device.id}/led/", {"state": "on"}, format="json")
        self.assertEqual(response.status_code, 503)

    def test_incident_workflow(self):
        incident = Incident.objects.get(kind=IncidentKind.TEMP_HIGH)
        self.login("worker1")
        listed = self.client.get("/api/v1/incidents/?active=true")
        self.assertEqual(listed.data["count"], 1)
        self.assertEqual(
            self.client.post(f"/api/v1/incidents/{incident.id}/acknowledge/", {"comment": "door"}, format="json").status_code,
            200,
        )
        self.assertEqual(self.client.post(f"/api/v1/incidents/{incident.id}/resolve/").status_code, 403)
        self.login("supervisor1")
        response = self.client.post(f"/api/v1/incidents/{incident.id}/resolve/", {"comment": "fixed"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["status"], "resolved")
        self.assertFalse(response.data["auto_resolved"])

    def test_measurements_and_statistics(self):
        self.login("worker1")
        self.assertEqual(self.client.get("/api/v1/measurements/").data["count"], 1)
        self.assertEqual(len(self.client.get(f"/api/v1/devices/{self.device.id}/measurements/").data), 1)
        stats = self.client.get("/api/v1/statistics/overview/?hours=24").data
        self.assertEqual(stats["measurements"]["count"], 1)
        self.assertEqual(stats["measurements"]["compliance_rate"], 0.0)
        self.assertEqual(stats["incidents"]["open"], 1)
        self.assertEqual(len(self.client.get("/api/v1/statistics/timeseries/").data), 1)
        self.assertEqual(len(self.client.get("/api/v1/statistics/devices/").data), 1)
        self.assertEqual(self.client.get("/api/v1/statistics/overview/?hours=abc").status_code, 400)

    def test_user_management_admin_only(self):
        self.login("supervisor1")
        self.assertEqual(self.client.get("/api/v1/users/").status_code, 403)
        self.login("admin")
        response = self.client.post(
            "/api/v1/users/", {"username": "newsup", "password": "An0ther-pass!", "role": "supervisor"}, format="json"
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.data["role"], "supervisor")
        self.assertNotIn("password", response.data)
        user_id = response.data["id"]
        self.assertEqual(
            self.client.patch(f"/api/v1/users/{user_id}/", {"role": "worker"}, format="json").data["role"], "worker"
        )
        self.assertEqual(self.client.delete(f"/api/v1/users/{self.admin.id}/").status_code, 400)

    def test_resources(self):
        self.login("worker1")
        body = {"name": "Room 1", "kind": "cold_room", "device": self.device.id}
        self.assertEqual(self.client.post("/api/v1/resources/", body, format="json").status_code, 403)
        self.login("supervisor1")
        self.assertEqual(self.client.post("/api/v1/resources/", body, format="json").status_code, 201)
        hidden = {"name": "Room 2", "kind": "cold_room", "device": self.hidden.id}
        self.assertEqual(self.client.post("/api/v1/resources/", hidden, format="json").status_code, 400)
        Resource.objects.create(name="Secret", device=self.hidden)
        self.login("worker1")
        names = [r["name"] for r in self.client.get("/api/v1/resources/").data["results"]]
        self.assertEqual(names, ["Room 1"])


@override_settings(TELEGRAM_BOT_TOKEN="", TELEGRAM_CHAT_ID="")
class DemoCommandTests(TestCase):
    def test_create_demo_is_idempotent(self):
        out = StringIO()
        call_command("create_demo", "--password", "Demo-pass-123", "--hours", "2", stdout=out)
        call_command("create_demo", "--password", "Demo-pass-123", "--hours", "2", stdout=out)
        self.assertEqual(User.objects.filter(username__in=["admin", "supervisor1", "worker1"]).count(), 3)
        self.assertFalse(User.objects.exclude(email="").exists())
        self.assertEqual(Device.objects.count(), 1)  # one room, ready to test
        self.assertEqual(Measurement.objects.count(), 24)
        call_command("create_demo", "--password", "Demo-pass-123", "--hours", "2", "--all", stdout=out)
        self.assertEqual(Device.objects.count(), 3)
        self.assertEqual(Measurement.objects.count(), 3 * 24)
        self.assertFalse(Notification.objects.exists())  # old demo data alerts nobody
        self.assertEqual(User.objects.get(username="worker1").profile.role, Role.WORKER)
        self.assertTrue(overview(Device.objects.all())["measurements"]["count"] > 0)


class TelegramNotificationTests(TestCase):
    def setUp(self):
        self.device = Device.objects.create(
            uid="dev-telegram", name="Cold Room", location="Warehouse",
            mqtt_topic="coldchain/sensors/dev-telegram",
        )
        self.incident = Incident.objects.create(
            device=self.device, kind=IncidentKind.TEMP_HIGH, threshold=8,
            first_value=12.5, peak_value=12.5, last_value=12.5, opened_at=timezone.now(),
        )

    @override_settings(TELEGRAM_BOT_TOKEN="test-token", TELEGRAM_CHAT_ID="test-chat")
    @mock.patch("DHT.notifications.urlopen")
    def test_sends_incident_message_to_configured_chat(self, urlopen):
        response = mock.MagicMock()
        response.read.return_value = b'{"ok":true}'
        urlopen.return_value.__enter__.return_value = response

        self.assertTrue(send_telegram_incident_alert(self.incident))

        request = urlopen.call_args.args[0]
        body = json.loads(request.data)
        self.assertEqual(body["chat_id"], "test-chat")
        self.assertIn("Temperature too high", body["text"])
        self.assertIn("12.5 C", body["text"])
        self.assertEqual(urlopen.call_args.kwargs["timeout"], 5)

    @override_settings(TELEGRAM_BOT_TOKEN="", TELEGRAM_CHAT_ID="")
    @mock.patch("DHT.notifications.urlopen")
    def test_missing_credentials_skips_with_warning(self, urlopen):
        with self.assertLogs("DHT.notifications", level="WARNING"):
            self.assertFalse(send_telegram_incident_alert(self.incident))
        urlopen.assert_not_called()

    @override_settings(TELEGRAM_BOT_TOKEN="test-token", TELEGRAM_CHAT_ID="test-chat")
    @mock.patch("DHT.notifications.urlopen", side_effect=OSError("network unavailable"))
    def test_network_failure_is_logged_without_failing_incident_creation(self, _urlopen):
        with self.assertLogs("DHT.notifications", level="ERROR"):
            self.assertFalse(send_telegram_incident_alert(self.incident))


@override_settings(TELEGRAM_BOT_TOKEN="", TELEGRAM_CHAT_ID="")
class EvaluateDirectTests(TestCase):
    def test_evaluate_returns_opened_and_resolved(self):
        device = Device.objects.create(uid="d", name="d", mqtt_topic="t/d")
        now = timezone.now()
        m = Measurement.objects.create(device=device, temperature=20, humidity=50, recorded_at=now, received_at=now)
        self.assertEqual(len(evaluate_measurement(m)["opened"]), 1)
        m2 = Measurement.objects.create(device=device, temperature=5, humidity=50, recorded_at=now, received_at=now)
        self.assertEqual(len(evaluate_measurement(m2)["resolved"]), 1)
