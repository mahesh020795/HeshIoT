"""Authorization shared by reliable manual, schedule, and dispatch paths."""
import re

from app.core.config import Settings
from app.models.domain import Device, Project, Schedule, User

SEGMENT = re.compile(r"[A-Za-z0-9_-]{1,64}")
SIGNAL = re.compile(r"S(?:[0-9]|[1-5][0-9]|6[0-3])")


def enrolled_targets(settings: Settings) -> dict[str, set[str]]:
    targets: dict[str, set[str]] = {}
    for entry in filter(None, (item.strip() for item in settings.reliable_command_targets.split(","))):
        device, separator, signal = entry.partition(":")
        if not separator or not SEGMENT.fullmatch(device) or not SIGNAL.fullmatch(signal):
            raise ValueError("Invalid reliable command target configuration")
        targets.setdefault(device, set()).add(signal)
    return targets


def validate_reliable_signal(settings: Settings, device_id: str, signal_id: str, value: object) -> None:
    if signal_id not in enrolled_targets(settings).get(device_id, set()):
        raise ValueError("Signal is not enrolled for reliable commands")
    if type(value) is not bool:
        raise ValueError("Reliable bench commands support only boolean values")


def require_local_transport(settings: Settings) -> None:
    if (not settings.reliable_commands_enabled or settings.environment.lower() not in {"local", "development", "test"}
            or not settings.mqtt_tls or not settings.mqtt_username or not settings.mqtt_password
            or not settings.mqtt_command_username or not settings.mqtt_command_password):
        raise ValueError("Reliable commands are paused or missing isolated TLS transport")
    settings.mqtt_credentials(command=True)


def authorize_target(db, settings, *, tenant_id, project_id, device_id, signal_id, value):
    require_local_transport(settings)
    validate_reliable_signal(settings, device_id, signal_id, value)
    device = db.get(Device, device_id)
    project = db.get(Project, project_id)
    if (not device or device.tenant_id != tenant_id or device.project_id != project_id or not device.is_active
            or not project or project.tenant_id != tenant_id or not project.is_active):
        raise ValueError("Device or project is not eligible")


def authorize_dispatch(db, settings, intent) -> bool:
    try:
        authorize_target(db, settings, tenant_id=intent.tenant_id, project_id=intent.project_id,
                         device_id=intent.device_id, signal_id=intent.signal_id, value=intent.value)
    except ValueError:
        return False
    if intent.actor_id:
        actor = db.get(User, intent.actor_id)
        if not actor or not actor.is_active or actor.tenant_id != intent.tenant_id:
            return False
    if intent.source == "schedule":
        schedule = db.get(Schedule, intent.schedule_id)
        return bool(schedule and schedule.is_active
                    and (schedule.tenant_id, schedule.project_id, schedule.device_id, schedule.signal_id)
                    == (intent.tenant_id, intent.project_id, intent.device_id, intent.signal_id)
                    and type(schedule.command_value.get("raw")) is bool and schedule.command_value["raw"] == intent.value)
    return intent.source == "manual" and bool(intent.actor_id)
