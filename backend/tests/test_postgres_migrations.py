import os
import subprocess
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import Base
from app.models import domain  # noqa: F401


@pytest.fixture
def database():
    dsn = os.getenv("HESHIOT_MIGRATION_TEST_DSN")
    if not dsn:
        pytest.skip("requires a disposable PostgreSQL database server")
    url = make_url(dsn)
    if url.host != "127.0.0.1" or url.database != "heshiot_migration_lab":
        pytest.fail("Use the dedicated loopback PostgreSQL migration lab.")
    admin = create_engine(url, isolation_level="AUTOCOMMIT")
    name = f"phase3_{uuid4().hex}"
    with admin.connect() as connection:
        connection.exec_driver_sql(f"CREATE DATABASE {name}")
    db = create_engine(url.set(database=name))
    try:
        yield db
    finally:
        db.dispose()
        admin.dispose()


def test_empty_database_is_not_mutated_by_runtime_check_then_migrates_once(database):
    from app.migrations import SchemaNotReady, require_current, upgrade

    with pytest.raises(SchemaNotReady, match="migration"):
        require_current(database)
    assert inspect(database).get_table_names() == []
    assert upgrade(database) == (1,)
    assert upgrade(database) == ()
    require_current(database)
    assert "command_intents" in inspect(database).get_table_names()


def _seed_legacy(database):
    Base.metadata.create_all(database, tables=[
        table for table in Base.metadata.sorted_tables if table.name != "command_intents"
    ])
    with Session(database) as db:
        db.add(domain.Tenant(id="tenant-migrate", name="Migration fixture", plan_code="free"))
        db.flush()
        db.add(domain.Project(id="project-migrate", tenant_id="tenant-migrate", name="Project"))
        db.flush()
        db.add(domain.Dashboard(id="dashboard-migrate", tenant_id="tenant-migrate",
                                project_id="project-migrate", name="Dashboard",
                                widgets=[{"pin": "V3", "title": "Keep V3 text"}]))
        db.commit()


def _expect_preserved_fixture(database):
    with database.connect() as connection:
        assert connection.scalar(text("SELECT name FROM tenants")) == "Migration fixture"
        assert connection.scalar(text("SELECT widgets FROM dashboards")) == [
            {"signal_id": "S3", "title": "Keep V3 text"}
        ]


def test_adopts_known_pre_command_schema_without_losing_seed_rows(database):
    from app.migrations import require_current, upgrade

    _seed_legacy(database)
    assert upgrade(database, adopt_existing=True) == (1,)
    require_current(database)
    _expect_preserved_fixture(database)
    assert "command_intents" in inspect(database).get_table_names()


def test_refuses_unknown_drift_without_stamping(database):
    from app.migrations import SchemaNotReady, upgrade

    Base.metadata.create_all(database)
    with database.begin() as connection:
        connection.execute(text("ALTER TABLE tenants ADD COLUMN unknown_extension TEXT"))
    with pytest.raises(SchemaNotReady, match="differs"):
        upgrade(database, adopt_existing=True)
    assert "heshiot_schema_migrations" not in inspect(database).get_table_names()
    assert "unknown_extension" in {col["name"] for col in inspect(database).get_columns("tenants")}


def test_concurrent_migrators_apply_only_once(database):
    from concurrent.futures import ThreadPoolExecutor

    from app.migrations import require_current, upgrade

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(upgrade, (database, database)))
    assert sorted(results) == [(), (1,)]
    require_current(database)


def test_restored_legacy_backup_upgrades_instead_of_stamping_blindly(database):
    from app.migrations import require_current, upgrade

    docker = os.getenv("HESHIOT_MIGRATION_TEST_DOCKER")
    if not docker:
        pytest.skip("requires Docker CLI for the isolated backup/restore lab")
    _seed_legacy(database)
    source = database.url.database
    target = f"phase3_{uuid4().hex}"
    dump = f"/tmp/{target}.dump"

    def lab(*argv):
        subprocess.run([docker, "exec", "heshiot-phase3-pg-lab-20261130", *argv],
                       check=True, capture_output=True, timeout=30)

    lab("createdb", "-U", "postgres", target)
    restored = create_engine(database.url.set(database=target))
    try:
        lab("pg_dump", "-U", "postgres", "-Fc", "-f", dump, source)
        lab("pg_restore", "-U", "postgres", "--exit-on-error", "-d", target, dump)
        assert upgrade(restored, adopt_existing=True) == (1,)
        require_current(restored)
        _expect_preserved_fixture(restored)
        with database.connect() as connection:
            assert connection.scalar(text("SELECT widgets FROM dashboards")) == [
                {"pin": "V3", "title": "Keep V3 text"}
            ]
    finally:
        restored.dispose()
        lab("rm", "-f", dump)


def test_runtime_postgres_startup_cannot_create_schema(database, monkeypatch):
    from app.core import database as runtime_db
    from app.migrations import SchemaNotReady, upgrade

    monkeypatch.setattr(runtime_db, "engine", database)
    with pytest.raises(SchemaNotReady):
        runtime_db.init_db()
    assert inspect(database).get_table_names() == []
    upgrade(database)
    runtime_db.init_db()


def test_existing_database_requires_explicit_adoption(database):
    from app.migrations import SchemaNotReady, upgrade

    _seed_legacy(database)
    with pytest.raises(SchemaNotReady, match="--adopt-existing"):
        upgrade(database)
    assert "command_intents" not in inspect(database).get_table_names()
    assert "heshiot_schema_migrations" not in inspect(database).get_table_names()


def test_conflicting_legacy_telemetry_rolls_back_schema_and_data(database):
    from app.migrations import upgrade

    _seed_legacy(database)
    with Session(database) as db:
        db.add(domain.Device(id="device-migrate", tenant_id="tenant-migrate",
                             project_id="project-migrate", name="Fixture board",
                             board="ESP32", secret_hash="not-a-real-secret"))
        db.flush()
        for channel in ("V3", "S3"):
            db.add(domain.Telemetry(tenant_id="tenant-migrate", project_id="project-migrate",
                                    device_id="device-migrate", signal_id=channel,
                                    value={"raw": 1}, message_id="fixture-retry"))
        db.commit()

    with pytest.raises(IntegrityError):
        upgrade(database, adopt_existing=True)
    assert "heshiot_schema_migrations" not in inspect(database).get_table_names()
    assert "command_intents" not in inspect(database).get_table_names()
    with database.connect() as connection:
        assert set(connection.scalars(text("SELECT channel FROM telemetry"))) == {"S3", "V3"}
