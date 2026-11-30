# PostgreSQL migrations

Phase 3 is a local release candidate. Do not migrate the running HeshIoT database or an external deployment without separate rollout approval.

- Compose runs `python -m app.migrations` in the one-shot `migrate` service. The API waits for a successful exit; the worker and demo seed wait for API readiness. PostgreSQL-backed processes check the recorded revision on startup and do not create tables or rewrite Signals. SQLite retains the existing local behavior.
- Revision 0001 freezes the Phase 2B PostgreSQL schema. The default command initializes an empty database or exits successfully when current. It refuses existing unversioned data unless explicitly authorized with `--adopt-existing`.
- The adoption command accepts the known Phase 2A schema (before the additive command-intent table) or the known Phase 2B schema. It checks the catalog against frozen DDL, then converts legacy Signal references and records the revision in the same transaction. Unexpected drift and legacy key collisions fail without stamping or deleting data. The migration is serialized and locks application tables against writes during adoption. It does not split the migration/runtime database roles or introduce row-level security.

## Existing volume: operator checklist

1. Confirm the intended Compose project, database, and application image IDs. Stop the old API, worker, any seed jobs, and all other database writers. They will not stop merely because the new Compose file defines a migration dependency. Keep them stopped throughout the change.
2. Make a protected PostgreSQL backup and restore it into a separate, isolated database. Rehearse the exact revision there. Verify representative account, device and telemetry records, and any legacy Signal conflicts. Do not silently stamp an unknown schema.
3. Only on the authorized target, run `docker compose run --rm migrate python -m app.migrations --adopt-existing`. Use the selected Compose overrides consistently. Start the new API and worker only after a successful exit; check readiness, data and command queue state before reopening traffic.
4. If the job fails, PostgreSQL rolls back the transaction. Keep writers stopped while diagnosing; use the previous image and unmodified database if appropriate. For a rollback after a successful migration, prefer the verified pre-upgrade backup restored to a **separate** database with the prior application images. Do not remove revision rows, reverse Signal IDs blindly, or discard post-migration writes. Reconcile any such writes before switching. Quarantine pending commands rather than replaying them during an application rollback.

## Local verification

Use a disposable PostgreSQL 16 lab on loopback. The tests create randomly named databases and must never target a shared or real data store. The Docker restore test expects the exact lab container name below. Run from PowerShell with Docker on PATH and the backend dev dependencies installed:

```powershell
docker run --rm -d --name heshiot-phase3-pg-lab-20261130 -p 127.0.0.1:15489:5432 -e POSTGRES_DB=heshiot_migration_lab -e POSTGRES_PASSWORD=disposable-local-only postgres:16-alpine
docker exec heshiot-phase3-pg-lab-20261130 pg_isready -U postgres -d heshiot_migration_lab
$env:HESHIOT_MIGRATION_TEST_DSN = 'postgresql+psycopg://postgres:disposable-local-only@127.0.0.1:15489/heshiot_migration_lab'
$env:HESHIOT_MIGRATION_TEST_DOCKER = (Get-Command docker).Source
# From backend/:
python -m pytest -q tests/test_postgres_migrations.py
docker stop heshiot-phase3-pg-lab-20261130
Remove-Item Env:HESHIOT_MIGRATION_TEST_DSN, Env:HESHIOT_MIGRATION_TEST_DOCKER
```

Use a new revision for future schema changes. Do not edit released revision files or deal with drift by bypassing the startup gate.

CI starts a disposable PostgreSQL lab for the backend suite so these tests do not silently skip on pull requests. The workflow change has not been run on GitHub from this local branch.

### Phase 3 candidate evidence — 30 November 2026

- Backend: 93 passed, including eight PostgreSQL migration tests. The eight also passed against the pinned upstream PostgreSQL image configured for CI.
- The laboratory restored a synthetic Phase 2A-shaped `pg_dump` into a fresh database, preserved tenant data, and converted a legacy Signal reference. On a conflicting telemetry key, the new table and migration marker rolled back and both original rows remained.
- Repository: 63 passed, two opt-in tests skipped in the default run. The Phase 2B bench separately passed six tests after the new one-shot migrator exited successfully, including authenticated acknowledgements and application rollback without command replay. It used the Phase 2 hardened PostgreSQL image. The merged production Compose configuration rendered successfully; it was not deployed or run.
- Local Docker image IDs (short): migrator `9143e5ee33a6`, API `ea6d02473ac5`, worker `c2635c4fef98`, PostgreSQL `165cc2a237b4`.
- The running database, existing Compose volumes, and ESP32 hardware were not touched. The tested synthetic fixture does not establish compatibility with any uninspected real database.
