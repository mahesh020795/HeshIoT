import logging
import time
from threading import Thread
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select

from app.core.database import SessionLocal, init_db
from app.core.config import get_settings
from app.models.domain import Telemetry, Tenant
from app.services.plans import get_plan
from app.services.alert_delivery import run_alert_deliveries_once
from app.services.schedules import run_due_schedules_once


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
    while True:
        retention_once()
        db = SessionLocal()
        try:
            run_due_schedules_once(db)
        finally:
            db.close()
        time.sleep(60)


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
