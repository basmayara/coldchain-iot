#!/usr/bin/env python
"""
Start the whole application with one command (Ctrl+C stops it):

  python scripts/start_all.py

Starts Mosquitto if nothing answers on the broker port, then the MQTT client,
the monitor (offline, reminders, escalation), the API and the website.
"""
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
try:
    from dotenv import load_dotenv

    load_dotenv(ROOT / ".env")
except ImportError:
    pass


def is_open(host, port):
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def find_mosquitto():
    return shutil.which("mosquitto") or next(
        (str(p) for p in (
            Path(r"C:\Program Files\mosquitto\mosquitto.exe"),
            Path("/usr/sbin/mosquitto"),
            Path("/opt/homebrew/sbin/mosquitto"),
        ) if p.exists()), None)


def main():
    host, port = os.environ.get("MQTT_BROKER_HOST", "localhost"), int(os.environ.get("MQTT_BROKER_PORT", 1883))
    for name, used in (("API", 8000), ("website", 5173)):
        if is_open("127.0.0.1", used):
            sys.exit(f"Port {used} ({name}) is already used. Close the other terminal first.")
    npm = shutil.which("npm")
    if not npm:
        sys.exit("npm was not found. Install Node.js first.")

    running = {}
    env = {**os.environ, "PYTHONUNBUFFERED": "1"}

    def start(name, command, cwd=ROOT):
        running[name] = subprocess.Popen(command, cwd=cwd, env=env, start_new_session=os.name != "nt")
        print(f"Started {name}")

    try:
        if is_open(host, port):
            print(f"Mosquitto is already running on {host}:{port}")
        elif host in ("localhost", "127.0.0.1"):
            mosquitto = find_mosquitto()
            if not mosquitto:
                sys.exit("Mosquitto was not found. Install it from https://mosquitto.org/download/")
            start("Mosquitto", [mosquitto, "-c", str(ROOT / "mosquitto" / "mosquitto.conf"), "-p", str(port)])
            time.sleep(1)
        else:
            sys.exit(f"The broker {host}:{port} does not answer.")
        manage = [sys.executable, str(ROOT / "manage.py")]
        start("MQTT client", manage + ["run_mqtt_client"])
        start("monitor", manage + ["monitor_incidents"])
        # 0.0.0.0 lets the phone reach the API on the same Wi-Fi.
        start("API", manage + ["runserver", "--noreload", "0.0.0.0:8000"])
        start("website", [npm, "run", "dev"], ROOT / "frontend")
        print("\nOpen http://localhost:5173   (Ctrl+C stops everything)\n")
        while True:
            for name, process in running.items():
                if process.poll() is not None:
                    sys.exit(f"{name} stopped (code {process.returncode}). Read the message above.")
            time.sleep(1)
    except KeyboardInterrupt:
        print("\nStopping...")
    finally:
        for process in running.values():
            if process.poll() is None:
                if os.name == "nt":  # npm starts children that terminate() would leave running
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(process.pid)], capture_output=True)
                else:
                    os.killpg(process.pid, signal.SIGTERM)
        for process in running.values():
            process.wait(timeout=10)


if __name__ == "__main__":
    main()
