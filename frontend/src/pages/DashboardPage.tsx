import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Code2, LayoutDashboard, PlayCircle, Workflow } from "lucide-react";
import { api, commandRequestOutcome, getSession, realtimeUrl } from "../lib/api";
import type { CommandResult, Dashboard, Device, Telemetry } from "../lib/types";
import { Widget } from "../components/widgets/Widget";
import { desktopWidgetPlacement } from "../lib/dashboardLayout";
import { commandStatusLabel, pendingCommand, reliableCommand } from "../lib/boardTest";

function widgetCellStyle(widget: Dashboard["widgets"][number], widgets: Dashboard["widgets"]): React.CSSProperties {
  const rows = Number.isFinite(widget.h) ? Math.max(1, Math.min(6, widget.h)) : 3;
  return {
    ...desktopWidgetPlacement(widget, widgets.filter((item) => item !== widget)),
    ["--widget-height-font" as string]: `${6 + rows * 3}px`
  };
}

export function DashboardPage({
  projectId,
  devices,
  onCreateDashboard,
  onPreviewDemo,
  showConnectionStatus = true,
  onReceivedTelemetry,
}: {
  projectId: string;
  devices: Device[];
  onCreateDashboard?: () => void;
  onPreviewDemo?: () => void;
  showConnectionStatus?: boolean;
  onReceivedTelemetry?: (projectId: string, readings: Telemetry[] | null) => void;
}) {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [latest, setLatest] = useState<Record<string, Telemetry>>({});
  const [deliveries, setDeliveries] = useState<Record<string, CommandResult & { deviceId: string; projectId: string }>>({});
  const sending = useRef(new Set<string>());
  const reliableDeviceKey = devices.filter((device) => device.command_delivery === "reliable").map((device) => device.id).sort().join(",");
  const edit = false;
  const [draggingId, setDraggingId] = useState<string>("");

  useEffect(() => {
    let mounted = true;
    setDashboard(null);
    Promise.all([api.dashboard(projectId), api.latest(projectId)])
      .then(([nextDashboard, readings]) => {
        if (!mounted) return;
        setDashboard(nextDashboard);
        onReceivedTelemetry?.(projectId, readings);
        const reliableIds = new Set(reliableDeviceKey.split(","));
        const live = readings.filter((reading) => !reliableIds.has(reading.device_id) || reading.origin !== "dashboard_command");
        const inputs = Object.entries(readPersistedDashboardInputs(projectId)).filter(([, reading]) => !reliableIds.has(reading.device_id));
        setLatest({ ...Object.fromEntries(live.map((reading) => [`${reading.device_id}:${reading.signal_id}`, reading])), ...Object.fromEntries(inputs) });
      })
      .catch(() => {
        if (mounted) {
          setDashboard({ id: `${projectId}-empty-dashboard`, project_id: projectId, name: "Dashboard", revision: 1, widgets: [] });
          onReceivedTelemetry?.(projectId, null);
        }
      });
    return () => {
      mounted = false;
    };
  }, [projectId, onReceivedTelemetry, reliableDeviceKey]);

  useEffect(() => {
    const token = getSession()?.access_token;
    if (!token || typeof WebSocket === "undefined") return;
    const ws = new WebSocket(realtimeUrl(projectId), ["heshiot.v1", `auth.${token}`]);
    ws.onmessage = (event) => {
      const parsed = JSON.parse(event.data);
      if (parsed.type === "telemetry") {
        const reading = parsed.payload as Telemetry;
        onReceivedTelemetry?.(projectId, [reading]);
        setLatest((current) => ({ ...current, [`${reading.device_id}:${reading.signal_id}`]: reading }));
      }
    };
    return () => ws.close();
  }, [projectId, onReceivedTelemetry]);

  useEffect(() => {
    const pending = Object.values(deliveries).filter((item) => item.projectId === projectId && item.command_id && pendingCommand(item.status));
    if (!pending.length) return;
    let active = true;
    const devices = [...new Set(pending.map((item) => item.deviceId))];
    async function refresh() {
      const logs = (await Promise.all(devices.map((device) => api.commandLogs(device).catch(() => [])))).flat();
      if (!active) return;
      setDeliveries((current) => {
        let updated = current;
        for (const [key, delivery] of Object.entries(current)) {
          const log = logs.find((item) => item.device_id === delivery.deviceId && item.command_id === delivery.command_id && reliableCommand(item));
          if (delivery.projectId === projectId && delivery.command_id && log && log.status !== delivery.status) {
            updated = { ...updated, [key]: { ...delivery, status: log.status } };
          }
        }
        return updated;
      });
    }
    const timer = window.setInterval(refresh, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [deliveries, projectId]);

  const sortedWidgets = useMemo(() => [...(dashboard?.widgets ?? [])].sort((a, b) => a.y - b.y || a.x - b.x), [dashboard]);

  if (!dashboard) return <div className="panel">Loading dashboard...</div>;

  function moveWidget(targetId: string) {
    if (!dashboard || !draggingId || draggingId === targetId) return;
    const widgets = [...dashboard.widgets];
    const from = widgets.findIndex((widget) => widget.id === draggingId);
    const to = widgets.findIndex((widget) => widget.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = widgets.splice(from, 1);
    widgets.splice(to, 0, moved);
    setDashboard({ ...dashboard, widgets: widgets.map((widget, index) => ({ ...widget, x: (index % 4) * 3, y: Math.floor(index / 4) * 3 })) });
  }

  function updateCommandReading(widget: Dashboard["widgets"][number], value: unknown) {
    const key = `${widget.deviceId}:${widget.signal_id}`;
    const prior = deliveries[widget.id];
    if (sending.current.has(key) || (prior?.projectId === projectId && pendingCommand(prior.status))) return;
    sending.current.add(key);
    const show = (result: CommandResult) => setDeliveries((current) => ({ ...current, [widget.id]: { ...result, deviceId: widget.deviceId, projectId } }));
    void api.command(widget.deviceId, widget.signal_id, value).then((result) => {
      if (reliableCommand(result) || result.status !== "published") {
        show(result);
        return;
      }
      const now = new Date().toISOString();
      const nextReading: Telemetry = {
        id: `command-${widget.deviceId}-${widget.signal_id}`,
        device_id: widget.deviceId,
        signal_id: widget.signal_id,
        value,
        unit: widget.unit,
        origin: "dashboard_command",
        observed_at: now,
        server_at: now
      };
      setLatest((current) => ({ ...current, [key]: nextReading }));
      persistDashboardInput(projectId, nextReading);
    }).catch((error: unknown) => show({ status: commandRequestOutcome(error) })).finally(() => sending.current.delete(key));
  }

  return (
    <section className="overview-page hesh-operation-surface" data-ui-mode="operation">
      {sortedWidgets.length === 0 ? (
        <DashboardEmptyState onCreateDashboard={onCreateDashboard} onPreviewDemo={onPreviewDemo} />
      ) : (
        <>
          {showConnectionStatus && <DashboardConnectionStatus devices={devices} />}
          <div className={edit ? "layout edit-mode gemini-widget-canvas" : "layout gemini-widget-canvas"} data-testid="gemini-widget-canvas">
            {sortedWidgets.map((widget) => (
              <div
                className="grid-cell"
                draggable={edit}
                onDragStart={() => setDraggingId(widget.id)}
                onDragOver={(event) => edit && event.preventDefault()}
                onDrop={() => moveWidget(widget.id)}
                style={widgetCellStyle(widget, sortedWidgets)}
                key={widget.id}
              >
                <Widget config={widget} reading={latest[`${widget.deviceId}:${widget.signal_id}`]} devices={devices} onCommand={updateCommandReading} historyMode="account" />
                {deliveries[widget.id]?.projectId === projectId && <small role="status" className="command-log-status">{commandStatusLabel(deliveries[widget.id].status)}</small>}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function LocalDashboardPage({
  projectId,
  initialDashboard,
  initialLatest,
  devices,
  showConnectionStatus = true
}: {
  projectId: string;
  initialDashboard: Dashboard;
  initialLatest: Record<string, Telemetry>;
  devices: Device[];
  showConnectionStatus?: boolean;
}) {
  const [dashboard, setDashboard] = useState<Dashboard>(initialDashboard);
  const [latest, setLatest] = useState<Record<string, Telemetry>>(initialLatest);
  const edit = false;
  const [draggingId, setDraggingId] = useState("");
  const sortedWidgets = useMemo(() => [...dashboard.widgets].sort((a, b) => a.y - b.y || a.x - b.x), [dashboard]);

  useEffect(() => {
    setDashboard(initialDashboard);
    setLatest({ ...initialLatest, ...readPersistedDashboardInputs(projectId) });
  }, [initialDashboard, initialLatest, projectId]);

  useEffect(() => {
    let mounted = true;
    async function loadLatest() {
      try {
        const readings = await api.demoLatest(projectId);
        if (mounted) setLatest((current) => ({ ...current, ...readings, ...readPersistedDashboardInputs(projectId) }));
      } catch {
        // Keep simulator data available when the backend is not running yet.
      }
    }
    void loadLatest();
    const id = window.setInterval(loadLatest, 3000);
    return () => {
      mounted = false;
      window.clearInterval(id);
    };
  }, [projectId]);

  function moveWidget(targetId: string) {
    if (!draggingId || draggingId === targetId) return;
    const widgets = [...dashboard.widgets];
    const from = widgets.findIndex((widget) => widget.id === draggingId);
    const to = widgets.findIndex((widget) => widget.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = widgets.splice(from, 1);
    widgets.splice(to, 0, moved);
    setDashboard({ ...dashboard, widgets: widgets.map((widget, index) => ({ ...widget, x: (index % 4) * 3, y: Math.floor(index / 4) * 3 })) });
  }

  function updateLocalCommandReading(widget: Dashboard["widgets"][number], value: unknown) {
    const key = `${widget.deviceId}:${widget.signal_id}`;
    setLatest((current) => ({
      ...current,
      [key]: {
        id: current[key]?.id ?? `local-command-${widget.deviceId}-${widget.signal_id}`,
        device_id: widget.deviceId,
        signal_id: widget.signal_id,
        value,
        unit: widget.unit,
        observed_at: new Date().toISOString(),
        server_at: new Date().toISOString()
      }
    }));
    persistDashboardInput(projectId, {
      id: latest[key]?.id ?? `local-command-${widget.deviceId}-${widget.signal_id}`,
      device_id: widget.deviceId,
      signal_id: widget.signal_id,
      value,
      unit: widget.unit,
      observed_at: new Date().toISOString(),
      server_at: new Date().toISOString()
    });
    void api.demoCommand(widget.deviceId, widget.signal_id, value).catch(() => undefined);
  }

  return (
    <section className="overview-page hesh-operation-surface" data-ui-mode="operation">
      {showConnectionStatus && <DashboardConnectionStatus devices={devices} />}
      <div className={edit ? "layout edit-mode gemini-widget-canvas" : "layout gemini-widget-canvas"} data-testid="gemini-widget-canvas">
        {sortedWidgets.map((widget) => (
          <div
            className="grid-cell"
            draggable={edit}
            onDragStart={() => setDraggingId(widget.id)}
            onDragOver={(event) => edit && event.preventDefault()}
            onDrop={() => moveWidget(widget.id)}
            style={widgetCellStyle(widget, sortedWidgets)}
            key={widget.id}
          >
            <Widget config={widget} reading={latest[`${widget.deviceId}:${widget.signal_id}`]} devices={devices} onCommand={updateLocalCommandReading} historyMode="demo" />
          </div>
        ))}
      </div>
    </section>
  );
}

function dashboardInputStorageKey(projectId: string) {
  return `spark_iot_dashboard_inputs:${projectId}`;
}

function readPersistedDashboardInputs(projectId: string): Record<string, Telemetry> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(dashboardInputStorageKey(projectId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Telemetry & { channel?: string }>;
    if (!parsed || typeof parsed !== "object") return {};
    const readings: Record<string, Telemetry> = {};
    for (const reading of Object.values(parsed)) {
      if (!reading || typeof reading.device_id !== "string") continue;
      const { channel, ...rest } = reading;
      const id = reading.signal_id ?? channel;
      if (typeof id !== "string") continue;
      const signal_id = id.replace(/^V([0-9]+)$/, "S$1");
      const key = `${reading.device_id}:${signal_id}`;
      if (!readings[key] || readings[key].observed_at <= reading.observed_at) readings[key] = { ...rest, signal_id };
    }
    return readings;
  } catch {
    return {};
  }
}

function persistDashboardInput(projectId: string, reading: Telemetry) {
  if (typeof window === "undefined") return;
  const key = `${reading.device_id}:${reading.signal_id}`;
  const current = readPersistedDashboardInputs(projectId);
  window.localStorage.setItem(dashboardInputStorageKey(projectId), JSON.stringify({ ...current, [key]: reading }));
}

export function DashboardConnectionStatus({ devices }: { devices: Device[] }) {
  const onlineDevices = devices.filter((device) => device.is_online);
  const state = devices.length === 0
    ? "no-devices"
    : onlineDevices.length === devices.length
      ? "online"
      : onlineDevices.length === 0
        ? "offline"
        : "partial";
  const label = state === "online"
    ? "Connected"
    : state === "partial"
      ? "Partially connected"
      : state === "offline"
        ? "Offline"
        : "No devices";
  const detail = state === "online"
    ? onlineDevices.length === 1
      ? `${onlineDevices[0].name} is online`
      : `${onlineDevices.length} devices are online`
    : state === "partial"
      ? `${onlineDevices.length} of ${devices.length} devices online`
      : state === "offline"
        ? `${devices.length} ${devices.length === 1 ? "device is" : "devices are"} offline`
        : "Provision a device to start live telemetry";

  return (
    <div className={`dashboard-connection-status ${state}`} role="status" aria-label="Device connection">
      <span className="status-dot" aria-hidden="true" />
      <span>
        <strong>{label}</strong>
        <small>{detail}</small>
      </span>
    </div>
  );
}

function DashboardEmptyState({
  onCreateDashboard,
  onPreviewDemo,
}: {
  onCreateDashboard?: () => void;
  onPreviewDemo?: () => void;
}) {
  return (
    <div className="dashboard-empty-stage">
      <div className="dashboard-empty-card" data-testid="dashboard-empty-card">
        <div className="dashboard-empty-copy">
          <span className="section-kicker">Dashboard not created</span>
          <h2>Create your first dashboard</h2>
          <p>Start with a template, create a project, map signals, then provision a device. HeshIoT will generate the live dashboard and Arduino-ready code.</p>
          <div className="dashboard-empty-actions">
            <button className="primary" type="button" onClick={onCreateDashboard}>
              <LayoutDashboard size={17} /> Create dashboard
            </button>
            <button type="button" onClick={onPreviewDemo}>
              <PlayCircle size={17} /> View demo dashboard
            </button>
          </div>
        </div>
        <ol className="dashboard-empty-flow" aria-label="Next steps to a live dashboard">
          <li className="dashboard-empty-flow-step">
            <span className="dashboard-empty-flow-icon"><Workflow size={18} /></span>
            <span><strong>Template</strong><small>Board model and signals</small></span>
            <ArrowRight className="dashboard-empty-flow-arrow" size={16} aria-hidden="true" />
          </li>
          <li className="dashboard-empty-flow-step">
            <span className="dashboard-empty-flow-icon"><Code2 size={18} /></span>
            <span><strong>Device code</strong><small>ESP32 / ESP8266 sketch</small></span>
            <ArrowRight className="dashboard-empty-flow-arrow" size={16} aria-hidden="true" />
          </li>
          <li className="dashboard-empty-flow-step">
            <span className="dashboard-empty-flow-icon"><LayoutDashboard size={18} /></span>
            <span><strong>Live dashboard</strong><small>MQTT widgets online</small></span>
          </li>
        </ol>
      </div>
    </div>
  );
}
