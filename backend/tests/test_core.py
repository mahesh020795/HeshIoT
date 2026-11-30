from app.services.mqtt import command_topic, parse_topic, telemetry_topic
from app.services.mqtt_bridge import build_ack_log_payload, build_ingest_request, is_successful_connect, telemetry_event_payload
from app.services.telemetry import evaluate_alerts, ingest, normalize_value
from app.services.schedules import due_occurrence_key, run_due_schedules_once
from app.services.demo_live import build_board_test_payload, build_demo_command_response, build_history_csv, history_row_payload
from app.services.plans import usage
from app.schemas.api import CommandRequest, EmailVerificationConfirmRequest, OnboardingUpdate, PasswordResetConfirmRequest, PasswordResetRequest, RegisterRequest, ScheduleCreate, TelemetryIngestRequest, TemplateStudioUpdate
from app.core.database import Base, ensure_runtime_indexes, make_engine
from app.core.security import create_access_token, hash_secret, verify_secret
from app.models.domain import AlertRule, CommandLog, Dashboard, Device, DeviceTemplateRecord, EmailVerificationToken, Notification, OnboardingState, PasswordResetToken, Project, RefreshToken, Schedule, Telemetry, Tenant, User
from app.api.routes.auth import confirm_email_verification, confirm_password_reset, me, register, request_password_reset, resend_email_verification
from app.api.routes.onboarding import update_onboarding
from app.api.routes.templates import create_template, list_templates, update_template
from app.api.routes.devices import command_logs, send_command
from app.api.routes.schedules import delete_schedule
from app.api.routes.notifications import mark_notification_read
from app.api.routes.realtime import realtime_subscription_scope
from app.api.routes.telemetry import history_csv
from app.core.config import get_settings
from app.main import app as fastapi_app
from app.services.email import EmailMessage, build_password_reset_email, build_verification_email, send_email
from sqlalchemy.orm import sessionmaker
from sqlalchemy import select, text
from datetime import UTC, datetime
from pathlib import Path
import pytest


ROOT = Path(__file__).resolve().parents[2]


def memory_session():
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    return Session()


def test_openapi_title_uses_hesh_iot_product_name():
    assert fastapi_app.openapi()["info"]["title"] == "HeshIoT API"


def test_register_creates_unverified_user_email_token_and_onboarding_state():
    db = memory_session()
    response = register(RegisterRequest(
        tenant_name="Acme Farm",
        full_name="Acme Owner",
        email="owner@acme.test",
        password="SparkDemo123!",
    ), db)
    assert response.access_token

    user = db.scalar(select(User).where(User.email == "owner@acme.test"))
    assert user is not None
    assert user.email_verified_at is None

    token = db.scalar(select(EmailVerificationToken).where(EmailVerificationToken.user_id == user.id))
    assert token is not None
    assert token.used_at is None
    assert len(token.token_hash) == 64

    state = db.scalar(select(OnboardingState).where(OnboardingState.user_id == user.id))
    assert state is not None
    assert state.current_step == "verify_email"
    assert state.completed_steps == []
    assert state.demo_viewed is False
    assert state.first_project_id is None


def test_email_verification_confirms_user_and_advances_onboarding(monkeypatch):
    monkeypatch.setattr(get_settings(), "expose_dev_email_tokens", True)
    db = memory_session()
    register_response = register(RegisterRequest(
        tenant_name="Acme Farm",
        full_name="Acme Owner",
        email="verify@acme.test",
        password="SparkDemo123!",
    ), db)
    user = db.scalar(select(User).where(User.email == "verify@acme.test"))
    resend_response = resend_email_verification(user=user, db=db)

    assert resend_response.verification_token
    confirm_response = confirm_email_verification(EmailVerificationConfirmRequest(token=resend_response.verification_token), db=db)
    assert confirm_response.status == "ok"

    db.refresh(user)
    state = db.scalar(select(OnboardingState).where(OnboardingState.user_id == user.id))
    assert user.email_verified_at is not None
    assert state.current_step == "starter_workspace"
    assert "verify_email" in state.completed_steps

    me_response = me(user=user, db=db)
    assert me_response.email_verified is True
    assert me_response.onboarding_step == "starter_workspace"
    assert register_response.access_token


def test_onboarding_state_can_mark_demo_viewed_and_first_project(monkeypatch):
    monkeypatch.setattr(get_settings(), "expose_dev_email_tokens", True)
    db = memory_session()
    register(RegisterRequest(
        tenant_name="Lab",
        full_name="Lab Owner",
        email="lab@example.test",
        password="SparkDemo123!",
    ), db)
    user = db.scalar(select(User).where(User.email == "lab@example.test"))
    confirm = resend_email_verification(user=user, db=db)
    confirm_email_verification(EmailVerificationConfirmRequest(token=confirm.verification_token), db=db)

    updated = update_onboarding(OnboardingUpdate(
        current_step="project",
        completed_steps=["verify_email", "starter_workspace"],
        demo_viewed=True,
        first_project_id="project-123",
    ), user=user, db=db)

    assert updated.current_step == "project"
    assert updated.demo_viewed is True
    assert updated.first_project_id == "project-123"


def test_auth_email_validation_allows_test_domains_but_rejects_bad_syntax():
    assert RegisterRequest(
        tenant_name="Acme Farm",
        full_name="Acme Owner",
        email="owner@acme.test",
        password="SparkDemo123!",
    ).email == "owner@acme.test"

    invalid_emails = [
        "a b@example.com",
        "foo@@bar.com",
        "foo@.com",
        "foo@bar.",
        "foo@bar..com",
        "foo@-bar.com",
    ]
    for email in invalid_emails:
        with pytest.raises(ValueError):
            RegisterRequest(
                tenant_name="Acme Farm",
                full_name="Acme Owner",
                email=email,
                password="SparkDemo123!",
            )


def test_runtime_upgrade_adds_email_verified_column_to_existing_sqlite_users_table():
    engine = make_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(text("create table telemetry (tenant_id varchar, device_id varchar, channel varchar, message_id varchar)"))
        connection.execute(text("create table users (id varchar primary key, tenant_id varchar, email varchar)"))

    ensure_runtime_indexes(engine)

    with engine.begin() as connection:
        columns = [row[1] for row in connection.execute(text("pragma table_info(users)")).fetchall()]

    assert "email_verified_at" in columns


def test_topic_helpers_create_spark_namespace():
    assert telemetry_topic("tenant-1", "device-1", "temperature") == "spark/v1/tenant-1/device-1/telemetry/temperature"


def test_new_workspace_gets_the_competitive_free_plan(monkeypatch):
    monkeypatch.setattr("app.api.routes.auth.send_email", lambda message: {"status": "sent"})
    db = memory_session()
    register(RegisterRequest(email="free@example.com", password="strongpassword123", full_name="Free Builder", tenant_name="Free Lab"), db)
    tenant = db.scalar(select(Tenant).where(Tenant.name == "Free Lab"))
    summary = usage(db, tenant.id)
    assert (summary["plan_code"], summary["max_devices"], summary["message_quota_monthly"], summary["automation_limit"], summary["retention_days"]) == ("free", 5, 200_000, 5, 7)


def test_free_workspace_cannot_create_a_sixth_active_schedule():
    from app.api.routes.schedules import create_schedule
    from fastapi import HTTPException

    db = memory_session()
    tenant = Tenant(id="free-tenant", name="Free", plan_code="free")
    user = User(id="owner", tenant_id=tenant.id, email="owner@example.com", full_name="Owner", password_hash="unused")
    project = Project(id="garden", tenant_id=tenant.id, name="Garden")
    device = Device(id="node", tenant_id=tenant.id, project_id=project.id, name="Node", secret_hash="unused")
    db.add_all([tenant, user, project, device])
    db.commit()
    payload = ScheduleCreate(project_id=project.id, device_id=device.id, signal_id="S0", value=True, time_of_day="09:00")
    for _ in range(5):
        create_schedule(payload, user, db)
    with pytest.raises(HTTPException) as error:
        create_schedule(payload, user, db)
    assert error.value.detail["code"] == "plan_automation_limit"


def test_monthly_telemetry_limit_rejects_new_reading_but_allows_retry(monkeypatch):
    from dataclasses import replace
    from app.services.plans import PLAN_CATALOG

    monkeypatch.setitem(PLAN_CATALOG, "free", replace(PLAN_CATALOG["free"], message_quota_monthly=1))
    db, user, project, _ = template_route_db()
    db.get(Tenant, user.tenant_id).plan_code = "free"
    device = Device(id="quota-node", tenant_id=user.tenant_id, project_id=project.id, name="Node", secret_hash=hash_secret("test-board-token"))
    db.add(device)
    db.commit()
    def message(message_id):
        return TelemetryIngestRequest(device_id=device.id, token="test-board-token", signal_id="S0", value=21, message_id=message_id)
    first = ingest(db, user.tenant_id, message("first"))
    assert ingest(db, user.tenant_id, message("first")).id == first.id
    db.delete(first)
    db.commit()
    with pytest.raises(ValueError, match="monthly telemetry limit"):
        ingest(db, user.tenant_id, message("second"))


def test_retention_uses_the_workspace_plan(monkeypatch):
    from datetime import timedelta
    from app.worker import main as worker

    db, user, project, _ = template_route_db()
    db.get(Tenant, user.tenant_id).plan_code = "free"
    device = Device(id="retention-node", tenant_id=user.tenant_id, project_id=project.id, name="Node", secret_hash="unused")
    db.add(device)
    db.add(Telemetry(tenant_id=user.tenant_id, project_id=project.id, device_id=device.id, signal_id="S0", value={"raw": 1}, observed_at=datetime.now(UTC) - timedelta(days=8)))
    db.commit()
    monkeypatch.setattr(worker, "SessionLocal", lambda: db)
    assert worker.retention_once() == 1


def test_register_creates_free_tenant_user_refresh_token_and_welcome_notification():
    db = memory_session()

    response = register(
        RegisterRequest(
            tenant_name="Rectronx Lab",
            full_name="Mahesh Rajagopal",
            email="MAHESH@EXAMPLE.COM",
            password="SparkDemo123!",
        ),
        db,
    )

    tenant = db.scalar(select(Tenant).where(Tenant.name == "Rectronx Lab"))
    assert tenant is not None
    assert tenant.plan_code == "free"
    user = db.scalar(select(User).where(User.email == "mahesh@example.com"))
    assert user is not None
    assert user.tenant_id == tenant.id
    assert user.full_name == "Mahesh Rajagopal"
    assert user.password_hash != "SparkDemo123!"
    assert response.access_token
    assert response.refresh_token
    assert db.scalar(select(RefreshToken).where(RefreshToken.user_id == user.id)) is not None
    notification = db.scalar(select(Notification).where(Notification.tenant_id == tenant.id, Notification.user_id == user.id))
    assert notification is not None
    assert notification.title == "Welcome to HeshIoT"
    assert "HeshIoT workspace is ready" in notification.body


def test_usage_returns_free_plus_pro_enterprise_plan_metadata_and_legacy_starter_mapping():
    db = memory_session()
    tenants = [
        Tenant(id="tenant-free", name="Free Lab", plan_code="free"),
        Tenant(id="tenant-plus", name="Plus Lab", plan_code="plus"),
        Tenant(id="tenant-pro", name="Pro Lab", plan_code="pro"),
        Tenant(id="tenant-max", name="Max Lab", plan_code="max"),
        Tenant(id="tenant-enterprise", name="Enterprise Lab", plan_code="enterprise"),
        Tenant(id="tenant-starter", name="Starter Legacy Lab", plan_code="starter"),
    ]
    db.add_all(tenants)
    db.commit()

    free_usage = usage(db, "tenant-free")
    plus_usage = usage(db, "tenant-plus")
    pro_usage = usage(db, "tenant-pro")
    max_usage = usage(db, "tenant-max")
    enterprise_usage = usage(db, "tenant-enterprise")
    starter_usage = usage(db, "tenant-starter")

    assert free_usage["plan_code"] == "free"
    assert free_usage["plan_name"] == "Free"
    assert free_usage["monthly_price_rm"] == 0
    assert free_usage["max_projects"] == 1
    assert free_usage["max_devices"] == 5
    assert free_usage["message_quota_monthly"] == 200_000
    assert free_usage["automation_limit"] == 5
    assert free_usage["retention_days"] == 7
    assert plus_usage["plan_code"] == "plus"
    assert plus_usage["plan_name"] == "Plus"
    assert plus_usage["monthly_price_rm"] == 25
    assert plus_usage["max_projects"] == 3
    assert plus_usage["max_devices"] == 3
    assert plus_usage["message_quota_monthly"] == 1_000_000
    assert plus_usage["automation_limit"] == 5
    assert pro_usage["plan_code"] == "pro"
    assert pro_usage["monthly_price_rm"] == 49
    assert pro_usage["max_projects"] > plus_usage["max_projects"]
    assert pro_usage["message_quota_monthly"] == 10_000_000
    assert pro_usage["automation_limit"] == 20
    assert max_usage["plan_code"] == "max"
    assert max_usage["plan_name"] == "Max"
    assert max_usage["monthly_price_rm"] == 99
    assert max_usage["max_users"] == 10
    assert max_usage["max_projects"] == 30
    assert max_usage["max_devices"] == 30
    assert max_usage["message_quota_monthly"] == 50_000_000
    assert max_usage["automation_limit"] == 100
    assert max_usage["retention_days"] == 365
    assert enterprise_usage["plan_code"] == "enterprise"
    assert enterprise_usage["monthly_price_rm"] is None
    assert enterprise_usage["message_quota_monthly"] is None
    assert enterprise_usage["automation_limit"] is None
    assert starter_usage["plan_code"] == "plus"
    assert starter_usage["plan_name"] == "Plus"


def test_register_rejects_duplicate_email_without_creating_extra_tenant():
    db = memory_session()
    payload = RegisterRequest(
        tenant_name="First Lab",
        full_name="First User",
        email="customer@example.com",
        password="SparkDemo123!",
    )
    register(payload, db)

    try:
        register(
            RegisterRequest(
                tenant_name="Duplicate Lab",
                full_name="Second User",
                email="CUSTOMER@example.com",
                password="SparkDemo123!",
            ),
            db,
        )
    except Exception as exc:
        assert getattr(exc, "status_code") == 409
        assert exc.detail["code"] == "duplicate_email"
    else:
        raise AssertionError("expected duplicate signup email to fail")

    assert db.query(Tenant).count() == 1
    assert db.query(User).count() == 1


def test_password_reset_request_creates_hashed_one_time_token_and_notification(monkeypatch):
    monkeypatch.setattr(get_settings(), "expose_dev_email_tokens", True)
    db = memory_session()
    register(
        RegisterRequest(
            tenant_name="Reset Lab",
            full_name="Reset User",
            email="reset@example.com",
            password="SparkDemo123!",
        ),
        db,
    )

    response = request_password_reset(PasswordResetRequest(email="RESET@example.com"), db)

    user = db.scalar(select(User).where(User.email == "reset@example.com"))
    token_record = db.scalar(select(PasswordResetToken).where(PasswordResetToken.user_id == user.id))
    assert response.status == "ok"
    assert response.reset_token is not None
    assert token_record is not None
    assert token_record.token_hash != response.reset_token
    assert token_record.used_at is None
    notification = db.scalar(select(Notification).where(Notification.user_id == user.id, Notification.title == "Password reset requested"))
    assert notification is not None
    assert "reset link" in notification.body


def test_production_auth_token_responses_do_not_expose_email_tokens(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("EXPOSE_DEV_EMAIL_TOKENS", "false")
    get_settings.cache_clear()
    db = memory_session()

    register_response = register(
        RegisterRequest(
            tenant_name="Production Lab",
            full_name="Production User",
            email="prod@example.com",
            password="SparkDemo123!",
        ),
        db,
    )
    reset_response = request_password_reset(PasswordResetRequest(email="prod@example.com"), db)

    assert register_response.verification_token is None
    assert reset_response.reset_token is None
    assert db.scalar(select(EmailVerificationToken)) is not None
    assert db.scalar(select(PasswordResetToken)) is not None

    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.delenv("EXPOSE_DEV_EMAIL_TOKENS", raising=False)
    get_settings.cache_clear()


def test_email_messages_are_smtp_ready_without_exposing_hashes():
    verification = build_verification_email(
        to_email="owner@example.com",
        full_name="Mahesh Rajagopal",
        token="verify-token-123",
        app_url="https://sparkiot.com",
    )
    reset = build_password_reset_email(
        to_email="owner@example.com",
        full_name="Mahesh Rajagopal",
        token="reset-token-123",
        app_url="https://sparkiot.com",
    )

    assert verification.to_email == "owner@example.com"
    assert verification.subject == "Verify your HeshIoT account"
    assert "Welcome to HeshIoT" in verification.text
    assert "https://sparkiot.com/verify-email?token=verify-token-123" in verification.text
    assert "verify-token-123" in verification.text
    assert "token_hash" not in verification.text
    assert reset.subject == "Reset your HeshIoT password"
    assert "https://sparkiot.com/reset-password?token=reset-token-123" in reset.text


def test_send_email_returns_dev_mode_when_smtp_is_not_configured(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "")
    monkeypatch.setenv("RESEND_API_KEY", "")
    get_settings.cache_clear()

    result = send_email(EmailMessage(
        to_email="owner@example.com",
        subject="Spark IoT test",
        text="Hello from Spark IoT",
    ))

    assert result == {"status": "dev_skipped", "provider": "smtp"}
    get_settings.cache_clear()


def test_send_email_uses_resend_api_when_configured(monkeypatch):
    calls = []

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, traceback):
            return False

        def read(self):
            return b'{"id":"email_123"}'

    def fake_urlopen(request, timeout):
        calls.append((request, timeout))
        return FakeResponse()

    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    monkeypatch.setenv("SMTP_HOST", "")
    monkeypatch.setenv("SMTP_FROM_EMAIL", "Spark IoT <no-reply@rectronx.com>")
    monkeypatch.setattr("app.services.email.urlopen", fake_urlopen)
    get_settings.cache_clear()

    result = send_email(EmailMessage(
        to_email="owner@example.com",
        subject="Spark IoT test",
        text="Hello from Spark IoT",
        html="<p>Hello from Spark IoT</p>",
    ))

    assert result == {"status": "sent", "provider": "resend"}
    request, timeout = calls[0]
    assert request.full_url == "https://api.resend.com/emails"
    assert request.headers["Authorization"] == "Bearer re_test_key"
    assert request.get_header("Accept") == "application/json"
    assert request.get_header("User-agent") == "SparkIoT/0.1 (http://localhost:5173)"
    assert timeout == 15
    assert b"no-reply@rectronx.com" in request.data
    assert b"owner@example.com" in request.data
    get_settings.cache_clear()


def test_send_email_returns_resend_http_error_detail(monkeypatch):
    from io import BytesIO
    from urllib.error import HTTPError

    def fake_urlopen(request, timeout):
        raise HTTPError(
            url=request.full_url,
            code=403,
            msg="Forbidden",
            hdrs={},
            fp=BytesIO(b"error code: 1010"),
        )

    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    monkeypatch.setenv("SMTP_HOST", "")
    monkeypatch.setattr("app.services.email.urlopen", fake_urlopen)
    get_settings.cache_clear()

    result = send_email(EmailMessage(
        to_email="owner@example.com",
        subject="Spark IoT test",
        text="Hello from Spark IoT",
    ))

    assert result == {
        "status": "failed",
        "provider": "resend",
        "error": "HTTPError",
        "detail": "error code: 1010",
    }
    get_settings.cache_clear()


def test_password_reset_confirm_updates_password_revokes_sessions_and_prevents_reuse(monkeypatch):
    monkeypatch.setattr(get_settings(), "expose_dev_email_tokens", True)
    db = memory_session()
    token_pair = register(
        RegisterRequest(
            tenant_name="Confirm Reset Lab",
            full_name="Confirm User",
            email="confirm-reset@example.com",
            password="SparkDemo123!",
        ),
        db,
    )
    reset = request_password_reset(PasswordResetRequest(email="confirm-reset@example.com"), db)

    response = confirm_password_reset(
        PasswordResetConfirmRequest(token=reset.reset_token, password="NewSpark123!"),
        db,
    )

    user = db.scalar(select(User).where(User.email == "confirm-reset@example.com"))
    assert response.status == "ok"
    assert verify_secret("NewSpark123!", user.password_hash)
    assert not verify_secret("SparkDemo123!", user.password_hash)
    assert db.scalar(select(RefreshToken).where(RefreshToken.token_hash != "", RefreshToken.revoked == False)) is None  # noqa: E712
    token_record = db.scalar(select(PasswordResetToken).where(PasswordResetToken.user_id == user.id))
    assert token_record.used_at is not None
    assert token_pair.refresh_token
    from app.api.deps import current_user
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as revoked:
        current_user(f"Bearer {token_pair.access_token}", db)
    assert revoked.value.status_code == 401
    new_access = create_access_token(user.id, user.tenant_id)
    assert current_user(f"Bearer {new_access}", db).id == user.id

    try:
        confirm_password_reset(PasswordResetConfirmRequest(token=reset.reset_token, password="AnotherSpark123!"), db)
    except Exception as exc:
        assert getattr(exc, "status_code") == 400
        assert exc.detail["code"] == "invalid_reset_token"
    else:
        raise AssertionError("expected reset token reuse to fail")


def test_account_command_persists_dashboard_input_as_latest_telemetry(monkeypatch):
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()
    published = []

    def fake_publish(tenant_id, device_id, signal_id, value):
        published.append((tenant_id, device_id, signal_id, value))

    monkeypatch.setattr("app.api.routes.devices.publish_command", fake_publish)

    tenant = Tenant(id="tenant-dashboard-input", name="Input Tenant")
    user = User(id="user-dashboard-input", tenant_id=tenant.id, email="input@example.com", full_name="Input User", password_hash=hash_secret("SparkDemo123!"))
    project = Project(id="project-dashboard-input", tenant_id=tenant.id, name="Input Project")
    device = Device(id="device-dashboard-input", tenant_id=tenant.id, project_id=project.id, name="Input Device", board="ESP32", secret_hash=hash_secret("device-token"))
    db.add_all([tenant, user, project, device])
    db.commit()

    response = send_command(
        device.id,
        payload=CommandRequest(signal_id="S12", value={"days": ["mon", "wed"], "timeSlots": ["06:00", "18:00"]}),
        user=user,
        db=db,
    )

    latest = db.scalar(select(Telemetry).where(Telemetry.tenant_id == tenant.id, Telemetry.device_id == device.id, Telemetry.signal_id == "S12"))
    assert response["status"] == "published"
    assert published == [(tenant.id, device.id, "S12", {"days": ["mon", "wed"], "timeSlots": ["06:00", "18:00"]})]
    assert latest is not None
    assert latest.project_id == project.id
    assert latest.value == {"raw": {"days": ["mon", "wed"], "timeSlots": ["06:00", "18:00"]}, "origin": "dashboard_command"}


def test_board_test_returns_the_id_sent_to_firmware(monkeypatch):
    db, user, project, _ = template_route_db()
    device = Device(id="board", tenant_id=user.tenant_id, project_id=project.id, name="Board", secret_hash="unused")
    db.add(device)
    db.commit()
    published = []
    monkeypatch.setattr("app.api.routes.devices.publish_command", lambda *args, **kwargs: published.append(kwargs.get("command_id")))
    response = send_command(device.id, CommandRequest(signal_id="S0", value=True), user, db, track_ack=True)
    assert response.get("command_id")
    assert published == [response["command_id"]]
    assert command_logs(device.id, user, db)[0]["command_id"] == response["command_id"]


def test_tracked_ack_requires_the_device_credential_and_does_not_store_it(monkeypatch):
    import json
    from contextlib import nullcontext
    from app.services.mqtt_bridge import MqttIngestionBridge

    db, user, project, _ = template_route_db()
    device = Device(id="board", tenant_id=user.tenant_id, project_id=project.id, name="Board", secret_hash=hash_secret("test-board-key"))
    db.add(device)
    db.commit()
    monkeypatch.setattr("app.api.routes.devices.publish_command", lambda *args, **kwargs: None)
    monkeypatch.setattr("app.services.mqtt_bridge.SessionLocal", lambda: nullcontext(db))
    command = send_command(device.id, CommandRequest(signal_id="S0", value=True), user, db, track_ack=True)
    topic = parse_topic(f"spark/v1/{user.tenant_id}/{device.id}/ack/S0")
    payload = {"command_id": command["command_id"], "status": "ok", "value": True}
    with pytest.raises(ValueError, match="authenticated outstanding command"):
        MqttIngestionBridge._record_ack(topic, json.dumps(payload).encode())
    with pytest.raises(ValueError, match="authenticated outstanding command"):
        MqttIngestionBridge._record_ack(topic, json.dumps({**payload, "token": "test-board-key", "value": False}).encode())
    ack = MqttIngestionBridge._record_ack(topic, json.dumps({**payload, "token": "test-board-key"}).encode())
    assert ack["value"] == payload


def test_parse_topic_accepts_valid_telemetry_topic():
    assert parse_topic("spark/v1/tenant-1/device-1/telemetry/temperature") == {"version": "v1", "tenant_id": "tenant-1", "device_id": "device-1", "kind": "telemetry", "signal_id": "temperature"}


def test_command_topic_uses_command_namespace():
    assert command_topic("tenant-1", "device-1", "pump") == "spark/v1/tenant-1/device-1/command/pump"


def test_normalize_gps_rejects_invalid_latitude():
    try:
        normalize_value("gps", {"lat": 300, "lng": 101})
    except ValueError as exc:
        assert "out of range" in str(exc)
    else:
        raise AssertionError("expected invalid GPS coordinates to fail")


def test_mqtt_payload_builds_ingest_request_for_virtual_pin():
    topic = parse_topic("spark/v1/demo-tenant/device-irrigation/telemetry/S0")
    payload = b'{"token":"spk_dev_irrigation_demo_9f3a","value":29.4,"unit":"C","message_id":"m-1"}'

    request = build_ingest_request(topic, payload)

    assert request.device_id == "device-irrigation"
    assert request.signal_id == "S0"
    assert request.token == "spk_dev_irrigation_demo_9f3a"
    assert request.value == 29.4
    assert request.unit == "C"
    assert request.message_id == "m-1"


def test_mqtt_ack_payload_builds_command_log_fields():
    topic = parse_topic("spark/v1/demo-tenant/device-irrigation/ack/S3")
    payload = b'{"status":"ok","value":true,"message":"Pump command applied"}'

    log_payload = build_ack_log_payload(topic, payload)

    assert log_payload == {
        "tenant_id": "demo-tenant",
        "device_id": "device-irrigation",
        "signal_id": "S3",
        "status": "ack",
        "value": {"status": "ok", "value": True, "message": "Pump command applied"},
    }


def test_normalize_virtual_pin_gps_payload_by_shape():
    assert normalize_value("S5", {"lat": 3.139, "lng": 101.6869, "speed": 14}) == {"lat": 3.139, "lng": 101.6869, "speed": 14}


def test_normalize_virtual_pin_camera_payload_by_shape():
    assert normalize_value("S6", {"url": "https://example.com/cam.jpg"}) == {"url": "https://example.com/cam.jpg"}


def test_telemetry_event_payload_unwraps_raw_values():
    class Record:
        id = "telemetry-1"
        project_id = "project-irrigation"
        device_id = "device-irrigation"
        signal_id = "S0"
        value = {"raw": 30.2}
        unit = "C"
        observed_at = "2026-07-13T10:00:00Z"
        server_at = "2026-07-13T10:00:01Z"

    payload = telemetry_event_payload(Record())
    assert payload["value"] == 30.2
    assert payload["project_id"] == "project-irrigation"


def test_realtime_subscription_scope_requires_token_project_tenant_match():
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()

    tenant = Tenant(id="tenant-realtime", name="Realtime Tenant")
    other_tenant = Tenant(id="tenant-realtime-other", name="Other Realtime Tenant")
    user = User(id="user-realtime", tenant_id=tenant.id, email="realtime@example.com", full_name="Realtime User", password_hash=hash_secret("SparkDemo123!"))
    project = Project(id="project-realtime", tenant_id=tenant.id, name="Realtime Project")
    other_project = Project(id="project-realtime-other", tenant_id=other_tenant.id, name="Other Realtime Project")
    db.add_all([tenant, other_tenant, user, project, other_project])
    db.commit()

    token = create_access_token(user.id, tenant.id)

    assert realtime_subscription_scope(token, project.id, db) == (tenant.id, project.id)

    try:
        realtime_subscription_scope(token, other_project.id, db)
    except ValueError as exc:
        assert "Project not found" in str(exc)
    else:
        raise AssertionError("expected cross-tenant realtime subscription to fail")


def test_telemetry_ingest_is_idempotent_by_device_channel_and_message_id():
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()

    tenant = Tenant(id="tenant-idempotent", name="Idempotent Tenant")
    project = Project(id="project-idempotent", tenant_id=tenant.id, name="Idempotent Project")
    device = Device(id="device-idempotent", tenant_id=tenant.id, project_id=project.id, name="Idempotent Device", board="ESP32", secret_hash=hash_secret("device-token"))
    db.add_all([tenant, project, device])
    db.commit()

    first = ingest(db, tenant.id, TelemetryIngestRequest(device_id=device.id, token="device-token", signal_id="S0", value=29.4, unit="C", message_id="wifi-retry-1"))
    second = ingest(db, tenant.id, TelemetryIngestRequest(device_id=device.id, token="device-token", signal_id="S0", value=99.9, unit="C", message_id="wifi-retry-1"))
    other_channel = ingest(db, tenant.id, TelemetryIngestRequest(device_id=device.id, token="device-token", signal_id="S1", value=55, unit="%", message_id="wifi-retry-1"))

    rows = db.query(Telemetry).order_by(Telemetry.signal_id).all()

    assert second.id == first.id
    assert second.value == {"raw": 29.4}
    assert other_channel.id != first.id
    assert [(row.signal_id, row.message_id, row.value) for row in rows] == [
        ("S0", "wifi-retry-1", {"raw": 29.4}),
        ("S1", "wifi-retry-1", {"raw": 55}),
    ]


def test_telemetry_schema_has_database_retry_dedupe_guard():
    index = next((item for item in Telemetry.__table__.indexes if item.name == "uq_telemetry_message_retry"), None)

    assert index is not None
    assert index.unique is True
    assert [column.name for column in index.columns] == ["tenant_id", "device_id", "channel", "message_id"]
    assert str(index.dialect_options["postgresql"]["where"]) == "message_id IS NOT NULL"
    assert str(index.dialect_options["sqlite"]["where"]) == "message_id IS NOT NULL"


def test_runtime_index_upgrade_adds_retry_guard_to_existing_sqlite_database():
    engine = make_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE telemetry (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, device_id TEXT NOT NULL, channel TEXT NOT NULL, message_id TEXT NULL)"))

    ensure_runtime_indexes(engine)

    with engine.connect() as connection:
        indexes = connection.execute(text("PRAGMA index_list('telemetry')")).mappings().all()
        retry_index = next((index for index in indexes if index["name"] == "uq_telemetry_message_retry"), None)

    assert retry_index is not None
    assert retry_index["unique"] == 1
    assert retry_index["partial"] == 1


def test_mqtt_protocol_documents_message_id_idempotency():
    docs = (ROOT / "docs" / "mqtt-protocol.md").read_text(encoding="utf-8")

    assert "same tenant, device, signal ID, and `message_id`" in docs
    assert "without duplicating history rows or retriggering alert rules" in docs
    assert "reuse the same `message_id`" in docs
    assert "database-level unique retry guard" in docs


def test_mqtt_connect_accepts_paho_v2_success_reason_code_object():
    class ReasonCodeLike:
        is_failure = False

        def __str__(self) -> str:
            return "Success"

    assert is_successful_connect(ReasonCodeLike()) is True


def test_demo_board_payload_exposes_safe_connection_details_and_latest_values():
    class Device:
        id = "device-irrigation"
        name = "ESP32 Irrigation Node"
        board = "ESP32"
        is_online = True
        last_seen_at = None

    class Reading:
        device_id = "device-irrigation"
        signal_id = "S0"
        value = {"raw": 31.5}
        unit = "C"
        observed_at = "2026-07-14T08:50:07Z"
        server_at = "2026-07-14T08:50:08Z"

    payload = build_board_test_payload(
        tenant_id="demo-tenant",
        project_id="project-irrigation",
        public_host="34.73.29.12",
        mqtt_port=1883,
        devices=[Device()],
        latest=[Reading()],
    )

    assert payload["mqtt"]["host"] == "34.73.29.12"
    assert payload["mqtt"]["port"] == 1883
    assert payload["devices"][0]["telemetry_topic"] == "spark/v1/demo-tenant/device-irrigation/telemetry/{signal_id}"
    assert payload["latest"]["device-irrigation:S0"]["value"] == 31.5


def test_demo_command_is_simulated_and_leaves_no_shared_command_log(monkeypatch):
    from app.api.routes import demo
    from app.services.demo_live import DEMO_TENANT_ID

    db = memory_session()
    db.add_all([
        Tenant(id=DEMO_TENANT_ID, name="Demo"),
        Project(id="demo-sim-project", tenant_id=DEMO_TENANT_ID, name="Demo"),
        Device(id="demo-sim-board", tenant_id=DEMO_TENANT_ID, project_id="demo-sim-project", name="Simulator", secret_hash="unused"),
    ])
    db.commit()
    monkeypatch.setattr(demo, "publish_command", lambda *args: None, raising=False)
    result = demo.demo_send_command("demo-sim-board", CommandRequest(signal_id="S0", value=True), db)
    assert result["status"] == "simulated"
    assert db.scalar(select(CommandLog)) is None


def test_demo_command_response_uses_command_namespace_and_raw_value():
    response = build_demo_command_response(
        tenant_id="demo-tenant",
        device_id="device-irrigation",
        signal_id="S3",
        value=True,
        status="published",
    )

    assert response == {
        "status": "published",
        "topic": "spark/v1/demo-tenant/device-irrigation/command/S3",
        "payload": {"value": True},
    }


def valid_template_payload() -> dict:
    return {
        "revision": 1,
        "name": "Smart Irrigation",
        "board": "ESP32",
        "description": "Persistent template test",
        "signals": [
            {"id": "ds-temp", "name": "Temperature", "signal_id": "S0", "dataType": "float", "unit": "C", "min": 0, "max": 100, "color": "#2563eb"},
            {"id": "ds-pump", "name": "Pump", "signal_id": "S1", "dataType": "boolean", "unit": "", "min": 0, "max": 1, "color": "#7c3aed"},
        ],
        "notifications": [
            {"id": "rule-temp", "name": "Temperature Alert", "signalRecordId": "ds-temp", "operator": ">", "threshold": 80, "channel": "push", "cooldownMinutes": 15}
        ],
        "dashboard": {
            "id": "dashboard-1",
            "project_id": "project-irrigation",
            "name": "Smart Irrigation Dashboard",
            "revision": 1,
            "widgets": [
                {"id": "w-temp", "type": "gauge", "title": "Temperature", "x": 0, "y": 0, "w": 4, "h": 3, "deviceId": "device-irrigation", "signal_id": "S0", "signalRecordId": "ds-temp"}
            ],
        },
    }


def test_template_studio_update_accepts_professional_template_shape():
    payload = TemplateStudioUpdate(**valid_template_payload())

    assert payload.name == "Smart Irrigation"
    assert payload.signals[0].signal_id == "S0"
    assert payload.dashboard.widgets[0]["type"] == "gauge"


def test_template_studio_accepts_starter_professional_dashboard_size_and_widgets():
    payload = valid_template_payload()
    payload["signals"].extend(
        [
            {"id": "ds-schedule", "name": "Irrigation Schedule", "signal_id": "S2", "dataType": "time", "unit": "AUTO", "color": "#f59e0b"},
            {"id": "ds-power", "name": "Power Hub", "signal_id": "S3", "dataType": "float", "unit": "V", "min": 0, "max": 15, "color": "#2563eb"},
            {"id": "ds-event", "name": "Event Monitor", "signal_id": "S4", "dataType": "string", "unit": "", "color": "#e11d48"},
        ]
    )
    payload["dashboard"]["widgets"] = [
        {"id": f"w-{index}", "type": "value", "title": f"Value {index}", "x": index % 12, "y": index, "w": 3, "h": 2, "deviceId": "device-irrigation", "signal_id": "S0", "signalRecordId": "ds-temp"}
        for index in range(15)
    ]
    payload["dashboard"]["widgets"][12]["type"] = "schedule"
    payload["dashboard"]["widgets"][12]["signal_id"] = "S2"
    payload["dashboard"]["widgets"][12]["signalRecordId"] = "ds-schedule"
    payload["dashboard"]["widgets"][13]["type"] = "power_hub"
    payload["dashboard"]["widgets"][13]["signal_id"] = "S3"
    payload["dashboard"]["widgets"][13]["signalRecordId"] = "ds-power"
    payload["dashboard"]["widgets"][14]["type"] = "event_monitor"
    payload["dashboard"]["widgets"][14]["signal_id"] = "S4"
    payload["dashboard"]["widgets"][14]["signalRecordId"] = "ds-event"

    parsed = TemplateStudioUpdate(**payload)

    assert len(parsed.dashboard.widgets) == 15
    assert parsed.dashboard.widgets[12]["type"] == "schedule"
    assert parsed.dashboard.widgets[13]["type"] == "power_hub"
    assert parsed.dashboard.widgets[14]["type"] == "event_monitor"


def test_template_studio_accepts_time_and_configurable_schedule_widgets():
    payload = valid_template_payload()
    payload["signals"].extend(
        [
            {"id": "ds-time", "name": "Pump Time", "signal_id": "S2", "dataType": "time", "unit": "", "color": "#2563eb"},
            {"id": "ds-schedule", "name": "Irrigation Schedule", "signal_id": "S3", "dataType": "time", "unit": "AUTO", "color": "#2563eb"},
        ]
    )
    payload["dashboard"]["widgets"].extend(
        [
            {"id": "w-time", "type": "time", "title": "Pump Time", "x": 3, "y": 0, "w": 3, "h": 2, "deviceId": "device-irrigation", "signal_id": "S2", "signalRecordId": "ds-time"},
            {"id": "w-schedule", "type": "schedule", "title": "Irrigation Schedule", "x": 6, "y": 0, "w": 3, "h": 3, "deviceId": "device-irrigation", "signal_id": "S3", "signalRecordId": "ds-schedule", "days": ["mon", "wed", "fri"], "timeSlots": ["06:00", "12:00", "18:00"], "maxTimeSlots": 3},
        ]
    )

    parsed = TemplateStudioUpdate(**payload)

    assert parsed.dashboard.widgets[1]["type"] == "time"
    assert parsed.dashboard.widgets[2]["type"] == "schedule"
    assert parsed.dashboard.widgets[2]["timeSlots"] == ["06:00", "12:00", "18:00"]
    assert parsed.dashboard.widgets[2]["maxTimeSlots"] == 3


def test_template_studio_rejects_invalid_schedule_widget_shape():
    payload = valid_template_payload()
    payload["signals"].append({"id": "ds-schedule", "name": "Irrigation Schedule", "signal_id": "S2", "dataType": "time", "unit": "AUTO", "color": "#2563eb"})
    payload["dashboard"]["widgets"].append(
        {"id": "w-schedule", "type": "schedule", "title": "Irrigation Schedule", "x": 3, "y": 0, "w": 3, "h": 3, "deviceId": "device-irrigation", "signal_id": "S2", "signalRecordId": "ds-schedule", "days": ["monday"], "timeSlots": ["25:00"], "maxTimeSlots": 1}
    )

    with pytest.raises(ValueError) as exc:
        TemplateStudioUpdate(**payload)

    assert "Schedule widget days must use mon/tue/wed/thu/fri/sat/sun" in str(exc.value)


def test_template_studio_rejects_duplicate_virtual_pins():
    payload = valid_template_payload()
    payload["signals"][1]["signal_id"] = "S0"

    try:
        TemplateStudioUpdate(**payload)
    except ValueError as exc:
        assert "Signal IDs must be unique" in str(exc)
    else:
        raise AssertionError("expected duplicate virtual pins to fail")


def test_template_studio_rejects_rule_for_unknown_datastream():
    payload = valid_template_payload()
    payload["notifications"][0]["signalRecordId"] = "missing-ds"

    try:
        TemplateStudioUpdate(**payload)
    except ValueError as exc:
        assert "unknown signal" in str(exc)
    else:
        raise AssertionError("expected invalid notification target to fail")


def test_template_studio_rejects_more_than_current_widget_limit():
    payload = valid_template_payload()
    payload["dashboard"]["widgets"] = [
        {"id": f"w-{index}", "type": "value", "title": f"Value {index}", "x": 0, "y": index, "w": 3, "h": 2, "deviceId": "device-irrigation", "signal_id": "S0"}
        for index in range(31)
    ]

    try:
        TemplateStudioUpdate(**payload)
    except ValueError as exc:
        assert "Current plan allows 30 widgets" in str(exc)
    else:
        raise AssertionError("expected widget limit to fail")


def template_route_db():
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()
    tenant = Tenant(id="tenant-template", name="Template Tenant")
    other_tenant = Tenant(id="tenant-other", name="Other Tenant")
    user = User(id="user-template", tenant_id=tenant.id, email="template@example.com", full_name="Template User", password_hash=hash_secret("SparkDemo123!"))
    project = Project(id="project-template", tenant_id=tenant.id, name="Template Project", description="Real account template")
    dashboard = Dashboard(id="dashboard-template", tenant_id=tenant.id, project_id=project.id, name="Template Project Dashboard", widgets=[])
    other_project = Project(id="project-other", tenant_id=other_tenant.id, name="Other Project", description="Wrong tenant")
    other_dashboard = Dashboard(id="dashboard-other", tenant_id=other_tenant.id, project_id=other_project.id, name="Other Dashboard", widgets=[])
    db.add_all([tenant, other_tenant, user, project, dashboard, other_project, other_dashboard])
    db.commit()
    return db, user, project, dashboard


def account_template_payload(project_id: str, dashboard_id: str, revision: int = 1) -> dict:
    payload = valid_template_payload()
    payload["revision"] = revision
    payload["name"] = "Customer Irrigation"
    payload["dashboard"]["id"] = dashboard_id
    payload["dashboard"]["project_id"] = project_id
    payload["dashboard"]["revision"] = revision
    payload["dashboard"]["name"] = "Customer Irrigation Dashboard"
    return payload


def test_account_template_routes_create_list_and_update_persistent_template():
    db, user, project, dashboard = template_route_db()

    created = create_template(TemplateStudioUpdate(**account_template_payload(project.id, dashboard.id)), user=user, db=db)

    assert created["name"] == "Customer Irrigation"
    assert created["revision"] == 1
    assert created["dashboard"]["id"] == dashboard.id
    assert created["signals"][0]["signal_id"] == "S0"

    rows = list_templates(user=user, db=db)
    assert [row["id"] for row in rows] == [created["id"]]

    update_payload = account_template_payload(project.id, dashboard.id, revision=1)
    update_payload["name"] = "Customer Irrigation v2"
    update_payload["dashboard"]["widgets"][0]["title"] = "Temperature v2"
    updated = update_template(created["id"], TemplateStudioUpdate(**update_payload), user=user, db=db)

    assert updated["name"] == "Customer Irrigation v2"
    assert updated["revision"] == 2
    assert updated["dashboard"]["revision"] == 2
    assert db.get(DeviceTemplateRecord, created["id"]).signals[0]["signal_id"] == "S0"


def test_saved_template_alert_fires_from_matching_device_telemetry():
    from app.api.routes.templates import get_alert_status

    db, user, project, dashboard = template_route_db()
    device = Device(id="alert-node", tenant_id=user.tenant_id, project_id=project.id, name="Node", secret_hash=hash_secret("test-board-token"))
    other = Device(id="other-node", tenant_id=user.tenant_id, project_id=project.id, name="Other", secret_hash=device.secret_hash)
    db.add_all([device, other])
    db.commit()
    payload = account_template_payload(project.id, dashboard.id)
    payload["notifications"] = [{"id": "hot-rule", "name": "Too hot", "signalRecordId": payload["signals"][0]["id"], "deviceId": device.id, "operator": ">", "threshold": 40, "channel": "in_app", "cooldownMinutes": 5}]
    created = create_template(TemplateStudioUpdate(**payload), user=user, db=db)
    ingest(db, user.tenant_id, TelemetryIngestRequest(device_id=other.id, token="test-board-token", signal_id="S0", value=50))
    assert not get_alert_status(created["id"], user, db)
    for value, expected in [(35, "not_matched"), (45, "in_app_sent"), (46, "cooldown")]:
        ingest(db, user.tenant_id, TelemetryIngestRequest(device_id=device.id, token="test-board-token", signal_id="S0", value=value))
        assert [row["status"] for row in get_alert_status(created["id"], user, db)] == [expected]
    assert get_alert_status(created["id"], user, db)[0]["delivery_status"] == "in_app_sent"
    notifications = db.scalars(select(Notification).where(Notification.user_id == user.id)).all()
    assert [notice.title for notice in notifications] == ["Too hot"]


def test_template_email_waits_for_worker_and_records_delivery(monkeypatch):
    from app.api.routes.templates import get_alert_status
    from app.services.alert_delivery import run_alert_deliveries_once

    db, user, project, dashboard = template_route_db()
    user.email_verified_at = datetime.now(UTC)
    device = Device(id="alert-node", tenant_id=user.tenant_id, project_id=project.id, name="Node", secret_hash=hash_secret("test-board-token"))
    db.add(device)
    db.commit()
    payload = account_template_payload(project.id, dashboard.id)
    payload["notifications"] = [{"id": "hot-rule", "name": "Too hot", "signalRecordId": payload["signals"][0]["id"], "operator": ">", "threshold": 40, "channel": "email", "cooldownMinutes": 5}]
    created = create_template(TemplateStudioUpdate(**payload), user=user, db=db)
    received = []
    def send(message):
        received.append((message.to_email, message.subject))
        return {"status": "sent"}
    monkeypatch.setattr("app.services.alert_delivery.send_email", send)
    ingest(db, user.tenant_id, TelemetryIngestRequest(device_id=device.id, token="test-board-token", signal_id="S0", value=45))
    assert get_alert_status(created["id"], user, db)[0]["status"] == "delivery_queued"
    assert not received
    run_alert_deliveries_once(db)
    run_alert_deliveries_once(db)
    assert received == [(user.email, "Too hot")]
    assert get_alert_status(created["id"], user, db)[0]["delivery_status"] == "email_sent"


def test_account_template_route_saves_new_schedule_widget_and_time_datastream():
    db, user, project, dashboard = template_route_db()
    created = create_template(TemplateStudioUpdate(**account_template_payload(project.id, dashboard.id)), user=user, db=db)
    payload = account_template_payload(project.id, dashboard.id, revision=1)
    payload["signals"].append({"id": "ds-schedule", "name": "Board Schedule", "signal_id": "S2", "dataType": "time", "unit": "", "color": "#2563eb"})
    payload["dashboard"]["widgets"].append({
        "id": "w-schedule",
        "type": "schedule",
        "title": "Board Schedule",
        "x": 3,
        "y": 0,
        "w": 3,
        "h": 3,
        "deviceId": "device-irrigation",
        "signal_id": "S2",
        "signalRecordId": "ds-schedule",
        "unit": "",
        "days": ["mon", "wed", "fri"],
        "timeSlots": ["06:00", "12:00", "18:00"],
        "maxTimeSlots": 3,
    })

    updated = update_template(created["id"], TemplateStudioUpdate(**payload), user=user, db=db)

    assert updated["revision"] == 2
    assert updated["signals"][-1]["dataType"] == "time"
    assert updated["dashboard"]["widgets"][-1]["type"] == "schedule"
    assert updated["dashboard"]["widgets"][-1]["timeSlots"] == ["06:00", "12:00", "18:00"]


def test_account_template_routes_reject_duplicate_project_template_and_stale_revision():
    db, user, project, dashboard = template_route_db()
    created = create_template(TemplateStudioUpdate(**account_template_payload(project.id, dashboard.id)), user=user, db=db)

    try:
        create_template(TemplateStudioUpdate(**account_template_payload(project.id, dashboard.id)), user=user, db=db)
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 409
        assert exc.detail["code"] == "template_project_exists"
    else:
        raise AssertionError("expected one template per project enforcement")

    try:
        first_update = account_template_payload(project.id, dashboard.id, revision=1)
        update_template(created["id"], TemplateStudioUpdate(**first_update), user=user, db=db)
        stale_update = account_template_payload(project.id, dashboard.id, revision=1)
        stale_update["dashboard"]["revision"] = 2
        update_template(created["id"], TemplateStudioUpdate(**stale_update), user=user, db=db)
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 409
        assert exc.detail["code"] == "stale_template_revision"
    else:
        raise AssertionError("expected stale revision to fail")


def test_account_template_routes_reject_cross_tenant_dashboard_project():
    db, user, _project, _dashboard = template_route_db()

    try:
        create_template(TemplateStudioUpdate(**account_template_payload("project-other", "dashboard-other")), user=user, db=db)
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 404
    else:
        raise AssertionError("expected cross-tenant dashboard/project to fail")


def test_account_device_command_logs_are_tenant_scoped_and_include_ack_entries():
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()
    tenant = Tenant(id="tenant-command", name="Command Tenant")
    other_tenant = Tenant(id="tenant-command-other", name="Other Command Tenant")
    user = User(id="user-command", tenant_id=tenant.id, email="command@example.com", full_name="Command User", password_hash=hash_secret("SparkDemo123!"))
    other_user = User(id="user-other-command", tenant_id=other_tenant.id, email="other-command@example.com", full_name="Other User", password_hash=hash_secret("SparkDemo123!"))
    project = Project(id="project-command", tenant_id=tenant.id, name="Command Project")
    device = Device(id="device-command", tenant_id=tenant.id, project_id=project.id, name="Command Device", board="ESP32", secret_hash=hash_secret("device-token"))
    db.add_all([tenant, other_tenant, user, other_user, project, device])
    db.flush()
    db.add_all([
        CommandLog(tenant_id=tenant.id, device_id=device.id, signal_id="S3", value={"raw": True}, status="published", created_at=datetime(2026, 7, 15, 8, 0, tzinfo=UTC)),
        CommandLog(tenant_id=tenant.id, device_id=device.id, signal_id="S3", value={"status": "ok", "value": True, "message": "Pump command applied"}, status="ack", created_at=datetime(2026, 7, 15, 8, 1, tzinfo=UTC)),
    ])
    db.commit()

    rows = command_logs(device.id, user=user, db=db)

    assert [row["status"] for row in rows] == ["ack", "published"]
    assert rows[0]["value"] == {"status": "ok", "value": True, "message": "Pump command applied"}
    assert rows[1]["value"] is True

    try:
        command_logs(device.id, user=other_user, db=db)
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 404
    else:
        raise AssertionError("expected cross-tenant command log access to fail")


def test_account_history_csv_export_is_tenant_scoped_and_json_safe():
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()

    tenant = Tenant(id="tenant-history", name="History Tenant")
    other_tenant = Tenant(id="tenant-history-other", name="Other History Tenant")
    user = User(id="user-history", tenant_id=tenant.id, email="history@example.com", full_name="History User", password_hash=hash_secret("SparkDemo123!"))
    other_user = User(id="user-history-other", tenant_id=other_tenant.id, email="other-history@example.com", full_name="Other History User", password_hash=hash_secret("SparkDemo123!"))
    project = Project(id="project-history", tenant_id=tenant.id, name="History Project")
    device = Device(id="device-history", tenant_id=tenant.id, project_id=project.id, name="History Device", board="ESP32", secret_hash=hash_secret("device-token"))
    other_project = Project(id="project-history-other", tenant_id=other_tenant.id, name="Other History Project")
    other_device = Device(id="device-history-other", tenant_id=other_tenant.id, project_id=other_project.id, name="Other History Device", board="ESP8266", secret_hash=hash_secret("other-token"))
    db.add_all([tenant, other_tenant, user, other_user, project, device, other_project, other_device])
    db.flush()
    db.add_all([
        Telemetry(id="history-1", tenant_id=tenant.id, project_id=project.id, device_id=device.id, signal_id="S5", value={"raw": {"lat": 3.139, "lng": 101.6869, "speed": 14}}, unit=None, observed_at=datetime(2026, 7, 15, 8, 0, tzinfo=UTC), server_at=datetime(2026, 7, 15, 8, 0, 1, tzinfo=UTC)),
        Telemetry(id="history-2", tenant_id=tenant.id, project_id=project.id, device_id=device.id, signal_id="S0", value={"raw": 29.4}, unit="C", observed_at=datetime(2026, 7, 15, 8, 1, tzinfo=UTC), server_at=datetime(2026, 7, 15, 8, 1, 1, tzinfo=UTC)),
        Telemetry(id="history-other", tenant_id=other_tenant.id, project_id=other_project.id, device_id=other_device.id, signal_id="S5", value={"raw": {"lat": 1.0, "lng": 2.0}}, unit=None, observed_at=datetime(2026, 7, 15, 8, 2, tzinfo=UTC), server_at=datetime(2026, 7, 15, 8, 2, 1, tzinfo=UTC)),
    ])
    db.commit()

    response = history_csv(device.id, signal_id="S5", user=user, db=db)
    body = response.body.decode("utf-8")

    assert response.media_type == "text/csv; charset=utf-8"
    assert response.headers["content-disposition"] == 'attachment; filename="spark-iot-device-history-S5-history.csv"'
    assert "observed_at,server_at,device_id,signal_id,value,unit" in body
    assert "device-history,S5," in body
    assert '""lat"":3.139' in body
    assert "device-history-other" not in body
    assert "history-other" not in body

    try:
        history_csv(device.id, signal_id="S5", user=other_user, db=db)
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 404
    else:
        raise AssertionError("expected cross-tenant account CSV export to fail")


def test_threshold_alert_creates_notification_once_per_cooldown(monkeypatch):
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()
    delivered = []

    def fake_deliver(_db, notification):
        delivered.append(notification.title)
        return 1

    monkeypatch.setattr("app.services.telemetry.deliver_notification_pushes", fake_deliver)

    tenant = Tenant(id="tenant-alert", name="Alert Tenant")
    user = User(id="user-alert", tenant_id=tenant.id, email="alert@example.com", full_name="Alert User", password_hash=hash_secret("SparkDemo123!"))
    project = Project(id="project-alert", tenant_id=tenant.id, name="Alert Project")
    device = Device(id="device-alert", tenant_id=tenant.id, project_id=project.id, name="Alert Device", board="ESP32", secret_hash=hash_secret("device-token"))
    rule = AlertRule(id="rule-alert", tenant_id=tenant.id, project_id=project.id, device_id=device.id, signal_id="S0", operator=">", threshold=80, cooldown_seconds=300)
    db.add_all([tenant, user, project, device, rule])
    db.commit()

    evaluate_alerts(db, tenant.id, device.id, "S0", 82)
    evaluate_alerts(db, tenant.id, device.id, "S0", 83)
    db.commit()

    notifications = db.query(Notification).all()
    assert len(notifications) == 1
    assert notifications[0].body == "S0 is 82 > 80"
    assert delivered == ["Alert triggered"]
    assert db.get(AlertRule, rule.id).last_triggered_at is not None


def test_notification_read_state_is_tenant_scoped():
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()

    tenant = Tenant(id="tenant-notify", name="Notify Tenant")
    other_tenant = Tenant(id="tenant-notify-other", name="Other Notify Tenant")
    user = User(id="user-notify", tenant_id=tenant.id, email="notify@example.com", full_name="Notify User", password_hash=hash_secret("SparkDemo123!"))
    other_user = User(id="user-notify-other", tenant_id=other_tenant.id, email="other-notify@example.com", full_name="Other Notify User", password_hash=hash_secret("SparkDemo123!"))
    notification = Notification(id="notification-1", tenant_id=tenant.id, user_id=user.id, title="Pump Alert", body="Pump started", read=False)
    db.add_all([tenant, other_tenant, user, other_user, notification])
    db.commit()

    updated = mark_notification_read(notification.id, user=user, db=db)

    assert updated.id == notification.id
    assert updated.read is True
    assert db.get(Notification, notification.id).read is True

    try:
        mark_notification_read(notification.id, user=other_user, db=db)
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 404
    else:
        raise AssertionError("expected cross-tenant notification read update to fail")


def test_schedule_create_accepts_day_time_command_shape():
    payload = ScheduleCreate(
        project_id="project-irrigation",
        device_id="device-irrigation",
        signal_id="S3",
        value=True,
        time_of_day="06:30",
        recurrence="mon,wed,fri",
        timezone="Asia/Kuala_Lumpur",
    )

    assert payload.time_of_day == "06:30"
    assert payload.recurrence == "mon,wed,fri"


def test_schedule_create_rejects_invalid_time_or_day():
    for update in [{"time_of_day": "25:99"}, {"recurrence": "monday"}]:
        payload = {
            "project_id": "project-irrigation",
            "device_id": "device-irrigation",
            "signal_id": "S3",
            "value": True,
            "time_of_day": "06:30",
            "recurrence": "daily",
            **update,
        }
        try:
            ScheduleCreate(**payload)
        except ValueError:
            pass
        else:
            raise AssertionError("expected invalid schedule payload to fail")


def test_due_schedule_worker_publishes_once_per_occurrence(monkeypatch):
    engine = make_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()
    published = []

    def fake_publish(tenant_id, device_id, signal_id, value):
        published.append((tenant_id, device_id, signal_id, value))

    monkeypatch.setattr("app.services.schedules.publish_command", fake_publish)

    tenant = Tenant(id="tenant-schedule", name="Schedule Tenant")
    project = Project(id="project-schedule", tenant_id=tenant.id, name="Schedule Project")
    device = Device(id="device-schedule", tenant_id=tenant.id, project_id=project.id, name="Schedule Device", board="ESP32", secret_hash=hash_secret("device-token"))
    schedule = Schedule(
        id="schedule-pump",
        tenant_id=tenant.id,
        project_id=project.id,
        device_id=device.id,
        signal_id="S3",
        command_value={"raw": True},
        time_of_day="06:30",
        recurrence="mon,wed,fri",
        timezone="Asia/Kuala_Lumpur",
    )
    db.add_all([tenant, project, device, schedule])
    db.commit()

    now = datetime(2026, 7, 14, 22, 30, tzinfo=UTC)  # Wednesday 06:30 in Asia/Kuala_Lumpur
    assert due_occurrence_key(schedule, now) == "sched:schedule:202607150630"

    assert run_due_schedules_once(db, now) == 1
    assert run_due_schedules_once(db, now) == 0

    logs = db.query(CommandLog).all()
    assert published == [(tenant.id, device.id, "S3", True)]
    assert len(logs) == 1
    assert logs[0].status == "sched:schedule:202607150630"
    assert logs[0].value == {"raw": True}


def test_delete_schedule_removes_only_tenant_schedule():
    db = memory_session()
    tenant = Tenant(id="tenant-delete-schedule", name="Delete Schedule Tenant")
    other_tenant = Tenant(id="tenant-delete-schedule-other", name="Other Delete Schedule Tenant")
    user = User(id="user-delete-schedule", tenant_id=tenant.id, email="schedule-delete@example.com", full_name="Schedule Delete", password_hash=hash_secret("SparkDemo123!"))
    schedule = Schedule(
        id="schedule-delete-me",
        tenant_id=tenant.id,
        project_id="project-delete-schedule",
        device_id="device-delete-schedule",
        signal_id="S3",
        command_value={"raw": True},
        timezone="Asia/Kuala_Lumpur",
        time_of_day="06:00",
        recurrence="daily",
    )
    other_schedule = Schedule(
        id="schedule-keep-other",
        tenant_id=other_tenant.id,
        project_id="project-other-schedule",
        device_id="device-other-schedule",
        signal_id="S4",
        command_value={"raw": False},
        timezone="Asia/Kuala_Lumpur",
        time_of_day="07:00",
        recurrence="daily",
    )
    db.add_all([tenant, other_tenant, user, schedule, other_schedule])
    db.commit()

    response = delete_schedule(schedule.id, user, db)

    assert response.message == "Schedule deleted"
    assert db.get(Schedule, schedule.id) is None
    assert db.get(Schedule, other_schedule.id) is not None

    with pytest.raises(Exception):
        delete_schedule(other_schedule.id, user, db)


def test_demo_history_payload_and_csv_unwrap_values_for_export():
    class Reading:
        id = "telemetry-1"
        device_id = "device-irrigation"
        signal_id = "S7"
        value = {"raw": {"lat": 3.139, "lng": 101.6869, "speed": 14}}
        unit = None
        observed_at = "2026-07-15T03:10:00Z"
        server_at = "2026-07-15T03:10:01Z"

    row = history_row_payload(Reading())
    csv_body = build_history_csv([Reading()])

    assert row["value"] == {"lat": 3.139, "lng": 101.6869, "speed": 14}
    assert "observed_at,server_at,device_id,signal_id,value,unit" in csv_body
    assert "device-irrigation,S7" in csv_body
    assert '"{""lat"":3.139,""lng"":101.6869,""speed"":14}"' in csv_body
