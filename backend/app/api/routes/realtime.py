import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import active_session_user
from app.core.config import get_settings
from app.core.database import SessionLocal
from app.core.security import decode_access_token
from app.models.domain import Project
from app.services.realtime import hub

router = APIRouter(prefix="/realtime", tags=["realtime"])


def realtime_subscription_scope(token: str, project_id: str, db: Session) -> tuple[str, str]:
    try:
        payload = decode_access_token(token)
    except ValueError as exc:
        raise ValueError("Invalid realtime token") from exc
    user = active_session_user(payload, db)
    project = db.scalar(select(Project).where(Project.id == project_id, Project.tenant_id == user.tenant_id, Project.is_active))
    if not project:
        raise ValueError("Project not found for realtime subscription")
    return user.tenant_id, project.id


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, project_id: str):
    offered = websocket.scope.get("subprotocols", [])
    token = next((protocol[5:] for protocol in offered if protocol.startswith("auth.")), "")
    origin = websocket.headers.get("origin")
    settings = get_settings()
    origins = {*settings.cors_origin_list, settings.app_public_url.rstrip("/")}
    if settings.environment.lower() in {"local", "development", "test"}:
        origins.update({"http://localhost", "http://localhost:5173", "http://127.0.0.1", "http://127.0.0.1:5173"})
    if not token or "heshiot.v1" not in offered or (origin and origin not in origins):
        await websocket.close(code=4401)
        return
    try:
        with SessionLocal() as db:
            tenant_id, scoped_project_id = realtime_subscription_scope(token, project_id, db)
    except ValueError:
        await websocket.close(code=4401)
        return
    await hub.connect(tenant_id, websocket, scoped_project_id, subprotocol="heshiot.v1")
    try:
        while True:
            try:
                await asyncio.wait_for(websocket.receive_text(), timeout=15)
            except TimeoutError:
                pass
            with SessionLocal() as db:
                realtime_subscription_scope(token, project_id, db)
    except WebSocketDisconnect:
        pass
    except ValueError:
        await websocket.close(code=4401)
    finally:
        await hub.disconnect(tenant_id, websocket, scoped_project_id)
