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

Demo accounts (no emails attached): `admin`, `supervisor1`, `worker1`.

### 2. MQTT broker and background workers

```bash
mosquitto -p 1883 -v                        # or run it as a system service
python manage.py run_mqtt_client            # ingests coldchain/sensors/# into SQLite
python manage.py monitor_incidents          # offline detection loop (use --once for cron)
```

To listen from the ESP8266 on your LAN, Mosquitto 2.x needs a listener on all interfaces, e.g. a
`mosquitto.conf` with `listener 1883 0.0.0.0` and `allow_anonymous true` (or a password file,
then set `MQTT_USERNAME`/`MQTT_PASSWORD`).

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
| `TELEGRAM_ALERT_REPEAT_SECONDS` | Repeat interval for active-incident Telegram alerts (default 300 seconds) |
| `DEVICE_OFFLINE_TIMEOUT_SECONDS` | Silence before a device is marked offline (default 300) |
| `INCIDENT_HYSTERESIS_TEMPERATURE`, `INCIDENT_HYSTERESIS_HUMIDITY` | Recovery margins |

Telegram alerts are sent when a new incident opens and repeated at the configured
interval while it remains active; keep `monitor_incidents` running for reminders.
Create a bot with Telegram's
BotFather, start a chat with that bot, then put its token and your chat ID in the
local `.env` file. Never commit or share the bot token. Telegram bots cannot
initiate voice calls; this integration sends text messages only.

## Roles

| Action | Worker | Supervisor | Admin |
|---|---|---|---|
| View assigned devices, readings, incidents, stats | ✓ | ✓ | all devices |
| Acknowledge incidents | ✓ | ✓ | ✓ |
| Resolve incidents, control LED, tune thresholds | | ✓ | ✓ |
| Create/edit resources | | ✓ | ✓ |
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
