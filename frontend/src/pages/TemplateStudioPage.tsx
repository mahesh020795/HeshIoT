import BaseGridLayout, { type Layout, WidthProvider } from "react-grid-layout/legacy";
import "react-grid-layout/css/styles.css";
import {
  Bell,
  CheckCircle2,
  ClipboardCopy,
  Copy,
  Cpu,
  Database,
  Download,
  Expand,
  GripVertical,
  Grid2X2Plus,
  LayoutDashboard,
  Play,
  Plus,
  Save,
  SlidersHorizontal,
  Sparkles,
  TerminalSquare,
  Trash2,
  Wand2
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type React from "react";
import { SparkSelect } from "../components/SparkSelect";
import { copyText } from "../lib/clipboard";
import { fitsWidgetSlot } from "../lib/dashboardLayout";
import type { Datastream, Device, DeviceTemplate, TemplateAlertStatus, TemplateNotification, WidgetConfig } from "../lib/types";
import { api } from "../lib/api";
import { Widget } from "../components/widgets/Widget";
import type { Telemetry } from "../lib/types";

const GridLayout = WidthProvider(BaseGridLayout);
// Keep drag operations positional: dropping one widget must not cause RGL to
// re-pack or push every widget that happens to be in its path.
export const DASHBOARD_GRID_BEHAVIOR = {
  compactType: null,
  preventCollision: false,
  allowOverlap: true
} as const;
const widgetLibraryGroups = [
  { title: "Input widgets", kind: "Input", caption: "Send values or commands to the board", types: ["switch", "push_button", "time", "schedule"] },
  { title: "Output widgets", kind: "Output", caption: "Display telemetry, media and board status", types: ["gauge", "meter", "value", "tank_level", "flood_level", "threshold_monitor", "led", "chart", "gps", "camera", "serial_lcd", "battery", "signal"] }
] as const;
const PRO_WIDGET_LIMIT = 30;
const PUBLIC_MQTT_HOST = import.meta.env.VITE_MQTT_HOST || "broker.example.invalid";
const configuredMqttPort = Number(import.meta.env.VITE_MQTT_PORT ?? 1883);
const PUBLIC_MQTT_PORT = Number.isInteger(configuredMqttPort) && configuredMqttPort >= 1 && configuredMqttPort <= 65535
  ? configuredMqttPort
  : 1883;
const dataTypes: Datastream["dataType"][] = ["integer", "float", "string", "boolean", "gps", "image", "time", "date"];
const boards: DeviceTemplate["board"][] = ["ESP32", "ESP8266", "Arduino", "Raspberry Pi Pico", "STM32"];
const stepConfig = [
  { id: "Setup", label: "Setup", caption: "Product model", icon: SlidersHorizontal },
  { id: "Migrate", label: "Migrate", caption: "Blynk import", icon: Wand2 },
  { id: "Datastreams", label: "Signals", caption: "Readings and commands", icon: Database },
  { id: "Dashboard", label: "Dashboard", caption: "Canvas builder", icon: LayoutDashboard },
  { id: "Notifications", label: "Notifications", caption: "Alert logic", icon: Bell },
  { id: "Code", label: "Code", caption: "Arduino sketch", icon: TerminalSquare },
  { id: "Simulator", label: "Simulator", caption: "Demo payloads", icon: Play }
] as const;
type StudioStep = (typeof stepConfig)[number]["id"];

export function TemplateStudioPage({
  templates,
  selectedTemplateId,
  initialStep = "Setup",
  device,
  accountMode = false,
  projectDevices = [],
  onSelectDevice,
  latest,
  saveState,
  saveError,
  onSave,
  onChange,
  onVerifyReading,
  onViewDashboard
}: {
  templates: DeviceTemplate[];
  selectedTemplateId: string;
  initialStep?: StudioStep;
  device?: Device;
  accountMode?: boolean;
  projectDevices?: Device[];
  onSelectDevice?: (id: string) => void;
  latest: Record<string, Telemetry>;
  saveState: "saved" | "unsaved" | "saving" | "error";
  saveError?: string;
  onSave: () => void;
  onChange: (template: DeviceTemplate) => void;
  onVerifyReading?: () => void;
  onViewDashboard?: () => void;
}) {
  const template = templates.find((item) => item.id === selectedTemplateId) ?? templates[0];
  const [activeStep, setActiveStep] = useState<StudioStep>(initialStep);
  const [selectedWidgetId, setSelectedWidgetId] = useState(template.dashboard.widgets[0]?.id ?? "");
  const [fullBuilder, setFullBuilder] = useState(false);
  const [migrationText, setMigrationText] = useState("S0 Temperature float C 0 100\nS1 Humidity integer % 0 100\nS2 Pump boolean\nS3 GPS gps\nS4 Camera image");
  const [simulatorEvent, setSimulatorEvent] = useState<{ signal_id: string; value: string; at: string } | null>(null);
  const [widgetAddStatus, setWidgetAddStatus] = useState("");
  const [alertStatus, setAlertStatus] = useState<TemplateAlertStatus[]>([]);
  const [alertStatusUnavailable, setAlertStatusUnavailable] = useState(false);
  useEffect(() => {
    if (!accountMode || activeStep !== "Notifications") return;
    let active = true;
    async function loadStatus() {
      try {
        const rows = await api.templateAlertStatus(template.id);
        if (active) { setAlertStatus(rows); setAlertStatusUnavailable(false); }
      } catch {
        if (active) setAlertStatusUnavailable(true);
      }
    }
    void loadStatus();
    const timer = window.setInterval(loadStatus, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [accountMode, activeStep, template.id, template.revision]);
  const selectedWidget = template.dashboard.widgets.find((widget) => widget.id === selectedWidgetId);
  const selectedDatastream = template.signals.find((stream) => stream.id === selectedWidget?.signalRecordId);
  const layout = useMemo(() => template.dashboard.widgets.map((widget) => ({ i: widget.id, x: widget.x, y: widget.y, w: widget.w, h: widget.h, minW: 2, minH: 2 })), [template.dashboard.widgets]);
  const code = useMemo(() => buildArduinoSketch(template, device), [template, device]);
  const sketchFileName = useMemo(() => `${sanitizeSketchName(template.name)}_SparkIoT.ino`, [template.name]);
  const [copyState, setCopyState] = useState<"idle" | "copied">("idle");
  const saveLabel = saveState === "saving" ? "Saving..." : saveState === "saved" ? "Saved" : saveState === "error" ? "Save failed" : "Unsaved changes";
  const tokenLabel = device ? (device.token ?? "Token hidden after first issue") : "YOUR_DEVICE_TOKEN";
  const unboundWidgetCount = device ? template.dashboard.widgets.filter((widget) => widget.deviceId !== device.id).length : template.dashboard.widgets.length;
  const isDeviceBound = Boolean(device && unboundWidgetCount === 0);

  function patchTemplate(patch: Partial<DeviceTemplate>) {
    onChange({ ...template, ...patch });
  }

  function bindDashboardToDevice() {
    if (!device) return;
    const widgets = template.dashboard.widgets.map((widget) => ({ ...widget, deviceId: device.id }));
    onChange({ ...template, dashboard: { ...template.dashboard, widgets } });
  }

  function updateDatastream(id: string, patch: Partial<Datastream>) {
    const signals = template.signals.map((stream) => stream.id === id ? { ...stream, ...patch } : stream);
    const widgets = template.dashboard.widgets.map((widget) => {
      const stream = signals.find((item) => item.id === widget.signalRecordId);
      return stream ? { ...widget, title: stream.name, signal_id: stream.signal_id, unit: stream.unit, min: stream.min, max: stream.max, color: stream.color } : widget;
    });
    onChange({ ...template, signals, dashboard: { ...template.dashboard, widgets } });
  }

  function addDatastream(seed?: Partial<Datastream>) {
    const stream = createDatastream(template.signals, seed);
    onChange({ ...template, signals: [...template.signals, stream] });
  }

  function applyMigration() {
    const imported = parseMigration(migrationText);
    if (!imported.length) return;
    const existing = new Map(template.signals.map((stream) => [stream.signal_id, stream]));
    const signals = imported.map((item) => ({
      ...item, id: existing.get(item.signal_id)?.id ?? clientId("ds"),
      color: item.color ?? existing.get(item.signal_id)?.color ?? colorForType(item.dataType)
    }));
    const widgets = signals.slice(0, 10).map((stream, index) => {
      const type = widgetForType(stream.dataType);
      const isWide = type === "gps" || type === "camera";
      return hydrateWidget({ id: clientId("w"), type, title: stream.name, signalRecordId: stream.id, x: (index % 4) * 3, y: Math.floor(index / 4) * 3, w: isWide ? 6 : 3, h: isWide ? 3 : 2, deviceId: "", signal_id: "" }, stream, device);
    });
    const ids = new Set(signals.map((item) => item.id));
    onChange({ ...template, signals, notifications: template.notifications.filter((rule) => ids.has(rule.signalRecordId)), dashboard: { ...template.dashboard, widgets } });
    setActiveStep("Code");
  }

  function autoGenerateFromPrompt() {
    const lower = `${template.name} ${template.description}`.toLowerCase();
    const generated = lower.includes("camera") || lower.includes("gps") || lower.includes("irrigation")
      ? "S0 Temperature float C 0 100\nS1 Soil_Moisture integer % 0 100\nS2 Pump boolean\nS3 GPS gps\nS4 Camera image\nS5 Serial string"
      : "S0 Sensor_Value float unit 0 100\nS1 Relay boolean\nS2 Status string\nS3 Battery integer % 0 100";
    setMigrationText(generated);
    setActiveStep("Migrate");
  }

  function addWidget(type: string, signalRecordId?: string) {
    if (template.dashboard.widgets.length >= PRO_WIDGET_LIMIT) {
      setWidgetAddStatus(`Current Pro dashboard limit reached: ${PRO_WIDGET_LIMIT} widgets. Remove a widget before adding another.`);
      return;
    }
    const preferredType = dataTypeForWidgetType(type);
    const widgetDefaults = widgetDefaultsForType(type);
    const defaultName = defaultNameForWidgetType(type);
    const existingStream =
      (signalRecordId ? template.signals.find((item) => item.id === signalRecordId) : undefined) ??
      (isSmartLevelWidget(type)
        ? template.signals.find((item) => item.name.toLowerCase() === defaultName.toLowerCase())
        : template.signals.find((item) => item.dataType === preferredType));
    const stream = existingStream ?? createDatastream(template.signals, {
      name: defaultName,
      dataType: preferredType,
      unit: widgetDefaults.unit ?? (preferredType === "boolean" || preferredType === "gps" || preferredType === "image" || preferredType === "string" ? "" : "unit"),
      min: widgetDefaults.min ?? (preferredType === "boolean" ? 0 : preferredType === "gps" || preferredType === "image" || preferredType === "string" ? undefined : 0),
      max: widgetDefaults.max ?? (preferredType === "boolean" ? 1 : preferredType === "gps" || preferredType === "image" || preferredType === "string" ? undefined : 100),
      color: widgetDefaults.color ?? colorForType(preferredType)
    });
    const signals = existingStream ? template.signals : [...template.signals, stream];
    const isWide = type === "chart" || type === "gps" || type === "camera" || type === "flood_level";
    const isTall = type === "chart" || type === "gps" || type === "camera" || type === "schedule" || type === "tank_level" || type === "threshold_monitor" || type === "flood_level";
    const widget = hydrateWidget({
      id: clientId("w"),
      type,
      title: stream.name,
      x: 0,
      y: nextWidgetRow(template.dashboard.widgets),
      w: isWide ? 6 : 3,
      h: isTall ? 3 : 2,
      deviceId: "",
      signal_id: "",
      ...widgetDefaults,
      ...(type === "schedule" ? { days: ["mon", "wed", "fri"], timeSlots: ["06:00", "12:00", "18:00"], maxTimeSlots: 3 } : {})
    }, stream, device);
    onChange({ ...template, signals, dashboard: { ...template.dashboard, widgets: [...template.dashboard.widgets, widget] } });
    setSelectedWidgetId(widget.id);
    setWidgetAddStatus(`${widget.title} widget added to canvas. Save the template to keep it.`);
  }

  function updateWidget(id: string, patch: Partial<WidgetConfig>) {
    const widgets = template.dashboard.widgets.map((widget) => widget.id === id ? { ...widget, ...patch } : widget);
    onChange({ ...template, dashboard: { ...template.dashboard, widgets } });
  }

  function duplicateWidget() {
    if (!selectedWidget) return;
    const copy = { ...selectedWidget, id: clientId("w"), x: 0, y: nextWidgetRow(template.dashboard.widgets), title: `${selectedWidget.title} Copy` };
    onChange({ ...template, dashboard: { ...template.dashboard, widgets: [...template.dashboard.widgets, copy] } });
    setSelectedWidgetId(copy.id);
  }

  function deleteWidget() {
    if (!selectedWidget) return;
    const widgets = template.dashboard.widgets.filter((widget) => widget.id !== selectedWidget.id);
    onChange({ ...template, dashboard: { ...template.dashboard, widgets } });
    setSelectedWidgetId(widgets[0]?.id ?? "");
  }

  function applyLayout(nextLayout: Layout) {
    let changed = false;
    const widgets = template.dashboard.widgets.map((widget) => {
      const item = nextLayout.find((layoutItem) => layoutItem.i === widget.id);
      if (!item || (item.x === widget.x && item.y === widget.y && item.w === widget.w && item.h === widget.h)) return widget;
      changed = true;
      return { ...widget, x: item.x, y: item.y, w: item.w, h: item.h };
    });
    if (changed) onChange({ ...template, dashboard: { ...template.dashboard, widgets } });
  }

  function addNotification(seed?: Partial<TemplateNotification>) {
    const existingStream = template.signals.find((item) => item.id === seed?.signalRecordId) ?? template.signals[0];
    const stream = existingStream ?? createDatastream(template.signals, { name: "Alert Value", dataType: "float", min: 0, max: 100, color: "#2563eb" });
    const notification: TemplateNotification = {
      id: clientId("rule"),
      name: seed?.name ?? `${stream.name} Alert`,
      signalRecordId: stream.id,
      deviceId: device?.id ?? null,
      operator: seed?.operator ?? ">",
      threshold: seed?.threshold ?? stream.max ?? 1,
      channel: seed?.channel ?? "push",
      cooldownMinutes: seed?.cooldownMinutes ?? 15
    };
    onChange({ ...template, signals: existingStream ? template.signals : [...template.signals, stream], notifications: [...template.notifications, notification] });
  }

  function updateNotification(id: string, patch: Partial<TemplateNotification>) {
    onChange({ ...template, notifications: template.notifications.map((rule) => rule.id === id ? { ...rule, ...patch } : rule) });
  }

  async function copySketch() {
    const copied = await copyText(code);
    if (!copied) return;
    setCopyState("copied");
    window.setTimeout(() => setCopyState("idle"), 1600);
  }

  function downloadSketch() {
    const blob = new Blob([code], { type: "text/x-arduino;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = sketchFileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function runDemoEvent() {
    const stream = template.signals[0];
    if (!stream) return;
    setSimulatorEvent({
      signal_id: stream.signal_id,
      value: sampleValue(stream),
      at: new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date())
    });
  }

  return (
    <section className={`studio spark-studio${fullBuilder ? " studio-fullscreen" : ""}${activeStep === "Dashboard" ? " studio-layout-workspace" : ""}`} data-testid="template-studio" data-ui-mode="operation">
      <header className="wizard-header studio-system-header" data-testid="template-studio-header">
        <div className="wizard-title">
          <div className="studio-mark"><Cpu size={24} /></div>
          <div>
            <span className="eyebrow">HeshIoT Template Studio</span>
            <h2>{template.name}</h2>
            <p>Configure what your devices send, what the dashboard shows, and how the board connects.</p>
          </div>
        </div>
        <div className="wizard-stats">
          <span className={`save-state ${saveState}`}>{saveLabel}</span>
          <span><strong>{template.signals.length}</strong> signals</span>
          <span><strong>{template.dashboard.widgets.length}</strong> widgets</span>
          <span><strong>{template.notifications.length}</strong> alerts</span>
          <button className="primary small studio-progress-action" data-testid="studio-primary-action" type="button" onClick={activeStep === "Dashboard" && onViewDashboard ? onViewDashboard : onSave} disabled={saveState === "saving"}><Save size={16} />{saveState === "saving" ? "Saving" : activeStep === "Dashboard" && onViewDashboard ? saveState === "saved" ? "View dashboard" : "Save and view dashboard" : "Save"}</button>
          <button className="small studio-edit-action" type="button" onClick={() => setFullBuilder((value) => !value)}><Expand size={16} />{fullBuilder ? "Exit full builder" : "Full builder"}</button>
        </div>
      </header>
      {onSelectDevice && projectDevices.length > 1 && <SparkSelect ariaLabel="Board for setup and testing" value={device?.id ?? ""} onChange={onSelectDevice} options={projectDevices.map((board) => ({ value: board.id, label: board.name }))} />}
      {saveState === "error" && saveError && <div className="save-error-banner">{saveError}</div>}

      <section className={`device-binding-panel ${isDeviceBound ? "bound" : "needs-binding"}`} data-testid="template-device-binding">
        <Cpu size={18} />
        <div>
          <span className="section-kicker">Device binding</span>
          <strong>{device ? (isDeviceBound ? `Dashboard bound to ${device.name}` : "Dashboard needs device binding") : "No device provisioned for this project"}</strong>
          <p>
            {device
              ? isDeviceBound
                ? `${template.dashboard.widgets.length} widgets are mapped to ${device.id}. Code, telemetry and dashboard channels now point to the same board.`
                : `${unboundWidgetCount} widget${unboundWidgetCount === 1 ? "" : "s"} still need to be mapped to ${device.name} before testing with hardware.`
              : "Create a device first so HeshIoT can generate exact MQTT topics, widget bindings and Arduino credentials."}
          </p>
        </div>
        {device && !isDeviceBound && (
          <button className="primary small" type="button" onClick={bindDashboardToDevice}>
            Bind dashboard to {device.name}
          </button>
        )}
      </section>

      <nav className="wizard-steps studio-system-steps" aria-label="Template setup steps">
        {stepConfig.map((step, index) => {
          const Icon = step.icon;
          const activeIndex = stepConfig.findIndex((item) => item.id === activeStep);
          const state = index < activeIndex ? "complete" : index === activeIndex ? "active" : "pending";
          return (
            <button key={step.id} className={`wizard-step ${state}`} aria-label={`${step.label} ${step.caption}`} aria-current={state === "active" ? "step" : undefined} onClick={() => setActiveStep(step.id)}>
              <span className="step-icon"><Icon size={17} /></span>
              <span className="step-copy"><strong>{step.label}</strong><small>{step.caption}</small></span>
            </button>
          );
        })}
      </nav>

      {activeStep === "Setup" && (
        <section className="studio-panel template-setup">
          <div className="setup-hero">
            <div>
              <span className="section-kicker">Product model studio</span>
              <h3>Start with the device your customer actually owns</h3>
              <p>Name the template, choose the board, then use accelerators to generate common HeshIoT project structures faster than a manual Blynk setup.</p>
            </div>
            <div className="setup-metrics">
              <span><strong>{template.board}</strong><small>Board</small></span>
              <span><strong>10</strong><small>Pro projects</small></span>
              <span><strong>30d</strong><small>Data retention</small></span>
            </div>
          </div>
          <div className="studio-section">
            <div className="section-title"><h2>Template setup</h2><button className="studio-edit-action" onClick={autoGenerateFromPrompt}><Sparkles size={16} />Suggest starter pins</button></div>
            <div className="template-fields">
              <label>Name<input aria-label="Template name" value={template.name} onChange={(event) => patchTemplate({ name: event.target.value })} /></label>
              <label>
                Board
                <SparkSelect
                  ariaLabel="Template setup board"
                  value={template.board}
                  onChange={(value) => patchTemplate({ board: value as DeviceTemplate["board"] })}
                  options={boards.map((board) => ({ value: board, label: board }))}
                />
              </label>
            </div>
            <label>Description<input value={template.description} onChange={(event) => patchTemplate({ description: event.target.value })} /></label>
          </div>
          <div className="section-title quick-template-title">
            <div>
              <span className="section-kicker">Template accelerators</span>
              <h2>Fast-start project types</h2>
            </div>
          </div>
          <div className="quick-template-grid">
            {["Smart Irrigation", "GPS Tracker", "ESP32-CAM Security", "Energy Monitor"].map((name) => <button className="quick-template-card" key={name} onClick={() => { patchTemplate({ name, description: `${name} starter template for ${template.board}` }); setActiveStep("Migrate"); }}><Wand2 size={16} /><span>{name}</span><small>Generate pins and dashboard starter</small></button>)}
          </div>
        </section>
      )}

      {activeStep === "Migrate" && (
        <section className="studio-panel two-column-panel">
          <div className="studio-section">
            <div className="migration-hero">
              <span className="section-kicker">Migration from Blynk</span>
              <h3>Import Blynk Virtual Pins</h3>
              <p>Import Blynk Virtual Pins as HeshIoT Signals. The number stays the same, but the ID switches to S.</p>
            </div>
            <div className="section-title"><h2>Blynk migration helper</h2><button className="small studio-edit-action" onClick={applyMigration}><Wand2 size={16} />Import as signals</button></div>
            <p className="format-guide">Format: <strong>source ID, name, type, unit, min, max</strong>. The preview shows each new HeshIoT signal ID.</p>
            <textarea className="migration-textarea" value={migrationText} onChange={(event) => setMigrationText(event.target.value)} />
          </div>
          <div className="studio-section">
            <h2>Signal import preview</h2>
            <div className="migration-preview">
              {parseMigration(migrationText).map((stream) => <div key={stream.signal_id}><strong>{stream.signal_id}</strong><span>{stream.name}</span><small>{stream.dataType}{stream.unit ? ` / ${stream.unit}` : ""}</small></div>)}
            </div>
          </div>
        </section>
      )}

      {activeStep === "Datastreams" && (
        <section className="studio-panel">
          <div className="section-title pro-section-title">
            <div>
              <span className="section-kicker">Device schema</span>
              <h2>Device signals</h2>
              <p>Define the data contract your firmware, dashboard widgets and alerts will use.</p>
            </div>
            <button className="small studio-edit-action" type="button" title="Add signal" onClick={() => addDatastream()}><Plus size={16} />Add signal</button>
          </div>
          <div className="datastream-registry-hero">
            <div>
              <span className="section-kicker">Signal registry</span>
              <h3>Firmware-safe signal map</h3>
              <p>Each row becomes a stable HeshIoT signal used by Arduino code, MQTT topics, dashboard widgets and notification rules.</p>
            </div>
            <div className="registry-metrics">
              <span><strong>{template.signals.length}/64</strong><small>Configured signals</small></span>
              <span><strong>{new Set(template.signals.map((stream) => stream.dataType)).size}</strong><small>Data types</small></span>
              <span><strong>{template.signals.filter((stream) => stream.unit).length}</strong><small>With units</small></span>
            </div>
          </div>
          <DatastreamEditor streams={template.signals} onChange={updateDatastream} />
        </section>
      )}

      {activeStep === "Dashboard" && (
        <DashboardBuilder
          template={template}
          device={device}
          latest={latest}
          layout={layout}
          widgetAddStatus={widgetAddStatus}
          selectedWidgetId={selectedWidgetId}
          selectedWidget={selectedWidget}
          selectedDatastream={selectedDatastream}
          onSelect={setSelectedWidgetId}
          onLayout={applyLayout}
          onAddWidget={addWidget}
          onUpdateWidget={updateWidget}
          onDuplicate={duplicateWidget}
          onDelete={deleteWidget}
          saveState={saveState}
          onSave={onSave}
        />
      )}

      {activeStep === "Notifications" && (
        <section className="studio-panel">
          <div className="section-title pro-section-title">
            <div>
              <span className="section-kicker">Automation</span>
              <h2>Notification builder</h2>
              <p>Create event rules that feel simple for students but are structured like a real IoT operations tool.</p>
            </div>
            <button className="small studio-edit-action" type="button" onClick={() => addNotification()}><Plus size={16} />Add rule</button>
          </div>
          <div className="alert-center-hero">
            <div>
              <span className="section-kicker">Alert operations center</span>
              <h3>Push-safe rule engine</h3>
              <p>Build Blynk-style push notifications with production controls: clear trigger logic, delivery channel, cooldown and rule status.</p>
            </div>
            <div className="alert-metrics">
              <span><strong>{template.notifications.length}</strong><small>Rules</small></span>
              <span><strong>{template.notifications.filter((rule) => rule.channel === "push").length}</strong><small>Push alerts</small></span>
              <span><strong>{template.notifications.length ? Math.min(...template.notifications.map((rule) => rule.cooldownMinutes)) : 0}m</strong><small>Fastest cooldown</small></span>
            </div>
          </div>
          <div className="notification-builder studio-system-rules" data-testid="notification-builder">
            {template.notifications.map((rule) => (
              <div key={rule.id}>
                <NotificationRule rule={rule} streams={template.signals} onChange={updateNotification} />
                {accountMode && <>
                  <SparkSelect ariaLabel={`${rule.name} target board`} value={rule.deviceId || "all"} onChange={(id) => updateNotification(rule.id, { deviceId: id === "all" ? null : id })} options={[{ value: "all", label: "All project boards" }, ...projectDevices.map((item) => ({ value: item.id, label: item.name }))]} />
                  <p>{saveState !== "saved" ? "Save changes to activate this rule." : alertStatusUnavailable ? "Rule status unavailable." : "Latest evaluation by board"}</p>
                  {saveState === "saved" && !alertStatusUnavailable && (() => {
                    const rows = alertStatus.filter((row) => row.rule_id === rule.id);
                    return rows.length ? <ul>{rows.map((row) => <li key={row.device_id}>{projectDevices.find((item) => item.id === row.device_id)?.name ?? "Board"}: {alertStatusLabel(row.status)} · {new Date(row.evaluated_at).toLocaleString()}{row.triggered_at ? ` · Last triggered ${new Date(row.triggered_at).toLocaleString()}` : ""}{row.delivery_status && row.delivery_status !== row.status ? ` · Last delivery: ${alertStatusLabel(row.delivery_status)}` : ""}</li>)}</ul> : <p>No evaluations yet. Save the rule and send a matching reading.</p>;
                  })()}
                </>}
                <button type="button" aria-label={`Remove ${rule.name} rule`} onClick={() => patchTemplate({ notifications: template.notifications.filter((item) => item.id !== rule.id) })}>Remove rule</button>
              </div>
            ))}
          </div>
        </section>
      )}

      {activeStep === "Code" && (
        <section className="studio-panel two-column-panel">
          {onVerifyReading && (
            <div className="connection-guide connection-guide-wide">
              <div>
                <span className="section-kicker">Connect a device · 2 of 3</span>
                <h2>Upload your sketch</h2>
                <p>Install the latest SparkIoT library for tracked acknowledgements. Download the sketch, add your Wi-Fi details, and upload it in Arduino IDE. Then check that HeshIoT receives a reading.</p>
              </div>
              <button className="primary" type="button" onClick={onVerifyReading}>Verify first reading</button>
            </div>
          )}
          <div className="studio-section">
            <div className="code-hero">
              <span className="section-kicker">Firmware command center</span>
              <h3>Arduino-ready sketch</h3>
              <p>Generate firmware that uses the same signal IDs as your dashboard and publishes to HeshIoT topics.</p>
            </div>
            <div className="firmware-export-panel firmware-system-panel" data-testid="firmware-export-panel">
              <div>
                <span className="section-kicker">Firmware export package</span>
                <h2>{sketchFileName}</h2>
                <p>Generated from <strong>{template.name}</strong>, bound to <strong>{device?.name ?? "selected device"}</strong> and ready for Arduino IDE after WiFi credentials are filled in.</p>
              </div>
              <div className="firmware-export-actions">
                <button onClick={copySketch}>{copyState === "copied" ? <CheckCircle2 size={16} /> : <ClipboardCopy size={16} />}{copyState === "copied" ? "Copied" : "Copy sketch"}</button>
                <button className="primary" onClick={downloadSketch}><Download size={16} />Download .ino</button>
              </div>
              <div className="firmware-metadata-grid">
                <span><small>Board</small><strong>{device?.board ?? template.board}</strong></span>
                <span><small>Device ID</small><strong>{device?.id ?? "YOUR_DEVICE_ID"}</strong></span>
                <span><small>Token</small><strong>{tokenLabel}</strong></span>
                <span><small>Broker</small><strong>{PUBLIC_MQTT_HOST}:{PUBLIC_MQTT_PORT}</strong></span>
              </div>
            </div>
            <div className="section-title"><h2>Arduino IDE code generator</h2><button onClick={copySketch}><ClipboardCopy size={16} />Copy</button></div>
            <pre className="code-block">{code}</pre>
          </div>
          <div className="studio-section protocol-panel">
            <span className="section-kicker">Protocol</span>
            <h2>Protocol summary</h2>
            <div className="firmware-install-card">
              <span className="section-kicker">Board setup checklist</span>
              <h3>Install the HeshIoT SparkIoT device library</h3>
              <ol>
                <li><strong>Copy folder to Documents/Arduino/libraries/SparkIoT</strong><span>Use the repo folder at arduino/SparkIoT.</span></li>
                <li><strong>Install PubSubClient</strong><span>Arduino IDE Library Manager, Nick O'Leary package.</span></li>
                <li><strong>Set WiFi and broker</strong><span>Do not use localhost from ESP32/ESP8266.</span></li>
                <li><strong>Upload and open Board Test</strong><span>Confirm telemetry, switch command and ACK loop.</span></li>
              </ol>
            </div>
            <div className="protocol-card">
              <strong>Telemetry topic</strong>
              <code>{device?.telemetry_topic ?? "spark/v1/{tenant_id}/{device_id}/telemetry/{signal_id}"}</code>
            </div>
            <div className="protocol-card">
              <strong>Command topic</strong>
              <code>{device?.command_topic ?? "spark/v1/{tenant_id}/{device_id}/command/{signal_id}"}</code>
            </div>
            <p className="muted-text">The generated sketch keeps your signal IDs unchanged when you migrate a project.</p>
          </div>
        </section>
      )}

      {activeStep === "Simulator" && (
        <section className="studio-panel">
          <div className="studio-section">
            <div className="simulator-hero">
              <span className="section-kicker">Live payload simulator</span>
              <h3>Test signals before hardware arrives</h3>
              <p>Use demo payloads to validate dashboard widgets, GPS traces, camera URLs and alert rules.</p>
            </div>
            <div className="section-title"><h2>Device simulator</h2><button className="primary small" type="button" onClick={runDemoEvent}><Play size={16} />Run demo event</button></div>
            {simulatorEvent && (
              <div className="simulator-event-preview" role="status" aria-live="polite">
                <strong>Demo event generated</strong>
                <code>{`${device?.id ?? "demo-device"} ${simulatorEvent.signal_id} = ${simulatorEvent.value}`}</code>
                <small>{simulatorEvent.at}</small>
              </div>
            )}
            <div className="simulator-grid">
              {template.signals.map((stream) => <article key={stream.id}><strong>{stream.signal_id}</strong><span>{stream.name}</span><small>{sampleValue(stream)}</small></article>)}
            </div>
          </div>
        </section>
      )}
    </section>
  );
}

function DashboardBuilder({ template, device, latest, layout, widgetAddStatus, selectedWidgetId, selectedWidget, selectedDatastream, onSelect, onLayout, onAddWidget, onUpdateWidget, onDuplicate, onDelete, saveState, onSave }: {
  template: DeviceTemplate;
  device?: Device;
  latest: Record<string, Telemetry>;
  layout: Layout;
  widgetAddStatus: string;
  selectedWidgetId: string;
  selectedWidget?: WidgetConfig;
  selectedDatastream?: Datastream;
  onSelect: (id: string) => void;
  onLayout: (layout: Layout) => void;
  onAddWidget: (type: string, signalRecordId?: string) => void;
  onUpdateWidget: (id: string, patch: Partial<WidgetConfig>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  saveState: "saved" | "unsaved" | "saving" | "error";
  onSave: () => void;
}) {
  const [gridReset, setGridReset] = useState(0);
  const [placementNotice, setPlacementNotice] = useState("");

  function finishPlacement(_nextLayout: Layout, previous: Layout[number] | null, item: Layout[number] | null) {
    if (!item || !previous || (item.x === previous.x && item.y === previous.y && item.w === previous.w && item.h === previous.h)) return;
    if (!fitsWidgetSlot(item, layout.filter((neighbor) => neighbor.i !== item.i))) {
      setPlacementNotice("That space is occupied or outside the grid. The widget was returned to its original position.");
      setGridReset((revision) => revision + 1);
      return;
    }
    setPlacementNotice("");
    onLayout(layout.map((neighbor) => neighbor.i === item.i ? item : neighbor));
  }

  return (
    <div className="studio-workbench studio-system-workbench" data-testid="dashboard-builder-workbench">
      <div className="studio-canvas">
        <div className="builder-hero">
          <div>
            <h3>Dashboard layout</h3>
            <p>Add a widget from the library, then choose which signal it reads or controls.</p>
          </div>
          <div className="builder-metrics">
            <span><strong>12</strong><small>Columns</small></span>
            <span><strong>{template.dashboard.widgets.length}</strong><small>Widgets</small></span>
            <span><strong>{template.signals.length}</strong><small>Configured signals</small></span>
          </div>
        </div>
        <div className="builder-toolbar">
          <span className="muted-text">Drag from a blank area or the grip. Resize from the edges.</span>
          <button className="primary small" onClick={onSave} disabled={saveState === "saving"}><Save size={16} />{saveState === "saving" ? "Saving" : "Save Template"}</button>
        </div>
        {placementNotice && <p className="widget-library-status" role="status">{placementNotice}</p>}
        <GridLayout
          key={gridReset}
          className="rgl-layout"
          layout={layout}
          cols={12}
          rowHeight={72}
          margin={[14, 14]}
          isDraggable
          isResizable
          resizeHandles={["se", "e", "s", "n"]}
          draggableCancel="button,input,select,textarea,a,.react-resizable-handle,.map,.leaflet-container,.camera"
          compactType={DASHBOARD_GRID_BEHAVIOR.compactType}
          preventCollision={DASHBOARD_GRID_BEHAVIOR.preventCollision}
          allowOverlap={DASHBOARD_GRID_BEHAVIOR.allowOverlap}
          onDragStop={finishPlacement}
          onResizeStop={finishPlacement}
        >
          {template.dashboard.widgets.map((widget) => (
            <div key={widget.id} className={selectedWidgetId === widget.id ? "builder-cell selected" : "builder-cell"} onClick={() => onSelect(widget.id)}>
              <span className="builder-drag-grip" title={`Drag ${widget.title} widget`} aria-label={`Drag ${widget.title} widget`}>
                <GripVertical size={16} />
              </span>
              <Widget config={widget} reading={latest[`${device?.id}:${widget.signal_id}`]} devices={device ? [device] : []} />
            </div>
          ))}
        </GridLayout>
      </div>

      <aside className="studio-panel inspector">
        <div className="studio-section">
          <div className="section-title">
            <div>
              <span className="section-kicker">Components</span>
              <h2>Widget Library</h2>
            </div>
          </div>
          <div className="widget-library grouped-widget-library">
            {widgetLibraryGroups.map((group) => (
              <section className="widget-library-group" key={group.title}>
                <div className="widget-library-group-title">
                  <strong>{group.title}</strong>
                  <small>{group.caption}</small>
                </div>
                <div className="widget-library-grid">
                  {group.types.map((type) => <button className="widget-tile" type="button" key={type} aria-label={`Add ${widgetLabel(type)} widget`} onClick={() => onAddWidget(type)}><Grid2X2Plus size={15} /><span>{widgetLabel(type)}</span><small>{group.kind} widget</small></button>)}
                </div>
              </section>
            ))}
          </div>
          {widgetAddStatus && <p className="widget-library-status" role="status">{widgetAddStatus}</p>}
        </div>
        <div className="studio-section">
          <div className="section-title"><div><span className="section-kicker">Properties</span><h2>Inspector</h2></div><SlidersHorizontal size={18} /></div>
          {selectedWidget ? (
            <>
              <div className="selected-widget-card">
                <strong>{selectedWidget.title}</strong>
                <span>{selectedWidget.type.replace("_", " ")} · {selectedWidget.signal_id}</span>
              </div>
              <label>Widget title<input value={selectedWidget.title} onChange={(event) => onUpdateWidget(selectedWidget.id, { title: event.target.value })} /></label>
              <label>
                Signal
                <SparkSelect
                  ariaLabel="Selected widget signal"
                  value={selectedWidget.signalRecordId ?? ""}
                  onChange={(value) => {
                    const stream = template.signals.find((item) => item.id === value);
                    if (stream) onUpdateWidget(selectedWidget.id, { signalRecordId: stream.id, title: stream.name, signal_id: stream.signal_id, unit: stream.unit, min: stream.min, max: stream.max, color: stream.color });
                  }}
                  options={template.signals.map((stream) => ({ value: stream.id, label: `${stream.name} · ${stream.signal_id}`, hint: stream.dataType }))}
                />
              </label>
              <label>Colour<input type="color" value={selectedWidget.color ?? selectedDatastream?.color ?? "#2563eb"} onChange={(event) => onUpdateWidget(selectedWidget.id, { color: event.target.value })} /></label>
              <label>
                Align
                <SparkSelect
                  ariaLabel="Selected widget align"
                  value={selectedWidget.align ?? "center"}
                  onChange={(value) => onUpdateWidget(selectedWidget.id, { align: value as WidgetConfig["align"] })}
                  options={["left", "center", "right"].map((value) => ({ value, label: value }))}
                />
              </label>
              {selectedWidget.type === "schedule" && (
                <label>
                  Time slots
                  <SparkSelect
                    ariaLabel="Schedule time slot count"
                    value={String(selectedWidget.maxTimeSlots ?? selectedWidget.timeSlots?.length ?? 3)}
                    onChange={(value) => {
                      const maxTimeSlots = Number(value);
                      const currentSlots = normalizeWidgetTimeSlots(selectedWidget.timeSlots, maxTimeSlots);
                      onUpdateWidget(selectedWidget.id, { maxTimeSlots, timeSlots: currentSlots });
                    }}
                    options={[1, 2, 3, 4, 5, 6].map((count) => ({ value: String(count), label: `${count} slot${count === 1 ? "" : "s"}` }))}
                  />
                </label>
              )}
              {isSmartLevelWidget(selectedWidget.type) && (
                <div className="inspector-field-grid">
                  <label>Warning threshold<input type="number" value={selectedWidget.warningThreshold ?? ""} onChange={(event) => onUpdateWidget(selectedWidget.id, { warningThreshold: optionalNumber(event.target.value) })} /></label>
                  <label>Danger threshold<input type="number" value={selectedWidget.dangerThreshold ?? ""} onChange={(event) => onUpdateWidget(selectedWidget.id, { dangerThreshold: optionalNumber(event.target.value) })} /></label>
                </div>
              )}
              {selectedWidget.type === "tank_level" && (
                <label>Tank capacity<input type="number" value={selectedWidget.capacity ?? ""} onChange={(event) => onUpdateWidget(selectedWidget.id, { capacity: optionalNumber(event.target.value) })} /></label>
              )}
              {selectedWidget.type === "flood_level" && (
                <label>Site location<input value={selectedWidget.location ?? ""} onChange={(event) => onUpdateWidget(selectedWidget.id, { location: event.target.value })} /></label>
              )}
              <div className="inspector-actions"><button onClick={onDuplicate}><Copy size={16} />Duplicate</button><button onClick={onDelete}><Trash2 size={16} />Delete</button></div>
            </>
          ) : <p>Select a widget to edit its binding, colour and alignment.</p>}
        </div>
      </aside>
    </div>
  );
}

function DatastreamEditor({ streams, onChange }: { streams: Datastream[]; onChange: (id: string, patch: Partial<Datastream>) => void }) {
  return (
    <div className="datastream-editor studio-system-signals" data-testid="datastream-editor">
      {streams.map((stream) => (
        <article className="datastream-card" key={stream.id} style={{ "--stream-color": stream.color } as React.CSSProperties}>
          <div className="stream-identity">
            <span className="stream-pin">{stream.signal_id}</span>
            <div>
              <input className="stream-name-input" aria-label={`${stream.signal_id} name`} value={stream.name} onChange={(event) => onChange(stream.id, { name: event.target.value })} />
              <div className="stream-meta">
                <span>MQTT telemetry/{stream.signal_id}</span>
                <span>{stream.min ?? "—"} to {stream.max ?? "—"}</span>
              </div>
              <small>{stream.dataType} signal{stream.unit ? ` · ${stream.unit}` : ""}</small>
            </div>
          </div>
          <div className="stream-fields">
            <label>
              Signal ID
              <SparkSelect
                ariaLabel={`${stream.signal_id} signal ID`}
                value={stream.signal_id}
                onChange={(value) => onChange(stream.id, { signal_id: value as Datastream["signal_id"] })}
                options={Array.from({ length: 64 }, (_, index) => ({ value: `S${index}`, label: `S${index}` }))}
              />
            </label>
            <label>
              Type
              <SparkSelect
                ariaLabel={`${stream.signal_id} type`}
                value={stream.dataType}
                onChange={(value) => onChange(stream.id, { dataType: value as Datastream["dataType"] })}
                options={dataTypes.map((type) => ({ value: type, label: type }))}
              />
            </label>
            <label>Unit<input aria-label={`${stream.signal_id} unit`} value={stream.unit ?? ""} placeholder="Unit" onChange={(event) => onChange(stream.id, { unit: event.target.value })} /></label>
            <label>Min<input aria-label={`${stream.signal_id} min`} type="number" value={stream.min ?? ""} placeholder="Min" onChange={(event) => onChange(stream.id, { min: Number(event.target.value) })} /></label>
            <label>Max<input aria-label={`${stream.signal_id} max`} type="number" value={stream.max ?? ""} placeholder="Max" onChange={(event) => onChange(stream.id, { max: Number(event.target.value) })} /></label>
          </div>
        </article>
      ))}
    </div>
  );
}

function NotificationRule({ rule, streams, onChange }: { rule: TemplateNotification; streams: Datastream[]; onChange: (id: string, patch: Partial<TemplateNotification>) => void }) {
  const stream = streams.find((item) => item.id === rule.signalRecordId);
  return (
    <article className="rule-editor">
      <div className="rule-summary">
        <div className="rule-icon"><Bell size={18} /></div>
        <div>
          <input className="rule-name-input" value={rule.name} onChange={(event) => onChange(rule.id, { name: event.target.value })} />
          <small>If {stream?.signal_id ?? "S?"} {rule.operator} {rule.threshold ?? "value"} then send {rule.channel.replace("_", " ")}</small>
          <div className="rule-badges">
            <span>{stream?.signal_id ?? "S?"} · {stream?.name ?? "No signal"}</span>
            <span>{rule.channel.replace("_", " ")}</span>
            <span>{rule.cooldownMinutes} min cooldown</span>
          </div>
        </div>
      </div>
      <div className="rule-flow">
        <label>
          <span>IF signal</span>
          <SparkSelect
            ariaLabel={`${rule.name} signal`}
            value={rule.signalRecordId}
            onChange={(value) => onChange(rule.id, { signalRecordId: value })}
            options={streams.map((stream) => ({ value: stream.id, label: `${stream.name} · ${stream.signal_id}`, hint: stream.dataType }))}
          />
        </label>
        <label>
          <span>Condition</span>
          <SparkSelect
            ariaLabel={`${rule.name} condition`}
            value={rule.operator}
            onChange={(value) => onChange(rule.id, { operator: value as TemplateNotification["operator"] })}
            options={[">", ">=", "<", "<=", "==", "changes"].map((operator) => ({ value: operator, label: operator }))}
          />
        </label>
        <label><span>Value</span><input type="number" value={rule.threshold ?? ""} onChange={(event) => onChange(rule.id, { threshold: Number(event.target.value) })} /></label>
        <label>
          <span>THEN notify</span>
          <SparkSelect
            ariaLabel={`${rule.name} notify channel`}
            value={rule.channel}
            onChange={(value) => onChange(rule.id, { channel: value as TemplateNotification["channel"] })}
            options={[
              { value: "push", label: "push" },
              { value: "in_app", label: "in app" },
              { value: "email", label: "email" }
            ]}
          />
        </label>
        <label><span>Cooldown</span><input type="number" value={rule.cooldownMinutes} onChange={(event) => onChange(rule.id, { cooldownMinutes: Number(event.target.value) })} /></label>
      </div>
    </article>
  );
}

function alertStatusLabel(status: string) {
  return ({ not_matched: "Condition not met", cooldown: "Skipped during cooldown", invalid_reading_or_threshold: "Invalid reading or threshold", no_recipient: "No recipient", email_sent: "Email sent", email_unavailable: "Email delivery unavailable", email_not_verified: "Verify the recipient’s email", in_app_sent: "Saved to notifications", push_sent: "Browser push sent", push_unavailable_in_app_saved: "Push unavailable; saved to notifications", delivery_queued: "Waiting for delivery", delivery_unconfirmed: "Delivery could not be confirmed", delivery_cancelled: "Delivery cancelled after rule or account changed" } as Record<string, string>)[status] ?? status;
}

function createDatastream(existing: Datastream[], seed?: Partial<Datastream>): Datastream {
  const usedPins = new Set(existing.map((stream) => stream.signal_id));
  const nextIndex = Array.from({ length: 64 }, (_, index) => index).find((index) => !usedPins.has(`S${index}` as Datastream["signal_id"])) ?? existing.length;
  const nextPin = `S${nextIndex}` as Datastream["signal_id"];
  const dataType = seed?.dataType ?? "float";
  return {
    id: clientId("ds"),
    name: seed?.name ?? `Signal ${seed?.signal_id ?? nextPin}`,
    signal_id: seed?.signal_id ?? nextPin,
    dataType,
    unit: seed?.unit ?? "",
    min: seed?.min ?? (dataType === "gps" || dataType === "image" || dataType === "string" ? undefined : 0),
    max: seed?.max ?? (dataType === "gps" || dataType === "image" || dataType === "string" ? undefined : dataType === "boolean" ? 1 : 100),
    color: seed?.color ?? colorForType(dataType)
  };
}

function clientId(prefix: string) {
  const uuid =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${uuid}`;
}

function dataTypeForWidgetType(type: string): Datastream["dataType"] {
  if (type === "switch" || type === "push_button" || type === "led") return "boolean";
  if (type === "gps") return "gps";
  if (type === "camera") return "image";
  if (type === "serial_lcd") return "string";
  if (type === "time" || type === "schedule") return "time";
  return "float";
}

function isSmartLevelWidget(type: string) {
  return type === "tank_level" || type === "flood_level" || type === "threshold_monitor";
}

function widgetDefaultsForType(type: string): Partial<WidgetConfig> {
  if (type === "tank_level") {
    return { unit: "%", min: 0, max: 100, capacity: 1000, warningThreshold: 25, dangerThreshold: 10, color: "#2563eb" };
  }
  if (type === "flood_level") {
    return { unit: "m", min: 0, max: 2.5, warningThreshold: 1.5, dangerThreshold: 2, location: "Site location", color: "#0891b2" };
  }
  if (type === "threshold_monitor") {
    return { unit: "", min: 0, max: 100, warningThreshold: 70, dangerThreshold: 90, color: "#f59e0b" };
  }
  return {};
}

function widgetLabel(type: string) {
  const labels: Record<string, string> = {
    gauge: "Gauge",
    meter: "Meter",
    value: "Value",
    switch: "Switch",
    push_button: "Push Button",
    led: "LED",
    chart: "Chart",
    gps: "GPS Map",
    camera: "Camera",
    serial_lcd: "Serial LCD",
    time: "Time Input",
    schedule: "Schedule",
    battery: "Battery",
    signal: "Signal",
    tank_level: "Tank Level",
    flood_level: "Flood Level",
    threshold_monitor: "Threshold Monitor"
  };
  return labels[type] ?? type.replace(/_/g, " ");
}

function optionalNumber(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const next = Number(trimmed);
  return Number.isFinite(next) ? next : undefined;
}

function defaultNameForWidgetType(type: string) {
  const labels: Record<string, string> = {
    gauge: "Gauge Value",
    meter: "Meter Value",
    value: "Numeric Value",
    switch: "Switch Control",
    push_button: "Push Button",
    led: "LED State",
    chart: "Chart Value",
    gps: "GPS Location",
    camera: "Camera Snapshot",
    serial_lcd: "Serial LCD",
    time: "Time Input",
    schedule: "Schedule",
    battery: "Battery Level",
    signal: "Signal Strength",
    tank_level: "Tank Level",
    flood_level: "Flood Level",
    threshold_monitor: "Threshold Monitor"
  };
  return labels[type] ?? "Signal";
}

function normalizeWidgetTimeSlots(slots: string[] | undefined, count: number): string[] {
  const fallback = ["06:00", "12:00", "18:00", "21:00", "00:00", "03:00"];
  const merged = [...(slots ?? []), ...fallback];
  return merged.slice(0, count);
}

function nextWidgetRow(widgets: WidgetConfig[]) {
  if (!widgets.length) return 0;
  return widgets.reduce((nextRow, widget) => Math.max(nextRow, Number(widget.y || 0) + Number(widget.h || 2)), 0);
}

function parseMigration(text: string): Array<Omit<Datastream, "id" | "color"> & { color?: string }> {
  return text.split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line, index) => {
    const [pinRaw, nameRaw, typeRaw, unitRaw, minRaw, maxRaw] = line.split(/[,\s]+/);
    const dataType = dataTypes.includes(typeRaw as Datastream["dataType"]) ? typeRaw as Datastream["dataType"] : "float";
    return {
      name: (nameRaw || `Signal ${index}`).replace(/_/g, " "),
      signal_id: (/^[VS]([0-9]|[1-5][0-9]|6[0-3])$/i.test(pinRaw) ? `S${pinRaw.slice(1)}` : `S${index}`) as Datastream["signal_id"],
      dataType,
      unit: unitRaw && !["undefined", "-"].includes(unitRaw) ? unitRaw : "",
      min: Number.isFinite(Number(minRaw)) ? Number(minRaw) : undefined,
      max: Number.isFinite(Number(maxRaw)) ? Number(maxRaw) : undefined
    };
  });
}

function hydrateWidget(widget: WidgetConfig, stream: Datastream, device?: Device): WidgetConfig {
  return { ...widget, title: widget.title || stream.name, deviceId: device?.id ?? "", signal_id: stream.signal_id, signalRecordId: stream.id, unit: stream.unit, min: stream.min, max: stream.max, color: stream.color, align: "center" };
}

function widgetForType(type: Datastream["dataType"]) {
  if (type === "boolean") return "switch";
  if (type === "gps") return "gps";
  if (type === "image") return "camera";
  if (type === "string") return "serial_lcd";
  return "gauge";
}

function colorForType(type: Datastream["dataType"]) {
  if (type === "boolean") return "#7c3aed";
  if (type === "gps") return "#0891b2";
  if (type === "image") return "#475569";
  if (type === "string") return "#334155";
  return "#2563eb";
}

function sanitizeSketchName(name: string) {
  return name.trim().replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "SparkIoT_Template";
}

function cppStringLiteral(value: string) {
  const escaped = value.replace(/["\\?\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) => {
    if (character === "\n") return "\\n";
    if (character === "\r") return "\\r";
    if (character === "\t") return "\\t";
    if (character === '"' || character === "\\" || character === "?") return "\\" + character;
    // Fixed-width octal escapes preserve bytes without consuming following digits.
    return Array.from(new TextEncoder().encode(character), (byte) => "\\" + byte.toString(8).padStart(3, "0")).join("");
  });
  return '"' + escaped + '"';
}

function cppCommentText(value: string) {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ");
}

function buildArduinoSketch(template: DeviceTemplate, device?: Device) {
  const board = device?.board ?? template.board;
  const deviceId = device?.id ?? "YOUR_DEVICE_ID";
  const token = device ? (device.token ?? "ROTATE_TOKEN_TO_REVEAL_ONCE") : "YOUR_DEVICE_TOKEN";
  const tenantId = extractTenantId(device?.telemetry_topic) ?? "demo-tenant";
  // Only canonical signal IDs may be interpolated into C++ identifiers.
  const signals = template.signals.filter((stream) => /^S(?:[0-9]|[1-5][0-9]|6[0-3])$/.test(stream.signal_id));
  const telemetryLines = signals.map((stream) => libraryPublishLine(stream)).join("\n");
  const booleanSignals = signals.filter((stream) => stream.dataType === "boolean");
  const booleanStates = booleanSignals.map((stream) => `bool value${stream.signal_id} = false;`).join("\n");
  const intervalMs = Math.max(60_000, Math.ceil(31 * 24 * 60 * 60 * 1000 * 5 * template.signals.length / 190_000 / 1000) * 1000);
  const commandHandlers = booleanSignals.map((stream) => `void on${stream.signal_id}Command(const char* signal_id, bool state, const char* payload) {
  value${stream.signal_id} = state;
  Serial.print("Command ${stream.signal_id} -> ");
  Serial.println(state ? "ON" : "OFF");
#ifdef LED_BUILTIN
  digitalWrite(LED_BUILTIN, state ? LOW : HIGH);
#endif
  SparkIoT.writeSignal("${stream.signal_id}", state);
  SparkIoT.ack("${stream.signal_id}", state, "${stream.signal_id} command applied");
}`).join("\n\n");
  const commandBindings = booleanSignals.map((stream) => `  SparkIoT.onCommand("${stream.signal_id}", on${stream.signal_id}Command);`).join("\n");

  return `#include <SparkIoT.h>

// HeshIoT generated sketch for ${cppCommentText(template.name)} (${cppCommentText(board)})
// Install Arduino IDE libraries:
// - SparkIoT from arduino/SparkIoT in this repository
// - PubSubClient by Nick O'Leary
// IMPORTANT: For local Docker, BROKER_HOST must be your PC LAN IP, not 127.0.0.1.
// For the current Rectronx test subdomain, use ${cppCommentText(PUBLIC_MQTT_HOST)}.

const char* WIFI_SSID = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* BROKER_HOST = ${cppStringLiteral(PUBLIC_MQTT_HOST)};
const int BROKER_PORT = ${PUBLIC_MQTT_PORT};

const char* SPARK_TENANT_ID = ${cppStringLiteral(tenantId)};
const char* SPARK_DEVICE_ID = ${cppStringLiteral(deviceId)};
const char* SPARK_DEVICE_TOKEN = ${cppStringLiteral(token)};

unsigned long lastPublishMs = 0;
bool publishedFirstReading = false;
// Periodic reporting sized for up to five boards on the Free allowance.
const unsigned long TELEMETRY_INTERVAL_MS = ${intervalMs};
${booleanStates}

${commandHandlers || "// Add command callbacks here for writable boolean signals."}

void publishTelemetry() {
${telemetryLines}
}

void setup() {
  Serial.begin(115200);
#ifdef LED_BUILTIN
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);
#endif

  SparkIoT.begin(WIFI_SSID, WIFI_PASSWORD, BROKER_HOST, BROKER_PORT, SPARK_TENANT_ID, SPARK_DEVICE_ID, SPARK_DEVICE_TOKEN);
${commandBindings || "  // No writable boolean signals detected for command binding."}
}

void loop() {
  SparkIoT.run();

  if (SparkIoT.connected() && (!publishedFirstReading || millis() - lastPublishMs >= TELEMETRY_INTERVAL_MS)) {
    publishedFirstReading = true;
    lastPublishMs = millis();
    publishTelemetry();
  }
}
`;
}

function extractTenantId(topic?: string) {
  const parts = topic?.split("/") ?? [];
  return parts.length >= 4 && parts[0] === "spark" && parts[1] === "v1" ? parts[2] : undefined;
}

function libraryPublishLine(stream: Datastream) {
  if (stream.dataType === "boolean") return `  SparkIoT.writeSignal("${stream.signal_id}", value${stream.signal_id});`;
  if (stream.dataType === "gps") return `  SparkIoT.setLocation("${stream.signal_id}", 3.139, 101.6869, 14, 8);`;
  if (stream.dataType === "image") return `  SparkIoT.setCameraUrl("${stream.signal_id}", "http://device.local/snapshot.jpg");`;
  if (stream.dataType === "string") return `  SparkIoT.writeSignal("${stream.signal_id}", "Boot OK");`;
  const min = Number.isFinite(stream.min) ? stream.min! : 0;
  const max = Number.isFinite(stream.max) ? stream.max! : 100;
  const value = Math.round(min / 2 + max / 2);
  return `  SparkIoT.writeSignal("${stream.signal_id}", ${value}, ${cppStringLiteral(stream.unit ?? "")});`;
}

function sampleValue(stream: Datastream) {
  if (stream.dataType === "boolean") return "true / false";
  if (stream.dataType === "gps") return "lat: 3.139, lng: 101.6869";
  if (stream.dataType === "image") return "snapshot URL";
  if (stream.dataType === "string") return "Boot OK";
  return `${Math.round(((stream.min ?? 0) + (stream.max ?? 100)) / 2)} ${stream.unit ?? ""}`;
}
