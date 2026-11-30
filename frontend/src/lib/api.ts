import type { CommandLogItem, CommandResult, Dashboard, Device, DeviceCreate, DeviceTemplate, DeviceUpdate, LiveBoardTestPayload, NotificationItem, OnboardingState, Project, ProjectCreate, ProjectUpdate, ScheduleCreate, ScheduleItem, StatusResponse, Telemetry, UsageSummary, UserProfile } from "./types";
import type { TemplateAlertStatus } from "./types";

function defaultApiBase() {
  return "/api/v1";
}

const API_BASE = import.meta.env.VITE_API_BASE ?? defaultApiBase();

export function apiUrl(path: string) {
  return `${API_BASE}${path}`;
}

export type Session = { access_token: string; refresh_token: string };

export function getSession(): Session | null {
  const raw = localStorage.getItem("spark_iot_session");
  return raw ? JSON.parse(raw) : null;
}

export function saveSession(session: Session) {
  localStorage.setItem("spark_iot_session", JSON.stringify(session));
}

export function clearSession() {
  localStorage.removeItem("spark_iot_session");
}

class ApiRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function commandRequestOutcome(error: unknown): "rejected" | "outcome_unknown" {
  // Timeout, gateway and transport failures do not prove the server rejected
  // the command. Only classify our known pre-acceptance client errors here.
  return error instanceof ApiRequestError && [400, 401, 403, 404, 409, 422, 429].includes(error.status)
    ? "rejected"
    : "outcome_unknown";
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const session = getSession();
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...(options.headers ?? {})
    }
  });
  if (!response.ok) throw new ApiRequestError(await response.text().catch(() => ""), response.status);
  return response.json();
}

function postCommand(path: string, signal_id: string, value: unknown) {
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  return request<CommandResult>(path, {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify({ signal_id, value }),
  });
}

export const api = {
  login: (email: string, password: string) => request<Session>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  register: (payload: { tenant_name: string; full_name: string; email: string; password: string }) => request<Session>("/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  requestPasswordReset: (email: string) => request<{ status: string; message: string; reset_token?: string }>("/auth/password-reset/request", { method: "POST", body: JSON.stringify({ email }) }),
  confirmPasswordReset: (token: string, password: string) => request<{ status: string; message: string }>("/auth/password-reset/confirm", { method: "POST", body: JSON.stringify({ token, password }) }),
  me: () => request<UserProfile>("/auth/me"),
  resendEmailVerification: () => request<StatusResponse>("/auth/email-verification/resend", { method: "POST" }),
  confirmEmailVerification: (token: string) => request<StatusResponse>("/auth/email-verification/confirm", { method: "POST", body: JSON.stringify({ token }) }),
  onboarding: () => request<OnboardingState>("/onboarding"),
  updateOnboarding: (state: OnboardingState) => request<OnboardingState>("/onboarding", { method: "PATCH", body: JSON.stringify(state) }),
  usage: () => request<UsageSummary>("/tenant/usage"),
  projects: () => request<Project[]>("/projects"),
  createProject: (project: ProjectCreate) => request<Project>("/projects", { method: "POST", body: JSON.stringify(project) }),
  updateProject: (projectId: string, project: ProjectUpdate) => request<Project>(`/projects/${projectId}`, { method: "PUT", body: JSON.stringify(project) }),
  deleteProject: (projectId: string) => request<StatusResponse>(`/projects/${projectId}`, { method: "DELETE" }),
  devices: () => request<Device[]>("/devices"),
  createDevice: (device: DeviceCreate) => request<Device>("/devices", { method: "POST", body: JSON.stringify(device) }),
  updateDevice: (deviceId: string, device: DeviceUpdate) => request<Device>(`/devices/${deviceId}`, { method: "PUT", body: JSON.stringify(device) }),
  deleteDevice: (deviceId: string) => request<StatusResponse>(`/devices/${deviceId}`, { method: "DELETE" }),
  dashboard: (projectId: string) => request<Dashboard>(`/dashboards/project/${projectId}`),
  saveDashboard: (dashboard: Dashboard) => request<Dashboard>(`/dashboards/${dashboard.id}`, { method: "PUT", body: JSON.stringify({ revision: dashboard.revision, widgets: dashboard.widgets }) }),
  latest: (projectId: string) => request<Telemetry[]>(`/telemetry/projects/${projectId}/latest`),
  demoLatest: (projectId: string) => request<Record<string, Telemetry>>(`/demo/projects/${projectId}/latest`),
  demoBoardTest: (projectId: string) => request<LiveBoardTestPayload>(`/demo/projects/${projectId}/board-test`),
  demoTemplates: () => request<DeviceTemplate[]>("/demo/templates"),
  demoTemplate: (templateId: string) => request<DeviceTemplate>(`/demo/templates/${templateId}`),
  saveDemoTemplate: (template: DeviceTemplate) => request<DeviceTemplate>(`/demo/templates/${template.id}`, { method: "PUT", body: JSON.stringify(template) }),
  templates: () => request<DeviceTemplate[]>("/templates"),
  templateAlertStatus: (templateId: string) => request<TemplateAlertStatus[]>(`/templates/${encodeURIComponent(templateId)}/alert-status`),
  createTemplate: (template: DeviceTemplate) => request<DeviceTemplate>("/templates", { method: "POST", body: JSON.stringify(template) }),
  saveTemplate: (template: DeviceTemplate) => request<DeviceTemplate>(`/templates/${template.id}`, { method: "PUT", body: JSON.stringify(template) }),
  deleteTemplate: (templateId: string) => request<StatusResponse>(`/templates/${templateId}`, { method: "DELETE" }),
  demoCommand: (deviceId: string, signal_id: string, value: unknown) => request<{ status: string; topic: string; payload: { value: unknown } }>(`/demo/devices/${deviceId}/commands`, { method: "POST", body: JSON.stringify({ signal_id, value }) }),
  demoCommandLogs: (deviceId: string) => request<CommandLogItem[]>(`/demo/devices/${deviceId}/command-logs`),
  commandLogs: (deviceId: string) => request<CommandLogItem[]>(`/devices/${deviceId}/command-logs`),
  demoHistory: (deviceId: string, signal_id?: string) => request<Telemetry[]>(`/demo/devices/${deviceId}/history${signal_id ? `?signal_id=${encodeURIComponent(signal_id)}` : ""}`),
  demoHistoryCsvUrl: (deviceId: string, signal_id?: string) => apiUrl(`/demo/devices/${deviceId}/history.csv${signal_id ? `?signal_id=${encodeURIComponent(signal_id)}` : ""}`),
  history: (deviceId: string, signal_id?: string) => request<Telemetry[]>(`/telemetry/devices/${deviceId}/history${signal_id ? `?signal_id=${encodeURIComponent(signal_id)}` : ""}`),
  historyCsvUrl: (deviceId: string, signal_id?: string) => apiUrl(`/telemetry/devices/${deviceId}/history.csv${signal_id ? `?signal_id=${encodeURIComponent(signal_id)}` : ""}`),
  command: (deviceId: string, signal_id: string, value: unknown) => postCommand(`/devices/${deviceId}/commands`, signal_id, value),
  testCommand: (deviceId: string, signal_id: string, value: boolean) => postCommand(`/devices/${deviceId}/commands?track_ack=true`, signal_id, value),
  regenerateDeviceToken: (deviceId: string) => request<Device>(`/devices/${deviceId}/regenerate-token`, { method: "POST" }),
  notifications: () => request<NotificationItem[]>("/notifications"),
  createNotification: (title: string, body: string) => request<NotificationItem>("/notifications", { method: "POST", body: JSON.stringify({ title, body }) }),
  markNotificationRead: (notificationId: string) => request<NotificationItem>(`/notifications/${notificationId}/read`, { method: "PATCH" }),
  schedules: () => request<ScheduleItem[]>("/schedules"),
  createSchedule: (schedule: ScheduleCreate) => request<ScheduleItem>("/schedules", { method: "POST", body: JSON.stringify(schedule) }),
  deleteSchedule: (scheduleId: string) => request<StatusResponse>(`/schedules/${scheduleId}`, { method: "DELETE" }),
  pushPublicKey: () => request<{ public_key: string }>("/notifications/push-public-key"),
  savePushSubscription: (subscription: PushSubscriptionJSON) => request<{ status: string }>("/notifications/push-subscriptions", { method: "POST", body: JSON.stringify(subscription) }),
  removePushSubscription: (subscription: PushSubscriptionJSON) => request<void>("/notifications/push-subscriptions", { method: "DELETE", body: JSON.stringify(subscription) })
};

export function realtimeUrl(projectId: string) {
  const absoluteBase = API_BASE.startsWith("http")
    ? API_BASE
    : `${window.location.origin}${API_BASE.startsWith("/") ? "" : "/"}${API_BASE}`;
  const base = absoluteBase.replace("http://", "ws://").replace("https://", "wss://");
  return `${base}/realtime/ws?project_id=${encodeURIComponent(projectId)}`;
}
