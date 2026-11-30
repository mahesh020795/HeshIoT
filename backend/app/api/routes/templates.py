from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import current_user
from app.core.database import get_db
from app.models.domain import Dashboard, Device, DeviceTemplateRecord, Project, TemplateAlertState, User
from app.schemas.api import StatusResponse, TemplateStudioResponse, TemplateStudioUpdate
from app.services.plans import PlanLimitError, assert_automation_capacity

router = APIRouter(prefix="/templates", tags=["templates"])


def _check_rule_capacity(db: Session, user: User, payload: TemplateStudioUpdate) -> None:
    ids = {rule.deviceId for rule in payload.notifications if rule.deviceId}
    if ids:
        valid = set(db.scalars(select(Device.id).where(Device.id.in_(ids), Device.tenant_id == user.tenant_id, Device.project_id == payload.dashboard.project_id, Device.is_active)))
        if valid != ids:
            raise HTTPException(status_code=422, detail="Alert device must be active in this project")
    try:
        assert_automation_capacity(db, user.tenant_id, len(payload.notifications), payload.dashboard.project_id)
    except PlanLimitError as exc:
        raise HTTPException(status_code=409, detail={"code": exc.code, "message": str(exc)}) from exc


def template_payload(template: DeviceTemplateRecord, dashboard: Dashboard) -> dict:
    return {
        "id": template.id,
        "name": template.name,
        "board": template.board,
        "description": template.description,
        "revision": template.revision,
        "signals": template.signals,
        "notifications": template.notifications,
        "dashboard": {
            "id": dashboard.id,
            "project_id": dashboard.project_id,
            "name": dashboard.name,
            "revision": dashboard.revision,
            "widgets": dashboard.widgets,
        },
    }


def _tenant_dashboard(db: Session, tenant_id: str, dashboard_id: str, project_id: str) -> Dashboard:
    dashboard = db.get(Dashboard, dashboard_id)
    if not dashboard or dashboard.tenant_id != tenant_id or dashboard.project_id != project_id:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    return dashboard


def _tenant_project(db: Session, tenant_id: str, project_id: str) -> Project:
    project = db.get(Project, project_id)
    if not project or project.tenant_id != tenant_id or not project.is_active:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _get_tenant_template(db: Session, tenant_id: str, template_id: str) -> tuple[DeviceTemplateRecord, Dashboard]:
    template = db.get(DeviceTemplateRecord, template_id)
    if not template or template.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Template not found")
    dashboard = db.get(Dashboard, template.dashboard_id)
    if not dashboard or dashboard.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Template dashboard not found")
    return template, dashboard


@router.get("", response_model=list[TemplateStudioResponse])
def list_templates(user: User = Depends(current_user), db: Session = Depends(get_db)):
    active_project_ids = set(db.scalars(select(Project.id).where(Project.tenant_id == user.tenant_id, Project.is_active)).all())
    templates = db.scalars(
        select(DeviceTemplateRecord)
        .where(DeviceTemplateRecord.tenant_id == user.tenant_id)
        .order_by(DeviceTemplateRecord.created_at.asc())
    ).all()
    dashboards = {
        dashboard.id: dashboard
        for dashboard in db.scalars(select(Dashboard).where(Dashboard.tenant_id == user.tenant_id)).all()
    }
    return [template_payload(template, dashboards[template.dashboard_id]) for template in templates if template.dashboard_id in dashboards and template.project_id in active_project_ids]


@router.get("/{template_id}", response_model=TemplateStudioResponse)
def get_template(template_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    template, dashboard = _get_tenant_template(db, user.tenant_id, template_id)
    return template_payload(template, dashboard)


@router.get("/{template_id}/alert-status")
def get_alert_status(template_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    template, _ = _get_tenant_template(db, user.tenant_id, template_id)
    rows = db.scalars(select(TemplateAlertState).join(Device, Device.id == TemplateAlertState.device_id).where(TemplateAlertState.template_id == template.id, TemplateAlertState.revision == template.revision, Device.tenant_id == user.tenant_id, Device.is_active)).all()
    return [{"rule_id": row.rule_id, "device_id": row.device_id, "status": row.status, "delivery_status": row.delivery_status, "evaluated_at": row.evaluated_at.replace(tzinfo=UTC), "triggered_at": row.triggered_at.replace(tzinfo=UTC) if row.triggered_at else None} for row in rows]


@router.post("", response_model=TemplateStudioResponse, status_code=201)
def create_template(payload: TemplateStudioUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _tenant_project(db, user.tenant_id, payload.dashboard.project_id)
    dashboard = _tenant_dashboard(db, user.tenant_id, payload.dashboard.id, payload.dashboard.project_id)
    existing = db.scalar(
        select(DeviceTemplateRecord).where(
            DeviceTemplateRecord.tenant_id == user.tenant_id,
            DeviceTemplateRecord.project_id == payload.dashboard.project_id,
        )
    )
    if existing:
        raise HTTPException(
            status_code=409,
            detail={"code": "template_project_exists", "message": "Current plan allows one template per project"},
        )
    if payload.dashboard.revision != dashboard.revision:
        raise HTTPException(
            status_code=409,
            detail={"code": "stale_dashboard_revision", "message": "Dashboard was updated elsewhere. Refresh before saving again."},
        )

    _check_rule_capacity(db, user, payload)
    template = DeviceTemplateRecord(
        tenant_id=user.tenant_id,
        project_id=payload.dashboard.project_id,
        dashboard_id=dashboard.id,
        name=payload.name,
        board=payload.board,
        description=payload.description,
        revision=1,
        signals=[stream.model_dump(exclude_none=True) for stream in payload.signals],
        notifications=[{**rule.model_dump(exclude_none=True), "runtime_enabled": True} for rule in payload.notifications],
    )
    dashboard.name = payload.dashboard.name
    dashboard.widgets = payload.dashboard.widgets
    dashboard.updated_at = datetime.now(UTC)
    db.add(template)
    db.commit()
    db.refresh(template)
    db.refresh(dashboard)
    return template_payload(template, dashboard)


@router.put("/{template_id}", response_model=TemplateStudioResponse)
def update_template(template_id: str, payload: TemplateStudioUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    template, dashboard = _get_tenant_template(db, user.tenant_id, template_id)
    if payload.revision != template.revision:
        raise HTTPException(
            status_code=409,
            detail={"code": "stale_template_revision", "message": "Template was updated elsewhere. Refresh before saving again."},
        )
    if payload.dashboard.id != dashboard.id or payload.dashboard.project_id != template.project_id:
        raise HTTPException(status_code=400, detail="Dashboard does not belong to this template")
    if payload.dashboard.revision != dashboard.revision:
        raise HTTPException(
            status_code=409,
            detail={"code": "stale_dashboard_revision", "message": "Dashboard was updated elsewhere. Refresh before saving again."},
        )

    _check_rule_capacity(db, user, payload)
    template.name = payload.name
    template.board = payload.board
    template.description = payload.description
    template.signals = [stream.model_dump(exclude_none=True) for stream in payload.signals]
    template.notifications = [{**rule.model_dump(exclude_none=True), "runtime_enabled": True} for rule in payload.notifications]
    template.revision += 1
    template.updated_at = datetime.now(UTC)

    dashboard.name = payload.dashboard.name
    dashboard.widgets = payload.dashboard.widgets
    dashboard.revision += 1
    dashboard.updated_at = datetime.now(UTC)
    db.commit()
    db.refresh(template)
    db.refresh(dashboard)
    return template_payload(template, dashboard)


@router.delete("/{template_id}", response_model=StatusResponse)
def delete_template(template_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    template, _dashboard = _get_tenant_template(db, user.tenant_id, template_id)
    db.delete(template)
    db.commit()
    return StatusResponse(message="Template deleted")
