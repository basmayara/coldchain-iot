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
router.register("resources", rest_api.ResourceViewSet, basename="resource")

urlpatterns = [
    path("health/", rest_api.HealthView.as_view(), name="health"),
    path("auth/token/", rest_api.LoginView.as_view(), name="token_obtain_pair"),
    path("auth/token/refresh/", TokenRefreshView.as_view(), name="token_refresh"),
    path("auth/me/", rest_api.MeView.as_view(), name="me"),
    path("statistics/overview/", rest_api.StatisticsOverviewView.as_view(), name="stats-overview"),
    path("statistics/devices/", rest_api.StatisticsDevicesView.as_view(), name="stats-devices"),
    path("statistics/timeseries/", rest_api.StatisticsTimeseriesView.as_view(), name="stats-timeseries"),
    path("", include(router.urls)),
]
