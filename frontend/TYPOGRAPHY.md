# HeshIoT application typography

Use the dashboard as the reference for all operational pages. The Hesh logo and wordmark retain their existing artwork and typography.

| Role | Size | Weight | Rule |
| --- | --- | --- | --- |
| Page title | 21–26 px | 650 | One title per screen; sentence case. |
| Section / panel heading | 16–20 px | 650 | Smaller than the page title; group related controls and data. |
| Body and descriptions | 16 px default | 400 | Use readable line height; reserve smaller sizes for dense supporting copy. |
| Controls | 14 px default | 600 | Use 500 for unselected choices and 600 for selected choices. Use a selection marker or contrast, not weight alone. |
| Input text | 14 px default; 16 px in authentication | 400 | Put emphasis on the field label, not the entered value. |
| Field labels / metadata | 13 px / 12 px | 500–600 | Sentence case; reserve uppercase for short technical tags and codes. |
| Telemetry values | Scale with the widget slot | 650 | Use tabular digits; preserve the distinction between value, unit, and label. |

Use the system sans-serif stack for UI copy and chart labels. Use monospace for code, logs, and technical payloads. Prefer the `--hesh-type-*` and `--hesh-weight-*` tokens in `src/styles/workspace.css` to one-off sizes and weights. Keep meaningful status colors and don't recolor the typography of controls just because they are selected.
