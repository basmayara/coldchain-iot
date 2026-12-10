import logging
import signal

import paho.mqtt.client as mqtt
from paho.mqtt.subscribeoptions import SubscribeOptions
from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import close_old_connections

from DHT.services import process_mqtt_message

logger = logging.getLogger("DHT")


class Command(BaseCommand):
    help = "Subscribe to the sensor topic and ingest measurements into the database."

    def add_arguments(self, parser):
        parser.add_argument("--topic", default=None, help="Override MQTT_TOPIC (wildcards allowed).")
        parser.add_argument("--host", default=None)
        parser.add_argument("--port", type=int, default=None)

    def handle(self, *args, **options):
        host = options["host"] or settings.MQTT_BROKER_HOST
        port = options["port"] or settings.MQTT_BROKER_PORT
        topic = options["topic"] or settings.MQTT_TOPIC

        # MQTT v5 so we can ask for "retain as published": the broker then keeps
        # the publisher's retain flag on live messages too, and process_mqtt_message
        # can reject every retained reading (stale replays and live retained ones).
        client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=f"{settings.MQTT_CLIENT_ID}-ingest",
            protocol=mqtt.MQTTv5,
        )
        if settings.MQTT_USERNAME:
            client.username_pw_set(settings.MQTT_USERNAME, settings.MQTT_PASSWORD)
        client.reconnect_delay_set(min_delay=1, max_delay=60)

        def on_connect(client, userdata, flags, reason_code, properties):
            if reason_code.is_failure:
                self.stderr.write(f"MQTT connection failed: {reason_code}")
                return
            client.subscribe(topic, options=SubscribeOptions(qos=1, retainAsPublished=True))
            self.stdout.write(self.style.SUCCESS(f"Connected to {host}:{port}, subscribed to '{topic}'"))

        def on_disconnect(client, userdata, flags, reason_code, properties):
            self.stderr.write(f"Disconnected from broker ({reason_code}); reconnecting...")

        def on_message(client, userdata, msg):
            close_old_connections()
            try:
                result = process_mqtt_message(msg.topic, msg.payload, retain=bool(msg.retain))
            except Exception:  # never let one bad message kill the loop
                logger.exception("Error while processing message on %s", msg.topic)
                return
            if result.stored:
                m = result.measurement
                self.stdout.write(f"[stored] {m.device.uid} T={m.temperature} H={m.humidity}")
            else:
                self.stdout.write(f"[{result.status}] {msg.topic}: {result.reason}")

        client.on_connect = on_connect
        client.on_disconnect = on_disconnect
        client.on_message = on_message

        def stop(*_):
            self.stdout.write("Stopping MQTT client...")
            client.disconnect()

        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)

        client.connect_async(host, port, keepalive=60, clean_start=True)
        client.loop_forever(retry_first_connection=True)
