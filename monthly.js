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
  var isSheet = false;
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
  var personState = null;
  /* a sheet holds something once a worker has a name, an ID or hours, or a day
     has a number in it. Opening the tab must not create an empty sheet in the
     account, so nothing is sent until this is true. */
  function sheetHasData(r) {
    if (!r) return false;
    var days = r.days || {};
    if (Object.keys(days).length) return true;
    var workers = r.workers || [], sheets = r.sheets || {};
    for (var i = 0; i < workers.length; i++) {
      var w = workers[i] || {}, st = sheets[w.id] || {};
      var hrs = st.hours || {};
      var any = Object.keys(hrs).some(function (d) { return (hrs[d] || []).some(function (x) { return x !== '' && x != null; }); });
      if (any) return true;
    }
    return false;
  }

  function saveStore() {
    if (personState) return true;
    try {
      localStorage.setItem(MON_DB, JSON.stringify(store));
      /* a second, debounced copy for the shared account (off by default) */
      try {
        var k = recKey(cur.month, cur.pg, cur.line);
        if (window.Cloud && store[k] && sheetHasData(store[k])) window.Cloud.note('sheet', k, store[k]);
      } catch (e2) {}
      return true;
    }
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
    if (personState) return personState.hourly;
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

  /* hours actually worked: how many of the nine hour slots that day's Hourly
     row carries for each worker. Two rows for one worker on one day (the line
     switched style mid-day) are counted once per slot, never twice. */
  function hourlyHoursDay(iso) {
    var sets = {}, out = {};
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
        if (!sets[nm]) sets[nm] = {};
        var v = row.v || {};
        Object.keys(v).forEach(function (h) {
          var a = v[h];
          if (a == null || a === '') return;
          if (Array.isArray(a) && !a.some(function (p) { return Array.isArray(p) && num(p[1]); })) return;
          sets[nm][h] = 1;
        });
      });
    });
    Object.keys(sets).forEach(function (nm) { out[nm] = Object.keys(sets[nm]).length; });
    return out;
  }

  /* one day's worked hours for one worker of the monthly grid */
  var hoursDayCache = {};
  function hoursOf(w, iso) {
    var nm = norm(w && w.name);
    if (!nm) return 0;
    if (!hoursDayCache[iso]) hoursDayCache[iso] = hourlyHoursDay(iso);
    return hoursDayCache[iso][nm] || 0;
  }

  /* the target one worker's day is measured against: the nine-hour day target
     split into hours, times the hours actually worked. A day with no Hourly
     row keeps the whole day target. */
  function dayTargetFor(w, iso) {
    var t = num(w && w.target);
    if (!t) return 0;
    var hrs = hoursOf(w, iso);
    return hrs ? t / SHIFT_HOURS * hrs : t;
  }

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
    return out;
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
    for (var d = 1; d <= n; d++) {
      var iso = dateOf(r.month, d);
      if (!auto[iso]) auto[iso] = hourlyDay(iso);
      var c = valueOf(r, d, i, auto[iso]);
      if (!c) continue;
      total += c.v;
      days++;
      /* prorated: five hours worked is measured against five hours, not nine */
      tgt += dayTargetFor(w, iso);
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
      'body[data-tab="sheet"] .mbar{display:flex}',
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
      '}',
      '#sheetView{display:none;flex-direction:column;gap:12px;padding-bottom:calc(var(--bar-h) + 16px)}',
      'body[data-tab="sheet"] #sheetView{display:flex}',
      'body[data-tab="sheet"] .strip,body[data-tab="sheet"] .breakbar,body[data-tab="sheet"] .chart-card,body[data-tab="sheet"] .lines-sec,body[data-tab="sheet"] .page-foot,body[data-tab="sheet"] .actionbar{display:none!important}',
      '@media (min-width:900px){#sheetView{grid-column:1 / -1}}',
      '.spick{padding:11px 12px 12px;display:flex;flex-direction:column;gap:9px}',
      '.spick .mrow{display:grid;grid-template-columns:1fr 1fr;gap:9px}',
      '.spick .mrow.one{grid-template-columns:1fr;gap:6px}',
      '.spick select{height:40px;font-size:13.5px;font-weight:650;border:1px solid var(--line-2);border-radius:var(--r-1);background:var(--canvas-2);padding:0 10px;font-family:inherit;width:100%;color:var(--ink)}',
      '.swk-btns{display:flex;gap:6px}',
      '.swk-btns .btn{height:34px;padding:0 10px;font-size:11.5px;font-weight:700;flex:1 1 0}',
      '.sh-wrap{position:relative;overflow-x:auto;border-top:1px solid var(--line)}',
      'table.shtab{border-collapse:separate;border-spacing:0;table-layout:fixed;width:1000px;font-size:10px}',
      'table.shtab th,table.shtab td{padding:0;text-align:center;vertical-align:middle;border-bottom:1px solid #eef1f4;height:30px}',
      'table.shtab thead th{background:#f7f9fb;border-bottom:1px solid var(--line-2);font-size:7.4px;font-weight:750;letter-spacing:.02em;color:var(--ink-3);height:32px}',
      'table.shtab tr.we td{background:#eff3f6}',
      'th.sh-date{position:sticky;left:0;z-index:3;background:#f2f5f8;width:62px}',
      'td.sh-date{position:sticky;left:0;z-index:2;background:#f7f9fb;width:62px;font-weight:750;color:var(--ink-2);font-size:9.5px}',
      'table.shtab tr.we td.sh-date{background:#e7edf2}',
      'th.sh-op,td.sh-op{width:80px;text-align:start;padding-left:5px!important;font-size:8.6px;color:var(--ink-2)}',
      'th.sh-ht,td.sh-ht{width:50px;font-size:8.8px;color:var(--ink-3)}',
      'th.sh-h{width:42px}',
      '.sh-in{width:100%;height:28px;border:0;background:transparent;font-family:inherit;font-size:9.5px;font-weight:650;text-align:center;color:var(--ink);padding:0}',
      '@media (max-width:640px){table.shtab{width:535px;table-layout:fixed}th.sh-ht,td.sh-ht{display:none}th.sh-date,td.sh-date{width:40px;font-size:8px}th.sh-op,td.sh-op{width:40px}th.sh-h,td.sh-h{width:31px}.sh-in{font-size:11px;height:34px;letter-spacing:0}table.shtab th.sh-h,table.shtab td.sh-h{border-left:1px solid #e3e8ee}.sh-op-in{font-size:7.4px;padding:0 2px}table.shtab thead th{font-size:6.2px}.shtab td,.shtab th{padding-top:2px;padding-bottom:2px}}',
      '.sh-in:focus{outline:none;background:#fff;box-shadow:inset 0 0 0 2px rgba(31,94,255,.35)}',
      '.sh-op-in{width:100%;height:26px;border:0;background:transparent;font-family:inherit;font-size:8.6px;color:var(--ink-2);padding:0 4px;text-align:start}',
      '.sh-op-in:focus{outline:none;background:#fff;box-shadow:inset 0 0 0 2px rgba(31,94,255,.35)}',
      '.sh-rm{display:block;font-size:7.6px;line-height:1.25;font-style:italic;color:var(--ink-3);padding:0 4px 2px;word-break:break-word}',
      '.sh-rm-2{color:#8a6d3b}',
      '.mhint .sub.warn{color:#a0522d}',
      '#grid col.c-line{width:10.5%}#grid col.c-wid{width:5.8%}.fld-wid{max-width:120px}',
      'table.grid col.c-wid{width:5.8%}',
      'th.sh-n,td.sh-n{width:58px;font-size:9.2px;font-weight:700;color:var(--ink-2)}',
      'td.sh-prod{color:var(--ink);font-weight:750}',
      'td.sh-diff.pos{color:var(--good)}td.sh-diff.neg{color:var(--bad)}',
      'td.sh-eff.good{color:var(--good)}td.sh-eff.warn{color:var(--warn)}td.sh-eff.bad{color:var(--bad)}',
      'tr.sh-tot td{background:#eef4fa;border-top:2px solid var(--brand);height:36px;font-weight:750;color:var(--brand);font-size:9.6px}',
      'td.sh-date .sh-st{display:block;font-size:7px;font-weight:750;color:var(--brand-2);line-height:1.1}',
      '@media print{',
      '#sheetView{display:none!important}body[data-tab="sheet"] .lines-sec{display:none!important}',
      'body[data-tab="sheet"] .print-head{display:none!important}',
      '.paper-sheet{font-size:7pt}',
      '.paper-sheet.pb{break-after:page;page-break-after:always}',
      '.ps-top{display:flex;align-items:flex-start;justify-content:space-between;gap:6mm;margin-bottom:2mm}',
      '.ps-brand strong{display:block;font-size:11pt;font-weight:800;letter-spacing:.06em}',
      '.ps-brand span{display:block;font-size:6pt;letter-spacing:.12em;text-transform:uppercase;color:#444;margin-top:.5mm}',
      '.ps-meta{border-collapse:collapse;font-size:6.2pt}',
      '.ps-meta td{border:.5pt solid #9aa5b1;padding:.8mm 1.8mm;min-width:24mm}',
      '.ps-meta i{display:block;font-style:normal;font-size:4.8pt;letter-spacing:.08em;color:#666;font-weight:700;margin-bottom:.4mm}',
      '.ps-meta b{display:block;font-weight:700;line-height:1.3}',
      '.ps-grid{border-collapse:collapse;table-layout:fixed;width:100%;font-size:6.2pt}',
      '.ps-grid th,.ps-grid td{border:.5pt solid #9aa5b1;padding:.55mm .3mm;text-align:center;line-height:1.18;overflow-wrap:anywhere;break-inside:avoid}',
      '.ps-grid th{background:#edf0f3;font-size:5.4pt;font-weight:700;print-color-adjust:exact;-webkit-print-color-adjust:exact}',
      '.ps-rm{display:block;font-style:italic;font-size:5.2pt;color:#444;margin-top:.4mm}',
      '.ps-grid td.lft{text-align:start}',
      '.ps-grid tr.we td{background:#d9e0e6;print-color-adjust:exact;-webkit-print-color-adjust:exact}',
      '.ps-grid tfoot td{background:#edf0f3;font-weight:700;print-color-adjust:exact;-webkit-print-color-adjust:exact}',
      '.ps-note{margin-top:1.2mm;font-size:5.4pt;color:#555}',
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
      '<button type="button" role="tab" data-tab="sheet" aria-selected="false">Worker sheet</button>';
    main.insertBefore(tabs, main.firstChild);

    var view = document.createElement('section');
    view.id = 'monView';
    view.innerHTML = [
      '<section class="card mpick">',
      '  <div class="mrow">',
      '    <label class="fld"><span>Month</span><input id="monMonth" type="month" autocomplete="off"></label>',
      '    <label class="fld"><span>Style</span><input id="monPg" dir="auto" list="monPgList" placeholder="No style" autocomplete="off"></label>',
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
      '  <p class="hint">Every name, stage, target and number is editable. A day set to Auto follows that day&rsquo;s hourly report for this style and line; switch it to Manual and the numbers stay exactly as they are.</p>',
      '</section>',
      '<div class="mbar"><div class="mbar-in">',
      '  <button class="btn btn-primary" id="monExportBtn"><svg class="bi" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 13.5V3.6M6.6 10.2 10 13.6l3.4-3.4M4 15.2v1.2h12v-1.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>Export month</button>',
      '  <button class="btn" id="monPrintBtn"><svg class="bi" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 7.5V3.5h8v4M6 15.5H4.5v-6h11v6H14M6 12h8v4.5H6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>Print</button>',
      '</div></div>'
    ].join('\n');
    main.appendChild(view);

    var sheet = document.createElement('section');
    sheet.id = 'sheetView';
    sheet.innerHTML = [
      '<section class="card spick">',
      '  <div class="mrow one"><label class="fld"><span>Worker</span><input id="sheetWhoSearch" type="search" dir="auto" autocomplete="off" placeholder="Search a worker by name or ID"></label>',
      '  </div>',
      '  <div class="mrow one"><label class="fld"><span>Pick a worker</span><select id="sheetWho"></select></label>',
      '    <div class="swk-btns"><button type="button" class="btn" id="sheetAddWorker">+ Worker</button><button type="button" class="btn" id="sheetDelWorker">Remove</button></div>',
      '  </div>',
      '  <div class="mrow" id="sheetFields"></div>',
      '  <div class="mhint"><span>One page per worker in the PDF, the Excel and Print</span><span class="sub" id="sheetHint">the hourly numbers come from that worker&rsquo;s Hourly entries and stay editable</span></div>',
      '</section>',
      '<section class="card mg">',
      '  <div class="mg-head"><h2 id="sheetSum">Worker sheet</h2><span class="sw">9 hours a day</span></div>',
      '  <div class="sh-wrap"><table class="shtab"><thead id="sheetHead"></thead><tbody id="sheetBody"></tbody><tfoot id="sheetFoot"></tfoot></table></div>',
      '  <div class="ghint">Grey rows are Fridays. Tap any hour to change it &middot; target = hour target &times; hours worked &middot; efficiency = production &divide; target. The bottom row adds up the days: its efficiency is the month&rsquo;s production &divide; the month&rsquo;s target, not an average of the day percentages.</div>',
      '</section>',
      '<div class="mbar"><div class="mbar-in">',
      '  <button class="btn" id="sheetPullBtn">Pull from Hourly</button>',
      '  <button class="btn btn-primary" id="sheetPdfBtn">PDF</button>',
      '  <button class="btn" id="sheetXlsBtn">Excel</button>',
      '  <button class="btn" id="sheetPrintBtn">Print</button>',
      '</div></div>'
    ].join('\n');
    main.appendChild(sheet);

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
      '    <button class="opt" data-exp="pdf"><span class="opt-ico opt-pdf" aria-hidden="true">PDF</span><span class="opt-txt"><b>PDF document</b><small>One A4 landscape page with the whole month, the totals and the signature line</small></span><span class="opt-go" aria-hidden="true">&rsaquo;</span></button>',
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
    var t = dayTargetFor(w, dateOf(r.month, d));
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
    hoursDayCache = {};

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
        : (found ? 'This day is filled from the Hourly report of ' + iso + ' for style ' + (cur.pg || '\u2014') + ' \u00b7 ' + (cur.line || 'this line') + '. A number you type here replaces the hourly one for this worker only.'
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
    var t = dayTargetFor(w, dateOf(r.month, dayCur.d));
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
    return out;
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
    rows.push(['Month', monthLabel(r.month), 'Style', r.pg || '', 'Line', r.line || '']);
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
  /* ---------- Excel export: a real formatted table ---------- */
  var XL = { title: 1, label: 11, labelPlain: 2, value: 3, head: 4, text: 5, num: 6, day: 7, totText: 8, totNum: 9, note: 10 };

  var XL_STYLESHEET =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="6">' +
        '<font><sz val="11"/><color rgb="FF0F1720"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="11"/><color rgb="FF0F1720"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="12"/><color rgb="FF0F1720"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><sz val="9"/><color rgb="FF66727F"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="9"/><color rgb="FF66727F"/><name val="Calibri"/><family val="2"/></font>' +
      '</fonts>' +
      '<fills count="5">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF0F1720"/><bgColor indexed="64"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F5"/><bgColor indexed="64"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF7F9FB"/><bgColor indexed="64"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="2">' +
        '<border><left/><right/><top/><bottom/><diagonal/></border>' +
        '<border>' +
          '<left style="thin"><color rgb="FFAAB6C2"/></left>' +
          '<right style="thin"><color rgb="FFAAB6C2"/></right>' +
          '<top style="thin"><color rgb="FFAAB6C2"/></top>' +
          '<bottom style="thin"><color rgb="FFAAB6C2"/></bottom>' +
          '<diagonal/>' +
        '</border>' +
      '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="12">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" shrinkToFit="1"/></xf>' +
        '<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" shrinkToFit="1"/></xf>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" indent="1"/></xf>' +
        '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="5" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" shrinkToFit="1"/></xf>' +
      '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  /* which part of the table a row is: the rows themselves are untouched, this
     only decides how each cell is drawn */
  function xlRoleOf(row, inTable) {
    if (!row || !row.length) return 'blank';
    var a = String(row[0] == null ? '' : row[0]).trim().toUpperCase();
    if (a === 'ALEX APPARELS') return 'title';
    if (a === 'WORKER NAME' || a === 'POSITION' || a === 'STYLES' || a === 'MONTH') return 'meta';
    if (a === 'DATE' || a === 'DAY' || a === 'WORKER') return 'head';
    if (a === 'TOTAL' || a === 'ALL WORKERS') return 'total';
    if (inTable && (row[0] == null || row[0] === '') && (row[1] == null || row[1] === '') && (row[2] == null || row[2] === '')) return 'head';
    if (inTable) return 'day';
    return 'other';
  }

  function xlStyleAt(role, ci, ri) {
    if (role === 'title') return ci === 0 ? XL.title : (ci === 1 ? XL.value : XL.note);
    if (role === 'meta') return ci % 2 === 0 ? XL.label : XL.value;
    if (role === 'head') return XL.head;
    if (role === 'day') return ci === 0 ? XL.day : (ci === 1 ? XL.text : XL.num);
    if (role === 'total') return ci === 0 ? XL.totText : XL.totNum;
    if (role === 'other') return XL.note;
    return 0;
  }

  function xlCell(ref, v, s) {
    if (v == null || v === '') return '<c r="' + ref + '" s="' + s + '"/>';
    if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '" s="' + s + '"><v>' + v + '</v></c>';
    return '<c r="' + ref + '" s="' + s + '" t="inlineStr"><is><t xml:space="preserve">' + xesc(v) + '</t></is></c>';
  }

  function xlWidths(nCols) {
    var out = '';
    for (var i = 0; i < nCols; i++) {
      var w;
      if (i === 0) w = 15;
      else if (i === 1) w = 34;
      else if (i === 2) w = 12;
      else if (i >= nCols - 6) w = i >= nCols - 2 ? 20 : 13;
      else w = 9;
      out += '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
    }
    return out;
  }

  function sheetXml(rows) {
    var nCols = 0, i, j;
    for (i = 0; i < rows.length; i++) if (rows[i] && rows[i].length > nCols) nCols = rows[i].length;
    if (!nCols) nCols = 1;

    var body = '', inTable = false;
    for (i = 0; i < rows.length; i++) {
      var row = rows[i] || [];
      var role = xlRoleOf(row, inTable);
      if (role === 'head' || role === 'day' || role === 'total') inTable = true;
      if (role === 'title' || role === 'blank') inTable = false;
      var r = i + 1;
      var ht = role === 'title' ? 26 : role === 'meta' ? 18 : role === 'head' ? 30 :
        role === 'day' ? 17 : role === 'total' ? 20 : role === 'blank' ? 6 : 14;
      var cells = '';
      var upto = (role === 'head' || role === 'day' || role === 'total') ? nCols : row.length;
      for (j = 0; j < upto; j++) {
        var s = xlStyleAt(role, j, r);
        if (!s) continue;
        cells += xlCell(colRef(j) + r, row[j], s);
      }
      body += '<row r="' + r + '" ht="' + ht + '" customHeight="1">' + cells + '</row>';
    }

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
        '<dimension ref="A1:' + colRef(nCols - 1) + rows.length + '"/>' +
        '<sheetViews><sheetView tabSelected="1" workbookViewId="0">' +
          '<pane xSplit="3" ySplit="5" topLeftCell="D6" activePane="bottomRight" state="frozen"/>' +
        '</sheetView></sheetViews>' +
        '<sheetFormatPr defaultRowHeight="15"/>' +
        '<cols>' + xlWidths(nCols) + '</cols>' +
        '<sheetData>' + body + '</sheetData>' +
        '<pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
        '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
      '</worksheet>';
  }

  function xlsxFromRows(rows, sheetName) {
    var files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + xesc(sheetName || 'Sheet') + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', data: XL_STYLESHEET },
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml(rows) }
    ];
    return window.XLSXBuilder.zip(files);
  }

  function xlsxOf(r) {
    return xlsxFromRows(monthMatrix(r), 'Monthly');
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
    if (kind === 'pdf') {
      flash('Building the PDF\u2026');
      buildMonthPdf(r).then(function (bytes) {
        if (saveBlob(new Blob([bytes], { type: 'application/pdf' }), fileName('pdf'))) flash('PDF saved to your downloads');
        else flash('Could not save the PDF on this device');
      }).catch(function (e) {
        flash('PDF export failed. Use Print instead.');
        if (window.console) console.error(e);
      });
      return;
    }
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
    $('#phMeta').innerHTML = [['Month', monthLabel(r.month)], ['Style', r.pg], ['Line', r.line], ['Workers', String(r.workers.length)], ['Days', String(n)]]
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


  /* ---------------- PDF export (same page as Print) ---------------- */
  var pdfLibs = null, pdfFonts = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  function pdfLibsReady() {
    if (pdfLibs) return pdfLibs;
    pdfLibs = Promise.resolve()
      .then(function () { return window.PDFLib ? null : loadScript('vendor/pdf-lib.min.js'); })
      .then(function () { return window.fontkit ? null : loadScript('vendor/fontkit.umd.min.js'); })
      .then(function () {
        if (!window.PDFLib) throw new Error('pdf-lib missing');
        if (!window.fontkit) throw new Error('fontkit missing');
        return { PDFLib: window.PDFLib, fontkit: window.fontkit };
      });
    return pdfLibs;
  }

  function pdfFontBufs() {
    if (pdfFonts) return pdfFonts;
    pdfFonts = Promise.all([
      fetch('fonts/plex-ar-regular.ttf').then(function (r) { return r.arrayBuffer(); }),
      fetch('fonts/plex-ar-bold.ttf').then(function (r) { return r.arrayBuffer(); })
    ]);
    return pdfFonts;
  }

  /* ---------- text with right-to-left runs ---------- */
  var AR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

  function splitRuns(text) {
    var out = [], cur = null;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (/\s/.test(ch) && cur) { cur.t += ch; continue; }
      var rtl = AR_RE.test(ch);
      if (!cur || cur.rtl !== rtl) { cur = { rtl: rtl, t: ch }; out.push(cur); }
      else cur.t += ch;
    }
    return out;
  }

  function textKit() {
    function measure(text, font, size) {
      var rs = splitRuns(String(text == null ? '' : text)), w = 0;
      for (var i = 0; i < rs.length; i++) {
        try { w += font.widthOfTextAtSize(rs[i].t, size); } catch (e) { w += rs[i].t.length * size * 0.5; }
      }
      return w;
    }
    function fit(text, font, size, maxW) {
      text = String(text == null ? '' : text);
      if (!maxW || measure(text, font, size) <= maxW) return text;
      var lo = 0, hi = text.length;
      while (lo < hi) {
        var mid = Math.ceil((lo + hi) / 2);
        if (measure(text.slice(0, mid) + '\u2026', font, size) <= maxW) lo = mid; else hi = mid - 1;
      }
      return lo > 0 ? text.slice(0, lo) + '\u2026' : '';
    }
    function draw(page, text, o) {
      text = String(text == null ? '' : text);
      if (!text) return 0;
      var str = o.maxW ? fit(text, o.font, o.size, o.maxW) : text;
      var rs = splitRuns(str), total = 0;
      rs.forEach(function (r) { r.w = measure(r.t, o.font, o.size); total += r.w; });
      var baseRtl = false;
      for (var i = 0; i < str.length; i++) { if (/\s/.test(str.charAt(i))) continue; baseRtl = AR_RE.test(str.charAt(i)); break; }
      var order = baseRtl ? rs.slice().reverse() : rs;
      var x = o.x;
      if (o.align === 'center') x = o.x + ((o.w || 0) - total) / 2;
      else if (o.align === 'right') x = o.x + (o.w || 0) - total;
      for (var k = 0; k < order.length; k++) {
        if (order[k].t.length) page.drawText(order[k].t, { x: x, y: o.y, size: o.size, font: o.font, color: o.color });
        x += order[k].w;
      }
      return total;
    }
    return { draw: draw, measure: measure, fit: fit };
  }

  /* ---------- the month sheet ---------- */
  function renderMonthPdf(doc, regular, bold, PDFLib, r) {
    var rgb = PDFLib.rgb, T = textKit();
    var INK = rgb(0.059, 0.09, 0.125), MUTED = rgb(0.42, 0.47, 0.52);
    var LINE = rgb(0.66, 0.71, 0.76), HEAD_BG = rgb(0.929, 0.945, 0.957);
    var GOOD = rgb(0.043, 0.478, 0.294), WARN = rgb(0.635, 0.384, 0.039), BAD = rgb(0.702, 0.149, 0.118);

    var PAGE_W = 841.89, PAGE_H = 595.28, M = 30;
    var avail = PAGE_W - M * 2;
    var n = daysInMonth(r.month);
    var W = Math.max(1, r.workers.length);
    var autoMap = {};

    var page = doc.addPage([PAGE_W, PAGE_H]);
    var top = PAGE_H - M;

    /* title + meta boxes */
    T.draw(page, 'ALEX APPARELS', { x: M, y: top - 15, size: 15, font: bold, color: INK });
    T.draw(page, 'MONTHLY PRODUCTION REPORT', { x: M, y: top - 26, size: 6.8, font: bold, color: MUTED });
    var items = [['MONTH', monthLabel(r.month)], ['Style', r.pg], ['LINE', r.line], ['WORKERS', String(W)], ['DAYS', String(n)]];
    var cw = (avail - 195) / items.length;
    items.forEach(function (it, i) {
      var bx = M + avail - (items.length - i) * cw;
      page.drawRectangle({ x: bx, y: top - 29, width: cw, height: 28, borderColor: LINE, borderWidth: 0.6 });
      T.draw(page, it[0], { x: bx, y: top - 16, size: 6, font: bold, color: MUTED, w: cw - 6, align: 'center' });
      T.draw(page, it[1] || '', { x: bx, y: top - 21, size: 9, font: bold, color: INK, w: cw - 6, align: 'center', maxW: cw - 6 });
    });

    /* columns: day + two per worker */
    var dayW = 34;
    var pairW = (avail - dayW) / W;
    var cols = [{ x: M, w: dayW }];
    for (var i2 = 0; i2 < W * 2; i2++) cols.push({ x: M + dayW + i2 * (pairW / 2), w: pairW / 2 });

    var tableTop = top - 42;
    var h1 = 22, h2 = 11;
    var footH = 44;      /* summary boxes */
    var signH = 30;      /* legend + signatures */
    var rowsTop = tableTop - h1 - h2;
    var rowsBottom = M + footH + signH;
    var rowH = Math.min(13, (rowsTop - rowsBottom) / (n + 1));

    /* header rows */
    page.drawRectangle({ x: M, y: tableTop - h1 - h2, width: avail, height: h1 + h2, color: HEAD_BG });
    T.draw(page, 'Day', { x: cols[0].x, y: tableTop - 14, size: 6.6, font: bold, color: INK, w: cols[0].w, align: 'center' });
    r.workers.forEach(function (w, i) {
      var x0 = M + dayW + i * pairW, ww = pairW;
      T.draw(page, String(w.name || '').trim() || 'Worker', { x: x0, y: tableTop - 9, size: 7.2, font: bold, color: INK, w: ww, align: 'center', maxW: ww - 4 });
      T.draw(page, (String(w.stage || '').trim() || 'no stage') + ' \u00b7 tgt ' + (num(w.target) ? fmt(w.target) : '0'),
        { x: x0, y: tableTop - 18, size: 6, font: regular, color: MUTED, w: ww, align: 'center', maxW: ww - 4 });
      T.draw(page, 'Output', { x: x0, y: tableTop - h1 - 8, size: 6.2, font: bold, color: INK, w: ww / 2, align: 'center' });
      T.draw(page, 'Eff %', { x: x0 + ww / 2, y: tableTop - h1 - 8, size: 6.2, font: bold, color: INK, w: ww / 2, align: 'center' });
    });

    /* day rows */
    var y = rowsTop;
    for (var d = 1; d <= n; d++) {
      var iso = dateOf(r.month, d);
      if (!autoMap[iso]) autoMap[iso] = hourlyDay(iso);
      var mode = modeOf(r, d);
      if (d % 2 === 0) page.drawRectangle({ x: M, y: y - rowH, width: avail, height: rowH, color: rgb(0.975, 0.98, 0.985) });
      T.draw(page, String(d) + ' ' + weekdayLetter(r.month, d) + '\u00b7' + (mode === 'auto' ? 'A' : 'M'),
        { x: cols[0].x, y: y - rowH + 3.6, size: 6.4, font: bold, color: INK, w: cols[0].w, align: 'center' });
      for (var i3 = 0; i3 < W; i3++) {
        var t = num(r.workers[i3].target);
        var cell = valueOf(r, d, i3, autoMap[iso]);
        var cx = M + dayW + i3 * pairW;
        if (cell) {
          T.draw(page, fmt(cell.v), { x: cx, y: y - rowH + 3.6, size: 6.4, font: regular, color: INK, w: pairW / 2, align: 'center' });
          if (t) {
            var pc = cell.v / t * 100;
            T.draw(page, Math.round(pc) + '%', {
              x: cx + pairW / 2, y: y - rowH + 3.6, size: 6.4, font: bold,
              color: pc >= 100 ? GOOD : pc >= 85 ? WARN : BAD, w: pairW / 2, align: 'center'
            });
          }
        }
      }
      y -= rowH;
    }

    /* total row */
    var T2 = monthTotals(r);
    page.drawRectangle({ x: M, y: y - rowH - 2, width: avail, height: rowH + 2, color: HEAD_BG });
    T.draw(page, 'Total', { x: cols[0].x, y: y - rowH + 3.4, size: 6.6, font: bold, color: INK, w: cols[0].w, align: 'center' });
    T2.workers.forEach(function (t, i4) {
      var cx2 = M + dayW + i4 * pairW;
      T.draw(page, t.days ? fmt(t.total) : '', { x: cx2, y: y - rowH + 3.4, size: 6.4, font: bold, color: INK, w: pairW / 2, align: 'center' });
      T.draw(page, t.eff == null ? '' : t.eff.toFixed(1) + '%', { x: cx2 + pairW / 2, y: y - rowH + 3.4, size: 6.4, font: bold, color: INK, w: pairW / 2, align: 'center' });
    });
    y -= rowH + 2;

    /* grid lines */
    var gridTop = tableTop, gridBottom = y;
    for (var c = 0; c <= 1 + W * 2; c++) {
      var gx = c === 0 ? M : M + dayW + (c - 1) * (pairW / 2);
      page.drawLine({ start: { x: gx, y: gridTop }, end: { x: gx, y: gridBottom }, thickness: 0.5, color: LINE });
    }
    page.drawLine({ start: { x: M + avail, y: gridTop }, end: { x: M + avail, y: gridBottom }, thickness: 0.5, color: LINE });
    var ly = gridTop;
    page.drawLine({ start: { x: M, y: ly }, end: { x: M + avail, y: ly }, thickness: 0.7, color: LINE });
    ly = tableTop - h1 - h2;
    page.drawLine({ start: { x: M, y: ly }, end: { x: M + avail, y: ly }, thickness: 0.6, color: LINE });
    ly = tableTop - h1;
    page.drawLine({ start: { x: M, y: ly }, end: { x: M + avail, y: ly }, thickness: 0.4, color: LINE });
    for (var d2 = 0; d2 <= n; d2++) {
      ly = rowsTop - d2 * rowH;
      page.drawLine({ start: { x: M, y: ly }, end: { x: M + avail, y: ly }, thickness: 0.4, color: LINE });
    }
    page.drawLine({ start: { x: M, y: gridBottom }, end: { x: M + avail, y: gridBottom }, thickness: 0.7, color: LINE });

    /* month-end boxes */
    var by = gridBottom - 8;
    var boxes = [
      ['TOTAL OUTPUT', T2.total ? fmt(T2.total) : '\u2014'],
      ['AVERAGE EFFICIENCY', T2.eff == null ? '\u2014' : T2.eff.toFixed(1) + '%'],
      ['WORKERS', String(W)]
    ];
    var bw = (avail - 16) / 3;
    boxes.forEach(function (b, i5) {
      var bx2 = M + i5 * (bw + 8);
      page.drawRectangle({ x: bx2, y: by - 26, width: bw, height: 26, borderColor: LINE, borderWidth: 0.6 });
      T.draw(page, b[0], { x: bx2 + 6, y: by - 9, size: 5.8, font: bold, color: MUTED });
      T.draw(page, b[1], { x: bx2 + 6, y: by - 21, size: 10.5, font: bold, color: INK });
    });

    /* legend + signatures */
    var ly2 = by - 34;
    T.draw(page, 'A = filled from that day\u2019s Hourly report \u00b7 M = typed here \u00b7 efficiency = actual \u00f7 that worker\u2019s day target',
      { x: M, y: ly2, size: 6, font: regular, color: MUTED });
    var signY = M + 8;
    ['Supervisor', 'Production manager', 'Factory manager', 'IE manager'].forEach(function (s, i6) {
      var sx = M + i6 * (avail / 4), sw = avail / 4 - 14;
      page.drawLine({ start: { x: sx, y: signY + 10 }, end: { x: sx + sw, y: signY + 10 }, thickness: 0.5, color: LINE });
      T.draw(page, s, { x: sx, y: signY, size: 6.4, font: regular, color: MUTED });
    });

    return doc;
  }

  function buildMonthPdf(r) {
    return pdfLibsReady().then(function (libs) {
      var PDFLib = libs.PDFLib;
      return PDFLib.PDFDocument.create().then(function (doc) {
        doc.registerFontkit(libs.fontkit);
        return pdfFontBufs().then(function (bufs) {
          return Promise.all([
            doc.embedFont(bufs[0], { subset: true }),
            doc.embedFont(bufs[1], { subset: true })
          ]).then(function (f) {
            return renderMonthPdf(doc, f[0], f[1], PDFLib, r);
          });
        });
      }).then(function (doc2) {
        return doc2.save({ useObjectStreams: false });
      });
    });
  }


  /* ================= per-worker monthly sheet ================= */
  /* the nine working hours of the shift, in order: the break hour (1:30) is not
     a slot, so 12:30 is the fifth hour and the sheet's 1st H is always 8:30 */
  var SHEET_HOURS = ['8.30', '9.30', '10.30', '11.30', '12.30', '2.30', '3.30', '4.30', '5.30'];
  var SHEET_HEAD = ['1st H', '2nd H', '3rd H', '4th H', '5th H', '6th H', '7th H', '8th H', '9th H'];
  var sheetCur = { w: 0 };
  var sheetWhoSig = '';

  function numOf(v) {
    if (!Array.isArray(v)) return num(v);
    var s = 0;
    v.forEach(function (p) {
      if (!Array.isArray(p)) return;
      var c = p[0] === '' || p[0] == null ? 1 : num(p[0]);
      s += c * num(p[1]);
    });
    return s;
  }

  function sheetOf(r, w) {
    if (!r.sheets || typeof r.sheets !== 'object') r.sheets = {};
    var s = r.sheets[w.id];
    if (!s) {
      s = r.sheets[w.id] = { fingerId: '', jobStart: '', start: '', hours: {}, ops: {} };
      seedHours(r, w, s);
      r.updated = Date.now();
      saveStore();
    }
    if (!s.hours || typeof s.hours !== 'object') s.hours = {};
    if (!s.ops || typeof s.ops !== 'object') s.ops = {};
    if (!s.opsAuto || typeof s.opsAuto !== 'object') s.opsAuto = {};
    return s;
  }

  /* this worker's row in the Hourly report of one day: same line and PG first,
     otherwise the same worker name on any line/PG so a mismatch never hides numbers */
  /* every hourly row this worker has on one day. A worker can work more than one
     style on the same day (the line switches style mid-day), so the day's numbers
     are the sum of all of them and the operations/styles are all listed. */
  function hourlyRowsFor(r, w, s, iso, cache) {
    var fid = norm(s && s.fingerId), nm = norm(w.name);
    if (!fid && !nm) return [];
    /* the line is not a filter any more: hours follow the worker, wherever the
       report for that day was written. The style still leads when the sheet has
       one and the Hourly uses it. */
    var wantPg = norm((r && r.pg) || (s && s.pg));
    var all = cache || hourlyReports(), hits = [], seen = {};
    Object.keys(all).forEach(function (k) {
      var rep = all[k];
      if (!rep || String(rep.date || '').slice(0, 10) !== iso) return;
      (rep.rows || []).forEach(function (row) {
        var rid = norm(row.wid);
        var byId = !!(fid && rid && rid === fid);
        var byName = !!(nm && norm(row.worker) === nm);
        if (!byId && !byName) return;
        /* an ID on both sides always decides, so two workers with the same name
           can never take each other's numbers */
        if (fid && rid && !byId) return;
        var sig = JSON.stringify([rid, norm(row.worker), norm(row.line), norm(row.stage), String(row.target || ''), row.v || {}, norm(rep.hall)]);
        if (seen[sig]) return;
        seen[sig] = 1;
        hits.push({ row: row, hall: String(rep.hall || ''), pg: String(rep.pg || ''),
          updated: Number(rep.updated) || 0, pgHit: !!(wantPg && norm(rep.pg) === wantPg) });
      });
    });
    if (!hits.length) return [];
    /* the sheet's style wins when the Hourly has that style for this worker; a
       sheet with no style still pulls, it just takes the style the day was
       worked in */
    var pool = wantPg ? hits.filter(function (h) { return h.pgHit; }) : hits;
    if (!pool.length) pool = hits;
    /* one day can sit in more than one line's report: take the line saved most
       recently and remember the others, so nothing is added twice */
    var byHall = {}, order = [];
    pool.forEach(function (h) {
      var k = norm(h.hall) || '';
      if (!byHall[k]) { byHall[k] = { hall: h.hall, updated: 0, rows: [] }; order.push(k); }
      if (h.updated > byHall[k].updated) byHall[k].updated = h.updated;
      byHall[k].rows.push(h);
    });
    var best = order[0];
    order.forEach(function (k) { if (byHall[k].updated > byHall[best].updated) best = k; });
    var other = order.filter(function (k) { return k !== best; })
      .map(function (k) { return byHall[k].hall; })
      .filter(function (x) { return String(x || '').trim(); });
    return byHall[best].rows.map(function (h) {
      var c = Object.assign({}, h.row);
      c.__hall = h.hall; c.__pg = h.pg; c.__other = other;
      return c;
    });
  }

  /* one day, all styles merged: hours added up, operations and styles listed */
  function mergeHourlyRows(rows) {
    if (!rows || !rows.length) return null;
    if (rows.length === 1) return rows[0];
    var out = { v: {}, line: '', stage: '', worker: '', wid: '', target: '', __hall: '', __pg: '' };
    var ops = [], stages = [], halls = [], pgs = [], rems = [], rems6 = [], tgt = 0, name = '', wid = '';
    rows.forEach(function (row) {
      Object.keys(row.v || {}).forEach(function (h) {
        var add = numOf(row.v[h]);
        if (!add) return;
        out.v[h] = num(out.v[h] || 0) + add;
      });
      var op = String(row.line || '').trim();
      if (op && ops.indexOf(op) === -1) ops.push(op);
      var st = String(row.stage || '').trim();
      if (st && stages.indexOf(st) === -1) stages.push(st);
      var hl = String(row.__hall || '').trim();
      if (hl && halls.indexOf(hl) === -1) halls.push(hl);
      var pg = String(row.__pg || '').trim();
      if (pg && pgs.indexOf(pg) === -1) pgs.push(pg);
      if (!tgt && num(row.target)) tgt = num(row.target);
      if (!name && String(row.worker || '').trim()) name = String(row.worker).trim();
      if (!wid && String(row.wid || '').trim()) wid = String(row.wid).trim();
      var rm = String(row.remark || '').trim();
      if (rm && rems.indexOf(rm) === -1) rems.push(rm);
      var r6 = String(row.remark6s || '').trim();
      if (r6 && rems6.indexOf(r6) === -1) rems6.push(r6);
    });
    out.line = ops.join(' / ');
    out.stage = stages.join(' / ');
    out.__hall = halls.join(' / ');
    out.__pg = pgs.join(', ');
    out.target = tgt;
    out.worker = name;
    out.wid = wid;
    out.remark = rems.join(' / ');
    out.remark6s = rems6.join(' / ');
    return out;
  }

  function hasHours(s) {
    return Object.keys(s.hours || {}).some(function (k) {
      var a = s.hours[k] || [];
      return a.some(function (x) { return x !== '' && x != null; });
    });
  }

  /* keep the sheet in step with the Hourly report: fill days that have no hours,
     refresh the per-day operation, and clear the days whose Hourly entry was
     deleted. Anything typed in the sheet wins and is never touched again. */
  function seedMissing(r, w, s) {
    var nm = norm(w.name), fid = norm(s && s.fingerId);
    if (!nm && !fid) return { days: 0, ops: 0, cleared: 0, target: false };
    if (!s.ops) s.ops = {};
    if (!s.opsAuto) s.opsAuto = {};
    if (!s.autoH) s.autoH = {};
    if (!s.tgtOf) s.tgtOf = {};
    var all = hourlyReports(), n = daysInMonth(r.month);
    var days = 0, ops = 0, cleared = 0, remarks = 0, hourlyTarget = 0, tgtChanged = false, matched = false, firstName = '', kept = 0, otherDays = {}, hallUsed = '', hallMany = {};
    if (!s.remarks) s.remarks = {};
    if (!s.remarksAuto) s.remarksAuto = {};
    if (!s.remarks6s) s.remarks6s = {};
    if (!s.remarks6sAuto) s.remarks6sAuto = {};
    for (var d = 1; d <= n; d++) {
      var rowsForDay = hourlyRowsFor(r, w, s, dateOf(r.month, d), all);
      var found = mergeHourlyRows(rowsForDay);
      if (found && rowsForDay.length && rowsForDay[0].__other && rowsForDay[0].__other.length) {
        otherDays[d] = rowsForDay[0].__other.slice();
      }
      if (found && rowsForDay.length) {
        var h0 = String(rowsForDay[0].__hall || '').trim();
        if (h0) { if (!hallUsed) hallUsed = h0; hallMany[norm(h0)] = h0; }
      }
      var auto = !!s.autoH[d];
      if (!found) {
        if (auto && s.hours[d]) { delete s.hours[d]; delete s.autoH[d]; cleared++; }
        if (auto && s.opsAuto[d]) { delete s.ops[d]; delete s.opsAuto[d]; }
        if (s.tgtOf[d] != null) delete s.tgtOf[d];
        if (s.remarks[d] != null) { delete s.remarks[d]; delete s.remarksAuto[d]; remarks++; }
        if (s.remarks6s[d] != null) { delete s.remarks6s[d]; delete s.remarks6sAuto[d]; remarks++; }
        continue;
      }
      matched = true;
      /* the day's own target per hour, straight from that day's hourly row */
      s.tgtOf[d] = String(found.target == null ? '' : found.target).trim();
      if (!hourlyTarget && num(found.target)) hourlyTarget = num(found.target);
      if (!s.reportLine && String(found.__hall || '').trim()) s.reportLine = String(found.__hall).trim();
      if (!String(s.fingerId || '').trim() && String(found.wid || '').trim()) s.fingerId = String(found.wid).trim();
      /* the day's operation is what that day's hourly row carries: the operation
         written on the row, or the stage she picked for it - in this app the
         stage is the operation (Plain sewing, Sleeves, Packing...). The sheet's
         own stage field is never written from here. */
      if (!s.styleOf) s.styleOf = {};
      s.styleOf[d] = String(found.__pg || '').trim();
      var opName = String(found.line || found.stage || '').trim();
      if (!firstName && String(found.worker || '').trim()) firstName = String(found.worker).trim();
      var mine = String(s.ops[d] || '').trim();
      if (opName && (!mine || s.opsAuto[d])) {
        if (mine !== opName) ops++;
        s.ops[d] = opName;
        s.opsAuto[d] = 1;
      }
      /* the remark written under that day's operation comes across as it stands.
         She never types it in the sheet, so an empty Hourly remark clears it. */
      var rem = String(found.remark || '').trim();
      var mineRem = String(s.remarks[d] || '').trim();
      if (rem) {
        if (mineRem !== rem) { s.remarks[d] = rem; s.remarksAuto[d] = 1; remarks++; }
      } else if (s.remarksAuto[d] || s.remarks[d] != null) {
        delete s.remarks[d]; delete s.remarksAuto[d]; remarks++;
      }
      var rem6 = String(found.remark6s || '').trim();
      var mineRem6 = String(s.remarks6s[d] || '').trim();
      if (rem6) {
        if (mineRem6 !== rem6) { s.remarks6s[d] = rem6; s.remarks6sAuto[d] = 1; remarks++; }
      } else if (s.remarks6sAuto[d] || s.remarks6s[d] != null) {
        delete s.remarks6s[d]; delete s.remarks6sAuto[d]; remarks++;
      }
      if (!opName && s.opsAuto[d]) {
        /* the operation was removed from that day's hourly row, so drop the copy */
        delete s.ops[d];
        delete s.opsAuto[d];
        ops++;
      }
      var arr = SHEET_HOURS.map(function (h) {
        var v = found.v && found.v[h];
        return v == null || v === '' ? '' : numOf(v);
      });
      /* a number kept outside the nine hours (a break-hour entry) is added to the
         last hour so the day's production never loses it */
      Object.keys(found.v || {}).forEach(function (k) {
        if (SHEET_HOURS.indexOf(k) > -1) return;
        var extra = numOf(found.v[k]);
        if (!extra) return;
        arr[arr.length - 1] = num(arr[arr.length - 1]) + extra;
      });
      var hasAny = arr.some(function (x) { return x !== ''; });
      var mineHas = s.hours[d] && s.hours[d].some(function (x) { return x !== '' && x != null; });
      if (auto || !mineHas) {
        if (hasAny) {
          if (JSON.stringify(s.hours[d] || []) !== JSON.stringify(arr)) days++;
          s.hours[d] = arr;
          s.autoH[d] = 1;
        } else if (auto && s.hours[d]) {
          delete s.hours[d];
          delete s.autoH[d];
          cleared++;
        }
      } else if (hasAny) {
        /* she typed this day herself and the Hourly now differs: leave hers */
        kept++;
      }
    }
    /* the hour target follows the Hourly report until she types one in the sheet,
       including when the Hourly target is 0 */
    /* the worker's month target mirrors the Hourly target. Nothing on the sheet
       sets it any more: the Hourly tab is the only place a target comes from. */
    if (matched && !s.targetTyped && !w.targetManual) {
      var tgt = hourlyTarget * 9;
      if (num(w.target) !== tgt) tgtChanged = true;
      w.target = tgt;
      s.targetAuto = 1;
    }
    if (matched) s.tgtHour = hourlyTarget;
    if (matched && !String(w.name || '').trim() && firstName) w.name = firstName;
    var halls = Object.keys(hallMany).map(function (k) { return hallMany[k]; });
    return { days: days, ops: ops, cleared: cleared, remarks: remarks, target: !!tgtChanged, matched: matched, kept: kept,
      otherDays: otherDays, line: halls.length === 1 ? halls[0] : '', halls: halls };
  }

  /* the worker's own hourly entries for this month, PG and line */
  function seedHours(r, w, s) {
    seedMissing(r, w, s);
  }

  /* the nine hour slots, packed: the values she filled sit back to back with
     no gap in the middle, so the break position never splits the run */
  function sheetSlots(hours) {
    var keys = [], vals = [];
    for (var i = 0; i < SHEET_HOURS.length; i++) {
      var v = hours ? hours[i] : null;
      if (v == null || v === '') continue;
      keys.push(i);
      vals.push(v);
    }
    return { keys: keys, vals: vals };
  }

  /* every worker who has data: the slots of this sheet, the workers who have
     hours in this month's Hourly reports for this line and style, and the
     workers saved in this month's other sheets. Picking one opens their sheet
     ready instead of asking her to type an ID. */
  function dataWorkers(r, s) {
    var out = [], seen = {};
    function add(name, fid, from) {
      var nm = String(name || '').trim(), id = String(fid || '').trim();
      if (!nm && !id) return;
      var key = nm ? 'n:' + norm(nm) : 'i:' + id;
      if (seen[key]) { if (from && out[seen[key] - 1].from.indexOf(from) < 0) out[seen[key] - 1].from.push(from); return; }
      seen[key] = out.length + 1;
      out.push({ name: nm, fid: id, from: [from || ''] });
    }
    (r.workers || []).forEach(function (w) {
      var sw = sheetOf(r, w);
      var hasHours = sw && sw.hours && Object.keys(sw.hours).some(function (d) { return (sw.hours[d] || []).some(function (x) { return x !== '' && x != null; }); });
      if (String(w.name || '').trim() || String(sw.fingerId || '').trim() || hasHours) add(w.name, sw.fingerId, 'this sheet');
    });
    var all = hourlyReports();
    Object.keys(all).forEach(function (k) {
      var rep = all[k];
      if (!rep || String(rep.date || '').slice(0, 7) !== String(r.month || '')) return;
      /* hours follow the worker, not the line, so only the style narrows the
         list - and only when the sheet itself carries a style */
      if (norm(r.pg) && norm(rep.pg) !== norm(r.pg)) return;
      (rep.rows || []).forEach(function (row) {
        var any = Object.keys(row.v || {}).some(function (h) { var a = row.v[h]; return a != null && a !== ''; });
        if (!any) return;
        add(row.worker, row.wid, 'Hourly');
      });
    });
    Object.keys(store).forEach(function (k) {
      var other = store[k];
      if (!other || other === r || String(other.month || '') !== String(r.month || '')) return;
      (other.workers || []).forEach(function (w) {
        var sw = (other.sheets || {})[w.id] || {};
        add(w.name, sw.fingerId, 'another sheet');
      });
    });
    return out;
  }

  /* the workers in the picker who are not one of this sheet's slots yet */
  function pickerOptions(r, s) {
    var list = dataWorkers(r, s), have = {};
    (r.workers || []).forEach(function (w, i) {
      var sw = sheetOf(r, w);
      if (String(w.name || '').trim()) have['n:' + norm(w.name)] = 1;
      if (String(sw.fingerId || '').trim()) have['i:' + String(sw.fingerId).trim()] = 1;
    });
    return list.filter(function (p) {
      return !have['n:' + norm(p.name)] && !have['i:' + p.fid];
    });
  }

  /* a worker picked from the list who is not in this sheet yet: take a free slot
     (or add one), put their name and ID in it, and pull their hours */
  /* typing in the search box hides the names that do not match, so a long list
     stays usable */
  function filterWho(q) {
    var sel = $('#sheetWho');
    if (!sel) return;
    var needle = norm(q || '');
    [].slice.call(sel.querySelectorAll('option')).forEach(function (o) {
      var hit = !needle || norm(o.textContent).indexOf(needle) > -1;
      o.hidden = !hit;
      o.disabled = !hit;
    });
    var groups = [].slice.call(sel.querySelectorAll('optgroup'));
    groups.forEach(function (g) {
      var any = [].slice.call(g.querySelectorAll('option')).some(function (o) { return !o.hidden; });
      g.hidden = !any;
    });
  }

  function addPickedWorker(payload) {
    var r = rec(), parts = String(payload || '').split('|');
    var name = String(parts[0] || '').trim(), fid = String(parts[1] || '').trim();
    if (!name && !fid) return;
    var idx = -1;
    for (var i = 0; i < r.workers.length; i++) {
      var w0 = r.workers[i], s0 = sheetOf(r, w0);
      var hasHours = s0.hours && Object.keys(s0.hours).some(function (d) { return (s0.hours[d] || []).some(function (x) { return x !== '' && x != null; }); });
      if (!String(w0.name || '').trim() && !String(s0.fingerId || '').trim() && !hasHours) { idx = i; break; }
    }
    if (idx < 0) { r.workers.push({ id: 'w' + (++r.seq), name: '', stage: '', target: 0 }); idx = r.workers.length - 1; }
    var w = r.workers[idx], sw = sheetOf(r, w);
    if (name) w.name = name;
    if (fid) sw.fingerId = fid;
    r.updated = Date.now();
    saveStore();
    sheetCur.w = idx;
    renderSheet();
  }

  function sheetDay(w, s, d, r, wi) {
    var packed = sheetSlots(s.hours[d]);
    var vals = packed.vals.map(function (v) { return num(v); });
    var worked = vals.length, prod = 0;
    for (var i = 0; i < vals.length; i++) prod += vals[i];
    while (vals.length < 9) vals.push(null);
    vals = vals.slice(0, 9);
    /* target per hour for this day: the day's own hourly target when that row
       carries one, otherwise the last target the worker had that month */
    var dayTgt = (s && s.tgtOf && s.tgtOf[d] != null) ? String(s.tgtOf[d]).trim() : '';
    var hourly = dayTgt !== ''
      ? num(dayTgt)
      : (num(s && s.tgtHour) || num(w.target) / 9);
    var tgt = worked ? hourly * worked : 0;
    /* a day total typed in the old monthly grid is kept and shown as a full day,
       in the last hour cell so the row's cells always add up to its production */
    if (!worked) {
      var keep = typed(r, d, wi);
      if (keep != null && keep !== 0) {
        prod = keep; worked = 9; tgt = hourly * 9;
        vals = [null, null, null, null, null, null, null, null, keep];
      }
    }
    /* each day shows its own operation from that day's hourly row, never one
       operation repeated down the month */
    var op = String((s.ops && s.ops[d]) || '').trim();
    var style = String((s.styleOf && s.styleOf[d]) || '').trim();
    var remark = String((s.remarks && s.remarks[d]) || '').trim();
    var remark6s = String((s.remarks6s && s.remarks6s[d]) || '').trim();
    /* a day with no hours shows nothing at all: no hour target, no target, no
       difference, no efficiency. The hour target belongs to a day that was worked. */
    var shownHourly = worked ? hourly : 0;
    return { vals: vals, keys: packed.keys, worked: worked, prod: prod, hourly: shownHourly, tgt: tgt, diff: prod - tgt, eff: tgt ? prod / tgt * 100 : null, op: op, style: style, remark: remark, remark6s: remark6s };
  }

  function sheetMonth(r, w, s, n, wi) {
    var tot = { prod: 0, tgt: 0, days: 0 };
    for (var d = 1; d <= n; d++) {
      var x = sheetDay(w, s, d, r, wi);
      if (!x.worked) continue;
      tot.prod += x.prod; tot.tgt += x.tgt; tot.days++;
    }
    tot.diff = tot.prod - tot.tgt;
    tot.eff = tot.tgt ? tot.prod / tot.tgt * 100 : null;
    return tot;
  }

  function isWeekend(r, d) {
    var p = String(r.month || '').split('-');
    return new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, d).getDay() === 5; /* Friday */
  }
  function dateShort(r, d) {
    var p = String(r.month || '').split('-');
    return (parseInt(p[1], 10)) + '/' + d + '/' + p[0];
  }

  /* the hour target the header shows, taken from the Hourly rows of the days that
     were worked. When the days carry different targets it lists them, so the
     header never claims one number the days do not use. */
  function hourTargetLabel(w, s, n) {
    var seen = [];
    for (var d = 1; d <= (n || 31); d++) {
      var t = (s && s.tgtOf && s.tgtOf[d] != null) ? String(s.tgtOf[d]).trim() : '';
      if (t === '' || !num(t)) continue;
      var hrs = (s && s.hours && s.hours[d]) || [];
      if (!hrs.some(function (x) { return x !== '' && x != null; })) continue;
      if (seen.indexOf(num(t)) === -1) seen.push(num(t));
    }
    if (!seen.length) {
      var fallback = num(s && s.tgtHour) || num(w && w.target) / 9;
      return fallback ? fmt(fallback) : '';
    }
    return seen.map(fmt).join(' / ');
  }

  /* every style this worker worked in the month, in day order */
  function stylesOf(s, n) {
    var out = [];
    for (var d = 1; d <= (n || 31); d++) {
      String((s && s.styleOf && s.styleOf[d]) || '').split(',').forEach(function (v) {
        v = String(v).trim();
        if (v && out.indexOf(v) === -1) out.push(v);
      });
    }
    return out;
  }

  function sheetFileName(ext) {
    var base = 'Alex_WorkerSheet_' + (cur.month || todayISO().slice(0, 7));
    if (cur.pg) base += '_PG_' + String(cur.pg).replace(/[^\w-]+/g, '_');
    if (cur.line) base += '_' + String(cur.line).replace(/[^\w-]+/g, '_');
    return base + '.' + ext;
  }

  function refreshSheetRow(d) {
    var r = rec(), w = r.workers[sheetCur.w];
    if (!w) return;
    var s = sheetOf(r, w);
    var x = sheetDay(w, s, d, r, sheetCur.w);
    var tr = document.querySelector('#sheetBody tr:nth-child(' + d + ')');
    if (tr) {
      var tds = tr.querySelectorAll('td'), n = tds.length;
      tds[n - 4].textContent = x.worked ? fmt(x.tgt) : '';
      tds[n - 3].textContent = x.worked ? fmt(x.prod) : '';
      tds[n - 2].textContent = x.worked ? (x.diff > 0 ? '+' : '') + fmt(x.diff) : '';
      tds[n - 2].className = 'sh-n sh-diff ' + (x.worked ? (x.diff >= 0 ? 'pos' : 'neg') : '');
      tds[n - 1].textContent = x.eff == null ? '' : Math.round(x.eff) + '%';
      tds[n - 1].className = 'sh-n sh-eff ' + (x.eff == null ? '' : effState(x.eff));
    }
    var T = sheetMonth(r, w, s, daysInMonth(r.month), sheetCur.w);
    var ft = document.querySelector('#sheetFoot tr');
    if (ft) {
      var c = ft.querySelectorAll('td'), k = c.length - 4;
      if (c[0]) c[0].textContent = 'TOTAL';
      if (c[1]) c[1].textContent = T.days + ' days';
      c[k].textContent = T.tgt ? fmt(T.tgt) : '';
      c[k + 1].textContent = T.prod ? fmt(T.prod) : '';
      c[k + 2].textContent = T.days ? (T.diff > 0 ? '+' : '') + fmt(T.diff) : '';
      c[k + 2].className = 'sh-n ' + (T.diff >= 0 ? 'pos' : 'neg');
      c[k + 3].textContent = T.eff == null ? '' : T.eff.toFixed(1) + '%';
      c[k + 3].className = 'sh-n ' + (T.eff == null ? '' : effState(T.eff));
    }
  }

  /* demo records made by an earlier version are removed once, quietly; a real
     record is never touched */
  function purgeDemo() {
    /* switched off: her rule is that nothing is deleted except by her hand */
    return;
    var list = [];
    try { list = JSON.parse(localStorage.getItem('alexDemoReports_v1') || '[]') || []; } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    var pgs = { demo: 1 }, keys = {};
    list.forEach(function (d) {
      if (!d) return;
      if (d.pg) pgs[norm(d.pg)] = 1;
      if (d.month && d.pg && d.line) keys[recKey(d.month, d.pg, d.line)] = 1;
    });
    var touched = false;
    Object.keys(store).forEach(function (k) {
      var r = store[k];
      if (keys[k] || (r && (r.demo || (String(r.pg || '').trim() && pgs[norm(r.pg)])))) { delete store[k]; touched = true; }
    });
    if (touched) saveStore();
    var all = hourlyReports(), gone = false;
    Object.keys(all).forEach(function (k) {
      var rep = all[k];
      if (rep && (rep.demo || (String(rep.pg || '').trim() && pgs[norm(rep.pg)]))) { delete all[k]; gone = true; }
    });
    if (gone) { try { localStorage.setItem(HOUR_DB, JSON.stringify(all)); } catch (e) {} }
    try { localStorage.removeItem('alexDemoReports_v1'); } catch (e) {}
    /* never leave her looking at a style that is gone */
    if (String(cur.pg || '').trim() && pgs[norm(cur.pg)]) {
      var back = null, best = '';
      Object.keys(all).forEach(function (k) {
        var r = all[k];
        if (!r || !r.date) return;
        if (String(r.date) > best) { best = String(r.date); back = r; }
      });
      cur.pg = back ? String(back.pg || '') : '';
      cur.line = back ? String(back.hall || '') : '';
      if (back) cur.month = String(back.date).slice(0, 7);
      if (back) { try { localStorage.setItem('alexCurrentReport_v1', JSON.stringify([String(back.date).slice(0, 10), cur.line, cur.pg])); } catch (e) {} }
    }
  }

  /* which line a PG belongs to, so picking a PG in the sheet lands on the right one */
  function pgLineFor(month, pg) {
    var p = norm(pg), hits = Object.create(null);
    function add(line) { var l = String(line || ''); hits[l] = 1; }
    Object.keys(store).forEach(function (k) {
      var r = store[k];
      if (!r || norm(r.pg) !== p) return;
      if (String(r.month) === String(month)) add(r.line);
    });
    Object.keys(hourlyReports()).forEach(function (k) {
      var r = hourlyReports()[k];
      if (!r || norm(r.pg) !== p) return;
      if (String(r.date).slice(0, 7) === String(month)) add(r.hall);
    });
    var lines = Object.keys(hits);
    /* two lines can run the same style: never guess which one she meant */
    return lines.length === 1 ? lines[0] : '';
  }

  /* ---------------- sheet view ---------------- */
  function sheetIdNote(w, s) {
    var note = $('#sheetHint'), fid = String((s && s.fingerId) || '').trim();
    if (!note) return;
    note.textContent = fid
      ? 'Pulls this worker\u2019s hours by ID ' + fid + ' from the Hourly tab'
      : 'No ID for this worker yet, so hours are matched by name. Put the same ID in the Hourly tab and here so two workers with the same name never mix.';
    note.className = fid ? 'sub' : 'sub warn';
  }

  /* the ID alone names the worker and brings the position and grade the
     manpower list holds for it. Run from the ID field itself, not only when
     it loses focus: on a phone the keyboard can close without that event,
     and then nothing was filled. */
  function fillSheetFromManpower(w, s, r, showMissing) {
    if (!w || !s) return;
    sheetIdNote(w, s);
    /* the ID alone names the worker, and brings the position and grade
       the manpower list holds for it */
    var fidv = String(s.fingerId || '').trim();
    if (!fidv) return;
    var mpi = window.Manpower && window.Manpower.info ? window.Manpower.info(fidv) : null;
    var nmIn = document.querySelector('#sheetFields input[data-f="name"]');
    var opt2 = document.querySelector('#sheetWho option[value="' + sheetCur.w + '"]');
    var sum2 = $('#sheetSum');
    if (!mpi) {
      if (!showMissing) return;
      /* a name that came from the list for the old ID is no longer true */
      if (s.nameAuto && String(w.name || '') === s.nameAuto) {
        w.name = '';
        delete s.nameAuto;
        if (nmIn) nmIn.value = '';
        if (opt2) opt2.textContent = 'Worker ' + (sheetCur.w + 1);
        if (sum2) sum2.textContent = monthLabel(r.month) + ' \u00b7 Worker \u00b7 ' +
          sheetMonth(r, w, s, daysInMonth(r.month), sheetCur.w).days + ' days worked';
      }
      r.updated = Date.now();
      saveStore();
      flash('ID ' + fidv + ' is not in the manpower list. Check the ID \u2014 nothing was filled from the list.');
      return;
    }
    var mpn = String(mpi.name || '').trim();
    var filled = [], kept = [];
    if (mpi.line && !String(s.reportLine || '').trim()) s.reportLine = mpi.line;
    if (mpn) {
      var curName = String(w.name || '').trim();
      if (!curName || s.nameAuto === w.name || !s.nameTyped) {
        if (curName !== mpn) { w.name = mpn; filled.push('name'); }
        s.nameAuto = mpn;
        if (nmIn) nmIn.value = mpn;
        if (opt2) opt2.textContent = mpn;
        if (sum2) sum2.textContent = monthLabel(r.month) + ' \u00b7 ' + mpn + ' \u00b7 ' +
          sheetMonth(r, w, s, daysInMonth(r.month), sheetCur.w).days + ' days worked';
      } else if (curName !== mpn) kept.push('name');
    }
    var poIn = document.querySelector('#sheetFields input[data-f="position"]');
    var grIn = document.querySelector('#sheetFields input[data-f="grade"]');
    if (mpi.stage) {
      if (!s.posTyped || !String(s.position || '').trim()) {
        if (String(s.position || '') !== mpi.stage) { s.position = mpi.stage; filled.push('position'); }
        if (poIn) poIn.value = String(s.position || '');
      } else if (String(s.position || '') !== mpi.stage) kept.push('position');
    }
    if (mpi.grade) {
      if (!s.gradeTyped || !String(s.grade || '').trim()) {
        if (String(s.grade || '') !== mpi.grade) { s.grade = mpi.grade; filled.push('grade'); }
        if (grIn) grIn.value = String(s.grade || '');
      } else if (String(s.grade || '') !== mpi.grade) kept.push('grade');
    }
    var lnIn = document.querySelector('#sheetFields input[data-f="line"]');
    if (lnIn) lnIn.value = String(s.reportLine || cur.line || '');
    r.updated = Date.now();
    saveStore();
    flash('From the manpower list: ' + mpn + (mpi.stage ? ' \u00b7 ' + mpi.stage : '') + (mpi.grade ? ' \u00b7 ' + mpi.grade : '') +
      (filled.length ? '. Filled the ' + filled.join(', ') + '.' : '.') +
      (kept.length ? ' Kept the ' + kept.join(' and ') + ' you typed.' : ''));
  }

  function renderSheet() {
    var r;
    if (personState) {
      renderPersonSheetPick();
      r = personState.docs.length ? store[personState.docs[personState.selected].key] : null;
      $('#sheetView').classList.toggle('person-sheet-empty', !r || !r.workers || !r.workers.length);
      if (!r || !r.workers || !r.workers.length) return;
    }
    r = rec();
    if (!r.workers.length) return;
    if (sheetCur.w >= r.workers.length) sheetCur.w = 0;
    var w = r.workers[sheetCur.w];
    var s = sheetOf(r, w);
    var n = daysInMonth(r.month);
    /* a sheet that was created before the worker had a name never got its hours:
       pull them the first time this worker is shown with nothing in it */
    if (String(w.name || '').trim() || String(s.fingerId || '').trim()) {
      var pulled = seedMissing(r, w, s);
      if (pulled.days || pulled.ops || pulled.cleared || pulled.remarks || pulled.target) { r.updated = Date.now(); saveStore(); }
    }

    var whoHtml = '<optgroup label="In this sheet">' + r.workers.map(function (x, i) {
      var sw0 = sheetOf(r, x);
      var idBit = String(sw0.fingerId || '').trim();
      return '<option value="' + i + '"' + (i === sheetCur.w ? ' selected' : '') + '>' +
        esc(String(x.name || '').trim() || 'Worker ' + (i + 1)) + (idBit ? ' \u00b7 ' + esc(idBit) : '') + '</option>';
    }).join('') + '</optgroup>';
    var picks = pickerOptions(r, s);
    if (picks.length) {
      whoHtml += '<optgroup label="Workers with data">' + picks.map(function (p) {
        var label = (p.name || 'No name') + (p.fid ? ' \u00b7 ' + p.fid : '') + (p.from.length ? ' \u00b7 ' + p.from.join(', ') : '');
        return '<option value="n:' + esc(p.name) + '|' + esc(p.fid) + '">' + esc(label) + '</option>';
      }).join('') + '</optgroup>';
    }
    /* with a long list the dropdown is only rebuilt when the list itself
       changes, so typing in the sheet never waits for hundreds of options */
    var whoSig = r.workers.map(function (x) {
      var sx = sheetOf(r, x) || {};
      return String(x && x.id) + '|' + String((x && x.name) || '') + '|' + String(sx.fingerId || '');
    }).join('\u0001');
    if (whoSig !== sheetWhoSig) { sheetWhoSig = whoSig; $('#sheetWho').innerHTML = whoHtml; }
    var searchEl = $('#sheetWhoSearch');
    if (searchEl && searchEl.value) filterWho(searchEl.value);

    /* a worker with an ID but no name yet takes the name from the manpower list */
    /* an earlier version filled the stage from the manpower list; undo only that,
       never a stage she typed herself */
    if (s.stageAuto && String(w.stage || '') === String(s.stageAuto)) {
      w.stage = '';
      delete s.stageAuto;
      r.updated = Date.now();
      saveStore();
    }
    if (String(s.fingerId || '').trim() && window.Manpower && window.Manpower.info) {
      var mp0 = window.Manpower.info(s.fingerId);
      if (mp0) {
        var changed0 = false;
        if (mp0.name && !String(w.name || '').trim()) { w.name = mp0.name; s.nameAuto = mp0.name; changed0 = true; }
        if (mp0.line && !String(s.reportLine || '').trim()) { s.reportLine = mp0.line; changed0 = true; }
        /* position and grade are reference data: always taken from the list */
        if (mp0.stage && String(s.position || '') !== mp0.stage) { s.position = mp0.stage; changed0 = true; }
        if (mp0.grade && String(s.grade || '') !== mp0.grade) { s.grade = mp0.grade; changed0 = true; }
        if (changed0) { r.updated = Date.now(); saveStore(); }
      }
    }

    var pgIn = $('#sheetPg');
    if (pgIn) pgIn.value = cur.pg || '';
    var pgSet = {}, allRep = hourlyReports();
    Object.keys(allRep).forEach(function (k) {
      var x = allRep[k];
      if (x && String(x.pg || '').trim()) pgSet[String(x.pg).trim()] = 1;
    });
    Object.keys(store).forEach(function (k) {
      var x = store[k];
      if (x && String(x.pg || '').trim()) pgSet[String(x.pg).trim()] = 1;
    });
    var pgDl = $('#sheetPgList');
    if (pgDl) pgDl.innerHTML = Object.keys(pgSet).map(function (v) { return '<option value="' + esc(v) + '"></option>'; }).join('');

    $('#sheetFields').innerHTML = [
      ['Worker name', w.name || '', 'name'],
      ['Finger ID', s.fingerId || '', 'fingerId'],
      ['Line', (s.reportLine || cur.line || ''), 'line'],
      ['Position', s.position || '', 'position'],
      ['Grade', s.grade || '', 'grade'],
      ['Styles', stylesOf(s, daysInMonth(r.month)).join(', '), 'styles'],
      ['Month', r.month, 'month']
    ].map(function (f) {
      var ro = (f[2] === 'line' || f[2] === 'position' || f[2] === 'grade' || f[2] === 'styles') ? ' readonly' : '';
      var type = f[2] === 'month' ? ' type="month"' : '';
      return '<label class="fld"><span>' + f[0] + '</span><input data-f="' + f[2] + '"' + type + ' value="' + esc(f[1]) + '"' + ro + ' dir="auto"></label>';
    }).join('');

    var head = '<tr><th class="sh-date">DATE</th><th class="sh-op">OPERATION NAME</th><th class="sh-ht">HOUR TARGET</th>' +
      SHEET_HEAD.map(function (h) { return '<th class="sh-h">' + h + '</th>'; }).join('') +
      '<th class="sh-n">TARGET</th><th class="sh-n">PRODUCTION</th><th class="sh-n">DIFFERENCE</th><th class="sh-n">EFFICIENCY %</th></tr>';
    $('#sheetHead').innerHTML = head;

    var body = '';
    for (var d = 1; d <= n; d++) {
      var x = sheetDay(w, s, d, r, sheetCur.w);
      var we = isWeekend(r, d);
      body += '<tr class="' + (we ? 'we' : '') + '">' +
        '<td class="sh-date">' + dateShort(r, d) +
          (x.style && norm(x.style) !== norm(cur.pg) ? '<i class="sh-st">' + esc(x.style) + '</i>' : '') + '</td>' +
        '<td class="sh-op"><input class="sh-op-in" data-d="' + d + '" dir="auto" aria-label="Day ' + d + ' operation" value="' + esc(x.op) + '">' +
          (x.remark6s ? '<i class="sh-rm" dir="auto" title="' + esc(x.remark6s) + '">' + esc(x.remark6s) + '</i>' : '') +
          (x.remark ? '<i class="sh-rm sh-rm-2" dir="auto" title="' + esc(x.remark) + '">' + esc(x.remark) + '</i>' : '') + '</td>' +
        '<td class="sh-ht">' + (x.hourly ? fmt(x.hourly) : '') + '</td>' +
        x.vals.map(function (v, i) {
          return '<td class="sh-h"><input class="sh-in" data-d="' + d + '" data-i="' + i + '" inputmode="numeric" value="' + (v == null ? '' : fmt(v)) + '" aria-label="Day ' + d + ' hour ' + (i + 1) + '"></td>';
        }).join('') +
        '<td class="sh-n">' + (x.worked ? fmt(x.tgt) : '') + '</td>' +
        '<td class="sh-n sh-prod">' + (x.worked ? fmt(x.prod) : '') + '</td>' +
        '<td class="sh-n sh-diff ' + (x.worked ? (x.diff >= 0 ? 'pos' : 'neg') : '') + '">' + (x.worked ? (x.diff > 0 ? '+' : '') + fmt(x.diff) : '') + '</td>' +
        '<td class="sh-n sh-eff ' + (x.eff == null ? '' : effState(x.eff)) + '">' + (x.eff == null ? '' : Math.round(x.eff) + '%') + '</td>' +
        '</tr>';
    }
    $('#sheetBody').innerHTML = body;

    var T = sheetMonth(r, w, s, n, sheetCur.w);
    /* one cell per column, exactly like the day rows, so each total sits under
       its own header on the phone layout and the wide table alike */
    $('#sheetFoot').innerHTML = '<tr class="sh-tot">' +
      '<td class="sh-date">TOTAL</td><td class="sh-op">' + T.days + ' days</td><td class="sh-ht"></td>' +
      SHEET_HEAD.map(function () { return '<td class="sh-h"></td>'; }).join('') +
      '<td class="sh-n">' + (T.tgt ? fmt(T.tgt) : '') + '</td><td class="sh-n">' + (T.prod ? fmt(T.prod) : '') + '</td>' +
      '<td class="sh-n ' + (T.diff >= 0 ? 'pos' : 'neg') + '">' + (T.days ? (T.diff > 0 ? '+' : '') + fmt(T.diff) : '') + '</td>' +
      '<td class="sh-n ' + (T.eff == null ? '' : effState(T.eff)) + '">' + (T.eff == null ? '' : T.eff.toFixed(1) + '%') + '</td></tr>';

    var styles = stylesOf(s, n);
    $('#sheetSum').textContent = monthLabel(r.month) + ' \u00b7 ' + (String(w.name || '').trim() || 'Worker') + ' \u00b7 ' + T.days + ' days worked' +
      (styles.length ? ' \u00b7 styles ' + styles.join(', ') : '');

    if (personState) {
      $$('#sheetView input').forEach(function (el) { el.readOnly = true; });
      $('#sheetHint').textContent = 'Reading this person’s synced worker sheet.';
    } else sheetIdNote(w, s);
  }

  /* ---------------- per-hour remarks, for the printed sheet ---------------- */
  /* The Hourly tab is where an hour's remark is written, and it belongs to that
     day's row. The printed sheet reads them straight from the reports (one pass
     over the month) instead of copying them into the sheet, so nothing can go
     stale and nothing has to be typed twice. */
  var sheetHourIdx = null;

  function hourRemarkIndex(r) {
    var idx = { byId: {}, byName: {} };
    var month = String((r && r.month) || '').slice(0, 7);
    var all = hourlyReports();
    Object.keys(all).forEach(function (k) {
      var rep = all[k];
      if (!rep) return;
      var day = String(rep.date || '').slice(0, 10);
      if (month && day.slice(0, 7) !== month) return;
      var dn = String(Number(day.slice(8, 10)));
      (rep.rows || []).forEach(function (row) {
        var hr = row && row.hr;
        if (!hr || typeof hr !== 'object') return;
        var keys = Object.keys(hr).filter(function (h) { return String(hr[h] || '').trim(); });
        if (!keys.length) return;
        var wid = norm(row.wid), nm = norm(row.worker), spots = [];
        if (wid) spots.push([idx.byId, wid]);
        if (nm) spots.push([idx.byName, nm]);
        spots.forEach(function (spot) {
          var store = spot[0], id = spot[1];
          if (!store[id]) store[id] = {};
          if (!store[id][dn]) store[id][dn] = {};
          keys.forEach(function (h) {
            var txt = String(hr[h]).trim();
            var cur = store[id][dn][h];
            if (!cur) store[id][dn][h] = txt;
            else if (cur !== txt && cur.split(' / ').indexOf(txt) === -1) store[id][dn][h] = cur + ' / ' + txt;
          });
        });
      });
    });
    return idx;
  }

  function sheetHourRemarks(w, s, d) {
    var idx = sheetHourIdx;
    if (!idx) return {};
    var fid = norm(s && s.fingerId), nm = norm(w && w.name);
    var got = (fid && idx.byId[fid] && idx.byId[fid][d]) || (nm && idx.byName[nm] && idx.byName[nm][d]) || null;
    return got || {};
  }

  function hourText(h) { return String(h || '').replace('.', ':'); }

  /* ---------------- sheet print (one page per worker) ---------------- */
  function sheetPageHtml(r, w, idx, last, total) {
    var s = sheetOf(r, w);
    var n = daysInMonth(r.month);
    var head = ['DATE', 'OPERATION NAME', 'HOUR TARGET'].concat(SHEET_HEAD, ['TARGET', 'PRODUCTION', 'DIFFERENCE', 'EFFICIENCY %', 'WORKER SIGNATURE', 'SV SIGNATURE', '6S REMARKS', 'REMARK']);
    var widths = [6, 9, 5].concat([3.8, 3.8, 3.8, 3.8, 3.8, 3.8, 3.8, 3.8, 3.8], [5, 6, 5.5, 5.5, 7, 7, 9, 9]);
    var sum = widths.reduce(function (a, b) { return a + b; }, 0);
    var html = '<div class="paper-sheet' + (last ? '' : ' pb') + '">' +
      '<div class="ps-top">' +
      '<div class="ps-brand"><strong>ALEX APPARELS</strong><span>Monthly worker sheet \u00b7 ' + esc(monthLabel(r.month)) + '</span></div>' +
      '<table class="ps-meta"><tr>' +
      '<td><i>WORKER NAME</i><b dir="auto">' + esc(String(w.name || '').trim()) + '</b></td>' +
      '<td><i>FINGER ID</i><b dir="auto">' + esc(s.fingerId || '') + '</b></td>' +
      '<td><i>LINE</i><b dir="auto">' + esc(s.reportLine || cur.line || '') + '</b></td>' +
      '<td><i>HOUR TARGET</i><b>' + esc(hourTargetLabel(w, s, n)) + '</b></td>' +
      '</tr><tr>' +
      '<td colspan="2"><i>POSITION</i><b dir="auto">' + esc(s.position || '') + '</b></td>' +
      '<td colspan="2"><i>GRADE</i><b dir="auto">' + esc(s.grade || '') + '</b></td>' +
      '</tr><tr>' +
      '<td colspan="4"><i>STYLES</i><b dir="auto">' + esc(stylesOf(s, n).join(', ')) + '</b></td>' +
      '</tr></table></div>' +
      '<table class="ps-grid"><colgroup>' + widths.map(function (x) { return '<col style="width:' + (x / sum * 100) + '%">'; }).join('') + '</colgroup>' +
      '<thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>';
    /* the hour columns keep their width: a remark is a small number in the cell
       and a line under the grid, never extra text inside the column */
    var remSeq = [];
    function remSup(dayNo, hk, txt) {
      remSeq.push({ d: dayNo, h: hk, t: txt });
      return '<sup class="pr-ref">' + remSeq.length + '</sup>';
    }
    for (var d = 1; d <= n; d++) {
      var x = sheetDay(w, s, d, r, idx);
      var hrem = sheetHourRemarks(w, s, d);
      html += '<tr class="' + (isWeekend(r, d) ? 'we' : '') + '">' +
        '<td>' + dateShort(r, d) + '</td><td class="lft">' + esc(x.op) + '</td>' +
        '<td>' + (x.hourly ? fmt(x.hourly) : '') + '</td>' +
        x.vals.map(function (v, i) {
          var hk = SHEET_HOURS[x.keys[i]];
          var txt = hk ? String(hrem[hk] || '').trim() : '';
          return '<td>' + (v == null ? '' : fmt(v)) + (txt ? remSup(d, hk, txt) : '') + '</td>';
        }).join('') +
        '<td>' + (x.worked ? fmt(x.tgt) : '') + '</td><td>' + (x.worked ? fmt(x.prod) : '') + '</td>' +
        '<td>' + (x.worked ? (x.diff > 0 ? '+' : '') + fmt(x.diff) : '') + '</td>' +
        '<td>' + (x.eff == null ? '' : Math.round(x.eff) + '%') + '</td><td></td><td></td>' +
        '<td class="lft">' + esc(x.remark6s || '') + '</td><td class="lft">' + esc(x.remark || '') + '</td></tr>';
    }
    var T = sheetMonth(r, w, s, n, idx);
    html += '</tbody><tfoot><tr class="sh-tot"><td>TOTAL</td><td>' + T.days + ' days</td><td></td>' +
      SHEET_HEAD.map(function () { return '<td></td>'; }).join('') +
      '<td>' + (T.tgt ? fmt(T.tgt) : '') + '</td><td>' + (T.prod ? fmt(T.prod) : '') + '</td>' +
      '<td>' + (T.days ? (T.diff > 0 ? '+' : '') + fmt(T.diff) : '') + '</td>' +
      '<td>' + (T.eff == null ? '' : T.eff.toFixed(1) + '%') + '</td><td></td><td></td></tr></tfoot></table>' +
      (remSeq.length
        ? '<div class="ps-remarks"><b class="ps-rm-h">Hour remarks</b><ul>' + remSeq.map(function (q, j) {
            return '<li><b>' + (j + 1) + '</b><span>' + dateShort(r, q.d) + ' \u00b7 ' + esc(hourText(q.h)) + '</span> <em dir="auto">' + esc(q.t) + '</em></li>';
          }).join('') + '</ul></div>'
        : '') +
      '<p class="ps-note">Page 1 of 1 \u00b7 grey rows are Fridays \u00b7 target = hour target \u00d7 hours worked \u00b7 efficiency = production \u00f7 target</p>' +
      '</div>';
    return html;
  }

  function prepareSheetPrint() {
    var r = rec();
    sheetHourIdx = hourRemarkIndex(r);
    var hrBox = document.getElementById('paperRemarks');
    if (hrBox) { hrBox.innerHTML = ''; hrBox.hidden = true; }
    var brand = $('.print-head .ph-brand span');
    if (brand) brand.textContent = 'Monthly worker sheet';
    var box = $('#phMeta');
    if (box) box.innerHTML = '';
    var ph = $('.print-head');
    if (ph) ph.style.display = 'none';
    /* the sheet prints the worker she picked, on his own page */
    var only = r.workers[sheetCur.w];
    $('#paperTable').innerHTML = only ? sheetPageHtml(r, only, sheetCur.w, true, 1) : '';
    $('#printNote').textContent = '';
  }

  function doPrintSheet() {
    prepareSheetPrint();
    setTimeout(function () { window.print(); }, 60);
  }

  /* ---------------- sheet PDF ---------------- */
  function renderSheetPdf(doc, regular, bold, PDFLib, r) {
    var rgb = PDFLib.rgb, T = textKit();
    var INK = rgb(0.059, 0.09, 0.125), MUTED = rgb(0.42, 0.47, 0.52);
    var LINE = rgb(0.66, 0.71, 0.76), HEAD_BG = rgb(0.93, 0.945, 0.957), WE = rgb(0.855, 0.875, 0.898);
    var GOOD = rgb(0.043, 0.478, 0.294), WARN = rgb(0.635, 0.384, 0.039), BAD = rgb(0.702, 0.149, 0.118);
    var PAGE_W = 841.89, PAGE_H = 595.28, M = 22;
    var avail = PAGE_W - M * 2;
    var n = daysInMonth(r.month);

    var head = ['DATE', 'OPERATION NAME', 'HOUR TARGET'].concat(SHEET_HEAD, ['TARGET', 'PRODUCTION', 'DIFFERENCE', 'EFFICIENCY %', 'WORKER SIGNATURE', 'SV SIGNATURE', '6S REMARKS', 'REMARK']);
    var weights = [6, 9, 5].concat([3.8, 3.8, 3.8, 3.8, 3.8, 3.8, 3.8, 3.8, 3.8], [5, 6, 5.5, 5.5, 7, 7, 9, 9]);
    var sumW = weights.reduce(function (a, b) { return a + b; }, 0);
    var x = M, cols = weights.map(function (w) { var c = { x: x, w: (w / sumW) * avail }; x += c.w; return c; });
    /* a remark that does not fit its column goes on a second line inside the
       same cell rather than being cut off */
    function wrapLines(txt, font, size, maxW, maxLines) {
      var words = String(txt == null ? '' : txt).split(/\s+/), lines = [], cur = '';
      for (var i = 0; i < words.length; i++) {
        var t = cur ? cur + ' ' + words[i] : words[i];
        if (T.measure(t, font, size) <= maxW) { cur = t; continue; }
        if (cur) lines.push(cur);
        cur = words[i];
        if (lines.length >= maxLines - 1) break;
      }
      if (cur && lines.length < maxLines) lines.push(cur);
      return lines.length ? lines : [''];
    }

    /* one page: the worker she picked */
    var onlyOne = r.workers[sheetCur.w];
    (onlyOne ? [{ w: onlyOne, wi: sheetCur.w }] : []).forEach(function (item) {
      var w = item.w, wi = item.wi;
      var s = sheetOf(r, w);
      var page = doc.addPage([PAGE_W, PAGE_H]);
      var top = PAGE_H - M;

      T.draw(page, 'ALEX APPARELS', { x: M, y: top - 13, size: 13, font: bold, color: INK });
      T.draw(page, 'MONTHLY WORKER SHEET', { x: M, y: top - 22, size: 6.4, font: bold, color: MUTED });

      /* meta block: 4 boxes x 2 rows */
      var items = [
        ['WORKER NAME', String(w.name || '').trim()], ['FINGER ID', s.fingerId || ''], ['LINE', s.reportLine || cur.line || ''],
        ['HOUR TARGET', hourTargetLabel(w, s, n)],
        ['POSITION', s.position || ''], ['GRADE', s.grade || ''], ['STYLES', stylesOf(s, n).join(', ')]
      ];
      var cw = (avail - 190) / 4;
      items.forEach(function (it, i) {
        var col = i % 4, row = Math.floor(i / 4);
        var bx = M + avail - (4 - col) * cw;
        var by = top - 24 - row * 15;
        page.drawRectangle({ x: bx, y: by, width: cw, height: 15, borderColor: LINE, borderWidth: 0.6 });
        T.draw(page, it[0], { x: bx + 3, y: by + 8.6, size: 4.6, font: bold, color: MUTED });
        /* a long worker name shrinks to fit its box instead of being cut off */
        var vtext = String(it[1] || ''), vmax = cw - 6, vsize = 7;
        while (vsize > 4.4 && T.measure(vtext, bold, vsize) > vmax) vsize -= 0.2;
        T.draw(page, vtext, { x: bx + 3, y: by + 2.4, size: Math.max(4.4, vsize), font: bold, color: INK, maxW: vmax });
      });

      /* table */
      var tableTop = top - 56;
      var headH = 12;
      page.drawRectangle({ x: M, y: tableTop - headH, width: avail, height: headH, color: HEAD_BG });
      head.forEach(function (h, i) {
        T.draw(page, h, { x: cols[i].x, y: tableTop - 8.4, size: 4.9, font: bold, color: INK, w: cols[i].w, align: 'center', maxW: cols[i].w - 2 });
      });

      /* the hours' own remarks for this worker: a small reference in the hour
         cell and a block under the grid, so no column changes width */
      var remList = [];
      for (var rd = 1; rd <= n; rd++) {
        var hrem0 = sheetHourRemarks(w, s, rd);
        Object.keys(hrem0).forEach(function (h) { remList.push({ d: rd, h: h, text: String(hrem0[h]).trim() }); });
      }
      var remH = 0;
      if (remList.length) {
        remH = 12;
        remList.forEach(function (q) { remH += 6.2 + wrapLines(q.text, regular, 5.2, avail - 78, 2).length * 5.6; });
      }

      var footH = 16;
      var rowsTop = tableTop - headH;
      var rowH = Math.min(13.4, (rowsTop - (M + footH + remH)) / (n + 1));

      var y = rowsTop;
      for (var d = 1; d <= n; d++) {
        var day = sheetDay(w, s, d, r, wi);
        if (isWeekend(r, d)) page.drawRectangle({ x: M, y: y - rowH, width: avail, height: rowH, color: WE });
        T.draw(page, dateShort(r, d), { x: cols[0].x + 2, y: y - rowH + 3.6, size: 5.6, font: regular, color: INK });
        T.draw(page, day.op, { x: cols[1].x + 2, y: y - rowH + 3.6, size: 5.6, font: regular, color: INK, maxW: cols[1].w - 4 });
        [day.remark6s, day.remark].forEach(function (txt, ri) {
          if (!txt) return;
          var c = cols[18 + ri], lines = wrapLines(txt, regular, 4.4, c.w - 3, 2);
          lines.forEach(function (ln, li) {
            T.draw(page, ln, { x: c.x + 1.5, y: y - rowH + (lines.length > 1 ? 8.4 - li * 4.2 : 5.2), size: 4.4, font: regular, color: MUTED, maxW: c.w - 3 });
          });
        });
        T.draw(page, day.hourly ? fmt(day.hourly) : '', { x: cols[2].x, y: y - rowH + 3.6, size: 5.6, font: regular, color: INK, w: cols[2].w, align: 'center' });
        day.vals.forEach(function (v, i2) {
          if (v == null) return;
          T.draw(page, fmt(v), { x: cols[3 + i2].x, y: y - rowH + 3.6, size: 5.6, font: regular, color: INK, w: cols[3 + i2].w, align: 'center' });
          var hk2 = SHEET_HOURS[day.keys[i2]];
          if (!hk2) return;
          for (var q2 = 0; q2 < remList.length; q2++) {
            if (remList[q2].d === d && remList[q2].h === hk2) {
              T.draw(page, String(q2 + 1), { x: cols[3 + i2].x + cols[3 + i2].w - 7, y: y - rowH + 9.4, size: 3.4, font: bold, color: INK, w: 6, align: 'right' });
              break;
            }
          }
        });
        var cT = cols[12], cP = cols[13], cD = cols[14], cE = cols[15];
        if (day.worked) {
          T.draw(page, fmt(day.tgt), { x: cT.x, y: y - rowH + 3.6, size: 5.6, font: regular, color: INK, w: cT.w, align: 'center' });
          T.draw(page, fmt(day.prod), { x: cP.x, y: y - rowH + 3.6, size: 5.6, font: regular, color: INK, w: cP.w, align: 'center' });
          T.draw(page, (day.diff > 0 ? '+' : '') + fmt(day.diff), { x: cD.x, y: y - rowH + 3.6, size: 5.6, font: regular, color: day.diff >= 0 ? GOOD : BAD, w: cD.w, align: 'center' });
          T.draw(page, Math.round(day.eff) + '%', { x: cE.x, y: y - rowH + 3.6, size: 5.6, font: bold, color: day.eff >= 100 ? GOOD : day.eff >= 85 ? WARN : BAD, w: cE.w, align: 'center' });
        }
        y -= rowH;
      }

      /* total row */
      var TM = sheetMonth(r, w, s, n, wi);
      page.drawRectangle({ x: M, y: y - footH, width: avail, height: footH, color: HEAD_BG });
      T.draw(page, 'TOTAL \u00b7 ' + TM.days + ' days', { x: cols[0].x + 2, y: y - footH + 5, size: 5.8, font: bold, color: INK });
      T.draw(page, TM.tgt ? fmt(TM.tgt) : '', { x: cols[12].x, y: y - footH + 5, size: 5.8, font: bold, color: INK, w: cols[12].w, align: 'center' });
      T.draw(page, TM.prod ? fmt(TM.prod) : '', { x: cols[13].x, y: y - footH + 5, size: 5.8, font: bold, color: INK, w: cols[13].w, align: 'center' });
      T.draw(page, TM.days ? (TM.diff > 0 ? '+' : '') + fmt(TM.diff) : '', { x: cols[14].x, y: y - footH + 5, size: 5.8, font: bold, color: TM.diff >= 0 ? GOOD : BAD, w: cols[14].w, align: 'center' });
      T.draw(page, TM.eff == null ? '' : TM.eff.toFixed(1) + '%', { x: cols[15].x, y: y - footH + 5, size: 5.8, font: bold, color: INK, w: cols[15].w, align: 'center' });

      /* grid */
      var gridTop = tableTop, gridBottom = y - footH;
      cols.forEach(function (c) {
        page.drawLine({ start: { x: c.x, y: gridTop }, end: { x: c.x, y: gridBottom }, thickness: 0.4, color: LINE });
      });
      page.drawLine({ start: { x: M + avail, y: gridTop }, end: { x: M + avail, y: gridBottom }, thickness: 0.4, color: LINE });
      page.drawLine({ start: { x: M, y: gridTop }, end: { x: M + avail, y: gridTop }, thickness: 0.7, color: LINE });
      page.drawLine({ start: { x: M, y: tableTop - headH }, end: { x: M + avail, y: tableTop - headH }, thickness: 0.5, color: LINE });
      for (var d3 = 0; d3 <= n; d3++) {
        var ly = rowsTop - d3 * rowH;
        page.drawLine({ start: { x: M, y: ly }, end: { x: M + avail, y: ly }, thickness: 0.35, color: LINE });
      }
      page.drawLine({ start: { x: M, y: gridBottom }, end: { x: M + avail, y: gridBottom }, thickness: 0.6, color: LINE });

      /* hour remarks for this worker, under the grid */
      if (remList.length) {
        var by2 = gridBottom - 9;
        T.draw(page, 'HOUR REMARKS', { x: M, y: by2, size: 5.4, font: bold, color: MUTED });
        by2 -= 7.2;
        remList.forEach(function (q, qi) {
          if (by2 < M + 3) return;
          var head2 = (qi + 1) + '   ' + dateShort(r, q.d) + ' \u00b7 ' + hourText(q.h);
          T.draw(page, head2, { x: M, y: by2, size: 5.2, font: bold, color: INK, maxW: 74 });
          var lines = wrapLines(q.text, regular, 5.2, avail - 78, 2);
          lines.forEach(function (ln, li) {
            T.draw(page, ln, { x: M + 78, y: by2 - li * 5.6, size: 5.2, font: regular, color: INK, maxW: avail - 78 });
          });
          by2 -= 6.2 + (lines.length - 1) * 5.6;
        });
      }

      T.draw(page, 'Page 1 of 1 \u00b7 grey rows are Fridays \u00b7 target = hour target \u00d7 hours worked \u00b7 efficiency = production \u00f7 target',
        { x: M, y: M - 4, size: 5.4, font: regular, color: MUTED });
    });

    return doc;
  }

  function buildSheetPdf(r) {
    sheetHourIdx = hourRemarkIndex(r);
    return pdfLibsReady().then(function (libs) {
      var PDFLib = libs.PDFLib;
      return PDFLib.PDFDocument.create().then(function (doc) {
        doc.registerFontkit(libs.fontkit);
        return pdfFontBufs().then(function (bufs) {
          return Promise.all([
            doc.embedFont(bufs[0], { subset: true }),
            doc.embedFont(bufs[1], { subset: true })
          ]).then(function (f) { return renderSheetPdf(doc, f[0], f[1], PDFLib, r); });
        });
      }).then(function (doc2) { return doc2.save({ useObjectStreams: false }); });
    });
  }

  /* ---------------- sheet Excel ---------------- */
  /* A worker slot is exported only when it carries a name or hours. Slots left
     empty (no name, no hours, no operation) stay out of the Excel, the PDF and
     Print, so one table comes out per worker that actually exists. */
  function liveWorkers(r) {
    var n = daysInMonth(r.month), out = [];
    r.workers.forEach(function (w, wi) {
      if (!w) return;
      var s = sheetOf(r, w);
      if (String(w.name || '').trim() !== '') { out.push({ w: w, wi: wi }); return; }
      for (var d = 1; d <= n; d++) {
        var x = sheetDay(w, s, d, r, wi);
        if (x.worked || String(x.op || '').trim()) { out.push({ w: w, wi: wi }); return; }
      }
    });
    /* a sheet with nothing in it yet still exports the slot being edited */
    if (!out.length && r.workers[sheetCur.w]) out.push({ w: r.workers[sheetCur.w], wi: sheetCur.w });
    return out;
  }

  function sheetMatrix(r) {
    var rows = [], n = daysInMonth(r.month);
    var head = ['DATE', 'OPERATION NAME', 'HOUR TARGET'].concat(SHEET_HEAD, ['TARGET', 'PRODUCTION', 'DIFFERENCE', 'EFFICIENCY %', 'WORKER SIGNATURE', 'SV SIGNATURE', '6S REMARKS', 'REMARK']);
    var list = liveWorkers(r);
    list.forEach(function (item, k) {
      var w = item.w, wi = item.wi;
      var s = sheetOf(r, w);
      rows.push(['ALEX APPARELS', 'Monthly worker sheet', monthLabel(r.month)]);
      rows.push(['WORKER NAME', String(w.name || '').trim(), 'FINGER ID', s.fingerId || '', 'LINE', s.reportLine || cur.line || '']);
      rows.push(['POSITION', s.position || '', 'GRADE', s.grade || '', 'HOUR TARGET', hourTargetLabel(w, s, n)]);
      rows.push(['STYLES', stylesOf(s, n).join(', ')]);
      rows.push(head);
      for (var d = 1; d <= n; d++) {
        var x = sheetDay(w, s, d, r, wi);
        rows.push([dateShort(r, d), x.op, x.hourly ? Math.round(x.hourly * 100) / 100 : ''].concat(
          x.vals.map(function (v) { return v == null ? '' : v; }),
          [x.worked ? Math.round(x.tgt * 100) / 100 : '', x.worked ? Math.round(x.prod * 100) / 100 : '',
           x.worked ? Math.round(x.diff * 100) / 100 : '', x.eff == null ? '' : Math.round(x.eff * 10) / 10, '', '',
           x.remark6s || '', x.remark || '']
        ));
      }
      var T = sheetMonth(r, w, s, n, wi);
      rows.push(['TOTAL', T.days + ' days', ''].concat(new Array(9).fill(''),
        [Math.round(T.tgt * 100) / 100, Math.round(T.prod * 100) / 100, Math.round(T.diff * 100) / 100, T.eff == null ? '' : Math.round(T.eff * 10) / 10, '', '', '', '']));
      /* the hours' own remarks sit under the rows, so no hour column changes
         width and every total stays under its own header */
      var hrRows = [];
      for (var hd = 1; hd <= n; hd++) {
        var hrem = sheetHourRemarks(w, s, hd);
        Object.keys(hrem).forEach(function (h) { hrRows.push([dateShort(r, hd), hourText(h), hrem[h]]); });
      }
      if (hrRows.length) {
        rows.push([]);
        rows.push(['HOUR REMARKS']);
        rows.push(['NO', 'DATE', 'HOUR', 'REMARK']);
        hrRows.forEach(function (q, qi) { rows.push([qi + 1, q[0], q[1], q[2]]); });
      }
      if (k < list.length - 1) { rows.push([]); rows.push([]); }
    });
    return rows;
  }

  function sheetCsv(r) {
    var cell = function (v) {
      var str = String(v == null ? '' : v);
      if (typeof v === 'string' && (/^\s*[=+@-]/.test(str) || /^[\t\r\n]/.test(str))) str = "'" + str;
      return '"' + str.replace(/"/g, '""') + '"';
    };
    return '\uFEFF' + sheetMatrix(r).map(function (row) { return row.map(cell).join(','); }).join('\r\n');
  }

  /* ---------------- tab ---------------- */
  function setTab(which) {
    if (which === 'monthly') which = 'sheet';   /* the old monthly grid is gone */
    isSheet = which === 'sheet';
    isMonthly = false;
    document.body.setAttribute('data-tab', isSheet ? 'sheet' : 'hourly');
    $$('#monTabs button').forEach(function (b) {
      var on = b.getAttribute('data-tab') === which;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (!personState && !restoringPersonTab) try { localStorage.setItem(TAB_KEY, which); } catch (e) {}
    if (isSheet) {
      renderSheet();
    } else {
      var brand = $('.print-head .ph-brand span');
      if (brand) brand.textContent = 'Hourly Production Report';
      var ph = $('.print-head');
      if (ph) ph.style.display = '';
      var paper = $('#paperTable');
      if (paper) paper.innerHTML = '';
    }
    window.scrollTo(0, 0);
    /* let the header pill follow the tab: on the sheet it shows the sheet's PG */
    try { document.dispatchEvent(new CustomEvent('alex-tab-change')); } catch (e) {}
  }

  /* ---------------- workers ---------------- */
  function addWorker() {
    var r = rec();
    /* no ceiling on the number of workers: a sheet can hold the whole line */
    r.workers.push({ id: 'w' + (++r.seq), name: '', stage: '', target: 0 });
    r.updated = Date.now();
    saveStore();
    sheetCur.w = r.workers.length - 1;
    renderSheet();
    render();
  }

  function askDelete(o) {
    return (window.AskDelete ? window.AskDelete(o) : Promise.resolve(window.confirm(o.body || 'تأكيد الحذف؟')));
  }

  function removeWorker(i) {
    var r0 = rec();
    if (r0.workers.length <= 1) { flash('Keep at least one worker'); return; }
    var w0 = r0.workers[i];
    if (!w0) return;
    var nm0 = String(w0.name || '').trim() || 'العامل ده';
    askDelete({
      body: 'هيتم حذف ' + nm0 + ' وكل الساعات والأرقام اللي عليها في شيت ' + monthLabel(r0.month) +
        '. الحذف مش بيرجع، والشيت هيفضل من غير العامل ده.',
      yes: 'حذف العامل'
    }).then(function (ok) { if (ok) removeWorkerNow(i); });
  }

  function removeWorkerNow(i) {
    var r = rec();
    if (r.workers.length <= 1) { flash('Keep at least one worker'); return; }
    var w = r.workers[i];
    if (!w) return;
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
    if (sheetCur.w >= r.workers.length) sheetCur.w = Math.max(0, r.workers.length - 1);
    renderSheet();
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
        if (w2) { w2.target = num(digits(el.value)); w2.targetManual = 1; r.updated = Date.now(); saveStore(); }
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
    $('#mcClear').addEventListener('click', function () {
      var rr = rec(), dd = dayCur.d;
      if (!String($('#mcInput').value || '').trim()) { $('#mcInput').value = ''; saveCell(false); return; }
      askDelete({
        body: 'هيتم مسح الرقم اللي في خانة يوم ' + dd + ' للعامل ' + ((rr.workers[dayCur.i] && String(rr.workers[dayCur.i].name || '').trim()) || 'ده') + '. مش هيرجع.',
        yes: 'مسح الرقم'
      }).then(function (ok) { if (ok) { $('#mcInput').value = ''; saveCell(false); } });
    });
    $('#mcCancel').addEventListener('click', function () { $('#monCellDlg').close(); });
    $('#mcClose').addEventListener('click', function () { $('#monCellDlg').close(); });
    closeOnBackdrop($('#monCellDlg'));

    $('#mdDone').addEventListener('click', function () { $('#monDayDlg').close(); });
    $('#mdClose').addEventListener('click', function () { $('#monDayDlg').close(); });
    closeOnBackdrop($('#monDayDlg'));
    $('#mdClearTyped').addEventListener('click', function () {
      var r0 = rec(), d0 = dayCur.d;
      askDelete({
        body: 'هيتم مسح أرقام يوم ' + d0 + ' اللي انتي كتبتيها، والشيت هيرجع لأرقام الـ Hourly. الحذف مش بيرجع.',
        yes: 'مسح اليوم'
      }).then(function (ok) {
      if (!ok) return;
      var r = rec(), d = dayCur.d;
      delete r.days[d];
      r.mode[d] = 'auto';
      r.updated = Date.now();
      saveStore();
      render();
      $('#mdNote').textContent = modeNote(r, d, 'auto', false);
      syncClearTyped();
      });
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
    window.addEventListener('beforeprint', function () { if (isSheet) prepareSheetPrint(); });

    /* worker sheet */
    $('#sheetWho').addEventListener('change', function () {
      var v = String(this.value || '');
      if (v.indexOf('n:') === 0) { addPickedWorker(v.slice(2)); return; }
      sheetCur.w = +v || 0; renderSheet();
    });
    var whoSearch = $('#sheetWhoSearch');
    if (whoSearch) whoSearch.addEventListener('input', function () { filterWho(this.value); });
    var sheetPgIn = $('#sheetPg');
    if (sheetPgIn) sheetPgIn.addEventListener('change', function () {
      if (personState) return;
      var v = String(this.value || '').trim();
      cur.pg = v;
      var ln = v ? pgLineFor(cur.month, v) : '';
      if (ln) cur.line = ln;
      writeSel();
      sheetCur.w = 0;
      render();
      renderSheet();
      try { document.dispatchEvent(new CustomEvent('alex-tab-change')); } catch (e) {}
    });
    $('#sheetAddWorker').addEventListener('click', function () { addWorker(); });
    $('#sheetDelWorker').addEventListener('click', function () { removeWorker(sheetCur.w); });
    var fidTimer = null;
    $('#sheetFields').addEventListener('input', function (e) {
      if (personState) return;
      var f = e.target.getAttribute('data-f');
      if (!f) return;
      var r = rec(), w = r.workers[sheetCur.w], s = sheetOf(r, w);
      if (f === 'name') { w.name = e.target.value; s.nameTyped = 1; }
      else if (f === 'position') { s.position = e.target.value; s.posTyped = 1; }
      else if (f === 'grade') { s.grade = e.target.value; s.gradeTyped = 1; }
      else if (f === 'stage') w.stage = e.target.value;
      else if (f === 'hourly') { w.target = num(digits(e.target.value)) * 9; s.targetTyped = 1; s.targetAuto = 0; }
      else s[f] = e.target.value;
      r.updated = Date.now();
      saveStore();
      /* the ID fills the name, position and grade as it is typed, without
         waiting for the field to lose focus */
      if (f === 'fingerId') {
        clearTimeout(fidTimer);
        fidTimer = setTimeout(function () {
          if (personState) return;
          var rr = rec(), ww = rr.workers[sheetCur.w], ss = sheetOf(rr, ww);
          var id = String(ss.fingerId || '').trim();
          if (!id || !window.Manpower || !window.Manpower.info || !window.Manpower.info(id)) return;
          fillSheetFromManpower(ww, ss, rr, false);
        }, 600);
      }
    });
    /* the month and the line say which sheet is being edited: changing either
       opens that sheet instead of quietly editing the old one */
    function switchSheet(nextMonth, nextLine) {
      if (personState) return;
      var from = recKey(cur.month, cur.pg, cur.line);
      var to = recKey(nextMonth, cur.pg, nextLine);
      if (from === to) return;
      /* the style is no longer picked in the sheet header: when a sheet already
         exists for that month and line, open it as it is - whatever style it
         carries - instead of starting a second empty sheet beside it */
      if (!store[to]) {
        var alt = Object.keys(store).filter(function (k) {
          var x = store[k];
          return x && String(x.month || '') === nextMonth && norm(x.line) === norm(nextLine);
        }).sort(function (a, b) { return (Number(store[b].updated) || 0) - (Number(store[a].updated) || 0); })[0];
        if (alt) { cur.pg = String(store[alt].pg || ''); to = alt; }
      }
      var had = store[from];
      cur.month = nextMonth;
      cur.line = nextLine;
      writeSel();
      if (!store[to] && had) {
        /* a sheet for that month or line does not exist yet: start it with the
           same worker rows (names, IDs, targets) so she is not looking at an
           empty form. The hours of the old sheet stay where they were; a new
           month or line starts with no production of its own. */
        var copy = { month: nextMonth, pg: cur.pg, line: nextLine, seq: had.seq, updated: Date.now(),
          mode: {}, days: {}, workers: JSON.parse(JSON.stringify(had.workers || [])), sheets: {} };
        Object.keys(had.sheets || {}).forEach(function (id) {
          var src = had.sheets[id] || {};
          copy.sheets[id] = { fingerId: src.fingerId || '', position: src.position || '', grade: src.grade || '',
            reportLine: src.reportLine || '', start: src.start || '', jobStart: src.jobStart || '',
            hours: {}, ops: {}, opsAuto: {}, autoH: {}, tgtOf: {} };
        });
        store[to] = copy;
        saveStore();
      }
      sheetCur.w = 0;
      render();
      renderSheet();
      try { document.dispatchEvent(new CustomEvent('alex-tab-change')); } catch (err) {}
    }

    $('#sheetFields').addEventListener('change', function (e) {
      if (personState) return;
      var f = e.target.getAttribute('data-f');
      if (f === 'month') {
        var mv = String(e.target.value || '').trim();
        if (!/^\d{4}-\d{2}$/.test(mv)) { renderSheet(); return; }
        switchSheet(mv, cur.line);
        return;
      }
      if (!f) return;
      var r = rec(), w = r.workers[sheetCur.w], s = sheetOf(r, w);
      /* name, ID and dates change nothing in the rows: refresh the bits that
         show them instead of rebuilding the form under the caret */
      if (f === 'name' || f === 'fingerId' || f === 'jobStart' || f === 'start') {
        if (f === 'name') {
          var opt = document.querySelector('#sheetWho option[value="' + sheetCur.w + '"]');
          if (opt) opt.textContent = String(w.name || '').trim() || 'Worker ' + (sheetCur.w + 1);
          var sum = $('#sheetSum');
          if (sum) sum.textContent = monthLabel(r.month) + ' \u00b7 ' + (String(w.name || '').trim() || 'Worker') + ' \u00b7 ' +
            sheetMonth(r, w, s, daysInMonth(r.month), sheetCur.w).days + ' days worked';
        }
        if (f === 'fingerId') {
          fillSheetFromManpower(w, s, r, true);
        }
        return;
      }
      var pos = String(e.target.value || '').length;
      renderSheet();
      var again = document.querySelector('#sheetFields input[data-f="' + f + '"]');
      if (again) {
        again.focus();
        try { again.setSelectionRange(pos, pos); } catch (err) {}
      }
    });
    $('#sheetFields').addEventListener('focusin', function (e) {
      if (e.target && e.target.tagName === 'INPUT' && !e.target.readOnly) {
        try { e.target.select(); } catch (err) {}
      }
    });
    /* a tap on a filled cell should replace the number, not append to it */
    $('#sheetBody').addEventListener('focusin', function (e) {
      if (e.target && e.target.classList && (e.target.classList.contains('sh-in') || e.target.classList.contains('sh-op-in'))) {
        try { e.target.select(); } catch (err) {}
      }
    });
    $('#sheetBody').addEventListener('input', function (e) {
      if (personState) return;
      var el = e.target;
      if (el.classList && el.classList.contains('sh-op-in')) {
        var dd = +el.getAttribute('data-d');
        var rr = rec(), ww = rr.workers[sheetCur.w];
        if (!ww) return;
        var ss = sheetOf(rr, ww);
        ss.ops[dd] = el.value;
        if (ss.opsAuto) delete ss.opsAuto[dd];
        rr.updated = Date.now();
        saveStore();
        return;
      }
      if (!el.classList || !el.classList.contains('sh-in')) return;
      var d = +el.getAttribute('data-d'), i = +el.getAttribute('data-i');
      var r = rec(), w = r.workers[sheetCur.w], s = sheetOf(r, w);
      if (!s.hours[d]) s.hours[d] = ['', '', '', '', '', '', '', '', ''];
      var v = digits(el.value).trim();
      var shown = sheetDay(w, s, d, r, sheetCur.w);
      var key = (shown.keys && i < shown.keys.length) ? shown.keys[i] : i;
      s.hours[d][key] = v === '' ? '' : num(v);
      if (s.autoH) delete s.autoH[d];
      r.updated = Date.now();
      saveStore();
      refreshSheetRow(d);
    });
    $('#sheetPullBtn').addEventListener('click', function () {
      if (personState) return;
      var r = rec(), w = r.workers[sheetCur.w];
      if (!w) return;
      var who = String(w.name || '').trim() || ('Worker ' + (sheetCur.w + 1));
      var sf = sheetOf(r, w);
      if (!String(w.name || '').trim() && !String(sf.fingerId || '').trim()) {
        flash('Give this worker a name or a finger ID first, then pull.');
        return;
      }
      var s = sheetOf(r, w);
      var got = seedMissing(r, w, s);
      r.updated = Date.now();
      saveStore();
      renderSheet();
      if (!got.matched) {
        flash('No Hourly report for ' + who + ' in ' + monthLabel(r.month) + '. Nothing was pulled.');
        return;
      }
      var bits = [];
      if (got.days) bits.push('filled ' + got.days + ' ' + (got.days === 1 ? 'day' : 'days'));
      if (got.ops) bits.push('updated ' + got.ops + ' operation ' + (got.ops === 1 ? 'name' : 'names'));
      if (got.cleared) bits.push('cleared ' + got.cleared + ' ' + (got.cleared === 1 ? 'day' : 'days') + ' deleted in Hourly');
      if (got.remarks) bits.push('carried ' + got.remarks + ' ' + (got.remarks === 1 ? 'remark' : 'remarks'));
      if (got.target) bits.push('target from Hourly');
      var tail = got.kept ? ' Kept the ' + got.kept + ' ' + (got.kept === 1 ? 'day' : 'days') + ' you typed here.' : '';
      var od = got.otherDays || {}, oks = Object.keys(od);
      if (oks.length) {
        var notes = oks.map(function (d) {
          return 'day ' + d + ' is also in ' + od[d].join(' and ') + ', so the newest save was used';
        });
        tail += ' ' + notes.join('; ') + '.';
      }
      var from = got.line ? ' for ' + who + ' on ' + got.line : ' for ' + who;
      flash(bits.length
        ? 'From the Hourly report' + from + ': ' + bits.join(', ') + '.' + tail
        : 'Already up to date with the Hourly report' + from + '.' + tail);
    });
    $('#sheetPrintBtn').addEventListener('click', doPrintSheet);
    $('#sheetPdfBtn').addEventListener('click', function () {
      var r = rec();
      flash('Building the PDF\u2026');
      buildSheetPdf(r).then(function (bytes) {
        if (saveBlob(new Blob([bytes], { type: 'application/pdf' }), sheetFileName('pdf'))) flash('PDF saved to your downloads');
        else flash('Could not save the PDF on this device');
      }).catch(function (e) {
        flash('PDF export failed. Use Print instead.');
        if (window.console) console.error(e);
      });
    });
    $('#sheetXlsBtn').addEventListener('click', function () {
      try {
        var r0 = rec();
        sheetHourIdx = hourRemarkIndex(r0);
        var bytes = xlsxFromRows(sheetMatrix(r0), 'Sheet');
        if (saveBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), sheetFileName('xlsx'))) flash('Excel saved \u00b7 if it opens read-only, tap Edit a Copy once');
      } catch (e) { flash('Excel export failed: ' + e.message); }
    });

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
    if (personState) return;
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
    purgeDemo();
    writeSel();

    wire();

    var tab = 'hourly';
    try { tab = localStorage.getItem(TAB_KEY) || 'hourly'; } catch (e) {}
    setTab(tab === 'sheet' || tab === 'monthly' ? 'sheet' : 'hourly');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  var restoringPersonTab = false;
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function selectPersonSheet(index) {
    var d = personState.docs[index];
    if (!d) return;
    personState.selected = index;
    cur = { month: d.payload.month, pg: d.payload.pg || '', line: d.payload.line || '' };
    sheetCur.w = 0;
  }

  function renderPersonSheetPick() {
    var box = $('#personSheetPicker');
    if (!box) {
      box = document.createElement('section');
      box.id = 'personSheetPicker'; box.className = 'card spick';
      box.innerHTML = '<label class="fld"><span>Saved worker sheets</span><select id="personSheets"></select></label>' +
        '<p class="sub" id="personSheetEmpty">No worker entries in the synced selection.</p>';
      $('#sheetView').prepend(box);
      $('#personSheets').addEventListener('change', function () {
        selectPersonSheet(+this.value);
        renderSheet();
        document.dispatchEvent(new CustomEvent('alex-tab-change'));
      });
    }
    var select = $('#personSheets');
    select.innerHTML = personState.docs.length ? personState.docs.map(function (d, i) {
      var p = d.payload;
      return '<option value="' + i + '">' + esc(p.month + ' · ' + (p.line || 'No line') + ' · ' + (p.pg ? 'Style ' + p.pg : 'No style')) + '</option>';
    }).join('') : '<option>No synced worker sheets</option>';
    select.disabled = !personState.docs.length;
    if (!select.disabled) select.value = String(personState.selected);
  }

  function pickPersonReport(payload) {
    if (!personState || !payload) return;
    var line = norm(payload.hall), pg = norm(payload.pg), month = String(payload.date || '').slice(0, 7);
    var n = personState.docs.findIndex(function (d) { return d.payload.month === month && norm(d.payload.pg) === pg && norm(d.payload.line) === line; });
    if (n >= 0) selectPersonSheet(n);
    if (isSheet) renderSheet();
  }

  function beginPerson(person, latest) {
    var hourly = Object.create(null);
    (person.reports || []).forEach(function (d) { if (d.id && d.payload) hourly[d.id] = clone(d.payload); });
    var docs = (person.sheets || []).filter(function (d) { return d.payload && /^\d{4}-\d{2}$/.test(d.payload.month || ''); }).sort(function (a, b) {
      return String(b.payload.month).localeCompare(String(a.payload.month)) || (Number(b.updated) || 0) - (Number(a.updated) || 0);
    });
    personState = { store: store, cur: cur, worker: sheetCur.w, tab: isSheet ? 'sheet' : 'hourly', hourly: hourly, docs: [], selected: 0 };
    store = Object.create(null);
    docs.forEach(function (d) {
      var p = d.payload, k = recKey(p.month, p.pg, p.line);
      if (store[k]) return;
      personState.docs.push({ key: k, payload: p });
      store[k] = clone(p);
    });
    cur = { month: '', pg: '', line: '' };
    if (personState.docs.length) selectPersonSheet(0);
    pickPersonReport(latest);
    setTab(latest || !personState.docs.length ? 'hourly' : 'sheet');
  }

  function endPerson() {
    if (!personState) return;
    var prior = personState;
    personState = null;
    store = prior.store; cur = prior.cur; sheetCur.w = prior.worker;
    var picker = $('#personSheetPicker'); if (picker) picker.remove();
    $('#sheetView').classList.remove('person-sheet-empty');
    $$('#sheetView input.sh-in, #sheetView input.sh-op-in, #sheetFields [data-f="name"], #sheetFields [data-f="fingerId"], #sheetPg').forEach(function (el) { el.readOnly = false; });
    restoringPersonTab = true;
    try { setTab(prior.tab); } finally { restoringPersonTab = false; }
  }

  window.MonthlyTab = { open: function () { setTab('monthly'); }, render: render,
    beginPerson: beginPerson, pickPersonReport: pickPersonReport, endPerson: endPerson,
    personSelection: function () { return personState ? cur : null; } };
})();
