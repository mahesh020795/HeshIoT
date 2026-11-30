"""Opt-in local end-to-end verification against the isolated test project."""

from contextlib import contextmanager
import json
import os
import queue
import secrets
import socket
import ssl
import subprocess
import time

import httpx
import paho.mqtt.client as mqtt
import pytest

from scripts import mqtt_bench as bench

pytestmark = pytest.mark.skipif(
    os.getenv("HESHIOT_RUN_MQTT_BENCH") != "1", reason="requires opt-in local MQTT bench"
)
HOST = "127.0.0.1"
PORT = 18883


def eventually(probe, seconds=15):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if result := probe():
            return result
        time.sleep(0.15)
    raise AssertionError("Expected bench state did not arrive")


@contextmanager
def connect(account=None, *, accepted=True, client_id=None):
    conn, replied, messages, disconnected = (queue.Queue() for _ in range(4))
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, protocol=mqtt.MQTTv5,
                         client_id=client_id or (account or {}).get("client_id") or "",
                         reconnect_on_failure=False)
    client.tls_set(ca_certs=str(bench.DATA / "ca.pem"))
    if account:
        client.username_pw_set(account["username"], account["password"])
    client.on_connect = lambda _c, _u, _f, r, _p: conn.put(not r.is_failure)
    client.on_subscribe = lambda _c, _d, mid, reasons, _p: replied.put((mid, not reasons[0].is_failure))
    client.on_publish = lambda _c, _d, mid, reason, _p: replied.put((mid, not reason.is_failure))
    client.on_message = lambda _c, _d, msg: messages.put(msg)
    client.on_disconnect = lambda *_: disconnected.put(True)
    client.connect(HOST, PORT, keepalive=10)
    client.loop_start()
    try:
        assert conn.get(timeout=5) is accepted, "Unexpected MQTT authentication result"
        yield client, replied, messages, disconnected
    finally:
        client.disconnect()
        client.loop_stop()


def subscribe(client, replied, topic, *, allowed=True):
    _, mid = client.subscribe(topic, qos=1)
    assert replied.get(timeout=4) == (mid, allowed), "Unexpected broker subscription decision"


def publish(client, replied, topic, payload, *, allowed=True):
    mid = client.publish(topic, json.dumps(payload), qos=1).mid
    assert replied.get(timeout=4) == (mid, allowed), "Unexpected broker publish decision"


def checked_request(client, method, path, status, **kwargs):
    response = client.request(method, path, **kwargs)
    assert response.status_code == status, f"Unexpected status for {method} {path}: {response.status_code}"
    return response.json()


def workspace(client):
    nonce = secrets.token_hex(8)
    token = checked_request(client, "POST", "/auth/register", 201, json={
        "tenant_name": "Isolated bench", "full_name": "Bench Tester",
        "email": f"bench-{nonce}@example.test", "password": secrets.token_urlsafe(24),
    })["access_token"]
    auth = {"Authorization": f"Bearer {token}"}
    me = checked_request(client, "GET", "/auth/me", 200, headers=auth)
    project = checked_request(client, "POST", "/projects", 201, headers=auth, json={"name": "Bench"})
    return me["tenant_id"], project["id"], auth


def device(client, space, name):
    tenant, project, auth = space
    created = checked_request(client, "POST", "/devices", 201, headers=auth, json={
        "name": name, "project_id": project, "board": "ESP32",
    })
    with bench.admin_client(HOST, PORT) as send:
        path = bench.provision(send, created["id"], bench.device_policy(tenant, created["id"]), created["id"])
    return created["id"], created["token"], json.loads(path.read_text())


def test_verified_tls_device_boundaries_api_roundtrip_and_lifecycle():
    for trust, name in ((None, HOST), (str(bench.DATA / "ca.pem"), "wrong.example.invalid")):
        context = ssl.create_default_context(cafile=trust)
        with socket.create_connection((HOST, PORT), timeout=4) as raw:
            with pytest.raises(ssl.SSLCertVerificationError):
                context.wrap_socket(raw, server_hostname=name)
    with connect(accepted=False):
        pass
    for role in ("bridge", "sender"):
        creds = json.loads((bench.DATA / "private" / f"svc-{role}.json").read_text())
        with connect(creds) as (client, replies, _, _):
            if role == "bridge":
                publish(client, replies, "spark/v1/tenant-a/board-a/command/S1", {"value": True}, allowed=False)
            else:
                subscribe(client, replies, "spark/v1/+/+/telemetry/+", allowed=False)
    admin = {"username": bench.ADMIN, "password": (bench.DATA / "private" / "admin").read_text().strip()}
    with connect(admin) as (client, replies, _, _):
        subscribe(client, replies, "spark/v1/+/+/telemetry/+", allowed=False)

    with httpx.Client(base_url="http://127.0.0.1:18880/api/v1", timeout=8) as api:
        space_a, space_b = workspace(api), workspace(api)
        tenant, _, auth = space_a
        a, token, identity = device(api, space_a, "Bench A")
        b, _, _ = device(api, space_a, "Bench B")
        c, _, _ = device(api, space_b, "Bench C")
        own = f"spark/v1/{tenant}/{a}"
        others = [f"spark/v1/{tenant}/{b}", f"spark/v1/{space_b[0]}/{c}"]
        with connect({**identity, "password": secrets.token_urlsafe(32)}, accepted=False):
            pass
        with connect(identity, client_id="unassigned-bench-client", accepted=False):
            pass
        with connect(identity) as (client, replies, messages, disconnected):
            subscribe(client, replies, own + "/command/#")
            subscribe(client, replies, "#", allowed=False)
            for other in others:
                subscribe(client, replies, other + "/command/#", allowed=False)
                publish(client, replies, other + "/telemetry/S0", {"value": 1}, allowed=False)
            publish(client, replies, own + "/command/S1", {"value": True}, allowed=False)
            subscribe(client, replies, bench.CONTROL + "/response", allowed=False)
            publish(client, replies, own + "/status/S0", {"value": "online"})
            publish(client, replies, own + "/telemetry/S0", {"token": token, "value": 41})
            history = f"/telemetry/devices/{a}/history"
            eventually(lambda: checked_request(api, "GET", history, 200, headers=auth))

            checked_request(api, "POST", f"/devices/{a}/commands?track_ack=true", 404,
                            headers=space_b[2], json={"signal_id": "S1", "value": True})
            dispatched = checked_request(api, "POST", f"/devices/{a}/commands?track_ack=true", 202,
                                         headers=auth, json={"signal_id": "S1", "value": True})
            assert dispatched["status"] == "published"
            command = messages.get(timeout=5)
            assert command.topic == own + "/command/S1"
            command_body = json.loads(command.payload)
            assert command_body["command_id"] == dispatched["command_id"] and command_body["value"] is True
            publish(client, replies, own + "/ack/S1", {
                **command_body, "token": token, "status": "ok",
            })
            logs = f"/devices/{a}/command-logs"
            eventually(lambda: any(entry["status"] == "ack" and entry.get("command_id") == dispatched["command_id"]
                                   for entry in checked_request(api, "GET", logs, 200, headers=auth)))

        docker = bench.binary("docker", "C:/Program Files/Docker/Docker/resources/bin/docker.exe")
        subprocess.run([docker, "compose", "-p", "heshiot-phase2a-bench", "-f", "compose.mqtt-bench.yml",
                        "restart", "broker"], cwd=bench.ROOT, check=True, capture_output=True)
        eventually(lambda: _broker_ready(), seconds=15)
        with connect(identity) as (client, replies, _, disconnected):
            reading = {"token": token, "value": 42, "message_id": secrets.token_hex(16)}

            def bridge_received():
                if len(checked_request(api, "GET", history, 200, headers=auth)) >= 2:
                    return True
                publish(client, replies, own + "/telemetry/S0", reading)
                return False

            # Non-retained telemetry can arrive before the bridge resubscribes.
            # Retry the same deduplicated fixture until API history proves delivery.
            eventually(bridge_received)
            with bench.admin_client(HOST, PORT) as send:
                rotated = json.loads(bench.rotate(send, a).read_text())
            assert disconnected.get(timeout=5)
        with connect(identity, accepted=False):
            pass
        with connect(rotated) as (_client, _reply, _messages, disconnected):
            with bench.admin_client(HOST, PORT) as send:
                send("disableClient", username=a)
            assert disconnected.get(timeout=5)
        with connect(rotated, accepted=False):
            pass


def _broker_ready():
    try:
        with bench.admin_client(HOST, PORT):
            return True
    except (OSError, queue.Empty):
        return False
