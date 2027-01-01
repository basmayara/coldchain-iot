from django.urls import include, path
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView

from . import rest_api

router = DefaultRouter()
router.register("devices", rest_api.DeviceViewSet, basename="device")
router.register("assignments", rest_api.DeviceAssignmentViewSet, basename="assignment")
router.register("measurements", rest_api.MeasurementViewSet, basename="measurement")
router.register("incidents", rest_api.IncidentViewSet, basename="incident")
router.register("connectivity-logs", rest_api.ConnectivityLogViewSet, basename="connectivity-log")
router.register("users", rest_api.UserViewSet, basename="user")
router.register("notifications", rest_api.NotificationViewSet, basename="notification")
router.register("audit-logs", rest_api.AuditLogViewSet, basename="audit-log")
router.register("cities", rest_api.CityViewSet, basename="city")
router.register("agencies", rest_api.AgencyViewSet, basename="agency")
router.register("resources", rest_api.ResourceViewSet, basename="resource")

urlpatterns = [
    path("health/", rest_api.HealthView.as_view(), name="health"),
    path("auth/token/", rest_api.LoginView.as_view(), name="token_obtain_pair"),
    path("auth/token/refresh/", TokenRefreshView.as_view(), name="token_refresh"),
    path("auth/me/", rest_api.MeView.as_view(), name="me"),
    path("auth/change-password/", rest_api.ChangePasswordView.as_view(), name="change-password"),
    path("settings/alerts/", rest_api.EscalationSettingsView.as_view(), name="alert-settings"),
    path("settings/telegram/", rest_api.TelegramView.as_view(), name="telegram"),
    path("statistics/report/", rest_api.StatisticsReportView.as_view(), name="stats-report"),
    path("statistics/overview/", rest_api.StatisticsOverviewView.as_view(), name="stats-overview"),
    path("statistics/devices/", rest_api.StatisticsDevicesView.as_view(), name="stats-devices"),
    path("statistics/timeseries/", rest_api.StatisticsTimeseriesView.as_view(), name="stats-timeseries"),
    path("", include(router.urls)),
]
