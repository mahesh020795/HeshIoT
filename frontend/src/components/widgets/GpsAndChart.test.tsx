import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import type { Telemetry, WidgetConfig } from "../../lib/types";
import { Widget } from "./Widget";

const leaflet = vi.hoisted(() => ({
  tileLayer: vi.fn(),
  listeners: new Map<string, () => void>(),
}));
vi.mock("leaflet", () => ({
  default: {
    map: () => ({ setView: vi.fn().mockReturnThis(), remove: vi.fn() }),
    tileLayer: leaflet.tileLayer,
    icon: () => ({}),
    marker: () => ({ addTo: vi.fn() }),
  },
}));
vi.mock("echarts", () => ({ init: () => ({ setOption: vi.fn(), dispose: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  leaflet.tileLayer.mockReset();
  leaflet.listeners.clear();
});

const temperature: WidgetConfig = {
  type: "chart", id: "temperature", title: "Temperature", deviceId: "device-irrigation",
  signal_id: "S0", unit: "C", x: 0, y: 0, w: 6, h: 3,
};
const gps: WidgetConfig = { ...temperature, type: "gps", title: "GPS Location", signal_id: "S5" };
const sample: Telemetry = {
  id: "one", device_id: "device-irrigation", signal_id: "S0", value: { raw: 29.4 },
  observed_at: "2026-11-30T10:05:00.000Z", server_at: "2026-11-30T10:05:00.000Z",
};

it("shows labeled sample history for a demo chart with just one reading", async () => {
  vi.spyOn(api, "demoHistory").mockResolvedValue([sample]);
  render(<Widget config={temperature} reading={sample} devices={[]} historyMode="demo" />);
  expect(await screen.findByText(/13 readings.*demo sample history/i)).toBeInTheDocument();
  expect(screen.getByText("29.4 °C")).toBeInTheDocument();
});

it("does not invent account readings, even for the same device and Signal", async () => {
  vi.spyOn(api, "history").mockResolvedValue([sample]);
  render(<Widget config={temperature} reading={sample} devices={[]} historyMode="account" />);
  expect(await screen.findByText("1 reading")).toBeInTheDocument();
});

it("uses saved demo history when multiple readings are available", async () => {
  vi.spyOn(api, "demoHistory").mockResolvedValue([sample, {
    ...sample, id: "two", observed_at: "2026-11-30T10:00:00.000Z", value: { raw: 28.1 },
  }]);
  render(<Widget config={temperature} reading={sample} devices={[]} historyMode="demo" />);
  expect(await screen.findByText("2 readings")).toBeInTheDocument();
});

it("uses the canonical OpenStreetMap endpoint and scoped referrer even with the old config", async () => {
  vi.stubEnv("VITE_MAP_TILE_URL", "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png");
  leaflet.tileLayer.mockImplementation(() => ({
    on: (name: string, listener: () => void) => leaflet.listeners.set(name, listener),
    addTo: vi.fn(),
  }));
  render(<Widget config={gps} reading={{ ...sample, signal_id: "S5", value: { lat: 3.139, lng: 101.6869 } }} devices={[]} />);
  expect(leaflet.tileLayer).toHaveBeenCalledWith("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    expect.objectContaining({ referrerPolicy: "strict-origin-when-cross-origin" }));
  leaflet.listeners.get("tileerror")?.();
  await waitFor(() => expect(screen.getByText("Map tiles unavailable")).toBeInTheDocument());
  expect(screen.getByText("3.13900, 101.68690")).toBeInTheDocument();
});

it("does not put a fabricated location on the map when no GPS is reported", () => {
  leaflet.tileLayer.mockReturnValue({ addTo: vi.fn() });
  render(<Widget config={gps} devices={[]} />);
  expect(screen.getByText("No GPS coordinates reported")).toBeInTheDocument();
});

it("shows the labeled demo location for the built-in legacy S5 GPS widget only", () => {
  leaflet.tileLayer.mockReturnValue({ addTo: vi.fn(), on: vi.fn() });
  const config = { ...gps, signalRecordId: "ds-gps" };
  const reading = { ...sample, signal_id: "S5", value: false };
  const { rerender } = render(<Widget config={config} reading={reading} devices={[]} historyMode="demo" />);
  expect(screen.getByText("Demo location")).toBeInTheDocument();
  rerender(<Widget config={config} reading={reading} devices={[]} historyMode="account" />);
  expect(screen.getByText("No GPS coordinates reported")).toBeInTheDocument();
});
