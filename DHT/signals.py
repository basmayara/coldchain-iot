from django.contrib.auth import get_user_model
from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import Role, UserProfile

User = get_user_model()


@receiver(post_save, sender=User)
def ensure_user_profile(sender, instance, created, **kwargs):
    """Every user gets a profile; superusers default to the admin role."""
    if created:
        UserProfile.objects.get_or_create(
            user=instance,
            defaults={"role": Role.ADMIN if instance.is_superuser else Role.WORKER},
        )
