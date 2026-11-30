import * as echarts from "echarts";
import { Battery, CalendarDays, Camera, Check, Circle, Clock, Droplets, Gauge, MapPinned, PlugZap, Power, Radio, Send, Shield, Signal, SlidersHorizontal, Sparkles, Thermometer, ToggleLeft, Zap } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import markerUrl from "leaflet/dist/images/marker-icon.png";
import { api } from "../../lib/api";
import { demoLatest } from "../../lib/demoData";
import type { Device, Telemetry, WidgetConfig } from "../../lib/types";
import { levelPercent, levelStatus, levelStatusLabel, numericWidgetValue } from "./levelWidgets";

const chartTextStyle = { fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', fontWeight: 500 };
const osmTileUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const demoChartOffsets: Readonly<Record<string, readonly number[]>> = {
  "device-irrigation:S0": [-2.3, -2.1, -2.4, -1.9, -1.5, -1.6, -1, -0.7, -0.9, -0.3, 0.2, -0.1],
  "device-energy:S2": [-61, -52, -56, -43, -18, -28, -7, 15, 32, 22, 5, -9],
};

const WEEK_DAYS = [
  { key: "monday", short: "M", label: "Monday" },
  { key: "tuesday", short: "T", label: "Tuesday" },
  { key: "wednesday", short: "W", label: "Wednesday" },
  { key: "thursday", short: "T", label: "Thursday" },
  { key: "friday", short: "F", label: "Friday" },
  { key: "saturday", short: "S", label: "Saturday" },
  { key: "sunday", short: "S", label: "Sunday" }
];

function asValueRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : undefined;
}

export function Widget({ config, reading, devices, onCommand, historyMode }: { config: WidgetConfig; reading?: Telemetry; devices: Device[]; onCommand?: (config: WidgetConfig, value: unknown) => void; historyMode?: "account" | "demo" }) {
  const value = reading?.value;
  const valueRecord = asValueRecord(value);
  const raw = valueRecord && "raw" in valueRecord ? valueRecord.raw : value;
  const device = devices.find((item) => item.id === config.deviceId);
  if (config.type === "gauge" || config.type === "meter") return <GaugeWidget config={config} value={telemetryNumber(raw)} />;
  if (config.type === "chart") return <ChartWidget key={JSON.stringify([historyMode, config.deviceId, config.signal_id])} config={config} reading={reading} historyMode={historyMode} />;
  if (config.type === "gps") return <MapWidget config={config} value={value} demoMode={historyMode === "demo"} />;
  if (config.type === "camera") return <CameraWidget config={config} value={value} />;
  if (config.type === "schedule") return <ScheduleWidget config={config} value={value} onCommand={onCommand} />;
  if (config.type === "tank_level") return <TankLevelWidget config={config} value={numericWidgetValue(value)} />;
  if (config.type === "flood_level") return <FloodLevelWidget config={config} value={numericWidgetValue(value)} />;
  if (config.type === "threshold_monitor") return <ThresholdMonitorWidget config={config} value={numericWidgetValue(value)} />;
  if (config.type === "power_hub") return <PowerHubWidget config={config} value={Number(raw ?? 12.4)} />;
  if (config.type === "event_monitor") return <EventMonitorWidget config={config} value={String(raw ?? "")} />;
  if (config.type === "switch") return <ControlWidget icon={<ToggleLeft />} config={config} device={device} value={Boolean(raw)} onCommand={onCommand} />;
  if (config.type === "push_button") return <ControlWidget icon={<Send />} config={config} device={device} value={false} onCommand={onCommand} />;
  if (config.type === "led") return <ValuePanel icon={<Circle />} config={config} value={raw ? "ON" : "OFF"} accent={raw ? "green" : "grey"} />;
  if (config.type === "serial_lcd") return <ValuePanel icon={<Radio />} config={config} value={typeof raw === "object" && raw !== null ? JSON.stringify(raw) : String(raw ?? "Waiting for serial data")} mono />;
  if (config.type === "battery") return <ValuePanel icon={<Battery />} config={config} value={raw == null ? "—" : `${raw}%`} />;
  if (config.type === "signal") return <ValuePanel icon={<Radio />} config={config} value={raw == null ? "—" : `${raw} dBm`} />;
  if (config.type === "date" || config.type === "time" || config.type === "day") return <InputWidget config={config} value={raw} onCommand={onCommand} />;
  return <ValuePanel icon={<Power />} config={config} value={`${raw ?? "--"} ${config.unit ?? ""}`} />;
}

function GaugeWidget({ config, value }: { config: WidgetConfig; value: number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [dialScale, setDialScale] = useState(1);
  const min = config.min ?? 0;
  const max = config.max ?? 100;
  const unit = config.unit;
  const accent = config.color ?? "#171b22";
  const hasReading = value !== null;

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chartRef.current = chart;
    return () => {
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption({
      textStyle: chartTextStyle,
      series: [{
        type: "gauge",
        min,
        max: max > min ? max : min + 1,
        startAngle: 215,
        endAngle: -35,
        radius: "84%",
        center: ["50%", "57%"],
        progress: { show: hasReading, width: 12 * dialScale, roundCap: true, itemStyle: { color: accent } },
        axisLine: { roundCap: true, lineStyle: { width: 12 * dialScale, color: [[1, "#edf1f7"]] } },
        axisTick: { distance: -19 * dialScale, length: 4 * dialScale, lineStyle: { color: "#b8c3d2", width: 1 } },
        splitLine: { distance: -21 * dialScale, length: 7 * dialScale, lineStyle: { color: "#8794a6", width: 1 } },
        axisLabel: { show: dialScale >= 0.7, distance: -6 * dialScale, color: "#555f6d", fontSize: Math.max(9, 10 * dialScale), fontWeight: 500 },
        pointer: { show: hasReading, length: "53%", width: 4 * dialScale, itemStyle: { color: "#171b22" } },
        anchor: { show: hasReading, size: 7 * dialScale, itemStyle: { color: "#171b22" } },
        detail: { show: hasReading, formatter: () => value == null ? "—" : readingLabel(value, unit), offsetCenter: [0, "40%"], color: "#171b22", fontSize: Math.max(14, 22 * dialScale), fontWeight: 600 },
        title: { show: false },
        data: value == null ? [] : [{ value }]
      }]
    });
  }, [accent, dialScale, hasReading, max, min, unit, value]);

  useResizeSignal(ref, () => {
    const plot = ref.current;
    if (!plot) return;
    const size = Math.min(plot.clientWidth, plot.clientHeight);
    if (size <= 0) return;
    setDialScale(Math.max(0.4, Math.min(2.4, Math.round(size / 8) / 20)));
    chartRef.current?.resize?.();
  });

  return (
    <article className={`widget spark-widget-card widget-${config.type} widget-instrument${config.h <= 2 ? " widget-instrument-compact" : ""}`}>
      <WidgetHeader config={config} />
      <div className="widget-live-value"><span>{hasReading ? "Live value" : "No reading yet"}</span><strong data-widget-has-reading={hasReading}>{value == null ? "—" : readingLabel(value, unit)}</strong></div>
      <div className="chart gauge-chart" ref={ref} aria-hidden="true" />
      <WidgetFooter config={config} value={`${min} – ${max}${unit ? ` ${unit}` : ""}`} />
    </article>
  );
}

function telemetryNumber(raw: unknown): number | null {
  if (typeof raw !== "number" && (typeof raw !== "string" || raw.trim() === "")) return null;
  return numericWidgetValue(raw);
}

function readingLabel(value: number, unit?: string | null) {
  const label = unit === "C" || unit === "F" ? `°${unit}` : unit;
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(value)}${label === "%" ? "%" : label ? ` ${label}` : ""}`;
}

function ChartWidget({ config, reading, historyMode }: { config: WidgetConfig; reading?: Telemetry; historyMode?: "account" | "demo" }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [history, setHistory] = useState<Telemetry[]>([]);
  const [liveSamples, setLiveSamples] = useState<Telemetry[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const { deviceId, signal_id } = config;
  useEffect(() => {
    setHistory([]);
    setHistoryError(false);
    setHistoryLoading(Boolean(historyMode && deviceId));
    if (!historyMode || !deviceId) return;
    let active = true;
    const fetchHistory = historyMode === "account" ? api.history : api.demoHistory;
    void fetchHistory(deviceId, signal_id)
      .then((rows) => { if (active) setHistory(rows); })
      .catch(() => { if (active) setHistoryError(true); })
      .finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [deviceId, signal_id, historyMode]);

  useEffect(() => {
    if (!reading || reading.device_id !== deviceId || reading.signal_id !== signal_id) return;
    setLiveSamples((samples) => [...samples.filter((sample) => sample.observed_at !== reading.observed_at), reading].slice(-200));
  }, [reading, deviceId, signal_id]);

  const recordedPoints = useMemo(() => {
    const samples = new Map<number, number>();
    for (const sample of reading ? [...history, ...liveSamples, reading] : [...history, ...liveSamples]) {
      if (sample.device_id !== deviceId || sample.signal_id !== signal_id) continue;
      const timestamp = Date.parse(sample.observed_at);
      const record = asValueRecord(sample.value);
      const value = telemetryNumber(record && "raw" in record ? record.raw : sample.value);
      if (Number.isFinite(timestamp) && value !== null) samples.set(timestamp, value);
    }
    return [...samples.entries()].sort(([a], [b]) => a - b).slice(-200);
  }, [history, liveSamples, reading, deviceId, signal_id]);
  const points = useMemo(() => {
    const sample = recordedPoints[0];
    const offsets = demoChartOffsets[`${deviceId}:${signal_id}`];
    if (historyMode !== "demo" || historyLoading || recordedPoints.length !== 1 || !offsets) return recordedPoints;
    const [time, value] = sample;
    return [...offsets.map((offset, index): [number, number] =>
      [time - (offsets.length - index) * 300_000, Number((value + offset).toFixed(2))]), sample];
  }, [recordedPoints, historyMode, historyLoading, deviceId, signal_id]);
  const demoPreview = points !== recordedPoints;
  const latestPoint = points[points.length - 1];
  const value = latestPoint?.[1];
  const hasPlot = points.length > 0;
  const onlyTimestamp = points.length === 1 ? latestPoint[0] : undefined;
  const timestamp = latestPoint ? (reading && Date.parse(reading.observed_at) === latestPoint[0] ? reading.observed_at : new Date(latestPoint[0]).toISOString()) : undefined;

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chartRef.current = chart;
    return () => {
      chart.dispose();
      chartRef.current = null;
    };
  }, [hasPlot]);

  useEffect(() => {
    chartRef.current?.setOption({
      textStyle: chartTextStyle,
      backgroundColor: "transparent",
      color: [config.color ?? "#171b22"],
      grid: { top: 12, left: 42, right: 16, bottom: 24 },
      tooltip: { trigger: "axis" },
      xAxis: {
        type: "time",
        min: onlyTimestamp == null ? "dataMin" : onlyTimestamp - 60_000,
        max: onlyTimestamp == null ? "dataMax" : onlyTimestamp + 60_000,
        axisLine: { lineStyle: { color: "#d8e0ec" } },
        axisLabel: { color: "#667085", hideOverlap: true }
      },
      yAxis: { type: "value", scale: points.length > 1, splitLine: { lineStyle: { color: "#eef2f7" } }, axisLabel: { color: "#667085", fontWeight: 500 } },
      series: [{
        type: "line",
        smooth: false,
        symbol: "circle",
        symbolSize: 7,
        lineStyle: { width: 2.5 },
        areaStyle: { opacity: 0.10 },
        data: points
      }]
    });
  }, [config.color, hasPlot, onlyTimestamp, points]);

  useResizeSignal(ref, () => chartRef.current?.resize?.());

  const count = `${points.length} ${points.length === 1 ? "reading" : "readings"}`;
  const detail = demoPreview ? `${count} · demo sample history` : historyLoading ? "Loading history…" : historyError ? hasPlot ? `${count} · saved history unavailable` : "History unavailable" : hasPlot ? count : "No reading yet";
  return (
    <article className={`widget spark-widget-card widget-chart widget-instrument${config.h <= 2 ? " widget-instrument-compact" : ""}`}>
      <WidgetHeader config={config} />
      <div className="widget-live-value compact">
        <span>Latest reading</span>
        <strong>{value == null ? "—" : readingLabel(value, config.unit)}</strong>
      </div>
      {hasPlot && <div className="chart" ref={ref} role="img" aria-label={`${config.title} history`} title={timestamp ? `Last recorded: ${new Date(timestamp).toLocaleString()}` : undefined} />}
      <WidgetFooter config={config} value={detail} />
    </article>
  );
}

function gpsPosition(value: unknown): [number, number] | null {
  const record = asValueRecord(value);
  const coordinates = asValueRecord(record?.raw) ?? record;
  const lat = telemetryNumber(coordinates?.lat);
  const lng = telemetryNumber(coordinates?.lng);
  return lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}

function MapWidget({ config, value, demoMode }: { config: WidgetConfig; value: unknown; demoMode: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  const reported = gpsPosition(value);
  const legacyDemo = demoMode && config.deviceId === "device-irrigation"
    && config.signalRecordId === "ds-gps" && config.signal_id === "S5";
  const fallback = !reported && legacyDemo ? gpsPosition(demoLatest["device-irrigation:S7"]?.value) : null;
  const [lat, lng] = reported ?? fallback ?? [];
  const valid = lat != null && lng != null;

  useEffect(() => {
    setTilesUnavailable(false);
    if (!ref.current || !valid) return;
    const map = L.map(ref.current, { zoomControl: false }).setView([lat, lng], 14);
    mapRef.current = map;
    const configuredUrl = import.meta.env.VITE_MAP_TILE_URL?.trim() || osmTileUrl;
    const tileUrl = configuredUrl === "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" ? osmTileUrl : configuredUrl;
    const tiles = L.tileLayer(tileUrl, {
      attribution: tileUrl === osmTileUrl
        ? '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        : import.meta.env.VITE_MAP_ATTRIBUTION ?? "",
      referrerPolicy: tileUrl === osmTileUrl ? "strict-origin-when-cross-origin" : undefined,
    });
    let loadedTile = false;
    tiles.on("tileerror", () => { if (!loadedTile) setTilesUnavailable(true); });
    tiles.on("tileload", () => { loadedTile = true; setTilesUnavailable(false); });
    tiles.addTo(map);
    const marker = L.icon({ iconUrl: markerUrl, iconSize: [25, 41], iconAnchor: [12, 41] });
    L.marker([lat, lng], { icon: marker }).addTo(map);
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [lat, lng, valid]);

  useResizeSignal(ref, () => mapRef.current?.invalidateSize?.());

  return (
    <article className="widget spark-widget-card widget-gps cockpit-media-widget">
      <WidgetHeader config={config} icon={<MapPinned size={16} />} />
      <div className="media-frame">
        {valid && <div className="map" ref={ref} aria-hidden={tilesUnavailable || undefined} />}
        {(!valid || tilesUnavailable) && <div className="gps-map-status" role="status">
          <span>{valid ? "Map tiles unavailable" : "No GPS coordinates reported"}</span>
          {valid && <strong>{lat.toFixed(5)}, {lng.toFixed(5)}</strong>}
        </div>}
      </div>
      <WidgetFooter config={config} value={fallback ? "Demo location" : valid ? "Reported device location" : "Waiting for GPS"} label="GPS" />
    </article>
  );
}

function CameraWidget({ config, value }: { config: WidgetConfig; value: unknown }) {
  const valueRecord = asValueRecord(value);
  const source = typeof valueRecord?.url === "string" ? valueRecord.url : "https://placehold.co/640x360?text=ESP32-CAM";
  return <article className="widget spark-widget-card widget-camera cockpit-media-widget"><WidgetHeader config={config} icon={<Camera size={16} />} /><div className="media-frame camera-frame"><img className="camera" src={source} alt="Camera snapshot" /></div><WidgetFooter config={config} value="Latest snapshot" label="CAMERA" /></article>;
}

function TankLevelWidget({ config, value }: { config: WidgetConfig; value: number | null }) {
  const min = config.min ?? 0;
  const max = config.max ?? 100;
  const percent = levelPercent(value, min, max);
  const capacity = config.capacity ?? 1000;
  const currentVolume = percent === null ? null : Math.round((percent / 100) * capacity);
  const status = percent === null
    ? "no_data"
    : typeof config.dangerThreshold === "number" && percent <= config.dangerThreshold
      ? "danger"
      : typeof config.warningThreshold === "number" && percent <= config.warningThreshold
        ? "warning"
        : "safe";
  const fill = percent ?? 0;

  return (
    <article className="widget spark-widget-card widget-tank-level">
      <WidgetHeader config={config} icon={<Droplets size={16} />} />
      <div className="tank-level-body">
        <div className="tank-visual" aria-label={`Tank fill ${percent ?? 0}%`}>
          <span className="tank-water" style={{ height: `${fill}%` }} />
        </div>
        <div className="tank-level-copy">
          <strong>{percent === null ? "--" : `${percent}%`}</strong>
          <span>{currentVolume === null ? "Waiting for level" : `${currentVolume} / ${capacity} L`}</span>
          <em className={`level-status level-status-${status}`}>{levelStatusLabel(status)}</em>
        </div>
      </div>
      <WidgetFooter config={config} value={`Capacity ${capacity} L`} />
    </article>
  );
}

function FloodLevelWidget({ config, value }: { config: WidgetConfig; value: number | null }) {
  const unit = config.unit ?? "m";
  const status = levelStatus(value, config.warningThreshold, config.dangerThreshold);
  const percent = levelPercent(value, config.min ?? 0, config.max ?? 2.5) ?? 0;
  const displayValue = value === null ? "--" : `${value.toFixed(value < 10 ? 2 : 0)} ${unit}`;

  return (
    <article className="widget spark-widget-card widget-flood-level">
      <WidgetHeader config={config} icon={<Droplets size={16} />} />
      <div className="flood-level-body">
        <div>
          <strong className="flood-value">{displayValue}</strong>
          <span className={`level-status level-status-${status}`}>{levelStatusLabel(status)}</span>
        </div>
        <div className="flood-channel" aria-label={`Flood level ${displayValue}`}>
          <span className="flood-water" style={{ height: `${Math.max(14, percent)}%` }} />
          <span className="flood-line flood-line-danger">Danger {config.dangerThreshold ?? 2} {unit}</span>
          <span className="flood-line flood-line-warning">Warning {config.warningThreshold ?? 1.5} {unit}</span>
        </div>
        <div className="flood-meta">
          <span><small>Location</small><strong>{config.location ?? "Site location"}</strong></span>
          <span><small>Updated</small><strong>Latest telemetry</strong></span>
        </div>
      </div>
      <WidgetFooter config={config} value="Water level safety monitor" />
    </article>
  );
}

function ThresholdMonitorWidget({ config, value }: { config: WidgetConfig; value: number | null }) {
  const unit = config.unit ?? "";
  const status = levelStatus(value, config.warningThreshold, config.dangerThreshold);
  const percent = levelPercent(value, config.min ?? 0, config.max ?? 100) ?? 0;
  const displayValue = value === null ? "--" : `${value}${unit ? ` ${unit}` : ""}`;

  return (
    <article className="widget spark-widget-card widget-threshold-monitor">
      <WidgetHeader config={config} icon={<Gauge size={16} />} />
      <div className="threshold-monitor-body">
        <span className={`level-status level-status-${status}`}>{levelStatusLabel(status)}</span>
        <strong>{displayValue}</strong>
        <div className="threshold-track" aria-label={`Threshold level ${percent}%`}>
          <span style={{ width: `${percent}%` }} />
        </div>
        <div className="threshold-copy">
          <span>Warning at {config.warningThreshold ?? 70}{unit ? ` ${unit}` : ""}</span>
          <span>Danger at {config.dangerThreshold ?? 90}{unit ? ` ${unit}` : ""}</span>
        </div>
      </div>
      <WidgetFooter config={config} value="Limit-based sensor health" />
    </article>
  );
}

function ScheduleWidget({ config, value, onCommand }: { config: WidgetConfig; value: unknown; onCommand?: (config: WidgetConfig, value: unknown) => void }) {
  const maxTimeSlots = clampTimeSlotCount(config.maxTimeSlots ?? config.timeSlots?.length ?? 3);
  const valueRecord = asValueRecord(value);
  const scheduleDays = valueRecord?.days;
  const scheduleTimeSlots = valueRecord?.timeSlots;
  const scheduleTimes = valueRecord?.times;
  const defaultDays = useMemo(() => normalizeScheduleDays(scheduleDays ?? config.days), [config.days, scheduleDays]);
  const defaultTimes = useMemo(() => normalizeScheduleTimes(scheduleTimeSlots ?? scheduleTimes ?? config.timeSlots, maxTimeSlots), [config.timeSlots, maxTimeSlots, scheduleTimeSlots, scheduleTimes]);
  const [selectedDays, setSelectedDays] = useState<Set<string>>(() => new Set(defaultDays));
  const [times, setTimes] = useState<string[]>(defaultTimes);
  const [selectedTimeIndex, setSelectedTimeIndex] = useState(0);

  useEffect(() => {
    setSelectedDays(new Set(defaultDays));
    setTimes(defaultTimes);
  }, [defaultDays, defaultTimes]);

  function commitSchedule(nextDays: Set<string>, nextTimes: string[]) {
    onCommand?.(config, { days: Array.from(nextDays), timeSlots: nextTimes, times: nextTimes });
  }

  function toggleDay(day: string) {
    setSelectedDays((current) => {
      const next = new Set(current);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      commitSchedule(next, times);
      return next;
    });
  }

  function updateSelectedTime(nextTime: string) {
    setTimes((current) => {
      const next = current.map((time, index) => index === selectedTimeIndex ? nextTime : time);
      commitSchedule(selectedDays, next);
      return next;
    });
  }

  return (
    <article className="widget spark-widget-card widget-schedule">
      <WidgetHeader config={config} icon={<CalendarDays size={16} />} />
      <div className="schedule-body">
        <label>1. Selected days</label>
        <div className="schedule-days">
          {WEEK_DAYS.map((day) => {
            const scheduleKey = day.key.slice(0, 3);
            const active = selectedDays.has(scheduleKey);
            return (
              <button
                type="button"
                className={active ? "active" : ""}
                aria-pressed={active}
                aria-label={`${active ? "Disable" : "Enable"} ${day.label}`}
                key={day.key}
                onClick={() => toggleDay(scheduleKey)}
              >
                {day.short}
              </button>
            );
          })}
        </div>
        <label>2. Daily time cycles</label>
        <div className="schedule-times">
          {times.map((time, index) => (
            <button
              type="button"
              className={selectedTimeIndex === index ? "active" : ""}
              aria-pressed={selectedTimeIndex === index}
              aria-label={`Edit ${formatScheduleTime(time)} cycle`}
              key={`${time}-${index}`}
              onClick={() => setSelectedTimeIndex(index)}
            >
              {formatScheduleTime(time)}
              {selectedTimeIndex === index && <Check className="schedule-time-check" size={13} aria-hidden="true" />}
            </button>
          ))}
        </div>
        <input
          aria-label="Selected cycle time"
          className="schedule-time-input"
          type="time"
          value={times[selectedTimeIndex] ?? "06:00"}
          onChange={(event) => updateSelectedTime(event.target.value)}
        />
      </div>
      <WidgetFooter config={config} value="Scheduled times" />
    </article>
  );
}

function normalizeScheduleDays(days: unknown): string[] {
  if (!Array.isArray(days)) return ["mon", "wed", "fri"];
  const aliases: Record<string, string> = {
    M: "mon",
    MON: "mon",
    MONDAY: "mon",
    TUE: "tue",
    TUESDAY: "tue",
    W: "wed",
    WED: "wed",
    WEDNESDAY: "wed",
    THU: "thu",
    THURSDAY: "thu",
    F: "fri",
    FRI: "fri",
    FRIDAY: "fri",
    SAT: "sat",
    SATURDAY: "sat",
    SUN: "sun",
    SUNDAY: "sun"
  };
  const normalized = days
    .map((day) => aliases[String(day).trim().toUpperCase()] ?? String(day).trim().toLowerCase())
    .filter((day) => ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].includes(day));
  return normalized.length ? Array.from(new Set(normalized)) : ["mon", "wed", "fri"];
}

function normalizeScheduleTimes(times: unknown, maxTimeSlots = 3): string[] {
  const count = clampTimeSlotCount(maxTimeSlots);
  const fallback = ["06:00", "12:00", "18:00", "21:00", "00:00", "03:00"].slice(0, count);
  if (!Array.isArray(times)) return fallback;
  const normalized = times.map((time) => parseScheduleTime(String(time))).filter(Boolean);
  return normalized.length ? normalized.slice(0, count) : fallback;
}

function clampTimeSlotCount(value: unknown): number {
  const count = Number(value);
  if (!Number.isFinite(count)) return 3;
  return Math.min(6, Math.max(1, Math.trunc(count)));
}

function parseScheduleTime(time: string): string {
  const trimmed = time.trim();
  const direct = trimmed.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (direct) return trimmed;
  const twelveHour = trimmed.match(/^(\d{1,2}):([0-5]\d)\s*(AM|PM)$/i);
  if (!twelveHour) return "";
  let hour = Number(twelveHour[1]);
  const minute = twelveHour[2];
  const meridiem = twelveHour[3].toUpperCase();
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

function formatScheduleTime(time: string): string {
  const [hourText, minute = "00"] = parseScheduleTime(time).split(":");
  const hour = Number(hourText);
  const displayHour = hour % 12 || 12;
  const meridiem = hour >= 12 ? "PM" : "AM";
  return `${String(displayHour).padStart(2, "0")}:${minute} ${meridiem}`;
}

function PowerHubWidget({ config, value }: { config: WidgetConfig; value: number }) {
  return (
    <article className="widget spark-widget-card widget-power-hub">
      <WidgetHeader config={config} icon={<PlugZap size={16} />} />
      <div className="power-hub-body">
        <div><span>Capacity</span><strong>88%</strong></div>
        <div className="capacity-bar"><span style={{ width: "88%" }} /></div>
        <div><span>Terminal Output</span><strong>{value.toFixed(1)} V</strong></div>
      </div>
      <WidgetFooter config={config} value="telemetry stack nominal" label="POWER BUS" />
    </article>
  );
}

function EventMonitorWidget({ config, value }: { config: WidgetConfig; value: string }) {
  const lines = value.split("\n").filter(Boolean);
  return (
    <article className="widget spark-widget-card widget-event-monitor">
      <WidgetHeader config={config} icon={<Shield size={16} />} />
      <div className="event-console">
        {lines.map((line) => <span className={line.includes("WARN") ? "warn" : line.includes("INFO") ? "info" : "ok"} key={line}>{line}</span>)}
      </div>
      <WidgetFooter config={config} value="systemlog" label="SYSLOG S8" />
    </article>
  );
}

function InputWidget({ config, value, onCommand }: { config: WidgetConfig; value: unknown; onCommand?: (config: WidgetConfig, value: unknown) => void }) {
  const fallback = config.type === "date" ? new Date().toISOString().slice(0, 10) : config.type === "time" ? "06:00" : "monday";
  const currentValue = normalizeInputValue(config.type, value, fallback);
  function updateValue(nextValue: string) {
    onCommand?.(config, nextValue);
  }
  if (config.type === "day") {
    return (
      <article className="widget spark-widget-card widget-schedule widget-day">
        <WidgetHeader config={config} icon={<CalendarDays size={16} />} />
        <div className="schedule-body">
          <label>1. Selected day</label>
          <div className="schedule-days">
            {WEEK_DAYS.map((day) => {
              const active = currentValue === day.key;
              return (
                <button
                  type="button"
                  className={active ? "active" : ""}
                  aria-pressed={active}
                  aria-label={`Select ${day.label}`}
                  key={day.key}
                  onClick={() => updateValue(day.key)}
                >
                  {day.short}
                </button>
              );
            })}
          </div>
        </div>
        <WidgetFooter config={config} value="Saved dashboard input" label="COMMAND DAY" />
      </article>
    );
  }

  if (config.type === "time") {
    const presets = ["06:00", "12:00", "18:00"];
    return (
      <article className="widget spark-widget-card widget-schedule widget-time">
        <WidgetHeader config={config} icon={<Clock size={16} />} />
        <div className="schedule-body">
          <label>1. Command time</label>
          <div className="schedule-times">
            {presets.map((time) => (
              <button
                type="button"
                className={currentValue === time ? "active" : ""}
                aria-pressed={currentValue === time}
                aria-label={`Set ${formatScheduleTime(time)} command time`}
                key={time}
                onClick={() => updateValue(time)}
              >
                {formatScheduleTime(time)}
                {currentValue === time && <Check className="schedule-time-check" size={13} aria-hidden="true" />}
              </button>
            ))}
          </div>
          <input
            aria-label="Selected command time"
            className="schedule-time-input"
            type="time"
            value={currentValue}
            onChange={(event) => updateValue(event.target.value)}
          />
        </div>
        <WidgetFooter config={config} value="Saved dashboard input" label="COMMAND TIME" />
      </article>
    );
  }

  return (
    <article className="widget spark-widget-card widget-schedule widget-date">
      <WidgetHeader config={config} icon={<CalendarDays size={16} />} />
      <div className="schedule-body">
        <label>1. Command date</label>
        <input
          aria-label="Selected command date"
          className="schedule-time-input"
          type="date"
          value={currentValue}
          onChange={(event) => updateValue(event.target.value)}
        />
      </div>
      <WidgetFooter config={config} value="Saved dashboard input" label="COMMAND DATE" />
    </article>
  );
}

function ControlWidget({ config, device, value, icon, onCommand }: { config: WidgetConfig; device?: Device; value: boolean; icon: React.ReactNode; onCommand?: (config: WidgetConfig, value: unknown) => void }) {
  const isPush = config.type === "push_button";
  function sendCommand() {
    const nextValue = isPush ? true : !value;
    if (onCommand) {
      onCommand(config, nextValue);
      return;
    }
    if (device) void api.command(device.id, config.signal_id, nextValue);
  }
  const solenoid = config.title.toLowerCase().includes("solenoid");
  return <article className={`widget spark-widget-card control widget-${config.type}`}><WidgetHeader config={config} icon={solenoid ? <SlidersHorizontal /> : icon} /><div className="command-surface-label">{solenoid ? "Valve status" : "Command surface"}</div><button className={value ? "toggle on" : "toggle"} onClick={sendCommand}><span className="toggle-track"><span className="toggle-dot" /></span><span className="toggle-copy"><strong>{isPush ? "SEND" : value ? solenoid ? "OPEN (FLOW ENABLED)" : "ON" : solenoid ? "CLOSED (BLOCKED)" : "OFF"}</strong><small>{value ? "Command active" : "Ready to send"}</small></span></button><WidgetFooter config={config} value={solenoid ? "manual override" : device?.name ?? "Demo device"} /></article>;
}

function normalizeInputValue(type: string, value: unknown, fallback: string) {
  if (typeof value !== "string" || !value.trim()) return fallback;
  if (type === "date") {
    const direct = value.match(/^\d{4}-\d{2}-\d{2}$/);
    if (direct) return value;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? fallback : parsed.toISOString().slice(0, 10);
  }
  if (type === "time") {
    const direct = value.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    if (direct) return value;
    return parseScheduleTime(value) || fallback;
  }
  if (type === "day") return normalizeDayValue(value) || fallback;
  return value;
}

function normalizeDayValue(value: unknown) {
  const normalized = String(value ?? "").trim().toLowerCase();
  const aliases: Record<string, string> = {
    m: "monday",
    mon: "monday",
    monday: "monday",
    tue: "tuesday",
    tuesday: "tuesday",
    w: "wednesday",
    wed: "wednesday",
    wednesday: "wednesday",
    thu: "thursday",
    thursday: "thursday",
    f: "friday",
    fri: "friday",
    friday: "friday",
    sat: "saturday",
    saturday: "saturday",
    sun: "sunday",
    sunday: "sunday"
  };
  return aliases[normalized] ?? "";
}

function ValuePanel({ config, value, icon, mono, accent }: { config: WidgetConfig; value: string; icon: React.ReactNode; mono?: boolean; accent?: string }) {
  return <article className={`widget spark-widget-card value-widget widget-${config.type} ${accent ?? ""}`} style={{ ["--widget-accent" as string]: config.color ?? "#e3e8f0", textAlign: config.align ?? "left" }}><WidgetHeader config={config} icon={icon} /><div className="value-display"><span>Live value</span><strong className={mono ? "mono" : ""}>{value}</strong></div><WidgetFooter config={config} value="Latest telemetry" /></article>;
}

function WidgetHeader({ config, icon }: { config: WidgetConfig; icon?: React.ReactNode }) {
  const typeLabel = config.type.replace(/_/g, " ");
  return (
    <header className="widget-header">
      <span className="widget-icon">{icon ?? iconForWidget(config)}</span>
      <span className="widget-title-wrap">
        <span>{config.title}</span>
        <small>{typeLabel}</small>
      </span>
      <span className="channel-badge">{config.signal_id}{config.unit ? ` / ${config.unit}` : ""}</span>
    </header>
  );
}

function WidgetFooter({ config, value, label }: { config: WidgetConfig; value: string; label?: string }) {
  return <footer className="widget-footer"><span>{label ?? config.signal_id}</span><small>{value}</small></footer>;
}

function iconForWidget(config: WidgetConfig) {
  const title = config.title.toLowerCase();
  if (title.includes("temp")) return <Thermometer size={16} />;
  if (title.includes("humidity") || title.includes("moisture") || title.includes("water")) return <Droplets size={16} />;
  if (title.includes("pressure") || title.includes("flow")) return <Gauge size={16} />;
  if (title.includes("schedule")) return <CalendarDays size={16} />;
  if (title.includes("solenoid")) return <SlidersHorizontal size={16} />;
  if (title.includes("event")) return <Shield size={16} />;
  if (title.includes("voltage") || title.includes("power") || title.includes("current")) return <Zap size={16} />;
  if (config.type === "meter" || config.type === "gauge") return <Gauge size={16} />;
  if (config.type === "battery") return <Battery size={16} />;
  if (config.type === "signal") return <Signal size={16} />;
  return <Sparkles size={16} />;
}

function useResizeSignal(ref: React.RefObject<HTMLElement | null>, onResize: () => void) {
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(onResize);
      } else {
        onResize();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [onResize, ref]);
}
