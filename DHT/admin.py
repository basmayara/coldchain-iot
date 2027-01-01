from django.contrib import admin

from .models import (
    Agency,
    AuditLog,
    City,
    ConnectivityLog,
    Device,
    DeviceAssignment,
    Incident,
    Measurement,
    Resource,
    UserProfile,
)


class AssignmentInline(admin.TabularInline):
    model = DeviceAssignment
    extra = 0


@admin.register(Device)
class DeviceAdmin(admin.ModelAdmin):
    list_display = ("name", "uid", "mqtt_topic", "is_active", "connectivity_status", "last_seen_at", "led_state")
    list_filter = ("is_active", "connectivity_status")
    search_fields = ("name", "uid", "mqtt_topic", "location")
    readonly_fields = ("last_seen_at", "connectivity_status", "created_at", "updated_at")
    inlines = [AssignmentInline]


@admin.register(Measurement)
class MeasurementAdmin(admin.ModelAdmin):
    list_display = ("device", "temperature", "humidity", "sequence", "recorded_at", "received_at")
    list_filter = ("device",)
    date_hierarchy = "recorded_at"


@admin.register(Incident)
class IncidentAdmin(admin.ModelAdmin):
    list_display = ("device", "kind", "status", "opened_at", "resolved_at", "peak_value", "auto_resolved")
    list_filter = ("status", "kind", "device")
    date_hierarchy = "opened_at"


@admin.register(ConnectivityLog)
class ConnectivityLogAdmin(admin.ModelAdmin):
    list_display = ("device", "status", "changed_at", "note")
    list_filter = ("status", "device")


admin.site.register(DeviceAssignment)
admin.site.register(UserProfile)
admin.site.register(Resource)
admin.site.register(City)
admin.site.register(Agency)
admin.site.register(AuditLog)
