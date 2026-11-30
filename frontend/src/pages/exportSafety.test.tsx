import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { api } from "../lib/api";
import type { Device, DeviceTemplate, Telemetry } from "../lib/types";
import { HistoryPage } from "./HistoryPage";
import { TemplateStudioPage } from "./TemplateStudioPage";

const device: Device = {
  id: 'board "A"',
  project_id: "project-a",
  name: "Board A",
  board: "ESP32",
  is_online: true,
  token: "demo\\label",
  telemetry_topic: 'spark/v1/tenant "A"/board/telemetry/{signal_id}',
  command_topic: "spark/v1/tenant/board/command/{signal_id}"
};

it("keeps sketch metadata in its comment and preserves literal punctuation and line breaks in C++ strings", () => {
  const template: DeviceTemplate = {
    id: "template-a",
    name: "North greenhouse\r\nWeather station",
    description: "Greenhouse readings",
    board: "ESP32",
    revision: 1,
    signals: [
      { id: "signal-a", name: "Level", signal_id: "S0", dataType: "float", unit: 'inches (\")\\sec\ncalibrated', color: "#2563eb" },
      { id: "signal-b", name: "Pump", signal_id: "S4", dataType: "boolean", color: "#2563eb" }
    ],
    notifications: [],
    dashboard: { id: "dashboard-a", project_id: "project-a", name: "Greenhouse", revision: 1, widgets: [] }
  };
  const { container } = render(<TemplateStudioPage templates={[template]} selectedTemplateId={template.id} initialStep="Code" device={device} latest={{}} saveState="saved" onSave={() => {}} onChange={() => {}} />);
  const sketch = container.querySelector("pre.code-block")?.textContent;

  expect(sketch).toContain("// HeshIoT generated sketch for North greenhouse Weather station (ESP32)\n");
  expect(sketch).toContain(String.raw`const char* SPARK_TENANT_ID = "tenant \"A\"";`);
  expect(sketch).toContain(String.raw`const char* SPARK_DEVICE_ID = "board \"A\"";`);
  expect(sketch).toContain(String.raw`const char* SPARK_DEVICE_TOKEN = "demo\\label";`);
  expect(sketch).toContain(String.raw`SparkIoT.writeSignal("S0", 50, "inches (\")\\sec\ncalibrated");`);
  expect(sketch).toContain('SparkIoT.onCommand("S4", onS4Command);');
});

it("downloads fallback readings with text kept distinct from actual negative numbers", async () => {
  const timestamp = "2026-11-30T12:00:00.000Z";
  const reading: Telemetry = { id: "reading-a", observed_at: timestamp, server_at: timestamp, device_id: device.id, signal_id: "S0", value: -12.5, unit: 'degrees "C"' };
  const textReading: Telemetry = { ...reading, id: "reading-b", signal_id: "S1", value: "-12.5", unit: " + offset" };
  const ordinaryReading: Telemetry = { ...reading, id: "reading-c", signal_id: "S2", value: "steady", unit: "C" };
  const demoHistory = vi.spyOn(api, "demoHistory").mockResolvedValue([reading, textReading, ordinaryReading]);
  const createObjectURL = vi.fn((_blob: Blob) => "blob:readings");
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    render(<HistoryPage devices={[device]} initialLatest={{}} />);
    await screen.findByText("steady");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    if (!blob) throw new Error("No CSV was downloaded");
    const file = new FileReader();
    file.readAsText(blob);
    await waitFor(() => expect(file.readyState).toBe(FileReader.DONE));
    expect(String(file.result)).toBe([
      "observed_at,device_id,signal_id,value,unit",
      `${timestamp},"board ""A""",S0,-12.5,"degrees ""C"""`,
      `${timestamp},"board ""A""",S1,'-12.5,' + offset`,
      `${timestamp},"board ""A""",S2,steady,C`,
      ""
    ].join("\n"));
  } finally {
    demoHistory.mockRestore();
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});
