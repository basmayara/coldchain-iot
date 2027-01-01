# Implementation notes

## Data flow

1. **Firmware** reads the DHT11 every 10 s and publishes a non-retained JSON reading to
   `coldchain/sensors/<uid>` (QoS 0). It subscribes to `coldchain/control/<uid>/led` (QoS 1)
   and applies `on` / `off` / `toggle`. Each boot generates a random `boot` id; `seq` increases
   per reading; `ts` is the NTP time (0 until synced).
2. **`run_mqtt_client`** subscribes to `MQTT_TOPIC` (default `coldchain/sensors/#`) using MQTT v5
   with *retain-as-published*, so the retain flag of every message is the publisher's flag.
   Each message is passed to `DHT.services.process_mqtt_message`.
3. **`process_mqtt_message`**
   - rejects retained messages (`msg.retain`), which would otherwise replay a stale reading on
     every reconnect;
   - validates the JSON (size ≤ 1 KiB, UTF-8, object, `uid` string, finite numeric
     `temperature` in [-50, 100] and `humidity` in [0, 100], optional `seq`, `boot`, `ts`, `led`);
   - checks the device exists, is active, and published on **exactly** its registered topic
     (a device cannot write into another device's stream);
   - stores the measurement inside a transaction; a unique constraint on
     `(device, dedup_key)` (`s:<boot>:<seq>` or `t:<ts>`) drops QoS-1 redeliveries;
   - stamps `received_at` with the server time and uses the device `ts` as `recorded_at` only when
     it is within `MEASUREMENT_MAX_CLOCK_SKEW_SECONDS` of the server clock;
   - marks the device online (logging a `ConnectivityLog` on transitions and closing an open
     offline incident) and then runs `analytics.evaluate_measurement`.
4. **`analytics.evaluate_measurement`** opens at most one active incident per device and kind
   (enforced by a conditional unique constraint), tracks first/peak/last values, and auto-resolves
   with **hysteresis**: a high incident closes only when `value ≤ max − h`, a low incident only
   when `value ≥ min + h` (`h` = `INCIDENT_HYSTERESIS_TEMPERATURE` / `_HUMIDITY`). This avoids
   flapping when a reading oscillates around a threshold.
5. **`monitor_incidents`** runs `detect_offline_devices` every `MONITOR_INTERVAL_SECONDS`: active
   it also repeats Telegram alerts nobody has seen, escalates them (worker, supervisor, admin) and flags
   products kept out of range too long. Active devices whose `last_seen_at` is older than `DEVICE_OFFLINE_TIMEOUT_SECONDS` are marked offline,
   logged, and get an `offline` incident. Use `--once` from cron / a scheduled task.
6. **REST API** (DRF + SimpleJWT) serves the web and mobile clients. LED commands are published by
   `services.publish_led_command` as a retained QoS-1 message so a device that reconnects gets the
   last desired state.

## Data model (`DHT/models.py`)

| Model | Key fields |
|---|---|
| `UserProfile` | `user` (1:1), `role` admin/supervisor/worker — created by a `post_save` signal |
| `Device` | `uid` (unique), `name`, `location`, `mqtt_topic` (unique, exact), `is_active`, `temp_min/max`, `humidity_min/max`, `last_seen_at`, `connectivity_status`, `led_state` |
| `DeviceAssignment` | `device`, `user`, `role` (worker/supervisor); unique per device+user |
| `Measurement` | `device`, `temperature`, `humidity`, `sequence`, `boot_id`, `dedup_key`, `recorded_at`, `received_at` |
| `ConnectivityLog` | `device`, `status`, `changed_at`, `note` |
| `Incident` | `device`, `kind`, `status`, `threshold`, `first/peak/last_value`, `opened_at`, `acknowledged_at/by`, `resolved_at/by`, `auto_resolved`, `comment` |
| `Diagnosis` | `incident` (1:1), probable cause, confidence, advice, the team's answer |
| `IncidentMessage` / `IncidentEvent` | discussion / timeline |
| `Notification`, `EscalationSettings`, `AuditLog`, `City`, `Agency` | alerts, delays, activity log, sites |
| `Resource` | physical asset (cold room, truck…) optionally linked to a device |

## Incident Doctor (`DHT/doctor.py`)

The last readings of an incident become a few numbers (speed, jump size, link between temperature
and humidity). A random forest, trained in memory on simulated incidents, returns the most likely
cause. Each human answer is added to the training set with a higher weight. Accuracy is measured on
simulated incidents only, so it says nothing yet about a real cold room. No data leaves the server.

## Security

- Every secret and host comes from the environment; `DJANGO_SECRET_KEY` is mandatory when
  `DEBUG=False`, and secure-cookie / proxy-SSL settings switch on automatically.
- Default DRF permission is `IsAuthenticated` with JWT auth only, so protected endpoints answer
  **401** without a token. Object visibility is scoped by assignment (`permissions.visible_devices`),
  so a worker gets 404 for devices that are not theirs.
- Login is throttled (20/min). Passwords go through Django's validators.
- `.env`, `secrets.h`, SQLite files and build output are git-ignored.
- Demo users have no email; the demo password comes from `--password`, `DEMO_PASSWORD` or is
  generated randomly and printed once.

## Web frontend (`frontend/`)

- `src/lib/api.ts`: fetch wrapper, Bearer token, single-flight refresh on 401, readable errors.
- `src/lib/array.ts`: `asArray()` accepts arrays, `{results: [...]}`, `null` or junk and always
  returns an array; every list in services and components goes through it, so `.map()` never runs
  on `undefined` (covered by tests that feed malformed responses).
- `src/features/*`: auth (context + login), dashboard (KPIs, hourly charts per device, device table,
  incidents page), devices (cards, detail, create/edit, thresholds, LED control), resources, users
  (roles, activation, device assignments), shared components.
- Charts: one measure per chart (temperature and humidity are never on a dual axis), device colors
  follow a fixed categorical order, status badges always pair color with an icon and text, and a
  table view of the same data sits under the charts. The theme is white only.
- Dashboard refreshes every `VITE_REFRESH_SECONDS` while the tab is visible.

## Mobile app (`Mobile/`)

- `src/api/config.ts`: API URL from the Settings screen, `EXPO_PUBLIC_API_URL`, or
  `app.json → extra.apiUrl`.
- `src/context/AuthContext.tsx`: JWT stored in AsyncStorage, refresh on 401, cached profile so the
  app opens offline.
- `src/services/cache.ts`: network-first loader that falls back to the last cached copy and shows
  an "Offline" banner with the cache time.
- `src/services/usePolling.ts`: foreground polling, paused in background, refresh on resume.
- `src/services/backgroundTask.ts`: `expo-background-task` job (OS-scheduled, ≥15 min) that
  refreshes the cache and checks incidents.
- `src/alarm/`: alarm sound and vibration while an alert is not seen, with a stop button (app open).
- `src/services/notifications.ts`: local notification for every new open incident (deduplicated).

## Deployment on PythonAnywhere (or any WSGI host)

1. Clone the repo, create a virtualenv, `pip install -r requirements.txt`.
2. Create `.env` next to `manage.py` (or set variables at the top of the PythonAnywhere WSGI file):
   `DJANGO_SECRET_KEY`, `DEBUG=False`, `ALLOWED_HOSTS=<your-app-host>`,
   `CSRF_TRUSTED_ORIGINS=https://<your-app-host>`, `CORS_ALLOWED_ORIGINS=https://<frontend-host>`,
   and the `MQTT_*` variables.
3. `python manage.py migrate && python manage.py collectstatic --noinput`.
4. In the Web tab, point the WSGI file to `projet.wsgi.application`:

   ```python
   import os, sys
   path = "/home/<account>/coldchain-iot"
   if path not in sys.path:
       sys.path.insert(0, path)
   os.environ.setdefault("DJANGO_SETTINGS_MODULE", "projet.settings")
   from django.core.wsgi import get_wsgi_application
   application = get_wsgi_application()
   ```

   Map `/static/` to `<repo>/staticfiles`.
5. MQTT ingestion is a long-running process: run `python manage.py run_mqtt_client` as an
   *always-on task* (or on any machine that can reach both the broker and the database). Run
   `python manage.py monitor_incidents --once` as a scheduled task, e.g. every few minutes. Check
   your hosting plan's rules for outbound connections to a broker on port 1883.
6. Build the frontend with `VITE_API_BASE_URL=https://<your-app-host>/api/v1 npm run build` and serve
   `frontend/dist` from any static host.
