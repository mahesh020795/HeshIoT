"""Opt-in end-to-end test: real PostgreSQL, worker, API, broker and simulated device."""
from datetime import datetime, timedelta, UTC
import json
import os
from pathlib import Path
import queue
import re
import secrets
import subprocess
import sys

import httpx
import pytest

from scripts import mqtt_bench as bench
from test_mqtt_bench_integration import checked_request, connect, eventually, publish, subscribe, workspace

pytestmark = pytest.mark.skipif(not os.getenv("HESHIOT_P2B_TEST_TARGET"),
                                reason="requires isolated Phase 2B Docker bench")


def test_reliable_api_worker_broker_and_authenticated_ack():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
    from sqlalchemy.orm import Session
    from app.core.database import make_engine
    from app.core.security import hash_secret
    from app.models.domain import Device

    a = os.environ["HESHIOT_P2B_TEST_TARGET"]
    token = secrets.token_urlsafe(24)
    engine = make_engine(os.environ["HESHIOT_COMMAND_TEST_DSN"])
    with httpx.Client(base_url="http://127.0.0.1:18880/api/v1", timeout=8) as api:
        tenant, project, auth = workspace(api)
        other_tenant, _, other = workspace(api)
        with Session(engine) as db:
            db.add(Device(id=a, tenant_id=tenant, project_id=project, name="Reliable simulator",
                          board="ESP32", secret_hash=hash_secret(token)))
            db.commit()
        with bench.admin_client("127.0.0.1", 18883) as send:
            path = bench.provision(send, a, bench.device_policy(tenant, a, reliable=True), a)
        identity = json.loads(path.read_text())
        prefix = f"spark/v1/{tenant}/{a}"
        route = f"/devices/{a}/commands"
        logs = f"/devices/{a}/command-logs"
        request = {"signal_id": "S1", "value": True}
        headers = {**auth, "Idempotency-Key": secrets.token_hex(20)}
        with connect(identity) as (device, replies, messages, _):
            subscribe(device, replies, prefix + "/command_v2/#")
            subscribe(device, replies, prefix + "/command/#", allowed=False)
            subscribe(device, replies, f"spark/v1/{other_tenant}/{a}/command_v2/#", allowed=False)
            checked_request(api, "POST", route, 404, headers={**other, "Idempotency-Key": headers["Idempotency-Key"]}, json=request)
            checked_request(api, "POST", route, 400, headers=auth, json=request)
            checked_request(api, "POST", route, 409, headers=headers, json={"signal_id": "S1", "value": 1})
            checked_request(api, "POST", route, 409, headers=headers, json={"signal_id": "S0", "value": True})
            result = checked_request(api, "POST", route, 202, headers=headers, json=request)
            again = checked_request(api, "POST", route, 202, headers=headers, json=request)
            assert result["command_id"] == again["command_id"]
            checked_request(api, "POST", route, 409, headers=headers, json={"signal_id": "S1", "value": False})
            msg = messages.get(timeout=15)
            assert msg.topic == prefix + "/command_v2/S1" and not msg.retain
            received = json.loads(msg.payload)
            assert received["command_id"] == result["command_id"] and received["value"] is True
            now = datetime.now(UTC)
            assert now.timestamp() < received["expires_at"] <= (now + timedelta(seconds=30)).timestamp()

            def status_is(status):
                return any(row.get("command_id") == result["command_id"] and row["status"] == status
                           for row in checked_request(api, "GET", logs, 200, headers=auth))

            eventually(lambda: status_is("broker_accepted"))
            ack = {"command_id": received["command_id"], "value": True, "status": "ok", "token": token}
            publish(device, replies, prefix + "/ack_v2/S1", {**ack, "value": False})
            assert not status_is("device_acknowledged")
            publish(device, replies, prefix + "/ack_v2/S1", ack)
            eventually(lambda: status_is("device_acknowledged"))
            publish(device, replies, prefix + "/ack_v2/S1", ack)
            entries = checked_request(api, "GET", logs, 200, headers=auth)
            assert sum(row.get("command_id") == result["command_id"] for row in entries) == 1
            assert checked_request(api, "GET", f"/telemetry/devices/{a}/history", 200, headers=auth) == []
            with pytest.raises(queue.Empty):
                messages.get(timeout=1.5)
            if rollback_image := os.getenv("HESHIOT_P2B_ROLLBACK_IMAGE"):
                rehearse_rollback(api, route, auth, request, engine, messages, rollback_image)
        with bench.admin_client("127.0.0.1", 18883) as send:
            send("disableClient", username=a)
    engine.dispose()


def rehearse_rollback(api, route, auth, request, engine, messages, image):
    """Pause this disposable worker, quarantine an actual pending row and start Phase 2A."""
    from sqlalchemy.orm import Session
    from app.models.domain import CommandIntent

    assert re.fullmatch(r"sha256:[0-9a-f]{64}", image), "Use the local Phase 2A image ID"
    docker = bench.binary("docker", "C:/Program Files/Docker/Docker/resources/bin/docker.exe")

    def run(*argv):
        subprocess.run([docker, *argv], check=True, capture_output=True, timeout=30)

    worker, api_name = "heshiot-phase2b-bench-worker-1", "heshiot-phase2b-bench-api-1"
    run("stop", worker)
    halted = checked_request(api, "POST", route, 202,
                             headers={**auth, "Idempotency-Key": secrets.token_hex(20)}, json=request)
    assert halted["status"] == "queued"
    run("stop", api_name)
    with Session(engine) as db:
        row = db.get(CommandIntent, halted["command_id"])
        assert row.status == "queued"
        row.status = "expired"  # Explicit operator quarantine; it was never sent.
        db.commit()
    names = []
    for role, invocation in (("api", []), ("worker", ["python", "-m", "app.worker.main"])):
        name = f"heshiot-phase2b-rollback-{role}"
        try:
            run("run", "--rm", "-d", "--name", name, "--network", "heshiot-phase2b-bench_default",
                "--env-file", str(bench.DATA / "private" / "app.env"),
                "--mount", f"type=bind,source={bench.DATA / 'ca.pem'},target=/run/bench-ca.pem,readonly",
                "--env", "DATABASE_URL=postgresql+psycopg://bench:disposable-local-bench@postgres:5432/bench",
                "--env", "MQTT_HOST=broker", "--env", "MQTT_PORT=8883", "--env", "MQTT_TLS=true",
                "--env", "MQTT_CA_FILE=/run/bench-ca.pem", image, *invocation)
            names.append(name)
        except BaseException:
            for started in names:
                run("stop", started)
            raise
    try:
        def baseline_ready():
            try:
                run("exec", names[0], "python", "-c",
                    "import urllib.request; urllib.request.urlopen('http://localhost:8000/health/ready', timeout=2)")
                run("exec", names[1], "python", "-c", "import sys; assert sys.version_info.major == 3")
                return True
            except subprocess.CalledProcessError:
                return False
        eventually(baseline_ready)
        with pytest.raises(queue.Empty):
            messages.get(timeout=3)
        with Session(engine) as db:
            assert db.get(CommandIntent, halted["command_id"]).status == "expired"
    finally:
        for name in reversed(names):
            run("stop", name)
