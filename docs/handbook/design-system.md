# Design system

Specification **HESH-DS v1.0**. The dashboard is the reference for the console. Marketing can be more decorative; it does not redefine app tokens. This specification distinguishes implemented foundations from team acceptance rules; it is not a claim that every legacy screen already meets every target.

## Foundations

| Token or role | Value | Use |
| --- | --- | --- |
| Brand / primary action | `#FF5A1F` | Logo artwork, primary action fill, current-plan badge, rare identity cues |
| Primary hover | `#F05219` | Small change on hover, with the same dark label; no glow, gradient or lift |
| Ink / secondary ink / muted text | `#11161F` / `#303846` / `#6C7280` | Titles and actions / supporting content / metadata and captions |
| Paper / canvas | `#FFFFFF` / `#F8F8F8` | Cards, nav and headers / workspace behind cards |
| Border / emphasized border | `#E5E5E5` / `#D4D4D4` | Dividers and panels / active outlines and stronger boundaries; not a substitute for a focus ring |
| Neutral hover / selected | `#F5F5F5` / `#EDEDED` | Secondary controls, dropdown options and selection; dark text, never orange text |
| Connected / success | `#176849`; tint `#E9F6EF` | Small icon or dot with a clear text label; avoid big green panels |
| Warning / warning background | `#865100` / `#FFF3D8` | Actual warning or degraded state only; not an accent |
| Error / error background | `#AD283B` / `#FDEEF0` | Failed validation, failed operation or destructive action |
| Data series | User-configured; blue remains available (e.g. `#2563EB`) | Distinguish instrument series or quantities; not the app’s primary action colour |

Never use burnt orange as text or a general UI colour. The darker action hover is a state of the same brand colour, not a palette for icons or labels. Always place dark ink on the brand fill. Don't use orange for connectivity, closed/open relays, selected table rows, unread records, or severity. Pair state colour with a word, icon, or both. Reserve a low neutral shadow for floating overlays or subtle separation, not as decoration on actions.

## Typography, spacing and layout

App type: system UI / Segoe UI fallback. Use the `--hesh-font-mono` stack for code, topics, IDs in technical views and logs; leave the logo artwork intact. Use tabular numbers when values update or are compared.

| Role | Standard | Implementation / rule |
| --- | --- | --- |
| Workspace page title | 21.6–29.6 px, 650, line height 1.2 | Shared app header clamp; one h1. Account-flow titles can be larger but retain the hierarchy. |
| Section heading | 16–20 px, 650 | `--hesh-type-section`; label the group, not its decoration |
| Body | 16 px, 400 | `--hesh-type-body`; default for explanation |
| Control / field | 14 px, 600 label; regular input, 16 px for auth input | `--hesh-type-control`; sentence case; use concise action verbs |
| Label / metadata | 13 / 12 px, 500–600 | `--hesh-type-label` and `--hesh-type-meta`; unit, ID, dates, quotas |
| Widget | Container-dependent | Keep label, instrument and value proportional. Value text ranges roughly 16–40 px depending on type and space; the minimum layout must still show unit and state. |

Use the 4/8/12/16/20/24/32/40 px spacing scale. Default panel and record insets: 16 px. Common radii: 6 px for labels, 10–12 px for controls and rows, 16 px for panels, 20 px for high-level plan cards. Preserve the dashboard's tighter horizontal gutters and independent vertical spacing. Make page actions wrap instead of overflow; move navigation behind its labelled menu on narrow screens. Use 44 px minimum for primary touch controls; note any legacy exceptions in QA. For focus, use a visible 2 px dark outline with a 3 px offset; never remove focus to remove a glow.

## Component catalogue

| ID | Component and reference | Anatomy and states |
| --- | --- | --- |
| DS-01 | App shell, sidebar and page header (`App.tsx`, `DashboardHeaderDetails.tsx`) | Brand → grouped nav → context → one title → optional actions. Current route uses label and neutral active icon tile. Project switching must not imply a different tenant. Mobile menu opens, closes, and returns focus. |
| DS-02 | Primary, secondary, text and danger actions (`workspace.css`, shared class `.primary`) | One prominent action per decision block. Primary flat orange/dark; secondary white/dark with border and neutral hover; text actions for lower priority; danger separate from primary. Rest/hover/focus/disabled/loading, with stable label width. |
| DS-03 | Inputs, select, check/radio and segmented options (`SparkSelect.tsx`, native inputs) | Label, value, optional help/error; never rely on placeholder. Use neutral hover/selected and a check or selected attribute. Preserve typing, keyboard traversal and Escape. Show errors in text. |
| DS-04 | Metadata and status (`UiBadge.tsx`, board/signal badges) | 12 px / 600, 24 px minimum height, 6 px radius. Hardware and IDs are neutral; unread uses a neutral dot and label; plan may use brand fill; connectivity uses a semantic dot and text. Badges aren't buttons. |
| DS-05 | Panel, record row and summary card (`workspace.css`) | White surface, neutral border; title then detail; wrap timestamp and actions. Inbox items do not fade on reading. Plan remains white, with a compact orange label for the current tier. |
| DS-06 | Tables, lists and activity logs (History, Board Test, Notifications, Devices) | Label columns and units; preserve value types. Distinguish no rows, loading, permission and request failure. Long IDs wrap or have copy; users must not misread saved time as a fresh reading. |
| DS-07 | Dialog (`ConfirmDialog.tsx`) | Verb + object, impact, Cancel and confirm. Describe irreversible effects; focus meaningful control; Escape and return-focus; busy/error cannot look like success. |
| DS-08 | Wizard and tabs (Launch and Template Studio) | Ordered steps, current state and explicit next action; no disabled step disguised as a clickable link. Distinguish save in progress, saved, error and unsaved changes. |
| DS-09 | Banners, inline messages and empty state | State + reason + next safe action. Use polite live status for asynchronous successes; show failures next to their trigger. Empty real workspace differs from demo data. |
| DS-10 | Instrument card and builder (`Widget.tsx`; Dashboard and Studio) | Title, optional Signal/unit, reading/control, concise context. Resizing scales the actual gauge, reading and labels. Editing affordances appear only in edit mode; keep the status and units legible at the supported minimum. |
| DS-11 | Code, topics and credentials (Studio, Devices, Board Test) | Monospace, selectable code, copy action with feedback. Never reveal secrets in examples, screenshots, logs or documentation; show rotation and one-time reveal behaviour when applicable. |
| DS-12 | Authentication and verification (Login, VerifyEmail, StarterWorkspace) | Preserve explicit field labels, password recovery, busy/validation/expiry states and a clear return path. Match shared actions and focus styling without adding the authenticated sidebar. |

### Reuse rule

Find a component by ID, copy its reference component or class and use semantic tokens. A new variant requires a written use case that an existing variant cannot cover, reference markup, state tests, and an update to this catalogue. Do not copy a rendered screenshot as a source of pixel values.

### Copyable React patterns

Use the actual shared component rather than rebuilding badge styling:

```tsx
import { UiBadge } from "../components/UiBadge";

<UiBadge>ESP32</UiBadge>
<UiBadge tone="unread">Unread</UiBadge>
<UiBadge tone="brand">Current plan</UiBadge>
```

Standard action and secondary action:

```tsx
<button type="button" className="primary" disabled={saving} onClick={save}>
  {saving ? "Saving…" : "Save changes"}
</button>
<button type="button" onClick={cancel}>Cancel</button>
```

For a real save, return the accepted revision, surface an error without discarding edits, and keep the action disabled only while a request is in progress or required input is missing. Add component and negative-state checks with the relevant DS ID.

### Acceptance for visual changes

Check default, hover, visible focus, pressed/selected, loading, disabled, empty, error, offline and success where relevant. Review desktop, mobile at 360 CSS px, and 200% zoom; compare Dashboard, Auth, Template Studio, Settings and Notifications on the same build. Require 4.5:1 for normal text and 3:1 for large text and essential control boundaries/focus. These are team targets; report actual checks instead of calling a release compliant by inspection alone.
