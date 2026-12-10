#!/usr/bin/env python
"""
End-to-end smoke test against a running stack:

  Mosquitto (1883) + `python manage.py run_mqtt_client` + `python manage.py runserver`

It publishes readings like the ESP8266 would, then checks storage, incident
detection, the REST API (401 without token / 200 with token) and that an LED
command reaches the control topic.

Usage:
  python scripts/e2e_smoke.py --api http://127.0.0.1:8000/api/v1 \
      --username admin --password <demo password> --uid esp8266-coldroom-01
"""
import argparse
import json
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

import paho.mqtt.client as mqtt

_publisher = None


def mqtt_send(broker, port, topic, payload, retain=False):
    """Publish with one persistent client and wait until the broker has it."""
    global _publisher
    if _publisher is None:
        _publisher = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        _publisher.connect(broker, port)
        _publisher.loop_start()
    _publisher.publish(topic, payload, qos=1, retain=retain).wait_for_publish(5)


def http(method, url, token=None, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            return res.status, json.loads(res.read() or b"null")
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read() or b"null")


def check(label, condition, detail=""):
    print(f"[{'PASS' if condition else 'FAIL'}] {label}{(' - ' + str(detail)) if detail else ''}")
    if not condition:
        check.failed = True


check.failed = False


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--api", default="http://127.0.0.1:8000/api/v1")
    p.add_argument("--broker", default="127.0.0.1")
    p.add_argument("--port", type=int, default=1883)
    p.add_argument("--username", default="admin")
    p.add_argument("--password", required=True)
    p.add_argument("--uid", default="esp8266-coldroom-01")
    args = p.parse_args()

    status, _ = http("GET", f"{args.api}/devices/")
    check("Unauthenticated /devices/ returns 401", status == 401, status)

    status, login = http("POST", f"{args.api}/auth/token/", body={"username": args.username, "password": args.password})
    check("JWT login returns 200", status == 200, status)
    token = login["access"]

    status, devices = http("GET", f"{args.api}/devices/?uid={args.uid}", token)
    check("Authenticated /devices/ returns 200", status == 200, status)
    device = devices["results"][0]
    topic = device["mqtt_topic"]
    before = device["active_incidents"]

    boot = uuid.uuid4().hex[:8]
    readings = [(5.0, 50.0), (11.5, 52.0), (11.5, 52.0)]  # normal, breach, duplicate (same seq below)
    seqs = [1, 2, 2]
    for (temp, hum), seq in zip(readings, seqs):
        mqtt_send(args.broker, args.port, topic, json.dumps({"uid": args.uid, "temperature": temp, "humidity": hum,
                                                              "seq": seq, "boot": boot, "ts": int(time.time())}))
    # A retained message must be ignored by the backend.
    mqtt_send(args.broker, args.port, topic,
              json.dumps({"uid": args.uid, "temperature": 99, "humidity": 99, "seq": 3, "boot": boot}), retain=True)
    mqtt_send(args.broker, args.port, topic, b"", retain=True)  # clear the retained message again
    time.sleep(2)

    status, rows = http("GET", f"{args.api}/devices/{device['id']}/measurements/?limit=10", token)
    temps = sorted(r["temperature"] for r in rows[:5])
    check("MQTT readings stored in SQLite", 5.0 in temps and 11.5 in temps, temps)
    check("Duplicate reading ignored", sum(1 for r in rows[:5] if r["temperature"] == 11.5) == 1)
    check("Retained reading rejected", all(r["temperature"] != 99 for r in rows[:5]))

    status, incidents = http("GET", f"{args.api}/incidents/?device={device['id']}&active=true&kind=temp_high", token)
    check("Threshold breach opened a temp_high incident", status == 200 and incidents["count"] >= 1, incidents.get("count"))

    status, stats = http("GET", f"{args.api}/statistics/overview/?hours=24", token)
    check("Statistics endpoint returns 200", status == 200, stats.get("measurements") if status == 200 else status)

    received = []
    ready = threading.Event()
    sub = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    sub.on_connect = lambda c, u, f, rc, pr: (c.subscribe(device["control_topic"], qos=1), ready.set())
    sub.on_message = lambda c, u, msg: received.append(json.loads(msg.payload)) if msg.payload else None
    sub.connect(args.broker, args.port)
    sub.loop_start()
    ready.wait(5)
    time.sleep(0.5)
    received.clear()  # ignore an older retained command
    status, result = http("POST", f"{args.api}/devices/{device['id']}/led/", token, {"state": "on"})
    check("LED command endpoint returns 200", status == 200, status)
    for _ in range(30):
        if received:
            break
        time.sleep(0.1)
    sub.loop_stop()
    check("LED command published on control topic", bool(received) and received[-1].get("led") == "on",
          f"{device['control_topic']} <- {received[-1] if received else None}")

    # Recover with hysteresis: 7.8 (inside band) keeps it open, 6.0 resolves it.
    for seq, temp in ((10, 7.8), (11, 6.0)):
        mqtt_send(args.broker, args.port, topic,
                  json.dumps({"uid": args.uid, "temperature": temp, "humidity": 50, "seq": seq, "boot": boot}))
        time.sleep(1.2)
        status, incidents = http("GET", f"{args.api}/incidents/?device={device['id']}&active=true&kind=temp_high", token)
        if temp == 7.8:
            check("Incident stays open inside hysteresis band (7.8 °C)", incidents["count"] >= 1)
        else:
            check("Incident auto-resolved after return to normal (6.0 °C)", incidents["count"] == 0)

    print("\nRESULT:", "FAILED" if check.failed else "ALL CHECKS PASSED")
    return 1 if check.failed else 0


if __name__ == "__main__":
    sys.exit(main())
