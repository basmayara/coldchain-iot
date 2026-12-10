from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer

from .models import (
    ConnectivityLog,
    Device,
    DeviceAssignment,
    Incident,
    Measurement,
    Resource,
    Role,
    UserProfile,
)
from .permissions import get_role

User = get_user_model()


class RoleTokenObtainPairSerializer(TokenObtainPairSerializer):
    """Adds username and role claims to the JWT and the login response."""

    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        token["username"] = user.username
        token["role"] = get_role(user)
        return token

    def validate(self, attrs):
        data = super().validate(attrs)
        data["user"] = UserSerializer(self.user).data
        return data


class UserSerializer(serializers.ModelSerializer):
    role = serializers.ChoiceField(choices=Role.choices, required=False)
    phone = serializers.CharField(required=False, allow_blank=True, max_length=32)
    password = serializers.CharField(write_only=True, required=False, style={"input_type": "password"})

    class Meta:
        model = User
        fields = [
            "id", "username", "first_name", "last_name", "email", "is_active",
            "role", "phone", "password", "date_joined", "last_login",
        ]
        read_only_fields = ["date_joined", "last_login"]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["role"] = get_role(instance)
        profile = getattr(instance, "profile", None)
        data["phone"] = profile.phone if profile else ""
        return data

    def validate_password(self, value):
        validate_password(value)
        return value

    def validate(self, attrs):
        if self.instance is None and not attrs.get("password"):
            raise serializers.ValidationError({"password": "A password is required for new users."})
        return attrs

    def _save_profile(self, user, role, phone):
        profile, _ = UserProfile.objects.get_or_create(user=user)
        if role is not None:
            profile.role = role
        if phone is not None:
            profile.phone = phone
        profile.save()
        user.profile = profile  # refresh the cached reverse relation
        user.is_staff = profile.role == Role.ADMIN
        user.save(update_fields=["is_staff"])

    def create(self, validated_data):
        role = validated_data.pop("role", Role.WORKER)
        phone = validated_data.pop("phone", "")
        password = validated_data.pop("password")
        user = User(**validated_data)
        user.set_password(password)
        user.save()
        self._save_profile(user, role, phone)
        return user

    def update(self, instance, validated_data):
        role = validated_data.pop("role", None)
        phone = validated_data.pop("phone", None)
        password = validated_data.pop("password", None)
        for key, value in validated_data.items():
            setattr(instance, key, value)
        if password:
            instance.set_password(password)
        instance.save()
        self._save_profile(instance, role, phone)
        return instance


class UserBriefSerializer(serializers.ModelSerializer):
    role = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "last_name", "role"]

    def get_role(self, obj):
        return get_role(obj)


class DeviceAssignmentSerializer(serializers.ModelSerializer):
    user_detail = UserBriefSerializer(source="user", read_only=True)
    device_name = serializers.CharField(source="device.name", read_only=True)

    class Meta:
        model = DeviceAssignment
        fields = ["id", "device", "device_name", "user", "user_detail", "role", "assigned_at"]
        read_only_fields = ["assigned_at"]


class LatestMeasurementSerializer(serializers.ModelSerializer):
    class Meta:
        model = Measurement
        fields = ["temperature", "humidity", "recorded_at", "received_at"]


class DeviceSerializer(serializers.ModelSerializer):
    control_topic = serializers.CharField(read_only=True)
    latest_measurement = serializers.SerializerMethodField()
    active_incidents = serializers.SerializerMethodField()
    assignments = DeviceAssignmentSerializer(many=True, read_only=True)

    class Meta:
        model = Device
        fields = [
            "id", "uid", "name", "location", "mqtt_topic", "control_topic", "is_active",
            "temp_min", "temp_max", "humidity_min", "humidity_max",
            "last_seen_at", "connectivity_status", "led_state",
            "latest_measurement", "active_incidents", "assignments",
            "created_at", "updated_at",
        ]
        read_only_fields = ["last_seen_at", "connectivity_status", "led_state", "created_at", "updated_at"]

    def get_latest_measurement(self, obj):
        latest = obj.measurements.order_by("-recorded_at", "-id").first()
        return LatestMeasurementSerializer(latest).data if latest else None

    def get_active_incidents(self, obj):
        return obj.incidents.exclude(status="resolved").count()

    def validate(self, attrs):
        get = lambda key: attrs.get(key, getattr(self.instance, key, None))  # noqa: E731
        t_min, t_max = get("temp_min"), get("temp_max")
        h_min, h_max = get("humidity_min"), get("humidity_max")
        if t_min is not None and t_max is not None and t_min >= t_max:
            raise serializers.ValidationError({"temp_max": "temp_max must be greater than temp_min."})
        if h_min is not None and h_max is not None and h_min >= h_max:
            raise serializers.ValidationError({"humidity_max": "humidity_max must be greater than humidity_min."})
        topic = attrs.get("mqtt_topic")
        if topic is not None and any(ch in topic for ch in "#+"):
            raise serializers.ValidationError({"mqtt_topic": "Use the exact topic, without wildcards."})
        return attrs


class MeasurementSerializer(serializers.ModelSerializer):
    device_uid = serializers.CharField(source="device.uid", read_only=True)

    class Meta:
        model = Measurement
        fields = [
            "id", "device", "device_uid", "temperature", "humidity",
            "sequence", "recorded_at", "received_at",
        ]


class ConnectivityLogSerializer(serializers.ModelSerializer):
    device_uid = serializers.CharField(source="device.uid", read_only=True)

    class Meta:
        model = ConnectivityLog
        fields = ["id", "device", "device_uid", "status", "changed_at", "note"]


class IncidentSerializer(serializers.ModelSerializer):
    device_name = serializers.CharField(source="device.name", read_only=True)
    device_uid = serializers.CharField(source="device.uid", read_only=True)
    acknowledged_by = UserBriefSerializer(read_only=True)
    resolved_by = UserBriefSerializer(read_only=True)
    duration_minutes = serializers.SerializerMethodField()

    class Meta:
        model = Incident
        fields = [
            "id", "device", "device_name", "device_uid", "kind", "status", "message",
            "threshold", "first_value", "peak_value", "last_value",
            "opened_at", "acknowledged_at", "acknowledged_by",
            "resolved_at", "resolved_by", "auto_resolved", "comment", "duration_minutes",
        ]
        read_only_fields = fields

    def get_duration_minutes(self, obj):
        from django.utils import timezone

        end = obj.resolved_at or timezone.now()
        return round((end - obj.opened_at).total_seconds() / 60, 1)


class IncidentActionSerializer(serializers.Serializer):
    comment = serializers.CharField(required=False, allow_blank=True, max_length=2000)


class LedCommandSerializer(serializers.Serializer):
    state = serializers.ChoiceField(choices=["on", "off", "toggle"])


class ResourceSerializer(serializers.ModelSerializer):
    device_name = serializers.CharField(source="device.name", read_only=True, default=None)

    class Meta:
        model = Resource
        fields = [
            "id", "name", "kind", "location", "description", "capacity",
            "device", "device_name", "is_active", "created_at", "updated_at",
        ]
        read_only_fields = ["created_at", "updated_at"]
