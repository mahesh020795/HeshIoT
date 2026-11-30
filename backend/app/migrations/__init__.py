"""Explicit, transactional PostgreSQL schema upgrades."""
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine

from . import v0001

LOCK_ID = 785033682153713
LEGACY_SIGNAL_LOCK_ID = 735062114


class SchemaNotReady(RuntimeError):
    pass


def _history(connection: Connection) -> tuple[int, ...]:
    if not connection.scalar(text("SELECT pg_catalog.to_regclass('public.heshiot_schema_migrations')")):
        return ()
    return tuple(connection.scalars(text(
        "SELECT revision FROM public.heshiot_schema_migrations ORDER BY revision"
    )))


def require_current(engine: Engine) -> None:
    """Runtime gate only: no schema or data mutations."""
    with engine.connect() as connection:
        if _history(connection) != HISTORY:
            raise SchemaNotReady("PostgreSQL schema is not current; run the explicit migration job.")


def _signature(connection: Connection, schema: str) -> set[tuple]:
    # Set the search path to the inspected schema so otherwise-identical foreign
    # keys and indexes are deparsed the same way in both schemas.
    connection.execute(text("SELECT pg_catalog.set_config('search_path', :path, true)"),
                       {"path": f"{schema}, pg_temp"})
    rows = connection.execute(text("""
        WITH rel AS (
            SELECT c.oid, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity, n.nspname
              FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = :schema AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
        )
        SELECT r.relname, 'relation', r.relname,
               concat(r.relkind, ':', r.relrowsecurity, ':', r.relforcerowsecurity)
          FROM rel r
        UNION ALL
        SELECT r.relname, 'column', a.attname,
               concat_ws('|', format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity,
                         a.attgenerated, a.attcollation, pg_get_expr(d.adbin, d.adrelid))
          FROM rel r JOIN pg_attribute a ON a.attrelid = r.oid
          LEFT JOIN pg_attrdef d ON d.adrelid = r.oid AND d.adnum = a.attnum
         WHERE a.attnum > 0 AND NOT a.attisdropped
        UNION ALL
        SELECT r.relname, 'constraint', c.conname,
               concat_ws('|', pg_get_constraintdef(c.oid), c.convalidated)
          FROM rel r JOIN pg_constraint c ON c.conrelid = r.oid
        UNION ALL
        SELECT r.relname, 'index', c.relname,
               concat_ws('|', replace(pg_get_indexdef(i.indexrelid), quote_ident(r.nspname) || '.', ''),
                         i.indisvalid, i.indisready, i.indisreplident)
          FROM rel r JOIN pg_index i ON i.indrelid = r.oid
          JOIN pg_class c ON c.oid = i.indexrelid
        UNION ALL
        SELECT r.relname, 'trigger', t.tgname, pg_get_triggerdef(t.oid)
          FROM rel r JOIN pg_trigger t ON t.tgrelid = r.oid
         WHERE NOT t.tgisinternal
    """), {"schema": schema})
    return {tuple(row) for row in rows}


def _baseline(connection: Connection, *, adopt_existing: bool) -> None:
    statements = v0001.statements()
    current = _signature(connection, "public")
    if not current:
        for sql in statements:
            connection.exec_driver_sql(sql)
        return
    if not adopt_existing:
        raise SchemaNotReady(
            "Unversioned PostgreSQL is not empty. Stop old writers and verify a backup before "
            "running the migration with --adopt-existing."
        )

    # Build the reference from frozen DDL, not the current ORM. Reverting only
    # this savepoint removes the reference schema without any DROP/CASCADE.
    probe = "heshiot_probe_" + uuid4().hex
    savepoint = connection.begin_nested()
    try:
        connection.exec_driver_sql(f"CREATE SCHEMA {probe}")
        connection.exec_driver_sql(f"SET LOCAL search_path = {probe}, pg_temp")
        for sql in statements:
            connection.exec_driver_sql(sql)
        expected = _signature(connection, probe)
    finally:
        savepoint.rollback()

    old_known = {entry for entry in expected if entry[0] != "command_intents"}
    if current not in (expected, old_known):
        different_tables = {entry[0] for entry in expected.symmetric_difference(current)}
        raise SchemaNotReady(
            f"Existing PostgreSQL schema differs from the supported baseline "
            f"({len(different_tables)} object groups); restore and reconcile offline."
        )
    # Identifiers come from the frozen baseline comparison, not from an
    # unvalidated target. Block concurrent writes during the conversion itself.
    tables = ", ".join(f"public.{name}" for name in sorted({entry[0] for entry in current}))
    connection.exec_driver_sql(f"LOCK TABLE {tables} IN SHARE ROW EXCLUSIVE MODE")
    if _signature(connection, "public") != current:
        raise SchemaNotReady("PostgreSQL changed during validation; stop writers and retry.")
    if current == old_known:
        for sql in statements:
            if sql.startswith("CREATE TABLE command_intents ") or " ON command_intents " in sql:
                connection.exec_driver_sql(sql)
    v0001.convert_legacy_signals(connection)


REVISIONS = ((1, _baseline),)
HISTORY = tuple(number for number, _ in REVISIONS)


def upgrade(engine: Engine, *, adopt_existing: bool = False) -> tuple[int, ...]:
    if engine.dialect.name != "postgresql":
        raise SchemaNotReady("The explicit migration job requires PostgreSQL.")
    with engine.begin() as connection:
        connection.exec_driver_sql("SET LOCAL lock_timeout = '15s'")
        connection.exec_driver_sql("SET LOCAL search_path = public, pg_temp")
        connection.execute(text("SELECT pg_advisory_xact_lock(:lock_id)"), {"lock_id": LOCK_ID})
        current = _history(connection)
        if current == HISTORY:
            return ()
        if current != HISTORY[:len(current)]:
            raise SchemaNotReady("Unsupported PostgreSQL migration history; do not downgrade.")
        if not current:
            connection.execute(text("SELECT pg_advisory_xact_lock(:lock_id)"),
                               {"lock_id": LEGACY_SIGNAL_LOCK_ID})
        for number, apply in REVISIONS[len(current):]:
            apply(connection, adopt_existing=adopt_existing)
            if number == HISTORY[0]:
                connection.exec_driver_sql("""
                    CREATE TABLE public.heshiot_schema_migrations (
                        revision INTEGER PRIMARY KEY,
                        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
                    )
                """)
            connection.execute(text(
                "INSERT INTO public.heshiot_schema_migrations (revision) VALUES (:revision)"
            ), {"revision": number})
        return HISTORY[len(current):]
