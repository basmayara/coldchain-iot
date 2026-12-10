"""ASGI config for the cold chain backend."""
import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "projet.settings")

application = get_asgi_application()
