import pytest

from app.core.config import Settings
from app.services import push


def test_default_configuration_does_not_return_development_tokens():
    assert Settings(_env_file=None).expose_dev_email_tokens is False


def test_production_policy_requires_verified_transports_and_explicit_credentials():
    settings = Settings(_env_file=None, environment="production", expose_dev_email_tokens=False)
    with pytest.raises(RuntimeError, match="Unsafe production configuration"):
        settings.assert_safe_runtime()

    safe = Settings(
        _env_file=None, environment="production", expose_dev_email_tokens=False,
        jwt_secret="isolated-test-signing-key-with-sufficient-length",
        app_public_url="https://console.example.test",
        cors_origins="https://console.example.test",
        mqtt_host="broker.example.test", mqtt_username="service", mqtt_password="test-only",
        mqtt_tls=True,
    )
    safe.assert_safe_runtime()


def test_push_delivery_is_limited_to_known_https_providers():
    checker = getattr(push, "is_allowed_push_endpoint", None)
    assert callable(checker)
    assert checker("https://fcm.googleapis.com/fcm/send/sample")
    assert not checker("https://notifications.example.test/delivery")
