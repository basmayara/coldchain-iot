# Verification

Last run: 2027-01-01, Python 3.13, Django 5.2, Node 22, Mosquitto 2.x on Linux.

## Backend

| Command | Result |
|---|---|
| `python manage.py check` (with `.env` copied from `.env.example`) | `System check identified no issues (0 silenced).` |
| `python manage.py check` (no env at all, `DEBUG` off) | Refuses to start: `DJANGO_SECRET_KEY must be set when DEBUG is False.` (fail-closed by design) |
| `python manage.py check --deploy` (`DEBUG=False`, secret set) | Only the two opt-in warnings: HSTS (`SECURE_HSTS_SECONDS`) and `SECURE_SSL_REDIRECT`, both configurable by env |
| `python manage.py makemigrations --check --dry-run` | `No changes detected` |
| `python manage.py test` | `Ran 63 tests … OK` |
| `python -m pip check` | `No broken requirements found.` |

The tests cover payload validation, retained-message rejection, unknown/inactive device and
topic-mismatch rejection, duplicate suppression (including reboot with a new boot id), clock-skew
handling, incident opening/peak tracking, hysteresis recovery, low/humidity incidents, offline
detection and recovery, the monitor command, JWT login/refresh/me, 401 on every protected
endpoint, RBAC for devices/LED/incidents/users/resources, LED publish (mocked broker and broker
down → 503), statistics endpoints and the idempotent demo command.

## Web frontend

| Command | Result |
|---|---|
| `npm test` | 4 files, 19 tests passed (incident page, API client + token refresh, `asArray` defensive handling, login, dashboard with paginated and malformed API responses, devices page) |
| `npm run build` | `tsc -b` clean, Vite build OK (pages are code-split) |

## Mobile app

| Command | Result |
|---|---|
| `npm run typecheck` (`tsc --noEmit`) | Clean |
| `npx expo export --platform android` | Bundle produced (Metro, Hermes bytecode) |

Not run here: the app on a real phone or emulator.

## Firmware

The sketch was **not compiled** in this environment (the Arduino toolchain download host was not
reachable). Compile it in the Arduino IDE or with
`arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2 firmware/coldchain_esp8266` after installing
the libraries listed in the README.

## End-to-end (live stack)

Stack: Mosquitto on 1883, `runserver`, `run_mqtt_client`, demo data, then
`python scripts/e2e_smoke.py --password <demo password>`:

```
[PASS] Unauthenticated /devices/ returns 401 - 401
[PASS] JWT login returns 200 - 200
[PASS] Authenticated /devices/ returns 200 - 200
[PASS] MQTT readings stored in SQLite - [4.4, 5.0, 5.4, 5.7, 11.5]
[PASS] Duplicate reading ignored
[PASS] Retained reading rejected
[PASS] Threshold breach opened a temp_high incident - 1
[PASS] Statistics endpoint returns 200 - {'count': 218, 'in_range': 208, 'compliance_rate': 95.4}
[PASS] LED command endpoint returns 200 - 200
[PASS] LED command published on control topic - coldchain/control/esp8266-coldroom-01/led <- {'uid': 'esp8266-coldroom-01', 'led': 'on', ...}
[PASS] Incident stays open inside hysteresis band (7.8 °C)
[PASS] Incident auto-resolved after return to normal (6.0 °C)

RESULT: ALL CHECKS PASSED
```

Ingestion log for the same run:

```
[stored] esp8266-coldroom-01 T=5.0 H=50.0
[stored] esp8266-coldroom-01 T=11.5 H=52.0
[duplicate] coldchain/sensors/esp8266-coldroom-01: duplicate measurement
[rejected] coldchain/sensors/esp8266-coldroom-01: retained message
[stored] esp8266-coldroom-01 T=7.8 H=50.0
[stored] esp8266-coldroom-01 T=6.0 H=50.0
```

Offline detection: `DEVICE_OFFLINE_TIMEOUT_SECONDS=30 python manage.py monitor_incidents --once`
after the devices went quiet → `Marked offline: esp8266-coldroom-01, esp8266-freezer-01, esp8266-truck-01`.

Web dashboard: headless Chrome against `npm run dev` logged in as `admin`, rendered the KPI row,
both hourly charts with three device series, the device table, and the Devices, Incidents,
Resources and Users pages with data; the LED "Toggle" button published to
`coldchain/control/esp8266-coldroom-01/led`; no console errors.

Alerts, checked live with one room, Mosquitto and a local stand-in for the Telegram server: alert
sent, in-app alert, reminder while not seen, message does not mark as seen, no reminder after
seen, back to normal, offline, online again. A real Telegram bot was not used.

Incident Doctor: 98% correct on 900 new *simulated* incidents. Not measured in a real cold room.

### Note on retained messages

A broker normally clears the retain flag on messages delivered live to existing subscribers, so a
plain `msg.retain` check only catches stale replays at subscribe time. The ingestion client
subscribes with MQTT v5 *retain-as-published*, so retained readings are rejected in both cases.
