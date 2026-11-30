"""Migrate numbered signal addresses without changing record identities or payloads."""
import re

from sqlalchemy import case, select, update
from sqlalchemy.engine import Engine

LEGACY_ID = re.compile(r"V[0-9]+")


def canonical_signal_id(value: str) -> str:
    return f"S{value[1:]}" if LEGACY_ID.fullmatch(value) else value


def canonical_signal_fields(row: dict) -> dict:
    row = dict(row)
    for old, new in (("pin", "signal_id"), ("channel", "signal_id"), ("datastreamId", "signalRecordId")):
        if old in row:
            row.setdefault(new, row.pop(old))
    if isinstance(row.get("signal_id"), str):
        row["signal_id"] = canonical_signal_id(row["signal_id"])
    return row


def migrate_signal_records(bind: Engine) -> None:
    from app.models.domain import AlertRule, CommandLog, Dashboard, DeviceTemplateRecord, Notification, Schedule, Telemetry

    with bind.begin() as connection:
        if bind.dialect.name == "postgresql":
            from sqlalchemy import text
            connection.execute(text("SELECT pg_advisory_xact_lock(735062114)"))
        for model in (Telemetry, AlertRule, Schedule, CommandLog):
            column = model.signal_id
            legacy = {value: canonical_signal_id(value) for value in connection.scalars(select(column).distinct().where(column.like("V%"))) if LEGACY_ID.fullmatch(value)}
            if legacy:
                connection.execute(update(model).where(column.in_(legacy)).values({column: case(legacy, value=column)}))
        for model, column in ((Dashboard, Dashboard.widgets), (DeviceTemplateRecord, DeviceTemplateRecord.signals)):
            for key, rows in connection.execute(select(model.id, column)).yield_per(200):
                migrated = [canonical_signal_fields(row) for row in rows or []]
                if migrated != rows:
                    connection.execute(update(model).where(model.id == key).values({column: migrated}))
        for key, rows in connection.execute(select(DeviceTemplateRecord.id, DeviceTemplateRecord.notifications)).yield_per(200):
            migrated = []
            for row in rows or []:
                rule = dict(row)
                if "datastreamId" in rule:
                    rule.setdefault("signalRecordId", rule.pop("datastreamId"))
                migrated.append(rule)
            if migrated != rows:
                connection.execute(update(DeviceTemplateRecord).where(DeviceTemplateRecord.id == key).values(notifications=migrated))
        for key, body in connection.execute(select(Notification.id, Notification.body).where(Notification.title == "Alert triggered")).yield_per(200):
            migrated = re.sub(r"^V[0-9]+(?= is )", lambda match: canonical_signal_id(match[0]), body)
            if migrated != body:
                connection.execute(update(Notification).where(Notification.id == key).values(body=migrated))
