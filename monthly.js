/* Alex Apparels · Monthly production
   A second tab beside the hourly report: one month, one PG, one line.
   Every worker is a column with their own stage and their own day target, and
   every day of the month is a row. A row is either Auto (filled from that day's
   hourly report) or Manual (typed here). A typed number always wins over the
   hourly one and is never thrown away, so switching a row between the two modes
   cannot lose work. */
(function () {
  'use strict';

  var MON_DB = 'alexMonthly_v1';
  var HOUR_DB = 'alexReport_v2';
  var STAGE_DB = 'alexStages_v1';
  var TAB_KEY = 'alexTab_v1';
  var SHIFT_HOURS = 9;          /* cells in one shift: 7:30-5:30 less the break hour */

  var store = {};
  var cur = { month: '', pg: '', line: '' };
  var isMonthly = false;
  var hourlyCache = null;
  var dayCur = { d: 0 };
  var stageCur = -1;

  /* ---------------- small helpers ---------------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(n) ? n : 0; }
  function digits(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 1632); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 1776); })
      .replace(/\u066B/g, '.');
  }
  function fmt(n) {
    var v = Math.round(num(n) * 100) / 100;
    return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function norm(s) { return String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' '); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function monthLabel(m) {
    var p = String(m || '').split('-');
    var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, 1);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  }
  function daysInMonth(m) {
    var p = String(m || '').split('-');
    return new Date(parseInt(p[0], 10), parseInt(p[1], 10), 0).getDate() || 30;
  }
  function dateOf(m, d) { return m + '-' + pad2(d); }
  function weekdayLetter(m, d) {
    var p = String(m || '').split('-');
    var dt = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, d);
    return ['S', 'M', 'T', 'W', 'T', 'F', 'S'][dt.getDay()] || '';
  }
  function effState(p) { return p == null ? '' : p >= 100 ? 'good' : p >= 85 ? 'warn' : 'bad'; }

  /* ---------------- storage ---------------- */
  function loadStore() {
    try {
      var raw = localStorage.getItem(MON_DB);
      var parsed = raw ? JSON.parse(raw) : {};
      store = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (e) { store = {}; }
  }
  function saveStore() {
    try { localStorage.setItem(MON_DB, JSON.stringify(store)); return true; }
    catch (e) { return false; }
  }
  function recKey(m, pg, line) { return m + '|' + norm(pg) + '|' + norm(line); }

  function rec() {
    var k = recKey(cur.month, cur.pg, cur.line);
    var r = store[k];
    if (!r) {
      r = { month: cur.month, pg: cur.pg, line: cur.line, workers: seedWorkers(cur.month, cur.pg, cur.line), days: {}, mode: {}, updated: Date.now() };
      store[k] = r;
      saveStore();
    }
    if (!Array.isArray(r.workers)) r.workers = [];
    if (typeof r.seq !== 'number') r.seq = 0;
    r.workers.forEach(function (w) { if (!w || typeof w !== 'object') return; if (!w.id) w.id = 'w' + (++r.seq); });
    r.workers = r.workers.filter(function (w) { return w && typeof w === 'object' && w.id; });
    if (!r.days || typeof r.days !== 'object') r.days = {};
    if (!r.mode || typeof r.mode !== 'object') r.mode = {};
    return r;
  }

  /* ---------------- seed from the hourly reports ---------------- */
  function hourlyReports() {
    try {
      var all = JSON.parse(localStorage.getItem(HOUR_DB) || '{}');
      return all && typeof all === 'object' ? all : {};
    } catch (e) { return {}; }
  }

  /* worker name -> total for one calendar day of the chosen PG and line */
  function hourlyDay(iso) {
    var out = {};
    var all = hourlyReports();
    Object.keys(all).forEach(function (k) {
      var r = all[k];
      if (!r || !r.date) return;
      if (String(r.date).slice(0, 10) !== iso) return;
      if (norm(r.pg) !== norm(cur.pg)) return;
      if (norm(r.hall) !== norm(cur.line)) return;
      (r.rows || []).forEach(function (row) {
        var nm = norm(row.worker);
        if (!nm) return;
        var s = 0;
        var v = row.v || {};
        Object.keys(v).forEach(function (h) {
          var a = v[h];
          if (a == null || a === '') return;
          if (!Array.isArray(a)) { s += num(a); return; }
          /* older entries keep a cartons x pieces breakdown */
          a.forEach(function (p) {
            if (!Array.isArray(p)) return;
            var c = p[0] === '' || p[0] == null ? 1 : num(p[0]);
            s += c * num(p[1]);
          });
        });
        out[nm] = (out[nm] || 0) + s;
      });
    });
    return out;
  }

  function hasHourlyDay(iso) { return Object.keys(hourlyDay(iso)).length > 0; }

  function seedWorkers(month, pg, line) {
    var out = [], seen = {};
    var all = hourlyReports();
    Object.keys(all).forEach(function (k) {
      var r = all[k];
      if (!r || !r.date || String(r.date).slice(0, 7) !== month) return;
      if (norm(r.pg) !== norm(pg) || norm(r.hall) !== norm(line)) return;
      (r.rows || []).forEach(function (row) {
        var nm = String(row.worker || '').trim();
        if (!nm) return;
        var st = String(row.stage || row.line || '').trim();
        var id = norm(nm) + '|' + norm(st);
        if (seen[id]) return;
        seen[id] = 1;
        out.push({ name: nm, stage: st, target: Math.round(num(row.target) * SHIFT_HOURS) });
      });
    });
    if (!out.length) {
      for (var i = 0; i < 5; i++) out.push({ name: '', stage: '', target: 0 });
    }
    return out.slice(0, 10);
  }

  /* ---------------- values ---------------- */
  function modeOf(r, d) {
    var m = r.mode[d];
    if (m === 'auto' || m === 'manual') return m;
    return hasHourlyDay(dateOf(r.month, d)) ? 'auto' : 'manual';
  }

  /* the number typed for this worker and day, or null when nothing was typed */
  function typed(r, d, i) {
    var day = r.days[d], w = r.workers[i];
    if (!day || !w) return null;
    var v = day[w.id];
    return v == null || v === '' ? null : num(v);
  }

  /* what the cell shows: a typed number always wins */
  function valueOf(r, d, i, auto) {
    var t = typed(r, d, i);
    if (t != null) return { v: t, typed: true };
    if (modeOf(r, d) !== 'auto') return null;
    var w = r.workers[i];
    if (!w) return null;
    var nm = norm(w.name);
    if (!nm) return null;
    var map = auto || hourlyDay(dateOf(r.month, d));
    if (!map || map[nm] == null) return null;
    return { v: map[nm], typed: false };
  }

  function setTyped(r, d, i, v) {
    var w = r.workers[i];
    if (!w) return;
    if (!r.days[d]) r.days[d] = {};
    if (v == null || v === '') delete r.days[d][w.id];
    else r.days[d][w.id] = v;
    if (!Object.keys(r.days[d]).length) delete r.days[d];
    r.updated = Date.now();
    saveStore();
  }

  function setMode(r, d, mode) {
    /* auto -> manual: freeze what the row shows now so nothing is lost */
    if (mode === 'manual') {
      var auto = hourlyDay(dateOf(r.month, d));
      for (var i = 0; i < r.workers.length; i++) {
        if (typed(r, d, i) != null) continue;
        var cell = valueOf(r, d, i, auto);
        if (cell) setTyped(r, d, i, cell.v);
      }
    }
    r.mode[d] = mode;
    r.updated = Date.now();
    saveStore();
  }

  function setAllModes(mode) {
    var r = rec(), n = daysInMonth(r.month);
    for (var d = 1; d <= n; d++) setMode(r, d, mode);
    saveStore();
  }

  function workerTotals(r, i) {
    var n = daysInMonth(r.month), auto = {}, total = 0, tgt = 0, days = 0;
    var w = r.workers[i] || {};
    var t = num(w.target);
    for (var d = 1; d <= n; d++) {
      var iso = dateOf(r.month, d);
      if (!auto[iso]) auto[iso] = hourlyDay(iso);
      var c = valueOf(r, d, i, auto[iso]);
      if (!c) continue;
      total += c.v;
      days++;
      tgt += t;
    }
    return { total: total, days: days, target: tgt, eff: tgt ? total / tgt * 100 : null };
  }

  function monthTotals(r) {
    var out = { total: 0, target: 0, eff: null, workers: [] };
    for (var i = 0; i < r.workers.length; i++) {
      var w = workerTotals(r, i);
      out.workers.push(w);
      out.total += w.total;
      out.target += w.target;
    }
    out.eff = out.target ? out.total / out.target * 100 : null;
    return out;
  }

  /* ---------------- style ---------------- */
  function injectCSS() {
    if ($('#monStyle')) return;
    var css = [
      '#monTabs{display:flex;gap:4px;padding:4px;background:#e6ebf0;border-radius:12px;grid-column:1 / -1}',
      '#monTabs button{flex:1 1 0;height:34px;border:0;border-radius:9px;background:transparent;font-size:12.5px;font-weight:700;letter-spacing:.02em;color:var(--ink-2);font-family:inherit;cursor:pointer}',
      '#monTabs button.on{background:var(--paper);color:var(--brand);box-shadow:var(--sh-1)}',
      '#monView{display:none;flex-direction:column;gap:12px;padding-bottom:calc(var(--bar-h) + 16px)}',
      'body[data-tab="monthly"] .app{padding-bottom:0}',
      'body[data-tab="monthly"] #monView{display:flex}',
      'body[data-tab="monthly"] .strip,body[data-tab="monthly"] .breakbar,body[data-tab="monthly"] .chart-card,body[data-tab="monthly"] .lines-sec,body[data-tab="monthly"] .page-foot,body[data-tab="monthly"] .actionbar{display:none!important}',
      '@media (min-width:900px){#monView{grid-column:1 / -1}}',
      '.mpick{padding:11px 12px 12px;display:flex;flex-direction:column;gap:9px}',
      '.mpick .mrow{display:grid;grid-template-columns:1fr 1fr;gap:9px}',
      '.mpick .mrow.one{grid-template-columns:1fr}',
      '.mpick input{height:40px;font-size:13.5px;font-weight:650}',
      '.mhint{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:10px;background:#f1f6fb;border:1px solid #dbe6f1;font-size:10.5px;line-height:1.35;color:var(--ink-2)}',
      '.mhint .sub{color:var(--ink-3);font-weight:600}',
      '.mhint b{color:var(--brand);font-weight:750}',
      '.mg{padding:0;overflow:hidden}',
      '.mg-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 12px 9px}',
      '.mg-head h2{font-size:12.5px;font-weight:750}',
      '.mg-head .sw{display:flex;align-items:center;gap:4px;font-size:10.5px;font-weight:700;color:var(--ink-3);white-space:nowrap}',
      '.mg-wrap{position:relative;overflow-x:auto;border-top:1px solid var(--line)}',
      '.mg-wrap::after{content:"";position:absolute;top:0;right:0;bottom:0;width:13px;pointer-events:none;background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.96))}',
      'table.mgrid{border-collapse:separate;border-spacing:0;table-layout:fixed}',
      'table.mgrid th,table.mgrid td{padding:0;text-align:center;vertical-align:middle}',
      'table.mgrid thead th{background:#f7f9fb;border-bottom:1px solid var(--line-2)}',
      '.mwh .wcell{padding:5px 2px 6px;display:flex;flex-direction:column;align-items:center;gap:3px;position:relative}',
      '.mwh .mnm{width:86%;height:20px;border:0;border-bottom:1px dashed #c3ccd6;border-radius:0;background:transparent;font-family:inherit;font-size:10px;font-weight:750;color:var(--ink);text-align:center;padding:0 1px}',
      '.mwh .mnm:focus{outline:none;border-bottom-color:var(--focus);background:#fff}',
      '.mwh .mstg{display:block;max-width:100%;padding:1px 4px;border:0;border-radius:4px;background:#e9f0f7;color:var(--brand);font-family:inherit;font-size:8px;font-weight:750;line-height:1.5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}',
      '.mwh .mstg.empty{background:#f1f3f6;color:var(--ink-4)}',
      '.mwh .mtg{display:flex;align-items:center;gap:2px;padding:0 4px;border-radius:4px;background:#f1f3f6;font-size:8px;font-weight:700;color:var(--ink-4);line-height:1.5}',
      '.mwh .mtg i{font-style:normal}',
      '.mwh .mtgi{width:28px;height:13px;border:0;border-radius:3px;background:transparent;font-family:inherit;font-size:8.5px;font-weight:750;color:var(--ink-2);text-align:center;padding:0}',
      '.mwh .mtgi:focus{outline:none;background:#fff;box-shadow:0 0 0 2px rgba(31,94,255,.2)}',
      'th.mdayc{width:38px;background:#f2f5f8;border-right:1px solid var(--line-2);position:sticky;left:0;z-index:3}',
      'th.mdayc span{display:block;font-size:8.5px;font-weight:750;letter-spacing:.06em;color:var(--ink-3);padding:9px 0}',
      'td.mday{width:38px;background:#f7f9fb;border-right:1px solid var(--line-2);border-bottom:1px solid #eef1f4;position:sticky;left:0;z-index:2;cursor:pointer}',
      'td.mday b{display:block;font-size:11px;font-weight:750;color:var(--ink-2);line-height:1.1;padding-top:3px}',
      'td.mday i{display:block;font-style:normal;font-size:8px;font-weight:650;color:var(--ink-4);line-height:1.2}',
      'td.mday .mmode{display:inline-block;margin:1px 0 3px;padding:0 3px;border-radius:3px;font-size:7px;font-weight:800;letter-spacing:.04em;line-height:1.5}',
      'td.mday .mmode.auto{background:#e2ecf6;color:var(--brand)}',
      'td.mday .mmode.manual{background:#eceff3;color:var(--ink-3)}',
      'td.mcell{border-bottom:1px solid #eef1f4;height:34px;position:relative;cursor:pointer}',
      'td.mcell b{display:block;font-size:10.5px;font-weight:750;line-height:1.15;color:var(--ink);letter-spacing:-.02em}',
      'td.mcell i{display:block;font-style:normal;font-size:8.5px;font-weight:700;line-height:1.25;color:var(--ink-4)}',
      'td.mcell.good i{color:var(--good)}',
      'td.mcell.warn i{color:var(--warn)}',
      'td.mcell.bad i{color:var(--bad)}',
      'td.mcell.off b{color:#c8d0d8;font-weight:600}',
      'td.mcell.ovr::after{content:"";position:absolute;top:3px;right:3px;width:4px;height:4px;border-radius:50%;background:var(--brand-2);opacity:.6}',
      'tr.msum td{background:#eef4fa;border-top:2px solid var(--brand);height:42px}',
      'tr.msum td.mday{background:#e4ecf4;color:var(--brand);font-size:12px;font-weight:750;position:sticky;left:0;z-index:2;cursor:default}',
      'tr.msum td.mday i{color:var(--brand-2);font-size:6.5px;letter-spacing:.02em;font-weight:750;line-height:1.2}',
      'tr.msum td b{display:block;font-size:9.5px;color:var(--brand);letter-spacing:-.03em;line-height:1.2}',
      'tr.msum td i{display:block;font-style:normal;color:var(--brand-2);font-size:8.5px;line-height:1.3}',
      'th.madd{width:38px}',
      'th.madd button{width:100%;height:100%;min-height:52px;border:0;background:transparent;color:var(--ink-3);font-size:17px;font-weight:600;font-family:inherit;cursor:pointer}',
      '.ghint{padding:9px 12px 10px;border-top:1px solid var(--line);font-size:10px;font-weight:600;line-height:1.45;color:var(--ink-3);background:var(--canvas-2)}',
      '.ghint b{color:var(--brand);font-weight:750}',
      '.ghint button{border:0;background:none;padding:0;font:inherit;font-weight:750;color:var(--brand);text-decoration:underline;cursor:pointer}',
      '.end{padding:12px 13px 13px;display:flex;flex-direction:column;gap:10px}',
      '.end h2{font-size:12.5px;font-weight:750}',
      '.end .stats{display:grid;grid-template-columns:1fr 1fr;gap:9px}',
      '.end .stat{background:var(--canvas-2);border:1px solid var(--line);border-radius:12px;padding:9px 10px}',
      '.end .stat small{display:block;font-size:9.5px;font-weight:750;letter-spacing:.07em;text-transform:uppercase;color:var(--ink-3)}',
      '.end .stat b{display:block;font-size:19px;font-weight:750;color:var(--ink);margin-top:3px;letter-spacing:-.01em}',
      '.end .stat b span{font-size:11px;font-weight:700;color:var(--ink-3);margin-left:2px}',
      '.wk{border-top:1px solid var(--line);margin-top:2px}',
      '.wk div{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #f0f3f6;font-size:11.5px}',
      '.wk div:last-child{border-bottom:0}',
      '.wk .n{font-weight:700;color:var(--ink);flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.wk .n i{font-style:normal;font-size:9.5px;font-weight:650;color:var(--ink-4);margin-left:5px}',
      '.wk .v{font-weight:700;color:var(--ink-2);font-variant-numeric:tabular-nums}',
      '.wk .p{width:42px;text-align:right;font-weight:750}',
      '.wk .p.good{color:var(--good)}.wk .p.warn{color:var(--warn)}.wk .p.bad{color:var(--bad)}',
      '.hint{font-size:10px;color:var(--ink-4);font-weight:600;line-height:1.45}',
      '.mbar{position:fixed;left:0;right:0;bottom:0;z-index:35;padding:8px 12px calc(8px + env(safe-area-inset-bottom));background:rgba(255,255,255,.94);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);border-top:1px solid var(--line);display:none;justify-content:center}',
      'body[data-tab="monthly"] .mbar{display:flex}',
      '.mbar-in{width:100%;max-width:536px;display:flex;gap:8px}',
      '.mbar .btn-primary{flex:1.4 1 auto}',
      '.mseg{display:flex;gap:6px;padding:12px 12px 0}',
      '.mseg button{flex:1 1 0;height:42px;border:1px solid var(--line-2);border-radius:11px;background:var(--paper);font-family:inherit;font-size:12.5px;font-weight:700;color:var(--ink-2);cursor:pointer}',
      '.mseg button.on{background:var(--brand);border-color:var(--brand);color:#fff}',
      '.mseg-note{margin:8px 12px 0;font-size:11px;line-height:1.45;color:var(--ink-3);font-weight:600}',
      '.md-eff{margin:2px 12px 12px;font-size:11.5px;font-weight:700;color:var(--ink-3);min-height:16px}',
      '.md-eff b{color:var(--ink)}',
      '.md-eff .good{color:var(--good)}.md-eff .warn{color:var(--warn)}.md-eff .bad{color:var(--bad)}',
      '.sheet-head .mh-sub{font-size:11px;font-weight:650;color:var(--ink-3);margin-left:auto;padding-right:6px}',
      '.mst-list{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 12px}',
      '.mst-list button{padding:7px 11px;border:1px solid var(--line-2);border-radius:9px;background:var(--paper);font-family:inherit;font-size:12px;font-weight:650;color:var(--ink);cursor:pointer}',
      '.mst-form{display:flex;gap:8px;padding:0 12px 12px}',
      '.mst-form input{flex:1 1 auto;min-width:0;height:44px;border:1px solid var(--line-2);border-radius:10px;background:var(--canvas-2);font-family:inherit;font-size:14px;padding:0 10px}',
      '@media print{#monView,#monTabs,.mbar{display:none!important}body[data-tab="monthly"] .lines-sec{display:none!important}',
      '.print-sign{margin-top:2mm!important;font-size:7pt!important}',
      '.print-head{margin-bottom:2mm!important;padding-bottom:2mm!important}',
      '.print-note{margin-top:2mm!important}',
      '.paper-month{border-collapse:collapse;table-layout:fixed;width:100%;font-size:7pt}',
      '.paper-month th,.paper-month td{border:.5pt solid #9aa5b1;padding:.42mm .4mm;text-align:center;overflow-wrap:anywhere;break-inside:avoid;line-height:1.15}',
      '.paper-month thead{display:table-header-group}',
      '.paper-month tr{break-inside:avoid}',
      '.paper-month thead th,.paper-month tfoot td{background:#edf0f3;print-color-adjust:exact;-webkit-print-color-adjust:exact}',
      '.paper-month .pm-name{font-weight:700;display:block;font-size:7.2pt}',
      '.paper-month .pm-sub{display:block;font-size:6.2pt;color:#444;font-weight:600}',
      '.paper-month .pm-day{font-weight:700}',
      '.paper-month .pm-day span{display:inline;margin-left:1mm;font-size:6.2pt;color:#555;font-weight:600}',
      '.paper-month tfoot td{font-weight:700}',
      '.pm-sum{display:flex;gap:5mm;margin-top:1.6mm;font-size:7pt}',
      '.pm-sum div{flex:1 1 0;border:.6pt solid #b9c2cc;border-radius:2mm;padding:1.2mm 2.4mm}',
      '.pm-sum i{font-style:normal;display:block;font-size:6.6pt;letter-spacing:.08em;text-transform:uppercase;color:#555;font-weight:700}',
      '.pm-sum b{display:block;font-size:10pt;font-weight:800;margin-top:.3mm}',
      '.pm-legend{margin-top:1mm;font-size:6.2pt;color:#555}',
      '}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'monStyle';
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* ---------------- markup ---------------- */
  function injectDOM() {
    var main = $('#main');
    if (!main || $('#monView')) return;

    var tabs = document.createElement('div');
    tabs.id = 'monTabs';
    tabs.className = 'tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.innerHTML = '<button type="button" role="tab" data-tab="hourly" aria-selected="true">Hourly</button>' +
      '<button type="button" role="tab" data-tab="monthly" aria-selected="false">Monthly</button>';
    main.insertBefore(tabs, main.firstChild);

    var view = document.createElement('section');
    view.id = 'monView';
    view.innerHTML = [
      '<section class="card mpick">',
      '  <div class="mrow">',
      '    <label class="fld"><span>Month</span><input id="monMonth" type="month" autocomplete="off"></label>',
      '    <label class="fld"><span>Report PG</span><input id="monPg" dir="auto" list="monPgList" placeholder="No PG" autocomplete="off"></label>',
      '  </div>',
      '  <div class="mrow one">',
      '    <label class="fld"><span>Line</span><input id="monLine" dir="auto" list="monLineList" placeholder="Line" autocomplete="off"></label>',
      '  </div>',
      '  <datalist id="monPgList"></datalist>',
      '  <datalist id="monLineList"></datalist>',
      '  <div class="mhint"><span>Each worker has <b>their own stage</b> and <b>their own day target</b></span><span class="sub">efficiency = actual &divide; that worker&rsquo;s target</span></div>',
      '</section>',
      '<section class="card mg">',
      '  <div class="mg-head"><h2 id="monHeadTitle">Monthly output</h2><span class="sw" id="monCount"></span></div>',
      '  <div class="mg-wrap">',
      '    <table class="mgrid" id="monTable"><colgroup id="monCols"></colgroup>',
      '      <thead id="monThead"></thead><tbody id="monTbody"></tbody><tfoot id="monTfoot"></tfoot></table>',
      '  </div>',
      '  <div class="ghint">Tap a <b>number</b> to enter that day for that worker &middot; tap a <b>day</b> to switch the whole row between <b>Auto</b> and <b>Manual</b> &middot; <b>A</b> = filled from that day&rsquo;s Hourly report, <b>M</b> = typed here &middot; a dot marks a typed number that replaces the hourly one &middot; set every day: <button type="button" id="monAllAuto">Auto</button> / <button type="button" id="monAllManual">Manual</button></div>',
      '</section>',
      '<section class="card end">',
      '  <h2>Month end &middot; <span id="monEndTitle"></span></h2>',
      '  <div class="stats">',
      '    <div class="stat"><small>Total output</small><b id="monEndTot">&mdash;</b></div>',
      '    <div class="stat"><small>Average efficiency</small><b id="monEndAvg">&mdash;</b></div>',
      '  </div>',
      '  <div class="wk" id="monEndList"></div>',
      '  <p class="hint">Every name, stage, target and number is editable. A day set to Auto follows that day&rsquo;s hourly report for this PG and line; switch it to Manual and the numbers stay exactly as they are.</p>',
      '</section>',
      '<div class="mbar"><div class="mbar-in">',
      '  <button class="btn btn-primary" id="monExportBtn"><svg class="bi" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 13.5V3.6M6.6 10.2 10 13.6l3.4-3.4M4 15.2v1.2h12v-1.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>Export month</button>',
      '  <button class="btn" id="monPrintBtn"><svg class="bi" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 7.5V3.5h8v4M6 15.5H4.5v-6h11v6H14M6 12h8v4.5H6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>Print</button>',
      '</div></div>'
    ].join('\n');
    main.appendChild(view);

    var extra = document.createElement('div');
    extra.innerHTML = [
      /* one day's number for one worker */
      '<dialog class="sheet" id="monCellDlg" aria-labelledby="mcTitle">',
      '  <div class="sheet-grab" aria-hidden="true"></div>',
      '  <div class="sheet-head"><h2 id="mcTitle">Day 1</h2><span class="mh-sub" id="mcSub"></span>',
      '    <button class="icon-btn" id="mcClose" aria-label="Close"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>',
      '  </div>',
      '  <div class="sheet-scroll">',
      '    <div class="mseg" id="mcMode" role="group" aria-label="How this day is filled">',
      '      <button type="button" data-mode="auto">Auto from Hourly</button>',
      '      <button type="button" data-mode="manual">Manual</button>',
      '    </div>',
      '    <p class="mseg-note" id="mcModeNote"></p>',
      '    <label class="pn"><span>Output for <b id="mcWho">this worker</b></span><input id="mcInput" inputmode="numeric" autocomplete="off" placeholder="Enter number"></label>',
      '    <p class="md-eff" id="mcEff"></p>',
      '  </div>',
      '  <div class="sheet-actions">',
      '    <button class="btn btn-ghost" id="mcClear">Clear</button>',
      '    <button class="btn btn-ghost" id="mcCancel">Cancel</button>',
      '    <button class="btn btn-primary" id="mcSave">Save</button>',
      '    <button class="btn btn-primary" id="mcNext">Save &amp; next</button>',
      '  </div>',
      '</dialog>',
      /* one whole day: how the row is filled */
      '<dialog class="sheet" id="monDayDlg" aria-labelledby="mdTitle">',
      '  <div class="sheet-grab" aria-hidden="true"></div>',
      '  <div class="sheet-head"><h2 id="mdTitle">Day 1</h2><span class="mh-sub" id="mdSub"></span>',
      '    <button class="icon-btn" id="mdClose" aria-label="Close"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>',
      '  </div>',
      '  <div class="sheet-scroll">',
      '    <div class="mseg" id="mdMode" role="group" aria-label="How this day is filled">',
      '      <button type="button" data-mode="auto">Auto from Hourly</button>',
      '      <button type="button" data-mode="manual">Manual</button>',
      '    </div>',
      '    <p class="mseg-note" id="mdNote"></p>',
      '    <div style="padding:12px"><button class="btn btn-ghost" id="mdClearTyped" style="width:100%" hidden>Use the hourly numbers for this day</button></div>',
      '  </div>',
      '  <div class="sheet-actions"><button class="btn btn-primary" id="mdDone">Done</button></div>',
      '</dialog>',
      /* stage of one worker */
      '<dialog class="sheet" id="monStageDlg" aria-labelledby="msTitle">',
      '  <div class="sheet-grab" aria-hidden="true"></div>',
      '  <div class="sheet-head"><h2 id="msTitle">Stage</h2><span class="mh-sub" id="msSub"></span>',
      '    <button class="icon-btn" id="msClose" aria-label="Close"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>',
      '  </div>',
      '  <div class="sheet-scroll">',
      '    <div class="mst-form"><input id="msInput" dir="auto" autocomplete="off" placeholder="Stage name"></div>',
      '    <div class="mst-list" id="msList"></div>',
      '  </div>',
      '  <div class="sheet-actions"><button class="btn btn-ghost" id="msRemove">Remove worker</button><button class="btn btn-ghost" id="msClear">Clear</button><button class="btn btn-primary" id="msSave">Save</button></div>',
      '</dialog>',
      /* export the month */
      '<dialog class="sheet" id="monExpDlg" aria-labelledby="meTitle">',
      '  <div class="sheet-grab" aria-hidden="true"></div>',
      '  <div class="sheet-head"><h2 id="meTitle">Export month</h2>',
      '    <button class="icon-btn" id="meClose" aria-label="Close"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>',
      '  </div>',
      '  <div class="sheet-scroll">',
      '    <button class="opt" data-exp="xlsx"><span class="opt-ico opt-xls" aria-hidden="true">XLS</span><span class="opt-txt"><b>Excel workbook</b><small>The whole month, one column pair per worker</small></span><span class="opt-go" aria-hidden="true">&rsaquo;</span></button>',
      '    <button class="opt" data-exp="csv"><span class="opt-ico opt-csv" aria-hidden="true">CSV</span><span class="opt-txt"><b>CSV file</b><small>Plain text, opens in any spreadsheet app</small></span><span class="opt-go" aria-hidden="true">&rsaquo;</span></button>',
      '    <button class="opt" data-exp="print"><span class="opt-ico opt-prt" aria-hidden="true">PRN</span><span class="opt-txt"><b>Print</b><small>Paper copy of the month, A4 landscape</small></span><span class="opt-go" aria-hidden="true">&rsaquo;</span></button>',
      '    <p class="opt-note">Files are created on this device. No internet needed.</p>',
      '  </div>',
      '</dialog>'
    ].join('\n');
    document.body.appendChild(extra);
  }

  /* ---------------- render ---------------- */
  function renderDatalists() {
    var all = hourlyReports(), pgs = {}, lines = {};
    Object.keys(all).forEach(function (k) {
      var r = all[k];
      if (!r) return;
      if (String(r.pg || '').trim()) pgs[String(r.pg).trim()] = 1;
      if (String(r.hall || '').trim()) lines[String(r.hall).trim()] = 1;
    });
    if (cur.pg) pgs[cur.pg] = 1;
    if (cur.line) lines[cur.line] = 1;
    $('#monPgList').innerHTML = Object.keys(pgs).map(function (v) { return '<option value="' + esc(v) + '"></option>'; }).join('');
    $('#monLineList').innerHTML = Object.keys(lines).map(function (v) { return '<option value="' + esc(v) + '"></option>'; }).join('');
  }

  function cellHtml(r, d, i, auto) {
    var w = r.workers[i] || {};
    var t = num(w.target);
    var cell = valueOf(r, d, i, auto);
    if (!cell) return '<td class="mcell off" data-d="' + d + '" data-w="' + i + '"><b>&mdash;</b><i></i></td>';
    var p = t ? cell.v / t * 100 : null;
    var cls = p == null ? '' : ' ' + effState(p);
    if (cell.typed && modeOf(r, d) === 'auto') cls += ' ovr';
    return '<td class="mcell' + cls + '" data-d="' + d + '" data-w="' + i + '"><b>' + fmt(cell.v) + '</b><i>' +
      (p == null ? 'no target' : Math.round(p) + '%') + '</i></td>';
  }

  function render() {
    var r = rec();
    var n = daysInMonth(r.month);
    var autoMap = {};

    $('#monMonth').value = r.month;
    $('#monPg').value = cur.pg;
    $('#monLine').value = cur.line;
    renderDatalists();

    $('#monHeadTitle').textContent = 'Monthly output';
    $('#monCount').textContent = r.workers.length + (r.workers.length === 1 ? ' worker' : ' workers') + ' \u2192';
    $('#monEndTitle').textContent = monthLabel(r.month);

    var W = r.workers.length;
    $('#monTable').style.width = (38 + W * 62 + 38) + 'px';
    $('#monCols').innerHTML = '<col style="width:38px">' + r.workers.map(function () { return '<col style="width:62px">'; }).join('') + '<col style="width:38px">';

    $('#monThead').innerHTML = '<tr><th class="mdayc"><span>DAY</span></th>' +
      r.workers.map(function (w, i) {
        return '<th class="mwh"><div class="wcell">' +
          '<input class="mnm" data-w="' + i + '" value="' + esc(w.name) + '" placeholder="Name" aria-label="Worker name">' +
          '<button type="button" class="mstg' + (String(w.stage || '').trim() ? '' : ' empty') + '" data-w="' + i + '">' + esc(String(w.stage || '').trim() || 'stage') + '</button>' +
          '<label class="mtg"><i>tgt</i><input class="mtgi" data-w="' + i + '" inputmode="numeric" value="' + (num(w.target) ? fmt(w.target) : '') + '" placeholder="0" aria-label="Day target"></label>' +
          '</div></th>';
      }).join('') + '<th class="madd"><button type="button" id="monAddWorker" aria-label="Add worker">+</button></th></tr>';

    var body = [];
    for (var d = 1; d <= n; d++) {
      var iso = dateOf(r.month, d);
      if (!autoMap[iso]) autoMap[iso] = hourlyDay(iso);
      var m = modeOf(r, d);
      var cells = [];
      for (var i = 0; i < W; i++) cells.push(cellHtml(r, d, i, autoMap[iso]));
      body.push('<tr><td class="mday" data-d="' + d + '"><b>' + d + '</b><i>' + weekdayLetter(r.month, d) +
        '</i><span class="mmode ' + m + '">' + (m === 'auto' ? 'A' : 'M') + '</span></td>' + cells.join('') + '<td></td></tr>');
    }
    $('#monTbody').innerHTML = body.join('');

    var foot = r.workers.map(function (w, i) {
      var t = workerTotals(r, i);
      return '<td><b>' + (t.days ? fmt(t.total) : '\u2014') + '</b><i>' + (t.eff == null ? '' : t.eff.toFixed(1) + '%') + '</i></td>';
    }).join('');
    $('#monTfoot').innerHTML = '<tr class="msum"><td class="mday">\u03a3<i>month</i></td>' + foot + '<td></td></tr>';

    var T = monthTotals(r);
    $('#monEndTot').textContent = T.total ? fmt(T.total) : '\u2014';
    $('#monEndAvg').innerHTML = T.eff == null ? '\u2014' : T.eff.toFixed(1) + '<span>%</span>';
    $('#monEndList').innerHTML = r.workers.length ? r.workers.map(function (w, i) {
      var t = T.workers[i];
      return '<div><span class="n">' + esc(w.name || 'Worker ' + (i + 1)) + '<i>' + esc(w.stage || 'no stage') + (t.days ? ' \u00b7 ' + t.days + (t.days === 1 ? ' day' : ' days') : '') + '</i></span>' +
        '<span class="v">' + (t.days ? fmt(t.total) : '\u2014') + '</span>' +
        '<span class="p ' + (t.eff == null ? '' : effState(t.eff)) + '">' + (t.eff == null ? '' : t.eff.toFixed(1) + '%') + '</span></div>';
    }).join('') : '<div><span class="n">No workers yet</span></div>';
  }

  /* ---------------- dialogs ---------------- */
  function setSeg(sel, mode) {
    $$(sel + ' button').forEach(function (b) {
      var on = b.getAttribute('data-mode') === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function weekdayName(m, d) {
    var p = String(m || '').split('-');
    var dt = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, d);
    return dt.toLocaleDateString('en-GB', { weekday: 'long' });
  }
  function modeNote(r, d, mode, short) {
    var iso = dateOf(r.month, d);
    if (mode === 'auto') {
      var map = hourlyDay(iso);
      var found = Object.keys(map).length;
      return short
        ? (found ? 'Filled from the Hourly report of ' + iso + ' (' + found + ' ' + (found === 1 ? 'worker' : 'workers') + ' found). A typed number still wins.'
                 : 'No Hourly report for ' + iso + ' yet, so this row stays empty until one is filled or you type a number.')
        : (found ? 'This day is filled from the Hourly report of ' + iso + ' for PG ' + (cur.pg || '\u2014') + ' \u00b7 ' + (cur.line || 'this line') + '. A number you type here replaces the hourly one for this worker only.'
                 : 'No Hourly report for ' + iso + ' yet. The row fills itself as soon as that day is saved in the Hourly tab, and anything you type now still wins.');
    }
    return short
      ? 'Typed by hand. This row does not read the Hourly report.'
      : 'This day is typed by hand. Switching it back to Auto keeps every number typed here and adds the hourly ones where nothing was typed.';
  }

  function openCell(d, i) {
    var r = rec(), w = r.workers[i];
    if (!w) return;
    dayCur.d = d; dayCur.i = i;
    var m = modeOf(r, d);
    var cell = valueOf(r, d, i);
    $('#mcTitle').textContent = 'Day ' + d + ' \u00b7 ' + (String(w.name || '').trim() || 'Worker ' + (i + 1));
    $('#mcSub').textContent = (String(w.stage || '').trim() || 'no stage') + ' \u00b7 tgt ' + (num(w.target) ? fmt(w.target) : '0');
    $('#mcWho').textContent = String(w.name || '').trim() || 'this worker';
    $('#mcInput').value = cell ? String(cell.v) : '';
    setSeg('#mcMode', m);
    $('#mcModeNote').textContent = modeNote(r, d, m, true);
    updateCellEff();
    $('#monCellDlg').showModal();
    setTimeout(function () { var el = $('#mcInput'); el.focus(); el.select(); }, 90);
  }

  function updateCellEff() {
    var r = rec(), w = r.workers[dayCur.i] || {};
    var t = num(w.target);
    var raw = digits($('#mcInput').value).trim();
    if (raw === '') { $('#mcEff').innerHTML = ''; return; }
    var v = num(raw);
    if (!t) { $('#mcEff').innerHTML = '<b>' + fmt(v) + '</b> \u00b7 no target set for this worker'; return; }
    var p = v / t * 100;
    $('#mcEff').innerHTML = '<b>' + fmt(v) + '</b> of ' + fmt(t) + ' \u00b7 <span class="' + effState(p) + '">' + Math.round(p) + '% efficiency</span>';
  }

  function saveCell(next) {
    var r = rec(), d = dayCur.d, i = dayCur.i;
    var raw = digits($('#mcInput').value).trim();
    setTyped(r, d, i, raw === '' ? null : num(raw));
    if (next) {
      var W = r.workers.length, ni = i + 1, nd = d;
      if (ni >= W) { ni = 0; nd = d + 1; }
      if (nd > daysInMonth(r.month)) { $('#monCellDlg').close(); render(); return; }
      render();
      openCell(nd, ni);
      return;
    }
    $('#monCellDlg').close();
    render();
  }

  function openDay(d) {
    var r = rec();
    dayCur.d = d;
    var m = modeOf(r, d);
    $('#mdTitle').textContent = 'Day ' + d;
    $('#mdSub').textContent = weekdayName(r.month, d);
    setSeg('#mdMode', m);
    $('#mdNote').textContent = modeNote(r, d, m, false);
    syncClearTyped();
    $('#monDayDlg').showModal();
  }

  function stageSuggestions() {
    var out = [], seen = {};
    var add = function (s) {
      var v = String(s == null ? '' : s).trim();
      if (!v || seen[norm(v)]) return;
      seen[norm(v)] = 1;
      out.push(v);
    };
    try {
      var db = JSON.parse(localStorage.getItem(STAGE_DB) || '{}');
      (db.custom || []).forEach(function (s) { add(s && s.ar); });
    } catch (e) {}
    var all = hourlyReports();
    Object.keys(all).forEach(function (k) {
      var r = all[k];
      ((r && r.rows) || []).forEach(function (row) { add(row.stage); });
    });
    ['Shoulder', 'Neck', 'Sleeves', 'Side seam', 'Hemming', 'Collar', 'Cuff', 'Placket', 'Bottom hem', 'QC', 'Ironing', 'Packing']
      .forEach(add);
    return out.slice(0, 24);
  }

  function openStage(i) {
    var r = rec(), w = r.workers[i];
    if (!w) return;
    stageCur = i;
    $('#msTitle').textContent = 'Stage';
    $('#msSub').textContent = String(w.name || '').trim() || 'Worker ' + (i + 1);
    $('#msInput').value = String(w.stage || '');
    $('#msList').innerHTML = stageSuggestions().map(function (s) {
      return '<button type="button" data-stage="' + esc(s) + '">' + esc(s) + '</button>';
    }).join('');
    $('#monStageDlg').showModal();
    setTimeout(function () { $('#msInput').focus(); }, 90);
  }

  function commitStage(v) {
    var r = rec(), w = r.workers[stageCur];
    if (!w) return;
    w.stage = String(v || '').trim();
    r.updated = Date.now();
    saveStore();
    $('#monStageDlg').close();
    render();
  }

  /* ---------------- export + print ---------------- */
  function monthMatrix(r) {
    var n = daysInMonth(r.month), autoMap = {};
    var rows = [];
    rows.push(['ALEX APPARELS', 'Monthly Production Report']);
    rows.push(['Month', monthLabel(r.month), 'PG', r.pg || '', 'Line', r.line || '']);
    rows.push([]);
    var head1 = ['Day', 'Weekday', 'Source'], head2 = ['', '', ''];
    r.workers.forEach(function (w) {
      head1.push(String(w.name || '').trim() || 'Worker', '');
      head2.push(String(w.stage || '').trim() || '', num(w.target) ? 'tgt ' + fmt(w.target) : 'no target');
    });
    rows.push(head1);
    rows.push(head2);
    for (var d = 1; d <= n; d++) {
      var iso = dateOf(r.month, d);
      if (!autoMap[iso]) autoMap[iso] = hourlyDay(iso);
      var row = [d, weekdayLetter(r.month, d), modeOf(r, d) === 'auto' ? 'A' : 'M'];
      for (var i = 0; i < r.workers.length; i++) {
        var t = num(r.workers[i].target);
        var c = valueOf(r, d, i, autoMap[iso]);
        row.push(c ? Math.round(c.v * 100) / 100 : '');
        row.push(c && t ? Math.round(c.v / t * 1000) / 10 : '');
      }
      rows.push(row);
    }
    var T = monthTotals(r);
    var tot = ['Total', '', ''];
    T.workers.forEach(function (t) { tot.push(Math.round(t.total * 100) / 100, t.eff == null ? '' : Math.round(t.eff * 10) / 10); });
    rows.push(tot);
    rows.push([]);
    rows.push(['Worker', 'Stage', 'Target / day', 'Days', 'Total output', 'Average efficiency %']);
    T.workers.forEach(function (t, i) {
      var w = r.workers[i];
      rows.push([String(w.name || '').trim() || 'Worker ' + (i + 1), String(w.stage || '').trim(), num(w.target),
        t.days, Math.round(t.total * 100) / 100, t.eff == null ? '' : Math.round(t.eff * 10) / 10]);
    });
    rows.push(['All workers', '', '', '', Math.round(T.total * 100) / 100, T.eff == null ? '' : Math.round(T.eff * 10) / 10]);
    rows.push([]);
    rows.push(['Source A = the row is filled from that day\'s Hourly report, M = typed here.']);
    return rows;
  }

  function csvOf(r) {
    var cell = function (v) {
      var str = String(v == null ? '' : v);
      if (typeof v === 'string' && (/^\s*[=+@-]/.test(str) || /^[\t\r\n]/.test(str))) str = "'" + str;
      return '"' + str.replace(/"/g, '""') + '"';
    };
    return '\uFEFF' + monthMatrix(r).map(function (row) { return row.map(cell).join(','); }).join('\r\n');
  }

  function colRef(i) {
    var s = '', n = i + 1;
    while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function xesc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function sheetXml(rows) {
    var out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
    rows.forEach(function (row, ri) {
      out += '<row r="' + (ri + 1) + '">';
      row.forEach(function (v, ci) {
        if (v == null || v === '') return;
        var ref = colRef(ci) + (ri + 1);
        if (typeof v === 'number' && isFinite(v)) out += '<c r="' + ref + '"><v>' + v + '</v></c>';
        else out += '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xesc(v) + '</t></is></c>';
      });
      out += '</row>';
    });
    return out + '</sheetData></worksheet>';
  }
  function xlsxOf(r) {
    var files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Monthly" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml(monthMatrix(r)) }
    ];
    return window.XLSXBuilder.zip(files);
  }

  function fileName(ext) {
    var base = 'Alex_Monthly_' + (cur.month || todayISO().slice(0, 7));
    if (cur.pg) base += '_PG_' + String(cur.pg).replace(/[^\w-]+/g, '_');
    if (cur.line) base += '_' + String(cur.line).replace(/[^\w-]+/g, '_');
    return base + '.' + ext;
  }

  function saveBlob(blob, name) {
    try {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 4000);
      return true;
    } catch (e) { return false; }
  }

  function exportMonth(kind) {
    var r = rec();
    $('#monExpDlg').close();
    if (kind === 'print') { doPrintMonth(); return; }
    if (kind === 'csv') {
      if (saveBlob(new Blob([csvOf(r)], { type: 'text/csv;charset=utf-8' }), fileName('csv'))) flash('CSV saved to your downloads');
      return;
    }
    try {
      var bytes = xlsxOf(r);
      if (saveBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName('xlsx'))) flash('Excel workbook saved to your downloads');
    } catch (e) { flash('Excel export failed: ' + e.message); }
  }

  function flash(msg) {
    var t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(flash.t);
    flash.t = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  function prepareMonthPrint() {
    var r = rec(), T = monthTotals(r), n = daysInMonth(r.month), autoMap = {};
    var brand = $('.print-head .ph-brand span');
    if (brand) brand.textContent = 'Monthly Production Report';
    $('#phMeta').innerHTML = [['Month', monthLabel(r.month)], ['#PG', r.pg], ['Line', r.line], ['Workers', String(r.workers.length)], ['Days', String(n)]]
      .map(function (x) { return '<div><i>' + x[0] + '</i><b dir="auto">' + esc(x[1]) + '</b></div>'; }).join('');

    var W = r.workers.length || 1;
    var dayW = 8, colW = (100 - dayW) / (2 * W);
    var cols = ['<col style="width:' + dayW + '%">'];
    for (var c = 0; c < 2 * W; c++) cols.push('<col style="width:' + colW.toFixed(3) + '%">');

    var h1 = '<th rowspan="2" scope="col">Day</th>' + r.workers.map(function (w) {
      return '<th colspan="2" scope="col"><span class="pm-name">' + esc(String(w.name || '').trim() || 'Worker') + '</span>' +
        '<span class="pm-sub">' + esc(String(w.stage || '').trim() || 'no stage') + ' \u00b7 tgt ' + (num(w.target) ? fmt(w.target) : '0') + '</span></th>';
    }).join('');
    var h2 = r.workers.map(function () { return '<th scope="col">Output</th><th scope="col">Eff %</th>'; }).join('');

    var body = '';
    for (var d = 1; d <= n; d++) {
      var iso = dateOf(r.month, d);
      if (!autoMap[iso]) autoMap[iso] = hourlyDay(iso);
      var m = modeOf(r, d);
      body += '<tr><td class="pm-day">' + d + '<span>' + weekdayLetter(r.month, d) + '\u00b7' + (m === 'auto' ? 'A' : 'M') + '</span></td>';
      for (var i = 0; i < r.workers.length; i++) {
        var t = num(r.workers[i].target);
        var cell = valueOf(r, d, i, autoMap[iso]);
        body += '<td>' + (cell ? fmt(cell.v) : '') + '</td><td>' + (cell && t ? Math.round(cell.v / t * 100) + '%' : '') + '</td>';
      }
      body += '</tr>';
    }
    var foot = '<tr><td>Total</td>' + T.workers.map(function (t) {
      return '<td>' + (t.days ? fmt(t.total) : '') + '</td><td>' + (t.eff == null ? '' : t.eff.toFixed(1) + '%') + '</td>';
    }).join('') + '</tr>';

    var sum = '<div class="pm-sum">' +
      '<div><i>Total output</i><b>' + (T.total ? fmt(T.total) : '\u2014') + '</b></div>' +
      '<div><i>Average efficiency</i><b>' + (T.eff == null ? '\u2014' : T.eff.toFixed(1) + '%') + '</b></div>' +
      '<div><i>Workers</i><b>' + r.workers.length + '</b></div>' +
      '</div>' +
      '<p class="pm-legend">A = filled from that day\u2019s Hourly report \u00b7 M = typed here \u00b7 efficiency = actual \u00f7 that worker\u2019s day target</p>';

    $('#paperTable').innerHTML = '<table class="paper-month"><colgroup>' + cols.join('') + '</colgroup>' +
      '<thead><tr>' + h1 + '</tr><tr>' + h2 + '</tr></thead><tbody>' + body + '</tbody><tfoot>' + foot + '</tfoot></table>' + sum;

    $('#printNote').textContent = 'A = filled from that day\u2019s Hourly report, M = typed here. Generated ' +
      new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) +
      ' \u00b7 Alex Apparels monthly production report';
  }

  function doPrintMonth() {
    prepareMonthPrint();
    setTimeout(function () { window.print(); }, 60);
  }

  /* ---------------- tab ---------------- */
  function setTab(which) {
    isMonthly = which === 'monthly';
    document.body.setAttribute('data-tab', isMonthly ? 'monthly' : 'hourly');
    $$('#monTabs button').forEach(function (b) {
      var on = b.getAttribute('data-tab') === which;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    try { localStorage.setItem(TAB_KEY, which); } catch (e) {}
    if (isMonthly) {
      render();
    } else {
      var brand = $('.print-head .ph-brand span');
      if (brand) brand.textContent = 'Hourly Production Report';
      var paper = $('#paperTable');
      if (paper) paper.innerHTML = '';
    }
    window.scrollTo(0, 0);
  }

  /* ---------------- workers ---------------- */
  function addWorker() {
    var r = rec();
    if (r.workers.length >= 10) { flash('10 workers is the most one month holds'); return; }
    r.workers.push({ id: 'w' + (++r.seq), name: '', stage: '', target: 0 });
    r.updated = Date.now();
    saveStore();
    render();
    setTimeout(function () { var el = $$('#monThead .mnm').pop(); if (el) el.focus(); }, 80);
  }

  function removeWorker(i) {
    var r = rec();
    if (r.workers.length <= 1) { flash('Keep at least one worker'); return; }
    var w = r.workers[i];
    if (!w) return;
    if (!confirm('Remove ' + (String(w.name || '').trim() || 'this worker') + ' and their numbers from this month?')) return;
    var id = w.id;
    r.workers.splice(i, 1);
    Object.keys(r.days).forEach(function (d) {
      if (r.days[d] && typeof r.days[d] === 'object') {
        delete r.days[d][id];
        if (!Object.keys(r.days[d]).length) delete r.days[d];
      }
    });
    r.updated = Date.now();
    saveStore();
    render();
  }

  /* ---------------- events ---------------- */
  function closeOnBackdrop(dlg) {
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
  }

  function wire() {
    $('#monTabs').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]');
      if (b) setTab(b.getAttribute('data-tab'));
    });

    $('#monMonth').addEventListener('change', function () {
      if (!this.value) return;
      cur.month = this.value;
      writeSel();
      render();
    });
    $('#monPg').addEventListener('change', function () {
      cur.pg = String(this.value || '').trim();
      writeSel();
      render();
    });
    $('#monLine').addEventListener('change', function () {
      cur.line = String(this.value || '').trim();
      writeSel();
      render();
    });

    $('#monThead').addEventListener('input', function (e) {
      var el = e.target, r = rec();
      if (el.classList.contains('mnm')) {
        var w = r.workers[+el.getAttribute('data-w')];
        if (w) { w.name = el.value; r.updated = Date.now(); saveStore(); }
      } else if (el.classList.contains('mtgi')) {
        var w2 = r.workers[+el.getAttribute('data-w')];
        if (w2) { w2.target = num(digits(el.value)); r.updated = Date.now(); saveStore(); }
      }
    });
    $('#monThead').addEventListener('change', function (e) {
      if (e.target.classList.contains('mnm') || e.target.classList.contains('mtgi')) render();
    });

    $('#monTable').addEventListener('click', function (e) {
      var t;
      if ((t = e.target.closest('#monAddWorker'))) { addWorker(); return; }
      if ((t = e.target.closest('.mstg'))) { openStage(+t.getAttribute('data-w')); return; }
      if ((t = e.target.closest('td.mcell'))) { openCell(+t.getAttribute('data-d'), +t.getAttribute('data-w')); return; }
      if ((t = e.target.closest('td.mday')) && t.hasAttribute('data-d')) openDay(+t.getAttribute('data-d'));
    });

    $('#monAllAuto').addEventListener('click', function () { setAllModes('auto'); render(); flash('Every day now follows its Hourly report'); });
    $('#monAllManual').addEventListener('click', function () { setAllModes('manual'); render(); flash('Every day is now typed here, numbers kept'); });

    $('#mcMode').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-mode]');
      if (b) applyMode('#mcMode', b.getAttribute('data-mode'));
    });
    $('#mdMode').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-mode]');
      if (b) applyMode('#mdMode', b.getAttribute('data-mode'));
    });
    $('#mcInput').addEventListener('input', updateCellEff);
    $('#mcInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); saveCell(false); } });
    $('#mcSave').addEventListener('click', function () { saveCell(false); });
    $('#mcNext').addEventListener('click', function () { saveCell(true); });
    $('#mcClear').addEventListener('click', function () { $('#mcInput').value = ''; saveCell(false); });
    $('#mcCancel').addEventListener('click', function () { $('#monCellDlg').close(); });
    $('#mcClose').addEventListener('click', function () { $('#monCellDlg').close(); });
    closeOnBackdrop($('#monCellDlg'));

    $('#mdDone').addEventListener('click', function () { $('#monDayDlg').close(); });
    $('#mdClose').addEventListener('click', function () { $('#monDayDlg').close(); });
    closeOnBackdrop($('#monDayDlg'));
    $('#mdClearTyped').addEventListener('click', function () {
      var r = rec(), d = dayCur.d;
      delete r.days[d];
      r.mode[d] = 'auto';
      r.updated = Date.now();
      saveStore();
      render();
      $('#mdNote').textContent = modeNote(r, d, 'auto', false);
      syncClearTyped();
    });

    $('#msList').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-stage]');
      if (b) commitStage(b.getAttribute('data-stage'));
    });
    $('#msSave').addEventListener('click', function () { commitStage($('#msInput').value); });
    $('#msClear').addEventListener('click', function () { commitStage(''); });
    $('#msRemove').addEventListener('click', function () { $('#monStageDlg').close(); removeWorker(stageCur); });
    $('#msClose').addEventListener('click', function () { $('#monStageDlg').close(); });
    $('#msInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); commitStage(this.value); } });
    closeOnBackdrop($('#monStageDlg'));

    /* the hourly report rebuilds its own paper sheet on beforeprint; this runs
       after it, so printing from the Monthly tab prints the month instead */
    window.addEventListener('beforeprint', function () { if (isMonthly) prepareMonthPrint(); });

    $('#monExportBtn').addEventListener('click', function () { $('#monExpDlg').showModal(); });
    $('#monPrintBtn').addEventListener('click', doPrintMonth);
    $('#meClose').addEventListener('click', function () { $('#monExpDlg').close(); });
    closeOnBackdrop($('#monExpDlg'));
    $('#monExpDlg').addEventListener('click', function (e) {
      var o = e.target.closest('.opt');
      if (o) exportMonth(o.getAttribute('data-exp'));
    });
  }

  function syncClearTyped() {
    var r = rec(), d = dayCur.d;
    var day = r.days[d] || {};
    var has = Object.keys(day).length > 0;
    var btn = $('#mdClearTyped');
    if (btn) btn.hidden = !(has && modeOf(r, d) === 'auto');
  }

  function applyMode(seg, mode) {
    var r = rec(), d = dayCur.d;
    setMode(r, d, mode);
    setSeg(seg, modeOf(r, d));
    if (seg === '#mcMode') {
      var cell = valueOf(r, d, dayCur.i);
      if (typed(r, d, dayCur.i) == null) $('#mcInput').value = cell ? String(cell.v) : '';
      $('#mcModeNote').textContent = modeNote(r, d, modeOf(r, d), true);
      updateCellEff();
    } else {
      $('#mdNote').textContent = modeNote(r, d, modeOf(r, d), false);
      syncClearTyped();
    }
    render();
  }

  /* ---------------- selection ---------------- */
  function readSel() {
    try { return JSON.parse(localStorage.getItem('alexMonthlySel_v1')) || {}; } catch (e) { return {}; }
  }
  function writeSel() {
    try { localStorage.setItem('alexMonthlySel_v1', JSON.stringify(cur)); } catch (e) {}
  }

  function appDefaults() {
    var out = {};
    try {
      var raw = localStorage.getItem('alexCurrentReport_v1');
      if (raw) {
        var p = JSON.parse(raw);
        if (Array.isArray(p) && p.length >= 3) { out.date = p[0]; out.line = p[1]; out.pg = p[2]; }
      }
    } catch (e) {}
    if (!out.date) {
      var all = hourlyReports();
      var keys = Object.keys(all).filter(function (k) { return all[k] && all[k].date; });
      keys.sort(function (a, b) { return String(all[b].date).localeCompare(String(all[a].date)); });
      if (keys.length) { out.date = all[keys[0]].date; out.line = all[keys[0]].hall; out.pg = all[keys[0]].pg; }
    }
    return out;
  }

  /* ---------------- boot ---------------- */
  function init() {
    if (!$('#main')) return;
    injectCSS();
    injectDOM();
    loadStore();

    var sel = readSel(), dflt = appDefaults();
    cur.month = /^\d{4}-\d{2}$/.test(sel.month || '') ? sel.month : String(dflt.date || todayISO()).slice(0, 7);
    cur.pg = sel.pg != null ? String(sel.pg) : String(dflt.pg || '');
    cur.line = sel.line != null ? String(sel.line) : String(dflt.line || '');
    writeSel();

    wire();

    var tab = 'hourly';
    try { tab = localStorage.getItem(TAB_KEY) || 'hourly'; } catch (e) {}
    setTab(tab === 'monthly' ? 'monthly' : 'hourly');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.MonthlyTab = { open: function () { setTab('monthly'); }, render: render };
})();
