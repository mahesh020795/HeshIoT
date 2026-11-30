import type { CommandLogItem } from "./types";

export const ACK_WAIT_MS = 15_000;

export function boardTestStatus(attempt: { id: string; acceptedAt: number }, logs: CommandLogItem[], now: number): string {
  if (logs.some((log) => log.status === "ack" && log.command_id === attempt.id)) return "Device acknowledged";
  return now - attempt.acceptedAt >= ACK_WAIT_MS ? "No acknowledgement received" : "Command sent · waiting for acknowledgement";
}
