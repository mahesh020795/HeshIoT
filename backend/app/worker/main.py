import logging
import time
from threading import Thread
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select

from app.core.database import SessionLocal, init_db
from app.core.config import get_settings
from app.models.domain import CommandIntent, Telemetry, Tenant
from app.services.plans import get_plan
from app.services.alert_delivery import run_alert_deliveries_once
from app.services.schedules import run_due_schedules_once
from app.services.command_policy import authorize_dispatch, require_local_transport
from app.services.command_queue import DISPATCH_LEASE, dispatch_once, utc
from app.services.mqtt_reliable import publish_reliable


def retention_once() -> int:
    now = datetime.now(UTC)
    db = SessionLocal()
    try:
        deleted = 0
        for plan_code in db.scalars(select(Tenant.plan_code).distinct()).all():
            cutoff = now - timedelta(days=get_plan(plan_code).retention_days)
            tenant_ids = select(Tenant.id).where(Tenant.plan_code == plan_code)
            result = db.execute(delete(Telemetry).where(Telemetry.tenant_id.in_(tenant_ids), Telemetry.observed_at < cutoff).execution_options(synchronize_session=False))
            deleted += result.rowcount or 0
        db.commit()
        return deleted
    finally:
        db.close()


def run_forever() -> None:
    get_settings().assert_safe_runtime()
    init_db()
    Thread(target=_delivery_loop, name="alert-delivery", daemon=True).start()
    if get_settings().reliable_commands_enabled:
        require_local_transport(get_settings())
        Thread(target=_command_loop, name="reliable-commands", daemon=True).start()
    while True:
        retention_once()
        db = SessionLocal()
        try:
            run_due_schedules_once(db)
        finally:
            db.close()
        time.sleep(60)


def _command_loop() -> None:
    settings = get_settings()

    def recheck(ident):
        # A separate transaction sees revocation that occurred while MQTT connected.
        with SessionLocal() as db:
            row = db.get(CommandIntent, ident)
            return bool(row and row.status == "dispatching" and row.claimed_at
                        and datetime.now(UTC) < utc(row.claimed_at) + DISPATCH_LEASE
                        and authorize_dispatch(db, settings, row))

    while True:
        try:
            with SessionLocal() as db:
                run_due_schedules_once(db, reliable_only=True)
                dispatch_once(db, lambda row: publish_reliable(settings, row, recheck=lambda: recheck(row.id)),
                              lambda row: authorize_dispatch(db, settings, row))
        except Exception:
            logging.getLogger(__name__).warning("Reliable command worker pass failed")
        time.sleep(1)


def _delivery_loop() -> None:
    while True:
        try:
            with SessionLocal() as db:
                run_alert_deliveries_once(db)
        except Exception:
            logging.getLogger(__name__).exception("Alert delivery worker failed")
        time.sleep(5)


if __name__ == "__main__":
    run_forever()
