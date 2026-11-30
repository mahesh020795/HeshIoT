import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardPage } from "./DashboardPage";
import { api } from "../lib/api";
import type { Dashboard, Device, Telemetry } from "../lib/types";

vi.mock("echarts", () => ({
  init: () => ({ setOption: vi.fn(), dispose: vi.fn(), resize: vi.fn() })
}));

vi.mock("leaflet", () => ({
  default: {
    map: () => ({ setView: vi.fn().mockReturnThis(), remove: vi.fn(), invalidateSize: vi.fn() }),
    tileLayer: () => ({ addTo: vi.fn(), on: vi.fn() }),
    icon: () => ({}),
    marker: () => ({ addTo: vi.fn() })
  }
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function connectionDevice(id: string, isOnline: boolean): Device {
  return {
    id,
    project_id: "project-health",
    name: id.replace(/-/g, " "),
    board: "ESP32",
    is_online: isOnline,
    telemetry_topic: `spark/v1/tenant/${id}/telemetry/{signal_id}`,
    command_topic: `spark/v1/tenant/${id}/command/{signal_id}`,
  };
}

async function renderConnectionStatus(devices: Device[]) {
  vi.stubGlobal("WebSocket", undefined);
  vi.spyOn(api, "dashboard").mockResolvedValue({
    id: "dashboard-health",
    project_id: "project-health",
    name: "Health Dashboard",
    revision: 1,
    widgets: [{ id: "health-value", type: "value", title: "Health value", x: 0, y: 0, w: 3, h: 2, deviceId: devices[0]?.id ?? "", signal_id: "S0" }],
  });
  vi.spyOn(api, "latest").mockResolvedValue([]);
  render(<DashboardPage projectId="project-health" devices={devices} />);
  return screen.findByRole("status", { name: "Device connection" });
}

describe("DashboardPage account input persistence", () => {
  it.each([
    {
      name: "fully online",
      devices: [connectionDevice("pump-one", true), connectionDevice("pump-two", true)],
      stateClass: "online",
      label: "Connected",
      detail: "2 devices are online",
    },
    {
      name: "partially online",
      devices: [connectionDevice("pump-online", true), connectionDevice("pump-offline", false)],
      stateClass: "partial",
      label: "Partially connected",
      detail: "1 of 2 devices online",
    },
    {
      name: "fully offline",
      devices: [connectionDevice("pump-one", false), connectionDevice("pump-two", false)],
      stateClass: "offline",
      label: "Offline",
      detail: "2 devices are offline",
    },
    {
      name: "without devices",
      devices: [],
      stateClass: "no-devices",
      label: "No devices",
      detail: "Provision a device to start live telemetry",
    },
  ])("shows explicit $name connection health", async ({ devices, stateClass, label, detail }) => {
    const status = await renderConnectionStatus(devices);

    expect(status).toHaveClass(stateClass);
    expect(status).toHaveTextContent(label);
    expect(status).toHaveTextContent(detail);
  });

  it("shows a guided empty dashboard state when no widgets exist", async () => {
    vi.stubGlobal("WebSocket", undefined);
    const dashboard: Dashboard = {
      id: "dashboard-empty",
      project_id: "project-empty",
      name: "Empty Dashboard",
      revision: 1,
      widgets: [],
    };
    vi.spyOn(api, "dashboard").mockResolvedValue(dashboard);
    vi.spyOn(api, "latest").mockResolvedValue([]);
    const createDashboard = vi.fn();
    const previewDemo = vi.fn();

    render(<DashboardPage projectId="project-empty" devices={[]} onCreateDashboard={createDashboard} onPreviewDemo={previewDemo} />);

    expect(await screen.findByRole("heading", { name: /Create your first dashboard/i })).toBeInTheDocument();
    expect(screen.getByText(/Start with a template, create a project/i)).toBeInTheDocument();
    expect(screen.getByTestId("dashboard-empty-card")).toHaveClass("dashboard-empty-card");
    expect(screen.getByText("Template").closest(".dashboard-empty-flow-step")).toBeTruthy();
    const nextSteps = screen.getByRole("list", { name: "Next steps to a live dashboard" });
    expect(nextSteps).toHaveTextContent("Template");
    expect(nextSteps).toHaveTextContent("Board model and signals");
    expect(nextSteps).toHaveTextContent("Device code");
    expect(nextSteps).toHaveTextContent("ESP32 / ESP8266 sketch");
    expect(nextSteps).toHaveTextContent("Live dashboard");
    expect(nextSteps).toHaveTextContent("MQTT widgets online");
    fireEvent.click(screen.getByRole("button", { name: /Create dashboard/i }));
    fireEvent.click(screen.getByRole("button", { name: /View demo dashboard/i }));

    expect(createDashboard).toHaveBeenCalledTimes(1);
    expect(previewDemo).toHaveBeenCalledTimes(1);
  });

  it("reloads saved time-only input values from protected latest telemetry after refresh", async () => {
    vi.stubGlobal("WebSocket", undefined);
    const device: Device = {
      id: "device-account",
      project_id: "project-account",
      name: "ESP32 Account Node",
      board: "ESP32",
      is_online: true,
      telemetry_topic: "spark/v1/tenant-account/device-account/telemetry/{signal_id}",
      command_topic: "spark/v1/tenant-account/device-account/command/{signal_id}",
    };
    const dashboard: Dashboard = {
      id: "dashboard-account",
      project_id: "project-account",
      name: "Account Dashboard",
      revision: 1,
      widgets: [
        {
          id: "widget-time",
          type: "time",
          title: "Pump Time",
          x: 0,
          y: 0,
          w: 3,
          h: 3,
          deviceId: "device-account",
          signal_id: "S12",
        }
      ],
    };
    const firstLatest: Telemetry[] = [
      {
        id: "reading-original",
        project_id: "project-account",
        device_id: "device-account",
        signal_id: "S12",
        value: "06:00",
        observed_at: "2026-07-17T00:00:00Z",
        server_at: "2026-07-17T00:00:00Z",
      }
    ];
    const savedLatest: Telemetry[] = [
      {
        id: "reading-saved",
        project_id: "project-account",
        device_id: "device-account",
        signal_id: "S12",
        value: "18:30",
        observed_at: "2026-07-17T00:01:00Z",
        server_at: "2026-07-17T00:01:00Z",
      }
    ];
    vi.spyOn(api, "dashboard").mockResolvedValue(dashboard);
    const latest = vi.spyOn(api, "latest").mockResolvedValueOnce(firstLatest).mockResolvedValueOnce(savedLatest);
    const command = vi.spyOn(api, "command").mockResolvedValue({ status: "published" });

    const first = render(<DashboardPage projectId="project-account" devices={[device]} />);
    expect(await screen.findByDisplayValue("06:00")).toBeInTheDocument();
    const connectionStatus = screen.getByRole("status", { name: "Device connection" });
    expect(connectionStatus).toHaveClass("online");
    expect(connectionStatus).toHaveTextContent("Connected");
    expect(connectionStatus).toHaveTextContent("ESP32 Account Node is online");
    fireEvent.change(screen.getByLabelText("Selected command time"), { target: { value: "18:30" } });
    expect(command).toHaveBeenCalledWith("device-account", "S12", "18:30");
    first.unmount();
    localStorage.clear();

    render(<DashboardPage projectId="project-account" devices={[device]} />);

    expect(await screen.findByDisplayValue("18:30")).toBeInTheDocument();
    expect(latest).toHaveBeenCalledTimes(2);
  });

  it.each([
    { response: new Response('{"status":"queued","command_id":"intent"}', { status: 202 }), expected: "Queued · not yet sent" },
    { response: new Response('{"detail":"Not permitted"}', { status: 403 }), expected: "Command rejected" },
    { response: new Error("Disconnected"), expected: "Outcome unknown · check device before retrying" },
  ])("shows $expected without replacing a measured reading", async ({ response, expected }) => {
    vi.stubGlobal("WebSocket", undefined);
    const device = connectionDevice("board", true);
    const dashboard: Dashboard = {
      id: "dashboard",
      project_id: "project-health",
      name: "Account Dashboard",
      revision: 1,
      widgets: [
        { id: "switch", type: "switch", title: "Control", x: 0, y: 0, w: 3, h: 2, deviceId: device.id, signal_id: "S0" },
        { id: "reading", type: "value", title: "Measured state", x: 3, y: 0, w: 3, h: 2, deviceId: device.id, signal_id: "S0" },
      ],
    };
    vi.spyOn(api, "dashboard").mockResolvedValue(dashboard);
    const reading = { id: "measured", device_id: device.id, signal_id: "S0", value: false, origin: "device" as const, observed_at: "2026-07-17T00:00:00Z", server_at: "2026-07-17T00:00:00Z" };
    vi.spyOn(api, "latest").mockResolvedValue([reading]);
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (response instanceof Error) throw response;
      return response;
    }));
    vi.spyOn(api, "commandLogs").mockResolvedValue([]);
    render(<DashboardPage projectId="project-health" devices={[device]} />);
    fireEvent.click(await screen.findByRole("button", { name: /OFF/i }));

    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /OFF/i })).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
  });
});
