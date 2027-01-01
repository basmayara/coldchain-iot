import logging
import time

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import close_old_connections

from DHT.analytics import run_monitoring_cycle

logger = logging.getLogger("DHT")


class Command(BaseCommand):
    help = "Detect offline devices, escalate unseen incidents and send reminders."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="Run a single pass and exit (cron friendly).")
        parser.add_argument("--interval", type=int, default=None, help="Seconds between passes.")

    def handle(self, *args, **options):
        interval = options["interval"] or settings.MONITOR_INTERVAL_SECONDS
        while True:
            close_old_connections()
            result = run_monitoring_cycle()
            if result["offline"]:
                self.stdout.write(self.style.WARNING(f"Marked offline: {', '.join(result['offline'])}"))
            else:
                self.stdout.write("Monitoring pass complete: no new offline devices.")
            if result["telegram_reminders"]:
                self.stdout.write(
                    self.style.SUCCESS(
                        f"Telegram reminders sent for incidents: {', '.join(map(str, result['telegram_reminders']))}"
                    )
                )
            for key, label in (("escalated", "Escalated"), ("at_risk", "Products at risk")):
                if result[key]:
                    self.stdout.write(self.style.WARNING(f"{label}: {', '.join(result[key])}"))
            if options["once"]:
                return
            time.sleep(interval)
