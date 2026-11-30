import { CalendarClock, Clock3, Cpu, Globe2, Hash, Repeat2, ToggleLeft, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { SparkSelect } from "../components/SparkSelect";
import type { Device, Project, ScheduleCreate, ScheduleItem } from "../lib/types";

type Props = {
  accountMode: boolean;
  projects: Project[];
  devices: Device[];
  schedules: ScheduleItem[];
  selectedProjectId: string;
  onCreateSchedule: (schedule: ScheduleCreate) => Promise<ScheduleItem>;
  onDeleteSchedule: (scheduleId: string) => Promise<void>;
};

const demoSchedules: ScheduleItem[] = [
  {
    id: "demo-irrigation-morning",
    project_id: "project-irrigation",
    device_id: "device-irrigation",
    signal_id: "S3",
    value: true,
    time_of_day: "06:00",
    recurrence: "mon,wed,fri",
    timezone: "Asia/Kuala_Lumpur",
    is_active: true
  },
  {
    id: "demo-irrigation-evening-off",
    project_id: "project-irrigation",
    device_id: "device-irrigation",
    signal_id: "S3",
    value: false,
    time_of_day: "18:30",
    recurrence: "daily",
    timezone: "Asia/Kuala_Lumpur",
    is_active: true
  }
];

const fallbackTimezoneOptions = [
  "UTC",
  "Asia/Kuala_Lumpur",
  "Asia/Singapore",
  "Asia/Jakarta",
  "Asia/Bangkok",
  "Asia/Manila",
  "Asia/Tokyo",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Australia/Sydney",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "America/Toronto",
  "Africa/Johannesburg",
];

function getTimezoneOptions() {
  const supportedValuesOf = (Intl as unknown as { supportedValuesOf?: (key: "timeZone") => string[] }).supportedValuesOf;
  const browserZones = supportedValuesOf?.("timeZone") ?? [];
  return Array.from(new Set(["UTC", "Asia/Kuala_Lumpur", ...browserZones, ...fallbackTimezoneOptions])).sort((a, b) => a.localeCompare(b));
}

export function SchedulesPage({ accountMode, projects, devices, schedules, selectedProjectId, onCreateSchedule, onDeleteSchedule }: Props) {
  const firstProject = projects.find((project) => project.id === selectedProjectId) ?? projects[0];
  const availableDevices = devices.filter((device) => !firstProject || device.project_id === firstProject.id);
  const firstDevice = availableDevices[0];
  const visibleSchedules = accountMode ? schedules : demoSchedules;
  const [localDemoSchedules, setLocalDemoSchedules] = useState<ScheduleItem[]>(demoSchedules);
  const [deviceId, setDeviceId] = useState(firstDevice?.id ?? "");
  const [signal_id, setChannel] = useState("S3");
  const [commandValue, setCommandValue] = useState("true");
  const [timeOfDay, setTimeOfDay] = useState("06:00");
  const [recurrence, setRecurrence] = useState("mon,wed,fri");
  const [timezone, setTimezone] = useState("Asia/Kuala_Lumpur");
  const [createState, setCreateState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [deleteScheduleDraft, setDeleteScheduleDraft] = useState<ScheduleItem | null>(null);

  const currentDevice = availableDevices.find((device) => device.id === deviceId) ?? firstDevice;
  const currentProject = projects.find((project) => project.id === currentDevice?.project_id) ?? firstProject;
  const renderedSchedules = (accountMode ? visibleSchedules : localDemoSchedules).filter((schedule) => !firstProject || schedule.project_id === firstProject.id);

  async function handleCreate() {
    if (!currentDevice) return;
    const nextSchedule: ScheduleCreate = {
      project_id: currentProject?.id ?? selectedProjectId,
      device_id: currentDevice?.id ?? deviceId,
      signal_id: signal_id.trim() || "S3",
      value: parseCommandValue(commandValue),
      time_of_day: timeOfDay,
      recurrence,
      timezone,
      is_active: true
    };
    if (!accountMode) {
      setLocalDemoSchedules((current) => [
        { ...nextSchedule, id: `demo-schedule-${Date.now()}` },
        ...current
      ]);
      setCreateState("saved");
      return;
    }
    setCreateState("saving");
    try {
      await onCreateSchedule(nextSchedule);
      setCreateState("saved");
    } catch {
      setCreateState("error");
    }
  }

  async function handleDelete(scheduleId: string) {
    if (!accountMode) {
      setLocalDemoSchedules((current) => current.filter((schedule) => schedule.id !== scheduleId));
      return;
    }
    await onDeleteSchedule(scheduleId);
  }

  return (
    <section className="support-page schedule-system-page" data-testid="schedules-page">
      <section className="schedule-workbench schedule-workbench-single" data-testid="schedule-workbench">
        <article className="panel schedule-form-card">
          <div className="panel-title">
            <CalendarClock size={18} />
            <h2>Create board timer</h2>
          </div>
          <p>Choose a device, what it should do, and when to send the command. Check the time zone before saving.</p>
          <div className="schedule-form-grid premium-schedule-form-grid">
            <label className="premium-schedule-field">
              <span className="schedule-field-icon"><Cpu size={16} /></span>
              <span className="schedule-field-copy"><small>Device</small></span>
              <SparkSelect
                ariaLabel="Device"
                value={currentDevice?.id ?? ""}
                onChange={setDeviceId}
                options={availableDevices.map((device) => ({ value: device.id, label: device.name, hint: device.board }))}
              />
            </label>
            <label className="premium-schedule-field">
              <span className="schedule-field-icon"><Hash size={16} /></span>
              <span className="schedule-field-copy"><small>Command signal</small></span>
              <input aria-label="Command signal" value={signal_id} onChange={(event) => setChannel(event.target.value.toUpperCase())} />
            </label>
            <label className="premium-schedule-field">
              <span className="schedule-field-icon"><ToggleLeft size={16} /></span>
              <span className="schedule-field-copy"><small>Command value</small></span>
              <SparkSelect
                ariaLabel="Command value"
                value={commandValue}
                onChange={setCommandValue}
                options={["true", "false", "1", "0"].map((value) => ({ value, label: value }))}
              />
            </label>
            <label className="premium-schedule-field">
              <span className="schedule-field-icon"><Clock3 size={16} /></span>
              <span className="schedule-field-copy"><small>Run time</small></span>
              <input aria-label="Run time" type="time" value={timeOfDay} onChange={(event) => setTimeOfDay(event.target.value)} />
            </label>
            <label className="premium-schedule-field">
              <span className="schedule-field-icon"><Repeat2 size={16} /></span>
              <span className="schedule-field-copy"><small>Repeat</small></span>
              <SparkSelect
                ariaLabel="Repeat"
                value={recurrence}
                onChange={setRecurrence}
                options={[
                  { value: "daily", label: "Daily" },
                  { value: "weekdays", label: "Weekdays" },
                  { value: "weekends", label: "Weekends" },
                  { value: "mon,wed,fri", label: "Mon, Wed, Fri" },
                  { value: "tue,thu,sat", label: "Tue, Thu, Sat" }
                ]}
              />
            </label>
            <label className="premium-schedule-field">
              <span className="schedule-field-icon"><Globe2 size={16} /></span>
              <span className="schedule-field-copy"><small>Timezone</small></span>
              <SparkSelect
                ariaLabel="Timezone"
                value={timezone}
                onChange={setTimezone}
                options={getTimezoneOptions().map((zone) => ({ value: zone, label: zone }))}
              />
            </label>
          </div>
          <div className="schedule-topic-preview">
            <span>Command topic</span>
            <code>{(currentDevice?.command_topic ?? "spark/v1/demo-tenant/device-irrigation/command/{signal_id}").replace("{signal_id}", signal_id || "S3")}</code>
          </div>
          <button className="primary schedule-create-button" type="button" onClick={handleCreate} disabled={!currentDevice || createState === "saving"}>
            <Repeat2 size={16} />
            {accountMode ? "Create live schedule" : "Add demo schedule"}
          </button>
          <span className={`schedule-create-state ${createState}`}>{formatCreateState(createState, accountMode)}</span>
        </article>

      </section>

      <section className="schedule-list-grid">
        {renderedSchedules.length ? renderedSchedules.map((schedule) => (
          <ScheduleCard
            key={schedule.id}
            schedule={schedule}
            project={projects.find((project) => project.id === schedule.project_id)}
            device={devices.find((device) => device.id === schedule.device_id)}
            onDelete={() => setDeleteScheduleDraft(schedule)}
          />
        )) : (
          <article className="panel empty-state">
            <strong>No schedules yet</strong>
            <p>Create a timer to automate a relay, pump, LED, fan or virtual status output.</p>
          </article>
        )}
      </section>
      <ConfirmDialog
        open={Boolean(deleteScheduleDraft)}
        title="Delete schedule?"
        body={`This will remove "${deleteScheduleDraft ? scheduleTitle(deleteScheduleDraft, projects.find((project) => project.id === deleteScheduleDraft.project_id)) : "this schedule"}" and stop that timed command from running.`}
        confirmLabel="Delete schedule"
        onCancel={() => setDeleteScheduleDraft(null)}
        onConfirm={() => {
          const scheduleId = deleteScheduleDraft?.id;
          setDeleteScheduleDraft(null);
          if (scheduleId) void handleDelete(scheduleId);
        }}
      />
    </section>
  );
}

function ScheduleCard({ schedule, project, device, onDelete }: { schedule: ScheduleItem; project?: Project; device?: Device; onDelete: () => void }) {
  return (
    <article className="panel schedule-card">
      <div className="schedule-card-head">
        <span className="schedule-icon"><CalendarClock size={18} /></span>
        <div>
          <h2>{scheduleTitle(schedule, project)}</h2>
          <small>{device?.name ?? schedule.device_id}</small>
        </div>
        <span className={schedule.is_active ? "pill online-pill" : "pill"}>{schedule.is_active ? "Active" : "Paused"}</span>
      </div>
      <div className="schedule-time-row">
        <strong>{schedule.time_of_day}</strong>
        <span>{schedule.recurrence}</span>
      </div>
      <div className="schedule-command-row">
        <span><small>Command signal</small><strong>{schedule.signal_id}</strong></span>
        <span><small>Value</small><strong>{String(schedule.value)}</strong></span>
        <span><small>Timezone</small><strong>{schedule.timezone}</strong></span>
      </div>
      <code>{(device?.command_topic ?? "spark/v1/demo-tenant/device/command/{signal_id}").replace("{signal_id}", schedule.signal_id)}</code>
      <button className="entity-delete-button schedule-delete-button" type="button" aria-label={`Delete schedule ${scheduleTitle(schedule, project)}`} onClick={onDelete}>
        <Trash2 size={16} />Delete schedule
      </button>
      <small className="schedule-id">{schedule.id}</small>
    </article>
  );
}

function scheduleTitle(schedule: ScheduleItem, project?: Project) {
  if (schedule.id === "demo-irrigation-morning") return "Irrigation morning run";
  if (schedule.id === "demo-irrigation-evening-off") return "Irrigation evening stop";
  const base = project?.name ?? "Device";
  const noun = schedule.signal_id === "S4" ? "fan" : schedule.signal_id === "S3" ? "pump" : "timer";
  return `${base} ${noun}`;
}

function parseCommandValue(value: string) {
  if (value === "true") return true;
  if (value === "false") return false;
  const numeric = Number(value);
  return Number.isNaN(numeric) ? value : numeric;
}

function formatCreateState(state: "idle" | "saving" | "saved" | "error", accountMode: boolean) {
  if (state === "saving") return "Saving schedule...";
  if (state === "saved") return accountMode ? "Live schedule created" : "Demo schedule added";
  if (state === "error") return "Schedule creation failed";
  return accountMode ? "Ready to create a protected schedule" : "Demo mode does not touch the backend";
}
