import django_filters

from .models import ConnectivityLog, Device, Incident, Measurement, Notification, Resource


class DeviceFilter(django_filters.FilterSet):
    class Meta:
        model = Device
        fields = {"is_active": ["exact"], "connectivity_status": ["exact"], "uid": ["exact"]}


class MeasurementFilter(django_filters.FilterSet):
    since = django_filters.IsoDateTimeFilter(field_name="recorded_at", lookup_expr="gte")
    until = django_filters.IsoDateTimeFilter(field_name="recorded_at", lookup_expr="lte")
    device_uid = django_filters.CharFilter(field_name="device__uid")

    class Meta:
        model = Measurement
        fields = ["device", "device_uid", "since", "until"]


class IncidentFilter(django_filters.FilterSet):
    since = django_filters.IsoDateTimeFilter(field_name="opened_at", lookup_expr="gte")
    until = django_filters.IsoDateTimeFilter(field_name="opened_at", lookup_expr="lte")
    active = django_filters.BooleanFilter(method="filter_active")

    class Meta:
        model = Incident
        fields = ["device", "kind", "status", "since", "until", "active"]

    def filter_active(self, queryset, name, value):
        if value is None:
            return queryset
        return queryset.exclude(status="resolved") if value else queryset.filter(status="resolved")


class ConnectivityLogFilter(django_filters.FilterSet):
    since = django_filters.IsoDateTimeFilter(field_name="changed_at", lookup_expr="gte")

    class Meta:
        model = ConnectivityLog
        fields = ["device", "status", "since"]


class ResourceFilter(django_filters.FilterSet):
    class Meta:
        model = Resource
        fields = ["kind", "device", "agency", "is_active"]


class NotificationFilter(django_filters.FilterSet):
    unread = django_filters.BooleanFilter(field_name="read_at", lookup_expr="isnull")

    class Meta:
        model = Notification
        fields = ["unread"]
