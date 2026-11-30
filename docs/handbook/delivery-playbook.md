# Delivery and operations playbook

Process **HESH-DP v1.0**. Use one issue ID to tie user impact, design decision, implementation, QA evidence, deployment and follow-ups together. Keep Git as the source of truth for code, contracts and versioned documentation. Do not create a second tracker when one already owns the work.

## Ownership and decision gates

| Gate | Accountable role | Required evidence |
| --- | --- | --- |
| Intake | Product owner | Problem, affected users, reproducible evidence, outcome, priority and in/out of scope |
| Design | Design owner, with product/engineering | Screen or component ID, primary flow, states, responsive/accessibility notes, reusable variant and acceptance criteria |
| Implementation | Engineering lead | Branch/PR, linked issue and decision, code/tests/docs, effect on auth, API, data and firmware |
| Acceptance | QA owner | Results with version/environment; expected and actual outcomes; defects and exceptions logged; device-control changes tested on safe hardware |
| Release | Operations owner | Change list, validated migration and rollback, backup confirmation, rollout gate and monitoring; post-deploy checks before announcement |
| Incident | Incident owner | Timeline, affected workspace/device scope, recovery, corrective action and a follow-up owner |

### Work item template

- **ID / title / owner / priority:** use the existing tracker ID and one accountable owner.
- **User and problem:** who is affected, what are they trying to do, what happens now, and what changed?
- **Evidence and repro:** release/environment, viewport/board model as applicable, minimal steps, expected vs actual; scrub secrets and tenant/customer data.
- **Acceptance:** explicit success criteria, negative cases, accessibility, and affected PM/DS/W IDs.
- **Impact:** API, database, firmware, plans, security/permissions, rollout, and rollback; write “none” only after checking.
- **Trace:** spec or decision, PR, tests, recorded QA results, release reference and follow-up issues.

### Architecture or design decision record

Assign a stable ID (e.g. ADR-001), state date and status (proposed, accepted, superseded), describe context and alternatives, capture the decision and tradeoffs, and link the exact affected code and acceptance tests. Do not edit history to conceal a changed decision; supersede with a new record.

### Pull request checklist

1. Link the issue and include scope and before/after evidence for UI changes.
2. Prefer shared components and semantic tokens; preserve API, device and data contracts, or document a cutover.
3. Include automated regression coverage and run the affected suites; document unrelated failures plainly. For sensitive work, review tenant boundaries, secret exposure, migration idempotency and rollback.
4. Verify mobile, keyboard, focus, empty/error/offline and long labels for visual changes. Include exact board and firmware versions for hardware results.
5. Link the handbook entry and release note. The reviewer checks behaviour and evidence, not just the screenshot.

## Verification matrix

| Test ID | Scenario | Evidence to attach |
| --- | --- | --- |
| QA-01 | Sign up, verify, sign in, reset, sign out | Account state transitions with demo/real separation |
| QA-02 | Create/select project, register board, rotate token | Correct target, token stays private; old credentials invalidated as intended |
| QA-03 | Configure signal and widget, drag/resize across a populated grid, reload | Same bindings, unchanged unrelated neighbours and correct rendered value/units |
| QA-04 | Ingest reading → show dashboard/history → export | Timestamp, unit, reconnect, retry dedupe, no-data and CSV |
| QA-05 | Issue safe command → receive ACK | Actual round trip at expected Signal; rejected/timeout outcome demonstrated |
| QA-06 | Create, run and remove schedule | Local time zone, recurrence, duplicate protection, run evidence and safe disabling |
| QA-07 | Trigger alert, mark read, browser push when enabled | Delivery result, permission denied, empty inbox and retry |
| QA-08 | Compare plan and account surfaces | Current tier accurate; neutral metadata; no glow; quotas from correct account |
| QA-09 | Responsive and accessibility | 360 px, desktop, 200% zoom, keyboard traversal, error/status labels, contrast evidence |
| QA-10 | Restore and redeploy | Restore rehearsal, schema/API/MQTT changes, firmware compatibility, rollback trigger and smoke report |

## Release workflow

1. Build artifacts from one reviewed revision. Run repo and frontend suites with the intended environment; compile supported firmware profiles if device-facing behavior changes. Record what was not physically tested.
2. Validate in staging or local non-production with known sample data. Confirm tenant scoping, health, persistence and representative end-to-end workflows. Freeze unsafe actions before testing real equipment.
3. Before deployment, confirm encrypted backup and restore access; pin the current application and firmware versions and write the rollback trigger. For protocol changes coordinate workers, API, UI, clients and boards. Use the [Signal cutover](../signal-cutover.md) sequence for the numbering migration.
4. Deploy the compatible bundle, confirm readiness, then verify login, dashboard, latest data, a safe test command/ACK, and schedule/notification function as applicable. Watch for errors, failed publishes, ingest backlog and latency.
5. Roll back if the approved criteria fire; for incompatible migrations use the previous code and compatible data/firmware together. Record data written after the backup before restoring.

**Release evidence template:** version/commit; scope; environment and time zone; artifact and known versions; tests and screenshots; migration/backup reference; monitor and rollback trigger; approver and result; known limitations.

## Incident quick reference

| Symptom | First checks | Escalate when |
| --- | --- | --- |
| App fails to load | Frontend health, API readiness, gateway logs, correct public origin | Multiple users affected or readiness stays down |
| Data is stale | Board connection, last seen, correct tenant/device/Signal, MQTT bridge and history | Multi-device lag, missing data or repeated disconnects |
| Command not acknowledged | Select correct device and Signal, confirm publish and topic, then board subscription and ACK | Equipment is unsafe, wrong device targeted or repeated ACK failures |
| Scheduling is wrong | Verify time zone, active state, worker health, recurrence and command log | Safety or repeat actuation risk; suspend affected automation |
| Credential exposure | Limit access, rotate affected token, review related logs, refresh board secret | Any cross-tenant exposure or continuing unauthorised use |

For each incident document timestamp, affected scope, symptoms, safe containment, evidence and recovery. Do not trigger unconfirmed live commands just to make an incident screen look healthy.
