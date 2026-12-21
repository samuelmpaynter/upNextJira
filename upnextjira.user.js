// ==UserScript==
// @name         Jira Up Next
// @namespace    https://github.com/samuelmpaynter/upNextJira
// @version      0.2.1
// @description  Adds an "Up Next" tab to Jira Cloud showing your open assigned tasks with priority, time remaining, time logged and last comment.
// @updateURL    https://raw.githubusercontent.com/samuelmpaynter/upNextJira/main/upnextjira.user.js
// @downloadURL  https://raw.githubusercontent.com/samuelmpaynter/upNextJira/main/upnextjira.user.js
// @match        https://*.atlassian.net/*
// @run-at       document-idle
// @noframes
// @grant        GM_addStyle
// ==/UserScript==

/* eslint-disable no-undef */

// ---------- Pure helpers ----------

// Durations are shown in hours and minutes only (no days: Jira's day length is configurable).
function fmtSeconds(s) {
  if (!Number.isFinite(s) || s < 0) return '—';
  if (s === 0) return '0m';
  if (s < 60) return '<1m';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const parts = [];
  if (h) parts.push(h + 'h');
  if (m) parts.push(m + 'm');
  return parts.join(' ');
}

// rows: [{ idx, prio, cat, statusName, rem, log }]. prio: higher number = higher
// priority. Ascending = low -> high. Missing numeric values always sort last.
function sortRows(rows, col, dir) {
  const sign = dir === 'desc' ? -1 : 1;
  const cmp = (a, b) => {
    let r = 0;
    if (col === 'status') {
      r = a.cat - b.cat || String(a.statusName).localeCompare(String(b.statusName));
    } else if (col === 'priority') {
      r = a.prio - b.prio;
    } else if (col === 'remaining' || col === 'logged') {
      const k = col === 'remaining' ? 'rem' : 'log';
      const av = a[k];
      const bv = b[k];
      const an = typeof av !== 'number';
      const bn = typeof bv !== 'number';
      if (an || bn) return an && bn ? a.idx - b.idx : an ? 1 : -1;
      r = av - bv;
    }
    return r * sign || a.idx - b.idx;
  };
  return rows.slice().sort(cmp);
}

function adfToText(node) {
  function walk(n) {
    if (!n || typeof n !== 'object') return '';
    const attrs = n.attrs || {};
    switch (n.type) {
      case 'text':
        return typeof n.text === 'string' ? n.text : '';
      case 'hardBreak':
        return ' ';
      case 'mention':
        return attrs.text || '';
      case 'emoji':
        return attrs.text || attrs.shortName || '';
      case 'inlineCard':
        return attrs.url || '';
      case 'status':
        return attrs.text || '';
      case 'date': {
        const ts = attrs.timestamp;
        if (ts === undefined || ts === null || ts === '') return '';
        const d = new Date(typeof ts === 'number' || /^\d+$/.test(String(ts)) ? Number(ts) : ts);
        return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
      }
      case 'media':
      case 'mediaInline':
        return '[attachment]';
      case 'mediaSingle':
      case 'inlineExtension':
      default:
    }
    if (!Array.isArray(n.content)) return '';
    // Paragraph/heading children are concatenated; other containers join with a space.
    const sep = n.type === 'paragraph' || n.type === 'heading' ? '' : ' ';
    return n.content.map(walk).join(sep);
  }
  try {
    return walk(node).replace(/\s+/g, ' ').trim();
  } catch (e) {
    return '';
  }
}

function truncate(str, n) {
  if (n === undefined) n = 200;
  str = str == null ? '' : String(str);
  const chars = Array.from(str);
  if (chars.length <= n) return str;
  return chars.slice(0, n).join('') + '…';
}

function buildJql() {
  return 'assignee = currentUser() AND statusCategory != Done ORDER BY priority DESC, updated DESC';
}

function remapClasses(selectedTokens, unselectedTokens, removeSelectedOnly) {
  const isAtomic = (t) => typeof t === 'string' && t.charAt(0) === '_' && t.length >= 11;
  const byGroup = new Map();
  (unselectedTokens || []).forEach((t) => {
    if (isAtomic(t) && !byGroup.has(t.slice(0, 7))) byGroup.set(t.slice(0, 7), t);
  });
  const out = [];
  const seen = new Set();
  (selectedTokens || []).forEach((t) => {
    let r = t;
    if (isAtomic(t)) {
      const g = t.slice(0, 7);
      if (byGroup.has(g)) r = byGroup.get(g);
      else if (removeSelectedOnly) return;
    }
    if (!seen.has(r)) {
      seen.add(r);
      out.push(r);
    }
  });
  return out;
}

if (typeof module !== 'undefined') {
  module.exports = { fmtSeconds, sortRows, adfToText, truncate, buildJql, remapClasses };
}

// ---------- Browser code ----------

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  (function () {
    'use strict';

    const HASH = '#upnext';
    const BTN_ID = 'upnext-nav-btn';
    const OVERLAY_ID = 'upnext-overlay';
    const FIELDS = 'summary,priority,status,timeestimate,timespent,timeoriginalestimate,project';

    const CSS = `
.upnext-btn { cursor: pointer; border: 0; background: transparent; color: inherit; font: inherit; font-weight: 500; padding: 6px 10px; border-radius: 3px; }
.upnext-btn:hover { background: rgba(128,128,128,0.2); }
.upnext-float { position: fixed; top: 8px; right: 8px; z-index: 2147483000; background: var(--ds-surface-overlay, #fff); color: var(--ds-text, #292a2e); border: 1px solid var(--ds-border, #0b120e24); border-radius: var(--ds-radius-medium, 6px); }
.upnext-overlay { position: fixed; top: 56px; left: 0; right: 0; bottom: 0; z-index: 110; background: var(--ds-surface, #fff); color: var(--ds-text, #292a2e); overflow: auto; padding: var(--ds-space-300, 24px); border-left: 1px solid var(--ds-border, #0b120e24); box-sizing: border-box; font: var(--ds-font-body, 400 14px/20px "Atlassian Sans", ui-sans-serif, -apple-system, "Segoe UI", sans-serif); }
.upnext-header { display: flex; align-items: center; gap: var(--ds-space-200, 16px); margin-bottom: var(--ds-space-300, 24px); }
.upnext-title { font: var(--ds-font-heading-large, 653 24px/28px "Atlassian Sans", ui-sans-serif, -apple-system, "Segoe UI", sans-serif); color: var(--ds-text, #292a2e); margin: 0; }
.upnext-meta { color: var(--ds-text-subtlest, #6b6e76); font: var(--ds-font-body-small, 400 12px/16px "Atlassian Sans", ui-sans-serif, sans-serif); }
.upnext-spacer { flex: 1; }
.upnext-action { cursor: pointer; border: 0; background: var(--ds-background-neutral, #0515240f); color: var(--ds-text, #292a2e); border-radius: var(--ds-radius-medium, 6px); height: 32px; padding: 0 var(--ds-space-150, 12px); font: inherit; font-weight: var(--ds-font-weight-medium, 500); }
.upnext-action:hover { background: var(--ds-background-neutral-hovered, #0b120e24); }
.upnext-action:active { background: var(--ds-background-neutral-pressed, #080f214a); }
.upnext-action:focus-visible { outline: var(--ds-border-width-focused, 2px) solid var(--ds-border-focused, #4688ec); outline-offset: 2px; }
.upnext-table { border-collapse: collapse; width: 100%; }
.upnext-table th, .upnext-table td { text-align: left; padding: var(--ds-space-100, 8px) var(--ds-space-150, 12px); border-bottom: 1px solid var(--ds-border, #0b120e24); vertical-align: top; }
.upnext-table th { font: var(--ds-font-heading-xxsmall, 653 12px/16px "Atlassian Sans", ui-sans-serif, sans-serif); color: var(--ds-text-subtle, #505258); border-bottom-width: 2px; white-space: nowrap; }
.upnext-table tbody tr:hover { background: var(--ds-background-neutral-subtle-hovered, #0515240f); }
.upnext-sort { cursor: pointer; border: 0; background: transparent; padding: 0; margin: 0; font: inherit; color: inherit; display: inline-flex; align-items: center; gap: var(--ds-space-050, 4px); border-radius: var(--ds-radius-small, 4px); }
.upnext-sort:hover { color: var(--ds-text, #292a2e); }
.upnext-sort:focus-visible { outline: var(--ds-border-width-focused, 2px) solid var(--ds-border-focused, #4688ec); outline-offset: 2px; }
.upnext-sort-arrow { font-size: 10px; opacity: 0.5; }
.upnext-sort-active, .upnext-sort-active .upnext-sort-arrow { color: var(--ds-text, #292a2e); opacity: 1; }
.upnext-table a { color: var(--ds-link, #1868db); text-decoration: none; }
.upnext-table a:hover { color: var(--ds-link-pressed, #1558bc); text-decoration: underline; }
.upnext-prio { display: inline-flex; align-items: center; gap: var(--ds-space-075, 6px); white-space: nowrap; }
.upnext-prio img { width: 16px; height: 16px; }
.upnext-num { white-space: nowrap; }
.upnext-comment-meta { color: var(--ds-text-subtlest, #6b6e76); font: var(--ds-font-body-small, 400 12px/16px "Atlassian Sans", ui-sans-serif, sans-serif); }
.upnext-lozenge { display: inline-block; box-sizing: border-box; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: top; padding: 0 var(--ds-space-050, 4px); border-radius: var(--ds-radius-small, 4px); background: var(--ds-background-neutral, #0515240f); color: var(--ds-text-subtle, #505258); font: var(--ds-font-heading-xxsmall, 653 12px/16px "Atlassian Sans", ui-sans-serif, sans-serif); text-transform: uppercase; }
.upnext-lozenge-indeterminate { background: var(--ds-background-selected, #e9f2fe); color: var(--ds-text-selected, #1868db); }
.upnext-total td { font-weight: var(--ds-font-weight-bold, 653); border-top: 2px solid var(--ds-border, #0b120e24); }
.upnext-state { padding: var(--ds-space-400, 32px) 0; color: var(--ds-text-subtlest, #6b6e76); }
.upnext-error { color: var(--ds-text-danger, #ae2e24); }
`;

    function addStyle(css) {
      if (typeof GM_addStyle === 'function') {
        GM_addStyle(css);
      } else {
        const st = document.createElement('style');
        st.textContent = css;
        (document.head || document.documentElement).appendChild(st);
      }
    }

    function el(tag, cls, text) {
      const e = document.createElement(tag);
      if (cls) e.setAttribute('class', cls);
      if (text !== undefined && text !== null) e.textContent = text;
      return e;
    }

    // ---------- Data ----------

    class HttpError extends Error {
      constructor(status) {
        super('HTTP ' + status);
        this.status = status;
      }
    }

    function apiUrl(path) {
      return location.origin + path;
    }

    async function getJson(path) {
      const res = await fetch(path, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new HttpError(res.status);
      return res.json();
    }

    async function fetchIssues(seq) {
      const issues = [];
      let token = null;
      do {
        if (seq !== loadSeq) return issues;
        let url = apiUrl('/rest/api/3/search/jql?jql=' + encodeURIComponent(buildJql()) +
          '&fields=' + encodeURIComponent(FIELDS) + '&maxResults=100');
        if (token) url += '&nextPageToken=' + encodeURIComponent(token);
        const data = await getJson(url);
        if (seq !== loadSeq) return issues;
        if (Array.isArray(data.issues)) issues.push.apply(issues, data.issues);
        token = data.isLast ? null : data.nextPageToken || null;
      } while (token);
      return issues;
    }

    async function fetchLastComment(key) {
      try {
        const data = await getJson(apiUrl('/rest/api/3/issue/' + encodeURIComponent(key) +
          '/comment?orderBy=-created&maxResults=1'));
        const c = data && data.comments && data.comments[0];
        if (!c) return { none: true };
        return {
          author: (c.author && c.author.displayName) || '',
          created: c.created,
          text: adfToText(c.body),
        };
      } catch (e) {
        return { failed: true };
      }
    }

    async function fetchComments(issues, concurrency, seq) {
      const results = new Array(issues.length);
      let next = 0;
      async function worker() {
        while (next < issues.length && seq === loadSeq) {
          const i = next++;
          results[i] = await fetchLastComment(issues[i].key);
        }
      }
      const workers = [];
      for (let i = 0; i < Math.min(concurrency, issues.length); i++) workers.push(worker());
      await Promise.all(workers);
      return results;
    }

    // ---------- Overlay ----------

    let overlay = null;
    let body = null;
    let metaEl = null;
    let loadSeq = 0;
    let openedPath = '';

    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    function nowStr() {
      const d = new Date();
      return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }

    function buildOverlay() {
      overlay = el('div', 'upnext-overlay');
      overlay.id = OVERLAY_ID;
      const header = el('div', 'upnext-header');
      header.appendChild(el('h1', 'upnext-title', 'Up Next'));
      const refresh = el('button', 'upnext-action', 'Refresh');
      refresh.setAttribute('type', 'button');
      refresh.addEventListener('click', load);
      header.appendChild(refresh);
      metaEl = el('span', 'upnext-meta', '');
      header.appendChild(metaEl);
      header.appendChild(el('span', 'upnext-spacer'));
      const close = el('button', 'upnext-action', 'Close');
      close.setAttribute('type', 'button');
      close.addEventListener('click', closeOverlay);
      header.appendChild(close);
      overlay.appendChild(header);
      body = el('div', 'upnext-body');
      overlay.appendChild(body);
      document.body.appendChild(overlay);
    }

    // Size the overlay to the page's content area: right of the left sidebar,
    // below the top nav. Falls back to the CSS defaults (full width, 56px top).
    function findSidebarBox() {
      const anchor = document.getElementById(BTN_ID);
      if (!anchor || anchor.classList.contains('upnext-float')) return null;
      let node = anchor.parentElement;
      while (node && node !== document.body) {
        const r = node.getBoundingClientRect();
        if (r.height >= window.innerHeight * 0.5 && r.width > 0 && r.width < window.innerWidth * 0.5) {
          return r;
        }
        node = node.parentElement;
      }
      return null;
    }

    function positionOverlay() {
      if (!overlay) return;
      const box = findSidebarBox();
      let left = 0;
      let top = 56;
      if (box && box.top >= 0 && box.top < 200) {
        left = Math.round(box.right);
        top = Math.round(box.top);
      }
      if (overlay.style.left !== left + 'px') overlay.style.left = left + 'px';
      if (overlay.style.top !== top + 'px') overlay.style.top = top + 'px';
      // Stay just below the sidebar's stacking layer so its flyouts (Recent,
      // Starred, ...) render above the overlay.
      const z = String(overlayZ());
      if (overlay.style.zIndex !== z) overlay.style.zIndex = z;
    }

    function overlayZ() {
      const anchor = document.getElementById(BTN_ID);
      if (!anchor || anchor.classList.contains('upnext-float')) return 110;
      for (let n = anchor.parentElement; n && n !== document.body; n = n.parentElement) {
        const z = parseInt(getComputedStyle(n).zIndex, 10);
        if (!isNaN(z)) return Math.max(1, z - 1);
      }
      return 110;
    }

    function openOverlay() {
      if (!overlay) buildOverlay();
      overlay.style.display = '';
      openedPath = location.pathname + location.search;
      setOpenFlag(true);
      if (applyLook) applyLook(true);
      dimOthers();
      positionOverlay();
      if (location.hash !== HASH) location.hash = HASH;
      load();
    }

    // Jira navigates via pushState (no hashchange); close if the user clicks
    // another sidebar item while the overlay is open.
    function checkNavigated() {
      if (isOpen() && location.pathname + location.search !== openedPath) closeOverlay();
    }

    // Jira's router can drop the #upnext hash on a full reload, so also remember
    // "open" in sessionStorage and restore it only after a reload.
    const FLAG = 'upnext-open';
    function setOpenFlag(on) {
      try {
        if (on) sessionStorage.setItem(FLAG, '1');
        else sessionStorage.removeItem(FLAG);
      } catch (e) { /* storage unavailable */ }
    }
    function shouldRestore() {
      try {
        if (sessionStorage.getItem(FLAG) !== '1') return false;
        const nav = performance.getEntriesByType('navigation')[0];
        return !!nav && nav.type === 'reload';
      } catch (e) {
        return false;
      }
    }

    // Any link click inside the sidebar (other than our own item) closes the
    // overlay, including "For you" when the URL path doesn't change.
    function onDocClick(e) {
      if (!isOpen()) return;
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('#' + BTN_ID) || t.closest('#' + OVERLAY_ID)) return;
      if (!t.closest('a')) return;
      const box = findSidebarBox();
      if (box && e.clientX <= box.right && e.clientY >= box.top) closeOverlay();
    }

    function closeOverlay() {
      setOpenFlag(false);
      if (applyLook) applyLook(false);
      undimOthers();
      if (overlay) overlay.style.display = 'none';
      loadSeq++;
      if (location.hash === HASH) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    }

    function isOpen() {
      return !!overlay && overlay.style.display !== 'none';
    }

    function setState(text, isError) {
      body.textContent = '';
      body.appendChild(el('div', 'upnext-state' + (isError ? ' upnext-error' : ''), text));
    }

    let lastData = null;
    let sortState = { col: 'priority', dir: 'desc' }; // matches the JQL order (highest first)
    const CAT_ORDER = { new: 0, indeterminate: 1, done: 2 };
    const COLUMNS = [
      { label: 'Key' },
      { label: 'Summary' },
      { label: 'Priority', col: 'priority' },
      { label: 'Status', col: 'status' },
      { label: 'Remaining', col: 'remaining' },
      { label: 'Logged', col: 'logged' },
      { label: 'Last comment' },
    ];

    function toggleSort(col) {
      sortState = sortState.col === col
        ? { col: col, dir: sortState.dir === 'asc' ? 'desc' : 'asc' }
        : { col: col, dir: 'asc' };
      if (lastData) renderTable(lastData.issues, lastData.comments, col);
    }

    function renderTable(issues, comments, focusCol) {
      lastData = { issues: issues, comments: comments };
      body.textContent = '';
      const table = el('table', 'upnext-table');
      const thead = el('thead');
      const hr = el('tr');
      COLUMNS.forEach((c) => {
        const th = el('th');
        if (c.col) {
          const active = sortState.col === c.col;
          th.setAttribute('aria-sort', active ? (sortState.dir === 'asc' ? 'ascending' : 'descending') : 'none');
          const btn = el('button', 'upnext-sort' + (active ? ' upnext-sort-active' : ''));
          btn.setAttribute('type', 'button');
          btn.setAttribute('data-col', c.col);
          btn.setAttribute('title', 'Sort by ' + c.label.toLowerCase() + ' (low to high / high to low)');
          btn.appendChild(el('span', '', c.label));
          const arrow = el('span', 'upnext-sort-arrow', active ? (sortState.dir === 'asc' ? '▲' : '▼') : '↕');
          arrow.setAttribute('aria-hidden', 'true');
          btn.appendChild(arrow);
          btn.addEventListener('click', () => toggleSort(c.col));
          th.appendChild(btn);
        } else {
          th.textContent = c.label;
        }
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      table.appendChild(thead);

      // Issues arrive ORDER BY priority DESC, so first-seen priority name = highest.
      const rank = new Map();
      issues.forEach((issue) => {
        const n = issue.fields && issue.fields.priority && issue.fields.priority.name;
        if (n && !rank.has(n)) rank.set(n, rank.size);
      });
      const rows = issues.map((issue, idx) => {
        const f = issue.fields || {};
        const pn = f.priority && f.priority.name;
        const key = (f.status && f.status.statusCategory && f.status.statusCategory.key) || 'new';
        return {
          idx: idx,
          prio: pn ? rank.size - rank.get(pn) : 0,
          cat: CAT_ORDER[key] !== undefined ? CAT_ORDER[key] : 0,
          statusName: (f.status && f.status.name) || '',
          rem: f.timeestimate,
          log: f.timespent,
        };
      });
      const sorted = sortRows(rows, sortState.col, sortState.dir);

      function timeCell(secs) {
        return el('td', 'upnext-num', fmtSeconds(secs));
      }

      const tbody = el('tbody');
      let sumRem = 0;
      let sumLog = 0;
      sorted.forEach((row) => {
        const i = row.idx;
        const issue = issues[i];
        const f = issue.fields || {};
        const tr = el('tr');

        const tdKey = el('td');
        const a = el('a', '', issue.key);
        a.setAttribute('href', '/browse/' + encodeURIComponent(issue.key));
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        tdKey.appendChild(a);
        tr.appendChild(tdKey);

        tr.appendChild(el('td', '', f.summary || ''));

        const tdP = el('td');
        const prio = el('span', 'upnext-prio');
        if (f.priority) {
          const url = f.priority.iconUrl;
          if (typeof url === 'string' && url.indexOf('https://') === 0) {
            const img = el('img');
            img.setAttribute('src', url);
            img.setAttribute('alt', '');
            prio.appendChild(img);
          }
          prio.appendChild(el('span', '', f.priority.name || ''));
        } else {
          prio.appendChild(el('span', '', '—'));
        }
        tdP.appendChild(prio);
        tr.appendChild(tdP);

        const tdS = el('td');
        if (f.status && f.status.name) {
          const cat = (f.status.statusCategory && f.status.statusCategory.key) || 'new';
          tdS.appendChild(el('span', 'upnext-lozenge upnext-lozenge-' + String(cat).replace(/[^a-z-]/g, ''), f.status.name));
        }
        tr.appendChild(tdS);
        tr.appendChild(timeCell(f.timeestimate));
        tr.appendChild(timeCell(f.timespent));
        if (typeof f.timeestimate === 'number') sumRem += f.timeestimate;
        if (typeof f.timespent === 'number') sumLog += f.timespent;

        const tdC = el('td');
        const c = comments[i];
        if (!c || c.failed || c.none) {
          tdC.textContent = '—';
        } else {
          let when = '';
          if (c.created) {
            const d = new Date(c.created);
            when = isNaN(d.getTime()) ? '' : d.toLocaleString();
          }
          tdC.appendChild(el('div', 'upnext-comment-meta', [c.author, when].filter(Boolean).join(' · ')));
          tdC.appendChild(el('div', '', truncate(c.text, 200)));
        }
        tr.appendChild(tdC);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);

      const tfoot = el('tfoot');
      const fr = el('tr', 'upnext-total');
      fr.appendChild(el('td', '', 'Total'));
      fr.appendChild(el('td'));
      fr.appendChild(el('td'));
      fr.appendChild(el('td'));
      fr.appendChild(el('td', 'upnext-num', fmtSeconds(sumRem)));
      fr.appendChild(el('td', 'upnext-num', fmtSeconds(sumLog)));
      fr.appendChild(el('td'));
      tfoot.appendChild(fr);
      table.appendChild(tfoot);
      body.appendChild(table);
      if (focusCol) {
        const b = table.querySelector('button[data-col="' + focusCol + '"]');
        if (b) b.focus();
      }
    }

    async function load() {
      const seq = ++loadSeq;
      metaEl.textContent = '';
      setState('Loading…', false);
      try {
        const issues = await fetchIssues(seq);
        if (seq !== loadSeq) return;
        if (!issues.length) {
          metaEl.textContent = 'Updated ' + nowStr() + ' · 0 issues';
          setState('Nothing assigned to you', false);
          return;
        }
        const comments = await fetchComments(issues, 5, seq);
        if (seq !== loadSeq) return;
        renderTable(issues, comments);
        metaEl.textContent = 'Updated ' + nowStr() + ' · ' + issues.length +
          (issues.length === 1 ? ' issue' : ' issues');
      } catch (e) {
        if (seq !== loadSeq) return;
        if (e instanceof HttpError) {
          if (e.status === 401 || e.status === 403) {
            setState('Not logged in to Jira / no permission', true);
          } else {
            setState('Failed to load (HTTP ' + e.status + ')', true);
          }
        } else {
          setState('Failed to load (' + (e && e.message ? e.message : 'network error') + ')', true);
        }
      }
    }

    // ---------- Nav button ----------

    const NAV_SELECTORS = [
      '[data-testid="atlassian-navigation--primary-navigation"]',
      '[data-testid*="primary-navigation"]',
      'nav',
    ];

    function findNav() {
      for (const sel of NAV_SELECTORS) {
        const n = document.querySelector(sel);
        if (n) return n;
      }
      return null;
    }

    function makeButton(floating) {
      const b = el('button', 'upnext-btn' + (floating ? ' upnext-float' : ''), 'Up Next');
      b.id = BTN_ID;
      b.setAttribute('type', 'button');
      b.addEventListener('click', openOverlay);
      return b;
    }

    let navFound = false;
    let floatingMode = false;
    let placement = null;
    let applyLook = null;

    function setPlacement(mode) {
      if (placement === mode) return;
      placement = mode;
      console.log('[Up Next] launcher placed:', mode);
    }

    // ---------- Sidebar launcher ----------

    const SIDEBAR_LABEL = 'For you';
    const SVG_NS = 'http://www.w3.org/2000/svg';

    function rowOf(a) {
      return a.closest('[role="listitem"], li') ||
        (a.parentElement && a.parentElement.parentElement) || a;
    }

    function findSidebarItem() {
      const cands = document.querySelectorAll('a, button, [role="link"], [role="menuitem"]');
      let fallback = null;
      for (const c of cands) {
        if (c.id === BTN_ID || (c.closest && c.closest('#' + BTN_ID))) continue;
        if ((c.textContent || '').trim() !== SIDEBAR_LABEL) continue;
        const r = c.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return rowOf(c);
        if (!fallback) fallback = c;
      }
      return fallback ? rowOf(fallback) : null;
    }

    function makeIcon() {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('width', '20');
      svg.setAttribute('height', '20');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'currentColor');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M6 5l9 7-9 7V5z');
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', '17');
      rect.setAttribute('y', '5');
      rect.setAttribute('width', '2.5');
      rect.setAttribute('height', '14');
      rect.setAttribute('rx', '1');
      svg.appendChild(path);
      svg.appendChild(rect);
      return svg;
    }

    function makeGlyphInto(svg) {
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M3 2.5l8 5.5-8 5.5V2.5z');
      path.setAttribute('fill', 'currentColor');
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', '12.5');
      rect.setAttribute('y', '2.5');
      rect.setAttribute('width', '2');
      rect.setAttribute('height', '11');
      rect.setAttribute('rx', '1');
      rect.setAttribute('fill', 'currentColor');
      svg.appendChild(path);
      svg.appendChild(rect);
    }

    function classTokens(n) {
      return (n.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    }

    function isUnselectedCandidate(r, selectedRow) {
      if (!r || r === selectedRow || r.id === BTN_ID) return false;
      const c = r.firstElementChild;
      if (!c || c.getAttribute('data-selected') === 'true') return false;
      return !!r.querySelector('button, a');
    }

    function groupSet(n) {
      return new Set(classTokens(n).filter((t) => t.charAt(0) === '_' && t.length >= 11)
        .map((t) => t.slice(0, 7)));
    }

    // Pick the unselected row whose container looks most like the selected one
    // (shares most atomic-class groups). Rows of a different kind (section
    // headers, footer items) would wreck the layout when remapped.
    function findUnselectedRow(selectedRow) {
      const selGroups = groupSet(selectedRow.firstElementChild);
      if (!selGroups.size) return null;
      let best = null;
      let bestScore = 0;
      document.querySelectorAll('[role="listitem"]').forEach((r) => {
        if (!isUnselectedCandidate(r, selectedRow)) return;
        const g = groupSet(r.firstElementChild);
        let shared = 0;
        selGroups.forEach((x) => { if (g.has(x)) shared++; });
        const score = shared / selGroups.size;
        if (score > bestScore) { bestScore = score; best = r; }
      });
      return bestScore >= 0.8 ? best : null;
    }

    function labelSpanOf(root) {
      return Array.from(root.querySelectorAll('span')).find(
        (s) => s.children.length === 0 && (s.textContent || '').trim() !== ''
      ) || null;
    }

    function remapEl(target, ref, removeSelectedOnly) {
      if (!target || !ref) return;
      target.setAttribute('class',
        remapClasses(classTokens(target), classTokens(ref), removeSelectedOnly).join(' '));
    }

    function unselectClone(clone, unselRow, labelEl) {
      remapEl(clone.firstElementChild, unselRow.firstElementChild, true);
      const cEl = clone.querySelector('a') || clone.querySelector('button');
      const uEl = unselRow.querySelector('button') || unselRow.querySelector('a');
      remapEl(cEl, uEl, false);
      remapEl(labelEl, labelSpanOf(unselRow), false);
      if (cEl && cEl.tagName === 'A' && uEl) {
        const uHas = Array.from(uEl.children).some(
          (k) => k.tagName === 'DIV' && k.getAttribute('aria-hidden') === 'true');
        if (!uHas) {
          Array.from(cEl.children).forEach((k) => {
            if (k.tagName === 'DIV' && k.getAttribute('aria-hidden') === 'true' &&
                k.children.length === 0 && (k.textContent || '').trim() === '') {
              k.remove();
            }
          });
        }
      }
    }

    function isBar(n) {
      return !!n && n.tagName === 'DIV' && n.getAttribute('aria-hidden') === 'true' &&
        n.children.length === 0 && (n.textContent || '').trim() === '';
    }

    function findSelectedRow(likeRow) {
      const want = groupSet(likeRow.firstElementChild);
      let best = null;
      let bestScore = 0;
      document.querySelectorAll('[role="listitem"]').forEach((r) => {
        const c = r.firstElementChild;
        if (!c || r.id === BTN_ID || c.getAttribute('data-selected') !== 'true') return;
        const g = groupSet(c);
        let shared = 0;
        want.forEach((x) => { if (g.has(x)) shared++; });
        const score = want.size ? shared / want.size : 0;
        if (score > bestScore) { bestScore = score; best = r; }
      });
      return bestScore >= 0.8 ? best : null;
    }

    // Builds the selected / unselected class sets for the clone so the item can
    // look selected while its overlay is open. Returns { setLook(on) }.
    function captureLooks(clone, item, labelEl, wasSelected) {
      const els = { c: clone.firstElementChild, a: clone.querySelector('a'), l: labelEl };
      const snap = () => ({
        c: els.c ? els.c.getAttribute('class') || '' : '',
        a: els.a ? els.a.getAttribute('class') || '' : '',
        l: els.l ? els.l.getAttribute('class') || '' : '',
      });
      const orig = snap();
      const bar = els.a && isBar(els.a.firstElementChild) ? els.a.firstElementChild.cloneNode(false) : null;
      let sel = null;
      let unsel = null;
      let selHasBar = false;
      let unselHasBar = false;
      if (wasSelected) {
        const unselRow = findUnselectedRow(item);
        if (unselRow) {
          unselectClone(clone, unselRow, els.l);
          unsel = snap();
          unselHasBar = !!els.a && isBar(els.a.firstElementChild);
          sel = orig;
          selHasBar = !!bar;
        }
      } else {
        unsel = orig;
        unselHasBar = !!bar;
        const selRow = findSelectedRow(item);
        if (selRow) {
          const refLink = selRow.querySelector('a') || selRow.querySelector('button');
          const refLabel = labelSpanOf(selRow);
          const tokens = (n) => (n ? classTokens(n) : []);
          sel = {
            c: classTokens(selRow.firstElementChild).join(' '),
            a: remapClasses(tokens(els.a), tokens(refLink), false).join(' '),
            l: remapClasses(tokens(els.l), tokens(refLabel), false).join(' '),
          };
          const refBar = refLink && isBar(refLink.firstElementChild) ? refLink.firstElementChild : null;
          if (refBar && !bar) {
            selHasBar = true;
            const b = refBar.cloneNode(false);
            Object.defineProperty(sel, 'bar', { value: b, enumerable: false });
          }
          if (bar) selHasBar = true;
        }
      }
      function setLook(on) {
        const L = on ? sel : unsel;
        if (!L) return;
        if (els.c) els.c.setAttribute('class', L.c);
        if (els.a) els.a.setAttribute('class', L.a);
        if (els.l) els.l.setAttribute('class', L.l);
        if (els.a) {
          const has = isBar(els.a.firstElementChild);
          const want = on ? selHasBar : unselHasBar;
          if (want && !has) {
            const b = bar ? bar.cloneNode(false) : (sel && sel.bar ? sel.bar.cloneNode(false) : null);
            if (b) els.a.insertBefore(b, els.a.firstChild);
          } else if (!want && has) {
            els.a.removeChild(els.a.firstElementChild);
          }
        }
      }
      setLook(false);
      return { setLook };
    }

    // While the overlay is open, give Jira's own selected row (e.g. "For you")
    // the unselected look so only Up Next appears selected. DOM nodes are never
    // removed (React owns them): the bar is hidden and classes are swapped back
    // on close.
    const dimmed = new Map();

    function dimOthers() {
      document.querySelectorAll('[role="listitem"]').forEach((r) => {
        const c = r.firstElementChild;
        if (!c || r.id === BTN_ID || c.getAttribute('data-selected') !== 'true') return;
        const prev = dimmed.get(r);
        if (prev && c.getAttribute('class') === prev.dimC) return;
        const ref = findUnselectedRow(r);
        if (!ref) return;
        const link = r.querySelector('a') || r.querySelector('button');
        const label = labelSpanOf(r);
        const cls = (n) => (n ? n.getAttribute('class') || '' : '');
        const orig = { c: cls(c), a: cls(link), l: cls(label) };
        remapEl(c, ref.firstElementChild, true);
        remapEl(link, ref.querySelector('button') || ref.querySelector('a'), false);
        remapEl(label, labelSpanOf(ref), false);
        const bar = link && isBar(link.firstElementChild) ? link.firstElementChild : null;
        if (bar) bar.style.display = 'none';
        dimmed.set(r, { orig, dimC: cls(c), link, label, bar });
      });
    }

    function undimOthers() {
      dimmed.forEach((st, r) => {
        const c = r.firstElementChild;
        if (c && c.getAttribute('class') === st.dimC) {
          c.setAttribute('class', st.orig.c);
          if (st.link) st.link.setAttribute('class', st.orig.a);
          if (st.label) st.label.setAttribute('class', st.orig.l);
        }
        if (st.bar) st.bar.style.display = '';
      });
      dimmed.clear();
    }

    function buildSidebarClone(row) {
      const item = row;
      const wasSelected =
        (item.firstElementChild && item.firstElementChild.getAttribute('data-selected') === 'true') ||
        !!item.querySelector('a[aria-current="page"]');
      const clone = item.cloneNode(true);
      const all = [clone].concat(Array.from(clone.querySelectorAll('*')));
      all.forEach((n) => {
        ['id', 'data-testid', 'aria-current', 'aria-selected', 'data-selected',
          'data-drop-target-for-element', 'draggable', 'data-is-router-link']
          .forEach((a) => n.removeAttribute(a));
        ['title', 'aria-label'].forEach((attr) => {
          const v = n.getAttribute(attr);
          if (v && v.indexOf(SIDEBAR_LABEL) !== -1) n.setAttribute(attr, 'Up Next');
        });
      });
      clone.id = BTN_ID;

      let textParent = null;
      const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach((t) => {
        if (t.nodeValue.trim() === SIDEBAR_LABEL) {
          t.nodeValue = 'Up Next';
          if (!textParent) textParent = t.parentNode;
        }
      });

      const labelEl = textParent && textParent.nodeType === 1 ? textParent : null;
      const looks = captureLooks(clone, item, labelEl, wasSelected);

      // The row's own icon lives in the absolutely positioned wrapper (viewBox
      // "-4 -4 24 24"); prefer that one over any earlier svg (e.g. a drag handle).
      const svgs = Array.from(clone.querySelectorAll('svg'));
      const oldSvg = svgs.find((v) => /^-4\b/.test(v.getAttribute('viewBox') || '')) ||
        svgs[svgs.length - 1] || null;
      if (oldSvg) {
        makeGlyphInto(oldSvg);
      } else {
        const host = textParent && textParent.nodeType === 1 && textParent.parentNode
          ? textParent.parentNode : (textParent || clone);
        host.insertBefore(makeIcon(), host.firstChild);
      }

      const handler = function (e) {
        e.preventDefault();
        e.stopPropagation();
        openOverlay();
      };
      all.forEach((n) => {
        if (n.hasAttribute('href')) n.removeAttribute('href');
        if (n.tagName === 'A') n.setAttribute('href', '#upnext');
      });
      clone.addEventListener('click', handler, true);
      clone.querySelectorAll('a, button').forEach((n) => n.addEventListener('click', handler, true));
      return { clone, item, setLook: looks.setLook };
    }

    function trySidebar() {
      const src = findSidebarItem();
      if (!src) return false;
      const built = buildSidebarClone(src);
      const item = built.item;
      if (!item.parentNode) return false;
      document.querySelectorAll('#' + BTN_ID).forEach((n) => {
        n.remove();
      });
      item.parentNode.insertBefore(built.clone, item);
      applyLook = built.setLook;
      applyLook(isOpen());
      setPlacement('sidebar');
      return true;
    }

    function ensureButton() {
      const existing = document.getElementById(BTN_ID);
      const connected = existing && document.contains(existing);
      if (connected && placement === 'sidebar') return;
      if (trySidebar()) return;
      if (connected && (!navFound || !existing.classList.contains('upnext-float'))) return;
      const nav = findNav();
      if (nav) {
        navFound = true;
        floatingMode = false;
        if (existing) existing.remove();
        const btn = makeButton(false);
        const ul = nav.querySelector('ul');
        if (ul) {
          const li = document.createElement('li');
          li.appendChild(btn);
          ul.appendChild(li);
        } else {
          nav.appendChild(btn);
        }
        setPlacement('nav');
      } else if (floatingMode && !navFound && !existing) {
        document.body.appendChild(makeButton(true));
        setPlacement('floating');
      }
    }

    function debounce(fn, ms) {
      let t = null;
      return function () {
        clearTimeout(t);
        t = setTimeout(fn, ms);
      };
    }

    function onHash() {
      if (location.hash === HASH) {
        if (!isOpen()) openOverlay();
      } else if (isOpen()) {
        closeOverlay();
      }
    }

    function init() {
      addStyle(CSS);
      ensureButton();
      const onMutation = debounce(function () {
        ensureButton();
        if (isOpen()) {
          checkNavigated();
          positionOverlay();
          dimOthers();
        }
      }, 250);
      new MutationObserver(onMutation).observe(document.body, {
        childList: true,
        subtree: true,
      });
      window.addEventListener('resize', function () {
        if (isOpen()) positionOverlay();
      });
      // Sidebar collapse/expand changes width without any DOM mutation.
      setInterval(function () {
        if (isOpen()) {
          positionOverlay();
          dimOthers();
        }
      }, 500);
      setTimeout(function () {
        if (!navFound && placement !== 'sidebar') {
          floatingMode = true;
          ensureButton();
        }
      }, 3000);
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' || e.defaultPrevented || !isOpen()) return;
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        closeOverlay();
      });
      window.addEventListener('hashchange', onHash);
      window.addEventListener('popstate', onHash);
      document.addEventListener('click', onDocClick, true);
      if (location.hash === HASH || shouldRestore()) openOverlay();
    }

    init();
  })();
}
