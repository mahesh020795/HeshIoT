import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from importlib import import_module
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.database import Base, make_engine
from app.models.domain import Device, Project, Tenant


@pytest.fixture
def queue():
    return import_module("app.services.command_queue")


@pytest.fixture
def database(tmp_path):
    # The optional DSN must refer to the dedicated disposable PostgreSQL test database.
    engine = make_engine(os.getenv("HESHIOT_COMMAND_TEST_DSN") or f"sqlite:///{(tmp_path / 'queue.db').as_posix()}")
    Base.metadata.create_all(engine)
    tenant_id, project_id, device_id = (str(uuid4()) for _ in range(3))
    with Session(engine) as db:
        db.add(Tenant(id=tenant_id, name="Queue test"))
        db.flush()
        db.add(Project(id=project_id, tenant_id=tenant_id, name="Queue test"))
        db.flush()
        db.add(Device(id=device_id, tenant_id=tenant_id, project_id=project_id, name="Simulator", secret_hash="unused"))
        db.commit()
    yield engine, dict(tenant_id=tenant_id, project_id=project_id, device_id=device_id, signal_id="S1")
    from app.models.domain import CommandIntent

    with Session(engine) as db:
        for model in (CommandIntent, Device, Project, Tenant):
            column = model.id if model is Tenant else model.tenant_id
            db.execute(delete(model).where(column == tenant_id))
        db.commit()
    engine.dispose()


NOW = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)


def insert(queue, db, target, key="manual-1", value=True, **kwargs):
    row = queue.enqueue(db, **target, request_key=key, value=value, now=NOW, **kwargs)
    db.commit()
    return row.id


def ack(queue, db, target, command_id, value=True, seconds=1):
    return queue.acknowledge(
        db, tenant_id=target["tenant_id"], device_id=target["device_id"], signal_id=target["signal_id"],
        command_id=command_id, value=value, now=NOW + timedelta(seconds=seconds),
    )


def test_idempotency_is_atomic_and_preserves_type(queue, database):
    engine, target = database
    barrier = Barrier(2)

    def submit():
        with Session(engine) as db:
            barrier.wait(timeout=5)
            return insert(queue, db, target)

    with ThreadPoolExecutor(max_workers=2) as pool:
        left, right = [job.result(timeout=10) for job in (pool.submit(submit), pool.submit(submit))]
    assert left == right
    with Session(engine) as db:
        with pytest.raises(ValueError):
            insert(queue, db, target, value=1)
        assert insert(queue, db, target, key="manual-1", source="schedule", schedule_id=str(uuid4())) != left


def test_two_workers_only_publish_one_command(queue, database):
    engine, target = database
    with Session(engine) as db:
        ident = insert(queue, db, target)
    barrier = Barrier(2)
    sent = []

    def publisher(row):
        with Session(engine) as lookup:
            assert lookup.get(type(row), row.id).status == "dispatching"
        sent.append(row.id)
        return "broker_accepted"

    def worker():
        with Session(engine) as db:
            barrier.wait(timeout=5)
            queue.dispatch_once(db, publisher, lambda _: True, now=NOW)

    with ThreadPoolExecutor(max_workers=2) as pool:
        for future in (pool.submit(worker), pool.submit(worker)):
            future.result(timeout=10)
    assert sent == [ident]


def test_ack_race_and_duplicates_do_not_regress_or_rewrite_timestamp(queue, database):
    engine, target = database
    with Session(engine) as db:
        ident = insert(queue, db, target)

        def publisher(_row):
            with Session(engine) as receiver:
                assert ack(queue, receiver, target, ident).status == "device_acknowledged"
                receiver.commit()
            return "broker_accepted"

        result = queue.dispatch_once(db, publisher, lambda _: True, now=NOW)
        assert result.status == "device_acknowledged"
        first = result.acknowledged_at
        assert ack(queue, db, target, ident, seconds=2).acknowledged_at == first
        assert ack(queue, db, target, ident, value=1) is None
        assert ack(queue, db, {**target, "tenant_id": str(uuid4())}, ident) is None
        assert ack(queue, db, {**target, "signal_id": "S2"}, ident) is None


def test_known_rejection_is_distinct_from_uncertain_and_queued_expiry(queue, database):
    engine, target = database
    with Session(engine) as db:
        first = insert(queue, db, target, key="a")
        assert ack(queue, db, target, first) is None
        denied = queue.dispatch_once(db, lambda _: pytest.fail("denied work must not publish"), lambda _: False, now=NOW)
        assert denied.status == "failed"
        attempt = insert(queue, db, target, key="b")
        assert attempt != first
        unknown = queue.dispatch_once(db, lambda _: "outcome_unknown", lambda _: True, now=NOW)
        assert unknown.status == "outcome_unknown"
        assert queue.dispatch_once(db, lambda _: pytest.fail("must not retry"), lambda _: True, now=NOW) is None
        expired = insert(queue, db, target, key="c")
        assert queue.dispatch_once(
            db, lambda _: pytest.fail("must not send expired commands"), lambda _: True, now=NOW + timedelta(minutes=1)
        ) is None
        assert db.get(type(unknown), expired).status == "expired"


def test_worker_crash_and_unacknowledged_publish_are_never_replayed(queue, database):
    engine, target = database

    class WorkerCrash(BaseException):
        pass

    with Session(engine) as db:
        crashed = insert(queue, db, target, key="a")

        def crash(_):
            raise WorkerCrash()

        with pytest.raises(WorkerCrash):
            queue.dispatch_once(db, crash, lambda _: True, now=NOW)
    with Session(engine) as restarted:
        row_type = import_module("app.models.domain").CommandIntent
        assert restarted.get(row_type, crashed).status == "dispatching"
        accepted = insert(queue, restarted, target, key="b")
        assert queue.dispatch_once(restarted, lambda _: "broker_accepted", lambda _: True, now=NOW).id == accepted
        assert queue.dispatch_once(
            restarted, lambda _: pytest.fail("must not send"), lambda _: True, now=NOW + timedelta(minutes=1)
        ) is None
        assert restarted.scalars(select(row_type.status).where(row_type.id.in_((crashed, accepted)))).all() == [
            "outcome_unknown", "outcome_unknown",
        ]
        assert ack(queue, restarted, target, accepted, seconds=60) is None
