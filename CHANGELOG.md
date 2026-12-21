# Changelog

## 0.2.1 - 2026-12-21

- Added `@updateURL` and `@downloadURL` so userscript managers pick up new versions automatically.
- README: Greasemonkey as the primary install route, raw install link and usage notes.

## 0.2.0 - 2026-12-21

- Restyled to match Jira: Atlassian Sans, Jira design tokens for colours, borders and spacing, native-style buttons, table and header, and status lozenges. Dark mode now follows Jira's theme instead of the OS.
- Sortable Priority, Status, Remaining and Logged columns (click a header to sort low to high, click again to reverse).
- Durations are shown in hours and minutes only (no days), so totals no longer depend on Jira's working-day length.

## 0.1.0 - 2026-12-21

Initial release.

- "Up Next" item in Jira Cloud's left sidebar (first in the list), styled as a native item with a selected state.
- Overview page rendered beside the sidebar, listing issues assigned to you that are not Done: priority, status, time remaining, time logged and last comment, with totals.
- Refresh button, Esc/Close to dismiss, `#upnext` deep link, and restore after page reload.
- Closes when another sidebar item is clicked; Jira's own selected item is un-highlighted while Up Next is open.
- Sidebar flyouts (Recent, Starred) render above the overlay.
- Fallback top-nav or floating button if the sidebar is not found.
