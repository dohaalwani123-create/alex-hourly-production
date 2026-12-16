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
  var state = { rows: [], sheets: 0, at: null, error: '' };
  var filters = { hall: '', line: '', person: '', date: '' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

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
      '#ieOverlay .ie-note{padding:0 14px 8px;color:#6b7a88;font-size:11px}',
      '.ie-btn{margin-left:8px;display:inline-flex;flex-direction:column;align-items:flex-start;gap:1px;max-width:112px;padding:5px 9px;border:1px solid rgba(255,255,255,.22);border-radius:9px;background:transparent;color:#fff;font:inherit;cursor:pointer}',
      '.ie-btn b{font-size:11px;font-weight:700}',
      '.ie-btn span{font-size:9.5px;opacity:.65;letter-spacing:.04em;text-transform:uppercase}',
      '.ie-btn:hover{border-color:rgba(255,255,255,.5)}'
    ].join('');
    document.head.appendChild(st);
  }

  /* ---------------- turning the account's records into rows ---------------- */
  function shape(docs) {
    var rows = [], sheets = 0;
    (docs || []).forEach(function (d) {
      if (!d) return;
      if (d.kind === 'sheet') { sheets++; return; }
      if (d.kind !== 'report' || !d.payload) return;
      var p = d.payload;
      var list = Array.isArray(p.rows) ? p.rows : [];
      var person = String(p.name || '').trim() || String(d.by || '').trim();
      list.forEach(function (row) {
        if (!row) return;
        var v = row.v || {};
        var produced = 0, hours = 0;
        Object.keys(v).forEach(function (k) {
          var raw = v[k];
          if (raw === '' || raw == null) return;   /* an empty cell is not an hour */
          var n = Number(raw);
          if (isFinite(n)) { produced += n; hours++; }
        });
        if (!hours) return;
        rows.push({
          date: String(p.date || ''),
          hall: String(p.hall || ''),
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
      if (filters.line && r.line !== filters.line) return false;
      if (filters.person && r.person !== filters.person) return false;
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

  function paint() {
    if (!built) return;
    var selHall = built.querySelector('#ieHall');
    var selLine = built.querySelector('#ieLine');
    var selPerson = built.querySelector('#iePerson');
    var dateIn = built.querySelector('#ieDate');
    selHall.innerHTML = optionList(uniq(state.rows, 'hall'), 'All halls', filters.hall);
    selLine.innerHTML = optionList(uniq(state.rows, 'line'), 'All lines', filters.line);
    selPerson.innerHTML = optionList(uniq(state.rows, 'person'), 'Everyone', filters.person);
    dateIn.value = filters.date || '';

    var body = built.querySelector('#ieBody');
    var err = built.querySelector('#ieErr');
    err.textContent = state.error || '';
    err.style.display = state.error ? '' : 'none';

    var rows = matching();
    var produced = 0, expected = 0;
    rows.forEach(function (r) { produced += r.produced; expected += r.target * r.hours; });

    var people = {};
    rows.forEach(function (r) { people[r.person] = 1; });
    var days = {};
    rows.forEach(function (r) { days[r.date] = 1; });

    built.querySelector('#ieProduced').textContent = fmt(produced);
    built.querySelector('#ieExpected').textContent = fmt(expected);
    built.querySelector('#ieEff').textContent = expected ? (Math.round(produced / expected * 1000) / 10) + '%' : '—';
    built.querySelector('#iePeople').textContent = Object.keys(people).length;
    built.querySelector('#ieDays').textContent = Object.keys(days).length;
    built.querySelector('#ieStamp').textContent = state.at
      ? 'Updated ' + state.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' · read-only'
      : 'Read-only';

    if (!rows.length) {
      body.innerHTML = '<div class="ie-empty">' +
        (state.error ? 'The account could not be read just now. Nothing is lost; press Refresh.'
          : 'No production records match these filters yet. When the team uploads reports, they appear here.') +
        '</div>';
      return;
    }

    var html = '<table><thead><tr>' +
      '<th>Date</th><th>Hall</th><th>Person</th><th>Line</th><th>Worker</th>' +
      '<th>Hours</th><th>Target/h</th><th>Produced</th><th>Eff</th>' +
      '</tr></thead><tbody>';
    rows.forEach(function (r) {
      var exp = r.target * r.hours;
      var eff = exp ? Math.round(r.produced / exp * 1000) / 10 + '%' : '—';
      html += '<tr>' +
        '<td>' + esc(r.date) + '</td>' +
        '<td>' + esc(r.hall) + '</td>' +
        '<td>' + esc(r.person || '—') + '</td>' +
        '<td>' + esc(r.line || '—') + '</td>' +
        '<td>' + esc(r.worker || '—') + '</td>' +
        '<td class="n">' + r.hours + '</td>' +
        '<td class="n">' + (r.target ? fmt(r.target) : '—') + '</td>' +
        '<td class="n">' + fmt(r.produced) + '</td>' +
        '<td class="n">' + eff + '</td>' +
        '</tr>';
    });
    html += '</tbody><tfoot><tr>' +
      '<td colspan="5">' + rows.length + (rows.length === 1 ? ' row' : ' rows') + '</td>' +
      '<td class="n"></td><td class="n"></td>' +
      '<td class="n">' + fmt(produced) + '</td>' +
      '<td class="n">' + (expected ? Math.round(produced / expected * 1000) / 10 + '%' : '—') + '</td>' +
      '</tr></tfoot></table>';
    if (state.sheets) {
      html += '<div class="ie-note">' + state.sheets + ' monthly worker sheet' +
        (state.sheets === 1 ? ' is' : 's are') + ' also in the account.</div>';
    }
    body.innerHTML = html;
  }

  function refresh() {
    if (!window.Cloud || !window.Cloud.all) return Promise.resolve();
    var body = built && built.querySelector('#ieBody');
    if (body && !state.rows.length) body.innerHTML = '<div class="ie-empty">Reading the account…</div>';
    return window.Cloud.all().then(function (r) {
      if (!r || !r.ok) {
        state.error = (r && r.reason === 'refused')
          ? 'This account is not allowed to read everyone\'s records.'
          : 'Could not reach the account just now.';
        paint();
        return;
      }
      state.error = '';
      var shaped = shape(r.docs);
      state.rows = shaped.rows;
      state.sheets = shaped.sheets;
      state.at = new Date();
      paint();
    }).catch(function () {
      state.error = 'Could not reach the account just now.';
      paint();
    });
  }

  function build() {
    style();
    var d = document.createElement('div');
    d.id = 'ieOverlay';
    d.innerHTML =
      '<div class="ie-top"><div><b>IE view · all halls</b><small id="ieStamp">Read-only</small></div>' +
        '<button type="button" class="ie-close" id="ieClose">Close</button></div>' +
      '<div class="ie-err" id="ieErr" style="display:none"></div>' +
      '<div class="ie-filters">' +
        '<label>Hall<select id="ieHall"></select></label>' +
        '<label>Line<select id="ieLine"></select></label>' +
        '<label>Person<select id="iePerson"></select></label>' +
        '<label>Date<input type="date" id="ieDate"></label>' +
        '<button type="button" class="ie-refresh" id="ieRefresh">Refresh</button>' +
      '</div>' +
      '<div class="ie-cards">' +
        '<div class="ie-card"><small>Produced</small><b id="ieProduced">—</b></div>' +
        '<div class="ie-card"><small>Target</small><b id="ieExpected">—</b></div>' +
        '<div class="ie-card"><small>Efficiency</small><b id="ieEff">—</b></div>' +
        '<div class="ie-card"><small>People</small><b id="iePeople">—</b></div>' +
        '<div class="ie-card"><small>Days</small><b id="ieDays">—</b></div>' +
      '</div>' +
      '<div class="ie-body" id="ieBody"><div class="ie-empty">Reading the account…</div></div>';
    document.body.appendChild(d);

    d.querySelector('#ieClose').addEventListener('click', close);
    d.querySelector('#ieRefresh').addEventListener('click', function () { refresh(); });
    d.querySelector('#ieHall').addEventListener('change', function (e) { filters.hall = e.target.value; paint(); });
    d.querySelector('#ieLine').addEventListener('change', function (e) { filters.line = e.target.value; paint(); });
    d.querySelector('#iePerson').addEventListener('change', function (e) { filters.person = e.target.value; paint(); });
    d.querySelector('#ieDate').addEventListener('change', function (e) { filters.date = e.target.value; paint(); });
    built = d;
  }

  function open() {
    if (!built) build();
    built.style.display = '';
    refresh();
  }

  function close() {
    if (built) built.style.display = 'none';
  }

  /* ---------------- the button, only for the IE account ---------------- */
  function maybeButton() {
    if (!window.Cloud || !window.Cloud.enabled || !window.Cloud.enabled()) return;
    var st = window.Cloud.status ? window.Cloud.status() : null;
    if (!st || !st.signedIn) return;
    if (document.getElementById('ieViewBtn')) return;
    var bar = document.querySelector('.appbar');
    if (!bar) return;
    window.Cloud.isAdmin().then(function (yes) {
      if (!yes || document.getElementById('ieViewBtn')) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.id = 'ieViewBtn';
      b.className = 'ie-btn';
      b.setAttribute('aria-label', 'Open the IE view of all halls');
      b.innerHTML = '<b>IE view</b><span>all halls</span>';
      b.addEventListener('click', open);
      bar.appendChild(b);
    });
  }

  window.IEView = { open: open, close: close, refresh: refresh, __shape: shape };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', maybeButton);
  else maybeButton();
  setInterval(maybeButton, 3000);
})();
