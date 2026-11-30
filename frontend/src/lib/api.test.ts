import { afterEach, expect, it, vi } from "vitest";
import { api } from "./api";

afterEach(() => vi.unstubAllGlobals());

it("sends an idempotency key on each manual or tracked device command", async () => {
  const fetchMock = vi.fn(async () => new Response('{"status":"queued","command_id":"intent"}', { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
  await api.command("board", "S1", true);
  await api.testCommand("board", "S2", false);
  const requests = fetchMock.mock.calls as unknown as [string, RequestInit][];
  const firstKey = new Headers(requests[0][1].headers).get("Idempotency-Key");
  const secondKey = new Headers(requests[1][1].headers).get("Idempotency-Key");
  expect(firstKey).toMatch(/^[a-f0-9-]{20,}$/);
  expect(secondKey).toMatch(/^[a-f0-9-]{20,}$/);
  expect(firstKey).not.toBe(secondKey);
  expect(requests[1][0]).toContain("track_ack=true");
});

it("retains the HTTP rejection status when a command is not accepted", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response('{"detail":"Not permitted"}', { status: 403 })));
  await expect(api.command("board", "S1", true)).rejects.toMatchObject({ status: 403 });
});
