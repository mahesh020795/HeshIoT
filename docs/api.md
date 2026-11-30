# API Overview

REST APIs are versioned under `/api/v1`. OpenAPI is available at `/api/docs`.

Main resources:

- `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/me`
- `/tenant/usage`
- `/projects`
- `/devices`
- `/dashboards/project/{project_id}`
- `/templates`
- `/templates/{template_id}`
- `/demo/templates`
- `/demo/templates/{template_id}`
- `/demo/devices/{device_id}/history`
- `/demo/devices/{device_id}/history.csv`
- `/telemetry/ingest`
- `/telemetry/projects/{project_id}/latest`
- `/telemetry/devices/{device_id}/history`
- `/telemetry/devices/{device_id}/history.csv`
- `/notifications`
- `/notifications/push-public-key`
- `/notifications/push-subscriptions`
- `/schedules`
- `/realtime/ws`

## Tenant usage and plans

`GET /api/v1/tenant/usage` returns the active account plan plus current usage. The official catalog is Free, Plus, Pro, Max and Enterprise. The response includes user/device/project counts, monthly price, message quota, automation limit, widget limit, retention window, feature list, widget groups and support level.

New signups default to the Free plan. See the server's usage response for effective caps; catalog copy does not establish feature availability.

## Session refresh

`POST /api/v1/auth/refresh` takes JSON `{"refresh_token":"<refresh token>"}` in the request body. Do not pass refresh credentials in a URL.

## Realtime WebSocket

Dashboards connect to `/api/v1/realtime/ws?project_id={project_id}` and offer WebSocket subprotocols `heshiot.v1` and `auth.<access token>`. The server selects `heshiot.v1`, validates the origin and active session, checks ownership, and periodically revalidates the project scope. Do not put the token in the URL or log the credential-bearing offer header.

## Demo Template Studio

The no-login MVP uses demo endpoints so the web dashboard can be tested before full auth is enabled:

- `GET /api/v1/demo/templates` lists the three persisted Starter templates.
- `GET /api/v1/demo/templates/{template_id}` loads one template.
- `PUT /api/v1/demo/templates/{template_id}` echoes a draft. It does not persist changes to shared demo data. Use the authenticated endpoints for durable saves.

Errors use HTTP status codes and stable detail codes for plan limits, stale dashboard revisions, and stale template revisions.

## Account Template Studio Persistence

Signed-in tenants use authenticated template endpoints for real customer projects:

- `GET /api/v1/templates` lists tenant templates.
- `POST /api/v1/templates` creates one template for a project dashboard.
- `GET /api/v1/templates/{template_id}` loads one tenant template.
- `PUT /api/v1/templates/{template_id}` saves template metadata, board, signals (the `signals` payload field), notification rules, and dashboard widget JSON.

The payload shape matches the demo Template Studio payload. HeshIoT enforces one template per project and uses `revision` checks on both the template and dashboard. Duplicate project templates return `409` with `template_project_exists`; stale template saves return `409` with `stale_template_revision`.


## Demo History and CSV Export

The no-login dashboard uses demo history endpoints so board telemetry can be inspected without creating an account:

- `GET /api/v1/demo/devices/{device_id}/history` returns the latest 1,000 readings for one demo device.
- `GET /api/v1/demo/devices/{device_id}/history?signal_id=S0` filters history by signal ID.
- `GET /api/v1/demo/devices/{device_id}/history.csv` downloads the same data as CSV for reports, FYP logs, and board debugging.

CSV columns are `observed_at`, `server_at`, `device_id`, `signal_id`, `value`, and `unit`. Object values such as GPS coordinates are JSON-encoded inside the value column.

## Account History and CSV Export

Signed-in customer workspaces use tenant-scoped history endpoints:

- `GET /api/v1/telemetry/devices/{device_id}/history` returns the latest 1,000 readings for one authenticated tenant device.
- `GET /api/v1/telemetry/devices/{device_id}/history?signal_id=S0` filters by signal ID.
- `GET /api/v1/telemetry/devices/{device_id}/history.csv` downloads the same tenant-scoped data as CSV.

The API verifies the requested device belongs to the authenticated user's tenant before returning JSON or CSV. Cross-tenant device IDs return `404`.

## Template Alerts and Board Test

Save a template to activate its rules for the selected signal and board (or all boards in the project). Configurations saved before this change must be reviewed and saved again before they run. `GET /api/v1/templates/{id}/alert-status` returns the latest evaluation per rule and active board, including the last trigger and delivery outcome. Keep the backend worker running for queued delivery. Email requires a verified recipient and configured mail provider; browser push requires a subscription and VAPID configuration. Free workspaces share five slots across template alert rules and enabled cloud schedules.

Board Test sends `POST /api/v1/devices/{id}/commands?track_ack=true` and matches the returned `command_id` against a credential-checked board acknowledgement. Install the current SparkIoT Arduino library and reflash older firmware to send that ID back. Use an authenticated, access-controlled broker on a trusted or TLS-protected connection before relying on this in production: the development broker is not a trust boundary. A broker-confirmed publish is not proof that the board received or acted on the command; a firmware acknowledgement is not a physical measurement of the actuator.

## Web Push

HeshIoT stores browser Web Push subscriptions and dispatches push payloads when notifications are created or threshold alerts fire.

- `GET /api/v1/notifications` lists in-app notification history for the authenticated tenant user.
- `POST /api/v1/notifications` creates an in-app notification and attempts browser push delivery when VAPID is configured.
- `PATCH /api/v1/notifications/{notification_id}/read` marks one authenticated user's notification as read.
- `GET /api/v1/notifications/push-public-key` returns `{ "public_key": "..." }` from `VAPID_PUBLIC_KEY`.
- `POST /api/v1/notifications/push-subscriptions` upserts the authenticated user's subscription endpoint and keys.
- `DELETE /api/v1/notifications/push-subscriptions` removes the authenticated user's subscription endpoint.

Push delivery is enabled only when `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, and `VAPID_SUBJECT` are configured. If VAPID keys are empty, HeshIoT still stores in-app notifications and skips browser delivery safely.

## Schedules

HeshIoT schedule rules provide the Blynk Timer-style automation foundation for time input, day input, and scheduled commands.

- `GET /api/v1/schedules` lists the authenticated tenant's schedules.
- `POST /api/v1/schedules` creates a schedule for one project device channel.

Create payload:

```json
{
  "project_id": "project-irrigation",
  "device_id": "device-irrigation",
  "signal_id": "S3",
  "value": true,
  "time_of_day": "06:30",
  "recurrence": "mon,wed,fri",
  "timezone": "Asia/Kuala_Lumpur",
  "is_active": true
}
```

`recurrence` accepts `daily`, `weekdays`, `weekends`, or comma-separated day codes: `mon,tue,wed,thu,fri,sat,sun`. The worker checks schedules once per minute, publishes the command to the MQTT command topic, and writes a command log with an idempotency key so the same occurrence is not sent twice.

## Signal ID cutover

New API payloads use `signals` for the template collection, `signal_id` for the numbered address (for example, `S0`), and `signalRecordId` for references to a specific saved signal record. Notification delivery still uses `channel` for Push, In-app, or Email.
