# Signal ID cutover

HeshIoT uses the S prefix for numbered signals. Saved widget bindings and notification targets keep their record identity; startup upgrades the numbered signal addresses in templates, dashboards, telemetry history, schedules, alerts, and command logs in a single database transaction.

Before upgrading a deployment with physical equipment:

1. Back up PostgreSQL. Put equipment controlled by HeshIoT in a safe state and pause its automations.
2. Update the API, worker, and frontend as one release. Update integrations to use `signals`, `signal_id`, and `signalRecordId`. The MQTT namespace stays `spark/v1`; the numbered topic suffix changes to the S prefix. Send commands on the new topic only.
3. Rebuild and flash boards from Template Studio or the updated Arduino examples. Older boards' incoming telemetry and acknowledgments still normalize to the new IDs, but an old firmware handler will not act on commands for a new S topic.
4. Check one safe telemetry → command → ACK loop per board before resuming automations. If rolling back, use the pre-upgrade database backup together with the previous application and firmware; a code-only rollback cannot read the migrated binding keys.

If the old and new topic already contain the same telemetry retry ID for one device, the database refuses the migration and rolls back the transaction. Reconcile that overlap before restarting rather than dropping either reading automatically.
