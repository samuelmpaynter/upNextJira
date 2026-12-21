# Jira Up Next

Userscript for Jira Cloud (`*.atlassian.net`) that adds an "Up Next" page to the sidebar. It lists every issue assigned to you that is not Done, with priority, status, time remaining, time logged and the last comment.

## Install
1. Install Tampermonkey or Violentmonkey in your browser.
2. Open `upnextjira.user.js` (or its raw URL) and confirm the install.
3. Reload Jira. "Up Next" appears at the top of the left sidebar.

Uses your existing Jira session; no API token needed. Scope is `assignee = currentUser() AND statusCategory != Done`.

## Development
`node --check upnextjira.user.js && node test/helpers.test.mjs`

The UI depends on Jira's sidebar markup, which can change between Jira releases.
