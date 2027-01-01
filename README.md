# Cold Chain IoT Monitoring

End-to-end cold chain monitoring: an **ESP8266 + DHT11** node publishes temperature and
humidity over **MQTT**, a **Django** backend ingests the readings into **SQLite**, detects
threshold breaches and offline devices, and exposes a **JWT-secured REST API** consumed by a
**React (Vite + TypeScript)** web dashboard and a **React Native / Expo** mobile app. Operators
can switch an **LED** on the device remotely through MQTT.

The backend also flags unusual temperature and humidity patterns against each
device's recent real readings. It uses a robust median/MAD baseline from 20
readings, requires two consecutive outliers to open an anomaly incident, and
auto-resolves after three normal readings. Simulated demo readings are excluded;
threshold and offline alerts remain independent. This local statistical detector
does not send sensor data to an external AI service.

**Incident Doctor** is the AI part. For every incident it looks at the last readings and gives
the probable cause (door left open, cooling problem, sensor problem...), how sure it is, and what
to do. It is a random forest (scikit-learn) that runs inside the backend. It starts from simulated
incidents, then also learns from the answers people give with "Yes, correct" or "No, another cause".

```
 ESP8266 + DHT11 ──MQTT──▶ Mosquitto :1883 ──▶ run_mqtt_client ──▶ SQLite ◀── monitor_incidents
        ▲                       │                                    │
        └── LED command ◀───────┘◀── POST /devices/{id}/led/ ◀── Django REST API (JWT)
                                                                      ▲         ▲
                                                               React web    Expo mobile
```

## Screenshots

**Login**

![Login page](docs/screenshots/login.png)

**Dashboard**: devices online, open incidents, compliance, averages and hourly charts per device

![Dashboard](docs/screenshots/dashboard.png)

**Devices**: live temperature and humidity, thresholds, status and remote LED control

![Devices](docs/screenshots/devices.png)

**Incidents**: threshold breaches and offline alerts, with acknowledge and resolve actions

![Incidents](docs/screenshots/incidents.png)

**Resources**: cold rooms, freezers and refrigerated trucks linked to their devices

![Resources](docs/screenshots/resources.png)

## Repository layout

| Path | Contents |
|---|---|
| `firmware/coldchain_esp8266/` | Arduino sketch (`coldchain_esp8266.ino`) and `secrets.example.h` |
| `projet/` | Django project: settings (env-driven), URLs, WSGI/ASGI |
| `DHT/` | Django app: models, MQTT ingestion (`services.py`), analytics, REST API, RBAC, management commands, tests |
| `frontend/` | React + TypeScript + Vite web app |
| `Mobile/` | React Native / Expo app (TypeScript) |
| `docs/` | `API.md`, `openapi.yaml`, `IMPLEMENTATION.md`, `VERIFICATION.md` |
| `mosquitto/mosquitto.conf` | Ready broker settings for a private network |
| `scripts/start_all.py` | Starts the broker, MQTT client, monitor, API and website together |
| `scripts/e2e_smoke.py` | End-to-end check against a running stack |

## Quick start (local)

Prerequisites: Python 3.11+, Node.js 20+, Mosquitto.

### 1. Backend

```bash
python -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                 # then set DJANGO_SECRET_KEY etc.
python manage.py migrate
python manage.py create_demo         # prints the demo password (or set DEMO_PASSWORD)
python manage.py runserver 0.0.0.0:8000
```

Demo accounts (no emails attached): `admin`, `supervisor1`, `worker1`. The demo creates **one
cold room** to test; add `--all` for a freezer and a truck too.

After the first setup (also run `npm install` in `frontend`), start everything with one command:

```bash
python scripts/start_all.py          # Ctrl+C stops everything
```

Or start each part yourself, as below.

### 2. MQTT broker and background workers

```bash
mosquitto -c mosquitto/mosquitto.conf -v   # or run it as a system service
python manage.py run_mqtt_client            # ingests coldchain/sensors/# into SQLite
python manage.py monitor_incidents          # offline detection loop (use --once for cron)
```

`mosquitto/mosquitto.conf` listens on all interfaces without a password, so the ESP8266 can reach it.
Use it on a private network only; otherwise use a password file and set
`MQTT_USERNAME`/`MQTT_PASSWORD`.

Simulate a device without hardware:

```bash
mosquitto_pub -t coldchain/sensors/esp8266-coldroom-01 \
  -m '{"uid":"esp8266-coldroom-01","temperature":9.4,"humidity":55,"seq":1,"boot":"sim"}'
mosquitto_sub -t 'coldchain/control/#' -v     # watch LED commands
```

### 3. Web frontend

```bash
cd frontend
cp .env.example .env
npm install
npm run dev        # http://localhost:5173 (proxies /api to Django)
npm test           # unit tests (Vitest)
npm run build      # production build in frontend/dist
```

### 4. Mobile app

```bash
cd Mobile
cp .env.example .env     # set EXPO_PUBLIC_API_URL to http://<your-LAN-IP>:8000/api/v1
npm install
npx expo start           # scan the QR code with Expo Go, or press a / i
npm run typecheck
```

The API URL can also be changed at runtime from the app's **Settings** screen. Background
refresh and notifications need a development build (`npx expo run:android` / `run:ios`); in Expo
Go they are limited by the platform.

### 5. Firmware

1. Install the ESP8266 board package and the libraries PubSubClient, DHT sensor library,
   Adafruit Unified Sensor and ArduinoJson (v7) from the Arduino Library Manager.
2. Copy `firmware/coldchain_esp8266/secrets.example.h` to `secrets.h` (ignored by Git) and fill
   in Wi-Fi, broker IP and the device UID.
3. Wiring: DHT11 data → D4 (GPIO2) with a 10 kΩ pull-up, LED → D5 (GPIO14) through 220 Ω.
4. Register the device in the backend (web UI → Devices → Add device) with the same UID and topic
   `coldchain/sensors/<UID>`.

## Configuration

All configuration comes from environment variables (see `.env.example`). Key ones:

| Variable | Purpose |
|---|---|
| `DJANGO_SECRET_KEY` | Required when `DEBUG=False` |
| `DEBUG`, `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS` | Web security |
| `MQTT_BROKER_HOST`, `MQTT_BROKER_PORT`, `MQTT_TOPIC`, `MQTT_USERNAME`, `MQTT_PASSWORD` | Broker connection |
| `MQTT_CONTROL_TOPIC_TEMPLATE` | LED command topic, default `coldchain/control/{uid}/led` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional Telegram bot incident-message destination |
| `TELEGRAM_ALERT_REPEAT_SECONDS` | Repeat interval for Telegram alerts nobody has seen (default 300 seconds) |
| `DEVICE_OFFLINE_TIMEOUT_SECONDS` | Silence before a device is marked offline (default 300) |
| `INCIDENT_HYSTERESIS_TEMPERATURE`, `INCIDENT_HYSTERESIS_HUMIDITY` | Recovery margins |

### Telegram alerts

1. In Telegram, open **@BotFather**, send `/newbot`, and put the token in `.env` as `TELEGRAM_BOT_TOKEN`.
2. Send any message to your new bot.
3. Run `python manage.py telegram_setup` and copy the `TELEGRAM_CHAT_ID` it shows into `.env`.
4. Run `python manage.py telegram_setup` again: a test message arrives. Restart the application.

A message is sent when an incident opens, repeated until someone marks it as seen, and sent again
when it escalates or goes back to normal. Keep `monitor_incidents` running for reminders. The
admin can also send a test from the Settings page. Never commit or share the bot token. Telegram bots cannot
initiate voice calls; this integration sends text messages only.

## Roles

| Action | Worker | Supervisor | Admin |
|---|---|---|---|
| View assigned devices, readings, incidents, stats | ✓ | ✓ | all devices |
| Mark alerts as seen, write in the discussion, answer the Incident Doctor | ✓ | ✓ | ✓ |
| Resolve incidents, control LED, tune thresholds | | ✓ | ✓ |
| Create/edit resources | | ✓ | ✓ |
| Alert delays, Telegram test, activity log | | | ✓ |
| Create/delete devices, manage users and assignments | | | ✓ |

## Verification

```bash
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test
python -m pip check
cd frontend && npm run build && npm test
python scripts/e2e_smoke.py --password <demo password>   # with the stack running
```

Results of the last run are in [`docs/VERIFICATION.md`](docs/VERIFICATION.md). Deployment notes
(PythonAnywhere / any WSGI host) are in [`docs/IMPLEMENTATION.md`](docs/IMPLEMENTATION.md).
