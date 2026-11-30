# HeshIoT product and engineering handbook

Document set: **HESH-HB v1.0** · Baseline: **2026-11-30** · Status: working standard, not a production certification.

This is the reference for building and maintaining the HeshIoT web console and its device workflows. Keep these files in the application repository. A Google Docs or Notion copy is for reading and collaboration; corrections must be brought back to the repository through a reviewed change. This handbook describes the app, not the marketing site's component library.

| Document | Use it to | Accountable role |
| --- | --- | --- |
| [Design system](design-system.md) | Reuse verified styles, choose the right component and test its states | Design owner |
| [Product and implementation map](product-map.md) | Follow users from account creation through commissioning, monitoring and maintenance; trace each screen and widget to code | Product owner + engineering lead |
| [Delivery and operations playbook](delivery-playbook.md) | Run an issue, review a PR, release safely and handle incidents | Engineering lead + operations |

Role names are responsibilities, not claims about staffing. A small team can assign several roles to one person. For high-risk releases, the person approving live commands or data migration should not be the only person who implemented it.

## Revision record

| Version | Date | Decision | Evidence |
| --- | --- | --- | --- |
| 1.0 | 2026-11-30 | Adopt bright orange for primary actions and brand identification, neutral surfaces and metadata, shared inbox records, and a compact current-plan badge. Document numbered Signals and the release process. | `frontend/src/styles/workspace.css`, `frontend/src/workspaceAppearance.test.ts`, and the route/widget inventory |
