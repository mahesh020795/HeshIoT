import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workspace = readFileSync(resolve("src/styles/workspace.css"), "utf8");

describe("workspace colour contract", () => {
  it("keeps primary actions flat and keeps their dark label on hover", () => {
    expect(workspace).toMatch(/\.hesh-action-primary[\s\S]*?background: var\(--spark-action\);[\s\S]*?box-shadow: none;/);
    expect(workspace).toMatch(/\.hesh-action-primary[\s\S]*?:hover[^{}]*\{[^}]*background: var\(--spark-action-strong\);/);
  });

  it("uses neutral metadata and a white record surface", () => {
    expect(workspace).toMatch(/\.hesh-badge:not\(\[data-tone\]\)[^{}]*\{[^}]*color: var\(--spark-text-soft\);/);
    expect(workspace).toMatch(/\.hesh-record[^{}]*\{[^}]*background: var\(--workspace-paper\);/);
    expect(workspace).toMatch(/\.plan-tier-card\.active[^{}]*\{[^}]*background: var\(--workspace-paper\);/);
  });
});
