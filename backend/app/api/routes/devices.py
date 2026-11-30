from datetime import UTC, datetime
import re
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import hash_secret, issue_device_secret
from app.models.domain import CommandIntent, CommandLog, Device, Project, Telemetry, User
from app.schemas.api import CommandRequest, DeviceCreate, DeviceResponse, DeviceUpdate, StatusResponse
from app.services.mqtt import command_topic, publish_command, telemetry_topic
from app.services.command_policy import authorize_target, enrolled_targets
from app.services.command_queue import enqueue
from app.services.plans import PlanLimitError, assert_can_create_device

router = APIRouter(prefix="/devices", tags=["devices"])


def _device_response(device: Device, token: str | None = None) -> DeviceResponse:
    reliable = device.id in enrolled_targets(get_settings())
    topic = f"spark/v1/{device.tenant_id}/{device.id}/command_v2/{{signal_id}}" if reliable else command_topic(device.tenant_id, device.id, "{signal_id}")
    return DeviceResponse(id=device.id, project_id=device.project_id, name=device.name, board=device.board, is_online=device.is_online, last_seen_at=device.last_seen_at, token=token, telemetry_topic=telemetry_topic(device.tenant_id, device.id, "{signal_id}"), command_topic=topic, command_delivery="reliable" if reliable else "legacy")


@router.get("", response_model=list[DeviceResponse])
def list_devices(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [_device_response(device) for device in db.scalars(select(Device).where(Device.tenant_id == user.tenant_id, Device.is_active)).all()]


@router.post("", response_model=DeviceResponse, status_code=201)
def create_device(payload: DeviceCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.get(Project, payload.project_id)
    if not project or project.tenant_id != user.tenant_id or not project.is_active:
        raise HTTPException(status_code=404, detail="Project not found")
    try:
        assert_can_create_device(db, user.tenant_id)
    except PlanLimitError as exc:
        raise HTTPException(status_code=409, detail={"code": exc.code, "message": str(exc)}) from exc
    token = issue_device_secret()
    device = Device(tenant_id=user.tenant_id, project_id=payload.project_id, name=payload.name, board=payload.board, secret_hash=hash_secret(token))
    db.add(device)
    db.commit()
    db.refresh(device)
    return _device_response(device, token)


def _tenant_device(device_id: str, user: User, db: Session) -> Device:
    device = db.get(Device, device_id)
    if not device or device.tenant_id != user.tenant_id or not device.is_active:
        raise HTTPException(status_code=404, detail="Device not found")
    return device


@router.put("/{device_id}", response_model=DeviceResponse)
def update_device(device_id: str, payload: DeviceUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = _tenant_device(device_id, user, db)
    project = db.get(Project, payload.project_id)
    if not project or project.tenant_id != user.tenant_id or not project.is_active:
        raise HTTPException(status_code=404, detail="Project not found")
    device.project_id = payload.project_id
    device.name = payload.name
    device.board = payload.board
    db.commit()
    db.refresh(device)
    return _device_response(device)


@router.delete("/{device_id}", response_model=StatusResponse)
def delete_device(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = _tenant_device(device_id, user, db)
    device.is_active = False
    device.is_online = False
    db.commit()
    return StatusResponse(message="Device archived")


@router.post("/{device_id}/regenerate-token", response_model=DeviceResponse)
def regenerate_token(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = _tenant_device(device_id, user, db)
    token = issue_device_secret()
    device.secret_hash = hash_secret(token)
    db.commit()
    return _device_response(device, token)


@router.post("/{device_id}/commands", status_code=202)
def send_command(device_id: str, payload: CommandRequest, user: User = Depends(current_user), db: Session = Depends(get_db), track_ack: bool = False,
                 idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None):
    device = db.get(Device, device_id)
    if not device or device.tenant_id != user.tenant_id or not device.is_active:
        raise HTTPException(status_code=404, detail="Device not found")
    settings = get_settings()
    if device.id in enrolled_targets(settings):
        if not idempotency_key or not re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", idempotency_key):
            raise HTTPException(status_code=400, detail="Reliable commands require a valid Idempotency-Key")
        try:
            authorize_target(db, settings, tenant_id=user.tenant_id, project_id=device.project_id,
                             device_id=device.id, signal_id=payload.signal_id, value=payload.value)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        try:
            row = enqueue(db, tenant_id=user.tenant_id, project_id=device.project_id, device_id=device.id,
                          signal_id=payload.signal_id, value=payload.value, request_key=idempotency_key,
                          actor_id=user.id)
            db.commit()
        except ValueError as exc:
            db.rollback()
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return {"command_id": row.id, "status": row.status,
                "topic": f"spark/v1/{row.tenant_id}/{row.device_id}/command_v2/{row.signal_id}",
                "delivery": "reliable"}
    command_id = uuid4().hex if track_ack else None
    tracked_log = None
    if command_id:
        tracked_log = CommandLog(id=command_id, tenant_id=user.tenant_id, device_id=device_id, signal_id=payload.signal_id, value={"raw": payload.value, "command_id": command_id}, status="publishing")
        db.add(tracked_log)
        db.commit()
    try:
        if command_id:
            publish_command(user.tenant_id, device_id, payload.signal_id, payload.value, command_id=command_id)
        else:
            publish_command(user.tenant_id, device_id, payload.signal_id, payload.value)
        status = "published"
    except Exception:
        status = "failed"
    now = datetime.now(UTC)
    if tracked_log:
        tracked_log.status = status
    else:
        db.add(CommandLog(tenant_id=user.tenant_id, device_id=device_id, signal_id=payload.signal_id, value={"raw": payload.value}, status=status, created_at=now))
        if status == "published":
            db.add(Telemetry(
            tenant_id=user.tenant_id,
            project_id=device.project_id,
            device_id=device_id,
            signal_id=payload.signal_id,
            value={"raw": payload.value, "origin": "dashboard_command"},
            unit=None,
            observed_at=now,
            server_at=now,
            ))
    db.commit()
    return {"status": status, "topic": command_topic(user.tenant_id, device_id, payload.signal_id), **({"command_id": command_id} if command_id else {})}


@router.get("/{device_id}/command-logs")
def command_logs(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = db.get(Device, device_id)
    if not device or device.tenant_id != user.tenant_id:
        raise HTTPException(status_code=404, detail="Device not found")
    logs = db.scalars(
        select(CommandLog)
        .where(CommandLog.tenant_id == user.tenant_id, CommandLog.device_id == device_id)
        .order_by(CommandLog.created_at.desc())
        .limit(40)
    ).all()
    entries = [
        {
            "id": item.id,
            "device_id": item.device_id,
            "signal_id": item.signal_id,
            "value": item.value.get("raw", item.value) if isinstance(item.value, dict) else item.value,
            "status": item.status,
            **({"command_id": item.value["command_id"]} if isinstance(item.value, dict) and isinstance(item.value.get("command_id"), str) else {}),
            "created_at": item.created_at,
        }
        for item in logs
    ]
    intents = db.scalars(select(CommandIntent).where(
        CommandIntent.tenant_id == user.tenant_id, CommandIntent.device_id == device_id
    ).order_by(CommandIntent.created_at.desc()).limit(40)).all()
    entries.extend({"id": item.id, "command_id": item.id, "device_id": item.device_id,
                    "signal_id": item.signal_id, "value": item.value, "status": item.status,
                    "delivery": "reliable", "created_at": item.created_at, "expires_at": item.expires_at}
                   for item in intents)
    return sorted(entries, key=lambda entry: entry["created_at"].isoformat(), reverse=True)[:40]
