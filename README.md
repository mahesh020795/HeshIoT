# HeshIoT MVP

> **Current deployment: local Docker only.** Open `http://127.0.0.1:5173`. PostgreSQL, Valkey, and MQTT are internal to Compose. The HTTP and MQTT examples for a public VPS below are historical; do not open those ports or use them as production instructions. Keep VPS deployment disabled until the HTTPS proxy, authenticated TLS broker, and device permissions are verified.

HeshIoT is a Rectronx IoT SaaS platform for students, makers, educators, operators, and growing businesses. The web-first build opens directly to a guided demo dashboard so customers can understand the board-to-cloud control experience before creating an account.

The repository also includes the FastAPI modular monolith, PostgreSQL, Valkey, Mosquitto MQTT, WebSocket realtime foundation, seed data, MQTT ingestion bridge, persisted Template Studio data, and the installable `SparkIoT` Arduino IDE library for real ESP32/ESP8266 testing plus Arduino `Client` adapter boards such as Ethernet and WiFiNINA.

## Product name and compatibility

**HeshIoT** is the customer-facing brand. The Arduino class/header remains `SparkIoT` and MQTT keeps the `spark/v1` namespace. Numbered addresses use `S0`, `S1`, etc.; use the [Signal cutover](docs/signal-cutover.md) when upgrading existing integrations or boards.

The [product and engineering handbook](docs/handbook/README.md) is the maintained reference for design tokens, screens, widgets, verification, and release operations.

## Official HeshIoT account model

New signups start on **Free**. Existing accounts keep their assigned plan. Telemetry quotas count accepted readings in a UTC calendar month; retries with a matching stored message ID and dashboard commands do not use another reading. Alert rules and active schedules share one automation allowance.

| Plan | Price | Best for | Limits |
| --- | ---: | --- | --- |
| Free | RM0/month | Learning, prototyping and personal IoT projects | 1 user, 1 project, 5 devices, 200,000 accepted readings/month, 7-day history, 5 active alerts and schedules combined |
| Plus | RM25/month | Complete student/customer IoT projects | 1 user, 3 projects, 3 devices, 1,000,000 messages/month, 30-day history, 5 automations |
| Pro | RM49/month | Developers, freelancers and growing businesses | 1 user, 10 projects, 10 devices, 10,000,000 messages/month, 90-day history, 20 automations |
| Max | RM99/month | Commercial deployments and small teams | 10 users, 30 projects, 30 devices, 50,000,000 messages/month, 365-day history, 100 automations |
| Enterprise | Contact sales | Organizations, OEMs and large-scale deployments | Custom limits, white-label, custom domain, dedicated support and optional dedicated infrastructure |

Widget access grows by tier: Free includes core widgets, Plus adds smart widgets such as scheduler/GPS/camera/joystick, Pro and Max add advanced widgets and API access, and Enterprise includes the full platform.

## Local Setup

Use Docker Desktop with Compose v2. From a **fresh** checkout, copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell or `cp .env.example .env` in a POSIX shell). Do not overwrite an existing environment file or commit it.

```sh
git rev-parse HEAD
docker compose up --build -d --wait
docker compose ps
```

- Dashboard: http://127.0.0.1:5173
- API docs: http://127.0.0.1:8000/api/docs
- Readiness: http://127.0.0.1:8000/health/ready

Database, cache and MQTT ports are private to Compose; demo seeding is opt-in. Do not run a second stack on the same host ports. For separate local checks run pytest from `backend/` and again from the repository root for repository contracts, and run `pnpm install --frozen-lockfile`, `pnpm test` and `pnpm build` from `frontend/`. See [architecture](ARCHITECTURE.md), [security](SECURITY.md), and [engineering instructions](AGENTS.md).

New PostgreSQL volumes are initialized by the Compose migration job. To upgrade an existing unversioned volume, follow the [PostgreSQL migration runbook](docs/postgres-migrations.md) before starting the new API or worker.

Generated sketches use a non-routable broker placeholder by default. Do not flash demo credentials or use historical public-broker examples. Physical board verification needs an explicitly configured, isolated test broker and known-safe hardware.

The frontend currently starts without login and shows the Smart Irrigation dashboard first.
The Docker frontend image serves the built React app with Nginx. Vite dev server is not used in the production Compose stack.

## HeshIoT MCP server

HeshIoT exposes a tenant-scoped MCP-compatible JSON-RPC endpoint at `/api/v1/mcp`.
AI clients authenticate with the same user access token used by the web API:

```http
POST /api/v1/mcp
Authorization: Bearer <HESH_ACCESS_TOKEN>
Content-Type: application/json
```

The read-only tool surface includes `list_projects`, `list_devices`, and
`get_dashboard`. The server scopes every read to the authenticated tenant. Use
the signed-in console to edit dashboards, generate sketches, and control devices.

Example discovery request:

```json
{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}
```
Nginx proxies browser calls from `/api/v1` to the FastAPI container, so the normal web app path does not require browser CORS.

Backend demo login for API testing:

```text
Email: demo@sparkiot.dev
Password: SparkDemo123!
Tenant: demo-tenant
ESP32 irrigation device: device-irrigation
ESP32 irrigation token: spk_dev_irrigation_demo_9f3a
```

## SaaS Authentication

HeshIoT includes production-shaped SaaS auth surfaces:

- Existing account login
- Free workspace signup
- Password reset request
- Password reset confirmation

Password reset tokens are stored only as SHA-256 hashes and expire after 30 minutes. Confirming a reset updates the Argon2 password hash and revokes the user's existing refresh tokens so old sessions are signed out.

HeshIoT is Resend-ready for real verification and reset emails. For the current Rectronx test domain, put the Resend API key only in the VPS `.env` file, never in Git:

```env
ENVIRONMENT=production
APP_PUBLIC_URL=http://iot.rectronx.com
RESEND_API_KEY=re_your_resend_key
SMTP_FROM_EMAIL=HeshIoT <no-reply@rectronx.com>
EXPOSE_DEV_EMAIL_TOKENS=false
```

In Resend, verify `rectronx.com` or the exact sender/domain before using `no-reply@rectronx.com`. Until the sender is verified, use a Resend-approved test sender from your Resend dashboard.

SMTP fallback is still supported if you later use another provider:

```env
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587
SMTP_USERNAME=your-smtp-user
SMTP_PASSWORD=your-smtp-password
SMTP_FROM_EMAIL=HeshIoT <no-reply@rectronx.com>
SMTP_USE_TLS=true
```

For local development only, `EXPOSE_DEV_EMAIL_TOKENS=true` allows `/api/v1/auth/password-reset/request`, signup, and verification resend to expose one-time testing tokens in API responses. Production should keep `EXPOSE_DEV_EMAIL_TOKENS=false` and rely on emailed links.

### First-login SaaS onboarding

New accounts start in a guided Free workspace. HeshIoT creates the tenant, owner user and onboarding state, but it does not create a template, project, device or dashboard until the user starts setup.

The demo dashboard remains available from the workspace as a clearly labelled preview using simulated telemetry. It is separate from customer-owned tenant data.

Signed-in dashboard input widgets publish commands and are also persisted as latest telemetry for the same device and signal ID. That means time-only and schedule widgets survive refresh and can be restored on another browser session through `/api/v1/telemetry/projects/{project_id}/latest`.

## Publish Demo Telemetry

HTTP:

```bash
curl -X POST http://localhost:8000/api/v1/telemetry/ingest \
  -H "Content-Type: application/json" \
  -d "{\"device_id\":\"device-irrigation\",\"token\":\"spk_dev_irrigation_demo_9f3a\",\"channel\":\"S0\",\"value\":31.5,\"unit\":\"C\"}"
```

MQTT:

```bash
mosquitto_pub -h 127.0.0.1 -p 1883 -t spark/v1/demo-tenant/device-irrigation/telemetry/S0 -m "{\"token\":\"spk_dev_irrigation_demo_9f3a\",\"value\":31.8,\"unit\":\"C\",\"message_id\":\"pc-test-1\"}"
```

MQTT topic shape:

```text
spark/v1/{tenant_id}/{device_id}/telemetry/{signal_id}
spark/v1/{tenant_id}/{device_id}/command/{signal_id}
spark/v1/{tenant_id}/{device_id}/ack/{signal_id}
spark/v1/{tenant_id}/{device_id}/status
```

## Persistent Template Studio

The no-login web MVP loads and saves Template Studio data through demo-safe backend routes:

- `GET /api/v1/demo/templates`
- `GET /api/v1/demo/templates/{template_id}`
- `PUT /api/v1/demo/templates/{template_id}`

Signed-in customer workspaces use real tenant-scoped template routes:

- `GET /api/v1/templates`
- `POST /api/v1/templates`
- `GET /api/v1/templates/{template_id}`
- `PUT /api/v1/templates/{template_id}`

The recommended account flow is now `Template -> Project -> Signals -> Device -> Code -> Board Test -> Live Dashboard`. Create a reusable template first, create a project from that template, configure signals, the dashboard, and notifications in Template Studio, then provision the physical board. Saved data includes template name, board, description, signals, notification rules, and dashboard widget layout/config. The API uses optimistic `revision` checks so stale browser tabs cannot silently overwrite newer template changes.


## Data History and CSV Export

The Data History page now works in the no-login demo flow. It shows recent telemetry for the selected device, filters by signal ID, and exports CSV from:

```text
GET /api/v1/demo/devices/{device_id}/history
GET /api/v1/demo/devices/{device_id}/history.csv
```

Signed-in customer workspaces use protected tenant-scoped history and export routes:

```text
GET /api/v1/telemetry/devices/{device_id}/history
GET /api/v1/telemetry/devices/{device_id}/history.csv
```

The account CSV route verifies the device belongs to the authenticated tenant before returning data.

Example:

```bash
curl "http://localhost:8000/api/v1/demo/devices/device-irrigation/history.csv?signal_id=S0" -o irrigation-v0-history.csv
```

## Test With ESP32 / NodeMCU ESP8266 / Arduino Client Boards

Open `Templates -> Code` in the web app to generate a board-specific Arduino IDE sketch for the selected template and device. The generated sketch now uses the reusable `SparkIoT` Arduino library:

```cpp
#include <SparkIoT.h>

SparkIoT.begin(WIFI_SSID, WIFI_PASSWORD, BROKER_HOST, BROKER_PORT, SPARK_TENANT_ID, SPARK_DEVICE_ID, SPARK_DEVICE_TOKEN);
SparkIoT.writeSignal("S0", 29.4, "C");
SparkIoT.onCommand("S3", onPumpCommand);
SparkIoT.ack("S3", true, "Pump command applied");
SparkIoT.publishStatus("online");
```

For Ethernet, WiFiNINA, WiFiS3, MKR GSM/NB, and similar boards, connect the network first and pass the board's `Client` object into the HeshIoT `SparkIoT` device library:

```cpp
EthernetClient networkClient;
SparkIoT.begin(networkClient, BROKER_HOST, BROKER_PORT, SPARK_TENANT_ID, SPARK_DEVICE_ID, SPARK_DEVICE_TOKEN);
```

Installable Arduino library:

- `arduino/SparkIoT/library.properties`
- `arduino/SparkIoT/src/SparkIoT.h`
- `arduino/SparkIoT/src/SparkIoT.cpp`

Create the Arduino IDE ZIP package:

```bash
python scripts/package_arduino_library.py
```

This writes `outputs/SparkIoT-Arduino-Library-v1.0.0.zip`, which can be installed from Arduino IDE with `Sketch -> Include Library -> Add .ZIP Library...`.

Included examples:

- `arduino/SparkIoT/examples/ESP32_Smart_Irrigation/ESP32_Smart_Irrigation.ino`
- `arduino/SparkIoT/examples/ESP8266_Home_Relay/ESP8266_Home_Relay.ino`
- `arduino/SparkIoT/examples/GPS_Tracker/GPS_Tracker.ino`
- `arduino/SparkIoT/examples/Camera_URL/Camera_URL.ino`
- `arduino/SparkIoT/examples/Generic_Client_Adapter/Generic_Client_Adapter.ino`
- `examples/arduino/SparkIoT_ESP32/SparkIoT_ESP32.ino`
- `examples/arduino/SparkIoT_ESP8266/SparkIoT_ESP8266.ino`

Before uploading, replace WiFi credentials and set `BROKER_HOST` to your PC/Laptop LAN IP address, not `127.0.0.1`. For the current Rectronx MQTT subdomain test, use `mqtt.rectronx.com`.

For authenticated customer workspaces, open `Templates` first and create the reusable board model. Then create a `Project` from that template, configure its signals, and open `Devices` to provision the physical board. Copy the one-time token immediately into the Arduino sketch or Code tab output. To replace a lost/shared credential later, click `Regenerate token`. HeshIoT stores only token hashes, so raw tokens are hidden again after refresh and old board credentials stop working after rotation.

See:

- `docs/arduino-library.md`
- `docs/board-testing.md`
- `docs/deployment.md`
- `docs/mqtt-protocol.md`
- `docs/api.md`

## Production Notes

Docker Compose is for local deployment and VPS evaluation. Production requires HTTPS, rotated secrets, off-server PostgreSQL backups, restore tests, monitoring, dependency updates, commercial-safe map tiles, and privacy/acceptable-use documents. Camera streaming in this MVP supports snapshot or direct-stream URLs only; relay, recording and transcoding need a separate bandwidth cost study.

For VPS deployment, `scripts/deploy_vps.sh` uses `docker-compose.prod.yml` on top of the local Compose file. In that production profile, PostgreSQL and Valkey are not exposed publicly, and the direct API port 8000 is bound to localhost only. Browser traffic and HTTP fallback from boards should use `http://YOUR_VPS_IP/api/v1` through the frontend Nginx proxy; MQTT board traffic continues to use port 1883.

Browser Web Push is production-shaped but requires VAPID keys before real browser delivery is enabled:

```env
VAPID_PRIVATE_KEY=your-private-vapid-key
VAPID_PUBLIC_KEY=your-public-vapid-key
VAPID_SUBJECT=mailto:admin@yourdomain.com
```

Without VAPID keys, HeshIoT still creates in-app notifications and alert history, but skips browser push delivery safely.

After signing in, open `Settings -> Browser push` and click `Enable browser push` to register the browser service worker and save the subscription to `/api/v1/notifications/push-subscriptions`.

Schedule automation is available through `/api/v1/schedules`. A schedule targets one project device channel, uses a local `time_of_day`, supports `daily`, `weekdays`, `weekends`, or day-code recurrence such as `mon,wed,fri`, and the worker publishes the command once per occurrence with an idempotent command-log key.

## Development Workflow

Use these commands for repeatable local work:

```bash
make up
make test
make build
make package
```

The repository includes:

- GitHub CI: `.github/workflows/ci.yml`
- Optional GitHub-to-VPS deploy: `.github/workflows/deploy-vps.yml`
- VPS deploy script: `scripts/deploy_vps.sh`
- Linux-safe release packager: `scripts/package_release.py`

## GitHub to VPS Deployment

Push code to GitHub:

```bash
git remote add origin https://github.com/mahesh020795/HeshIoT.git
git add .
git commit -m "Initial HeshIoT MVP"
git branch -M main
git push -u origin main
```

On the VPS, first-time setup:

```bash
git clone https://github.com/mahesh020795/HeshIoT.git ~/spark-iot
cd ~/spark-iot
cp .env.example .env
nano .env
bash scripts/deploy_vps.sh
```

For the current demo VPS:

```env
CORS_ORIGINS=http://localhost,http://localhost:5173,http://localhost:8080,http://iot.rectronx.com,http://iot.rectronx.com:5173,https://iot.rectronx.com,https://iot.rectronx.com:5173
APP_PUBLIC_URL=http://iot.rectronx.com
VITE_API_BASE=/api/v1
VITE_MQTT_HOST=mqtt.rectronx.com
VITE_MQTT_PORT=1883
```

For the current Rectronx subdomain test, create this DNS record before switching users to the domain:

| Type | Name | Value | Notes |
| --- | --- | --- | --- |
| A | `iot` | Your Google Cloud VM external IP | Use DNS-only if your DNS provider has a proxy option, because raw MQTT on port 1883 must reach the VM directly. |

On the current demo VPS, open the production frontend at `http://iot.rectronx.com`. The old testing URL `http://iot.rectronx.com:5173` is kept as a temporary compatibility alias that serves the same Nginx-built app, not the Vite dev server.

After GitHub is connected, deploy updates on the VPS with:

```bash
cd ~/spark-iot
bash scripts/deploy_vps.sh
```

The VPS workflow is disabled. Its source is manual-only and is not a deployment authorization. Do not configure VPS credentials or enable the workflow until the founder approves a separate production design. Treat the historical public addresses above as migration context, not setup instructions.
