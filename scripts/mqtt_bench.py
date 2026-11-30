"""Offline bootstrap and authenticated operator controls for the local MQTT bench."""

import argparse
from contextlib import contextmanager
import ipaddress
import json
import os
from pathlib import Path
import queue
import re
import secrets
import shutil
import ssl
import subprocess
import uuid

import paho.mqtt.client as mqtt

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / ".superpowers" / "mqtt-bench"
IMAGE = "eclipse-mosquitto:2.1.4@sha256:fa12172a051310efe5bcb7a6a11b77bd5faacb82cbacd7742aa758bf024fd8e4"
CONTROL = "$CONTROL/dynamic-security/v1"
ADMIN = "bench-admin"


def segment(value):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", value):
        raise ValueError("Identity must be a literal alphanumeric, hyphen or underscore segment")
    return value


def device_policy(tenant, device, *, reliable=False):
    prefix = f"spark/v1/{segment(tenant)}/{segment(device)}"
    ack, command = ("ack_v2", "command_v2") if reliable else ("ack", "command")
    return [
        *(("publishClientSend", f"{prefix}/{kind}/+") for kind in ("telemetry", "status", ack)),
        # Existing Arduino client subscribes to this exact filter; delivery
        # is separately limited to a single Signal topic level.
        ("subscribeLiteral", f"{prefix}/{command}/#"),
        ("publishClientReceive", f"{prefix}/{command}/+"),
    ]


def service_policy(role, *, reliable=False):
    prefix = "spark/v1/+/+/"
    if role == "sender":
        kinds = ("command", "command_v2") if reliable else ("command",)
        return [("publishClientSend", f"{prefix}{kind}/+") for kind in kinds]
    if role != "bridge":
        raise ValueError("Unknown service role")
    return [
        (operation, prefix + kind + "/+")
        for kind in (("telemetry", "status", "ack", "ack_v2") if reliable else ("telemetry", "status", "ack"))
        for operation in ("subscribeLiteral", "publishClientReceive")
    ]


def write_private(path, value):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w",
                   encoding="utf-8", newline="\n") as out:
        out.write(value)


def binary(name, windows_path):
    executable = shutil.which(name)
    if executable:
        return executable
    if os.name == "nt" and Path(windows_path).is_file():
        return windows_path
    raise ValueError(f"{name} executable not found")


def private_lan_ip(value):
    ip = ipaddress.IPv4Address(value)
    if not any(ip in ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise ValueError("Bench LAN IP must be a private IPv4 address")
    return str(ip)


def restrict_windows_data():
    identity = subprocess.run(["whoami", "/user", "/fo", "csv", "/nh"],
                              capture_output=True, text=True, check=True)
    match = re.search(r"\bS-1-5-(?:\d+-)*\d+\b", identity.stdout)
    if not match:
        raise ValueError("Could not determine the current Windows account SID")
    subprocess.run(["icacls", str(DATA), "/inheritance:r", "/grant:r",
                    f"*{match[0]}:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"],
                   capture_output=True, check=True)


def bootstrap(lan_ip, lan_host=None):
    """Initialize a fresh, ignored bench directory; never overwrite existing state."""
    ips = ["IP:127.0.0.1"]
    if lan_ip:
        lan_ip = private_lan_ip(lan_ip)
        ips.append(f"IP:{lan_ip}")
    names = ["DNS:localhost", "DNS:broker"]
    if lan_host:
        if not lan_ip or not re.fullmatch(r"(?i)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+", lan_host):
            raise ValueError("Bench DNS name requires a private LAN IP and a literal DNS hostname")
        names.append(f"DNS:{lan_host}")
    openssl = binary("openssl", "C:/Program Files/Git/usr/bin/openssl.exe")
    docker = binary("docker", "C:/Program Files/Docker/Docker/resources/bin/docker.exe")
    DATA.mkdir(mode=0o700, parents=True, exist_ok=False)
    if os.name == "nt":
        restrict_windows_data()
    private, broker = DATA / "private", DATA / "broker"
    for directory in (private, broker):
        directory.mkdir(mode=0o700)
    password = secrets.token_urlsafe(32)
    write_private(private / "admin", password + "\n")
    write_private(private / "network.json", json.dumps({"lan_ip": lan_ip, "lan_host": lan_host}))

    def ssl_cmd(*args):
        subprocess.run([openssl, *map(str, args)], check=True, capture_output=True)

    ssl_cmd("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", 30,
            "-subj", "/CN=HeshIoT isolated bench CA", "-keyout", private / "ca.key",
            "-out", DATA / "ca.pem", "-addext", "basicConstraints=critical,CA:TRUE",
            "-addext", "keyUsage=critical,keyCertSign,cRLSign")
    ssl_cmd("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost",
            "-keyout", broker / "server.key", "-out", private / "server.csr")
    ext = private / "server.ext"
    write_private(ext, "\n".join([
        "basicConstraints=critical,CA:FALSE", "extendedKeyUsage=serverAuth",
        "keyUsage=critical,digitalSignature,keyEncipherment",
        "subjectAltName=" + ",".join([*names, *ips]),
    ]) + "\n")
    ssl_cmd("x509", "-req", "-in", private / "server.csr", "-CA", DATA / "ca.pem",
            "-CAkey", private / "ca.key", "-set_serial", hex(secrets.randbits(128) or 1),
            "-days", 14, "-out", broker / "server.pem", "-extfile", ext)
    for path in (broker / "server.key", private / "ca.key"):
        path.chmod(0o600)
    # Password goes over stdin, never as a process argument or in container metadata.
    subprocess.run(
        [docker, "run", "--rm", "--network", "none", "-i", "--entrypoint", "mosquitto_ctrl",
         "--mount", f"type=bind,source={broker},target=/bench",
         IMAGE, "dynsec", "init", "/bench/dynamic-security.json", ADMIN],
        input=password + "\n" + password + "\n", text=True, capture_output=True, check=True,
    )
    config = broker / "dynamic-security.json"
    # Harden defaults before the first listener starts, without exposing hashes.
    state = json.loads(config.read_text(encoding="utf-8"))
    state["defaultACLAccess"]["publishClientReceive"] = False
    for role in state["roles"]:
        if role["rolename"] == "admin":
            role["acls"] = [acl for acl in role["acls"] if acl["topic"].startswith("$CONTROL/")]
    config.write_text(json.dumps(state), encoding="utf-8")
    config.chmod(0o600)
    if os.name != "nt":
        # Linux bind mounts preserve ownership; the broker always runs as 1883.
        subprocess.run(
            [docker, "run", "--rm", "--network", "none", "--entrypoint", "chown",
             "--mount", f"type=bind,source={broker},target=/bench", IMAGE, "-R", "1883:1883", "/bench"],
            check=True, capture_output=True,
        )


@contextmanager
def admin_client(host, port):
    ready, replies = queue.Queue(), queue.Queue()
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, protocol=mqtt.MQTTv5,
                         reconnect_on_failure=False)
    client.tls_set(ca_certs=str(DATA / "ca.pem"), tls_version=ssl.PROTOCOL_TLS_CLIENT)
    client.username_pw_set(ADMIN, (DATA / "private" / "admin").read_text().strip())

    def connected(c, _data, _flags, reason, _properties):
        if reason.is_failure:
            ready.put(False)
        else:
            c.subscribe(CONTROL + "/response", qos=1)

    client.on_connect = connected
    client.on_subscribe = lambda _c, _d, _mid, reasons, _p: ready.put(
        bool(reasons) and all(not reason.is_failure for reason in reasons)
    )
    client.on_message = lambda _c, _d, message: replies.put(message.payload)
    client.connect(host, port, keepalive=15)
    client.loop_start()
    try:
        if not ready.get(timeout=5):
            raise ValueError("Broker rejected the operator's authenticated control subscription")

        def send(command, **fields):
            correlation = uuid.uuid4().hex
            client.publish(CONTROL, json.dumps({"commands": [
                {"command": command, "correlationData": correlation, **fields}
            ]}), qos=1)
            while True:
                response = json.loads(replies.get(timeout=5))["responses"][0]
                if response.get("correlationData") != correlation:
                    continue
                if response.get("command") != command or "error" in response:
                    raise ValueError(f"Broker did not accept {command}; inspect bench state before retrying")
                return response

        yield send
    finally:
        client.disconnect()
        client.loop_stop()


def provision(send, name, policy, client_id=None):
    name = segment(name)
    role = f"role-{name}"
    password = secrets.token_urlsafe(32)
    target = DATA / "private" / f"{name}.json"
    write_private(target, json.dumps({"username": name, "password": password, "client_id": client_id}))
    send("createRole", rolename=role)
    for operation, topic in policy:
        send("addRoleACL", rolename=role, acltype=operation, topic=topic, allow=True)
    fields = {"clientid": client_id} if client_id else {}
    send("createClient", username=name, password=password, roles=[{"rolename": role}], **fields)
    return target


def rotate(send, name):
    name = segment(name)
    target = DATA / "private" / f"{name}.json"
    pending = target.with_suffix(".pending.json")
    creds = json.loads(target.read_text())
    creds["password"] = secrets.token_urlsafe(32)
    write_private(pending, json.dumps(creds))
    send("disableClient", username=name)
    send("setClientPassword", username=name, password=creds["password"])
    pending.replace(target)
    send("enableClient", username=name)
    return target


def write_app_environment():
    settings = []
    for role, prefix in (("bridge", "MQTT"), ("sender", "MQTT_COMMAND")):
        account = json.loads((DATA / "private" / f"svc-{role}.json").read_text())
        if account["username"] != f"svc-{role}" or not re.fullmatch(r"[A-Za-z0-9_-]{43}", account["password"]):
            raise ValueError("Invalid bench service credential file")
        settings.extend([
            f'{prefix}_USERNAME={account["username"]}',
            f'{prefix}_PASSWORD={account["password"]}',
        ])
    write_private(DATA / "private" / "app.env", "\n".join(settings) + "\n")


def start_bench(*, with_api, lan):
    bind = "127.0.0.1"
    if lan:
        network = json.loads((DATA / "private" / "network.json").read_text())
        if not network["lan_ip"] or not network["lan_host"]:
            raise ValueError("Initialize a private LAN IP and hostname before enabling hardware access")
        bind = private_lan_ip(network["lan_ip"])
    if with_api and not (DATA / "private" / "app.env").is_file():
        raise ValueError("Provision service identities and create the private API environment first")
    docker = binary("docker", "C:/Program Files/Docker/Docker/resources/bin/docker.exe")
    command = [docker, "compose", "-p", "heshiot-phase2a-bench", "-f", "compose.mqtt-bench.yml"]
    if with_api:
        command.extend(["--profile", "app"])
    command.extend(["up", "-d", "--wait"])
    if with_api:
        command.append("--build")
    env = {**os.environ, "HESHIOT_BENCH_BIND": bind}
    subprocess.run(command, cwd=ROOT, env=env, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=18883, type=int)
    actions = parser.add_subparsers(dest="action", required=True)
    init = actions.add_parser("init")
    init.add_argument("--lan-ip")
    init.add_argument("--lan-host")
    device = actions.add_parser("device")
    device.add_argument("tenant")
    device.add_argument("device")
    device.add_argument("--reliable", action="store_true")
    service = actions.add_parser("service")
    service.add_argument("role", choices=["bridge", "sender"])
    service.add_argument("--reliable", action="store_true")
    actions.add_parser("app-env")
    start = actions.add_parser("start")
    start.add_argument("--with-api", action="store_true")
    start.add_argument("--lan", action="store_true")
    for operation in ("rotate", "revoke"):
        actions.add_parser(operation).add_argument("name")
    args = parser.parse_args()
    try:
        if args.action == "init":
            bootstrap(args.lan_ip, args.lan_host)
            print("Created ignored bench certificates and operator credentials")
            return
        if args.action == "app-env":
            write_app_environment()
            print("Bench API settings stored privately")
            return
        if args.action == "start":
            start_bench(with_api=args.with_api, lan=args.lan)
            return
        with admin_client(args.host, args.port) as send:
            if args.action == "device":
                path = provision(send, args.device, device_policy(args.tenant, args.device, reliable=args.reliable), args.device)
            elif args.action == "service":
                path = provision(send, f"svc-{args.role}", service_policy(args.role, reliable=args.reliable))
            elif args.action == "rotate":
                path = rotate(send, args.name)
            else:
                send("disableClient", username=segment(args.name))
                print("Broker identity disabled")
                return
            print(f"Credential stored privately: {path.relative_to(ROOT)}")
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError, queue.Empty) as exc:
        if isinstance(exc, subprocess.CalledProcessError):
            parser.exit(1, "Bench initialization command failed; check Docker/OpenSSL and bench ownership. No secrets printed.\n")
        parser.exit(1, f"Bench operation failed ({type(exc).__name__}); inspect state before retrying. No secrets printed.\n")


if __name__ == "__main__":
    main()
