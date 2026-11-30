from functools import lru_cache
from secrets import token_urlsafe
from urllib.parse import urlparse

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "HeshIoT"
    environment: str = "local"
    api_v1_prefix: str = "/api/v1"
    database_url: str = "sqlite:///./spark_iot.db"
    valkey_url: str = "redis://valkey:6379/0"
    jwt_secret: str = Field(default_factory=lambda: token_urlsafe(48))
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 30
    refresh_token_days: int = 14
    cors_origins: str = "http://localhost:5173,http://localhost:8080"
    mqtt_host: str = "mosquitto"
    mqtt_port: int = 1883
    mqtt_username: str = ""
    mqtt_password: str = ""
    mqtt_command_username: str = ""
    mqtt_command_password: str = ""
    mqtt_tls: bool = False
    mqtt_ca_file: str = ""
    mqtt_consumer_enabled: bool = True
    reliable_commands_enabled: bool = False
    reliable_command_targets: str = ""
    vapid_private_key: str = ""
    vapid_public_key: str = ""
    vapid_subject: str = "mailto:admin@rectronx.local"
    app_public_url: str = "http://localhost:5173"
    resend_api_key: str = ""
    resend_api_url: str = "https://api.resend.com/emails"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = "HeshIoT <no-reply@sparkiot.local>"
    smtp_use_tls: bool = True
    expose_dev_email_tokens: bool = False
    starter_max_users: int = 1
    starter_max_devices: int = 3
    starter_max_projects: int = 3
    starter_max_widgets: int = 30
    starter_retention_days: int = 30

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def mqtt_credentials(self, *, command: bool = False) -> tuple[str, str]:
        if self.mqtt_ca_file and not self.mqtt_tls:
            raise ValueError("MQTT_CA_FILE requires MQTT_TLS")
        if self.mqtt_command_username or self.mqtt_command_password:
            if not self.mqtt_command_username.strip() or not self.mqtt_command_password.strip():
                raise ValueError("MQTT_COMMAND_USERNAME and MQTT_COMMAND_PASSWORD must be set together")
            if not self.mqtt_tls:
                raise ValueError("Separate MQTT command credentials require MQTT_TLS")
            if self.mqtt_command_username == self.mqtt_username or self.mqtt_command_password == self.mqtt_password:
                raise ValueError("MQTT command and ingestion credentials must be distinct")
            if command:
                return self.mqtt_command_username, self.mqtt_command_password
        return self.mqtt_username, self.mqtt_password

    def assert_safe_runtime(self) -> None:
        self.mqtt_credentials()
        if self.environment.lower() in {"local", "development", "test"}:
            return
        issues = []
        if self.expose_dev_email_tokens:
            issues.append("development email tokens must be disabled")
        if "jwt_secret" not in self.model_fields_set or len(self.jwt_secret.strip()) < 32 or self.jwt_secret.strip() == "change-this-to-a-long-random-production-secret":
            issues.append("a strong JWT signing key must be configured")
        def verified_https(value: str) -> bool:
            url = urlparse(value)
            return url.scheme == "https" and bool(url.hostname) and not url.username and not url.password
        if not verified_https(self.app_public_url) or not all(verified_https(origin) for origin in self.cors_origin_list):
            issues.append("public URL and allowed origins must use HTTPS")
        if not self.mqtt_tls or not self.mqtt_username.strip() or not self.mqtt_password or self.mqtt_host in {"", "mosquitto", "localhost"}:
            issues.append("configure an authenticated TLS MQTT broker")
        if issues:
            raise RuntimeError("Unsafe production configuration: " + "; ".join(issues))


@lru_cache
def get_settings() -> Settings:
    return Settings()
