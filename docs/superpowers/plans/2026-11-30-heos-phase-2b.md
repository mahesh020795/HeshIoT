# HEOS Phase 2B Implementation Plan

> **For agentic workers:** Use test-driven development and independent review. No production merge or deployment is authorized.

**Goal:** Provide durable, observable command delivery for explicitly enrolled bench devices.

**Architecture:** Add a PostgreSQL-backed command intent and reuse the HeshIoT worker. Use separate command/ACK topics, verified Phase 2A MQTT permissions and an ESP32 USB-only simulator. Preserve the existing local legacy behavior for non-enrolled devices.

**Tech Stack:** FastAPI, SQLAlchemy, PostgreSQL, Mosquitto, Paho, React, ESP32 Arduino.

**Spec:** Founder-approved Phase 2B in this conversation. No blind retry after a possible send, no physical-execution claim, no new infrastructure, no real equipment or merge to main.

1. Test durable uniqueness, claims, expiry, ACK correlation and crash recovery. Store commands in one additive table; no existing history rewrite.
2. Enroll explicit device/Signal pairs. Test manual and scheduled policy before persistence and again before dispatch. Bench supports boolean commands only; restore neither previously missed schedules nor ambiguous requests.
3. Use additive command_v2 and ack_v2 broker roles, and show honest delivery states in the existing app. Verify the broker and isolated PostgreSQL behavior, including concurrent workers and rollback.
4. Keep firmware compile evidence separate from USB-only physical testing. Preserve Phase 2A as a rollback ref; pause reliable dispatch and quarantine outstanding work before rolling back.
