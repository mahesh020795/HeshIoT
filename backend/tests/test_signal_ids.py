from app.core.database import make_engine, Base
from app.core.signal_ids import migrate_signal_records
from app.models.domain import Dashboard, DeviceTemplateRecord, Telemetry, Schedule, AlertRule, CommandLog
from app.schemas.api import CommandRequest, DatastreamDefinition
from app.services.mqtt import command_topic, parse_topic
from sqlalchemy import select
from sqlalchemy.orm import Session


def test_signal_ids_are_canonical_on_the_api_and_mqtt():
    request = CommandRequest(signal_id="S3", value=True)
    assert request.model_dump() == {"signal_id": "S3", "value": True}
    definition = DatastreamDefinition(id="ds-temp", name="Temperature", signal_id="S0", dataType="float")
    assert definition.model_dump()["signal_id"] == "S0"
    assert command_topic("tenant", "board", request.signal_id) == "spark/v1/tenant/board/command/S3"
    assert parse_topic("spark/v1/tenant/board/telemetry/V3")["signal_id"] == "S3"
    assert "channel" not in CommandRequest.model_json_schema()["properties"]


def test_migration_preserves_bindings_and_history_and_is_idempotent():
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(Dashboard(id="dashboard", tenant_id="tenant", project_id="project", name="Old dashboard",
                         widgets=[{"id": "widget", "title": "V0 label", "channel": "V0", "datastreamId": "reading"}]))
        db.add(DeviceTemplateRecord(id="template", tenant_id="tenant", project_id="project", dashboard_id="dashboard",
                                    name="Old board", signals=[{"id": "reading", "pin": "V0"}],
                                    notifications=[{"id": "notification", "datastreamId": "reading", "channel": "push"}]))
        db.add(Telemetry(id="sample", tenant_id="tenant", project_id="project", device_id="board",
                         signal_id="V0", value={"raw": "V0 is part of the payload"}, message_id="retry-1"))
        db.add(Schedule(id="schedule", tenant_id="tenant", project_id="project", device_id="board",
                        signal_id="V3", command_value={"raw": True}, time_of_day="09:00"))
        db.add(AlertRule(id="rule", tenant_id="tenant", project_id="project", device_id="board",
                         signal_id="V0", operator=">", threshold=25))
        db.add(CommandLog(id="command", tenant_id="tenant", device_id="board", signal_id="V3", value={"raw": True}))
        db.commit()
    migrate_signal_records(engine)
    migrate_signal_records(engine)
    with Session(engine) as db:
        assert db.get(Dashboard, "dashboard").widgets == [
            {"id": "widget", "title": "V0 label", "signal_id": "S0", "signalRecordId": "reading"}
        ]
        template = db.get(DeviceTemplateRecord, "template")
        assert template.signals == [{"id": "reading", "signal_id": "S0"}]
        assert template.notifications == [{"id": "notification", "signalRecordId": "reading", "channel": "push"}]
        sample = db.scalars(select(Telemetry)).one()
        assert (sample.signal_id, sample.value, sample.message_id) == ("S0", {"raw": "V0 is part of the payload"}, "retry-1")
        assert db.get(Schedule, "schedule").signal_id == db.get(CommandLog, "command").signal_id == "S3"
        assert db.get(AlertRule, "rule").signal_id == "S0"
