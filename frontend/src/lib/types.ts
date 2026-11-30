export type Project = { id: string; name: string; description: string; is_active: boolean };
export type ProjectCreate = { name: string; description: string };
export type ProjectUpdate = ProjectCreate;
export type CommandDelivery = "reliable" | "legacy";
export type Device = { id: string; project_id: string; name: string; board: string; is_online: boolean; last_seen_at?: string | null; token?: string | null; telemetry_topic: string; command_topic: string; command_delivery?: CommandDelivery };
export type DeviceCreate = { project_id: string; name: string; board: BoardType };
export type DeviceUpdate = DeviceCreate;
export type Dashboard = { id: string; project_id: string; name: string; revision: number; widgets: WidgetConfig[] };
export type Telemetry = { id: string; project_id?: string; device_id: string; signal_id: string; value: unknown; unit?: string | null; observed_at: string; server_at: string; origin?: "device" | "dashboard_command" };
export type NotificationItem = { id: string; title: string; body: string; read: boolean; created_at: string };
export type CommandResult = { status: string; command_id?: string; topic?: string; delivery?: CommandDelivery; expires_at?: string | null };
export type CommandLogItem = CommandResult & { id: string; device_id: string; signal_id: string; value: unknown; created_at: string };
export type TemplateAlertStatus = { rule_id: string; device_id: string; status: string; delivery_status: string | null; evaluated_at: string; triggered_at: string | null };
export type ScheduleItem = { id: string; project_id: string; device_id: string; signal_id: string; value: unknown; time_of_day: string; recurrence: string; timezone: string; is_active: boolean };
export type ScheduleCreate = Omit<ScheduleItem, "id">;
export type LiveBoardTestPayload = {
  tenant_id: string;
  project_id: string;
  mqtt: { host: string; port: number; protocol: string };
  devices: Array<Pick<Device, "id" | "name" | "board" | "is_online" | "last_seen_at" | "telemetry_topic" | "command_topic" | "command_delivery">>;
  latest: Record<string, Telemetry>;
};
export type DataType = "integer" | "float" | "string" | "boolean" | "gps" | "image" | "time" | "date";
export type BoardType = "ESP32" | "ESP8266" | "Arduino" | "Raspberry Pi Pico" | "STM32";
export type Datastream = {
  id: string;
  name: string;
  signal_id: `S${number}`;
  dataType: DataType;
  unit?: string;
  min?: number;
  max?: number;
  color: string;
};
export type TemplateNotification = {
  id: string;
  name: string;
  signalRecordId: string;
  deviceId?: string | null;
  operator: ">" | ">=" | "<" | "<=" | "==" | "changes";
  threshold?: number;
  channel: "push" | "in_app" | "email";
  cooldownMinutes: number;
};
export type DeviceTemplate = {
  id: string;
  name: string;
  board: BoardType;
  description: string;
  revision: number;
  signals: Datastream[];
  notifications: TemplateNotification[];
  dashboard: Dashboard;
};
export type WidgetConfig = {
  id: string;
  type: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  deviceId: string;
  signal_id: string;
  signalRecordId?: string;
  unit?: string;
  min?: number;
  max?: number;
  color?: string;
  align?: "left" | "center" | "right";
  days?: string[];
  timeSlots?: string[];
  maxTimeSlots?: number;
  warningThreshold?: number;
  dangerThreshold?: number;
  capacity?: number;
  location?: string;
  statusLabel?: string;
};

export type UserProfile = {
  id?: string;
  tenant_id: string;
  email: string;
  full_name: string;
  plan_code: string;
  email_verified: boolean;
  onboarding_step: string;
};

export type UsageSummary = {
  plan_code: string;
  plan_name: string;
  monthly_price_rm: number | null;
  users: number;
  max_users: number;
  devices: number;
  max_devices: number;
  projects: number;
  max_projects: number;
  message_quota_monthly?: number | null;
  automation_limit?: number | null;
  max_widgets: number;
  retention_days: number;
  features: string[];
  widget_groups?: string[];
  support?: string;
};

export type OnboardingState = {
  current_step: string;
  completed_steps: string[];
  demo_viewed: boolean;
  first_project_id?: string | null;
};

export type StatusResponse = {
  status: string;
  message: string;
  reset_token?: string;
  verification_token?: string;
};
