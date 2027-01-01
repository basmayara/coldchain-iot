from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q


class Role(models.TextChoices):
    ADMIN = "admin", "Admin"
    SUPERVISOR = "supervisor", "Supervisor"
    WORKER = "worker", "Worker"


class UserProfile(models.Model):
    """Role information attached to every Django user (created by a signal)."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile"
    )
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.WORKER)
    phone = models.CharField(max_length=32, blank=True)

    def __str__(self):
        return f"{self.user.username} ({self.role})"


class ConnectivityStatus(models.TextChoices):
    UNKNOWN = "unknown", "Unknown"
    ONLINE = "online", "Online"
    OFFLINE = "offline", "Offline"


class Device(models.Model):
    uid = models.CharField(max_length=64, unique=True, help_text="Hardware identity sent in every payload.")
    name = models.CharField(max_length=120)
    location = models.CharField(max_length=200, blank=True)
    mqtt_topic = models.CharField(
        max_length=200, unique=True, help_text="Exact topic this device publishes to."
    )
    is_active = models.BooleanField(default=True)

    temp_min = models.FloatField(default=2.0)
    temp_max = models.FloatField(default=8.0)
    humidity_min = models.FloatField(default=30.0)
    humidity_max = models.FloatField(default=70.0)

    last_seen_at = models.DateTimeField(null=True, blank=True)
    connectivity_status = models.CharField(
        max_length=10, choices=ConnectivityStatus.choices, default=ConnectivityStatus.UNKNOWN
    )
    led_state = models.BooleanField(default=False)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def clean(self):
        if self.temp_min >= self.temp_max:
            raise ValidationError({"temp_max": "temp_max must be greater than temp_min."})
        if self.humidity_min >= self.humidity_max:
            raise ValidationError({"humidity_max": "humidity_max must be greater than humidity_min."})

    @property
    def control_topic(self):
        return settings.MQTT_CONTROL_TOPIC_TEMPLATE.format(uid=self.uid)

    def __str__(self):
        return f"{self.name} [{self.uid}]"


class DeviceAssignment(models.Model):
    """Links a device to a worker or supervisor who is responsible for it."""

    device = models.ForeignKey(Device, on_delete=models.CASCADE, related_name="assignments")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="device_assignments"
    )
    role = models.CharField(
        max_length=20,
        choices=[(Role.SUPERVISOR, "Supervisor"), (Role.WORKER, "Worker")],
        default=Role.WORKER,
    )
    assigned_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["device", "user"], name="unique_device_user_assignment")
        ]
        ordering = ["device_id", "role"]

    def __str__(self):
        return f"{self.user} -> {self.device} ({self.role})"


class Measurement(models.Model):
    device = models.ForeignKey(Device, on_delete=models.CASCADE, related_name="measurements")
    temperature = models.FloatField()
    humidity = models.FloatField()
    sequence = models.PositiveBigIntegerField(null=True, blank=True)
    boot_id = models.CharField(max_length=32, blank=True)
    # Unique per device: built from boot_id+sequence, or the device timestamp.
    dedup_key = models.CharField(max_length=80, null=True, blank=True)
    recorded_at = models.DateTimeField(help_text="Device time if trustworthy, otherwise reception time.")
    received_at = models.DateTimeField(help_text="Server time at which the MQTT message arrived.")

    class Meta:
        ordering = ["-recorded_at", "-id"]
        indexes = [models.Index(fields=["device", "-recorded_at"])]
        constraints = [
            models.UniqueConstraint(
                fields=["device", "dedup_key"],
                condition=Q(dedup_key__isnull=False),
                name="unique_measurement_per_device",
            )
        ]

    def __str__(self):
        return f"{self.device.uid} {self.temperature}C {self.humidity}% @ {self.recorded_at:%Y-%m-%d %H:%M:%S}"


class ConnectivityLog(models.Model):
    device = models.ForeignKey(Device, on_delete=models.CASCADE, related_name="connectivity_logs")
    status = models.CharField(max_length=10, choices=ConnectivityStatus.choices)
    changed_at = models.DateTimeField()
    note = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-changed_at", "-id"]

    def __str__(self):
        return f"{self.device.uid} {self.status} @ {self.changed_at}"


class IncidentKind(models.TextChoices):
    TEMP_HIGH = "temp_high", "Temperature too high"
    TEMP_LOW = "temp_low", "Temperature too low"
    HUMIDITY_HIGH = "humidity_high", "Humidity too high"
    HUMIDITY_LOW = "humidity_low", "Humidity too low"
    TEMP_ANOMALY = "temp_anomaly", "Unusual temperature pattern"
    HUMIDITY_ANOMALY = "humidity_anomaly", "Unusual humidity pattern"
    OFFLINE = "offline", "Device offline"


class IncidentStatus(models.TextChoices):
    OPEN = "open", "Open"
    ACKNOWLEDGED = "acknowledged", "Acknowledged"
    RESOLVED = "resolved", "Resolved"


class Incident(models.Model):
    device = models.ForeignKey(Device, on_delete=models.CASCADE, related_name="incidents")
    kind = models.CharField(max_length=20, choices=IncidentKind.choices)
    status = models.CharField(max_length=20, choices=IncidentStatus.choices, default=IncidentStatus.OPEN)
    message = models.CharField(max_length=255, blank=True)
    threshold = models.FloatField(null=True, blank=True)
    first_value = models.FloatField(null=True, blank=True)
    peak_value = models.FloatField(null=True, blank=True)
    last_value = models.FloatField(null=True, blank=True)
    last_telegram_alert_at = models.DateTimeField(null=True, blank=True)
    opened_at = models.DateTimeField()
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    acknowledged_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    auto_resolved = models.BooleanField(default=False)
    comment = models.TextField(blank=True, help_text="Resolution note. The discussion is in IncidentMessage.")
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="assigned_incidents",
    )
    work_started_at = models.DateTimeField(null=True, blank=True)
    escalation_level = models.PositiveSmallIntegerField(default=0)
    products_at_risk = models.BooleanField(default=False)

    class Meta:
        ordering = ["-opened_at", "-id"]
        constraints = [
            models.UniqueConstraint(
                fields=["device", "kind"],
                condition=~Q(status="resolved"),
                name="one_active_incident_per_device_kind",
            )
        ]

    @property
    def is_active(self):
        return self.status != IncidentStatus.RESOLVED

    @property
    def reference(self):
        return f"INC-{self.pk:05d}"

    @property
    def severity(self):
        """Critical when far outside the limit or when products are at risk."""
        if self.products_at_risk:
            return "critical"
        if self.kind == IncidentKind.OFFLINE or self.threshold is None or self.peak_value is None:
            return "warning"
        margin = 2 if self.kind.startswith("temp") else 10
        return "critical" if abs(self.peak_value - self.threshold) >= margin else "warning"

    def __str__(self):
        return f"{self.device.uid} {self.kind} ({self.status})"


class ResourceKind(models.TextChoices):
    COLD_ROOM = "cold_room", "Cold room"
    FREEZER = "freezer", "Freezer"
    FRIDGE = "fridge", "Refrigerator"
    TRUCK = "truck", "Refrigerated truck"
    CONTAINER = "container", "Container"
    OTHER = "other", "Other"


class City(models.Model):
    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=120)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "cities"

    def __str__(self):
        return self.name


class Agency(models.Model):
    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=120)
    city = models.ForeignKey(City, on_delete=models.PROTECT, related_name="agencies")
    address = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "agencies"

    def __str__(self):
        return f"{self.name} ({self.city})"


class Resource(models.Model):
    """A physical asset being monitored (cold room, truck, freezer...)."""

    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=20, choices=ResourceKind.choices, default=ResourceKind.COLD_ROOM)
    location = models.CharField(max_length=200, blank=True)
    description = models.TextField(blank=True)
    capacity = models.CharField(max_length=60, blank=True)
    device = models.ForeignKey(
        Device, null=True, blank=True, on_delete=models.SET_NULL, related_name="resources"
    )
    agency = models.ForeignKey(
        Agency, null=True, blank=True, on_delete=models.SET_NULL, related_name="resources"
    )
    product = models.CharField(max_length=120, blank=True, help_text="What is stored here.")
    exposure_limit_minutes = models.PositiveIntegerField(
        null=True, blank=True, help_text="Longest time the product may stay out of range."
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class IncidentMessage(models.Model):
    """One message in the discussion about an incident. Writing one is not "seen"."""

    incident = models.ForeignKey(Incident, on_delete=models.CASCADE, related_name="messages")
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    body = models.TextField(max_length=2000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]


class IncidentEvent(models.Model):
    """Timeline entry: what happened to an incident, when and by whom."""

    incident = models.ForeignKey(Incident, on_delete=models.CASCADE, related_name="events")
    kind = models.CharField(max_length=20)
    text = models.CharField(max_length=500)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    at = models.DateTimeField()

    class Meta:
        ordering = ["at", "id"]


class Cause(models.TextChoices):
    DOOR_OPEN = "door_open", "Door left open"
    WARM_LOAD = "warm_load", "Warm goods or heat source"
    COOLING_FAILURE = "cooling_failure", "Cooling unit problem"
    OVERCOOLING = "overcooling", "Thermostat set too cold"
    MOISTURE = "moisture", "Water or damaged door seal"
    SENSOR_FAULT = "sensor_fault", "Sensor problem"
    CONNECTION_LOST = "connection_lost", "Power or network problem"
    OTHER = "other", "Another cause"
    UNKNOWN = "unknown", "Not enough data yet"


class Diagnosis(models.Model):
    """Incident Doctor's suggestion, and the answer a person gave to it."""

    incident = models.OneToOneField(Incident, on_delete=models.CASCADE, related_name="diagnosis")
    cause = models.CharField(max_length=20, choices=Cause.choices)
    confidence = models.FloatField(null=True, blank=True)
    explanation = models.CharField(max_length=300)
    action = models.CharField(max_length=300)
    alternatives = models.JSONField(default=list, blank=True)
    features = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True)
    feedback_cause = models.CharField(max_length=20, choices=Cause.choices, blank=True)
    feedback_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    feedback_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name_plural = "diagnoses"


class Notification(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications")
    incident = models.ForeignKey(
        Incident, null=True, blank=True, on_delete=models.CASCADE, related_name="notifications"
    )
    level = models.CharField(max_length=10, default="info")
    title = models.CharField(max_length=200)
    body = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["user", "read_at"])]


class EscalationSettings(models.Model):
    """Single row: minutes an incident may stay unseen before the next person is alerted."""

    reminder_minutes = models.PositiveIntegerField(default=20)
    supervisor_minutes = models.PositiveIntegerField(default=60)
    admin_minutes = models.PositiveIntegerField(default=120)

    @classmethod
    def load(cls):
        return cls.objects.get_or_create(pk=1)[0]


class AuditLog(models.Model):
    """Who changed what in the configuration."""

    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    action = models.CharField(max_length=60)
    target = models.CharField(max_length=200)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-at", "-id"]
