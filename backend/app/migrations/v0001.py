"""Revision 0001: frozen Phase 2B PostgreSQL schema and legacy Signal conversion."""
import re

from sqlalchemy import MetaData, Table, case, select, update

DDL = """
CREATE TABLE template_alert_deliveries (
    id VARCHAR(36) NOT NULL,
    template_id VARCHAR(36) NOT NULL,
    rule_id VARCHAR(100) NOT NULL,
    device_id VARCHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    notification_id VARCHAR(36),
    channel VARCHAR(12) NOT NULL,
    title VARCHAR(160) NOT NULL,
    body TEXT NOT NULL,
    status VARCHAR(24) NOT NULL,
    triggered_at TIMESTAMP WITH TIME ZONE NOT NULL,
    claimed_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (id)
);

CREATE INDEX ix_template_alert_deliveries_status ON template_alert_deliveries (status);

CREATE TABLE template_alert_states (
    template_id VARCHAR(36) NOT NULL,
    rule_id VARCHAR(100) NOT NULL,
    device_id VARCHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    last_value JSON NOT NULL,
    status VARCHAR(40) NOT NULL,
    delivery_status VARCHAR(40),
    evaluated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    triggered_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (template_id, rule_id, device_id)
);

CREATE TABLE tenants (
    id VARCHAR(36) NOT NULL,
    name VARCHAR(160) NOT NULL,
    plan_code VARCHAR(40) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id)
);

CREATE TABLE monthly_telemetry_usage (
    tenant_id VARCHAR(36) NOT NULL,
    month VARCHAR(7) NOT NULL,
    accepted INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, month),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id)
);

CREATE TABLE projects (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    name VARCHAR(160) NOT NULL,
    description TEXT NOT NULL,
    is_active BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id)
);

CREATE INDEX ix_projects_tenant_active ON projects (tenant_id, is_active);

CREATE TABLE users (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    email VARCHAR(255) NOT NULL,
    full_name VARCHAR(160) NOT NULL,
    password_hash TEXT NOT NULL,
    is_active BOOLEAN NOT NULL,
    email_verified_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id)
);

CREATE UNIQUE INDEX ix_users_email ON users (email);

CREATE TABLE dashboards (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    project_id VARCHAR(36) NOT NULL,
    name VARCHAR(160) NOT NULL,
    revision INTEGER NOT NULL,
    widgets JSON NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_dashboard_per_project UNIQUE (tenant_id, project_id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(project_id) REFERENCES projects (id)
);

CREATE TABLE devices (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    project_id VARCHAR(36) NOT NULL,
    name VARCHAR(160) NOT NULL,
    board VARCHAR(80) NOT NULL,
    secret_hash TEXT NOT NULL,
    is_active BOOLEAN NOT NULL,
    is_online BOOLEAN NOT NULL,
    last_seen_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_device_name_per_tenant UNIQUE (tenant_id, name),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(project_id) REFERENCES projects (id)
);

CREATE INDEX ix_devices_tenant_active ON devices (tenant_id, is_active);

CREATE TABLE email_verification_tokens (
    id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    token_hash VARCHAR(64) NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(user_id) REFERENCES users (id),
    UNIQUE (token_hash)
);

CREATE INDEX ix_email_verification_tokens_user_expires ON email_verification_tokens (user_id, expires_at);

CREATE TABLE notifications (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    title VARCHAR(160) NOT NULL,
    body TEXT NOT NULL,
    read BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE INDEX ix_notifications_tenant_created ON notifications (tenant_id, created_at);

CREATE TABLE onboarding_states (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    current_step VARCHAR(80) NOT NULL,
    completed_steps JSON NOT NULL,
    demo_viewed BOOLEAN NOT NULL,
    first_project_id VARCHAR(36),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_onboarding_state_per_user UNIQUE (tenant_id, user_id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE TABLE password_reset_tokens (
    id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    token_hash VARCHAR(64) NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(user_id) REFERENCES users (id),
    UNIQUE (token_hash)
);

CREATE INDEX ix_password_reset_tokens_user_expires ON password_reset_tokens (user_id, expires_at);

CREATE TABLE push_subscriptions (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    endpoint TEXT NOT NULL,
    keys JSON NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE TABLE refresh_tokens (
    id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    token_hash VARCHAR(64) NOT NULL,
    family_id VARCHAR(36) NOT NULL,
    revoked BOOLEAN NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(user_id) REFERENCES users (id),
    UNIQUE (token_hash)
);

CREATE TABLE alert_rules (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    project_id VARCHAR(36) NOT NULL,
    device_id VARCHAR(36) NOT NULL,
    channel VARCHAR(120) NOT NULL,
    operator VARCHAR(8) NOT NULL,
    threshold FLOAT NOT NULL,
    cooldown_seconds INTEGER NOT NULL,
    last_triggered_at TIMESTAMP WITH TIME ZONE,
    is_active BOOLEAN NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(project_id) REFERENCES projects (id),
    FOREIGN KEY(device_id) REFERENCES devices (id)
);

CREATE TABLE command_intents (
    id VARCHAR(32) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    project_id VARCHAR(36) NOT NULL,
    device_id VARCHAR(36) NOT NULL,
    signal_id VARCHAR(120) NOT NULL,
    value JSON NOT NULL,
    source VARCHAR(12) NOT NULL,
    request_key VARCHAR(160) NOT NULL,
    request_fingerprint VARCHAR(64) NOT NULL,
    schedule_id VARCHAR(36),
    actor_id VARCHAR(36),
    status VARCHAR(32) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    claimed_at TIMESTAMP WITH TIME ZONE,
    broker_accepted_at TIMESTAMP WITH TIME ZONE,
    acknowledged_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (id),
    CONSTRAINT uq_command_intents_request UNIQUE (tenant_id, source, request_key),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(project_id) REFERENCES projects (id),
    FOREIGN KEY(device_id) REFERENCES devices (id)
);

CREATE INDEX ix_command_intents_device_history ON command_intents (tenant_id, device_id, created_at);

CREATE INDEX ix_command_intents_dispatch ON command_intents (status, expires_at, created_at);

CREATE TABLE command_logs (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    device_id VARCHAR(36) NOT NULL,
    channel VARCHAR(120) NOT NULL,
    value JSON NOT NULL,
    status VARCHAR(40) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(device_id) REFERENCES devices (id)
);

CREATE TABLE device_templates (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    project_id VARCHAR(36) NOT NULL,
    dashboard_id VARCHAR(36) NOT NULL,
    name VARCHAR(160) NOT NULL,
    board VARCHAR(80) NOT NULL,
    description TEXT NOT NULL,
    revision INTEGER NOT NULL,
    datastreams JSON NOT NULL,
    notifications JSON NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_template_per_project UNIQUE (tenant_id, project_id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(project_id) REFERENCES projects (id),
    FOREIGN KEY(dashboard_id) REFERENCES dashboards (id)
);

CREATE INDEX ix_device_templates_tenant_project ON device_templates (tenant_id, project_id);

CREATE TABLE schedules (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    project_id VARCHAR(36) NOT NULL,
    device_id VARCHAR(36) NOT NULL,
    channel VARCHAR(120) NOT NULL,
    command_value JSON NOT NULL,
    timezone VARCHAR(80) NOT NULL,
    time_of_day VARCHAR(8) NOT NULL,
    recurrence VARCHAR(20) NOT NULL,
    is_active BOOLEAN NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(project_id) REFERENCES projects (id),
    FOREIGN KEY(device_id) REFERENCES devices (id)
);

CREATE TABLE telemetry (
    id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36) NOT NULL,
    project_id VARCHAR(36) NOT NULL,
    device_id VARCHAR(36) NOT NULL,
    channel VARCHAR(120) NOT NULL,
    value JSON NOT NULL,
    unit VARCHAR(40),
    message_id VARCHAR(120),
    observed_at TIMESTAMP WITH TIME ZONE NOT NULL,
    server_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(tenant_id) REFERENCES tenants (id),
    FOREIGN KEY(project_id) REFERENCES projects (id),
    FOREIGN KEY(device_id) REFERENCES devices (id)
);

CREATE INDEX ix_telemetry_tenant_device_channel_time ON telemetry (tenant_id, device_id, channel, observed_at);

CREATE UNIQUE INDEX uq_telemetry_message_retry ON telemetry (tenant_id, device_id, channel, message_id) WHERE message_id IS NOT NULL;
"""


def statements():
    return tuple(fragment.strip() for fragment in DDL.split(";") if fragment.strip())


def convert_legacy_signals(connection):
    """Preserve the pre-Phase 3 conversion in this revision's transaction."""
    metadata = MetaData()

    def table(name):
        return Table(name, metadata, autoload_with=connection, resolve_fks=False)

    def canonical(value):
        return f"S{value[1:]}" if re.fullmatch(r"V[0-9]+", value) else value

    for name in ("telemetry", "alert_rules", "schedules", "command_logs"):
        record = table(name)
        channel = record.c.channel
        legacy = {value: canonical(value) for value in connection.scalars(
            select(channel).distinct().where(channel.like("V%"))
        ) if re.fullmatch(r"V[0-9]+", value)}
        if legacy:
            connection.execute(update(record).where(channel.in_(legacy))
                               .values({channel: case(legacy, value=channel)}))

    template = table("device_templates")
    dashboard = table("dashboards")
    for record, column in ((dashboard, dashboard.c.widgets), (template, template.c.datastreams),
                           (template, template.c.notifications)):
        for key, rows in connection.execute(select(record.c.id, column)).yield_per(200):
            migrated = []
            for item in rows or []:
                row = dict(item)
                if column.key == "notifications":
                    mappings = (("datastreamId", "signalRecordId"),)
                else:
                    mappings = (("pin", "signal_id"), ("channel", "signal_id"),
                                ("datastreamId", "signalRecordId"))
                for old, new in mappings:
                    if old in row:
                        row.setdefault(new, row.pop(old))
                if column.key != "notifications" and isinstance(row.get("signal_id"), str):
                    row["signal_id"] = canonical(row["signal_id"])
                migrated.append(row)
            if migrated != rows:
                connection.execute(update(record).where(record.c.id == key).values({column: migrated}))

    notification = table("notifications")
    for key, body in connection.execute(select(notification.c.id, notification.c.body)
                                          .where(notification.c.title == "Alert triggered")).yield_per(200):
        migrated = re.sub(r"^V[0-9]+(?= is )", lambda match: canonical(match[0]), body)
        if migrated != body:
            connection.execute(update(notification).where(notification.c.id == key).values(body=migrated))
