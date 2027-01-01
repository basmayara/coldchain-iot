import os
import random
import secrets
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from DHT.analytics import evaluate_measurement
from DHT.models import (
    Agency,
    City,
    ConnectivityStatus,
    Device,
    DeviceAssignment,
    Measurement,
    Resource,
    ResourceKind,
    Role,
    UserProfile,
)

User = get_user_model()

DEMO_USERS = [
    ("admin", Role.ADMIN),
    ("supervisor1", Role.SUPERVISOR),
    ("worker1", Role.WORKER),
]

# The first one is the test room; the others are added with --all.
DEMO_DEVICES = [
    # uid, name, location, temp range, humidity range
    ("esp8266-coldroom-01", "Cold room A", "Warehouse - zone 1", (2.0, 8.0), (30.0, 70.0)),
    ("esp8266-freezer-01", "Freezer B", "Warehouse - zone 2", (-25.0, -15.0), (20.0, 80.0)),
    ("esp8266-truck-01", "Truck 01", "Fleet", (2.0, 8.0), (30.0, 75.0)),
]


class Command(BaseCommand):
    help = "Create demo users, one ready-to-use cold room and 24h of synthetic measurements."

    def add_arguments(self, parser):
        parser.add_argument("--password", default=None, help="Password for all demo users (else DEMO_PASSWORD or random).")
        parser.add_argument("--no-measurements", action="store_true")
        parser.add_argument("--all", action="store_true", help="Also create the demo freezer and truck.")
        parser.add_argument("--hours", type=int, default=24)

    @transaction.atomic
    def handle(self, *args, **options):
        password = options["password"] or os.environ.get("DEMO_PASSWORD") or secrets.token_urlsafe(9)
        users = {}
        for username, role in DEMO_USERS:
            user, created = User.objects.get_or_create(username=username)
            user.is_staff = role == Role.ADMIN
            user.is_superuser = role == Role.ADMIN
            user.set_password(password)
            user.save()
            UserProfile.objects.update_or_create(user=user, defaults={"role": role})
            users[username] = user
            self.stdout.write(f"{'Created' if created else 'Updated'} user {username} ({role})")

        rng = random.Random(42)
        now = timezone.now()
        city, _ = City.objects.get_or_create(code="C01", defaults={"name": "Demo city"})
        agency, _ = Agency.objects.get_or_create(code="A01", defaults={"name": "Main agency", "city": city})
        demo_devices = DEMO_DEVICES if options["all"] else DEMO_DEVICES[:1]
        for uid, name, location, (t_min, t_max), (h_min, h_max) in demo_devices:
            device, _ = Device.objects.update_or_create(
                uid=uid,
                defaults=dict(
                    name=name, location=location, mqtt_topic=f"coldchain/sensors/{uid}",
                    temp_min=t_min, temp_max=t_max, humidity_min=h_min, humidity_max=h_max,
                    is_active=True,
                ),
            )
            for username in ("supervisor1", "worker1"):
                DeviceAssignment.objects.get_or_create(
                    device=device, user=users[username],
                    defaults={"role": Role.SUPERVISOR if username == "supervisor1" else Role.WORKER},
                )
            Resource.objects.get_or_create(
                name=f"{name} storage",
                defaults=dict(
                    kind=ResourceKind.TRUCK if "truck" in uid else (
                        ResourceKind.FREEZER if "freezer" in uid else ResourceKind.COLD_ROOM),
                    location=location, device=device, capacity="10 pallets",
                    agency=agency, product="Dairy products", exposure_limit_minutes=60,
                ),
            )

            if options["no_measurements"] or device.measurements.exists():
                continue
            mid_t, mid_h = (t_min + t_max) / 2, (h_min + h_max) / 2
            points = options["hours"] * 12  # one reading every 5 minutes
            for i in range(points):
                ts = now - timedelta(minutes=5 * (points - i))
                temp = mid_t + rng.uniform(-1.5, 1.5)
                humidity = mid_h + rng.uniform(-8, 8)
                step = i - (points - 40)
                if uid.endswith("coldroom-01") and 0 <= step < 10:
                    # simulated door left open: warm, humid air comes in, then it is closed
                    share = min(1, (step + 1) / 4) if step < 7 else (10 - step) / 4
                    temp = mid_t + share * (t_max + 1.8 - mid_t) + rng.uniform(-0.2, 0.2)
                    humidity = mid_h + share * (h_max - 2 - mid_h) + rng.uniform(-1, 1)
                m = Measurement.objects.create(
                    device=device, temperature=round(temp, 1),
                    humidity=round(humidity, 1),
                    sequence=i, boot_id="demo", dedup_key=f"s:demo:{i}",
                    recorded_at=ts, received_at=ts,
                )
                evaluate_measurement(m, notify=False)  # history: alert nobody
            device.last_seen_at = now
            device.connectivity_status = ConnectivityStatus.ONLINE
            device.save()

        self.stdout.write(self.style.SUCCESS("Demo data ready."))
        self.stdout.write(f"Demo accounts: admin, supervisor1, worker1 / password: {password}")
