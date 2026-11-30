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
});
