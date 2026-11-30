from datetime import UTC

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import decode_access_token
from app.models.domain import PasswordResetToken, User


def active_session_user(payload: dict, db: Session) -> User:
    user = db.get(User, payload["sub"])
    if not user or not user.is_active or user.tenant_id != payload["tenant_id"]:
        raise ValueError("Invalid user")
    reset = db.scalar(select(func.max(PasswordResetToken.used_at)).where(PasswordResetToken.user_id == user.id))
    issued_at = payload.get("iat")
    if reset and (not isinstance(issued_at, (int, float)) or issued_at <= reset.replace(tzinfo=UTC).timestamp()):
        raise ValueError("Session revoked")
    return user


def current_user(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> User:
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing bearer token")
    try:
        payload = decode_access_token(authorization.removeprefix("Bearer ").strip())
        return active_session_user(payload, db)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
