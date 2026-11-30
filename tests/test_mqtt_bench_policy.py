from importlib import import_module

import pytest

bench = import_module("scripts.mqtt_bench")


def test_device_policy_does_not_cross_device_or_publish_commands():
    policy = bench.device_policy("tenant-a", "board-a")
    namespace = "spark/v1/tenant-a/board-a"
    assert set(policy) == {
        ("publishClientSend", namespace + "/telemetry/+"),
        ("publishClientSend", namespace + "/status/+"),
        ("publishClientSend", namespace + "/ack/+"),
        ("subscribeLiteral", namespace + "/command/#"),
        ("publishClientReceive", namespace + "/command/+"),
    }


@pytest.mark.parametrize("identity", ["", "bad/segment", "#", "+", "contains space"])
def test_device_policy_is_literal(identity):
    with pytest.raises(ValueError):
        bench.device_policy("tenant-a", identity)


def test_service_roles_have_disjoint_publish_and_receive_permissions():
    assert bench.service_policy("sender") == [("publishClientSend", "spark/v1/+/+/command/+")]
    assert {permission for permission, _ in bench.service_policy("bridge")} == {
        "subscribeLiteral", "publishClientReceive"
    }


@pytest.mark.parametrize("address", ["0.0.0.0", "127.0.0.1", "1.1.1.1", "::", "192.168.1.1:1883"])
def test_explicit_lan_bind_rejects_non_private_interfaces(address):
    with pytest.raises(ValueError):
        bench.private_lan_ip(address)


def test_reliable_device_role_cannot_receive_legacy_commands_or_send_legacy_acks():
    policy = bench.device_policy("tenant-a", "board-a", reliable=True)
    assert ("subscribeLiteral", "spark/v1/tenant-a/board-a/command_v2/#") in policy
    assert ("publishClientSend", "spark/v1/tenant-a/board-a/ack_v2/+") in policy
    assert all("/command/" not in topic and "/ack/" not in topic for _, topic in policy)
