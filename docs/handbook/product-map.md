# Product and implementation map

Specification **HESH-PM v1.0**. User-facing scope is the web console and supported board flows. Where design promises exceed what is shipped, the limitation is recorded here instead of treating catalog copy as evidence.

## Roles and end-to-end journey

| Stage | Person and question | Action and proof of completion |
| --- | --- | --- |
| Evaluate | Student or buyer: “What does it do?” | Landing page → sample workspace. Make it clear that demo values and credentials are not a connection to their board. |
| Join | Account owner: “Can I get into my workspace?” | Register with workspace and account details → verify email → sign in. Handle wrong password, recovery, invalid/expired link and resend without losing the next action. |
| Start | Builder: “What should I build first?” | Starter workspace → select a preset or create a project → add a compatible device → define Signals. Confirm the board and project before revealing a setup token. |
| Configure | Builder: “Which signal does this widget use?” | Template Studio → Signals and their data types → Dashboard builder → bind, position, resize and save. Use Code to generate a sketch matching tenant, device and Signal IDs. Test with Simulator when useful; simulator output is not hardware proof. |
| Commission | Technician: “Is the board working end-to-end?” | Flash compatible firmware → open Board Test → verify a recent reading → on a safe test rig publish one known command → verify board ACK on the expected Signal. Broker publish alone is not a confirmed physical action. |
| Operate | Operator: “What is happening now?” | Dashboard for current readings and controls; Data History for time-stamped evidence and CSV; Schedules and Notifications for automation and alerts; Devices for reachability and last seen. Distinguish offline, stale and empty. |
| Maintain | Owner or support: “What changed and what needs attention?” | Confirm workspace, project, device, Signal and time window; read command log / ACK and firmware serial log; rotate compromised tokens; review plan limits and browser push in Settings. Never export or paste secrets in support tickets. |

## Screen and state inventory

| ID | Screen / code owner | Responsibilities and edges |
| --- | --- | --- |
| PM-01 | Landing and demo entry; separate landing checkout, `App.tsx` | Explain product, demo and sign-in entry. Keep marketing actions separate from hard-to-reverse console actions. |
| PM-02 | Auth; `LoginPage.tsx`, `VerifyEmailPage.tsx` | Login, signup, forgot/reset password, resend and verification. Define loading, unauthenticated, rejected, expired, success and retry paths. Never show tokens as help text. |
| PM-03 | Starter and hardware setup; `StarterWorkspacePage.tsx`, `App.tsx` | New or returning user, task progression and device handoff. Distinguish demo and account workspaces. Retain and resume onboarding state. |
| PM-04 | Dashboard; `DashboardPage.tsx`, `DashboardHeaderDetails.tsx` | Context, connection status, widget grid and builder entry. Handle no device, unreadable signal, old value, no history, and command failure. Preserve saved grid position and stable widget IDs. |
| PM-05 | Projects; `App.tsx` | Create, rename/select and delete scoped projects. Show affected objects on destructive actions; guard edits when account or plan disallows them. |
| PM-06 | Templates and Template Studio; `App.tsx`, `TemplateStudioPage.tsx` | Setup, migration, Signals, Dashboard, Notifications, Code and simulator-related flows. Validate duplicate Signal IDs and unknown bindings, persist changes using revisions, and show save failure. Templates are reusable definitions; a connected device is a deployed instance. |
| PM-07 | Devices; `DevicesPage.tsx` | Register/edit/manage devices, show board, project, connection, last seen, topics and setup snippet. Token rotation affects firmware; warn and limit secret exposure. |
| PM-08 | Board Test; `App.tsx` | Project/device context, telemetry topics and latest values, command topic, status/log and ACK evidence. Show awaiting telemetry, publish failure, and awaiting ACK separately. |
| PM-09 | Schedules; `SchedulesPage.tsx` | Target device, Signal, command value, recurrence, time zone, active state and deletion. Show invalid time and limits without implying a schedule executed. Dashboard schedule widget is a typed device input, not this server-side schedule list. |
| PM-10 | Data History; `HistoryPage.tsx` | Device and Signal filters, recent rows, timestamps, and CSV export. Preserve not-loaded vs no data; document units and values for non-scalar payloads. |
| PM-11 | Notifications; `NotificationsPage.tsx` | Inbox, read/unread, timestamp, mark read, account-only manual test, and empty and retry states. Delivery channel (push, in-app, email) is not a hardware address. |
| PM-12 | Settings; `SettingsPage.tsx` | Account details, verification/security, quotas, plan comparison, push subscription, sign-out. Use the server usage result for real caps; catalog copy is not proof of checkout, fleet tools, OTA, white-label or an SLA. |

## Widget contract and catalogue

All widgets use a stable widget ID, workspace/project context, optional device binding, Signal address, layout dimensions and type-specific settings. A missing reading is not zero. Keep units visible and separate from numeric values. For commands, keep desired value separate from an acknowledged result; verify on Board Test. Keep optional visual settings and Signal identity intact when resizing.

| ID | Widget | Inputs, outputs and QA case |
| --- | --- | --- |
| W-01 | Gauge and meter | Numeric reading, minimum/maximum, unit, colour; show uncluttered scale and a legible reading at minimum size. Test no value, boundary and out-of-range readings. |
| W-02 | Value and text | Scalar or text payload, label and optional unit; no-data fallback, long text and zero must stay distinct. |
| W-03 | Chart | Timestamped numeric samples; test one-point display, several samples, no data, changed signal/window and stale reading. Do not fabricate a line when history is missing. |
| W-04 | LED, battery and signal strength | Boolean or numeric indicator; show ON/OFF, percentage or dBm as appropriate, including missing value. Colour alone is not state. |
| W-05 | Switch and momentary push button | Boolean action; use deliberate click, disable/test permissions as appropriate, distinguish a publish from a board ACK. Verify malformed, offline and duplicate-click handling. |
| W-06 | Slider | Numeric control option appears in platform configuration/validation; validate persistence and rendering before committing a slider workflow to users. Do not infer an interactive control from a registry entry. |
| W-07 | GPS map | Latitude/longitude payload, optionally speed/accuracy; check invalid/missing coordinates, no tiles and zoom. Location is sensitive data. |
| W-08 | Camera | Snapshot URL; distinguish absent and failed media, check mobile sizing and safe URL handling. It is not proof of continuous video recording. |
| W-09 | Date, time and day input | Sends correctly typed values when exposed in the UI; test constraints, time zone assumptions and reload. Date/day are renderer capabilities and may not be offered by the current builder. |
| W-10 | Schedule widget | Days, time slots and duration; format and bound values, keep local value separate from the server schedule and provide long-term verification on the board. |
| W-11 | Serial LCD and event monitor | Show plain text / structured data safely; preserve useful line breaks and cap visual height. Test empty, long and malformed messages. |
| W-12 | Tank, flood and threshold | Numeric measurement, range, units and threshold; verify low/normal/high states, null values and resized labels. Renderer, builder, and backend allowlist parity is a release check, not a guarantee of every account’s access. |
| W-13 | Power hub | Numeric reading and summary display. Some demo fallbacks are illustrative; explicit telemetry is needed before using the widget as a field measurement. |

## System reference

The [accepted architecture baseline](../../ARCHITECTURE.md) owns runtime and trust boundaries. This table is an orientation aid for product support.

| Layer | Implementation and support concern |
| --- | --- |
| Web | React/TypeScript/Vite in `frontend`; `App.tsx` owns workspace/navigation, `lib/api.ts` is the REST client, and `workspace.css` applies console design rules. Nginx serves the build and proxies API traffic. |
| API | FastAPI routes in `backend/app/api/routes`; authenticated operations scoped to the workspace. OpenAPI is served at `/api/docs`; see [API guide](../api.md). MCP tools are an integration surface, not permission to actuate devices without a sanctioned workflow. |
| Data | SQLAlchemy models in `backend/app/models/domain.py`; PostgreSQL stores tenants, users/onboarding/auth tokens, projects, devices, dashboards, templates, telemetry, alert rules, notifications, push subscriptions, schedules and command logs. |
| Events | MQTT broker (Mosquitto), ingestion/ACK bridge and project-scoped web updates. The WebSocket hub is in-process; the worker runs time-based schedules. See [MQTT protocol](../mqtt-protocol.md) for scoping and dedupe where implemented. |
| Board | Arduino SDK/examples in `arduino/SparkIoT` and `examples/arduino`; user sketches may use template output, reconnect logic, `writeSignal`, `onCommand` and `ack`. Test by board profile; compile alone is not a hardware pass. |
| Operations | Compose manifests and health checks, local/staging verification before rollout, backups and migration rehearsals. See [deployment](../deployment.md), [board testing](../board-testing.md) and [Signal cutover](../signal-cutover.md). |

Numbered addresses use `S0`, `S1`, etc. REST uses `signals`, `signal_id` and `signalRecordId`; MQTT examples use `spark/v1/<tenant>/<device>/telemetry/S0`, `command/S3` and `ack/S3`. Never bind arbitrary commands to live equipment based only on these examples.
