import type { CommandDelivery, CommandLogItem, CommandResult } from "./types";

export const ACK_WAIT_MS = 15_000;

export type CommandAttempt = { id: string; acceptedAt: number; initialStatus?: string; delivery?: CommandDelivery };

const commandStatuses = {
  queued: "Queued · not yet sent",
  dispatching: "Dispatching · awaiting broker result",
  broker_accepted: "Broker accepted · waiting for device acknowledgement",
  device_acknowledged: "Device acknowledged",
  expired: "Expired",
  failed: "Failed",
  rejected: "Command rejected",
  outcome_unknown: "Outcome unknown · check device before retrying",
} as const;

export function commandStatusLabel(status: string): string {
  return Object.prototype.hasOwnProperty.call(commandStatuses, status) ? commandStatuses[status as keyof typeof commandStatuses] : status;
}

export function reliableCommand(result: CommandResult): boolean {
  return result.delivery === "reliable" || (result.status !== "failed" && Object.prototype.hasOwnProperty.call(commandStatuses, result.status));
}

export function pendingCommand(status: string): boolean {
  return status === "queued" || status === "dispatching" || status === "broker_accepted";
}

export function boardTestStatus(attempt: CommandAttempt, logs: CommandLogItem[], now: number): string {
  const reliable = reliableCommand({ delivery: attempt.delivery, status: attempt.initialStatus ?? "" });
  if (reliable) {
    const state = logs.find((log) => log.command_id === attempt.id && reliableCommand(log))?.status ?? attempt.initialStatus ?? "queued";
    return commandStatusLabel(state);
  }
  if (logs.some((log) => log.status === "ack" && log.command_id === attempt.id)) return "Device acknowledged";
  return now - attempt.acceptedAt >= ACK_WAIT_MS ? "No acknowledgement received" : "Command sent · waiting for acknowledgement";
}
