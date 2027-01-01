# REST API

Base URL: `/api/v1/`. All endpoints except `health/` and `auth/token*` require
`Authorization: Bearer <access token>`; without it they return **401**. Role violations return
**403**. List endpoints are paginated (`?page=`, `?page_size=` up to 500) and return
`{ "count", "next", "previous", "results": [...] }`. The machine-readable spec is
[`openapi.yaml`](openapi.yaml).

## Authentication

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `auth/token/` | `{username, password}` | Returns `{access, refresh, user}`; access token carries `username` and `role` claims. Throttled to 20/min. |
| POST | `auth/token/refresh/` | `{refresh}` | Returns a new `access` |
| GET | `auth/me/` | | Current user with `role` |
| GET | `health/` | | Public liveness probe |

```bash
TOKEN=$(curl -s -X POST localhost:8000/api/v1/auth/token/ \
  -H 'Content-Type: application/json' -d '{"username":"admin","password":"<pw>"}' | jq -r .access)
curl -H "Authorization: Bearer $TOKEN" localhost:8000/api/v1/devices/
```

## Devices

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `devices/` | any | Admin: all; others: assigned devices. Filters `is_active`, `connectivity_status`, `uid`; `search`, `ordering` |
| POST | `devices/` | admin | `uid`, `name`, `mqtt_topic` (exact, no wildcards), `location`, `is_active`, `temp_min/max`, `humidity_min/max` |
| GET/PATCH/PUT/DELETE | `devices/{id}/` | read: any · write: admin | |
| PATCH | `devices/{id}/thresholds/` | supervisor, admin | Only threshold fields are applied |
| POST | `devices/{id}/led/` | supervisor, admin | `{state: "on"|"off"|"toggle"}` → publishes retained JSON to the control topic; returns `{topic, payload, led_state}`; **503** if the broker is unreachable |
| GET | `devices/{id}/measurements/?limit=100` | any | Latest readings (plain array, max 1000) |

Device fields include read-only `control_topic`, `last_seen_at`, `connectivity_status`
(`unknown|online|offline`), `led_state`, `latest_measurement`, `active_incidents`, `assignments`.

## Assignments

`assignments/` — list for supervisors/admins, write for admins. Body `{device, user, role}` with
role `worker|supervisor`. A user only sees devices they are assigned to.

## Measurements & connectivity

| GET | `measurements/` | Filters: `device`, `device_uid`, `since`, `until` (ISO 8601) |
|---|---|---|
| GET | `connectivity-logs/` | Filters: `device`, `status`, `since` |

## Incidents

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `incidents/` | any | Filters `device`, `kind`, `status`, `active=true|false`, `since`, `until` |
| GET | `incidents/{id}/` | any | Includes `diagnosis`, `severity`, `reference`, `products_at_risk` |
| POST | `incidents/{id}/acknowledge/` | any (visible device) | Marks the alert as **seen**; only `open` incidents |
| POST | `incidents/{id}/start/` | any (visible device) | Corrective work started |
| GET | `incidents/{id}/assignees/` | supervisor, admin | People who can be assigned |
| POST | `incidents/{id}/assign/` | supervisor, admin | Give the incident to one person |
| GET/POST | `incidents/{id}/messages/` | any (visible device) | Discussion, `{body}`. Never changes the status |
| GET | `incidents/{id}/timeline/` | any | What happened, in order |
| GET | `incidents/{id}/readings/` | any | Readings around the incident |
| POST | `incidents/{id}/diagnosis/` | any (visible device) | `{cause}`: the real cause; the Incident Doctor learns from it |
| GET | `incidents/export/` | any | CSV, same filters as the list |
| POST | `incidents/{id}/resolve/` | supervisor, admin | `{comment?}`; manual resolution |

Kinds: `temp_high`, `temp_low`, `humidity_high`, `humidity_low`, `temp_anomaly`, `humidity_anomaly`, `offline`.
Statuses: `open → acknowledged → resolved`. Threshold incidents auto-resolve (with hysteresis),
offline incidents auto-resolve when the device talks again (`auto_resolved: true`).

## Alerts and settings

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `notifications/`, `notifications/unread/` | any | Your own alerts |
| POST | `notifications/{id}/read/`, `notifications/read-all/` | any | Read, separate from "seen" on the incident |
| GET/PUT | `settings/alerts/` | read: any, write: admin | Minutes before reminder, supervisor and admin alerts |
| GET/POST | `settings/telegram/` | admin | Status / send a test message. Never returns the token |
| GET | `audit-logs/` | admin | Activity log |
| POST | `auth/change-password/` | any | Change your own password |
| CRUD | `cities/`, `agencies/` | read: any, write: admin | Sites |
| GET | `measurements/export/` | any | CSV, same filters as the list |

## Statistics

All accept `?hours=1..2160` (default 24) and `?device=<id>`.

| GET | `statistics/overview/` | Device counts by connectivity, readings count, compliance rate (% readings inside thresholds), temperature/humidity avg/min/max, incident counts, MTTR (minutes) |
|---|---|---|
| GET | `statistics/devices/` | One row per device: latest reading, averages, compliance, active incidents |
| GET | `statistics/report/` | Incidents by day and cause, response by person, sensor health, model information |
| GET | `statistics/timeseries/` | Hourly buckets per device: `temperature_avg/min/max`, `humidity_avg`, `count` |

## Users & resources

| Path | Role | Notes |
|---|---|---|
| `users/` (CRUD) | admin | Body: `username`, `password` (write-only, validated), `first_name`, `last_name`, `email` (optional), `role`, `phone`, `is_active`. You cannot delete yourself. |
| `resources/` (CRUD) | read: any · write: supervisor, admin | Physical assets: `name`, `kind` (`cold_room|freezer|fridge|truck|container|other`), `location`, `capacity`, `description`, `device`, `is_active`. Non-admins only see unlinked resources or those linked to their devices. |

## MQTT contracts

Sensor topic (per device, exact match with `Device.mqtt_topic`), published **non-retained**:

```json
{"uid":"esp8266-coldroom-01","temperature":4.8,"humidity":55.0,"seq":12,"boot":"a1b2c3d4","ts":1765370000,"led":"off"}
```

`uid`, `temperature`, `humidity` are required. `seq`+`boot` (or `ts`) are used for duplicate
detection. `ts` is used as `recorded_at` only if within `MEASUREMENT_MAX_CLOCK_SKEW_SECONDS` of
the server clock; `received_at` is always the server reception time.

Control topic `coldchain/control/<uid>/led` (retained, QoS 1):

```json
{"uid":"esp8266-coldroom-01","led":"on","ts":1765370000,"by":"supervisor1"}
```
