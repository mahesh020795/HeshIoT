# HeshIoT architecture

Accepted baseline: React/TypeScript/Vite served by Nginx; a FastAPI modular monolith with SQLAlchemy/PostgreSQL; Mosquitto MQTT; an Arduino client; and a worker in Docker Compose. Preserve these boundaries unless a measured limitation or a verified requirement justifies a change.

| Boundary | Current responsibility and constraint |
| --- | --- |
| Web console | `frontend/src` contains the workspace, Template Studio, dashboards, device operations and typed API client. Nginx serves the bundle and proxies same-origin HTTP and WebSocket requests. |
| API and persistence | `backend/app/api` serves REST and read-only MCP; services implement product rules. PostgreSQL stores accounts, projects, device credentials, telemetry and operational state. Tenant access is enforced in application queries, not database row policies. PostgreSQL schema changes run through a [versioned migration job](docs/postgres-migrations.md); API and worker startup only check the revision. SQLite demo and test databases still initialize locally. |
| Devices and events | HTTP or MQTT telemetry is validated and persisted. The API hosts the MQTT bridge and an in-process WebSocket hub. Delivery has not been validated across API replicas; Valkey is configured but is not used for this fan-out. |
| Worker and actuation | The worker processes schedules, retention and delivery. A broker publish is distinct from a device acknowledgement, and acknowledgement does not establish physical outcome. Durable scheduling and shared command policy are separate proposals. |
| Current trust boundary | Compose publishes only the dashboard and API to loopback. Local MQTT is internal and anonymous; it is not a remote device trust boundary. No production or external beta deployment is authorized. |

Wire details live in [MQTT protocol](docs/mqtt-protocol.md) and [API contracts](docs/api.md). Product surfaces and UI conventions live in the [handbook](docs/handbook/README.md). See [security reporting](SECURITY.md) for risk and release rules.
