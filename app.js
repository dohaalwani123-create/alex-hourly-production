/* Alex Apparels · Hourly Production
   Data lives in localStorage under alexReport_v2 (unchanged from v2).
   One report per "date|hall". */
(function () {
  'use strict';

  /* ---------------- constants ---------------- */
  var DB = 'alexReport_v2';
  var HOURS = ['8.30', '9.30', '10.30', '11.30', '12.30', '2.30', '3.30', '4.30', '5.30'];
  var HLBL = { '8.30': '8:30', '9.30': '9:30', '10.30': '10:30', '11.30': '11:30', '12.30': '12:30', '2.30': '2:30', '3.30': '3:30', '4.30': '4:30', '5.30': '5:30' };
  var HSHT = { '8.30': '8', '9.30': '9', '10.30': '10', '11.30': '11', '12.30': '12', '2.30': '2', '3.30': '3', '4.30': '4', '5.30': '5' };
  var HCLOCK = { '8.30': [8, 30], '9.30': [9, 30], '10.30': [10, 30], '11.30': [11, 30], '12.30': [12, 30], '2.30': [14, 30], '3.30': [15, 30], '4.30': [16, 30], '5.30': [17, 30] };
  var BREAK_AT = '12.30';
  var SHIFT_START = 8 * 60 + 30;
  var SHIFT_END = 17 * 60 + 30;

  /* ---------------- tiny helpers ---------------- */
  var NF = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function digits(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 1632); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 1776); })
      .replace(/[^\d.]/g, '')
      .replace(/(\..*)\./g, '$1');
  }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function fmt(n) { return NF.format(Math.round(num(n) * 100) / 100); }
  function clamp(n, a, b) { return Math.min(b, Math.max(a, n)); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function parseISO(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDate(iso, long) {
    var d = parseISO(iso);
    if (!d) return iso || 'No date';
    return d.toLocaleDateString('en-GB', long
      ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
      : { weekday: 'short', day: 'numeric', month: 'short' });
  }

  /* ---------------- model ---------------- */
  function blankRow(prev) {
    return {
      line: (prev && prev.line) || '',
      stage: '',
      worker: '',
      target: '',
      v: {}
    };
  }
  function cellTotal(arr) {
    if (!arr || !arr.length) return 0;
    var s = 0;
    for (var i = 0; i < arr.length; i++) {
      var p = arr[i] || [];
      var c = p[0] === '' || p[0] == null ? 1 : num(p[0]);
      s += c * num(p[1]);
    }
    return s;
  }
  function rowTotal(r) {
    var s = 0;
    for (var i = 0; i < HOURS.length; i++) s += cellTotal(r.v && r.v[HOURS[i]]);
    return s;
  }
  function rowTarget(r) { return num(r.target) * HOURS.length; }

  function blankReport(date, hall) {
    return { date: date, hall: hall, dept: 'CARTON', pg: '', name: '', rows: [blankRow()] };
  }

  function normalizeReport(r) {
    if (!r || typeof r !== 'object') r = {};
    if (!Array.isArray(r.rows)) r.rows = [];
    r.rows = r.rows.filter(function (x) { return x && typeof x === 'object'; }).map(function (row) {
      if (!row.v || typeof row.v !== 'object' || Array.isArray(row.v)) row.v = {};
      Object.keys(row.v).forEach(function (h) {
        var a = row.v[h];
        if (a == null || a === '') { delete row.v[h]; return; }
        if (!Array.isArray(a)) a = [[String(a), '']];
        var out = [];
        for (var i = 0; i < a.length; i++) {
          var p = a[i];
          if (Array.isArray(p)) out.push([p[0] == null ? '' : String(p[0]), p[1] == null ? '' : String(p[1])]);
        }
        if (out.length) row.v[h] = out; else delete row.v[h];
      });
      ['line', 'stage', 'worker', 'target', 'pg'].forEach(function (f) {
        row[f] = row[f] == null ? '' : String(row[f]);
      });
      return row;
    });
    if (!r.rows.length) r.rows.push(blankRow());
    ['dept', 'pg', 'name', 'hall', 'date'].forEach(function (f) {
      r[f] = r[f] == null ? '' : String(r[f]);
    });
    return r;
  }

  function hasContent(r) {
    if (!r) return false;
    if (r.name || r.pg) return true;
    if (r.dept && r.dept !== 'CARTON') return true;
    return r.rows.some(function (row) {
      return !!(row.line || row.stage || row.worker || row.target) || rowTotal(row) > 0;
    });
  }

  /* ---------------- state ---------------- */
  var all = {};
  var rep = null;
  var curKey = '';
  var storageBroken = false;
  var saveTimer = null;
  var lastSavedAt = 0;

  function key() {
    return ($('#date').value || '') + '|' + ($('#hall').value || '').trim();
  }
  function keyOf(r) { return (r.date || '') + '|' + (r.hall || '').trim(); }

  function loadAll() {
    try {
      var raw = localStorage.getItem(DB);
      var parsed = raw ? JSON.parse(raw) : {};
      all = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      Object.keys(all).forEach(function (k) { all[k] = normalizeReport(all[k]); });
    } catch (e) {
      all = {};
      storageBroken = true;
    }
  }

  function setSaveState(state) {
    var dot = $('#saveDot');
    if (dot) {
      dot.dataset.state = state;
      dot.title = state === 'saved' ? 'Saved on this device' : state === 'saving' ? 'Saving…' : 'Not saved';
    }
    var note = $('#footNote');
    if (note && state === 'saved') note.textContent = 'Saved on this device · ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  function persist(immediate) {
    clearTimeout(saveTimer);
    setSaveState('saving');
    var run = function () {
      try {
        localStorage.setItem(DB, JSON.stringify(all));
        storageBroken = false;
        lastSavedAt = Date.now();
        setSaveState('saved');
        $('#banner').hidden = true;
      } catch (e) {
        storageBroken = true;
        setSaveState('error');
        $('#bannerTitle').textContent = 'Could not save on this device';
        $('#bannerText').textContent = 'Storage is full or blocked. Export a backup now so nothing is lost.';
        $('#banner').hidden = false;
      }
    };
    if (immediate) run(); else saveTimer = setTimeout(run, 320);
  }

  function flush() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; persist(true); } }

  function save() {
    if (!rep) return;
    rep.date = $('#date').value;
    rep.hall = ($('#hall').value || '').trim();
    rep.dept = $('#dept').value;
    rep.pg = $('#pg').value;
    rep.name = $('#name').value;
    var k = keyOf(rep);
    if (hasContent(rep)) all[k] = rep; else delete all[k];
    if (curKey && curKey !== k && !hasContent(all[curKey])) delete all[curKey];
    curKey = k;
    persist(false);
  }

  /* ---------------- open / switch ---------------- */
  function openReport(k) {
    var r = all[k];
    if (!r) return;
    rep = normalizeReport(r);
    curKey = k;
    $('#date').value = rep.date || '';
    $('#hall').value = rep.hall || '';
    $('#dept').value = rep.dept || 'CARTON';
    $('#pg').value = rep.pg || firstRowPg(rep);
    $('#name').value = rep.name || '';
    renderAll();
  }

  function firstRowPg(r) {
    for (var i = 0; i < r.rows.length; i++) if (r.rows[i].pg) return r.rows[i].pg;
    return '';
  }

  function startReport(date, hall, rows) {
    rep = blankReport(date, hall);
    if (rows) rep.rows = rows;
    curKey = keyOf(rep);
    $('#date').value = rep.date;
    $('#hall').value = rep.hall;
    $('#dept').value = rep.dept;
    $('#pg').value = '';
    $('#name').value = '';
    renderAll();
  }

  function moveReport(fromKey, toKey) {
    if (!rep) return;
    if (fromKey && all[fromKey]) delete all[fromKey];
    rep.date = $('#date').value;
    rep.hall = ($('#hall').value || '').trim();
    all[toKey] = rep;
    curKey = toKey;
    persist(true);
  }

  /* ---------------- hour helpers ---------------- */
  function rowLabel(r, i) {
    var bits = [];
    if (r.line) bits.push('Line ' + r.line);
    if (r.stage) bits.push(r.stage);
    if (r.worker) bits.push(r.worker);
    return bits.length ? bits.join(' · ') : 'Line ' + (i + 1);
  }

  function totals() {
    var a = 0, t = 0, perHour = {}, perHourTarget = 0;
    HOURS.forEach(function (h) { perHour[h] = 0; });
    rep.rows.forEach(function (r) {
      a += rowTotal(r);
      t += rowTarget(r);
      perHourTarget += num(r.target);
      HOURS.forEach(function (h) { perHour[h] += cellTotal(r.v && r.v[h]); });
    });
    return { actual: a, target: t, perHour: perHour, perHourTarget: perHourTarget };
  }

  function achState(a, t) {
    if (!t) return '';
    var p = (a / t) * 100;
    if (p >= 100) return 'good';
    if (p >= 80) return 'warn';
    return 'bad';
  }

  function paceInfo(actual, target) {
    var now = new Date();
    var mins = now.getHours() * 60 + now.getMinutes();
    if (!target) return { text: '—', state: '', hint: '' };
    if (mins < SHIFT_START) return { text: 'Shift not started', state: '', hint: '' };
    var elapsed = 0;
    HOURS.forEach(function (h) {
      var c = HCLOCK[h];
      var end = c[0] * 60 + c[1] + 60;
      if (mins >= end) elapsed++;
    });
    if (mins >= SHIFT_END) return { text: 'Shift complete', state: '', hint: '' };
    if (!elapsed) return { text: '1st hour', state: '', hint: '' };
    var expected = (target / HOURS.length) * elapsed;
    var diff = Math.round(actual - expected);
    if (!diff) return { text: 'On pace', state: 'good', hint: '' };
    return {
      text: (diff > 0 ? '+' : '−') + fmt(Math.abs(diff)),
      state: diff > 0 ? 'good' : 'bad',
      hint: diff > 0 ? 'ahead of pace' : 'behind pace'
    };
  }


  /* ---------------- view: report strip ---------------- */
  function renderStrip() {
    var parts = [];
    parts.push(rep.dept ? esc(rep.dept) : '<em>No department</em>');
    if (rep.pg) parts.push('PG ' + esc(rep.pg));
    parts.push(rep.name ? esc(rep.name) : '<em>No name</em>');
    $('#stripText').innerHTML = parts.join(' <span class="sep">·</span> ');

    $('#repPickDate').textContent = rep.date ? fmtDate(rep.date) : 'No date';
    $('#repPickHall').textContent = rep.hall || 'No hall';
    $('#heroDate').textContent = rep.date ? fmtDate(rep.date, true) : '';
  }

  function setMetaOpen(open) {
    var panel = $('#metaPanel');
    panel.hidden = !open;
    $('#stripToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
    $('#stripAct').textContent = open ? 'Done' : 'Edit';
  }

  /* ---------------- view: hour detail text ---------------- */
  function detailText(arr) {
    if (!arr || !arr.length) return '';
    var parts = arr.map(function (p) {
      return (p[0] === '' || p[0] == null) ? fmt(p[1]) : (num(p[0]) + '×' + num(p[1]));
    });
    if (parts.length === 1) return parts[0];
    return parts[0] + ' +' + (parts.length - 1);
  }

  /* ---------------- view: line cards ---------------- */
  function renderCards() {
    var html = rep.rows.map(function (r, i) {
      var hours = HOURS.map(function (h) {
        var arr = r.v && r.v[h];
        var has = !!(arr && arr.length);
        return '<button type="button" class="hr" data-i="' + i + '" data-h="' + h + '" data-empty="' + (has ? 0 : 1) + '">' +
          '<span class="hr-t">' + HLBL[h] + '</span>' +
          '<span class="hr-v">' + (has ? fmt(cellTotal(arr)) : '+') + '</span>' +
          '<span class="hr-d">' + (has ? esc(detailText(arr)) : '') + '</span>' +
          '<span class="hr-b"></span></button>';
      }).join('');

      return '<article class="line" data-i="' + i + '">' +
        '<div class="line-top">' +
          '<span class="line-no">' + pad2(i + 1) + '</span>' +
          '<input class="f-line" data-i="' + i + '" data-f="line" dir="auto" placeholder="Line" aria-label="Line name" value="' + esc(r.line) + '">' +
          '<span class="line-total"><b data-rowtotal>' + fmt(rowTotal(r)) + '</b><small data-rowtarget>' + (num(r.target) ? 'of ' + fmt(rowTarget(r)) : 'no target') + '</small></span>' +
          '<button type="button" class="icon-btn" data-del="' + i + '" aria-label="Delete line ' + (i + 1) + '">' +
            '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="line-fields">' +
          '<label class="fld"><span>Stage</span><input data-i="' + i + '" data-f="stage" dir="auto" placeholder="Stage" value="' + esc(r.stage) + '"></label>' +
          '<label class="fld"><span>Operator</span><input data-i="' + i + '" data-f="worker" dir="auto" placeholder="Name" value="' + esc(r.worker) + '"></label>' +
          '<label class="fld"><span>Target / h</span><input data-i="' + i + '" data-f="target" inputmode="numeric" placeholder="0" value="' + esc(r.target) + '"></label>' +
        '</div>' +
        '<div class="hours">' + hours + '</div>' +
        '<div class="break-note">1:30 – 2:30 break</div>' +
      '</article>';
    }).join('');
    $('#cards').innerHTML = html;
    $('#lineCount').textContent = rep.rows.length;
  }

  /* ---------------- view: table ---------------- */
  function renderGrid() {
    var table = $('#grid');
    if (!table.querySelector('colgroup')) {
      var cg = document.createElement('colgroup');
      var cols = '<col class="c-line"><col class="c-stage"><col class="c-oper"><col class="c-target">';
      HOURS.forEach(function (h, i) { cols += (i === 5 ? '<col class="c-break">' : '') + '<col class="c-hour">'; });
      cols += '<col class="c-total"><col class="c-ach"><col class="c-x">';
      cg.innerHTML = cols;
      table.insertBefore(cg, table.firstChild);
    }

    var head = '<tr><th class="c-line">Line</th><th>Stage</th><th>Operator</th><th>Target<br>/ hour</th>';
    HOURS.forEach(function (h, i) {
      if (i === 5) head += '<th class="c-break">Break</th>';
      head += '<th class="c-h">' + HLBL[h] + '</th>';
    });
    head += '<th>Total</th><th>Attain</th><th class="c-x"></th></tr>';
    $('#gridHead').innerHTML = head;

    var body = rep.rows.map(function (r, i) {
      var cells = '';
      HOURS.forEach(function (h, j) {
        if (j === 5) cells += '<td class="c-break"></td>';
        var arr = r.v && r.v[h];
        var has = !!(arr && arr.length);
        cells += '<td class="c-num"><button type="button" class="hr" data-view="grid" data-i="' + i + '" data-h="' + h + '" data-empty="' + (has ? 0 : 1) + '">' +
          '<span class="hr-t">' + HLBL[h] + '</span>' +
          '<span class="hr-v">' + (has ? fmt(cellTotal(arr)) : '') + '</span>' +
          '<span class="hr-d">' + (has ? esc(detailText(arr)) : '') + '</span>' +
          '<span class="hr-b"></span></button></td>';
      });
      return '<tr data-i="' + i + '">' +
        '<td class="c-line"><input data-i="' + i + '" data-f="line" dir="auto" placeholder="—" aria-label="Line name" value="' + esc(r.line) + '"></td>' +
        '<td><input data-i="' + i + '" data-f="stage" dir="auto" placeholder="—" aria-label="Stage" value="' + esc(r.stage) + '"></td>' +
        '<td><input data-i="' + i + '" data-f="worker" dir="auto" placeholder="—" aria-label="Operator" value="' + esc(r.worker) + '"></td>' +
        '<td><input data-i="' + i + '" data-f="target" inputmode="numeric" placeholder="—" aria-label="Target per hour" value="' + esc(r.target) + '"></td>' +
        cells +
        '<td class="c-t" data-rowtotal>' + fmt(rowTotal(r)) + '</td>' +
        '<td class="c-t" data-rowattain></td>' +
        '<td class="c-x"><button type="button" class="icon-btn" data-del="' + i + '" aria-label="Delete line ' + (i + 1) + '">' +
          '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
        '</button></td></tr>';
    }).join('');
    $('#gridBody').innerHTML = body;

    var foot = '<tr><th class="c-line">Total</th><td colspan="3"></td>';
    HOURS.forEach(function (h, j) {
      if (j === 5) foot += '<td class="c-break"></td>';
      foot += '<td data-hsum="' + h + '">0</td>';
    });
    foot += '<td data-sum>0</td><td data-attain></td><td class="c-x"></td></tr>';
    $('#gridFoot').innerHTML = foot;
  }

  /* ---------------- view: chart ---------------- */
  function renderChart() {
    var html = HOURS.map(function (h, i) {
      return (i === 5 ? '<div class="col-brk" aria-hidden="true"></div>' : '') +
        '<div class="col" data-h="' + h + '">' +
          '<div class="col-bars"><span class="bar-t"></span><span class="bar-a"></span></div>' +
          '<span class="col-lbl">' + HLBL[h] + '</span>' +
        '</div>';
    }).join('');
    $('#chart').innerHTML = html;
  }

  function updateChart(T) {
    var max = 1;
    HOURS.forEach(function (h) {
      max = Math.max(max, T.perHour[h] || 0, T.perHourTarget || 0);
    });
    HOURS.forEach(function (h) {
      var col = $('#chart .col[data-h="' + h + '"]');
      if (!col) return;
      var a = T.perHour[h] || 0, t = T.perHourTarget || 0;
      var bt = col.querySelector('.bar-t'), ba = col.querySelector('.bar-a');
      bt.style.height = t ? Math.max(2, Math.round((t / max) * 58)) + 'px' : '0px';
      ba.style.height = a ? Math.max(2, Math.round((a / max) * 58)) + 'px' : '2px';
      col.dataset.empty = a ? '0' : '1';
      col.title = HLBL[h] + ' · ' + fmt(a) + ' pcs' + (t ? ' of ' + fmt(t) : '');
    });
  }

  /* ---------------- refresh numbers only ---------------- */
  function refresh() {
    var T = totals();
    var ach = T.target ? (T.actual / T.target) * 100 : null;
    var st = achState(T.actual, T.target);

    $$('.hr[data-i]').forEach(function (b) {
      var r = rep.rows[+b.dataset.i];
      if (!r) return;
      var h = b.dataset.h;
      var arr = r.v && r.v[h];
      var has = !!(arr && arr.length);
      var n = cellTotal(arr);
      var tgt = num(r.target);
      b.dataset.empty = has ? '0' : '1';
      var v = b.querySelector('.hr-v');
      if (v) v.textContent = has ? fmt(n) : (b.dataset.view === 'grid' ? '' : '+');
      var d = b.querySelector('.hr-d');
      if (d) d.textContent = has ? detailText(arr) : '';
      var s = has && tgt ? (n >= tgt ? 'good' : n >= tgt * 0.8 ? 'warn' : 'bad') : '';
      if (s) b.dataset.state = s; else b.removeAttribute('data-state');
      b.setAttribute('aria-label', HLBL[h] + ' · ' + (has ? fmt(n) + ' pieces' : 'no entry') + (tgt ? ', target ' + fmt(tgt) : ''));
    });

    rep.rows.forEach(function (r, i) {
      var t = rowTotal(r), tt = rowTarget(r);
      var card = $('#cards .line[data-i="' + i + '"]');
      if (card) {
        var b = card.querySelector('[data-rowtotal]');
        if (b) b.textContent = fmt(t);
        var sm = card.querySelector('[data-rowtarget]');
        if (sm) sm.textContent = num(r.target) ? 'of ' + fmt(tt) : 'no target';
      }
      var tr = $('#gridBody tr[data-i="' + i + '"]');
      if (tr) {
        var td = tr.querySelector('[data-rowtotal]');
        if (td) td.textContent = fmt(t);
        var at = tr.querySelector('[data-rowattain]');
        if (at) {
          at.textContent = tt ? Math.round((t / tt) * 100) + '%' : '—';
          var s2 = tt ? achState(t, tt) : '';
          at.className = 'c-t' + (s2 ? ' st-' + s2 : '');
        }
      }
    });

    HOURS.forEach(function (h) {
      var c = $('#gridFoot [data-hsum="' + h + '"]');
      if (c) c.textContent = fmt(T.perHour[h]);
    });
    var sum = $('#gridFoot [data-sum]');
    if (sum) sum.textContent = fmt(T.actual);
    var fat = $('#gridFoot [data-attain]');
    if (fat) {
      fat.textContent = ach == null ? '—' : Math.round(ach) + '%';
      fat.className = (st ? 'st-' + st : '');
    }

    $('#kActual').textContent = fmt(T.actual);
    var kAch = $('#kAch');
    kAch.textContent = ach == null ? '—' : Math.round(ach) + '%';
    if (st) kAch.dataset.state = st; else kAch.removeAttribute('data-state');
    var bar = $('#kBar');
    bar.style.width = (ach == null ? 0 : clamp(ach, 0, 100)) + '%';
    if (st) bar.dataset.state = st; else bar.removeAttribute('data-state');
    $('#kMeter').setAttribute('aria-label', ach == null ? 'No target set' : Math.round(ach) + '% of the day target');
    $('#kTarget').textContent = T.target ? fmt(T.target) : '—';
    $('#kRemain').textContent = T.target ? fmt(Math.max(0, T.target - T.actual)) : '—';

    var pace = paceInfo(T.actual, T.target);
    var kp = $('#kPace');
    kp.textContent = pace.text;
    if (pace.state) kp.dataset.state = pace.state; else kp.removeAttribute('data-state');
    kp.title = pace.hint;

    var hint = $('#kHint');
    if (!T.target) {
      hint.textContent = 'No target yet. Type pieces per hour on a line to unlock achievement and pace.';
      hint.hidden = false;
    } else if (!T.actual) {
      hint.textContent = 'Tap any hour on a line to record output. Everything saves on this device.';
      hint.hidden = false;
    } else if (ach !== null && ach < 100) {
      hint.textContent = fmt(Math.max(0, T.target - T.actual)) + ' pieces to reach the day target.';
      hint.hidden = false;
    } else {
      hint.hidden = true;
    }

    updateChart(T);
    var chartCard = document.querySelector('.chart-card');
    if (chartCard) chartCard.hidden = !T.actual && !T.target;
    $('#empty').hidden = hasContent(rep);
    $('#footNote').textContent = storageBroken ? 'Not saved on this device' : 'Saved on this device';
  }

  function renderAll() {
    renderStrip();
    renderCards();
    renderGrid();
    renderChart();
    refresh();
  }

  /* ---------------- toast / undo ---------------- */
  var toastTimer = null;
  function toast(msg, opts) {
    opts = opts || {};
    var el = $('#toast');
    el.innerHTML = '<span>' + esc(msg) + '</span>' +
      (opts.action ? '<button type="button" class="toast-btn" id="toastAct">' + esc(opts.action) + '</button>' : '');
    el.classList.add('show');
    clearTimeout(toastTimer);
    if (opts.action) {
      $('#toastAct').onclick = function () {
        hideToast();
        if (opts.onAction) opts.onAction();
      };
    }
    toastTimer = setTimeout(hideToast, opts.duration || 5200);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    $('#toast').classList.remove('show');
  }

  /* ---------------- lines ---------------- */
  function addLine() {
    var prev = rep.rows[rep.rows.length - 1];
    rep.rows.push(blankRow(prev));
    save();
    renderAll();
    var card = $('#cards .line[data-i="' + (rep.rows.length - 1) + '"]');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    var inp = card && card.querySelector('.f-line');
    if (inp) setTimeout(function () { inp.focus(); }, 120);
  }

  function deleteLine(i) {
    if (i < 0 || i >= rep.rows.length) return;
    var removed = rep.rows.splice(i, 1)[0];
    var wasOnly = rep.rows.length === 0;
    if (wasOnly) rep.rows.push(blankRow());
    save();
    renderAll();
    toast(wasOnly ? 'Line cleared' : 'Line deleted', {
      action: 'Undo',
      onAction: function () {
        if (wasOnly) rep.rows = [removed];
        else rep.rows.splice(i, 0, removed);
        save();
        renderAll();
      }
    });
  }

  /* ---------------- hour dialog ---------------- */
  var hCur = { i: 0, h: HOURS[0] };
  var hPairs = [];

  function hourIndex(h) { return HOURS.indexOf(h); }

  function openHour(i, h) {
    if (!rep.rows[i]) return;
    hCur.i = i;
    hCur.h = h;
    var row = rep.rows[i];
    var arr = row.v && row.v[h];
    hPairs = (arr && arr.length ? arr : [['', '']]).map(function (p) {
      return { c: p[0] == null ? '' : String(p[0]), q: p[1] == null ? '' : String(p[1]) };
    });
    $('#hTitle').textContent = HLBL[h];
    $('#hSub').textContent = rowLabel(row, i);
    renderPairs();
    $('#hErr').hidden = true;
    var dlg = $('#hourDlg');
    if (!dlg.open) dlg.showModal();
    setTimeout(function () {
      var first = $('#pairs .pn input');
      if (first) { first.focus(); first.select && first.select(); }
    }, 180);
  }

  function renderPairs() {
    var html = hPairs.map(function (p, idx) {
      return '<div class="pair" data-p="' + idx + '">' +
        '<label class="pn"><span>Cartons</span><input class="pi" data-k="c" inputmode="numeric" autocomplete="off" placeholder="0" value="' + esc(p.c) + '"></label>' +
        '<span class="px" aria-hidden="true">×</span>' +
        '<label class="pn"><span>Pieces / ctn</span><input class="pi" data-k="q" inputmode="numeric" autocomplete="off" placeholder="0" value="' + esc(p.q) + '"></label>' +
        '<span class="pq" data-pq>0</span>' +
        '<button type="button" class="pair-del" data-pdel="' + idx + '" aria-label="Remove this quantity"' + (hPairs.length < 2 ? ' hidden' : '') + '>' +
          '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>' +
        '</button></div>';
    }).join('');
    $('#pairs').innerHTML = html;
    updateHourPreview();
  }

  function pairValue(p) {
    var q = num(p.q);
    if (p.q === '') return 0;
    var c = p.c === '' ? 1 : num(p.c);
    return c * q;
  }

  function readPairs() {
    var out = [], bad = false;
    hPairs.forEach(function (p, idx) {
      var hasC = p.c !== '' && num(p.c) > 0;
      var hasQ = p.q !== '' && num(p.q) > 0;
      if (hasC && !hasQ) bad = true;
      if (hasQ) out.push([p.c === '' ? '' : String(num(p.c)), String(num(p.q))]);
    });
    return { pairs: out, bad: bad };
  }

  function updateHourPreview() {
    var read = readPairs();
    var thisHour = read.pairs.reduce(function (s, p) {
      var c = p[0] === '' ? 1 : num(p[0]);
      return s + c * num(p[1]);
    }, 0);
    var row = rep.rows[hCur.i];
    var before = row ? cellTotal(row.v && row.v[hCur.h]) : 0;
    var T = totals();
    var after = T.actual - before + thisHour;

    $$('#pairs .pair').forEach(function (el, idx) {
      var p = hPairs[idx];
      var v = el.querySelector('[data-pq]');
      if (v) v.textContent = fmt(pairValue(p));
      var ci = el.querySelector('[data-k="c"]');
      if (ci) ci.dataset.bad = (p.c !== '' && num(p.c) > 0 && !(p.q !== '' && num(p.q) > 0)) ? '1' : '0';
    });

    $('#hTotal').textContent = fmt(thisHour);
    $('#hShift').textContent = fmt(after);
    var small = $('#hAch');
    if (T.target) {
      var p2 = Math.round((after / T.target) * 100);
      small.textContent = p2 + '% of the day target';
      small.dataset.state = achState(after, T.target);
    } else {
      small.textContent = 'no target set';
      small.removeAttribute('data-state');
    }
    var err = $('#hErr');
    if (read.bad) {
      err.textContent = 'Enter pieces per carton, or clear the cartons.';
      err.hidden = false;
    } else {
      err.hidden = true;
    }
    $('#hSave').disabled = read.bad;
    $('#hClear').disabled = !before && !read.pairs.length;
  }

  function saveHour() {
    var read = readPairs();
    if (read.bad) return;
    var row = rep.rows[hCur.i];
    if (!row) return;
    if (read.pairs.length) row.v[hCur.h] = read.pairs;
    else delete row.v[hCur.h];
    save();
    refresh();
    $('#hourDlg').close();
    toast(read.pairs.length ? 'Saved ' + HLBL[hCur.h] + ' · ' + fmt(rowTotal(row)) + ' pcs on this line' : 'Cleared ' + HLBL[hCur.h], { duration: 2200 });
  }

  function clearHour() {
    var row = rep.rows[hCur.i];
    if (!row) return;
    delete row.v[hCur.h];
    hPairs = [{ c: '', q: '' }];
    renderPairs();
    save();
    refresh();
  }

  function stepHour(dir) {
    var idx = hourIndex(hCur.h) + dir;
    if (idx < 0 || idx >= HOURS.length) return;
    // keep whatever is typed
    var read = readPairs();
    if (!read.bad) {
      var row = rep.rows[hCur.i];
      if (read.pairs.length) row.v[hCur.h] = read.pairs; else delete row.v[hCur.h];
      save();
      refresh();
    }
    openHour(hCur.i, HOURS[idx]);
  }

  /* ---------------- strip / meta ---------------- */
  function onIdentityChange() {
    if (!rep) return;
    var target = key();
    if (target === curKey) { save(); renderStrip(); return; }
    var existing = all[target];
    if (existing && existing !== rep && hasContent(existing)) {
      persist(true);
      openReport(target);
      toast('Opened the saved report for this date and hall');
      return;
    }
    delete all[curKey];
    rep.date = $('#date').value;
    rep.hall = ($('#hall').value || '').trim();
    all[target] = rep;
    curKey = target;
    persist(true);
    renderStrip();
    refresh();
  }

  /* ---------------- saved reports ---------------- */
  function renderRepList() {
    var keys = Object.keys(all).filter(function (k) { return hasContent(all[k]); });
    keys.sort(function (a, b) {
      var da = all[a].date || '', db = all[b].date || '';
      if (da !== db) return da < db ? 1 : -1;
      return (all[a].hall || '') < (all[b].hall || '') ? 1 : -1;
    });
    if (!keys.length) {
      $('#repList').innerHTML = '<p class="rep-empty">No saved reports yet. Everything you type is saved automatically.</p>';
      return;
    }
    $('#repList').innerHTML = keys.map(function (k) {
      var r = all[k];
      var a = 0, t = 0;
      r.rows.forEach(function (row) { a += rowTotal(row); t += rowTarget(row); });
      var p = t ? Math.round((a / t) * 100) : null;
      var st = t ? achState(a, t) : '';
      return '<div class="rep" data-cur="' + (k === curKey ? 1 : 0) + '">' +
        '<button type="button" class="rep-main" data-open="' + esc(k) + '">' +
          '<span class="rep-d">' + esc(fmtDate(r.date, true)) + '</span>' +
          '<span class="rep-h">' + esc(r.hall || 'No hall') + (r.dept ? ' · ' + esc(r.dept) : '') + '</span>' +
          '<span class="rep-n"><b>' + fmt(a) + '</b><small' + (st ? ' data-state="' + st + '"' : '') + '>' + (p === null ? 'no target' : p + '%') + '</small></span>' +
        '</button>' +
        '<button type="button" class="rep-del" data-rdel="' + esc(k) + '" aria-label="Delete report">' +
          '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
        '</button></div>';
    }).join('');
  }

  function deleteReport(k) {
    var r = all[k];
    if (!r) return;
    delete all[k];
    persist(true);
    if (k === curKey) {
      var rest = Object.keys(all).filter(function (x) { return hasContent(all[x]); });
      if (rest.length) openReport(rest[0]);
      else startReport(todayISO(), 'ALEX - 1');
    }
    renderRepList();
    toast('Report deleted', {
      action: 'Undo',
      onAction: function () {
        all[k] = r;
        persist(true);
        openReport(k);
        renderRepList();
      }
    });
  }

  /* ---------------- snapshot for exports ---------------- */
  function snapshot() {
    var T = totals();
    var pace = paceInfo(T.actual, T.target);
    return {
      date: rep.date,
      hall: rep.hall,
      dept: rep.dept,
      pg: rep.pg,
      name: rep.name,
      dateLabel: fmtDate(rep.date, true),
      hours: HOURS.slice(),
      labels: HLBL,
      shortLabels: HSHT,
      rows: rep.rows.map(function (r, i) {
        var cells = {};
        HOURS.forEach(function (h) {
          var a = r.v && r.v[h];
          cells[h] = a && a.length ? {
            total: cellTotal(a),
            pairs: a.map(function (p) { return [p[0] === '' ? '' : String(num(p[0])), String(num(p[1]))]; })
          } : null;
        });
        return {
          no: i + 1,
          line: r.line,
          stage: r.stage,
          worker: r.worker,
          target: num(r.target),
          cells: cells,
          total: rowTotal(r),
          targetTotal: rowTarget(r),
          attain: rowTarget(r) ? rowTotal(r) / rowTarget(r) : null
        };
      }),
      totals: {
        actual: T.actual,
        target: T.target,
        perHour: T.perHour,
        perHourTarget: T.perHourTarget,
        attain: T.target ? T.actual / T.target : null
      },
      pace: pace,
      generatedAt: new Date()
    };
  }

  function fileName(ext) {
    var d = (rep.date || todayISO()).replace(/[^\d-]/g, '');
    var h = (rep.hall || 'report').replace(/[^\w\u0600-\u06FF-]+/g, '_').replace(/^_+|_+$/g, '') || 'report';
    return 'Alex_' + d + '_' + h + '.' + ext;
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
      setTimeout(function () {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 4000);
      return true;
    } catch (e) {
      toast('Could not create the file on this device');
      return false;
    }
  }

  /* ---------------- CSV ---------------- */
  function csvText(snap) {
    var rows = [];
    var cell = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var push = function (a) { rows.push(a); };

    push(['ALEX APPARELS', 'Hourly Production Report']);
    push(['Date', snap.dateLabel, 'Hall', snap.hall || '']);
    push(['Department', snap.dept || '', 'PG', snap.pg || '', 'Name', snap.name || '']);
    push(['Actual pieces', snap.totals.actual, 'Day target', snap.totals.target,
      'Achievement', snap.totals.attain == null ? 'no target' : Math.round(snap.totals.attain * 100) + '%']);
    push([]);
    push(['Line', 'Stage', 'Operator', 'Target / hour'].concat(
      snap.hours.map(function (h) { return snap.labels[h]; }),
      ['Total', 'Target total', 'Attainment %']));
    snap.rows.forEach(function (r) {
      push([r.line, r.stage, r.worker, r.target || ''].concat(
        snap.hours.map(function (h) { return r.cells[h] ? r.cells[h].total : ''; }),
        [r.total, r.targetTotal || '', r.attain == null ? '' : Math.round(r.attain * 100)]
      ));
    });
    push(['TOTAL', '', '', ''].concat(
      snap.hours.map(function (h) { return snap.totals.perHour[h]; }),
      [snap.totals.actual, snap.totals.target || '', snap.totals.attain == null ? '' : Math.round(snap.totals.attain * 100)]
    ));
    push([]);
    push(['Entry detail']);
    push(['Line', 'Hour', 'Cartons', 'Pieces / carton', 'Pieces']);
    snap.rows.forEach(function (r) {
      snap.hours.forEach(function (h) {
        var c = r.cells[h];
        if (!c) return;
        c.pairs.forEach(function (p) {
          var cartons = p[0] === '' ? 1 : num(p[0]);
          var pieces = num(p[1]);
          push([r.line, snap.labels[h], cartons, pieces, cartons * pieces]);
        });
      });
    });
    push([]);
    push(['Line summary']);
    push(['Line', 'Total', 'Target', 'Attainment %']);
    snap.rows.forEach(function (r) {
      push([r.line || 'Line ' + r.no, r.total, r.targetTotal || '', r.attain == null ? '' : Math.round(r.attain * 100)]);
    });

    return '\uFEFF' + rows.map(function (a) { return a.map(cell).join(','); }).join('\r\n');
  }

  function exportCSV() {
    var snap = snapshot();
    if (saveBlob(new Blob([csvText(snap)], { type: 'text/csv;charset=utf-8' }), fileName('csv'))) {
      toast('CSV saved to your downloads');
    }
  }

  /* ---------------- print ---------------- */
  function preparePrint() {
    var T = totals();
    var ach = T.target ? Math.round((T.actual / T.target) * 100) : null;
    var st = achState(T.actual, T.target);
    var pace = paceInfo(T.actual, T.target);
    $('#phMeta').innerHTML = [
      ['Date', rep.date ? fmtDate(rep.date, true) : '—'],
      ['Hall', rep.hall || '—'],
      ['Department', rep.dept || '—'],
      ['PG', rep.pg || '—'],
      ['Name', rep.name || '—']
    ].map(function (x) { return '<div><i>' + x[0] + '</i><b>' + esc(x[1]) + '</b></div>'; }).join('');

    $('#printKpi').innerHTML =
      '<div class="pk"><span>Actual</span><b>' + fmt(T.actual) + '</b></div>' +
      '<div class="pk"><span>Day target</span><b>' + (T.target ? fmt(T.target) : '—') + '</b></div>' +
      '<div class="pk pk-ach"><span>Achievement</span><b' + (st ? ' data-state="' + st + '"' : '') + '>' + (ach == null ? '—' : ach + '%') + '</b></div>' +
      '<div class="pk"><span>Pace</span><b>' + esc(pace.text) + '</b></div>' +
      '<div class="pk"><span>Lines</span><b>' + rep.rows.length + '</b></div>';

    $('#printNote').textContent = 'Generated ' + new Date().toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    }) + ' · Alex Apparels hourly production report';
  }

  function doPrint() {
    preparePrint();
    setTimeout(function () { window.print(); }, 60);
  }

  /* ---------------- exports ---------------- */
  function exportXLSX() {
    var snap = snapshot();
    try {
      var bytes = window.XLSXBuilder.build(snap);
      if (saveBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName('xlsx'))) {
        toast('Excel workbook saved to your downloads');
      }
    } catch (e) {
      toast('Excel export failed: ' + e.message, { duration: 6000 });
    }
  }

  function exportPDF() {
    var snap = snapshot();
    toast('Building the PDF…', { duration: 90000 });
    window.PDFBuilder.build(snap).then(function (bytes) {
      hideToast();
      if (saveBlob(new Blob([bytes], { type: 'application/pdf' }), fileName('pdf'))) {
        toast('PDF saved to your downloads');
      }
    }).catch(function (e) {
      hideToast();
      toast('PDF export failed. Use Print instead.', { duration: 6000 });
      if (window.console) console.error(e);
    });
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    $('#stripToggle').addEventListener('click', function () {
      setMetaOpen($('#metaPanel').hidden);
    });

    ['dept', 'pg', 'name'].forEach(function (id) {
      $('#' + id).addEventListener('input', function () {
        save();
        renderStrip();
      });
    });
    ['date', 'hall'].forEach(function (id) {
      $('#' + id).addEventListener('change', onIdentityChange);
    });

    $('#btnAdd').addEventListener('click', addLine);
    $('#btnPrint').addEventListener('click', doPrint);
    $('#btnExport').addEventListener('click', function () { $('#expDlg').showModal(); });
    $('#expClose').addEventListener('click', function () { $('#expDlg').close(); });

    $('#expDlg').addEventListener('click', function (e) {
      var opt = e.target.closest('.opt');
      if (!opt) return;
      var kind = opt.dataset.exp;
      $('#expDlg').close();
      setTimeout(function () {
        if (kind === 'xlsx') exportXLSX();
        else if (kind === 'pdf') exportPDF();
        else if (kind === 'csv') exportCSV();
        else if (kind === 'print') doPrint();
      }, 80);
    });

    /* line fields */
    document.addEventListener('input', function (e) {
      var el = e.target;
      if (!el || !el.dataset || !el.dataset.f || !rep) return;
      var i = +el.dataset.i;
      var f = el.dataset.f;
      var row = rep.rows[i];
      if (!row) return;
      var v = el.value;
      if (f === 'target') {
        v = digits(v).replace(/\./g, '');
        if (v !== el.value) el.value = v;
      }
      row[f] = v;
      refresh();
      save();
    });

    /* hour cells + delete */
    document.addEventListener('click', function (e) {
      var hr = e.target.closest && e.target.closest('.hr[data-h]');
      if (hr) { openHour(+hr.dataset.i, hr.dataset.h); return; }
      var del = e.target.closest && e.target.closest('[data-del]');
      if (del) { deleteLine(+del.dataset.del); return; }
    });

    /* hour dialog */
    $('#pairs').addEventListener('input', function (e) {
      var el = e.target;
      if (!el.classList.contains('pi')) return;
      var box = el.closest('.pair');
      var idx = +box.dataset.p;
      var k = el.dataset.k;
      var v = digits(el.value);
      if (v !== el.value) el.value = v;
      if (hPairs[idx]) hPairs[idx][k] = v;
      updateHourPreview();
    });

    $('#pairs').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var inputs = $$('#pairs .pi');
      var at = inputs.indexOf(e.target);
      if (at > -1 && at < inputs.length - 1) { inputs[at + 1].focus(); return; }
      saveHour();
    });

    $('#pairs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-pdel]');
      if (!b) return;
      hPairs.splice(+b.dataset.pdel, 1);
      if (!hPairs.length) hPairs.push({ c: '', q: '' });
      renderPairs();
    });

    $('#addPair').addEventListener('click', function () {
      hPairs.push({ c: '', q: '' });
      renderPairs();
      var inputs = $$('#pairs .pn input');
      if (inputs.length) inputs[inputs.length - 2].focus();
    });

    $('#hSave').addEventListener('click', saveHour);
    $('#hClear').addEventListener('click', clearHour);
    $('#hCancel').addEventListener('click', function () { $('#hourDlg').close(); });
    $('#hPrev').addEventListener('click', function () { stepHour(-1); });
    $('#hNext').addEventListener('click', function () { stepHour(1); });

    /* reports */
    $('#repPick').addEventListener('click', function () {
      renderRepList();
      $('#dupPanel').hidden = true;
      $('#repDlg').showModal();
    });
    $('#repClose').addEventListener('click', function () { $('#repDlg').close(); });
    $('#repList').addEventListener('click', function (e) {
      var open = e.target.closest('[data-open]');
      if (open) {
        openReport(open.dataset.open);
        $('#repDlg').close();
        toast('Opened ' + fmtDate(rep.date) + ' · ' + (rep.hall || 'no hall'), { duration: 2200 });
        return;
      }
      var del = e.target.closest('[data-rdel]');
      if (del) deleteReport(del.dataset.rdel);
    });

    $('#repNew').addEventListener('click', function () {
      var d = todayISO();
      var h = (rep.hall || '').trim() || 'ALEX - 1';
      var k = d + '|' + h;
      if (all[k] && hasContent(all[k])) {
        openReport(k);
        toast('A report for today already exists');
      } else {
        startReport(d, h);
        toast('Started a new report for today');
      }
      $('#repDlg').close();
      setMetaOpen(!hasContent(rep));
    });

    $('#repDup').addEventListener('click', function () {
      var panel = $('#dupPanel');
      if (panel.hidden) {
        $('#dupDate').value = rep.date || todayISO();
        $('#dupHall').value = rep.hall || '';
        panel.hidden = false;
        $('#dupDate').focus();
      } else {
        panel.hidden = true;
      }
    });

    $('#dupGo').addEventListener('click', function () {
      var d = $('#dupDate').value || todayISO();
      var h = ($('#dupHall').value || '').trim();
      if (!h) { $('#dupHall').focus(); return; }
      var k = d + '|' + h;
      if (all[k] && hasContent(all[k])) { toast('A report already exists for that date and hall', { duration: 5000 }); return; }
      var copy = JSON.parse(JSON.stringify(rep));
      copy.date = d;
      copy.hall = h;
      all[k] = normalizeReport(copy);
      persist(true);
      openReport(k);
      $('#repDlg').close();
      toast('Copied to ' + fmtDate(d) + ' · ' + h);
    });

    window.addEventListener('beforeprint', preparePrint);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flush();
    });

    $('#bannerX').addEventListener('click', function () { $('#banner').hidden = true; });

    $('#hourDlg').addEventListener('close', function () { hCur.h = hCur.h; });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') hideToast();
    });
  }

  /* ---------------- boot ---------------- */
  function init() {
    loadAll();
    wire();

    var keys = Object.keys(all).filter(function (k) { return hasContent(all[k]); });
    var pick = null;
    if (keys.length) {
      var todays = keys.filter(function (k) { return all[k].date === todayISO(); });
      if (todays.length) {
        todays.sort(function (a, b) { return (all[a].hall || '') < (all[b].hall || '') ? -1 : 1; });
        pick = todays[0];
      } else {
        keys.sort(function (a, b) { return (all[a].date || '') < (all[b].date || '') ? -1 : 1; });
        pick = keys[keys.length - 1];
      }
    }
    if (pick) openReport(pick);
    else startReport(todayISO(), 'ALEX - 1');

    setMetaOpen(!hasContent(rep));
    setSaveState(storageBroken ? 'error' : 'saved');
    if (storageBroken) {
      $('#bannerTitle').textContent = 'Storage is unavailable';
      $('#bannerText').textContent = 'This browser blocked local storage, so changes will not be kept. Export before closing.';
      $('#banner').hidden = false;
    }

    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').then(function (reg) {
          var warm = function () {
            var sw = reg.active || navigator.serviceWorker.controller;
            if (sw) sw.postMessage('warm');
          };
          if (navigator.serviceWorker.ready) navigator.serviceWorker.ready.then(warm).catch(function () {});
          setTimeout(warm, 4000);
        }).catch(function () {});
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
