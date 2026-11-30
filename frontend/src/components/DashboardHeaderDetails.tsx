import { useEffect, useState } from "react";
import { Ellipsis } from "lucide-react";
import type { Telemetry } from "../lib/types";

export type DashboardFreshness = number | null | "unavailable";

export function latestReceivedAt(readings: Telemetry[]): number | null {
  return readings.reduce<number | null>((newest, reading) => {
    const received = Date.parse(reading.server_at);
    return Number.isFinite(received) ? Math.max(newest ?? received, received) : newest;
  }, null);
}

export function DashboardDataFreshness({ simulated, freshness }: { simulated: boolean; freshness?: DashboardFreshness }) {
  const [clock, setClock] = useState(Date.now);

  useEffect(() => {
    if (simulated || typeof freshness !== "number") return;
    const timer = window.setInterval(() => setClock(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [simulated, freshness]);

  if (simulated) return <span className="dashboard-meta-item">Simulated data</span>;
  if (freshness === undefined) return <span className="dashboard-meta-item">Checking data…</span>;
  if (freshness === null) return <span className="dashboard-meta-item">No data received</span>;
  if (freshness === "unavailable") return <span className="dashboard-meta-item">Data freshness unavailable</span>;

  const seconds = Math.max(0, Math.floor((clock - freshness) / 1000));
  const age = seconds < 10 ? "just now" : seconds < 60 ? `${seconds}s ago` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ago` : seconds < 86400 ? `${Math.floor(seconds / 3600)}h ago` : `${Math.floor(seconds / 86400)}d ago`;
  const received = new Date(freshness);
  return <span className="dashboard-meta-item">Last data <time dateTime={received.toISOString()} title={received.toLocaleString()}>{age}</time></span>;
}

export function DashboardHeaderDetails({ templateName, onDevices, onBoardTest, onHistory }: {
  templateName?: string;
  onDevices: () => void;
  onBoardTest: () => void;
  onHistory: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className="dashboard-header-details" open={open} onKeyDown={(event) => {
      if (event.key !== "Escape" || !open) return;
      event.preventDefault();
      setOpen(false);
      event.currentTarget.querySelector("summary")?.focus();
    }}>
      <summary onClick={(event) => {
        event.preventDefault();
        setOpen((current) => !current);
      }}><Ellipsis size={16} aria-hidden="true" />Details</summary>
      {open && <div className="dashboard-header-details-panel">
        {templateName && <p>Template <strong>{templateName}</strong></p>}
        <button type="button" onClick={onDevices}>Devices</button>
        <button type="button" onClick={onBoardTest}>Board Test</button>
        <button type="button" onClick={onHistory}>Data History</button>
      </div>}
    </details>
  );
}
