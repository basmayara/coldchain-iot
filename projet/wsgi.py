"""
WSGI config (works with any WSGI server, including PythonAnywhere).

On PythonAnywhere, point the web app's WSGI file at this module and set the
environment variables (DJANGO_SECRET_KEY, ALLOWED_HOSTS, ...) in that file or
in a `.env` file next to manage.py. See docs/IMPLEMENTATION.md.
"""
import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "projet.settings")

application = get_wsgi_application()
