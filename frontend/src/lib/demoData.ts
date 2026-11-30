import type { Datastream, Device, DeviceTemplate, NotificationItem, Project, Telemetry, WidgetConfig } from "./types";

export const demoProjects: Project[] = [
  { id: "project-irrigation", name: "Smart Irrigation", description: "GPS, camera and pump controls", is_active: true },
  { id: "project-home", name: "Smart Home", description: "Switches, LED and meter dashboard", is_active: true },
  { id: "project-energy", name: "Energy Monitor", description: "Charts and numeric panels", is_active: true }
];

export const demoDevices: Device[] = [
  { id: "device-irrigation", project_id: "project-irrigation", name: "ESP32 Irrigation Node", board: "ESP32", is_online: true, token: "spk_dev_irrigation_demo_9f3a", telemetry_topic: "spark/v1/demo-tenant/device-irrigation/telemetry/{signal_id}", command_topic: "spark/v1/demo-tenant/device-irrigation/command/{signal_id}" },
  { id: "device-home", project_id: "project-home", name: "ESP8266 Home Node", board: "ESP8266", is_online: true, token: "spk_dev_home_demo_2c8b", telemetry_topic: "spark/v1/demo-tenant/device-home/telemetry/{signal_id}", command_topic: "spark/v1/demo-tenant/device-home/command/{signal_id}" },
  { id: "device-energy", project_id: "project-energy", name: "ESP32 Energy Node", board: "ESP32", is_online: false, token: "spk_dev_energy_demo_4d1e", telemetry_topic: "spark/v1/demo-tenant/device-energy/telemetry/{signal_id}", command_topic: "spark/v1/demo-tenant/device-energy/command/{signal_id}" }
];

export const demoTemplates: DeviceTemplate[] = [
  template("template-irrigation", "Smart Irrigation", "ESP32", "project-irrigation", "device-irrigation", [
    stream("ds-temp", "Temperature", "S0", "float", "C", 0, 100, "#2563eb"),
    stream("ds-humidity", "Humidity", "S1", "integer", "%", 0, 100, "#2563eb"),
    stream("ds-soil", "Soil Moisture", "S2", "integer", "%", 0, 100, "#16a34a"),
    stream("ds-flow", "Irrigation Flow", "S3", "float", "L/m", 0, 50, "#14b8a6"),
    stream("ds-zone-1", "Zone 1 Solenoid", "S4", "boolean", "", 0, 1, "#f59e0b"),
    stream("ds-zone-2", "Zone 2 Solenoid", "S5", "boolean", "", 0, 1, "#f59e0b"),
    stream("ds-power", "S-Power Hub", "S6", "float", "V", 0, 15, "#2563eb"),
    stream("ds-gps", "Spatial Map", "S7", "gps", "", undefined, undefined, "#6366f1"),
    stream("ds-event", "Event Monitor", "S8", "string", "", undefined, undefined, "#e11d48"),
    stream("ds-pressure", "Line Pressure", "S9", "float", "PSI", 0, 80, "#22c55e"),
    stream("ds-camera", "Video Output", "S10", "image", "", undefined, undefined, "#e11d48"),
    stream("ds-tank", "Water Tank Level", "S11", "integer", "%", 0, 100, "#2563eb"),
    stream("ds-schedule", "Irrigation Schedule", "S12", "time", "AUTO", undefined, undefined, "#f59e0b"),
    stream("ds-flood", "Flood Level", "S13", "float", "m", 0, 2.5, "#0891b2"),
    stream("ds-threshold", "Threshold Monitor", "S14", "float", "%", 0, 100, "#f59e0b")
  ], [
    widget("w-temp", "gauge", "ds-temp", 0, 0, 4, 3),
    widget("w-humidity", "meter", "ds-humidity", 4, 0, 4, 3),
    widget("w-pressure", "gauge", "ds-pressure", 8, 0, 4, 3),
    widget("w-gps", "gps", "ds-gps", 0, 3, 6, 3),
    widget("w-camera", "camera", "ds-camera", 6, 3, 6, 3),
    widget("w-schedule", "schedule", "ds-schedule", 0, 6, 3, 3),
    widget("w-soil", "value", "ds-soil", 3, 6, 3, 3),
    widget("w-flow", "gauge", "ds-flow", 6, 6, 3, 3),
    widget("w-zone-1", "switch", "ds-zone-1", 9, 6, 3, 3),
    widget("w-zone-2", "switch", "ds-zone-2", 0, 9, 3, 3),
    widget("w-power", "power_hub", "ds-power", 3, 9, 3, 3),
    widget("w-event", "event_monitor", "ds-event", 6, 9, 3, 3),
    widget("w-tank", "tank_level", "ds-tank", 9, 9, 3, 3, { capacity: 1000, warningThreshold: 25, dangerThreshold: 10 }),
    widget("w-flood", "flood_level", "ds-flood", 0, 12, 6, 3, { warningThreshold: 1.5, dangerThreshold: 2, location: "Riverside Pump Station" }),
    widget("w-threshold", "threshold_monitor", "ds-threshold", 6, 12, 3, 3, { warningThreshold: 70, dangerThreshold: 90, statusLabel: "Hydration limit" })
  ]),
  template("template-home", "Smart Home", "ESP8266", "project-home", "device-home", [
    stream("ds-relay", "Relay Switch", "S0", "boolean", "", 0, 1, "#2563eb"),
    stream("ds-light", "Room Light", "S1", "integer", "%", 0, 100, "#eab308"),
    stream("ds-door", "Door Status", "S2", "string", "", undefined, undefined, "#2563eb")
  ], [
    widget("w-relay", "switch", "ds-relay", 0, 0, 3, 2),
    widget("w-light", "gauge", "ds-light", 3, 0, 3, 3),
    widget("w-door", "value", "ds-door", 6, 0, 3, 2)
  ]),
  template("template-energy", "Energy Monitor", "ESP32", "project-energy", "device-energy", [
    stream("ds-voltage", "Voltage", "S0", "float", "V", 0, 260, "#2563eb"),
    stream("ds-current", "Current", "S1", "float", "A", 0, 30, "#2563eb"),
    stream("ds-power", "Power", "S2", "float", "W", 0, 5000, "#7c3aed")
  ], [
    widget("w-voltage", "meter", "ds-voltage", 0, 0, 3, 3),
    widget("w-current", "gauge", "ds-current", 3, 0, 3, 3),
    widget("w-power", "chart", "ds-power", 0, 3, 6, 3)
  ])
];

export const demoNotifications: NotificationItem[] = [
  { id: "n1", title: "Template rule ready", body: "Temperature alert is configured from the Smart Irrigation template.", read: false, created_at: new Date().toISOString() },
  { id: "n2", title: "GPS tracking active", body: "GPS signal S5 is bound to the map widget.", read: false, created_at: new Date().toISOString() }
];

export const demoLatest: Record<string, Telemetry> = {
  "device-irrigation:S0": reading("device-irrigation", "S0", 29.4, "C"),
  "device-irrigation:S1": reading("device-irrigation", "S1", 63, "%"),
  "device-irrigation:S2": reading("device-irrigation", "S2", 71, "%"),
  "device-irrigation:S3": reading("device-irrigation", "S3", 24.2, "L/m"),
  "device-irrigation:S4": reading("device-irrigation", "S4", true),
  "device-irrigation:S5": reading("device-irrigation", "S5", false),
  "device-irrigation:S6": reading("device-irrigation", "S6", 12.4, "V"),
  "device-irrigation:S7": reading("device-irrigation", "S7", { lat: 3.139, lng: 101.6869, speed: 14, accuracy: 8 }),
  "device-irrigation:S8": reading("device-irrigation", "S8", "[OK] Gateway link active\n[OK] Zone 1 solenoid OPEN\n[WARN] Soil moisture low at 31%\n[INFO] MQTT publishing success"),
  "device-irrigation:S9": reading("device-irrigation", "S9", 32.8, "PSI"),
  "device-irrigation:S10": reading("device-irrigation", "S10", { url: "https://placehold.co/960x540/eef3f8/1f2a3d?text=Irrigation+Camera+Stream" }),
  "device-irrigation:S11": reading("device-irrigation", "S11", 72, "%"),
  "device-irrigation:S12": reading("device-irrigation", "S12", { days: ["M", "W", "F"], times: ["06:00 AM", "12:00 PM", "06:00 PM"], duration: 25 }),
  "device-irrigation:S13": reading("device-irrigation", "S13", 0.85, "m"),
  "device-irrigation:S14": reading("device-irrigation", "S14", 68, "%"),
  "device-home:S0": reading("device-home", "S0", true),
  "device-home:S1": reading("device-home", "S1", 82, "%"),
  "device-home:S2": reading("device-home", "S2", "Closed"),
  "device-energy:S0": reading("device-energy", "S0", 228.5, "V"),
  "device-energy:S1": reading("device-energy", "S1", 4.2, "A"),
  "device-energy:S2": reading("device-energy", "S2", 961, "W")
};

function template(id: string, name: string, board: DeviceTemplate["board"], projectId: string, deviceId: string, signals: Datastream[], widgets: WidgetConfig[]): DeviceTemplate {
  return {
    id,
    name,
    board,
    description: `${name} template for ${board}`,
    revision: 1,
    signals,
    notifications: [
      { id: `${id}-alert`, name: `${signals[0].name} Alert`, signalRecordId: signals[0].id, operator: ">", threshold: signals[0].max ? Math.round(signals[0].max * 0.8) : 1, channel: "push", cooldownMinutes: 15 }
    ],
    dashboard: { id: `${id}-dashboard`, project_id: projectId, name: `${name} Dashboard`, revision: 1, widgets: hydrateWidgets(widgets, signals, deviceId) }
  };
}

function stream(id: string, name: string, signal_id: Datastream["signal_id"], dataType: Datastream["dataType"], unit: string, min: number | undefined, max: number | undefined, color: string): Datastream {
  return { id, name, signal_id, dataType, unit, min, max, color };
}

function widget(id: string, type: string, signalRecordId: string, x: number, y: number, w: number, h: number, patch?: Partial<WidgetConfig>): WidgetConfig {
  return { id, type, title: "", x, y, w, h, deviceId: "", signal_id: "", signalRecordId, ...patch };
}

function hydrateWidgets(widgets: WidgetConfig[], signals: Datastream[], deviceId: string): WidgetConfig[] {
  return widgets.map((item) => {
    const datastream = signals.find((streamItem) => streamItem.id === item.signalRecordId)!;
    return { ...item, title: item.title || datastream.name, deviceId, signal_id: datastream.signal_id, unit: datastream.unit, min: datastream.min, max: datastream.max, color: datastream.color };
  });
}

function reading(deviceId: string, signal_id: string, value: unknown, unit?: string): Telemetry {
  return { id: `reading-${deviceId}-${signal_id}`, device_id: deviceId, signal_id, value, unit, observed_at: new Date().toISOString(), server_at: new Date().toISOString() };
}
