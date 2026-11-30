# Phase 2B: reliable commands in the local bench

**Local bench only.** Keep the existing HeshIoT Compose project untouched. The reliable lane is off by default, uses the existing worker and an additive PostgreSQL table, and is enabled only for explicitly enrolled device/Signal pairs. It supports boolean values for the USB-only ESP32 sketch. It is not a remote equipment control release.

## Behavior

- The API requires an `Idempotency-Key` for enrolled devices. Reuse the same key only for retrying the same request. A key reused with a different payload is rejected. A paused or invalid enrolled target is never sent over the legacy topic.
- The worker claims a durable row before MQTT and rechecks eligibility and claim validity immediately before publication. Revocation after an MQTT send cannot recall the message; the reference firmware independently validates expiry and rejects duplicates. Multiple distinct commands are not a physical sequencing guarantee.
- Commands expire after 30 seconds. A scheduled occurrence is eligible only during the first 30 seconds of its local scheduled minute; missed occurrences do not backfill. The same local minute is recorded once, including a repeated DST hour.
- The MQTT publish uses a separate non-retained `command_v2` topic and expiry. The broker role also separates `ack_v2` from legacy device traffic. An ambiguous send is never retried automatically; broker acceptance and device acknowledgement are distinct. Neither proves a physical outcome, and command requests never become measured telemetry in the reliable lane.

## Reproduce the software verification

Use a clean, private checkout, Docker Desktop's local Linux engine, and the existing backend dev dependencies. With the Phase 2A bench stopped, run the commands below from the Phase 2B checkout. This uses disposable credentials and binds all endpoints to loopback. Do not use the production database or a shared Docker daemon.

```powershell
python scripts/mqtt_bench.py init
$env:HESHIOT_BENCH_BIND = '127.0.0.1'
docker compose -p heshiot-phase2b-bench -f compose.mqtt-bench.yml up -d --wait broker
python scripts/mqtt_bench.py service bridge --reliable
python scripts/mqtt_bench.py service sender --reliable
python scripts/mqtt_bench.py app-env
$env:HESHIOT_P2B_TEST_TARGET = 'board-' + [guid]::NewGuid().ToString('N').Substring(0,12)
$env:RELIABLE_COMMAND_TARGETS = "${env:HESHIOT_P2B_TEST_TARGET}:S1"
$env:HESHIOT_COMMAND_TEST_DSN = 'postgresql+psycopg://bench:disposable-local-bench@127.0.0.1:15488/bench'
docker compose -p heshiot-phase2b-bench -f compose.mqtt-bench.yml -f compose.reliable-command-bench.yml --profile app up -d --build --wait
python -m pytest -q tests/test_reliable_command_bench.py backend/tests/test_command_queue.py
```

To rehearse rollback in the test, first set `HESHIOT_P2B_ROLLBACK_IMAGE` to the **local SHA-256 image ID** of a verified Phase 2A API image. The test will pause and stop the Phase 2B API/worker, quarantine a real queued test intent, start temporary Phase 2A API/worker containers against the disposable database, and check for no replay. Both temporary Phase 2A containers are stopped afterward.

## PostgreSQL security closeout — 30 November 2026

The isolated candidate keeps PostgreSQL 16.16, upgrades Alpine `libxml2` to `2.13.9-r5`, and rebuilds upstream `gosu` 1.20 using Go 1.26.10. Neither default Compose file changes. Build and validate locally from the repository root:

```powershell
docker build --platform linux/amd64 -f infra/postgres/Dockerfile.phase2 -t heshiot-postgres:p2-closeout infra/postgres
$env:HESHIOT_P2_POSTGRES_IMAGE = docker image inspect heshiot-postgres:p2-closeout --format '{{.Id}}'
./scripts/verify-phase2-postgres-restore.ps1 -ImageId $env:HESHIOT_P2_POSTGRES_IMAGE
```

To test the application against this image, follow the bench setup above and add `-f compose.postgres-phase2.yml` after the two existing files for both startup and shutdown. On a previously built local bench, use `--no-build --pull never` to test exactly the cached application images and check the PostgreSQL container's image ID before running tests. A new build must be rescanned and reverified; the recorded image ID below is not a registry tag.

- Application revision: `aaab2868d5e16c31c23ed11e4b40085525cc21e7`. PostgreSQL test image: `sha256:165cc2a237b4a80c2878b9dd4a1fbe7f28734a01d2a5b4c807f035a31a7aa3d5`.
- Trivy 0.76.2 with the 30 November 01:09 UTC DB: PostgreSQL dropped from 1 critical / 32 high to **0 critical / 0 high**; 7 medium, 4 low, and 1 unknown remain. This is not an assertion that the image is vulnerability-free.
- Synthetic backup from the original image restored into a fresh, network-isolated volume. XML reads, non-root operation, and readback after restart passed. This is not a restore of any real HeshIoT database. The patched image also passed six PostgreSQL/API/worker/MQTT simulator and queue tests, including the Phase 2A application rollback without command replay.
- Backend: 85 passed. Repository: 63 passed, 2 opt-in checks skipped in the default run; both opt-in checks passed separately (13 Phase 2A policy and TLS/provisioning bench tests, 6 Phase 2B tests as above). Frontend: 102 passed; production build passed with a bundle-size warning.
- Repeating the documented Docker build using the local build cache produced identical runtime filesystem layers; its attestation changed the index digest. Independent review found no isolation or build blocker; cleanup was tightened to target only containers labeled by the current restore run and the restore was rerun.
- No live data, configuration, Compose project, or hardware changed. API and worker image findings still require release-time disposition; their Debian base findings were not fixed by this database work. ESP32 hardware and any live replacement or external rollout remain separate gates.

## USB-only ESP32 check

1. In a fresh worktree, follow the [Phase 2A private-network setup](mqtt-bench.md#verify-one-esp32) for the DNS name, restricted firewall access, TLS port and CA. Use the Phase 2B Compose overlay above instead of the Phase 2A API startup, and provision both broker service identities with `--reliable`. Do not run the automated software test against the hardware bench. Ensure only the broker listens on the selected private interface and the API stays on loopback.
2. Start with `RELIABLE_COMMAND_TARGETS=pending:S1` to allow bench API setup without enabling a real target. Register a synthetic workspace, create a project and one device, and keep the application token private. Provision the device using `python scripts/mqtt_bench.py --host <certified-DNS-name> device <tenant-id> <device-id> --reliable`. Set `RELIABLE_COMMAND_TARGETS` to the actual `<device-id>:S1` and rerun Compose for API and worker. Any in-process login session may need to be renewed after restarting the API.
3. Follow the [ESP32 USB-only sketch instructions](../examples/arduino/HeshIoT_ESP32_Secure_Bench/README.md) and set `HESHIOT_RELIABLE_COMMANDS` to `1` in the ignored private settings. Do not connect a relay, motor or other load. Verify S0 readings in serial and API history. Send S1 using the bench API with a new `Idempotency-Key`; expect a command ID, serial acknowledgement, and a matching `device_acknowledged` ledger entry. There must be no physical output. Retry the same request using the same key and confirm the same command ID is returned without a new callback.
4. Revoke the device credential, unplug the board, stop the bench, and keep private files and compiled binaries out of Git. The LED or hardware state is intentionally not part of this check. Erasing the NVS removes its history; do not treat the sketch as an actuator controller.

## Rollback decision

Stop intake and the reliable worker first. Quarantine pending rows without deleting history; distinguish never sent from possibly sent. Keep enrolled devices on the separate v2 topic or revoke their broker identities before starting the Phase 2A API/worker. Do not replay pending intents or roll back to plaintext. The additive table can remain untouched so audit evidence survives. Stop only this project's containers:

```powershell
docker compose -p heshiot-phase2b-bench -f compose.mqtt-bench.yml -f compose.reliable-command-bench.yml --profile app stop
```
