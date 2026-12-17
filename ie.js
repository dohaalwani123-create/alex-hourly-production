/* Alex Apparels · IE view
   ---------------------------------------------------------------------------
   One account sees the production of every hall and line: everyone's hourly
   reports, filtered by hall, line, person and date, with totals.

   It is read-only on purpose. The server rules only let an account write
   records it owns, so the IE account can look at everyone's work and cannot
   change a single cell of it.

   Which account is the IE one: the member document carrying role 'admin'.
   That field can only be written from the Firebase console, never from a
   phone, so no one can make themselves an admin. */
(function () {
  'use strict';

  var built = null;
  function emptyState() {
    return { rows: [], sheets: 0, at: null, error: '', people: Object.create(null), roster: [],
      view: 'people', loading: false, fromCache: false, pendingPerson: '' };
  }
  var state = emptyState();
  var adminUid = '', checkingUid = '', refreshJob = null;

  /* Only the visible people-list summary is cached; no report or sheet contents. */
  function cacheKey(uid) { return 'alexIEPeople_v1:' + uid; }
  function loadRoster(uid) {
    try {
      var cached = JSON.parse(localStorage.getItem(cacheKey(uid)) || 'null');
      if (!cached || !Array.isArray(cached.rows) || !Number.isFinite(cached.at)) return;
      state.roster = cached.rows.filter(function (p) { return p && typeof p.id === 'string' && typeof p.name === 'string' && isTeamAccount(p, uid); });
      state.at = new Date(cached.at);
      state.fromCache = true;
    } catch (e) {}
  }
  function saveRoster(uid) {
    try { localStorage.setItem(cacheKey(uid), JSON.stringify({ at: state.at.getTime(), rows: state.roster })); } catch (e) {}
  }
  function activeAdminUid() {
    var st = window.Cloud && window.Cloud.status && window.Cloud.status();
    return st && st.signedIn && st.uid === adminUid ? adminUid : '';
  }
  var filters = { hall: '', style: '', person: '', date: '' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // These UIDs belonged to retired setup accounts, not the team roster.
  var retired = { 'CerBGRaod0ZrajqsgAh4MScnElO2': true, '7YvtuwtWkmdktFRSDJjPlim2tfe2': true };
  function isTeamAccount(member, uid) {
    return !!(member && member.id && member.id !== uid && !retired[member.id] && member.role !== 'admin' && String(member.name || '').trim());
  }

  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function cellTotal(v) {
    if (!Array.isArray(v)) return num(v);
    return v.reduce(function (sum, pair) {
      if (!Array.isArray(pair)) return sum;
      return sum + (pair[0] === '' || pair[0] == null ? 1 : num(pair[0])) * num(pair[1]);
    }, 0);
  }
  function cleanLabel(v) { return String(v == null ? '' : v).trim().replace(/\s+/g, ' '); }
  function styleKey(v) { return 's:' + cleanLabel(v).toLowerCase(); }

  function style() {
    if (document.getElementById('ieStyle')) return;
    var st = document.createElement('style');
    st.id = 'ieStyle';
    st.textContent = [
      '#ieOverlay{position:fixed;inset:0;z-index:8500;display:flex;flex-direction:column;background:#eef2f6;font-family:inherit;overflow:hidden}',
      '#ieOverlay .ie-top{display:flex;align-items:center;gap:10px;padding:12px 14px;background:#0f1720;color:#fff}',
      '#ieOverlay .ie-top b{font-size:14px;letter-spacing:.02em}',
      '#ieOverlay .ie-top small{display:block;font-size:11px;opacity:.65;margin-top:1px}',
      '#ieOverlay .ie-close{margin-left:auto;border:1px solid rgba(255,255,255,.3);background:transparent;color:#fff;border-radius:8px;padding:6px 10px;font:inherit;font-size:12px;cursor:pointer}',
      '#ieOverlay .ie-filters{display:flex;flex-wrap:wrap;gap:8px;padding:10px 14px;background:#fff;border-bottom:1px solid #dde3e9}',
      '#ieOverlay .ie-filters label{display:flex;flex-direction:column;gap:3px;font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#6b7a88}',
      '#ieOverlay .ie-filters select,#ieOverlay .ie-filters input{height:34px;min-width:120px;padding:0 8px;border:1px solid #cbd5dd;border-radius:8px;background:#fff;color:#0f1720;font:inherit;font-size:13px}',
      '#ieOverlay .ie-filters .ie-refresh{align-self:flex-end;height:34px;padding:0 12px;border:0;border-radius:8px;background:#1f5eff;color:#fff;font:inherit;font-size:12px;font-weight:700;cursor:pointer}',
      '#ieOverlay .ie-people{display:flex;flex-wrap:wrap;gap:6px;padding:10px 14px 2px;background:#fff;border-bottom:1px solid #e3e8ee}',
      '#ieOverlay .ie-chip{display:inline-flex;align-items:baseline;gap:5px;border:1px solid #cbd5dd;background:#f6f8fa;border-radius:999px;padding:6px 11px;font:inherit;font-size:12px;color:#0f1720;cursor:pointer}',
      '#ieOverlay .ie-chip:hover{border-color:#1f5eff}',
      '#ieOverlay .ie-chip.on{border-color:#1f5eff;background:#eaf0ff;color:#123a9e;font-weight:700}',
      '#ieOverlay .ie-chip i{font-style:normal;font-size:10.5px;color:#6b7a88}',
      '#ieOverlay .ie-day{background:#fff;border:1px solid #e3e8ee;border-radius:10px;margin:10px 0 0;overflow:hidden}',
      '#ieOverlay .ie-dayhead{display:flex;align-items:baseline;gap:8px;padding:8px 10px;background:#f6f8fa;border-bottom:1px solid #e9eef3}',
      '#ieOverlay .ie-dayhead b{font-size:12.5px;color:#0f1720}',
      '#ieOverlay .ie-dayhead span{font-size:11px;color:#6b7a88}',
      '#ieOverlay .ie-dayhead em{margin-left:auto;font-style:normal;font-size:11px;color:#0f1720;font-weight:700}',
      '#ieOverlay .ie-day table{font-size:12px}',
      '#ieOverlay .ie-day tfoot td{background:#fbfcfd}',
      '#ieOverlay .ie-person-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:10px;padding:12px 2px 2px}',
      '#ieOverlay .ie-person-head b{font-size:16px;color:#0f1720}',
      '#ieOverlay .ie-person-head span{font-size:12px;color:#6b7a88}',
      '#ieOverlay .ie-sec{margin:14px 0 4px;font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#6b7a88}',
      '#ieOverlay .ie-people-list{display:flex;flex-direction:column;gap:8px;padding:6px 0 16px}',
      '#ieOverlay .ie-person-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:#fff;border:1px solid #e3e8ee;border-radius:12px;padding:11px 12px;cursor:pointer;font:inherit}',
      '#ieOverlay .ie-person-row:hover{border-color:#1f5eff;box-shadow:0 2px 8px rgba(31,94,255,.08)}',
      '#ieOverlay .ie-person-row .nm{font-size:14px;font-weight:700;color:#0f1720;text-transform:none}',
      '#ieOverlay .ie-person-row .mt{display:block;font-size:11.5px;color:#6b7a88;margin-top:2px}',
      '#ieOverlay .ie-person-row .go{margin-left:auto;color:#8593a1;font-size:16px}',
      '#ieOverlay .ie-tools{display:flex;gap:6px;padding:8px 14px 0;background:#fff}',
      '#ieOverlay .ie-tools button{border:1px solid #cbd5dd;background:#f6f8fa;border-radius:8px;padding:6px 10px;font:inherit;font-size:12px;cursor:pointer;color:#0f1720}',
      '#ieOverlay .ie-tools button.on{border-color:#1f5eff;background:#eaf0ff;color:#123a9e;font-weight:700}',
      '#ieOverlay .ie-rep-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:#fff;border:1px solid #e3e8ee;border-radius:10px;padding:9px 11px;margin:6px 0;cursor:pointer;font:inherit}',
      '#ieOverlay .ie-rep-row:hover{border-color:#1f5eff}',
      '#ieOverlay .ie-rep-row b{font-size:12.5px;color:#0f1720}',
      '#ieOverlay .ie-rep-row span{font-size:11.5px;color:#6b7a88}',
      '#ieOverlay .ie-rep-row em{margin-left:auto;font-style:normal;font-size:12px;font-weight:700;color:#0f1720}',
      '#ieOverlay .ie-cards{display:flex;gap:8px;flex-wrap:wrap;padding:10px 14px 4px}',
      '#ieOverlay .ie-card{flex:1 1 120px;background:#fff;border:1px solid #e3e8ee;border-radius:10px;padding:8px 10px}',
      '#ieOverlay .ie-card small{display:block;font-size:10px;letter-spacing:.05em;text-transform:uppercase;color:#6b7a88}',
      '#ieOverlay .ie-card b{font-size:17px;color:#0f1720}',
      '#ieOverlay .ie-body{flex:1;overflow:auto;padding:8px 14px 20px}',
      '#ieOverlay table{border-collapse:collapse;width:100%;background:#fff;font-size:12px}',
      '#ieOverlay th,#ieOverlay td{border-bottom:1px solid #e9eef3;padding:7px 8px;text-align:left;white-space:nowrap}',
      '#ieOverlay th{position:sticky;top:0;background:#f6f8fa;font-size:10px;letter-spacing:.05em;text-transform:uppercase;color:#6b7a88}',
      '#ieOverlay td.n{text-align:right;font-variant-numeric:tabular-nums}',
      '#ieOverlay tfoot td{font-weight:700;background:#f6f8fa;border-top:2px solid #dde3e9}',
      '#ieOverlay .ie-empty{padding:24px 4px;color:#6b7a88;font-size:13px;line-height:1.5}',
      '#ieOverlay .ie-err{padding:10px 14px;background:#fdeaea;color:#8c2b20;font-size:12px;border-bottom:1px solid #f3c9c4}',
      '#ieOverlay .ie-note{padding:0 4px 8px;color:#6b7a88;font-size:11px}',
      '#ieOverlay .ie-style-table{overflow-x:auto}#ieOverlay .ie-style-table th.n{text-align:right}#ieOverlay .ie-unassigned{color:#627083}',
      '.ie-btn{margin-left:8px;display:inline-flex;flex-direction:column;align-items:flex-start;gap:1px;max-width:112px;padding:5px 9px;border:1px solid rgba(255,255,255,.22);border-radius:9px;background:transparent;color:#fff;font:inherit;cursor:pointer}',
      '.ie-btn b{font-size:11px;font-weight:700}',
      '.ie-btn span{font-size:9.5px;opacity:.65;letter-spacing:.04em;text-transform:uppercase}',
      '.ie-btn:hover{border-color:rgba(255,255,255,.5)}'
    ].join('');
    document.head.appendChild(st);
  }

  /* ---------------- turning the account's records into rows ---------------- */
  function shape(docs, accounts) {
    var rows = [], sheets = 0;
    (docs || []).forEach(function (d) {
      if (!d) return;
      if (d.kind === 'sheet') { sheets++; return; }
      if (d.kind !== 'report' || !d.payload) return;
      var p = d.payload;
      var list = Array.isArray(p.rows) ? p.rows : [];
      var person = accounts && accounts[d.owner] ? accounts[d.owner].name : (String(d.by || '').trim() || String(p.name || '').trim());
      list.forEach(function (row) {
        if (!row) return;
        var v = row.v || {};
        var produced = 0, hours = 0;
        Object.keys(v).forEach(function (k) {
          var raw = v[k];
          if (raw === '' || raw == null) return;   /* an empty cell is not an hour */
          if (Array.isArray(raw) && !raw.length) return;
          produced += cellTotal(raw); hours++;
        });
        if (!hours) return;
        rows.push({
          date: String(p.date || ''),
          hall: cleanLabel(p.hall),
          style: cleanLabel(p.pg) || cleanLabel(row.pg),
          reportLine: cleanLabel(p.line),
          person: person,
          line: String(row.line || row.stage || ''),
          worker: String(row.worker || ''),
          hours: hours,
          target: num(row.target),
          produced: produced
        });
      });
    });
    rows.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      if (a.hall !== b.hall) return a.hall < b.hall ? -1 : 1;
      if (a.person !== b.person) return a.person < b.person ? -1 : 1;
      return a.line < b.line ? -1 : (a.line > b.line ? 1 : 0);
    });
    return { rows: rows, sheets: sheets };
  }

  function peopleMap(members, docs) {
    var map = Object.create(null);
    members.forEach(function (m) {
      map[m.id] = { name: m.name, reports: [], sheets: [], halls: Object.create(null), last: '' };
    });
    (docs || []).forEach(function (d) {
      if (!d || !d.payload || !map[d.owner]) return;
      var p = map[d.owner];
      if (d.kind === 'report') {
        p.reports.push(d);
        if (d.payload.date && d.payload.date > p.last) p.last = d.payload.date;
        if (d.payload.hall) p.halls[d.payload.hall] = 1;
      } else if (d.kind === 'sheet') {
        p.sheets.push(d);
        if (d.payload.month && d.payload.month > p.last) p.last = d.payload.month;
        if (d.payload.line) p.halls[d.payload.line] = 1;
      }
    });
    return map;
  }

  function uniq(rows, key) {
    var seen = {}, out = [];
    rows.forEach(function (r) {
      var v = r[key];
      if (v && !seen[v]) { seen[v] = 1; out.push(v); }
    });
    out.sort(function (a, b) { return a < b ? -1 : 1; });
    return out;
  }

  function matching() {
    return state.rows.filter(function (r) {
      if (filters.hall && r.hall !== filters.hall) return false;
      if (filters.style) {
        var bits = String(filters.style).split('|');
        if (styleKey(r.style) !== bits[0]) return false;
        if (bits.length > 1 && styleKey(r.hall) !== bits[1]) return false;
        if (bits.length > 2 && styleKey(r.reportLine) !== bits[2]) return false;
      }
      if (filters.date && r.date !== filters.date) return false;
      return true;
    });
  }

  function fmt(n) {
    var r = Math.round(n * 10) / 10;
    return (r % 1 === 0 ? String(r) : r.toFixed(1));
  }

  /* ---------------- the screen ---------------- */
  function optionList(values, all, current) {
    var out = '<option value="">' + esc(all) + '</option>';
    values.forEach(function (v) {
      out += '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
    });
    return out;
  }

  function sumProd(list) {
    var t = 0;
    list.forEach(function (r) { t += r.produced; });
    return t;
  }

  function sumExp(list) {
    var t = 0;
    list.forEach(function (r) { t += r.target * r.hours; });
    return t;
  }

  function effText(prod, exp) {
    return exp ? (Math.round(prod / exp * 1000) / 10) + '%' : '—';
  }

  function styleOptions(rows) {
    var seen = Object.create(null);
    /* two lines can run the same style, so one option is one style on one line */
    rows.forEach(function (r) {
      var k = styleKey(r.style) + '|' + styleKey(r.hall) + '|' + styleKey(r.reportLine);
      if (!(k in seen)) seen[k] = { style: r.style || 'No style entered', hall: r.hall || '', reportLine: r.reportLine || '' };
    });
    var keys = Object.keys(seen).sort(function (a, b) {
      return seen[a].style.localeCompare(seen[b].style, 'en', { numeric: true }) ||
        seen[a].hall.localeCompare(seen[b].hall, 'en', { numeric: true });
    });
    if (filters.style && !(filters.style in seen)) filters.style = '';
    return '<option value="">All styles</option>' + keys.map(function (k) {
      var label = seen[k].style + (seen[k].reportLine ? ' \u00b7 Line ' + seen[k].reportLine : '') + (seen[k].hall ? ' \u00b7 ' + seen[k].hall : '');
      return '<option value="' + esc(k) + '"' + (filters.style === k ? ' selected' : '') + '>' + esc(label) + '</option>';
    }).join('');
  }

  function styleTotals(rows) {
    var groups = Object.create(null);
    rows.forEach(function (r) {
      var key = JSON.stringify([r.date, r.hall.toLowerCase(), styleKey(r.style), String(r.reportLine || '').toLowerCase()]);
      var entry = groups[key] || (groups[key] = { date: r.date, hall: r.hall, style: r.style, reportLine: r.reportLine || '', produced: 0 });
      entry.produced += r.produced;
    });
    return Object.values(groups).sort(function (a, b) {
      return b.date.localeCompare(a.date) || a.hall.localeCompare(b.hall) || a.style.localeCompare(b.style, 'en', { numeric: true });
    });
  }

  function dailyStyleTable(groups) {
    var number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
    return '<div class="ie-day ie-style-table"><table aria-label="Daily style totals"><thead><tr>' +
      '<th scope="col">Date</th><th scope="col">Hall</th><th scope="col">Style</th><th scope="col" class="n">Total production</th>' +
      '</tr></thead><tbody>' + groups.map(function (g) {
        return '<tr><td>' + esc(g.date || 'No date') + '</td><td>' + esc(g.hall || 'No hall') + '</td><td>' +
          (g.style ? '<b>' + esc(g.style) + '</b>' : '<span class="ie-unassigned">No style entered</span>') +
          (g.reportLine ? ' <span class="ie-unassigned">· Line ' + esc(g.reportLine) + '</span>' : '') + '</td><td class="n"><b>' + number.format(g.produced) + '</b></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="ie-note">Totals combine the synced Hourly entries for each style, date and hall.</p>';
  }

  function rowsTable(list, withDate, withHall) {
    var html = '<table><thead><tr>' +
      (withDate ? '<th>Date</th><th>Hall</th><th>Person</th>' : '') +
      (!withDate && withHall ? '<th>Hall</th>' : '') +
      '<th>Line</th><th>Worker</th><th>Hours</th><th>Target/h</th><th>Produced</th><th>Eff</th>' +
      '</tr></thead><tbody>';
    list.forEach(function (r) {
      html += '<tr>' +
        (withDate ? '<td>' + esc(r.date) + '</td><td>' + esc(r.hall) + '</td><td>' + esc(r.person || '—') + '</td>' : '') +
        (!withDate && withHall ? '<td>' + esc(r.hall || '—') + '</td>' : '') +
        '<td>' + esc(r.line || '—') + '</td>' +
        '<td>' + esc(r.worker || '—') + '</td>' +
        '<td class="n">' + r.hours + '</td>' +
        '<td class="n">' + (r.target ? fmt(r.target) : '—') + '</td>' +
        '<td class="n">' + fmt(r.produced) + '</td>' +
        '<td class="n">' + effText(r.produced, r.target * r.hours) + '</td>' +
        '</tr>';
    });
    var prod = sumProd(list), exp = sumExp(list);
    html += '</tbody><tfoot><tr>' +
      '<td colspan="' + ((withDate ? 5 : 2) + (!withDate && withHall ? 1 : 0)) + '">' + list.length + (list.length === 1 ? ' row' : ' rows') + '</td>' +
      '<td class="n"></td><td class="n"></td>' +
      '<td class="n">' + fmt(prod) + '</td>' +
      '<td class="n">' + effText(prod, exp) + '</td>' +
      '</tr></tfoot></table>';
    return html;
  }

  function peopleListHtml() {
    if (!state.roster.length) {
      var msg = state.loading ? 'Loading the people list…' : state.error ? 'No list to show yet. Tap Retry.' : 'No team accounts in the list.';
      if (state.loading && state.at && !state.fromCache) msg = 'No team accounts in the list.';
      return '<div class="ie-directory"><div class="ie-empty" role="status">' + esc(msg) + '</div></div>';
    }
    return '<section class="ie-directory" aria-label="Team directory">' +
      '<div class="ie-directory-head"><div><h2>Team directory</h2><p>Choose a name to view their reports.</p></div>' +
      '<span class="ie-count">' + state.roster.length + (state.roster.length === 1 ? ' person' : ' people') + '</span></div>' +
      '<div class="ie-people-list">' + state.roster.map(function (p) {
        var reports = Number(p.reports) || 0, sheets = Number(p.sheets) || 0;
        var first = Array.from(cleanLabel(p.name))[0] || '?';
        var tone = first.codePointAt(0) % 4;
        var reportLabel = p.pending ? 'Checking reports…' : reports + (reports === 1 ? ' report' : ' reports');
        var dates = p.pending ? '' : (p.last ? 'Last: ' + p.last : 'No date');
        var sub = dates + (p.halls ? (dates ? ' · ' : '') + p.halls : '');
        return '<button type="button" class="ie-person-row" data-who="' + esc(p.id) + '">' +
          '<span class="ie-initial" data-tone="' + tone + '" aria-hidden="true">' + esc(first.toLocaleUpperCase()) + '</span>' +
          '<span class="ie-row-main"><span class="ie-row-title"><span class="nm" dir="auto">' + esc(p.name) + '</span>' +
          '<span class="ie-chip-count' + (reports && !p.pending ? ' has-reports' : '') + '">' + esc(reportLabel) + '</span>' +
          (sheets ? '<span class="ie-chip-count has-sheets">' + sheets + (sheets === 1 ? ' worker sheet' : ' worker sheets') + '</span>' : '') + '</span>' +
          (sub ? '<span class="mt" dir="auto">' + esc(sub) + '</span>' : '') + '</span>' +
          '<span class="go" aria-hidden="true"><svg viewBox="0 0 16 16" width="16" height="16" fill="none"><path d="m6 4 4 4-4 4" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg></span></button>';
      }).join('') + '</div></section>';
  }

  function sheetHtml(sd, person) {
    var p = sd.payload || {};
    var workers = Array.isArray(p.workers) ? p.workers : [];
    var rows = '';
    var any = false;
    workers.forEach(function (w) {
      var sh = (p.sheets && p.sheets[w.id]) || {};
      var hours = sh.hours || {};
      var ops = sh.ops || {};
      var days = Object.keys(hours).sort(function (a, b) { return Number(a) - Number(b); });
      if (!w.name && !days.length) return;
      any = true;
      var dayBits = days.map(function (d) {
        var h = hours[d];
        var o = String(ops[d] || '').trim();
        return '<span class="ie-daybit">' + esc(d) + (h ? ' · ' + esc(String(h)) + 'h' : '') + (o ? ' · ' + esc(o) : '') + '</span>';
      }).join('');
      rows += '<tr><td>' + esc(w.name || '—') + '</td><td>' + esc(w.stage || '—') + '</td>' +
        '<td class="n">' + esc(String(w.id || '').replace(/^w/, '')) + '</td>' +
        '<td>' + (dayBits || '<span class="ie-daybit">no days</span>') + '</td></tr>';
    });
    var head = '<div class="ie-day"><div class="ie-dayhead"><b>Worker sheet · ' + esc(p.month || '') + '</b>' +
      '<span>' + esc(p.line || 'no line') + (p.pg ? ' · Style ' + esc(p.pg) : '') + '</span></div>';
    if (!any) return head + '<div class="ie-empty" style="padding:14px">This sheet has no worker entries yet.</div></div>';
    return head + '<table><thead><tr><th>Worker</th><th>Line</th><th>No</th><th>Days entered</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function personPage(name) {
    var p = state.people[name];
    if (!p) return '<div class="ie-empty">That person has no records now.</div>';
    var rows = state.rows.filter(function (r) { return r.person === name; });
    var prod = sumProd(rows), exp = sumExp(rows);
    var html = '<div class="ie-person-head"><b>' + esc(name) + '</b><span>' +
      p.reports.length + (p.reports.length === 1 ? ' report' : ' reports') + ' · produced ' + fmt(prod) +
      ' · efficiency ' + effText(prod, exp) + '</span></div>';

    html += '<div class="ie-sec">Their saved reports</div>';
    if (!p.reports.length) html += '<div class="ie-empty" style="padding:10px 2px">No saved reports.</div>';
    p.reports.sort(function (a, b) { return (a.payload.date || '') < (b.payload.date || '') ? 1 : -1; }).forEach(function (d) {
      var pr = d.payload;
      var tot = 0;
      (pr.rows || []).forEach(function (r) {
        Object.keys(r.v || {}).forEach(function (k) { var n = Number(r.v[k]); if (isFinite(n) && r.v[k] !== '') tot += n; });
      });
      html += '<button type="button" class="ie-rep-row" data-rep="' + esc(d.id || '') + '">' +
        '<span><b>' + esc(pr.date || 'no date') + '</b><br><span>' + esc(pr.hall || 'no hall') +
        (pr.pg ? ' · Style ' + esc(pr.pg) : '') + ' · ' + (pr.rows || []).length + ' operations</span></span>' +
        '<em>' + fmt(tot) + '</em></button>';
    });

    if (p.sheets.length) {
      html += '<div class="ie-sec">Their worker sheet</div>';
      p.sheets.forEach(function (sd) { html += sheetHtml(sd, name); });
    }

    if (rows.length) {
      html += '<div class="ie-sec">Their days</div>';
      html += personHtml(rows);
    }
    return html;
  }

  /* one person, on their own: their days, then their lines, then their totals */
  function personHtml(rows) {
    var byDate = {};
    rows.forEach(function (r) { (byDate[r.date] = byDate[r.date] || []).push(r); });
    var dates = Object.keys(byDate).sort().reverse();
    var prod = sumProd(rows), exp = sumExp(rows);

    var html = '<div class="ie-person-head"><b>' + esc(filters.person) + '</b>' +
      '<span>' + dates.length + (dates.length === 1 ? ' day' : ' days') + ' · ' + rows.length +
      (rows.length === 1 ? ' operation' : ' operations') + ' · produced ' + fmt(prod) +
      ' · efficiency ' + effText(prod, exp) + '</span></div>';

    dates.forEach(function (d) {
      var list = byDate[d];
      var hallList = uniq(list, 'hall');
      var halls = hallList.join(', ');
      /* two lines on one day with the same style stay two rows: the hall column
         appears as soon as a day covers more than one line */
      html += '<div class="ie-day"><div class="ie-dayhead"><b>' + esc(d) + '</b><span>' + esc(halls) + '</span>' +
        '<em>' + fmt(sumProd(list)) + '</em></div>' + rowsTable(list, false, hallList.length > 1) + '</div>';
    });

    var byLine = {};
    rows.forEach(function (r) { (byLine[r.line] = byLine[r.line] || []).push(r); });
    var lines = Object.keys(byLine).sort();
    if (lines.length > 1) {
      html += '<div class="ie-sec">Lines in this view</div>';
      html += '<table><thead><tr><th>Line</th><th>Days</th><th>Hours</th><th>Produced</th><th>Eff</th></tr></thead><tbody>';
      lines.forEach(function (ln) {
        var list = byLine[ln];
        var days = {};
        list.forEach(function (r) { days[r.date] = 1; });
        var hours = 0;
        list.forEach(function (r) { hours += r.hours; });
        html += '<tr><td>' + esc(ln || '—') + '</td><td class="n">' + Object.keys(days).length + '</td>' +
          '<td class="n">' + hours + '</td><td class="n">' + fmt(sumProd(list)) + '</td>' +
          '<td class="n">' + effText(sumProd(list), sumExp(list)) + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    return html;
  }

  function paint() {
    if (!built) return;
    built.setAttribute('data-ie-view', state.view);
    var selHall = built.querySelector('#ieHall');
    var selStyle = built.querySelector('#ieStyle');
    var dateIn = built.querySelector('#ieDate');
    selHall.innerHTML = optionList(uniq(state.rows, 'hall'), 'All halls', filters.hall);
    selStyle.innerHTML = styleOptions(state.rows);
    dateIn.value = filters.date || '';

    var body = built.querySelector('#ieBody');
    var err = built.querySelector('#ieErr');
    err.textContent = state.error || '';
    err.style.display = state.error ? '' : 'none';

    var rows = matching();
    var groups = styleTotals(rows);
    var produced = sumProd(rows), expected = sumExp(rows);
    var styles = Object.create(null), days = Object.create(null);
    groups.forEach(function (r) { if (r.style) styles[styleKey(r.style)] = 1; if (r.date) days[r.date] = 1; });

    built.querySelector('#ieProduced').textContent = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(produced);
    built.querySelector('#ieExpected').textContent = fmt(expected);
    built.querySelector('#ieEff').textContent = effText(produced, expected);
    built.querySelector('#ieStyles').textContent = Object.keys(styles).length;
    built.querySelector('#ieDays').textContent = Object.keys(days).length;
    var status = state.pendingPerson ? 'Loading this person’s records…' :
      state.loading ? (state.at ? 'Refreshing…' : 'Loading…') :
      state.at ? ((state.fromCache || state.error ? 'Last updated ' : 'Updated ') + state.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : '';
    built.querySelector('#ieStamp').textContent = 'Read-only' + (status ? ' · ' + status : '');
    built.querySelector('#ieRetry').hidden = !state.error || state.loading;

    var filtersRow = built.querySelector('.ie-filters');
    var cardsRow = built.querySelector('.ie-cards');
    if (filtersRow) filtersRow.style.display = state.view === 'overview' ? '' : 'none';
    if (cardsRow) cardsRow.style.display = state.view === 'overview' ? '' : 'none';
    var allBtn = built.querySelector('#ieAllPeople');
    var evBtn = built.querySelector('#ieEveryone');
    if (allBtn) allBtn.className = state.view === 'overview' ? '' : 'on';
    if (evBtn) evBtn.className = state.view === 'overview' ? 'on' : '';
    var title = built.querySelector('#ieTitle');
    if (title) title.textContent = state.view === 'person' && filters.person ? filters.person : (state.view === 'overview' ? 'IE · daily style totals' : 'IE · all people');

    if (state.view === 'people') { body.innerHTML = peopleListHtml(); wirePeople(); return; }
    if (state.view === 'person' && filters.person) { body.innerHTML = personPage(filters.person); wirePerson(); return; }

    if (!rows.length) {
      body.innerHTML = '<div class="ie-empty">' +
        (state.error ? 'The account could not be read just now. Nothing is lost; press Refresh.'
          : 'No production records match these filters yet. When the team uploads reports, they appear here.') +
        '</div>';
      return;
    }


    body.innerHTML = dailyStyleTable(groups);
  }

  function choosePerson(id) {
    if (!activeAdminUid()) return;
    var p = state.people[id];
    if (!p || !window.AlexAdmin || !window.AlexAdmin.enterPerson) {
      state.pendingPerson = id;
      refresh();
      return;
    }
    if (window.AlexAdmin.enterPerson(p, function () {
      state.view = 'people'; filters.person = '';
      if (activeAdminUid()) { built.style.display = ''; paint(); }
    })) close();
  }

  function wirePeople() {
    built.querySelectorAll('[data-who]').forEach(function (b) {
      b.addEventListener('click', function () { choosePerson(b.getAttribute('data-who')); });
    });
  }

  function wirePerson() {
    built.querySelectorAll('[data-rep]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-rep');
        var p = state.people[filters.person];
        var doc = p && p.reports.filter(function (d) { return d.id === id; })[0];
        if (!doc) return;
        close();
        try { if (window.AlexAdmin) window.AlexAdmin.openRecord(doc.payload, filters.person); } catch (e) {}
      });
    });
  }

  var liveTimer = null;
  function watchLive() {
    if (!window.Cloud || !window.Cloud.watchAll) return;
    window.Cloud.watchAll(function () {
      /* the summary follows the account by itself; a short delay folds a burst
         of writes into one repaint */
      if (!activeAdminUid()) return;
      if (liveTimer) clearTimeout(liveTimer);
      liveTimer = setTimeout(function () { liveTimer = null; refresh(); }, 600);
    });
  }

  function refresh() {
    var uid = activeAdminUid(), target = state;
    if (!uid || !window.Cloud.all || !window.Cloud.members) return Promise.resolve();
    state.error = '';
    state.loading = true;
    paint();
    if (refreshJob) return refreshJob;
    function current() { return target === state && activeAdminUid() === uid; }
    function denied(r) { return !!(r && /permission.denied|insufficient permissions/i.test(String(r.error || ''))); }
    function clearRoster() {
      state.roster = []; state.people = Object.create(null);
      state.rows = []; state.sheets = 0; state.at = null;
    }
    /* Roster and records run in parallel. Names can render before the heavier records read. */
    var team = window.Cloud.members().then(function (r) {
      if (!current()) return null;
      if (!r || !r.ok) {
        if (denied(r)) { clearRoster(); state.error = 'This account cannot read the people list.'; }
        else state.error = 'Could not refresh the people list.';
        return null;
      }
      var members = (r.members || []).filter(function (m) { return isTeamAccount(m, uid); }).sort(function (a, b) { return a.name.localeCompare(b.name); });
      var before = Object.create(null);
      state.roster.forEach(function (p) { before[p.id] = p; });
      state.roster = members.map(function (m) {
        var cached = before[m.id];
        return { id: m.id, name: m.name, reports: cached ? cached.reports : 0, sheets: cached ? cached.sheets : 0,
          halls: cached ? cached.halls : '', last: cached ? cached.last : '', pending: !cached || !!cached.pending };
      });
      var keep = Object.create(null);
      members.forEach(function (m) { if (state.people[m.id]) keep[m.id] = state.people[m.id]; });
      state.people = keep;
      if (!state.at) state.at = new Date();
      paint();
      return members;
    });
    refreshJob = Promise.all([team, window.Cloud.all()]).then(function (results) {
      if (!current() || !results[0]) return;
      var members = results[0], r = results[1];
      if (!r || !r.ok) {
        if (denied(r)) { state.rows = []; state.sheets = 0; state.people = Object.create(null); }
        state.error = 'Could not refresh the reports. Showing the last known counts.';
        saveRoster(uid);
        return;
      }
      state.people = peopleMap(members, r.docs);
      var shaped = shape((r.docs || []).filter(function (d) { return d && state.people[d.owner]; }), state.people);
      state.rows = shaped.rows;
      state.sheets = shaped.sheets;
      state.roster = members.map(function (m) {
        var p = state.people[m.id];
        return { id: m.id, name: p.name, reports: p.reports.length, sheets: p.sheets.length,
          halls: Object.keys(p.halls).join(', '), last: p.last };
      });
      state.at = new Date();
      state.fromCache = false;
      saveRoster(uid);
    }).catch(function () {
      if (current()) state.error = 'Could not refresh the people list.';
    }).then(function () {
      if (target !== state) return;
      refreshJob = null;
      state.loading = false;
      var pending = state.pendingPerson;
      state.pendingPerson = '';
      paint();
      if (pending && !state.error && state.people[pending] && built.style.display !== 'none') choosePerson(pending);
    });
    return refreshJob;
  }

  function build() {
    style();
    var d = document.createElement('div');
    d.id = 'ieOverlay';
    var auth = window.AlexAuthLanding;
    var viewer = !!(auth && auth.viewer && auth.viewer());
    d.innerHTML =
      '<div class="ie-top"><div class="ie-title-group"><span class="ie-brand">ALEX APPARELS</span><b id="ieTitle">IE · all people</b><small id="ieStamp" role="status">Read-only</small></div>' +
        '<button type="button" class="ie-close" id="ieClose">' + (viewer ? 'Sign out' : 'Close') + '</button></div>' +
      '<div class="ie-err" id="ieErr" style="display:none"></div>' +
      '<div class="ie-tools"><button type="button" id="ieAllPeople" class="on">All people</button>' +
        '<button type="button" id="ieEveryone">Everyone summary</button>' +
        '<button type="button" id="ieRetry" hidden>Retry</button></div>' +
      '<div class="ie-filters">' +
        '<label>Hall<select id="ieHall"></select></label>' +
        '<label>Style<select id="ieStyle"></select></label>' +
        '<label>Date<input type="date" id="ieDate"></label>' +
        '<button type="button" class="ie-refresh" id="ieRefresh">Refresh</button>' +
      '</div>' +
      '<div class="ie-cards">' +
        '<div class="ie-card"><small>Produced</small><b id="ieProduced">—</b></div>' +
        '<div class="ie-card"><small>Target</small><b id="ieExpected">—</b></div>' +
        '<div class="ie-card"><small>Efficiency</small><b id="ieEff">—</b></div>' +
        '<div class="ie-card"><small>Named styles</small><b id="ieStyles">—</b></div>' +
        '<div class="ie-card"><small>Days</small><b id="ieDays">—</b></div>' +
      '</div>' +
      '<div class="ie-body" id="ieBody"><div class="ie-empty">Reading the account…</div></div>';
    document.body.appendChild(d);

    d.querySelector('#ieClose').addEventListener('click', viewer ? auth.signOut : close);
    d.querySelector('#ieAllPeople').addEventListener('click', function () { state.view = 'people'; filters.person = ''; paint(); });
    d.querySelector('#ieEveryone').addEventListener('click', function () { state.view = 'overview'; state.pendingPerson = ''; paint(); });
    d.querySelector('#ieRetry').addEventListener('click', refresh);
    d.querySelector('#ieRefresh').addEventListener('click', function () { refresh(); });
    d.querySelector('#ieHall').addEventListener('change', function (e) { filters.hall = e.target.value; paint(); });
    d.querySelector('#ieStyle').addEventListener('change', function (e) { filters.style = e.target.value; paint(); });
    d.querySelector('#ieDate').addEventListener('change', function (e) { filters.date = e.target.value; paint(); });
    built = d;
  }

  function open() {
    if (!activeAdminUid()) return;
    if (!built) build();
    built.style.display = '';
    refresh();
    watchLive();
    if (window.AlexAuthLanding) window.AlexAuthLanding.ready();
  }

  function close() {
    state.pendingPerson = '';
    if (built) built.style.display = 'none';
  }

  /* ---------------- the button, only for the IE account ---------------- */
  function maybeButton() {
    if (!window.Cloud || !window.Cloud.enabled || !window.Cloud.enabled()) return;
    var st = window.Cloud.status ? window.Cloud.status() : null;
    var uid = (st && st.signedIn) ? st.uid : '';
    var existing = document.getElementById('ieViewBtn');
    if (adminUid && uid !== adminUid) {
      adminUid = ''; refreshJob = null;
      close(); state = emptyState();
      if (existing) { existing.remove(); existing = null; }
    }
    if (!uid || uid === checkingUid || existing || !document.querySelector('.who-btn')) return;
    var bar = document.querySelector('.appbar');
    if (!bar) return;
    checkingUid = uid;
    window.Cloud.isAdmin().then(function (yes) {
      if (checkingUid === uid) checkingUid = '';
      var current = window.Cloud.status();
      if (!yes || !current.signedIn || current.uid !== uid || document.getElementById('ieViewBtn')) return;
      adminUid = uid;
      loadRoster(uid);
      var b = document.createElement('button');
      b.type = 'button';
      b.id = 'ieViewBtn';
      b.className = 'ie-btn';
      b.setAttribute('aria-label', 'Open the IE view of all halls');
      b.innerHTML = '<b>IE view</b><span>all halls</span>';
      b.addEventListener('click', function () { state.view = 'people'; open(); });
      bar.appendChild(b);
      state.view = 'people'; open();
    });
  }

  window.IEView = { open: open, close: close, refresh: refresh, __shape: shape, __person: personHtml, __paint: paint, __setRows: function (rows, sheets) { state.rows = rows; state.sheets = sheets || 0; state.at = new Date(); }, __filters: filters };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', maybeButton);
  else maybeButton();
  document.addEventListener('alex-cloud-session', maybeButton);
  window.addEventListener('online', maybeButton);
  setInterval(maybeButton, 3000);
})();
