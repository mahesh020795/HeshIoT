import ssl

import certifi
import paho.mqtt.client as mqtt
import pytest

from app.core.config import Settings
from app.services import mqtt as publisher
from app.services.mqtt_bridge import MqttIngestionBridge


class ConnectionBoundary(Exception):
    """Stop before the socket is opened; Paho still configures the real client."""


@pytest.fixture
def connections(monkeypatch):
    reached = []

    def observe(self, host, port, keepalive):
        reached.append((self, host, port, keepalive))
        raise ConnectionBoundary

    monkeypatch.setattr(mqtt.Client, "connect", observe)
    return reached


def publish(settings, monkeypatch):
    monkeypatch.setattr(publisher, "get_settings", lambda: settings)
    publisher.publish_command("bench-tenant", "bench-device", "S0", False)


def test_roles_apply_the_configured_ca_with_certificate_and_hostname_verification(connections, monkeypatch):
    for name, value in {
        "MQTT_HOST": "broker.example.test",
        "MQTT_PORT": "8883",
        "MQTT_TLS": "true",
        "MQTT_CA_FILE": certifi.where(),
        "MQTT_USERNAME": "bench-ingest",
        "MQTT_PASSWORD": "fixture-ingest",
        "MQTT_COMMAND_USERNAME": "bench-publish",
        "MQTT_COMMAND_PASSWORD": "fixture-publish",
    }.items():
        monkeypatch.setenv(name, value)
    settings = Settings(_env_file=None)
    with pytest.raises(ConnectionBoundary):
        MqttIngestionBridge(loop=None, settings=settings).start()
    with pytest.raises(ConnectionBoundary):
        publish(settings, monkeypatch)
    for (client, host, port, _), (username, password) in zip(
        connections, [(b"bench-ingest", b"fixture-ingest"), (b"bench-publish", b"fixture-publish")], strict=True
    ):
        assert (host, port) == ("broker.example.test", 8883)
        assert (client._username, client._password) == (username, password)
        assert client._ssl_context.verify_mode == ssl.CERT_REQUIRED
        assert client._ssl_context.check_hostname
        expected_ca = ssl.create_default_context(cafile=certifi.where())
        assert client._ssl_context.get_ca_certs(binary_form=True) == expected_ca.get_ca_certs(binary_form=True)


@pytest.mark.parametrize("partial", [{"mqtt_command_username": "bench-publish"}, {"mqtt_command_password": "fixture-publish"}])
def test_partial_command_identity_fails_before_any_connection(partial, connections, monkeypatch):
    settings = Settings(_env_file=None, mqtt_tls=True, **partial)
    with pytest.raises(ValueError, match="must be set together"):
        publish(settings, monkeypatch)
    assert not connections


def test_command_identity_cannot_be_shared_or_sent_without_tls(connections, monkeypatch):
    kwargs = dict(
        _env_file=None, mqtt_username="bench-ingest", mqtt_password="fixture-ingest",
        mqtt_command_username="bench-publish", mqtt_command_password="fixture-publish",
    )
    with pytest.raises(ValueError, match="require MQTT_TLS"):
        publish(Settings(**kwargs), monkeypatch)
    with pytest.raises(ValueError, match="distinct"):
        publish(Settings(**(kwargs | {"mqtt_tls": True, "mqtt_command_username": "bench-ingest"})), monkeypatch)
    assert not connections


def test_legacy_sender_uses_existing_pair_when_no_separate_identity_is_configured(connections, monkeypatch):
    settings = Settings(_env_file=None, mqtt_username="legacy-service", mqtt_password="fixture-legacy")
    with pytest.raises(ConnectionBoundary):
        publish(settings, monkeypatch)
    [(client, _, _, _)] = connections
    assert (client._username, client._password) == (b"legacy-service", b"fixture-legacy")


def test_invalid_ca_cannot_be_ignored_or_downgraded(tmp_path, connections, monkeypatch):
    path = str(tmp_path / "missing-ca.pem")
    with pytest.raises(ValueError, match="MQTT_CA_FILE requires MQTT_TLS"):
        publish(Settings(_env_file=None, mqtt_ca_file=path), monkeypatch)
    with pytest.raises(OSError):
        MqttIngestionBridge(loop=None, settings=Settings(_env_file=None, mqtt_tls=True, mqtt_ca_file=path)).start()
    assert not connections
