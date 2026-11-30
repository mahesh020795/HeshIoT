import { ArrowRight, Bell, CalendarClock, CheckCircle2, ChevronDown, Copy, Cpu, Database, LayoutDashboard, Lock, LogIn, LogOut, MapPinned, Menu, Pencil, PlugZap, Plus, RadioTower, Settings, TerminalSquare, Trash2, UserCircle, Workflow, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DashboardConnectionStatus, DashboardPage, LocalDashboardPage } from "./pages/DashboardPage";
import { DevicesPage } from "./pages/DevicesPage";
import { HistoryPage } from "./pages/HistoryPage";
import { LoginPage } from "./pages/LoginPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { SchedulesPage } from "./pages/SchedulesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StarterWorkspacePage } from "./pages/StarterWorkspacePage";
import { TemplateStudioPage } from "./pages/TemplateStudioPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { HeshBrand } from "./components/HeshBrand";
import { SparkSelect } from "./components/SparkSelect";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { DashboardDataFreshness, DashboardHeaderDetails, latestReceivedAt, type DashboardFreshness } from "./components/DashboardHeaderDetails";
import { demoDevices, demoLatest, demoNotifications, demoProjects, demoTemplates } from "./lib/demoData";
import { api, clearSession, commandRequestOutcome, getSession, type Session } from "./lib/api";
import { copyText } from "./lib/clipboard";
import { findPlan } from "./lib/planCatalog";
import { ACK_WAIT_MS, boardTestStatus, commandStatusLabel, pendingCommand, reliableCommand, type CommandAttempt } from "./lib/boardTest";
import type { CommandLogItem, Dashboard, Device, DeviceCreate, DeviceTemplate, DeviceUpdate, LiveBoardTestPayload, NotificationItem, OnboardingState, Project, ProjectCreate, ProjectUpdate, ScheduleCreate, ScheduleItem, Telemetry, UserProfile } from "./lib/types";

type View = "dashboard" | "setup" | "projects" | "templates" | "devices" | "live" | "schedules" | "history" | "notifications" | "settings";
type SaveState = "saved" | "unsaved" | "saving" | "error";
type TemplatePreset = "Smart Irrigation" | "Smart Home" | "Energy Monitor" | "Blank";
type StudioLaunchStep = "Setup" | "Migrate" | "Datastreams" | "Dashboard" | "Notifications" | "Code" | "Simulator";
type QuickStartDraft = { projectName: string; projectDescription: string; board: DeviceTemplate["board"]; preset: TemplatePreset; deviceName: string };
type ProjectCreateWithTemplate = ProjectCreate & { template_id?: string };
type AuthLinkRoute = { kind: "reset"; token: string; email: string } | { kind: "verify"; token: string } | null;

// Turn off to restore the previous header and separate connection strip.
const SHOW_COMPACT_DASHBOARD_HEADER = true;

function currentAuthLinkRoute(): AuthLinkRoute {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") ?? "";
  if (window.location.pathname === "/reset-password" && token) {
    return { kind: "reset", token, email: params.get("email") ?? "" };
  }
  if (window.location.pathname === "/verify-email" && token) {
    return { kind: "verify", token };
  }
  return null;
}

export function App() {
  const [view, setView] = useState<View>("dashboard");
  const [session, setSession] = useState<Session | null>(() => getSession());
  const [authScreenOpen, setAuthScreenOpen] = useState(false);
  const [authLinkRoute, setAuthLinkRoute] = useState<AuthLinkRoute>(() => currentAuthLinkRoute());
  const [selectedProjectId, setSelectedProjectId] = useState<string>(demoProjects[0].id);
  const [demoProjectRows, setDemoProjectRows] = useState<Project[]>(demoProjects);
  const [demoDeviceRows, setDemoDeviceRows] = useState<Device[]>(demoDevices);
  const [templates, setTemplates] = useState<DeviceTemplate[]>(demoTemplates);
  const [accountProjects, setAccountProjects] = useState<Project[]>([]);
  const [accountDevices, setAccountDevices] = useState<Device[]>([]);
  const [accountTemplates, setAccountTemplates] = useState<DeviceTemplate[]>([]);
  const [accountDashboards, setAccountDashboards] = useState<Record<string, Dashboard>>({});
  const [accountLatest, setAccountLatest] = useState<Record<string, Telemetry>>({});
  const [dashboardFreshness, setDashboardFreshness] = useState<{ projectId: string; value: DashboardFreshness }>();
  const [accountNotifications, setAccountNotifications] = useState<NotificationItem[]>([]);
  const [accountSchedules, setAccountSchedules] = useState<ScheduleItem[]>([]);
  const [accountLoadState, setAccountLoadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const [connectionGuideProject, setConnectionGuideProject] = useState<string | null>(null);
  const [boardSelection, setBoardSelection] = useState<Record<string, string>>({});
  const [demoPreviewMode, setDemoPreviewMode] = useState(false);
  const [demoPreviewProjectId, setDemoPreviewProjectId] = useState(demoProjects[0].id);
  const [dashboardSelectorOpen, setDashboardSelectorOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavToggleRef = useRef<HTMLButtonElement>(null);
  const [templateStudioId, setTemplateStudioId] = useState<string | null>(null);
  const [templateStudioInitialStep, setTemplateStudioInitialStep] = useState<StudioLaunchStep>("Setup");
  const [templateSaveStates, setTemplateSaveStates] = useState<Record<string, SaveState>>(() => Object.fromEntries(demoTemplates.map((template) => [template.id, "saved"])));
  const [templateSaveError, setTemplateSaveError] = useState<string>("");

  const isAccountMode = Boolean(session) && !demoPreviewMode;
  const activeProjects = isAccountMode ? accountProjects : demoProjectRows;
  const activeDevices = isAccountMode ? accountDevices : demoDeviceRows;
  const activeLatest = isAccountMode ? accountLatest : demoLatest;
  const activeTemplates = isAccountMode ? accountTemplates : templates;
  const activeSelectedProjectId = session && demoPreviewMode ? demoPreviewProjectId : selectedProjectId;
  const selectedProject = useMemo(() => activeProjects.find((project) => project.id === activeSelectedProjectId), [activeProjects, activeSelectedProjectId]);
  const selectedProjectDevices = useMemo(() => activeDevices.filter((device) => device.project_id === activeSelectedProjectId), [activeDevices, activeSelectedProjectId]);
  const selectedDevice = selectedProjectDevices.find((device) => device.id === boardSelection[activeSelectedProjectId]) ?? selectedProjectDevices[0];
  const selectedTemplate = useMemo(() => activeTemplates.find((template) => template.dashboard.project_id === activeSelectedProjectId) ?? activeTemplates[0], [activeTemplates, activeSelectedProjectId]);
  const compactDashboardHeader = SHOW_COMPACT_DASHBOARD_HEADER && view === "dashboard";
  const recordDashboardFreshness = useCallback((projectId: string, readings: Telemetry[] | null) => {
    const value = readings === null ? "unavailable" : latestReceivedAt(readings);
    setDashboardFreshness((current) => {
      if (current?.projectId === projectId) {
        if (typeof current.value === "number" && (typeof value !== "number" || current.value >= value)) return current;
        if (current.value === value) return current;
      }
      return { projectId, value };
    });
  }, []);
  const dashboardSelectorProjects = useMemo(
    () => isAccountMode ? activeProjects.filter((project) => (accountDashboards[project.id]?.widgets.length ?? 0) > 0) : activeProjects,
    [accountDashboards, activeProjects, isAccountMode]
  );
  const accountPlan = findPlan(userProfile?.plan_code);

  const nav = [
    ["dashboard", LayoutDashboard, "Dashboard"],
    ["templates", Workflow, "Templates"],
    ["projects", MapPinned, "Projects"],
    ["devices", Cpu, "Devices"],
    ["live", PlugZap, "Board Test"],
    ["schedules", CalendarClock, "Schedules"],
    ["history", Database, "Data History"],
    ["notifications", Bell, "Notifications"],
    ["settings", Settings, "Settings"]
  ] as const;
  const pageTitle = view === "dashboard"
    ? selectedProject ? `${selectedProject.name} Dashboard` : "HeshIoT Dashboard"
    : view === "setup" ? "Connect your hardware"
      : view === "templates" && templateStudioId ? "Template Studio"
        : nav.find(([id]) => id === view)?.[2] ?? "Workspace";
  const projectScopedView = view === "live" || view === "schedules";
  const navGroups = [
    { label: "Workspace", views: ["dashboard", "projects", "templates"] },
    { label: "Operate", views: ["devices", "live", "schedules", "history", "notifications"] },
    { label: "Account", views: ["settings"] }
  ];

  const closeMobileNavigation = useCallback((returnFocus = false) => {
    setMobileNavOpen(false);
    if (returnFocus) mobileNavToggleRef.current?.focus();
  }, []);

  useEffect(() => {
    document.body.classList.toggle("hesh-mobile-nav-locked", mobileNavOpen);

    return () => {
      document.body.classList.remove("hesh-mobile-nav-locked");
    };
  }, [mobileNavOpen]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeMobileNavigation(true);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [closeMobileNavigation, mobileNavOpen]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const desktopQuery = window.matchMedia("(min-width: 981px)");
    function handleDesktopChange(event: MediaQueryListEvent) {
      if (event.matches) closeMobileNavigation();
    }
    if (desktopQuery.matches) closeMobileNavigation();
    desktopQuery.addEventListener("change", handleDesktopChange);
    return () => desktopQuery.removeEventListener("change", handleDesktopChange);
  }, [closeMobileNavigation]);

  async function refreshAccountData() {
    if (!session) return;
    const [me, onboardingState] = await Promise.all([
      api.me().catch(() => null),
      api.onboarding().catch(() => null)
    ]);
    setUserProfile(me);
    setOnboarding(onboardingState);
  }

  useEffect(() => {
    let mounted = true;
    async function loadTemplates() {
      try {
        const persisted = await api.demoTemplates();
        if (!mounted || !persisted.length) return;
        setTemplates(persisted);
        setTemplateSaveStates(Object.fromEntries(persisted.map((template) => [template.id, "saved"])));
      } catch {
        if (mounted) {
          setTemplates(demoTemplates);
          setTemplateSaveStates(Object.fromEntries(demoTemplates.map((template) => [template.id, "saved"])));
        }
      }
    }
    void loadTemplates();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    async function loadAccountWorkspace() {
      if (!session) {
        setAccountProjects([]);
        setAccountDevices([]);
        setAccountTemplates([]);
        setAccountDashboards({});
        setAccountLatest({});
        setAccountNotifications([]);
        setAccountSchedules([]);
        setUserProfile(null);
        setOnboarding(null);
        setDemoPreviewMode(false);
        setAccountLoadState("idle");
        setSelectedProjectId((current) => demoProjects.some((project) => project.id === current) ? current : demoProjects[0].id);
        return;
      }
      setAccountLoadState("loading");
      try {
        const [me, onboardingState] = await Promise.all([
          api.me().catch(() => null),
          api.onboarding().catch(() => null)
        ]);
        if (!mounted) return;
        setUserProfile(me);
        setOnboarding(onboardingState);
        if (me && !me.email_verified) {
          setAccountLoadState("ready");
          return;
        }
        const [projects, devices, accountTemplateRows, notifications, schedules] = await Promise.all([
          api.projects(),
          api.devices(),
          api.templates().catch(() => []),
          api.notifications().catch(() => []),
          api.schedules().catch(() => [])
        ]);
        if (!mounted) return;
        setAccountProjects(projects);
        setAccountDevices(devices);
        setAccountTemplates(accountTemplateRows);
        setTemplateSaveStates((current) => ({ ...current, ...Object.fromEntries(accountTemplateRows.map((template) => [template.id, "saved" as SaveState])) }));
        setAccountNotifications(notifications);
        setAccountSchedules(schedules);
        setAccountLoadState("ready");
        if (projects.length) setSelectedProjectId((current) => projects.some((project) => project.id === current) ? current : projects[0].id);
      } catch {
        if (mounted) setAccountLoadState("error");
      }
    }
    void loadAccountWorkspace();
    return () => {
      mounted = false;
    };
  }, [session]);

  useEffect(() => {
    if (!session || !selectedProjectId || !accountProjects.some((project) => project.id === selectedProjectId)) return;
    let mounted = true;
    async function loadSelectedAccountProject() {
      try {
        const [dashboard, readings] = await Promise.all([api.dashboard(selectedProjectId), api.latest(selectedProjectId)]);
        if (!mounted) return;
        setAccountDashboards((current) => ({ ...current, [selectedProjectId]: dashboard }));
        setAccountLatest(Object.fromEntries(readings.map((reading) => [`${reading.device_id}:${reading.signal_id}`, reading])));
      } catch {
        // Keep the account shell usable even when a tenant has no dashboard yet.
      }
    }
    void loadSelectedAccountProject();
    return () => {
      mounted = false;
    };
  }, [session, selectedProjectId, accountProjects]);

  function updateTemplate(nextTemplate: DeviceTemplate) {
    if (isAccountMode) {
      setAccountTemplates((current) => current.map((item) => item.id === nextTemplate.id ? nextTemplate : item));
    } else {
      setTemplates((current) => current.map((item) => item.id === nextTemplate.id ? nextTemplate : item));
    }
    setTemplateSaveStates((current) => ({ ...current, [nextTemplate.id]: "unsaved" }));
    setTemplateSaveError("");
  }

  async function saveTemplate(templateId: string) {
    const source = isAccountMode ? accountTemplates : templates;
    const template = source.find((item) => item.id === templateId);
    if (!template) return false;
    setTemplateSaveStates((current) => ({ ...current, [templateId]: "saving" }));
    setTemplateSaveError("");
    try {
      const latestDashboard = isAccountMode ? accountDashboards[template.dashboard.project_id] : undefined;
      const savePayload = latestDashboard && latestDashboard.revision > template.dashboard.revision
        ? { ...template, dashboard: { ...template.dashboard, revision: latestDashboard.revision } }
        : template;
      const saved = isAccountMode ? await api.saveTemplate(savePayload) : await api.saveDemoTemplate(savePayload);
      if (isAccountMode) {
        setAccountTemplates((current) => current.map((item) => item.id === saved.id ? saved : item));
        setAccountDashboards((current) => ({ ...current, [saved.dashboard.project_id]: saved.dashboard }));
      } else {
        setTemplates((current) => current.map((item) => item.id === saved.id ? saved : item));
      }
      setTemplateSaveStates((current) => ({ ...current, [templateId]: "saved" }));
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Save failed";
      setTemplateSaveError(templateSaveErrorMessage(message));
      setTemplateSaveStates((current) => ({ ...current, [templateId]: "error" }));
      return false;
    }
  }

  function handleLogin(nextSession: Session) {
    closeMobileNavigation();
    setSession(nextSession);
    setAuthScreenOpen(false);
    setAuthLinkRoute(null);
    if (typeof window !== "undefined" && ["/reset-password", "/verify-email"].includes(window.location.pathname)) {
      window.history.pushState({}, "", "/");
    }
    setDemoPreviewMode(false);
    setView("dashboard");
  }

  function signOut() {
    closeMobileNavigation();
    clearSession();
    setSession(null);
    setAuthScreenOpen(false);
    setUserProfile(null);
    setOnboarding(null);
    setDemoPreviewMode(false);
    setView("dashboard");
  }

  async function createAccountSchedule(schedule: ScheduleCreate) {
    const created = await api.createSchedule(schedule);
    setAccountSchedules((current) => [created, ...current]);
    return created;
  }

  async function regenerateAccountDeviceToken(deviceId: string) {
    const updated = await api.regenerateDeviceToken(deviceId);
    setAccountDevices((current) => current.map((device) => device.id === updated.id ? updated : device));
    return updated;
  }

  async function regenerateDemoDeviceToken(deviceId: string) {
    const updated = demoDeviceRows.find((device) => device.id === deviceId);
    if (!updated) throw new Error("Device not found");
    const rotated = { ...updated, token: `spk_demo_rotated_${Date.now().toString(36)}` };
    setDemoDeviceRows((current) => current.map((device) => device.id === deviceId ? rotated : device));
    return rotated;
  }

  async function updateDevice(deviceId: string, device: DeviceUpdate) {
    if (isAccountMode) {
      const updated = await api.updateDevice(deviceId, device);
      setAccountDevices((current) => current.map((item) => item.id === updated.id ? updated : item));
      return updated;
    }
    let updatedDevice: Device | undefined;
    setDemoDeviceRows((current) => current.map((item) => {
      if (item.id !== deviceId) return item;
      updatedDevice = { ...item, ...device };
      return updatedDevice;
    }));
    return updatedDevice ?? demoDeviceRows.find((item) => item.id === deviceId)!;
  }

  async function deleteDevice(deviceId: string) {
    if (isAccountMode) {
      await api.deleteDevice(deviceId);
      setAccountDevices((current) => current.filter((device) => device.id !== deviceId));
      return;
    }
    setDemoDeviceRows((current) => current.filter((device) => device.id !== deviceId));
  }

  async function createAccountDevice(device: DeviceCreate) {
    const created = await api.createDevice(device);
    const templatesForDevice = accountTemplates.filter((template) => template.dashboard.project_id === created.project_id);
    const savedTemplates: DeviceTemplate[] = [];
    for (const template of templatesForDevice) {
      const bound = bindUnassignedTemplateWidgetsToDevice(template, created);
      if (bound !== template) {
        savedTemplates.push(await api.saveTemplate(bound));
      }
    }
    setAccountDevices((current) => [created, ...current]);
    if (savedTemplates.length) {
      setAccountTemplates((current) => current.map((template) => savedTemplates.find((saved) => saved.id === template.id) ?? template));
      setAccountDashboards((current) => ({
        ...current,
        ...Object.fromEntries(savedTemplates.map((template) => [template.dashboard.project_id, template.dashboard]))
      }));
      setTemplateSaveStates((current) => ({ ...current, ...Object.fromEntries(savedTemplates.map((template) => [template.id, "saved" as SaveState])) }));
    }
    return created;
  }

  async function createDemoDevice(device: DeviceCreate) {
    const id = `demo-device-${Date.now()}`;
    const created: Device = {
      id,
      project_id: device.project_id,
      name: device.name,
      board: device.board,
      is_online: false,
      token: `spk_demo_${Date.now().toString(36)}`,
      telemetry_topic: `spark/v1/demo-tenant/${id}/telemetry/{signal_id}`,
      command_topic: `spark/v1/demo-tenant/${id}/command/{signal_id}`
    };
    setTemplates((current) => current.map((template) => bindUnassignedTemplateWidgetsToDevice(template, created)));
    setDemoDeviceRows((current) => [created, ...current]);
    return created;
  }

  async function createAccountProject(project: ProjectCreateWithTemplate) {
    const { template_id, ...projectPayload } = project;
    const created = await api.createProject(projectPayload);
    setAccountProjects((current) => [created, ...current]);
    setSelectedProjectId(created.id);
    markFirstProjectCreated(created.id);
    if (template_id) {
      const sourceTemplate = activeTemplates.find((template) => template.id === template_id);
      if (sourceTemplate) {
        const dashboard = await api.dashboard(created.id);
        const draft = cloneTemplateForProject(sourceTemplate, created, dashboard);
        const template = await api.createTemplate(draft);
        setAccountTemplates((current) => [template, ...current.filter((item) => item.id !== template.id)]);
        setAccountDashboards((current) => ({ ...current, [created.id]: template.dashboard }));
        setTemplateSaveStates((current) => ({ ...current, [template.id]: "saved" }));
      }
    }
    return created;
  }

  async function createDemoProject(project: ProjectCreateWithTemplate) {
    const id = `demo-project-${Date.now()}`;
    const created: Project = {
      id,
      name: project.name,
      description: project.description || "Demo sandbox project",
      is_active: true
    };
    setDemoProjectRows((current) => [created, ...current]);
    selectActiveProject(created.id);
    if (project.template_id) {
      const sourceTemplate = activeTemplates.find((template) => template.id === project.template_id);
      if (sourceTemplate) {
        const dashboard: Dashboard = {
          id: `demo-dashboard-${Date.now()}`,
          project_id: created.id,
          name: `${created.name} Dashboard`,
          revision: 1,
          widgets: []
        };
        const cloned = cloneTemplateForProject(sourceTemplate, created, dashboard);
        setTemplates((current) => [cloned, ...current]);
      }
    }
    return created;
  }

  async function updateProject(projectId: string, project: ProjectUpdate) {
    if (isAccountMode) {
      const updated = await api.updateProject(projectId, project);
      setAccountProjects((current) => current.map((item) => item.id === updated.id ? updated : item));
      return updated;
    }
    let updatedProject: Project | undefined;
    setDemoProjectRows((current) => current.map((item) => {
      if (item.id !== projectId) return item;
      updatedProject = { ...item, ...project };
      return updatedProject;
    }));
    return updatedProject ?? demoProjectRows.find((item) => item.id === projectId)!;
  }

  async function deleteProject(projectId: string) {
    if (isAccountMode) {
      await api.deleteProject(projectId);
      setAccountProjects((current) => current.filter((project) => project.id !== projectId));
      setAccountDevices((current) => current.filter((device) => device.project_id !== projectId));
      setAccountTemplates((current) => current.filter((template) => template.dashboard.project_id !== projectId));
    } else {
      setDemoProjectRows((current) => current.filter((project) => project.id !== projectId));
      setDemoDeviceRows((current) => current.filter((device) => device.project_id !== projectId));
      setTemplates((current) => current.filter((template) => template.dashboard.project_id !== projectId));
    }
    if (activeSelectedProjectId === projectId) {
      const fallback = activeProjects.find((project) => project.id !== projectId);
      if (fallback) selectActiveProject(fallback.id);
    }
  }

  async function deleteTemplate(templateId: string) {
    if (isAccountMode) {
      await api.deleteTemplate(templateId);
      setAccountTemplates((current) => current.filter((template) => template.id !== templateId));
    } else {
      setTemplates((current) => current.filter((template) => template.id !== templateId));
    }
  }

  async function createAccountTemplate(projectId: string, board: DeviceTemplate["board"], preset: TemplatePreset) {
    const project = accountProjects.find((item) => item.id === projectId);
    if (!project) throw new Error("Project not found");
    const dashboard = accountDashboards[projectId] ?? await api.dashboard(projectId);
    const device = accountDevices.find((item) => item.project_id === projectId);
    const draft = buildStarterTemplateDraft(project, dashboard, device, board, preset);
    const created = await api.createTemplate(draft);
    setAccountTemplates((current) => [created, ...current.filter((item) => item.id !== created.id)]);
    setAccountDashboards((current) => ({ ...current, [created.dashboard.project_id]: created.dashboard }));
    setTemplateSaveStates((current) => ({ ...current, [created.id]: "saved" }));
    setSelectedProjectId(created.dashboard.project_id);
    setTemplateStudioId(created.id);
    return created;
  }

  async function createDemoTemplate(projectId: string, board: DeviceTemplate["board"], preset: TemplatePreset) {
    const project = demoProjectRows.find((item) => item.id === projectId) ?? activeProjects.find((item) => item.id === projectId);
    if (!project) throw new Error("Project not found");
    const device = demoDeviceRows.find((item) => item.project_id === projectId);
    const dashboard: Dashboard = {
      id: `demo-dashboard-${Date.now()}`,
      project_id: project.id,
      name: `${project.name} Dashboard`,
      revision: 1,
      widgets: []
    };
    const draft = buildStarterTemplateDraft(project, dashboard, device, board, preset);
    const created: DeviceTemplate = {
      ...draft,
      id: `demo-template-${Date.now()}`,
      dashboard: {
        ...draft.dashboard,
        id: dashboard.id,
        project_id: project.id
      }
    };
    setTemplates((current) => [created, ...current]);
    selectActiveProject(project.id);
    setTemplateStudioInitialStep("Setup");
    setTemplateStudioId(created.id);
    return created;
  }

  async function deleteSchedule(scheduleId: string) {
    if (isAccountMode) {
      await api.deleteSchedule(scheduleId);
      setAccountSchedules((current) => current.filter((schedule) => schedule.id !== scheduleId));
    }
  }

  async function createAccountQuickStart(draft: QuickStartDraft) {
    const projectName = draft.projectName.trim();
    const projectDescription = draft.projectDescription.trim();
    const deviceName = draft.deviceName.trim();
    if (!projectName || !deviceName) throw new Error("Project and device name are required");

    const project = await api.createProject({
      name: projectName,
      description: projectDescription || `${draft.preset} workspace`
    });
    const dashboard = await api.dashboard(project.id);
    const device = await api.createDevice({ project_id: project.id, name: deviceName, board: draft.board });
    const templateDraft = buildStarterTemplateDraft(project, dashboard, device, draft.board, draft.preset);
    const template = await api.createTemplate(templateDraft);

    setAccountProjects((current) => [project, ...current.filter((item) => item.id !== project.id)]);
    setAccountDashboards((current) => ({ ...current, [project.id]: template.dashboard }));
    setAccountTemplates((current) => [template, ...current.filter((item) => item.id !== template.id)]);
    setAccountDevices((current) => [device, ...current.filter((item) => item.id !== device.id)]);
    setTemplateSaveStates((current) => ({ ...current, [template.id]: "saved" }));
    setSelectedProjectId(project.id);
    setConnectionGuideProject(project.id);
    markFirstProjectCreated(project.id);
    setTemplateStudioInitialStep("Code");
    setTemplateStudioId(template.id);
    setView("templates");
  }

  async function openDemoPreview() {
    const previewProjectId = templates.find((template) => template.dashboard.project_id === demoPreviewProjectId)?.dashboard.project_id
      ?? templates[0]?.dashboard.project_id
      ?? demoProjectRows[0]?.id
      ?? demoProjects[0].id;
    setDemoPreviewProjectId(previewProjectId);
    setDemoPreviewMode(true);
    if (onboarding) {
      const updated = { ...onboarding, demo_viewed: true };
      setOnboarding(updated);
      try {
        await api.updateOnboarding(updated);
      } catch {
        // Demo preview still works if the progress update fails.
      }
    }
  }

  function markFirstProjectCreated(projectId: string) {
    if (!onboarding) return;
    if (onboarding.first_project_id) return;
    const updated = {
      ...onboarding,
      current_step: "project",
      completed_steps: Array.from(new Set([...onboarding.completed_steps, "starter_workspace", "project"])),
      first_project_id: projectId,
    };
    setOnboarding(updated);
    void api.updateOnboarding(updated).catch(() => {
      // Project creation succeeded; keep the UI moving even if progress persistence needs retry later.
    });
  }

  function openSelectedTemplateStudio(initialStep: StudioLaunchStep = "Setup") {
    const template = selectedTemplate ?? activeTemplates[0];
    if (!template) {
      setView("templates");
      setTemplateStudioId(null);
      return;
    }
    selectActiveProject(template.dashboard.project_id);
    setTemplateStudioInitialStep(initialStep);
    setTemplateStudioId(template.id);
    setView("templates");
  }

  function selectActiveProject(projectId: string) {
    if (session && demoPreviewMode) setDemoPreviewProjectId(projectId);
    else setSelectedProjectId(projectId);
  }

  function selectNavigationView(nextView: View) {
    setView(nextView);
    if (nextView === "templates") setTemplateStudioId(null);
    if (mobileNavOpen) {
      closeMobileNavigation(true);
    }
  }

  if (authScreenOpen) {
    return <LoginPage onLogin={handleLogin} onCancel={() => setAuthScreenOpen(false)} />;
  }

  if (authLinkRoute?.kind === "reset") {
    return (
      <LoginPage
        onLogin={handleLogin}
        onCancel={() => {
          setAuthLinkRoute(null);
          window.history.pushState({}, "", "/");
          setAuthScreenOpen(false);
        }}
        initialMode="reset"
        initialEmail={authLinkRoute.email}
        initialResetToken={authLinkRoute.token}
      />
    );
  }

  if (authLinkRoute?.kind === "verify") {
    return <EmailVerificationLink token={authLinkRoute.token} onSignIn={() => {
      setAuthLinkRoute(null);
      window.history.pushState({}, "", "/");
      setAuthScreenOpen(true);
    }} />;
  }

  const onboardingStep = onboarding?.current_step ?? userProfile?.onboarding_step;

  if (session && userProfile && !userProfile.email_verified && !demoPreviewMode) {
    return (
      <VerifyEmailPage
        user={userProfile}
        onVerified={() => {
          void refreshAccountData();
        }}
        onPreviewDemo={() => void openDemoPreview()}
        onLogout={signOut}
      />
    );
  }

  if (session && userProfile?.email_verified && accountLoadState === "ready" && accountProjects.length === 0 && view === "dashboard" && !demoPreviewMode && (onboardingStep === "starter_workspace" || onboardingStep === undefined)) {
    return (
      <StarterWorkspacePage
        user={userProfile}
        onCreateProject={() => setView("setup")}
        onOpenSetupFlow={() => setView("setup")}
        onPreviewDemo={() => void openDemoPreview()}
      />
    );
  }

  return (
    <div className={view === "dashboard" ? "app-shell spark-ui dashboard-shell" : "app-shell spark-ui"} data-testid="app-shell" data-ui-mode="operation">
      <aside className={`sidebar ${mobileNavOpen ? "mobile-nav-open" : ""}`.trim()} data-testid="product-sidebar">
        <div className="brand"><HeshBrand tagline /></div>
        <button
          type="button"
          className="mobile-nav-toggle"
          ref={mobileNavToggleRef}
          aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"}
          aria-controls="main-navigation"
          aria-expanded={mobileNavOpen}
          onClick={() => mobileNavOpen ? closeMobileNavigation(true) : setMobileNavOpen(true)}
        >
          {mobileNavOpen ? <X size={20} /> : <Menu size={20} />}
          <span>Menu</span>
        </button>
        <nav id="main-navigation" aria-label="Main navigation">
          {navGroups.map((group) => (
            <div key={group.label} className="workspace-nav-group">
              <span className="workspace-nav-label">{group.label}</span>
              {group.views.map((item) => {
                const [id, Icon, label] = nav.find(([key]) => key === item)!;
                return <button key={id} type="button" aria-current={view === id ? "page" : undefined} className={view === id ? "active" : ""} onClick={() => selectNavigationView(id)}><span className="workspace-nav-icon" aria-hidden="true"><Icon size={17} /></span>{label}</button>;
              })}
            </div>
          ))}
        </nav>
        <div className={`session-card ${session ? "signed-in" : ""}`} data-testid="session-mode-card">
          <span className="section-kicker">{isAccountMode ? "Pro account" : demoPreviewMode ? "Demo preview" : "Demo workspace"}</span>
          <div><UserCircle size={16} /><strong>{isAccountMode ? userProfile?.full_name ?? userProfile?.email ?? "HeshIoT account" : demoPreviewMode ? "Preview dashboard" : "Sample workspace"}</strong></div>
          <small>{isAccountMode ? userProfile?.email ?? "Signed in workspace" : demoPreviewMode ? "Simulated telemetry only" : "Explore the platform before sign in"}</small>
          {isAccountMode && <small className="session-plan-line">Package: {accountPlan.name} · {accountPlan.usageHighlights[1]} · {accountPlan.usageHighlights[0]}</small>}
          {session ? (
            <button type="button" onClick={signOut}><LogOut size={16} />Sign out</button>
          ) : (
            <button type="button" className="primary" onClick={() => { closeMobileNavigation(); setAuthScreenOpen(true); }}><LogIn size={16} />Sign in to account</button>
          )}
        </div>
      </aside>
      <main
        className={view === "dashboard" ? "dashboard-main" : undefined}
        data-testid="app-main"
        inert={mobileNavOpen ? true : undefined}
        aria-hidden={mobileNavOpen ? true : undefined}
      >
        <header className={view === "dashboard" ? `topbar app-page-header cockpit-header${compactDashboardHeader ? " dashboard-compact-header" : ""}` : "topbar app-page-header"} data-testid="cockpit-header">
          <div className={view === "dashboard" ? "dashboard-header-grid spark-page-header-grid product-header-grid" : "standard-header-grid product-header-grid"} data-testid={view === "dashboard" ? "dashboard-header-grid" : undefined}>
          <div className={view === "dashboard" ? "cockpit-title-block spark-page-header-primary" : "cockpit-title-block"} data-testid={view === "dashboard" ? "dashboard-header-primary" : undefined}>
            {!compactDashboardHeader && <span className="workspace-context"><span aria-hidden="true" />{isAccountMode ? (view === "dashboard" ? "Project dashboard" : "Workspace") : "Sample workspace"}</span>}
            <h1>{pageTitle}</h1>
            {compactDashboardHeader && selectedProject && (
              <div className="dashboard-meta">
                <DashboardConnectionStatus devices={selectedProjectDevices} />
                <DashboardDataFreshness simulated={!isAccountMode} freshness={dashboardFreshness?.projectId === activeSelectedProjectId ? dashboardFreshness.value : undefined} />
              </div>
            )}
          </div>
          <div className="top-actions">
            {view === "dashboard" && dashboardSelectorProjects.length > 0 && (
              <DashboardProjectSelector
                projects={dashboardSelectorProjects}
                selectedProjectId={activeSelectedProjectId}
                open={dashboardSelectorOpen}
                onToggle={() => setDashboardSelectorOpen((current) => !current)}
                onSelect={(projectId) => {
                  selectActiveProject(projectId);
                  setDashboardSelectorOpen(false);
                }}
              />
            )}
            {view === "dashboard" && selectedTemplate?.dashboard.project_id === activeSelectedProjectId && (
              <button className="dashboard-edit-action" type="button" onClick={() => openSelectedTemplateStudio("Dashboard")}><Pencil size={15} aria-hidden="true" />Edit layout</button>
            )}
            {compactDashboardHeader && selectedProject && (
              <DashboardHeaderDetails
                key={activeSelectedProjectId}
                templateName={selectedTemplate?.dashboard.project_id === activeSelectedProjectId ? selectedTemplate.name : undefined}
                onDevices={() => setView("devices")}
                onBoardTest={() => setView("live")}
                onHistory={() => setView("history")}
              />
            )}
            {projectScopedView && activeProjects.length > 0 && <SparkSelect ariaLabel="Project selector" value={activeSelectedProjectId} onChange={selectActiveProject} options={activeProjects.map((project) => ({ value: project.id, label: project.name }))} />}
          </div>
          </div>
        </header>
        {demoPreviewMode && (
          <div className="demo-preview-banner" role="status" aria-label="Demo dashboard status">
            <strong>Demo dashboard</strong>
            <span>Simulated telemetry. Create your first project to connect real hardware.</span>
            <button type="button" onClick={() => setDemoPreviewMode(false)}>Back to workspace</button>
          </div>
        )}
        {view === "setup" && (
          <LaunchWizardPanel
            projectCount={activeProjects.length}
            templateCount={activeTemplates.length}
            deviceCount={activeDevices.length}
            datastreamCount={selectedTemplate?.signals.length ?? 0}
            selectedProjectName={selectedProject?.name ?? "HeshIoT project"}
            selectedDeviceName={selectedDevice?.name ?? activeDevices[0]?.name ?? "ESP board"}
            accountMode={isAccountMode}
            onCreateQuickStart={isAccountMode ? createAccountQuickStart : undefined}
            onOpenProjects={() => setView("projects")}
            onOpenTemplate={() => openSelectedTemplateStudio("Setup")}
            onOpenDatastreams={() => openSelectedTemplateStudio("Datastreams")}
            onOpenDevices={() => setView("devices")}
            onOpenCode={() => openSelectedTemplateStudio("Code")}
            onOpenLiveTest={() => setView("live")}
          />
        )}
        {view === "dashboard" && (isAccountMode ? (
          <DashboardPage
            key={activeSelectedProjectId}
            projectId={activeSelectedProjectId}
            devices={selectedProjectDevices}
            showConnectionStatus={!compactDashboardHeader}
            onReceivedTelemetry={compactDashboardHeader ? recordDashboardFreshness : undefined}
            onCreateDashboard={() => setView("setup")}
            onPreviewDemo={() => void openDemoPreview()}
          />
        ) : <LocalDashboardPage key={selectedTemplate.id} projectId={activeSelectedProjectId} initialDashboard={selectedTemplate.dashboard} initialLatest={demoLatest} devices={selectedProjectDevices} showConnectionStatus={!compactDashboardHeader} />)}
        {view === "projects" && <ProjectsView projects={activeProjects} templates={activeTemplates} accountMode={isAccountMode} onCreateProject={isAccountMode ? createAccountProject : createDemoProject} onUpdateProject={updateProject} onDeleteProject={deleteProject} />}
        {view === "templates" && (
          templateStudioId ? (
            <TemplateStudioPage
              key={`${templateStudioId}-${templateStudioInitialStep}`}
              templates={activeTemplates}
              selectedTemplateId={templateStudioId}
              initialStep={templateStudioInitialStep}
              device={selectedDevice}
              accountMode={isAccountMode}
              projectDevices={selectedProjectDevices}
              onSelectDevice={(id) => setBoardSelection((current) => ({ ...current, [activeSelectedProjectId]: id }))}
              latest={activeLatest}
              saveState={templateSaveStates[templateStudioId] ?? "saved"}
              saveError={templateSaveError}
              onSave={() => void saveTemplate(templateStudioId)}
              onChange={updateTemplate}
              onViewDashboard={async () => {
                const saved = (templateSaveStates[templateStudioId] ?? "saved") === "saved" || await saveTemplate(templateStudioId);
                if (saved) setView("dashboard");
              }}
              onVerifyReading={selectedDevice ? async () => {
                const saved = (templateSaveStates[templateStudioId] ?? "saved") === "saved" || await saveTemplate(templateStudioId);
                if (!saved) return;
                setConnectionGuideProject(activeSelectedProjectId);
                setView("live");
              } : undefined}
            />
          ) : (
            <TemplateLibrary
              templates={activeTemplates}
              projects={activeProjects}
              accountMode={isAccountMode}
              onCreateTemplate={isAccountMode ? createAccountTemplate : createDemoTemplate}
              onDeleteTemplate={deleteTemplate}
              onOpenSetup={() => setView("setup")}
              onOpen={(template) => {
                selectActiveProject(template.dashboard.project_id);
                setTemplateStudioInitialStep("Setup");
                setTemplateStudioId(template.id);
              }}
            />
          )
        )}
        {view === "devices" && (
          <DevicesPage
            devices={activeDevices}
            templates={activeTemplates}
            projects={activeProjects}
            accountMode={isAccountMode}
            onCreateDevice={isAccountMode ? createAccountDevice : createDemoDevice}
            onRegenerateToken={isAccountMode ? regenerateAccountDeviceToken : regenerateDemoDeviceToken}
            onUpdateDevice={updateDevice}
            onDeleteDevice={deleteDevice}
          />
        )}
        {view === "live" && <LiveBoardTestView key={`${activeSelectedProjectId}:${selectedDevice?.id ?? "none"}`} projectId={activeSelectedProjectId} devices={selectedDevice ? [selectedDevice] : []} templateSignals={selectedTemplate?.dashboard.project_id === activeSelectedProjectId ? selectedTemplate.signals : []} latest={activeLatest} accountMode={isAccountMode} guide={connectionGuideProject === activeSelectedProjectId ? {
          onBack: () => openSelectedTemplateStudio("Code"),
          onFinish: () => { setConnectionGuideProject(null); setView("dashboard"); }
        } : undefined} />}
        {view === "schedules" && (
          <SchedulesPage
            accountMode={isAccountMode}
            projects={activeProjects}
            devices={activeDevices}
            schedules={accountSchedules}
            selectedProjectId={activeSelectedProjectId}
            onCreateSchedule={createAccountSchedule}
            onDeleteSchedule={deleteSchedule}
          />
        )}
        {view === "history" && <HistoryPage devices={activeDevices} initialLatest={activeLatest} accountMode={isAccountMode} />}
        {view === "notifications" && <NotificationsPage initialItems={isAccountMode ? accountNotifications : demoNotifications} accountMode={isAccountMode} />}
        {view === "settings" && <SettingsPage />}
      </main>
    </div>
  );
}

function EmailVerificationLink({ token, onSignIn }: { token: string; onSignIn: () => void }) {
  const [state, setState] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your HeshIoT email...");

  useEffect(() => {
    let mounted = true;
    async function confirm() {
      try {
        const response = await api.confirmEmailVerification(token);
        if (!mounted) return;
        setMessage(response.message);
        setState("success");
      } catch {
        if (!mounted) return;
        setMessage("Verification failed. Use the latest email link or resend verification after signing in.");
        setState("error");
      }
    }
    void confirm();
    return () => {
      mounted = false;
    };
  }, [token]);

  return (
    <main className="login-screen" data-ui-mode="brand">
      <section className="login-panel auth-card">
        <HeshBrand className="auth-brand" tagline />
        <h1 className="auth-title">Email verification</h1>
        <p className={state === "error" ? "error" : state === "success" ? "success" : "muted-text auth-intro"}>{message}</p>
        <button type="button" className="primary auth-primary-action" onClick={onSignIn}>Sign in to your workspace</button>
      </section>
    </main>
  );
}

function DashboardProjectSelector({ projects, selectedProjectId, open, onToggle, onSelect }: {
  projects: Project[];
  selectedProjectId: string;
  open: boolean;
  onToggle: () => void;
  onSelect: (projectId: string) => void;
}) {
  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? projects[0];
  return (
    <div className="project-switcher spark-page-header-selector spark-select" data-testid="dashboard-header-selector">
      <button
        type="button"
        className="spark-select-trigger"
        aria-label="Dashboard project selector"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={onToggle}
      >
        <strong title={selectedProject?.name}>{selectedProject?.name ?? "Select dashboard"}</strong>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="spark-select-menu" role="listbox" aria-label="Dashboard projects">
          {projects.map((project) => (
            <button
              type="button"
              role="option"
              aria-selected={project.id === selectedProjectId}
              title={project.name}
              className={project.id === selectedProjectId ? "spark-select-option selected" : "spark-select-option"}
              key={project.id}
              onClick={() => onSelect(project.id)}
            >
              <span>{project.name}</span>
              {project.id === selectedProjectId && <CheckCircle2 size={16} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LaunchWizardPanel({
  projectCount,
  templateCount,
  deviceCount,
  datastreamCount,
  selectedProjectName,
  selectedDeviceName,
  accountMode = false,
  onCreateQuickStart,
  onOpenProjects,
  onOpenTemplate,
  onOpenDatastreams,
  onOpenDevices,
  onOpenCode,
  onOpenLiveTest
}: {
  projectCount: number;
  templateCount: number;
  deviceCount: number;
  datastreamCount: number;
  selectedProjectName: string;
  selectedDeviceName: string;
  accountMode?: boolean;
  onCreateQuickStart?: (draft: QuickStartDraft) => Promise<void>;
  onOpenProjects: () => void;
  onOpenTemplate: () => void;
  onOpenDatastreams: () => void;
  onOpenDevices: () => void;
  onOpenCode: () => void;
  onOpenLiveTest: () => void;
}) {
  const [quickStartDraft, setQuickStartDraft] = useState<QuickStartDraft>({
    projectName: "Smart Irrigation",
    projectDescription: "GPS, camera and pump controls",
    board: "ESP32",
    preset: "Smart Irrigation",
    deviceName: "ESP32 Irrigation Node"
  });
  const [quickStartState, setQuickStartState] = useState<"idle" | "building" | "error">("idle");
  const [quickStartError, setQuickStartError] = useState("");
  const steps = [
    { title: "Choose template", detail: `${templateCount}/10 templates ready`, action: "Open template studio", onClick: onOpenTemplate, icon: Workflow },
    { title: "Create project", detail: `${projectCount}/10 projects ready`, action: "Open project setup", onClick: onOpenProjects, icon: MapPinned },
    { title: "Add signals", detail: `${datastreamCount} signals mapped`, action: "Edit signals", onClick: onOpenDatastreams, icon: Database },
    { title: "Add device", detail: `${deviceCount}/10 devices provisioned`, action: "Open devices", onClick: onOpenDevices, icon: Cpu },
    { title: "Generate Arduino code", detail: `Sketch targets ${selectedDeviceName}`, action: "Open code generator", onClick: onOpenCode, icon: TerminalSquare },
    { title: "Board test", detail: "MQTT telemetry and command ACK", action: "Open board test", onClick: onOpenLiveTest, icon: PlugZap }
  ] as const;

  async function buildQuickStartWorkspace() {
    if (!onCreateQuickStart) return;
    setQuickStartState("building");
    setQuickStartError("");
    try {
      await onCreateQuickStart(quickStartDraft);
      setQuickStartState("idle");
    } catch (error) {
      setQuickStartState("error");
      setQuickStartError(error instanceof Error ? error.message : "Quick start failed. Check Pro limits and try again.");
    }
  }

  return (
    <section className="launch-wizard-panel" data-testid="launch-wizard-panel" aria-label="HeshIoT first-use launch wizard">
      <div className="launch-wizard-copy">
        <h2>HeshIoT Launch Wizard</h2>
        <p>Create a project, connect a device, and check that its first reading reaches your dashboard.</p>
        <div className="launch-wizard-status" role="status" aria-label="Guided setup progress">
          <span><CheckCircle2 size={16} /><strong>6 guided steps</strong></span>
          <small>Follow the path to connect {selectedProjectName} to {selectedDeviceName}.</small>
        </div>
        {accountMode && (
          <div className="account-quickstart-card" data-testid="account-quickstart-card">
            <span className="section-kicker">Start with a template</span>
            <div className="account-quickstart-grid">
              <label>
                Project name
                <input
                  aria-label="Quick start project name"
                  value={quickStartDraft.projectName}
                  onChange={(event) => setQuickStartDraft((current) => ({ ...current, projectName: event.target.value }))}
                />
              </label>
              <label>
                Description
                <input
                  aria-label="Quick start project description"
                  value={quickStartDraft.projectDescription}
                  onChange={(event) => setQuickStartDraft((current) => ({ ...current, projectDescription: event.target.value }))}
                />
              </label>
              <label>
                Board
                <SparkSelect
                  ariaLabel="Quick start board"
                  value={quickStartDraft.board}
                  onChange={(value) => setQuickStartDraft((current) => ({ ...current, board: value as DeviceTemplate["board"] }))}
                  options={["ESP32", "ESP8266", "Arduino", "Raspberry Pi Pico", "STM32"].map((board) => ({ value: board, label: board }))}
                />
              </label>
              <label>
                Preset
                <SparkSelect
                  ariaLabel="Quick start preset"
                  value={quickStartDraft.preset}
                  onChange={(value) => setQuickStartDraft((current) => ({ ...current, preset: value as TemplatePreset }))}
                  options={["Smart Irrigation", "Smart Home", "Energy Monitor", "Blank"].map((preset) => ({ value: preset, label: preset }))}
                />
              </label>
              <label>
                Device name
                <input
                  aria-label="Quick start device name"
                  value={quickStartDraft.deviceName}
                  onChange={(event) => setQuickStartDraft((current) => ({ ...current, deviceName: event.target.value }))}
                />
              </label>
            </div>
            <button className="primary" type="button" onClick={() => void buildQuickStartWorkspace()} disabled={quickStartState === "building"}>
              <Plus size={16} />{quickStartState === "building" ? "Building..." : "Build workspace"}
            </button>
            {quickStartError && <small className="account-quickstart-error">{quickStartError}</small>}
          </div>
        )}
      </div>
      <div className="launch-wizard-steps">
        {steps.map((step, index) => {
          const Icon = step.icon;
          return (
            <article key={step.title} className="launch-wizard-step" data-testid="launch-wizard-step">
              <span className="launch-wizard-step-number">{index + 1}</span>
              <Icon size={18} />
              <div>
                <h3>{step.title}</h3>
                <small>{step.detail}</small>
              </div>
              <button type="button" onClick={step.onClick}>{step.action}<ArrowRight size={14} /></button>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function LiveBoardTestView({ projectId, devices, templateSignals, latest, accountMode = false, guide }: { projectId: string; devices: Device[]; templateSignals: DeviceTemplate["signals"]; latest: Record<string, Telemetry>; accountMode?: boolean; guide?: { onBack: () => void; onFinish: () => void } }) {
  const fallback = useMemo<LiveBoardTestPayload>(() => ({
    tenant_id: tenantFromDeviceTopic(devices[0]?.telemetry_topic) ?? "demo-tenant",
    project_id: projectId,
    mqtt: {
      host: typeof window === "undefined" ? "localhost" : window.location.hostname,
      port: 1883,
      protocol: "mqtt"
    },
    devices: devices.map((device) => ({
      id: device.id,
      name: device.name,
      board: device.board,
      is_online: device.is_online,
      last_seen_at: device.last_seen_at ?? null,
      telemetry_topic: device.telemetry_topic,
      command_topic: device.command_topic,
      command_delivery: device.command_delivery
    })),
    latest
  }), [devices, latest, projectId]);
  const [payload, setPayload] = useState<LiveBoardTestPayload>(fallback);
  const [commandLogs, setCommandLogs] = useState<CommandLogItem[]>([]);
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");
  const [quickTestStatus, setQuickTestStatus] = useState<"idle" | "publishing" | "published" | "simulated" | "error" | "rejected" | "outcome_unknown">("idle");
  const [readingCheck, setReadingCheck] = useState(0);
  const [testSignalId, setTestSignalId] = useState("");
  const [attempt, setAttempt] = useState<CommandAttempt>();
  const [statusTime, setStatusTime] = useState(0);
  useEffect(() => {
    if (!attempt) return;
    const timer = window.setTimeout(() => setStatusTime(Date.now()), ACK_WAIT_MS + 10);
    return () => window.clearTimeout(timer);
  }, [attempt]);

  useEffect(() => {
    let mounted = true;
    async function load() {
      if (accountMode) {
        try {
          const rows = await api.latest(projectId);
          if (!mounted) return;
          const readings = Object.fromEntries(rows.map((row) => [`${row.device_id}:${row.signal_id}`, row]));
          setPayload({ ...fallback, latest: readings });
          setStatus("live");
        } catch {
          if (mounted) setStatus("offline");
        }
        return;
      }
      try {
        const next = await api.demoBoardTest(projectId);
        if (!mounted) return;
        setPayload(next);
        setStatus("live");
      } catch {
        if (!mounted) return;
        setPayload(fallback);
        setStatus("offline");
      }
    }
    void load();
    const id = window.setInterval(load, 5000);
    return () => {
      mounted = false;
      window.clearInterval(id);
    };
  }, [accountMode, fallback, projectId, readingCheck]);

  const device = payload.devices[0] ?? fallback.devices[0];
  const latestRows = Object.values(payload.latest).filter((reading) => reading.device_id === device?.id);
  const hasTelemetry = latestRows.length > 0;
  const hasMappedReading = latestRows.some((reading) => templateSignals.some((signal) => signal.signal_id === reading.signal_id) && (!accountMode || (reading.origin === "device" && Date.parse(reading.server_at) >= Date.now() - 10 * 60_000)));
  const testSignals = templateSignals.filter((signal) => signal.dataType === "boolean");
  const matchingCommand = attempt && commandLogs.find((log) => log.command_id === attempt.id && reliableCommand(log));
  const deliveryStatus = matchingCommand?.status ?? attempt?.initialStatus ?? "";
  const hasCommand = accountMode
    ? ["published", "broker_accepted", "device_acknowledged"].includes(deliveryStatus)
    : commandLogs.some((log) => log.status !== "ack");
  const trackedStatus = attempt ? boardTestStatus(attempt, commandLogs, statusTime) : null;
  const hasAck = accountMode ? trackedStatus === "Device acknowledged" : commandLogs.some((log) => log.status === "ack");
  const telemetryTimes = latestRows
    .map((reading) => reading.server_at)
    .sort()
  const lastTelemetryAt = telemetryTimes[telemetryTimes.length - 1];
  const lastCommand = commandLogs.find((log) => log.status !== "ack");
  const lastAck = commandLogs.find((log) => ["ack", "device_acknowledged"].includes(log.status) && (!accountMode || (attempt && log.command_id === attempt.id)));
  const quickTestChannel = accountMode ? (testSignalId || testSignals[0]?.signal_id || "") : device?.id === "device-home" ? "S0" : "S3";
  const quickTestTopic = (device?.command_topic ?? "spark/v1/demo-tenant/device-irrigation/command/{signal_id}").replace("{signal_id}", quickTestChannel);
  const quickTestAckTopic = quickTestTopic.replace("/command/", "/ack/").replace("/command_v2/", "/ack_v2/");
  const quickTestPayload = "{\"value\":true}";

  async function publishQuickTestCommand() {
    if (!device?.id || !quickTestChannel || pendingCommand(deliveryStatus)) return;
    setQuickTestStatus("publishing");
    setAttempt(undefined);
    try {
      if (accountMode) {
        const result = await api.testCommand(device.id, quickTestChannel, true);
        if ((!reliableCommand(result) && result.status !== "published") || !result.command_id) {
          setQuickTestStatus("error");
          return;
        }
        const now = Date.now();
        setStatusTime(now);
        setAttempt({ id: result.command_id, acceptedAt: now, initialStatus: result.status, delivery: result.delivery });
        setQuickTestStatus("published");
        const queuedLog = {
          id: `local-command-${Date.now()}`,
          device_id: device.id,
          signal_id: quickTestChannel,
          value: true,
          status: result.status,
          delivery: result.delivery,
          command_id: result.command_id,
          created_at: new Date().toISOString()
        };
        try {
          const next = await api.commandLogs(device.id);
          setCommandLogs(next.length ? next : [queuedLog]);
        } catch {
          setCommandLogs((current) => [queuedLog, ...current]);
        }
      } else {
        const response = await api.demoCommand(device.id, quickTestChannel, true);
        setQuickTestStatus(response.status === "simulated" ? "simulated" : response.status === "published" ? "published" : "error");
        const next = await api.demoCommandLogs(device.id);
        setCommandLogs(next);
      }
    } catch (error) {
      setQuickTestStatus(accountMode ? commandRequestOutcome(error) : "error");
    }
  }

  useEffect(() => {
    if (!device?.id) return;
    let mounted = true;
    async function loadLogs() {
      try {
        const next = accountMode ? await api.commandLogs(device.id) : await api.demoCommandLogs(device.id);
        if (mounted) setCommandLogs(next);
      } catch {
          // Preserve last known state when the monitor cannot refresh.
      }
    }
    void loadLogs();
    const id = window.setInterval(loadLogs, accountMode && pendingCommand(deliveryStatus) ? 1500 : 4000);
    return () => {
      mounted = false;
      window.clearInterval(id);
    };
  }, [accountMode, device?.id, deliveryStatus]);

  return (
    <section className="support-page live-test-page live-system-page" data-testid="live-test-page">
      {guide && (
        <section className="panel connection-guide" aria-labelledby="connection-guide-title">
          <div>
            <span className="section-kicker">Connect a device · 3 of 3</span>
            <h2 id="connection-guide-title">Verify your first reading</h2>
            <p role="status">{status === "offline" ? "Couldn’t check for readings. Try again." : hasMappedReading ? `Reading received from ${device?.name}.` : `Waiting for ${device?.name ?? "your device"} to send a mapped signal. Leave your board powered on; this screen checks automatically.`}</p>
          </div>
          <div className="connection-guide-actions">
            <button type="button" onClick={guide.onBack}>Back to sketch</button>
            {hasMappedReading && status === "live"
              ? <button className="primary" type="button" onClick={guide.onFinish}>Open live dashboard <ArrowRight size={16} /></button>
              : <button className="primary" type="button" onClick={() => setReadingCheck((value) => value + 1)}>Check again</button>}
          </div>
        </section>
      )}
      <div className="support-hero live-test-hero live-system-hero" data-testid="live-test-hero">
        <div>
          <h2>Verify your ESP32 / NodeMCU connection</h2>
          <p>Check whether the board sends a reading and acknowledges a test command.</p>
        </div>
        <div className="support-metrics">
          <span><strong>{device?.board ?? "Board"}</strong><small>Selected device</small></span>
          <span><strong>{latestRows.length}</strong><small>Live values</small></span>
          <span><strong>{status}</strong><small>API state</small></span>
        </div>
      </div>

      <section className="board-health-strip" data-testid="board-health-strip">
        <BoardHealthItem
          label="MQTT endpoint"
          value={status === "live" ? `${payload.mqtt.host}:${payload.mqtt.port}` : "Check API and broker"}
        />
        <BoardHealthItem
          label="Last telemetry"
          value={lastTelemetryAt ? new Date(lastTelemetryAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "Waiting for telemetry"}
        />
        <BoardHealthItem
          label="Last command"
          value={lastCommand ? `${lastCommand.signal_id} ${formatCommandValue(lastCommand.value)}` : "Waiting for command"}
        />
        <BoardHealthItem
          label="Last ACK"
          value={lastAck ? `${lastAck.signal_id} ACK received` : "Waiting for ACK"}
        />
      </section>

      <section className="connection-proof-timeline" data-testid="connection-proof-timeline">
        <div>
          <span className="section-kicker">Connection proof</span>
          <h2>Three checks before handover</h2>
          <p>Telemetry must arrive, HeshIoT must publish a command, and the board should return an ACK.</p>
        </div>
        <div className="proof-steps">
          <ProofStep
            state={hasTelemetry ? "complete" : "waiting"}
            title="Telemetry received"
            body={hasTelemetry ? "Latest signal readings are landing from the selected board." : "Waiting for MQTT or HTTP telemetry from the selected board."}
          />
          <ProofStep
            state={hasCommand ? "complete" : "waiting"}
            title="Command published"
            body={hasCommand ? "A dashboard switch/button command was published to the device topic." : "Waiting for switch/button command activity."}
          />
          <ProofStep
            state={hasAck ? "complete" : "waiting"}
            title="Board ACK"
            body={hasAck ? "The board acknowledged the command. This is not proof of physical execution." : "Waiting for the board to publish an ACK packet."}
          />
        </div>
      </section>

      <section className="panel board-quick-test" data-testid="board-quick-test">
        <div>
          <span className="section-kicker">Command test</span>
          <h2>Send one test command</h2>
          <p>Use a safe test device. The sketch should acknowledge the command with `SparkIoT.ack`; no physical output is required to check delivery.</p>
        </div>
        <div className="quick-test-command-grid">
          <QuickCopyField label="Test command topic" value={quickTestTopic} copyLabel="Copy test command topic" />
          <QuickCopyField label={device?.command_delivery === "reliable" ? "Requested value (envelope added by HeshIoT)" : "Payload"} value={quickTestPayload} copyLabel="Copy test payload" />
          <QuickCopyField label="Expected board ACK" value={quickTestAckTopic} copyLabel="Copy expected ACK topic" />
        </div>
        <div className="quick-test-actions">
          {accountMode && testSignals.length > 0 && <SparkSelect ariaLabel="Test signal" value={quickTestChannel} onChange={setTestSignalId} options={testSignals.map((signal) => ({ value: signal.signal_id, label: `${signal.signal_id} · ${signal.name}` }))} />}
          <button className="primary" onClick={publishQuickTestCommand} disabled={!quickTestChannel || quickTestStatus === "publishing" || pendingCommand(deliveryStatus)}>
            <PlugZap size={16} />{quickTestStatus === "publishing" ? "Sending..." : "Send test command"}
          </button>
          <span role="status" className={`quick-test-status ${quickTestStatus}`}>{accountMode ? (trackedStatus ?? (!quickTestChannel ? "No boolean command signal in this template" : quickTestStatus === "error" ? "Could not send command" : quickTestStatus === "publishing" ? "Sending…" : quickTestStatus === "rejected" || quickTestStatus === "outcome_unknown" ? commandStatusLabel(quickTestStatus) : "Ready to test")) : quickTestStatus === "idle" ? "Ready to test" : quickTestStatus}</span>
        </div>
      </section>

      <section className="panel board-troubleshooting-card">
        <div>
          <span className="section-kicker">Troubleshooting</span>
          <h2>Troubleshooting if no data appears</h2>
        </div>
        <ul>
          <li><strong>Token</strong><span>Token must match the selected device. Regenerate and reupload code if the board was shared or lost.</span></li>
          <li><strong>Topic</strong><span>Topic must use the same tenant and device ID shown in Board Test.</span></li>
          <li><strong>Signal ID</strong><span>The signal ID must match the dashboard binding, for example S0 for temperature or S3 for relay control.</span></li>
        </ul>
      </section>

      <details className="panel live-test-advanced">
        <summary><RadioTower size={18} /> Advanced MQTT details</summary>
        <div className="live-test-grid live-system-grid" data-testid="live-test-grid">
          <article className="live-connection-card">
            <div className="panel-title"><RadioTower size={18} /><h2>MQTT broker</h2></div>
            <div className="connection-stack">
              <ConnectionLine label="Host" value={payload.mqtt.host} />
              <ConnectionLine label="Port" value={String(payload.mqtt.port)} />
              <ConnectionLine label="Tenant" value={payload.tenant_id} />
              <ConnectionLine label="Device ID" value={device?.id ?? "No device"} />
              <ConnectionLine label="Token" value={devices.find((item) => item.id === device?.id)?.token ?? "Use device token"} />
            </div>
          </article>

          <article className="live-topic-card">
            <div className="panel-title"><TerminalSquare size={18} /><h2>Board publish topics</h2></div>
            <p>Use these exact patterns in Arduino IDE. Replace <strong>{"{signal_id}"}</strong> with a signal ID such as S0, S1 or S2.</p>
            <code>{device?.telemetry_topic ?? "spark/v1/demo-tenant/device-irrigation/telemetry/{signal_id}"}</code>
            <code>{device?.command_topic ?? "spark/v1/demo-tenant/device-irrigation/command/{signal_id}"}</code>
          </article>
        </div>
      </details>

      <section className="panel live-values-panel">
        <div className="panel-title"><Database size={18} /><h2>Latest signal readings</h2></div>
        <div className="live-values-grid">
          {latestRows.length ? latestRows.map((reading) => (
            <article key={`${reading.device_id}:${reading.signal_id}`} className="live-value-card">
              <span>{reading.signal_id}</span>
              <strong>{formatLiveValue(reading.value)}{reading.unit ?? ""}</strong>
              <small>{new Date(reading.server_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</small>
            </article>
          )) : <div className="empty-state"><strong>No board data yet</strong><p>Publish MQTT telemetry to S0, S1 or another signal ID and this panel will update.</p></div>}
        </div>
      </section>

      <section className="panel command-monitor-panel live-system-command-monitor" data-testid="live-command-monitor">
        <div className="panel-title"><TerminalSquare size={18} /><h2>Command monitor</h2></div>
        <p>Shows commands sent by HeshIoT and ACK packets returned by the board.</p>
        <div className="command-log-list">
          {commandLogs.length ? commandLogs.map((log) => (
            <article key={log.id} className={`command-log-row ${log.status}`}>
              <span className="command-log-status">{log.status === "ack" || log.status === "device_acknowledged" ? "Board ACK" : commandStatusLabel(log.status)}</span>
              <div>
                <strong>{log.signal_id}</strong>
                <code>{formatCommandValue(log.value)}</code>
              </div>
              <time>{new Date(log.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
            </article>
          )) : (
            <div className="empty-state compact"><strong>No command activity yet</strong><p>Click a dashboard switch, then publish an ACK from the board to see the full loop.</p></div>
          )}
        </div>
      </section>
    </section>
  );
}

function BoardHealthItem({ label, value }: { label: string; value: string }) {
  return (
    <article className="board-health-item">
      <small>{label}</small>
      <strong>{value}</strong>
    </article>
  );
}

function QuickCopyField({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
  return (
    <span>
      <small>{label}</small>
      <code>{value}</code>
      <button type="button" onClick={() => void copyText(value)} aria-label={copyLabel}><Copy size={14} />Copy</button>
    </span>
  );
}

function ProofStep({ state, title, body }: { state: "complete" | "waiting"; title: string; body: string }) {
  return (
    <article className={`proof-step ${state}`}>
      <span aria-hidden="true">{state === "complete" ? <CheckCircle2 size={16} /> : "—"}</span>
      <div>
        <strong>{title}</strong>
        <p>{body}</p>
      </div>
    </article>
  );
}

function ConnectionLine({ label, value }: { label: string; value: string }) {
  return <div className="connection-line"><span>{label}</span><code>{value}</code><button onClick={() => void copyText(value)} aria-label={`Copy ${label}`}><Copy size={14} /></button></div>;
}

function formatLiveValue(value: unknown) {
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}

function formatCommandValue(value: unknown) {
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}

function tenantFromDeviceTopic(topic?: string) {
  const parts = topic?.split("/") ?? [];
  return parts.length >= 4 && parts[0] === "spark" && parts[1] === "v1" ? parts[2] : undefined;
}

function buildStarterTemplateDraft(project: Project, dashboard: Dashboard, device: Device | undefined, board: DeviceTemplate["board"], preset: TemplatePreset): DeviceTemplate {
  const seedStreams = starterDatastreams(preset);
  const signals = seedStreams.map((stream, index) => ({ ...stream, id: `ds-${project.id}-${index}` }));
  const widgets = signals.slice(0, 10).map((stream, index) => {
    const type = widgetTypeForTemplateStream(stream.dataType);
    const isWide = type === "gps" || type === "camera" || type === "serial_lcd";
    return {
      id: `w-${project.id}-${index}`,
      type,
      title: stream.name,
      x: (index % 4) * 3,
      y: Math.floor(index / 4) * 3,
      w: isWide ? 6 : 3,
      h: isWide ? 3 : 2,
      deviceId: device?.id ?? "",
      signal_id: stream.signal_id,
      signalRecordId: stream.id,
      unit: stream.unit,
      min: stream.min,
      max: stream.max,
      color: stream.color,
      align: "center" as const
    };
  });
  return {
    id: `draft-${project.id}`,
    name: project.name,
    board,
    description: `${preset} template for ${project.name}`,
    revision: 1,
    signals,
    notifications: signals[0] ? [{
      id: `rule-${project.id}-${signals[0].signal_id}`,
      name: `${signals[0].name} Alert`,
      signalRecordId: signals[0].id,
      operator: ">",
      threshold: signals[0].max ? Math.round(signals[0].max * 0.8) : 1,
      channel: "push",
      cooldownMinutes: 15
    }] : [],
    dashboard: {
      ...dashboard,
      name: `${project.name} Dashboard`,
      widgets
    }
  };
}

export function templateSaveErrorMessage(rawMessage: string) {
  const code = extractApiErrorCode(rawMessage);
  if (code === "stale_template_revision") return "Template changed on the server. Refresh, then apply your latest edits again.";
  if (code === "stale_dashboard_revision") return "Dashboard changed on the server. Refresh, then apply your latest edits again.";
  const detail = extractApiErrorDetail(rawMessage);
  if (detail) return detail;
  return "Save failed. Check the API connection and try again.";
}

function extractApiErrorCode(rawMessage: string) {
  try {
    const parsed = JSON.parse(rawMessage);
    return parsed?.detail?.code;
  } catch {
    return rawMessage.includes("stale_dashboard_revision")
      ? "stale_dashboard_revision"
      : rawMessage.includes("stale_template_revision")
        ? "stale_template_revision"
        : "";
  }
}

function extractApiErrorDetail(rawMessage: string) {
  try {
    const parsed = JSON.parse(rawMessage);
    if (typeof parsed?.detail?.message === "string") return parsed.detail.message;
    if (typeof parsed?.detail === "string") return parsed.detail;
    if (Array.isArray(parsed?.detail)) {
      const firstMessage = parsed.detail
        .map((item: { msg?: string }) => item?.msg)
        .find((message: unknown): message is string => typeof message === "string" && message.length > 0);
      return firstMessage?.replace(/^Value error,\s*/i, "") ?? "";
    }
  } catch {
    return "";
  }
  return "";
}

function cloneTemplateForProject(source: DeviceTemplate, project: Project, dashboard: Dashboard, device?: Device): DeviceTemplate {
  const idSuffix = `${project.id}-${Date.now().toString(36)}`;
  const streamIdMap = new Map<string, string>();
  const signals = source.signals.map((stream, index) => {
    const id = `ds-${idSuffix}-${index}`;
    streamIdMap.set(stream.id, id);
    return { ...stream, id };
  });
  const widgets = source.dashboard.widgets.map((widget, index) => {
    const signalRecordId = widget.signalRecordId ? streamIdMap.get(widget.signalRecordId) : undefined;
    const stream = signals.find((item) => item.id === signalRecordId);
    return {
      ...widget,
      id: `w-${idSuffix}-${index}`,
      signalRecordId,
      deviceId: device?.id ?? "",
      title: stream?.name ?? widget.title,
      signal_id: stream?.signal_id ?? widget.signal_id,
      unit: stream?.unit ?? widget.unit,
      min: stream?.min ?? widget.min,
      max: stream?.max ?? widget.max,
      color: stream?.color ?? widget.color
    };
  });
  const notifications = source.notifications.map((rule, index) => ({
    ...rule,
    id: `rule-${idSuffix}-${index}`,
    signalRecordId: streamIdMap.get(rule.signalRecordId) ?? signals[0]?.id ?? rule.signalRecordId
  }));
  return {
    ...source,
    id: `template-${idSuffix}`,
    name: project.name,
    description: `${source.name} template applied to ${project.name}`,
    revision: 1,
    signals,
    notifications,
    dashboard: {
      ...dashboard,
      name: `${project.name} Dashboard`,
      widgets
    }
  };
}

function bindUnassignedTemplateWidgetsToDevice(template: DeviceTemplate, device: Device): DeviceTemplate {
  if (template.dashboard.project_id !== device.project_id) return template;
  if (!template.dashboard.widgets.some((widget) => !widget.deviceId)) return template;
  return {
    ...template,
    dashboard: {
      ...template.dashboard,
      widgets: template.dashboard.widgets.map((widget) => widget.deviceId ? widget : { ...widget, deviceId: device.id })
    }
  };
}

function starterDatastreams(preset: TemplatePreset) {
  const streams = {
    "Smart Irrigation": [
      ["Temperature", "S0", "float", "C", 0, 100, "#2563eb"],
      ["Humidity", "S1", "integer", "%", 0, 100, "#0ea5e9"],
      ["Soil Moisture", "S2", "integer", "%", 0, 100, "#10b981"],
      ["Pump Control", "S3", "boolean", "", 0, 1, "#f59e0b"],
      ["GPS Location", "S4", "gps", "", undefined, undefined, "#2563eb"],
      ["Camera Snapshot", "S5", "image", "", undefined, undefined, "#7c3aed"]
    ],
    "Smart Home": [
      ["Room Temperature", "S0", "float", "C", 0, 60, "#2563eb"],
      ["Main Switch", "S1", "boolean", "", 0, 1, "#10b981"],
      ["LED State", "S2", "boolean", "", 0, 1, "#f59e0b"],
      ["Power Meter", "S3", "float", "W", 0, 5000, "#0ea5e9"],
      ["LCD Message", "S4", "string", "", undefined, undefined, "#64748b"]
    ],
    "Energy Monitor": [
      ["Voltage", "S0", "float", "V", 0, 260, "#2563eb"],
      ["Current", "S1", "float", "A", 0, 100, "#0ea5e9"],
      ["Power", "S2", "float", "W", 0, 10000, "#10b981"],
      ["Energy", "S3", "float", "kWh", 0, 1000, "#f59e0b"],
      ["Relay", "S4", "boolean", "", 0, 1, "#7c3aed"]
    ],
    Blank: [
      ["Value", "S0", "float", "", 0, 100, "#2563eb"]
    ]
  } satisfies Record<TemplatePreset, Array<[string, `S${number}`, DeviceTemplate["signals"][number]["dataType"], string, number | undefined, number | undefined, string]>>;
  return streams[preset].map(([name, signal_id, dataType, unit, min, max, color]) => ({ name, signal_id, dataType, unit, min, max, color }));
}

function widgetTypeForTemplateStream(dataType: DeviceTemplate["signals"][number]["dataType"]) {
  if (dataType === "boolean") return "switch";
  if (dataType === "gps") return "gps";
  if (dataType === "image") return "camera";
  if (dataType === "string") return "serial_lcd";
  if (dataType === "time") return "time";
  if (dataType === "date") return "date";
  return "gauge";
}

function TemplateLibrary({
  templates,
  projects,
  accountMode = false,
  onCreateTemplate,
  onDeleteTemplate,
  onOpenSetup,
  onOpen
}: {
  templates: DeviceTemplate[];
  projects: Project[];
  accountMode?: boolean;
  onCreateTemplate?: (projectId: string, board: DeviceTemplate["board"], preset: TemplatePreset) => Promise<DeviceTemplate>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onOpenSetup: () => void;
  onOpen: (template: DeviceTemplate) => void;
}) {
  const templateLimit = 10;
  const isAtLimit = templates.length >= templateLimit;
  const availableProjects = projects.filter((project) => !templates.some((template) => template.dashboard.project_id === project.id));
  const templateProjectOptions = accountMode ? availableProjects : (availableProjects.length ? availableProjects : projects);
  const [createOpen, setCreateOpen] = useState(false);
  const [draftProjectId, setDraftProjectId] = useState(availableProjects[0]?.id ?? projects[0]?.id ?? "");
  const [draftBoard, setDraftBoard] = useState<DeviceTemplate["board"]>("ESP32");
  const [draftPreset, setDraftPreset] = useState<TemplatePreset>("Smart Irrigation");
  const [createState, setCreateState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [createMessage, setCreateMessage] = useState("");
  const [deleteTemplateDraft, setDeleteTemplateDraft] = useState<DeviceTemplate | null>(null);

  useEffect(() => {
    if (!draftProjectId && templateProjectOptions[0]) setDraftProjectId(templateProjectOptions[0].id);
  }, [draftProjectId, templateProjectOptions]);

  async function createTemplate() {
    if (!onCreateTemplate || (accountMode && isAtLimit) || !draftProjectId) return;
    setCreateState("saving");
    setCreateMessage("");
    try {
      const created = await onCreateTemplate(draftProjectId, draftBoard, draftPreset);
      setCreateState("saved");
      setCreateMessage("Template created. Open studio to configure signals, the dashboard and code.");
      setCreateOpen(false);
      onOpen(created);
    } catch {
      setCreateState("error");
      setCreateMessage("Template creation failed. Check project limits and API session.");
    }
  }

  return (
    <section className="support-page template-library-page">
      <div className="library-toolbar">
        <div>
          <strong>{templates.length}/10 templates used</strong>
          <span>Reusable Pro workspace designs. Apply one when creating a project.</span>
        </div>
        <button
          className="primary"
          disabled={(accountMode && isAtLimit) || !onCreateTemplate || (accountMode && !availableProjects.length)}
          aria-disabled={(accountMode && isAtLimit) || !onCreateTemplate || (accountMode && !availableProjects.length)}
          title={isAtLimit ? "Pro plan template limit reached" : accountMode ? "Create reusable template" : "Create reusable demo template"}
          onClick={() => setCreateOpen((current) => !current)}
        >
          {isAtLimit ? <Lock size={16} /> : <Plus size={16} />}
          Create template
        </button>
      </div>

      {createOpen && (
        <article className="panel project-create-card" data-testid="template-create-form">
          <div>
            <span className="section-kicker">New device template</span>
            <h2>Create template</h2>
            <p>Create a reusable template first. Later, when you create a project, choose this template to generate the project dashboard, signals and Arduino-ready bindings.</p>
          </div>
          <div className="project-create-grid">
            <label>
              Board
              <SparkSelect
                ariaLabel="Template board"
                value={draftBoard}
                onChange={(value) => setDraftBoard(value as DeviceTemplate["board"])}
                options={["ESP32", "ESP8266", "Arduino", "Raspberry Pi Pico", "STM32"].map((board) => ({ value: board, label: board }))}
              />
            </label>
            <label>
              Starter design
              <SparkSelect
                ariaLabel="Template starter design"
                value={draftPreset}
                onChange={(value) => setDraftPreset(value as TemplatePreset)}
                options={["Smart Irrigation", "Smart Home", "Energy Monitor", "Blank"].map((preset) => ({ value: preset, label: preset }))}
              />
            </label>
            <div className="template-starter-help">
              <strong>What this does</strong>
              <span>Pre-fills signals, starter widgets and notification rules. You can edit everything inside Template Studio.</span>
            </div>
          </div>
          <div className="provisioning-actions">
            <button className="primary" type="button" disabled={createState === "saving"} onClick={() => void createTemplate()}>
              <Plus size={16} />{createState === "saving" ? "Saving..." : "Save template"}
            </button>
            <button type="button" onClick={() => setCreateOpen(false)}>Cancel</button>
          </div>
        </article>
      )}

      {createMessage && <span className={`project-create-state ${createState}`}>{createMessage}</span>}

      {accountMode && projects.length === 0 && (
        <article className="panel template-library-empty" aria-labelledby="template-library-empty-title">
          <div>
            <span className="section-kicker">Project required</span>
            <h2 id="template-library-empty-title">Create your first workspace</h2>
            <p>Template Studio needs a project for its dashboard and device bindings. Return to the launch wizard to build the project, template, and starter device together.</p>
          </div>
          <button className="primary" type="button" onClick={onOpenSetup}><ArrowRight size={16} />Back to launch wizard</button>
        </article>
      )}

      <section className="template-library-grid">
        {templates.map((template) => (
          <article className="panel template-library-card" key={template.id} aria-label={`${template.name} template`}>
            <div className="template-card-topline">
              <span className="template-board-badge">{template.board}</span>
            </div>
            <div>
              <h2>{template.name}</h2>
              <p>{template.description}</p>
            </div>
            <div className="project-stat-row">
              <span><strong>{template.signals.length}</strong><small>Signals</small></span>
              <span><strong>{template.dashboard.widgets.length}</strong><small>Widgets</small></span>
              <span><strong>{template.notifications.length}</strong><small>Alerts</small></span>
            </div>
            <div className="template-channel-strip">
              {template.signals.slice(0, 5).map((stream) => <span key={stream.id}>{stream.signal_id}</span>)}
              {template.signals.length > 5 && <span>+{template.signals.length - 5}</span>}
            </div>
            <div className="entity-card-actions">
              <button className="template-open-button entity-edit-button" onClick={() => onOpen(template)} aria-label={`Open studio / Edit template ${template.name}`}>
                <Pencil size={16} />Edit template
              </button>
              <button
                className="entity-delete-button"
                type="button"
                aria-label={`Delete template ${template.name}`}
                onClick={() => setDeleteTemplateDraft(template)}
              >
                <Trash2 size={16} />Delete template
              </button>
            </div>
          </article>
        ))}
      </section>
      <ConfirmDialog
        open={Boolean(deleteTemplateDraft)}
        title="Delete template?"
        body={`This will remove "${deleteTemplateDraft?.name ?? "this template"}" from the template library. Existing saved demo state can be recreated from the starter presets.`}
        confirmLabel="Delete template"
        onCancel={() => setDeleteTemplateDraft(null)}
        onConfirm={() => {
          const templateId = deleteTemplateDraft?.id;
          setDeleteTemplateDraft(null);
          if (templateId) void onDeleteTemplate(templateId);
        }}
      />
    </section>
  );
}

function ProjectsView({ projects, templates, accountMode = false, onCreateProject, onUpdateProject, onDeleteProject }: { projects: Project[]; templates: DeviceTemplate[]; accountMode?: boolean; onCreateProject?: (project: ProjectCreateWithTemplate) => Promise<Project>; onUpdateProject: (projectId: string, project: ProjectUpdate) => Promise<Project>; onDeleteProject: (projectId: string) => Promise<void> }) {
  const projectLimit = 10;
  const isAtLimit = projects.length >= projectLimit;
  const [createOpen, setCreateOpen] = useState(false);
  const [projectDraft, setProjectDraft] = useState<ProjectCreate>({ name: "", description: "" });
  const [selectedTemplateId, setSelectedTemplateId] = useState(templates[0]?.id ?? "");
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editProjectDraft, setEditProjectDraft] = useState<ProjectUpdate>({ name: "", description: "" });
  const [createState, setCreateState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [createMessage, setCreateMessage] = useState("");
  const [deleteProjectDraft, setDeleteProjectDraft] = useState<Project | null>(null);

  useEffect(() => {
    if (!selectedTemplateId && templates[0]) setSelectedTemplateId(templates[0].id);
  }, [selectedTemplateId, templates]);

  async function createProject() {
    if (!onCreateProject || (accountMode && isAtLimit)) return;
    const name = projectDraft.name.trim();
    const description = projectDraft.description.trim();
    if (name.length < 2) {
      setCreateState("error");
      setCreateMessage("Enter a project name with at least 2 characters.");
      return;
    }
    setCreateState("saving");
    setCreateMessage("");
    try {
      await onCreateProject({ name, description, template_id: selectedTemplateId || undefined });
      setProjectDraft({ name: "", description: "" });
      setCreateOpen(false);
      setCreateState("saved");
      setCreateMessage(selectedTemplateId ? "Project created with the selected template. Next: provision a board." : "Project created. Next: choose a template and provision a board.");
    } catch {
      setCreateState("error");
      setCreateMessage("Project creation failed. Check Pro limits and API session.");
    }
  }

  async function saveProjectEdit(projectId: string) {
    const name = editProjectDraft.name.trim();
    if (name.length < 2) return;
    await onUpdateProject(projectId, { name, description: editProjectDraft.description.trim() });
    setEditingProjectId(null);
  }

  return (
    <section className="support-page">
      <div className="library-toolbar project-create-toolbar">
        <div>
          <strong>{projects.length}/10 projects used</strong>
          <span>Pro access supports ten separate dashboards/projects for current testing.</span>
        </div>
        <button
          className="primary"
          disabled={(accountMode && isAtLimit) || !onCreateProject}
          aria-disabled={(accountMode && isAtLimit) || !onCreateProject}
          title={isAtLimit ? "Pro plan project limit reached" : accountMode ? "Create project" : "Sign in to create real projects"}
          onClick={() => setCreateOpen((current) => !current)}
        >
          {isAtLimit ? <Lock size={16} /> : <Plus size={16} />}
          Create project
        </button>
      </div>

      {createOpen && (
        <article className="panel project-create-card" data-testid="project-create-form">
          <div>
            <h2>Create a project</h2>
            <p>A project keeps its devices, dashboard, and data together. Choose a template to start with a ready-made setup.</p>
          </div>
          <div className="project-create-grid">
            <label>
              Project name
              <input aria-label="Project name" value={projectDraft.name} placeholder="Aquaponics Lab" onChange={(event) => setProjectDraft((current) => ({ ...current, name: event.target.value }))} />
            </label>
            <label>
              Project description
              <input aria-label="Project description" value={projectDraft.description} placeholder="Fish tank and plant bed monitoring" onChange={(event) => setProjectDraft((current) => ({ ...current, description: event.target.value }))} />
            </label>
            <label>
              Start from template
              <SparkSelect
                ariaLabel="Project template"
                value={selectedTemplateId}
                onChange={setSelectedTemplateId}
                options={[{ value: "", label: "Blank project" }, ...templates.map((template) => ({ value: template.id, label: template.name, hint: template.board }))]}
              />
            </label>
          </div>
          <div className="provisioning-actions">
            <button className="primary" type="button" onClick={() => void createProject()} disabled={createState === "saving"}>
              <Plus size={16} />{createState === "saving" ? "Saving..." : "Save project"}
            </button>
            <button type="button" onClick={() => setCreateOpen(false)}>Cancel</button>
          </div>
        </article>
      )}

      {createMessage && <span className={`project-create-state ${createState}`}>{createMessage}</span>}

      <section className="content-grid project-grid">{projects.map((project) => {
        const template = templates.find((item) => item.dashboard.project_id === project.id);
        return (
          <article className="panel project-card" key={project.id} aria-label={`${project.name} project`}>
            <div className="project-card-head"><span className="status-dot online" /><span className="pill online-pill">Active</span></div>
            {editingProjectId === project.id ? (
              <div className="entity-edit-form">
                <label>
                  Project name
                  <input aria-label="Edit project name" value={editProjectDraft.name} onChange={(event) => setEditProjectDraft((current) => ({ ...current, name: event.target.value }))} />
                </label>
                <label>
                  Description
                  <input aria-label="Edit project description" value={editProjectDraft.description} onChange={(event) => setEditProjectDraft((current) => ({ ...current, description: event.target.value }))} />
                </label>
                <div className="entity-card-actions">
                  <button className="entity-edit-button" type="button" onClick={() => void saveProjectEdit(project.id)}>Save project</button>
                  <button type="button" onClick={() => setEditingProjectId(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <>
                <h2>{project.name}</h2>
                <p>{project.description}</p>
              </>
            )}
            <div className="project-stat-row">
              <span><strong>{template?.board}</strong><small>Board</small></span>
              <span><strong>{template?.signals.length ?? 0}</strong><small>Signals</small></span>
              <span><strong>{template?.dashboard.widgets.length ?? 0}</strong><small>Widgets</small></span>
            </div>
            <div className="entity-card-actions">
              <button className="entity-edit-button" type="button" aria-label={`Edit project ${project.name}`} onClick={() => { setEditingProjectId(project.id); setEditProjectDraft({ name: project.name, description: project.description }); }}><Pencil size={16} />Edit project</button>
              <button className="entity-delete-button" type="button" aria-label={`Delete project ${project.name}`} onClick={() => setDeleteProjectDraft(project)}><Trash2 size={16} />Delete project</button>
            </div>
          </article>
        );
      })}<article className="panel starter-capacity-card"><span className="section-kicker">Pro account capacity</span><h2>RM49 plan access</h2><p>10 projects, 10 devices and one template dashboard per project with 90-day data, GPS and camera access.</p></article></section>
      <ConfirmDialog
        open={Boolean(deleteProjectDraft)}
        title="Delete project?"
        body={`This will remove "${deleteProjectDraft?.name ?? "this project"}" and its dashboard workspace from this account.`}
        confirmLabel="Delete project"
        onCancel={() => setDeleteProjectDraft(null)}
        onConfirm={() => {
          const projectId = deleteProjectDraft?.id;
          setDeleteProjectDraft(null);
          if (projectId) void onDeleteProject(projectId);
        }}
      />
    </section>
  );
}
