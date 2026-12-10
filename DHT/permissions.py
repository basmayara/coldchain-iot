"""Role based access control: admin > supervisor > worker."""
from rest_framework.permissions import SAFE_METHODS, BasePermission

from .models import Device, Role


def get_role(user):
    if not user or not user.is_authenticated:
        return None
    if user.is_superuser:
        return Role.ADMIN
    profile = getattr(user, "profile", None)
    return profile.role if profile else Role.WORKER


def is_admin(user):
    return get_role(user) == Role.ADMIN


def is_supervisor_or_admin(user):
    return get_role(user) in (Role.ADMIN, Role.SUPERVISOR)


def visible_devices(user):
    """Admins see every device; others only devices assigned to them."""
    if is_admin(user):
        return Device.objects.all()
    return Device.objects.filter(assignments__user=user).distinct()


class IsAdmin(BasePermission):
    message = "Admin role required."

    def has_permission(self, request, view):
        return is_admin(request.user)


class IsSupervisorOrAdmin(BasePermission):
    message = "Supervisor or admin role required."

    def has_permission(self, request, view):
        return is_supervisor_or_admin(request.user)


class ReadOnlyOrAdmin(BasePermission):
    """Any authenticated user may read; only admins may write."""

    message = "Admin role required for this action."

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        return request.method in SAFE_METHODS or is_admin(request.user)


class ReadOnlyOrSupervisor(BasePermission):
    """Any authenticated user may read; supervisors and admins may write."""

    message = "Supervisor or admin role required for this action."

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        return request.method in SAFE_METHODS or is_supervisor_or_admin(request.user)
