import json
from typing import Any

import paho.mqtt.client as mqtt

from app.core.config import Settings, get_settings
from app.core.signal_ids import canonical_signal_id


def telemetry_topic(tenant_id: str, device_id: str, signal_id: str) -> str:
    return f"spark/v1/{tenant_id}/{device_id}/telemetry/{canonical_signal_id(signal_id)}"


def command_topic(tenant_id: str, device_id: str, signal_id: str) -> str:
    return f"spark/v1/{tenant_id}/{device_id}/command/{canonical_signal_id(signal_id)}"


def parse_topic(topic: str) -> dict[str, str]:
    parts = topic.split("/")
    if len(parts) != 6 or parts[0] != "spark" or parts[1] != "v1":
        raise ValueError("Invalid Spark IoT topic")
    _, version, tenant_id, device_id, kind, signal_id = parts
    if kind not in {"telemetry", "command", "ack", "status", "command_v2", "ack_v2"}:
        raise ValueError("Invalid Spark IoT topic kind")
    return {"version": version, "tenant_id": tenant_id, "device_id": device_id, "kind": kind, "signal_id": canonical_signal_id(signal_id)}


def configure_mqtt_transport(client: mqtt.Client, settings: Settings, *, command: bool = False) -> None:
    username, password = settings.mqtt_credentials(command=command)
    if settings.mqtt_tls:
        client.tls_set(ca_certs=settings.mqtt_ca_file or None)
    if username:
        client.username_pw_set(username, password)


def publish_command(tenant_id: str, device_id: str, signal_id: str, value: Any, *, command_id: str | None = None) -> None:
    settings = get_settings()
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    configure_mqtt_transport(client, settings, command=True)
    client.connect(settings.mqtt_host, settings.mqtt_port, keepalive=20)
    envelope = {"value": value, **({"command_id": command_id} if command_id else {})}
    client.loop_start()
    try:
        result = client.publish(command_topic(tenant_id, device_id, signal_id), json.dumps(envelope, separators=(",", ":")), qos=1)
        result.wait_for_publish(timeout=5)
        if not result.is_published():
            raise TimeoutError("MQTT broker did not acknowledge the publish")
    finally:
        client.disconnect()
        client.loop_stop()
