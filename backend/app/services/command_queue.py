"""Durable transitions for explicitly enabled reliable device commands."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from hashlib import sha256
import json
from typing import Any
from uuid import uuid4

from sqlalchemy import and_, or_, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.models.domain import CommandIntent

COMMAND_TTL = timedelta(seconds=30)
DISPATCH_LEASE = timedelta(seconds=15)
_PUBLISH_RESULTS = {"broker_accepted", "failed", "outcome_unknown", "expired"}


def utc(value: datetime) -> datetime:
    # SQLite's datetime adapter strips the offset; all queue timestamps are UTC.
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _now(now: datetime | None) -> datetime:
    return utc(now) if now is not None else datetime.now(UTC)


def _canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def enqueue(
    db: Session, *, tenant_id: str, project_id: str, device_id: str, signal_id: str,
    value: Any, request_key: str, source: str = "manual", schedule_id: str | None = None,
    actor_id: str | None = None, now: datetime | None = None,
) -> CommandIntent:
    """Atomically insert/find an intent. The caller commits the surrounding transaction."""
    if source not in {"manual", "schedule"} or (source == "schedule") != (schedule_id is not None):
        raise ValueError("Invalid command source")
    if (not isinstance(request_key, str) or not 1 <= len(request_key) <= 160
            or not request_key.isascii() or not request_key.isprintable() or not request_key.strip()):
        raise ValueError("Invalid command idempotency key")
    safe_value = _canonical(value)
    if len(safe_value) > 4096:
        raise ValueError("Command value is too large")
    fingerprint = sha256(_canonical([
        project_id, device_id, signal_id, value, source, schedule_id, actor_id,
    ]).encode()).hexdigest()
    dialect = db.get_bind().dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError("Reliable queue requires PostgreSQL or SQLite")
    insert = postgres_insert if dialect == "postgresql" else sqlite_insert
    at = _now(now)
    db.execute(insert(CommandIntent).values(
        id=uuid4().hex, tenant_id=tenant_id, project_id=project_id, device_id=device_id,
        signal_id=signal_id, value=value, source=source, request_key=request_key,
        request_fingerprint=fingerprint, schedule_id=schedule_id, actor_id=actor_id, status="queued",
        created_at=at, updated_at=at, expires_at=at + COMMAND_TTL,
    ).on_conflict_do_nothing(index_elements=["tenant_id", "source", "request_key"]))
    row = db.execute(select(CommandIntent).where(
        CommandIntent.tenant_id == tenant_id, CommandIntent.source == source,
        CommandIntent.request_key == request_key,
    ).execution_options(populate_existing=True)).scalar_one()
    if row.request_fingerprint != fingerprint:
        raise ValueError("Command idempotency key was already used for a different request")
    return row


def _transition(db: Session, ident: str, expected: str, status: str, at: datetime) -> None:
    values = {"status": status, "updated_at": at}
    if status == "broker_accepted":
        values["broker_accepted_at"] = at
    db.execute(update(CommandIntent).where(
        CommandIntent.id == ident, CommandIntent.status == expected,
    ).values(**values).execution_options(synchronize_session=False))
    if status == "broker_accepted":
        # An ACK can win while the publisher is reading PUBACK. Keep its state and record receipt.
        db.execute(update(CommandIntent).where(
            CommandIntent.id == ident, CommandIntent.status == "device_acknowledged",
            CommandIntent.broker_accepted_at.is_(None),
        ).values(broker_accepted_at=at).execution_options(synchronize_session=False))


def _expire(db: Session, at: datetime) -> None:
    db.execute(update(CommandIntent).where(
        CommandIntent.status == "queued", CommandIntent.expires_at <= at,
    ).values(status="expired", updated_at=at).execution_options(synchronize_session=False))
    db.execute(update(CommandIntent).where(
        or_(
            and_(
                CommandIntent.status == "dispatching",
                or_(CommandIntent.claimed_at <= at - DISPATCH_LEASE, CommandIntent.expires_at <= at),
            ),
            and_(CommandIntent.status == "broker_accepted", CommandIntent.expires_at <= at),
        ),
    ).values(status="outcome_unknown", updated_at=at).execution_options(synchronize_session=False))


def dispatch_once(
    db: Session, publish: Callable[[CommandIntent], str], authorize: Callable[[CommandIntent], bool],
    *, now: datetime | None = None,
) -> CommandIntent | None:
    """Claim, authorize and make at most one attempt. Owns commits on the supplied session."""
    at = _now(now)
    _expire(db, at)
    candidate = select(CommandIntent.id).where(
        CommandIntent.status == "queued", CommandIntent.expires_at > at,
    ).order_by(CommandIntent.created_at, CommandIntent.id).limit(1).scalar_subquery()
    # On PostgreSQL a competing UPDATE waits, then rechecks the outer queued
    # predicate. SQLite serializes its writers. Both prevent a second send.
    ident = db.execute(update(CommandIntent).where(
        CommandIntent.id == candidate, CommandIntent.status == "queued",
        CommandIntent.expires_at > at,
    ).values(status="dispatching", claimed_at=at, updated_at=at).returning(CommandIntent.id)
        .execution_options(synchronize_session=False)).scalar_one_or_none()
    db.commit()
    db.expire_all()
    if ident is None:
        return None
    row = db.get(CommandIntent, ident)
    assert row is not None
    try:
        allowed = authorize(row)
    except Exception:
        db.rollback()
        allowed = False
    db.refresh(row)
    at = _now(now)
    if row.status != "dispatching":
        return row
    if not allowed:
        result = "failed"
    elif utc(row.expires_at) <= at:
        result = "expired"
    elif row.claimed_at is None or utc(row.claimed_at) <= at - DISPATCH_LEASE:
        result = "outcome_unknown"
    else:
        try:
            result = publish(row)
        except Exception:
            result = "outcome_unknown"
        if not isinstance(result, str) or result not in _PUBLISH_RESULTS:
            result = "outcome_unknown"
        at = _now(now)
    _transition(db, ident, "dispatching", result, at)
    db.commit()
    db.refresh(row)
    return row


def acknowledge(
    db: Session, *, tenant_id: str, device_id: str, signal_id: str, command_id: str,
    value: Any, now: datetime | None = None,
) -> CommandIntent | None:
    """Record an acknowledgement validated by the caller's transport/auth boundary."""
    row = db.get(CommandIntent, command_id, populate_existing=True)
    at = _now(now)
    if (row is None or (row.tenant_id, row.device_id, row.signal_id) != (tenant_id, device_id, signal_id)
            or utc(row.expires_at) <= at or row.claimed_at is None or utc(row.claimed_at) > at):
        return None
    try:
        if _canonical(row.value) != _canonical(value):
            return None
    except (TypeError, ValueError):
        return None
    if row.status == "device_acknowledged":
        return row
    pending = ("dispatching", "broker_accepted", "outcome_unknown")
    if row.status not in pending:
        return None
    db.execute(update(CommandIntent).where(
        CommandIntent.id == command_id, CommandIntent.status.in_(pending), CommandIntent.expires_at > at,
    ).values(status="device_acknowledged", acknowledged_at=at, updated_at=at)
        .execution_options(synchronize_session=False))
    db.refresh(row)
    return row if row.status == "device_acknowledged" else None
