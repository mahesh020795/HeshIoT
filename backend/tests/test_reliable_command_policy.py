from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.services.command_policy import validate_reliable_signal
from app.services.mqtt_reliable import reliable_packet
from app.core.database import Base, make_engine
from app.models.domain import CommandIntent, Device, Project, Schedule, Tenant
from app.services.command_policy import authorize_dispatch
from app.services import schedules


def test_opted_in_target_is_strictly_boolean_and_signal_scoped():
    settings = Settings(reliable_command_targets="device-a:S1")
    validate_reliable_signal(settings, "device-a", "S1", False)
    for signal, value in [("S0", True), ("S1", 1), ("S1", "true")]:
        with pytest.raises(ValueError):
            validate_reliable_signal(settings, "device-a", signal, value)


def test_reliable_packet_has_exact_expiry_and_cannot_fall_back_to_legacy():
    now = datetime(2026, 11, 30, tzinfo=UTC)
    packet = reliable_packet("tenant-a", "device-a", "S1", "a" * 32, False, now + timedelta(seconds=5), now)
    assert packet == (
        "spark/v1/tenant-a/device-a/command_v2/S1",
        {"command_id": "a" * 32, "value": False, "expires_at": int(now.timestamp()) + 5},
        5,
    )
    with pytest.raises(ValueError):
        reliable_packet("tenant-a", "device-a", "S1", "a" * 32, True, now, now)


def test_schedule_occurrence_is_deduplicated_and_not_backfilled(monkeypatch):
    settings = Settings(reliable_commands_enabled=True, reliable_command_targets="device-a:S1",
                        mqtt_tls=True, mqtt_username="bridge", mqtt_password="fixture-bridge",
                        mqtt_command_username="sender", mqtt_command_password="fixture-sender")
    monkeypatch.setattr(schedules, "get_settings", lambda: settings)
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(Tenant(id="tenant-a", name="Bench"))
        db.flush()
        db.add(Project(id="project-a", tenant_id="tenant-a", name="Bench"))
        db.flush()
        db.add(Device(id="device-a", tenant_id="tenant-a", project_id="project-a",
                      name="Bench", secret_hash="fixture"))
        db.flush()
        target = dict(tenant_id="tenant-a", project_id="project-a", device_id="device-a",
                      signal_id="S1", time_of_day="12:00", timezone="UTC", command_value={"raw": False})
        db.add(Schedule(id="schedule-a", **target))
        db.commit()
        start = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)
        assert schedules.run_due_schedules_once(db, start + timedelta(seconds=40), reliable_only=True) == 0
        schedules.run_due_schedules_once(db, start, reliable_only=True)
        schedules.run_due_schedules_once(db, start + timedelta(seconds=4), reliable_only=True)
        rows = db.scalars(select(CommandIntent)).all()
        assert len(rows) == 1
        assert rows[0].schedule_id == "schedule-a"
        assert authorize_dispatch(db, settings, rows[0])
        db.get(Schedule, "schedule-a").is_active = False
        db.commit()
        assert not authorize_dispatch(db, settings, rows[0])
    engine.dispose()
