"""Single-attempt MQTT v5 transport for the isolated reliable command lane."""
from datetime import UTC, datetime
import json
import queue
import re

import paho.mqtt.client as mqtt
from paho.mqtt.packettypes import PacketTypes
from paho.mqtt.properties import Properties

from app.services.command_policy import SEGMENT, SIGNAL, require_local_transport
from app.services.mqtt import configure_mqtt_transport


class CommandExpired(ValueError):
    pass


def reliable_packet(tenant, device, signal, command_id, value, expires_at, now):
    if not SEGMENT.fullmatch(tenant) or not SEGMENT.fullmatch(device) or not SIGNAL.fullmatch(signal):
        raise ValueError("Invalid reliable MQTT topic")
    if type(value) is not bool or not re.fullmatch("[0-9a-f]{32}", command_id):
        raise ValueError("Invalid reliable command envelope")
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    expiry = int(expires_at.timestamp())
    ttl = int(expiry - now.timestamp())
    if ttl < 1:
        raise CommandExpired("Command expired before sending")
    return (f"spark/v1/{tenant}/{device}/command_v2/{signal}",
            {"command_id": command_id, "value": value, "expires_at": expiry}, ttl)


def publish_reliable(settings, intent, *, recheck) -> str:
    require_local_transport(settings)
    conn, replies = queue.Queue(), queue.Queue()
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, protocol=mqtt.MQTTv5,
                         reconnect_on_failure=False)
    client.connect_timeout = 3
    configure_mqtt_transport(client, settings, command=True)
    client.on_connect = lambda _c, _d, _f, reason, _p: conn.put(reason)
    client.on_publish = lambda _c, _d, mid, reason, _p: replies.put((mid, reason))
    attempted = False
    try:
        client.connect(settings.mqtt_host, settings.mqtt_port, keepalive=10)
        client.loop_start()
        if conn.get(timeout=4).is_failure or not recheck():
            return "failed"
        topic, body, ttl = reliable_packet(intent.tenant_id, intent.device_id, intent.signal_id,
                                           intent.id, intent.value, intent.expires_at, datetime.now(UTC))
        props = Properties(PacketTypes.PUBLISH)
        props.MessageExpiryInterval = ttl
        attempted = True
        outgoing = client.publish(topic, json.dumps(body, separators=(",", ":")), qos=1,
                                  retain=False, properties=props)
        if outgoing.rc != mqtt.MQTT_ERR_SUCCESS:
            return "outcome_unknown"
        mid, reason = replies.get(timeout=min(4, ttl))
        if mid != outgoing.mid:
            return "outcome_unknown"
        if reason.is_failure or str(reason) == "No matching subscribers":
            return "failed"
        return "broker_accepted"
    except CommandExpired:
        return "expired"
    except (OSError, ValueError, queue.Empty):
        return "outcome_unknown" if attempted else "failed"
    finally:
        client.disconnect()
        client.loop_stop()
