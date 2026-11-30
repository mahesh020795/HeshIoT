import { describe, expect, it } from "vitest";
import { boardTestStatus } from "./boardTest";

describe("tracked Board Test commands", () => {
  it("does not confirm the current command with another command's acknowledgement", () => {
    const attempt = { id: "new", acceptedAt: 1000 };
    const oldAck = { id: "log", device_id: "board", signal_id: "S0", status: "ack", command_id: "old", value: true, created_at: "2026-11-30T00:00:00Z" };
    expect(boardTestStatus(attempt, [oldAck], 2000)).toBe("Command sent · waiting for acknowledgement");
    expect(boardTestStatus(attempt, [oldAck], 17000)).toBe("No acknowledgement received");
    expect(boardTestStatus(attempt, [{ ...oldAck, command_id: "new" }], 17000)).toBe("Device acknowledged");
  });

  it("distinguishes queued work, broker acceptance, and an authenticated device acknowledgement", () => {
    const attempt = { id: "intent", acceptedAt: 1000, initialStatus: "queued" };
    const row = { id: "intent", device_id: "board", signal_id: "S0", status: "broker_accepted", command_id: "intent", value: true, created_at: "2026-11-30T00:00:00Z" };
    expect(boardTestStatus(attempt, [], 17000)).toBe("Queued · not yet sent");
    expect(boardTestStatus(attempt, [row], 17000)).toBe("Broker accepted · waiting for device acknowledgement");
    expect(boardTestStatus(attempt, [{ ...row, status: "device_acknowledged" }], 17000)).toBe("Device acknowledged");
    expect(boardTestStatus(attempt, [{ ...row, status: "outcome_unknown" }], 17000)).toBe("Outcome unknown · check device before retrying");
    expect(boardTestStatus(attempt, [{ ...row, status: "expired" }], 17000)).toBe("Expired");
  });
});
