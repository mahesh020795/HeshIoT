from datetime import UTC, datetime, timedelta
import operator
from typing import Any

from sqlalchemy import desc, select, update
from sqlalchemy.orm import Session

from app.core.security import verify_secret
from app.models.domain import AlertRule, Device, DeviceTemplateRecord, Notification, Project, Telemetry, TemplateAlertDelivery, TemplateAlertState, Tenant, User
from app.schemas.api import TelemetryIngestRequest
from app.services.push import deliver_notification_pushes
from app.services.plans import reserve_telemetry_message


def normalize_value(signal_id: str, value: Any) -> dict:
    looks_like_gps = isinstance(value, dict) and "lat" in value and "lng" in value
    looks_like_camera = isinstance(value, dict) and "url" in value
    if signal_id in {"gps", "location"} or looks_like_gps:
        if not isinstance(value, dict) or "lat" not in value or "lng" not in value:
            raise ValueError("GPS value requires lat and lng")
        lat = float(value["lat"])
        lng = float(value["lng"])
        if not -90 <= lat <= 90 or not -180 <= lng <= 180:
            raise ValueError("GPS coordinates out of range")
        return {"lat": lat, "lng": lng, **{k: v for k, v in value.items() if k not in {"lat", "lng"}}}
    if signal_id == "camera" or looks_like_camera:
        if not isinstance(value, dict) or "url" not in value:
            raise ValueError("Camera value requires url")
        return value
    return {"raw": value}


def ingest(db: Session, tenant_id: str, payload: TelemetryIngestRequest) -> Telemetry:
    device = db.get(Device, payload.device_id)
    if not device or device.tenant_id != tenant_id or not device.is_active:
        raise ValueError("Device not found")
    if not verify_secret(payload.token, device.secret_hash):
        raise ValueError("Invalid device token")
    db.execute(update(Tenant).where(Tenant.id == tenant_id).values(plan_code=Tenant.plan_code))
    if payload.message_id:
        existing = db.scalar(
            select(Telemetry).where(
                Telemetry.tenant_id == tenant_id,
                Telemetry.device_id == device.id,
                Telemetry.signal_id == payload.signal_id,
                Telemetry.message_id == payload.message_id,
            )
        )
        if existing:
            device.is_online = True
            device.last_seen_at = datetime.now(UTC)
            db.commit()
            db.refresh(existing)
            return existing
    normalized = normalize_value(payload.signal_id, payload.value)
    reserve_telemetry_message(db, tenant_id)
    record = Telemetry(tenant_id=tenant_id, project_id=device.project_id, device_id=device.id, signal_id=payload.signal_id, value=normalized, unit=payload.unit, message_id=payload.message_id, observed_at=payload.ts or datetime.now(UTC))
    device.is_online = True
    device.last_seen_at = datetime.now(UTC)
    db.add(record)
    evaluate_alerts(db, tenant_id, device.id, payload.signal_id, payload.value)
    evaluate_template_alerts(db, device, payload.signal_id, payload.value)
    db.commit()
    db.refresh(record)
    return record


_COMPARISONS = {">": operator.gt, ">=": operator.ge, "<": operator.lt, "<=": operator.le, "==": operator.eq}


def evaluate_template_alerts(db: Session, device: Device, signal_id: str, value: Any) -> None:
    template = db.scalar(select(DeviceTemplateRecord).join(Project, Project.id == DeviceTemplateRecord.project_id).where(DeviceTemplateRecord.tenant_id == device.tenant_id, DeviceTemplateRecord.project_id == device.project_id, Project.is_active))
    if not template or not template.notifications:
        return
    signal_records = {signal["id"] for signal in template.signals if signal.get("signal_id") == signal_id}
    now = datetime.now(UTC)
    for rule in template.notifications:
        if not rule.get("runtime_enabled") or rule.get("signalRecordId") not in signal_records or rule.get("deviceId") not in (None, device.id):
            continue
        key = (template.id, rule["id"], device.id)
        state = db.get(TemplateAlertState, key)
        if not state:
            state = TemplateAlertState(template_id=key[0], rule_id=key[1], device_id=key[2], revision=template.revision, last_value={})
            db.add(state)
        elif state.revision != template.revision:
            state.revision, state.last_value, state.triggered_at = template.revision, {}, None
            state.delivery_status = None
        prior = state.last_value or {}
        state.last_value = {"value": value}
        state.evaluated_at = now
        operation = rule["operator"]
        threshold = rule.get("threshold")
        if operation == "changes":
            matched = "value" in prior and value != prior["value"]
        elif operation in _COMPARISONS and type(value) in (int, float) and threshold is not None:
            matched = _COMPARISONS[operation](value, threshold)
        else:
            state.status = "invalid_reading_or_threshold"
            continue
        if not matched:
            state.status = "not_matched"
            continue
        if state.triggered_at and state.triggered_at.replace(tzinfo=UTC) + timedelta(minutes=rule["cooldownMinutes"]) > now:
            state.status = "cooldown"
            continue
        user = db.scalar(select(User).where(User.tenant_id == device.tenant_id, User.is_active).order_by(User.created_at, User.id).limit(1))
        if not user:
            state.status = "no_recipient"
            state.delivery_status = state.status
            continue
        state.triggered_at = now
        title = rule["name"]
        body = f"{device.name} · {signal_id}: {value}"
        channel = rule["channel"]
        notice = None
        if channel in {"push", "in_app"}:
            notice = Notification(tenant_id=device.tenant_id, user_id=user.id, title=title, body=body)
            db.add(notice)
            db.flush()
        if channel == "in_app":
            state.status = "in_app_sent"
        elif channel == "email" and not user.email_verified_at:
            state.status = "email_not_verified"
        else:
            db.add(TemplateAlertDelivery(template_id=template.id, rule_id=rule["id"], device_id=device.id, revision=template.revision, tenant_id=device.tenant_id, user_id=user.id, notification_id=notice.id if notice else None, channel=channel, title=title, body=body, triggered_at=now))
            state.status = "delivery_queued"
        state.delivery_status = state.status


def latest_for_project(db: Session, tenant_id: str, project_id: str) -> list[Telemetry]:
    rows = db.scalars(select(Telemetry).where(Telemetry.tenant_id == tenant_id, Telemetry.project_id == project_id).order_by(desc(Telemetry.server_at)).limit(200)).all()
    latest: dict[tuple[str, str], Telemetry] = {}
    for row in rows:
        latest.setdefault((row.device_id, row.signal_id), row)
    return list(latest.values())


def evaluate_alerts(db: Session, tenant_id: str, device_id: str, signal_id: str, raw_value: Any) -> None:
    if not isinstance(raw_value, int | float):
        return
    user = db.scalar(select(User).where(User.tenant_id == tenant_id, User.is_active))
    if not user:
        return
    rules = db.scalars(select(AlertRule).where(AlertRule.tenant_id == tenant_id, AlertRule.device_id == device_id, AlertRule.signal_id == signal_id, AlertRule.is_active)).all()
    now = datetime.now(UTC)
    for rule in rules:
        hit = {">": raw_value > rule.threshold, ">=": raw_value >= rule.threshold, "<": raw_value < rule.threshold, "<=": raw_value <= rule.threshold, "==": raw_value == rule.threshold}[rule.operator]
        if not hit:
            continue
        if rule.last_triggered_at and rule.last_triggered_at.replace(tzinfo=UTC) + timedelta(seconds=rule.cooldown_seconds) > now:
            continue
        notification = Notification(tenant_id=tenant_id, user_id=user.id, title="Alert triggered", body=f"{signal_id} is {raw_value} {rule.operator} {rule.threshold}")
        db.add(notification)
        db.flush()
        deliver_notification_pushes(db, notification)
        rule.last_triggered_at = now
