# HeshIoT security

This repository documents a local development candidate. It does not offer a supported production release or security SLA.

Report a suspected vulnerability privately through GitHub's private reporting interface if available, or contact the repository owner through a verified private channel. Do not post exploit details, tokens, account data, or customer identifiers in public issues. Include the affected revision/image, environment, impact, and the minimum safe evidence needed to investigate. The maintainer decides disclosure timing after impact and mitigations are understood.

If a credential may have been exposed, revoke or rotate it at the provider or device first, then assess access and history exposure. Making the repository private or removing a line does not invalidate copies. Never add live .env files, credentials, database dumps, or device secrets to Git or release artifacts.

Block external release for exposed valid credentials, unauthorized tenant/device access or actuation, missing approved broker authentication and per-device permissions, or a critical/high finding on a reachable security-sensitive path without a verified mitigation and explicit, time-bounded founder risk acceptance. Untriaged critical results also block promotion. Record exact image IDs, scanner database date, affected paths, evidence, owner, and patch or mitigation decision. Keep MCP read-only; do not grant agents unrestricted database, MQTT, or equipment access.
