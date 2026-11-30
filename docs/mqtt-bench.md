# Phase 2A secure MQTT bench

This is an isolated, disposable Docker project, not the normal app stack. It runs only an MQTT broker and, optionally, the real HeshIoT API with a temporary SQLite database. It does not use the existing database, run the scheduler, or publish the API to the LAN. The existing MQTT topic format and application token are retained. Never reuse these credentials or certificates elsewhere.

## Start and verify in software

From this checkout, use Python with the existing backend dev dependencies and Docker Desktop. OpenSSL must be on PATH (Git for Windows' bundled OpenSSL is supported). Run with Docker Desktop's local Linux engine and from private, non-shared local storage.

```powershell
python scripts/mqtt_bench.py init
python scripts/mqtt_bench.py start
python scripts/mqtt_bench.py service bridge
python scripts/mqtt_bench.py service sender
python scripts/mqtt_bench.py app-env
python scripts/mqtt_bench.py start --with-api
```

The broker defaults to `127.0.0.1:18883` (TLS) and the bench API to `127.0.0.1:18880`. Use the launcher above rather than overriding Compose bindings yourself. It ignores any inherited bind address and validates an explicit private LAN configuration. The broker has no plaintext listener. The private files under `.superpowers/mqtt-bench/` are ignored by Git; do not print, share, or copy the private files into a build context. Docker administrators can inspect container environment variables. Do not run this bench on a shared Docker engine. Device provisioning never requires the admin file or server private key to leave the PC.

```powershell
$env:HESHIOT_RUN_MQTT_BENCH = '1'
python -m pytest -q tests/test_mqtt_bench_policy.py tests/test_mqtt_bench_integration.py
Remove-Item Env:HESHIOT_RUN_MQTT_BENCH
```

The integration test creates synthetic tenants and devices, sends a benign software command, restarts only the bench broker, and tests rotation and revocation. Do not run it on an active hardware bench. Certificates are short-lived; initialization does not overwrite existing state.

## Verify one ESP32

1. From the original HeshIoT repository root, use `git worktree add --detach .worktrees/heos-esp32 codex/heos-phase-2a` and change into that new worktree. Confirm the PC's private IPv4 address and a private DNS name that resolves to it from the board's network. Use a network where only your test devices can reach the PC. Do not forward the port or disable the firewall. If a rule is needed, scope TCP 18883 to the ESP32's local IP and remove it when done; do not expose the API.
2. Replace `init` above with `python scripts/mqtt_bench.py init --lan-ip <PC-IP> --lan-host <private-DNS-name>`. Leave the two service-provisioning commands on loopback until hardware is needed. At the last start command, use `python scripts/mqtt_bench.py start --with-api --lan`. Verify the published broker address with `docker compose -p heshiot-phase2a-bench -f compose.mqtt-bench.yml --profile app ps`: it should show only the selected private IPv4 for MQTT and loopback for the API. Do not run a software bench and hardware bench simultaneously on the same ports.
3. In the [bench API docs](http://127.0.0.1:18880/api/docs), register using a synthetic `.test` email address, authorize with the returned access token, use `GET /auth/me` to obtain the tenant ID, create a project and create one ESP32 device. Keep the returned **application token** private. Provision the device with `python scripts/mqtt_bench.py --host <private-DNS-name> device <tenant-id> <device-id>`. The MQTT username and client ID are both the device ID. Its separate MQTT password is in the ignored private device JSON.
4. Follow the [USB-only sketch instructions](../examples/arduino/HeshIoT_ESP32_Secure_Bench/README.md). Use the certified DNS name, TLS port `18883`, a reachable NTP server, and the **public** CA PEM from `.superpowers/mqtt-bench/ca.pem`. Copy only the public CA and the device's own settings into the ignored header. No relay, motor, or external load.
5. Verify the board reports synthetic S0 readings on Serial and see them in `GET /telemetry/devices/{device_id}/history`. Send one benign S1 command with `POST /devices/{device_id}/commands?track_ack=true` and JSON `{"signal_id":"S1","value":true}`. Verify the serial acknowledgement and a matching command ID with status `ack` in `GET /devices/{device_id}/command-logs`. There should be no physical output.
6. While the board is connected, revoke its broker identity using `python scripts/mqtt_bench.py --host <private-DNS-name> revoke <device-id>`. It should disconnect and stay disconnected. Archive the device in the bench API, unplug the board, and retire the private header and credential-bearing binaries. If rotation fails partway through, leave the identity disabled, inspect the private pending credential state, and recover on the bench rather than re-enabling the old password.

## Stop or roll back

```powershell
docker compose -p heshiot-phase2a-bench -f compose.mqtt-bench.yml --profile app stop
```

This stops only the isolated project; it does not modify the running HeshIoT stack. The bench API database is disposable. Do not switch the secure broker back to anonymous access. Close any temporary host firewall rule after bench work.
