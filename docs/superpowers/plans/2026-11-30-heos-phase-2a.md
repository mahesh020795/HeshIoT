# HEOS Phase 2A Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development; verify before any completion claim.

**Goal:** Prove least-privilege authenticated device MQTT in an isolated HeshIoT bench.

**Architecture:** A separate Mosquitto Dynamic Security project uses a private trust chain and operator-run provisioning. Preserve the current topics and application token validation. Keep sender and bridge service credentials separate.

**Tech stack:** Existing Docker, Mosquitto, Paho, OpenSSL, Arduino ESP32 toolchain.

**Spec:** Founder-approved Phase 2A, 30 November 2026. No Phase 2B, production deployment, active-stack replacement, migration, frontend redesign, public bind by default, or hardware actuation.

1. Prove policy construction rejects invalid topic segments and separates device, bridge, publisher and administrator permissions. Verify certificate and credential handling against an isolated real broker.
2. Wire verified TLS CA and distinct backend identities; provide an ESP32 bench sketch using separate application and MQTT credentials with harmless serial evidence. Verify compatibility through backend regression checks and compile the sketch if the toolchain is available.
3. Test broker authentication, TLS trust, device isolation, allowed flow, restart, rotation and revocation. Run backend round-trip tests where practical and independently review the candidate. Document physical testing and rollback without presenting software results as hardware evidence.
