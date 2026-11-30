import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models.domain import DeviceTemplateRecord, Notification, TemplateAlertDelivery, TemplateAlertState, User
from app.services.email import EmailMessage, send_email
from app.services.push import deliver_notification_pushes

logger = logging.getLogger(__name__)


def _finish(db: Session, job: TemplateAlertDelivery, outcome: str) -> None:
    state = db.get(TemplateAlertState, (job.template_id, job.rule_id, job.device_id))
    if state and state.revision == job.revision and state.triggered_at == job.triggered_at:
        state.delivery_status = outcome
        if state.status == "delivery_queued":
            state.status = outcome
    job.status = "finished"
    db.commit()


def run_alert_deliveries_once(db: Session, limit: int = 10) -> None:
    now = datetime.now(UTC)
    stale = db.scalars(select(TemplateAlertDelivery).where(TemplateAlertDelivery.status == "sending", TemplateAlertDelivery.claimed_at < now - timedelta(minutes=10)).limit(limit)).all()
    for job in stale:
        _finish(db, job, "delivery_unconfirmed")
    pending = db.scalars(select(TemplateAlertDelivery.id).where(TemplateAlertDelivery.status == "pending").order_by(TemplateAlertDelivery.triggered_at).limit(limit)).all()
    for job_id in pending:
        claimed = db.execute(update(TemplateAlertDelivery).where(TemplateAlertDelivery.id == job_id, TemplateAlertDelivery.status == "pending").values(status="sending", claimed_at=now)).rowcount
        db.commit()
        if not claimed:
            continue
        job = db.get(TemplateAlertDelivery, job_id)
        if job is None:
            continue
        template = db.get(DeviceTemplateRecord, job.template_id)
        user = db.get(User, job.user_id)
        if not template or template.revision != job.revision or not user or not user.is_active or user.tenant_id != job.tenant_id:
            _finish(db, job, "delivery_cancelled")
            continue
        try:
            if job.channel == "email":
                result = send_email(EmailMessage(to_email=user.email, subject=job.title, text=job.body)) if user.email_verified_at else {}
                outcome = "email_sent" if result.get("status") == "sent" else ("email_unavailable" if user.email_verified_at else "email_not_verified")
            else:
                notice = db.get(Notification, job.notification_id) if job.notification_id else None
                outcome = "push_sent" if notice and deliver_notification_pushes(db, notice) else "push_unavailable_in_app_saved"
        except Exception:
            logger.exception("Template alert delivery failed for job %s", job_id)
            outcome = "delivery_unconfirmed"
        _finish(db, job, outcome)
