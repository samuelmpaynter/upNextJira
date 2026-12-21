# Changelog

## 0.1.0 - 2026-12-21

Initial release.

- "Up Next" item in Jira Cloud's left sidebar (first in the list), styled as a native item with a selected state.
- Overview page rendered beside the sidebar, listing issues assigned to you that are not Done: priority, status, time remaining, time logged and last comment, with totals.
- Refresh button, Esc/Close to dismiss, `#upnext` deep link, and restore after page reload.
- Closes when another sidebar item is clicked; Jira's own selected item is un-highlighted while Up Next is open.
- Sidebar flyouts (Recent, Starred) render above the overlay.
- Fallback top-nav or floating button if the sidebar is not found.
