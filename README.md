# Jira Up Next

Userscript for Jira Cloud (`*.atlassian.net`) that adds an "Up Next" page to the sidebar. It lists every issue assigned to you that is not Done, with priority, status, time remaining, time logged and the last comment.

## Install

1. Install [Greasemonkey](https://addons.mozilla.org/en-US/firefox/addon/greasemonkey/) (Firefox).
   - On Chrome, Edge or Safari, use [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) instead.
2. Open the raw script and confirm the install prompt: [upnextjira.user.js](https://raw.githubusercontent.com/samuelmpaynter/upNextJira/main/upnextjira.user.js)
3. Reload Jira. "Up Next" appears at the top of the left sidebar.

Direct URL (e.g. to paste into a manager's "install from URL"):

```
https://raw.githubusercontent.com/samuelmpaynter/upNextJira/main/upnextjira.user.js
```

To pin a version, replace `main` with a tag or commit hash. Releases are listed in the [changelog](CHANGELOG.md).

## Usage

- Click "Up Next" in the sidebar, or open any Jira page with `#upnext` on the end of the URL.
- Click a column header (Priority, Status, Remaining, Logged) to sort. Click again to reverse.
- Refresh re-fetches the list. Esc or Close dismisses the page.

Uses your existing Jira session, so no API token is needed. Scope is `assignee = currentUser() AND statusCategory != Done`. Durations are shown in hours and minutes only.

## Updating

The script sets `@updateURL` and `@downloadURL` to the raw link above, so your manager checks for new versions on its own schedule. Updates are picked up when the `@version` in `main` is higher than the one you have installed. To force a check, use the manager's "check for updates" option or re-open the raw link.

## Development

```
node --check upnextjira.user.js && node test/helpers.test.mjs
```

The UI depends on Jira's sidebar markup, which can change between Jira releases. If "Up Next" stops showing, that's the likely cause.
