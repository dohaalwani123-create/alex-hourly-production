/* Alex Apparels · Hourly Production
   Data lives in localStorage under alexReport_v2 (unchanged from v2).
   One report per "date|hall". */
(function () {
  'use strict';

  /* ---------------- constants ---------------- */
  var DB = 'alexReport_v2';
  var DEFAULT_DEPT = 'IE';
  var STAGE_DB = 'alexStages_v1';

  /* Shift shape lives here: the day runs from SHIFT_START_MIN to SHIFT_END_MIN
     and each cell is the output of the hour that ENDS at its label, so the cell
     marked 8:30 holds 7:30 - 8:30. The chosen break takes one hour out of the
     day; that hour gets no cell at all, not an empty one. */
  var SHIFT_START_MIN = 7 * 60 + 30;
  var SHIFT_END_MIN = 17 * 60 + 30;
  var BREAK_MIN = 60;
  var BREAKS = [
    { id: 'b1230', start: 12 * 60 + 30 },
    { id: 'b1130', start: 11 * 60 + 30 }
  ];
  var DEFAULT_BREAK = 'b1230';
  var WIN_CACHE = {};

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /* an hour key is the clock time a cell's hour ends at, e.g. the 7:30 - 8:30
     hour -> '8.30'. Saved reports from earlier versions already use this
     shape for every cell that still exists. */
  function hourKey(min) {
    var h = Math.floor(min / 60) % 24, m = min % 60;
    return (((h + 11) % 12) + 1) + '.' + pad2(m);
  }
  function hourLabel(k) {
    var p = String(k).split('.');
    return p[0] + ':' + (p[1] || '00');
  }
  function hourShort(k) { return String(k).split('.')[0]; }
  function hourMin(k) {
    var p = String(k).split('.');
    var h = parseInt(p[0], 10);
    if (!isFinite(h)) return 0;
    if (h < 7) h += 12;
    return h * 60 + (parseInt(p[1], 10) || 0);
  }
  function breakById(id) {
    for (var i = 0; i < BREAKS.length; i++) if (BREAKS[i].id === id) return BREAKS[i];
    return null;
  }
  function windowFor(id) {
    var b = breakById(id) || BREAKS[0];
    if (WIN_CACHE[b.id]) return WIN_CACHE[b.id];
    var hours = [], after = 0;
    for (var m = SHIFT_START_MIN; m + 60 <= SHIFT_END_MIN; m += 60) {
      var end = m + 60;
      if (m >= b.start && m < b.start + BREAK_MIN) continue;   /* the break hour has no cell */
      hours.push(hourKey(end));
      if (end <= b.start) after++;
    }
    var w = {
      id: b.id,
      hours: hours,
      breakAfter: after,
      from: hourLabel(hourKey(b.start)),
      to: hourLabel(hourKey(b.start + BREAK_MIN)),
      label: hourLabel(hourKey(b.start)) + ' – ' + hourLabel(hourKey(b.start + BREAK_MIN)),
      startLabel: hourLabel(hourKey(SHIFT_START_MIN)),
      endLabel: hourLabel(hourKey(SHIFT_END_MIN))
    };
    WIN_CACHE[b.id] = w;
    return w;
  }

  /* ---------------- stage list ---------------- */
  var STAGE_GROUPS = [
    { id: 'sewing', en: 'Sewing' },
    { id: 'ironing', en: 'Ironing' },
    { id: 'helper', en: 'Helper' },
    { id: 'quality', en: 'Quality' },
    { id: 'packing', en: 'Packing' },
    { id: 'heat', en: 'Heat seal' },
    { id: 'mine', en: 'My stages' }
  ];
  var STAGES = [
    { id: 's_plain', g: 'sewing', ar: 'خياطة عادي', en: 'Plain sewing' },
    { id: 's_side', g: 'sewing', ar: 'سد جمب', en: 'Side seam' },
    { id: 's_shoulder', g: 'sewing', ar: 'كتف', en: 'Shoulder' },
    { id: 's_waist', g: 'sewing', ar: 'وسط / حزام', en: 'Waistband' },
    { id: 's_sleeve', g: 'sewing', ar: 'كم', en: 'Sleeves' },
    { id: 's_neck', g: 'sewing', ar: 'رقبة', en: 'Neck' },
    { id: 's_zip', g: 'sewing', ar: 'سوستة', en: 'Zipper' },
    { id: 's_holes', g: 'sewing', ar: 'عراوي', en: 'Buttonholes' },
    { id: 's_buttons', g: 'sewing', ar: 'أزرار', en: 'Buttons' },
    { id: 's_emb', g: 'sewing', ar: 'تطريز', en: 'Embroidery' },
    { id: 's_print', g: 'sewing', ar: 'طباعة', en: 'Printing' },
    { id: 's_wash', g: 'sewing', ar: 'غسيل', en: 'Washing' },
    { id: 's_iron', g: 'ironing', ar: 'كي', en: 'Ironing' },
    { id: 's_helper', g: 'helper', ar: 'هيلبر', en: 'Helper' },
    { id: 's_qc', g: 'quality', ar: 'QC', en: 'QC' },
    { id: 's_qa', g: 'quality', ar: 'QA', en: 'QA' },
    { id: 's_pack', g: 'packing', ar: 'باكينج', en: 'Packing' },
    { id: 's_fold', g: 'packing', ar: 'طي', en: 'Folding' },
    { id: 's_tag', g: 'packing', ar: 'تاج', en: 'Tagging' },
    { id: 's_bag', g: 'packing', ar: 'أكياس', en: 'Bagging' },
    { id: 's_carton', g: 'packing', ar: 'كراتين', en: 'Cartoning' },
    { id: 's_heat', g: 'heat', ar: 'هيت سيل', en: 'Heat seal' }
  ];
  // Translate names produced by the previous built-in picker, never user-defined names.
  var LEGACY_STAGES = ['خياطة عادي','سد جمب','كتف','وسط / حزام','كم','رقبة','سوستة','عراوي','أزرار','تطريز','طباعة','غسيل','كي','هيلبر','QC','QA','باكينج','طي','تاج','أكياس','كراتين','هيت سيل'];
  function stageText(value) {
    if (stageState.custom.some(function (s) { return s.ar === value; })) return value;
    var i = LEGACY_STAGES.indexOf(value);
    return i >= 0 ? STAGES[i].en : value;
  }
  function stageName(stage) { return stage.custom ? stage.ar : stage.en; }
  var stageState = { custom: [], use: {}, last: '' };

  function allStages() {
    var out = STAGES.slice();
    stageState.custom.forEach(function (s) {
      out.push({ id: s.id, g: 'mine', ar: s.ar, en: s.en || '', custom: true });
    });
    return out;
  }
  function stageById(id) {
    var a = allStages();
    for (var i = 0; i < a.length; i++) if (a[i].id === id) return a[i];
    return null;
  }
  function stageByText(txt) {
    if (!txt) return null;
    var a = allStages();
    for (var i = 0; i < a.length; i++) if (stageName(a[i]).toLowerCase() === stageText(txt).toLowerCase()) return a[i];
    return null;
  }
  function loadStages() {
    try {
      var raw = localStorage.getItem(STAGE_DB);
      var p = raw ? JSON.parse(raw) : null;
      if (p && typeof p === 'object') {
        stageState.custom = Array.isArray(p.custom) ? p.custom.filter(function (s) {
          return s && typeof s.ar === 'string' && s.ar;
        }).map(function (s, i) {
          return { id: String(s.id || ('c' + i + 'x')), ar: String(s.ar), en: s.en ? String(s.en) : '' };
        }) : [];
        stageState.use = p.use && typeof p.use === 'object' && !Array.isArray(p.use) ? p.use : {};
        stageState.last = typeof p.last === 'string' ? p.last : '';
      }
    } catch (e) {
      stageState = { custom: [], use: {}, last: '' };
    }
  }
  function saveStages() {
    if (readOnly) return;
    try { localStorage.setItem(STAGE_DB, JSON.stringify(stageState)); } catch (e) {}
  }

  /* hours on screen: the chosen window first, then any hour that still holds
     numbers from the other break window, so nothing entered is ever dropped */
  function curWin() { return windowFor(rep && rep.break); }
  function winHours() { return curWin().hours; }
  function isExtraHour(h) { return winHours().indexOf(h) < 0; }
  function extraHours() {
    var w = winHours(), seen = {}, out = [];
    var rows = (rep && rep.rows) || [];
    for (var i = 0; i < rows.length; i++) {
      var v = (rows[i] && rows[i].v) || {};
      for (var k in v) {
        if (Object.prototype.hasOwnProperty.call(v, k) && w.indexOf(k) < 0 && !seen[k]) { seen[k] = 1; out.push(k); }
      }
    }
    out.sort(function (a, b) { return hourMin(a) - hourMin(b); });
    return out;
  }
  function viewHours() { return winHours().concat(extraHours()); }
  function labelsMap(short) {
    var m = {};
    viewHours().forEach(function (h) { m[h] = short ? hourShort(h) : hourLabel(h) + (isExtraHour(h) ? '*' : ''); });
    return m;
  }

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
      wid: '',
      wline: '',
      target: '',
      remark6s: '',
      remark: '',
      v: {}
    };
  }
  function hasEntry(v) { return v != null && v !== '' && (!Array.isArray(v) || v.length > 0); }
  function cellTotal(arr) {
    if (!Array.isArray(arr)) return num(arr);
    // Read historical entries without changing their saved breakdown.
    if (!arr.length) return 0;
    var s = 0;
    for (var i = 0; i < arr.length; i++) {
      var p = arr[i] || [];
      var c = p[0] === '' || p[0] == null ? 1 : num(p[0]);
      s += c * num(p[1]);
    }
    return s;
  }
  function rowTotal(r) {
    var v = (r && r.v) || {};
    var s = 0;
    for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) s += cellTotal(v[k]);
    return s;
  }
  function rowTarget(r) { return num(r.target) * winHours().length; }

  function blankReport(date, hall) {
    return { date: date, hall: hall, line: '', dept: DEFAULT_DEPT, pg: '', name: '', rows: [blankRow()] };
  }

  function normalizeReport(r) {
    if (!r || typeof r !== 'object') r = {};
    if (!Array.isArray(r.rows)) r.rows = [];
    r.rows = r.rows.filter(function (x) { return x && typeof x === 'object'; }).map(function (row) {
      if (!row.v || typeof row.v !== 'object' || Array.isArray(row.v)) row.v = {};
      Object.keys(row.v).forEach(function (h) {
        var a = row.v[h];
        if (a == null || a === '') { delete row.v[h]; return; }
        if (!Array.isArray(a)) { row.v[h] = num(a); return; }
        var out = [];
        for (var i = 0; i < a.length; i++) {
          var p = a[i];
          if (Array.isArray(p)) out.push([p[0] == null ? '' : String(p[0]), p[1] == null ? '' : String(p[1])]);
        }
        if (out.length) row.v[h] = out; else delete row.v[h];
      });
      ['line', 'stage', 'worker', 'wid', 'wline', 'target', 'pg', 'remark6s', 'remark'].forEach(function (f) {
        row[f] = row[f] == null ? '' : String(row[f]);
      });
      /* a remark written for one hour sits beside that hour's number, keyed the
         same way, so it travels with the report and prints with the hour */
      if (!row.hr || typeof row.hr !== 'object' || Array.isArray(row.hr)) row.hr = {};
      Object.keys(row.hr).forEach(function (h) {
        var t = row.hr[h] == null ? '' : String(row.hr[h]).trim();
        if (t) row.hr[h] = t; else delete row.hr[h];
      });
      row.stage = stageText(row.stage);
      return row;
    });
    if (!r.rows.length) r.rows.push(blankRow());
    ['dept', 'pg', 'name', 'hall', 'date', 'line'].forEach(function (f) {
      r[f] = r[f] == null ? '' : String(r[f]);
    });
    /* reports saved before the break was a choice open on the default window */
    r.break = breakById(r.break) ? r.break : DEFAULT_BREAK;
    /* a number recorded at the break hour is not a slot of its own: move it into
       the first free working hour so the nine hours always run 8:30 to 5:30 and
       no cell is left empty behind a filled one */
    var winH = windowFor(r.break).hours;
    r.rows.forEach(function (row) {
      var v = row.v || {};
      Object.keys(v).forEach(function (k) {
        if (winH.indexOf(k) > -1) return;
        var val = v[k];
        var free = null;
        for (var i = 0; i < winH.length; i++) {
          if (!hasEntry(v[winH[i]])) { free = winH[i]; break; }
        }
        if (!free) return;
        delete v[k];
        v[free] = val;
        if (row.hr && row.hr[k] != null) { row.hr[free] = row.hr[k]; delete row.hr[k]; }
        r.migrated = 1;
      });
    });
    return r;
  }

  function hasContent(r) {
    if (!r) return false;
    if (r.name || r.pg || (r.break && r.break !== DEFAULT_BREAK)) return true;
    if (r.dept && r.dept !== DEFAULT_DEPT) return true;
    return r.rows.some(function (row) {
      return !!(row.line || row.stage || row.worker || row.wid || row.target || row.pg || row.remark6s || row.remark) || Object.keys(row.v || {}).some(function (h) { return hasEntry(row.v[h]); }) || Object.keys(row.hr || {}).some(function (h) { return String(row.hr[h] || '').trim(); });
    });
  }

  /* ---------------- state ---------------- */
  var all = Object.create(null);
  var rep = null;
  var curKey = '';
  var storageBroken = false;
  var saveTimer = null;
  var lastSavedAt = 0;

  /* the line is a second dimension next to the hall: reports saved before the
     line existed have none, so their key stays exactly as it was and nothing
     already stored is re-keyed */
  function reportKey(date, hall, pg, line) {
    var parts = [date || '', (hall || '').trim(), (pg || '').trim()];
    var ln = (line || '').trim();
    if (ln) parts.push(ln);
    return JSON.stringify(parts);
  }
  function key() { return reportKey(rep.date, $('#hall').value, rep.pg, rep.line); }
  function keyOf(r) { return reportKey(r.date, r.hall, r.pg, r.line); }

  function loadAll() {
    try {
      var raw = localStorage.getItem(DB);
      var parsed = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      var migrated = false;
      Object.keys(parsed).sort(function (a, b) { return Number(b[0] === '[') - Number(a[0] === '['); }).forEach(function (oldKey) {
        var source = parsed[oldKey];
        if (!source || typeof source !== 'object') return;
        var r = normalizeReport(source);
        r.pg = r.pg.trim();
        var next = keyOf(r);
        var serialized = JSON.stringify(r);
        if (Object.keys(all).some(function (k) { return (k === next || k.indexOf(next + '#') === 0) && JSON.stringify(all[k]) === serialized; })) { migrated = true; return; }
        if (all[next]) {
          // If two different reports converge, keep both accessible rather than overwriting data.
          var suffix = 2;
          while (all[next + '#' + suffix]) suffix++;
          next += '#' + suffix;
        }
        if (next !== oldKey) migrated = true;
        all[next] = r;
      });
      if (migrated) localStorage.setItem(DB, JSON.stringify(all));
    } catch (e) {
      storageBroken = true;
    }
  }

  function watchSaveState() {
    setInterval(function () {
      try {
        var st = window.Cloud && window.Cloud.status ? window.Cloud.status() : null;
        if (!st) return;
        if (st.pending > 0) setSaveState('saving');
      } catch (e) {}
    }, 4000);
    window.addEventListener('alex-cloud-error', function (e) {
      setSaveState('error');
      var d = (e && e.detail) || {};
      toast('Not saved yet \u00b7 retrying' + (d.pending ? ' (' + d.pending + ' waiting)' : ''), { duration: 5000 });
    });
    window.addEventListener('alex-cloud-saved', function () {
      try { if (!(window.Cloud && window.Cloud.status && window.Cloud.status().pending > 0)) setSaveState('saved'); } catch (e) {}
    });
    /* work that is only on this phone has to say so: a phone signed out, or one
       that has not reached the account yet, shows how many records are waiting */
    setInterval(function () {
      try {
        if (!window.Cloud || !window.Cloud.waiting) return;
        var n = window.Cloud.waiting();
        var st = window.Cloud.status ? window.Cloud.status() : {};
        if (n > 0 && !st.signedIn) markLocalOnly(n);
        else if (n === 0) clearLocalOnly();
      } catch (e) {}
    }, 4000);
  }

  function markLocalOnly(n) {
    var note = $('#footNote');
    if (note) note.textContent = 'Saved on this phone only \u00b7 ' + n + (n === 1 ? ' record is' : ' records are') + ' not synced \u00b7 sign in to send ' + (n === 1 ? 'it' : 'them');
    var dot = $('#saveDot');
    if (dot) { dot.dataset.state = 'local'; dot.title = 'On this phone only, not synced'; }
  }

  function clearLocalOnly() {
    var dot = $('#saveDot');
    if (dot && dot.dataset.state === 'local') { dot.dataset.state = 'saved'; dot.title = 'Saved'; }
  }
  watchSaveState();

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
    /* a save that lands while the account's state is being applied must not be
       dropped: it is tried again in a moment and the screen keeps saying so */
    try {
      if (window.Cloud && window.Cloud.busy && window.Cloud.busy()) {
        setSaveState('saving');
        clearTimeout(saveTimer);
        saveTimer = setTimeout(function () { saveTimer = null; persist(true); }, 400);
        return;
      }
    } catch (e) {}
    if (readOnly) { setSaveState('saved'); return; }
    clearTimeout(saveTimer);
    setSaveState('saving');
    var run = function () {
      try {
        localStorage.setItem(DB, JSON.stringify(all));
        storageBroken = false;
        lastSavedAt = Date.now();
        setSaveState('saved');
        $('#banner').hidden = true;
        /* a second, debounced copy for the shared account. Off by default:
           with the flag off this returns at once and nothing leaves the phone. */
        try {
          var nk = curKey || keyOf(rep);
          if (window.Cloud && all[nk]) window.Cloud.note('report', nk, rep);
        } catch (e) {}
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

  var saveRetry = null;
  var reviveAsk = Object.create(null);
  var saveQueue = [];
  var forgotKeys = Object.create(null);
  var revivedKeys = Object.create(null);

  /* a save that could not run because the account's state was being applied is
     kept with its own report and written when the way is clear, even if she has
     moved to another report by then */
  function flushSaveQueue() {
    saveRetry = null;
    if (!saveQueue.length) return;
    try {
      if (window.Cloud && window.Cloud.busy && window.Cloud.busy()) {
        setSaveState('saving');
        saveRetry = setTimeout(flushSaveQueue, 400);
        return;
      }
    } catch (e) {}
    var q = saveQueue.splice(0, saveQueue.length);
    q.forEach(function (item) {
      var r = item.rep, k = item.key;
      if (!r || !k) return;
      r.updated = item.at;
      all[k] = r;
      try { if (window.Cloud) window.Cloud.note('report', k, r); } catch (e) {}
    });
    try { localStorage.setItem(DB, JSON.stringify(all)); setSaveState('saved'); } catch (e) { setSaveState('error'); }
  }

  function queueSave(report, k) {
    var at = Date.now();
    var found = -1;
    saveQueue.forEach(function (item, i) { if (item.key === k) found = i; });
    if (found > -1) saveQueue[found] = { rep: report, key: k, at: at };
    else saveQueue.push({ rep: report, key: k, at: at });
    setSaveState('saving');
    if (!saveRetry) saveRetry = setTimeout(flushSaveQueue, 400);
  }

  function save() {
    if (!rep || readOnly) return;
    /* while the account's state is being applied the in-memory copy must not be
       written back over it. It must never be lost either, so the save is tried
       again in a moment and the screen keeps saying it is still saving. */
    try {
      if (window.Cloud && window.Cloud.busy && window.Cloud.busy()) {
        queueSave(rep, keyOf(rep));
        return;
      }
    } catch (e) {}
    /* A report deleted on another device must not come back from an older copy
       here. A report she is typing now is newer than that delete, so it saves
       and the key is taken back. Either way she is told, never left guessing. */
    var dead = 0;
    try { dead = (window.Cloud && window.Cloud.tombstones ? (window.Cloud.tombstones()[keyOf(rep)] || 0) : 0); } catch (e) {}
    var savedBefore = Number(rep.updated) || 0;
    var revive = !!dead;
    if (dead && savedBefore && dead >= savedBefore) {
      if (!reviveAsk[keyOf(rep)]) {
        reviveAsk[keyOf(rep)] = 1;
        setSaveState('error');
        toast('This report was deleted on another device. Type again to keep this copy.', { duration: 6000 });
        return;
      }
    }
    if (revive && !savedBefore && !revivedKeys[keyOf(rep)]) {
      revivedKeys[keyOf(rep)] = 1;
      try { if (window.Cloud.revive) window.Cloud.revive(keyOf(rep)); } catch (e) {}
    }
    /* the edit time travels with the report so every device can tell which
       version is the newer one, whichever phone syncs first */
    rep.updated = Date.now();
    rep.hall = ($('#hall').value || '').trim();
    rep.dept = $('#dept').value;
    rep.name = $('#name').value;
    var canonical = keyOf(rep);
    var k = curKey && all[curKey] === rep && curKey.indexOf(canonical + '#') === 0 ? curKey : canonical;
    /* an emptied report stays until she deletes it herself: nothing in the app
       removes a record on its own */
    all[k] = rep;
    curKey = k;
    delete reviveAsk[k];
    delete forgotKeys[k];
    try { localStorage.setItem('alexCurrentReport_v1', k); } catch (e) {}
    persist(false);
  }

  /* ---------------- open / switch ---------------- */
  function openReport(k) {
    var r = all[k];
    if (!r || personView) return;
    readOnly = false;
    viewingRemote = '';
    applyReadOnly();
    rep = normalizeReport(r);
    if (rep.migrated) { delete rep.migrated; save(); }
    curKey = k;
    $('#date').value = rep.date || '';
    $('#hall').value = rep.hall || '';
    $('#line').value = rep.line || '';
    $('#dept').value = rep.dept;
    openRows = {};
    try { localStorage.setItem('alexCurrentReport_v1', k); } catch (e) {}
    $('#name').value = rep.name || '';
    renderAll();
  }

  /* A new day on a style and line she already ran starts from the setup she
     built then: the operations in their order with their stage names, the
     people and their IDs, position, grade, target per hour and the break.
     No hourly production is carried; every number starts empty. */
  function sameText(a, b) {
    return String(a == null ? '' : a).trim().toLowerCase() === String(b == null ? '' : b).trim().toLowerCase();
  }

  function carrySource(date, hall, pg, line) {
    var best = null;
    Object.keys(all).forEach(function (k) {
      var r = all[k];
      if (!r || !r.date || !parseISO(r.date)) return;
      if (r.date >= date) return;
      if (!sameText(r.hall, hall) || !sameText(r.line, line) || !sameText(r.pg, pg)) return;
      if (!(r.rows || []).some(function (row) {
        return row && (String(row.stage || '').trim() || String(row.worker || '').trim());
      })) return;
      if (!best || r.date > best.date) best = r;
    });
    return best;
  }

  function carrySetup(report, source) {
    var rows = (source.rows || []).filter(function (row) {
      return row && (String(row.stage || '').trim() || String(row.worker || '').trim());
    });
    if (!rows.length) return false;
    report.rows = rows.map(function (row) {
      return {
        line: String(row.line || ''),
        stage: stageText(row.stage || ''),
        worker: String(row.worker || ''),
        wid: String(row.wid || ''),
        wline: String(row.wline || ''),
        target: row.target == null ? '' : String(row.target),
        pos: String(row.pos || ''),
        grade: String(row.grade || ''),
        pg: String(row.pg || ''),
        v: {}
      };
    });
    if (source.break) report.break = source.break;
    report.carriedFrom = source.date;
    return true;
  }

  function startReport(date, hall, pg, line) {
    if (personView) return;
    readOnly = false;
    viewingRemote = '';
    applyReadOnly();
    rep = blankReport(date, hall);
    rep.pg = (pg || '').trim();
    rep.line = (line || '').trim();
    var carried = '';
    if (rep.pg || rep.line) {
      var src = carrySource(rep.date, rep.hall, rep.pg, rep.line);
      if (src && carrySetup(rep, src)) carried = src.date;
    }
    curKey = keyOf(rep);
    openRows = {};
    $('#date').value = rep.date;
    $('#hall').value = rep.hall;
    $('#line').value = rep.line;
    $('#dept').value = rep.dept;
    $('#name').value = '';
    renderAll();
    /* the carried setup is saved at once, so the day she opened is the day she
       finds again when she comes back to it */
    if (carried) save();
  }

  function openByDateAndPg(date, pg) {
    if (!parseISO(date)) return;
    pg = pg.trim();
    var hall = rep.hall;
    var line = (($('#line') && $('#line').value) || '').trim();
    if (date === rep.date && pg === rep.pg && line === (rep.line || '')) { renderStrip(); return; }
    flush();
    var k = reportKey(date, hall, pg, line);
    if (all[k]) openReport(k);
    else { startReport(date, hall, pg, line); if (pg || line) save(); }
    toast((pg ? 'Style ' + pg : 'No style') + ' · ' + (hall || 'No line') + ' · ' + fmtDate(date), { duration: 1800 });
  }

  /* ---------------- hour helpers ---------------- */
  function rowLabel(r, i) {
    var bits = [];
    bits.push('#' + (i + 1));
    if (r.line) bits.push(r.line);
    if (r.stage) bits.push(r.stage);
    if (r.worker) bits.push(r.worker);
    return bits.length ? bits.join(' · ') : 'Operation ' + (i + 1);
  }

  function totals() {
    var a = 0, t = 0, perHour = {}, perHourTarget = 0;
    var hs = viewHours();
    hs.forEach(function (h) { perHour[h] = 0; });
    rep.rows.forEach(function (r) {
      a += rowTotal(r);
      t += rowTarget(r);
      perHourTarget += num(r.target);
      hs.forEach(function (h) { perHour[h] += cellTotal(r.v && r.v[h]); });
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
    if (!target) return { text: 'No target', state: '', hint: 'Set a target per hour to see pace.' };
    if (actual >= target) return { text: 'Target met', state: 'good', hint: actual > target ? fmt(actual - target) + ' above target' : 'Day target reached' };
    var hs = winHours();
    var elapsed = hs.filter(function (h) { return mins >= hourMin(h); }).length;
    var remaining = hs.length - elapsed;
    var short = target - actual;
    if (!remaining) return { text: fmt(short) + ' short', state: 'bad', hint: fmt(short) + ' below the day target at shift end' };
    var diff = Math.round(actual - (target / hs.length) * elapsed);
    var needed = Math.ceil(short / remaining);
    var hint = fmt(needed) + '/h needed over ' + remaining + ' remaining ' + (remaining === 1 ? 'hour' : 'hours');
    if (mins < SHIFT_START_MIN || !diff) return { text: fmt(needed) + '/h needed', state: '', hint: hint };
    return { text: fmt(Math.abs(diff)) + (diff > 0 ? ' ahead' : ' behind'), state: diff > 0 ? 'good' : 'bad', hint: (diff > 0 ? 'Ahead of pace. ' : 'Behind pace. ') + hint };
  }


  /* ---------------- view: report strip ---------------- */
  function monthTitle(m) {
    var mm = /^(\d{4})-(\d{2})$/.exec(String(m || ''));
    if (!mm) return String(m || '');
    var names = ['January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'];
    var idx = parseInt(mm[2], 10) - 1;
    return (names[idx] || mm[2]) + ' ' + mm[1];
  }

  function sheetSelection() {
    if (personView && window.MonthlyTab && window.MonthlyTab.personSelection) {
      try { return window.MonthlyTab.personSelection(); } catch (e) {}
    }
    try { return JSON.parse(localStorage.getItem('alexMonthlySel_v1') || 'null'); } catch (e) { return null; }
  }

  function renderStrip() {
    var parts = [];
    parts.push(rep.dept ? esc(rep.dept) : '<em>No department</em>');
    parts.push(rep.name ? esc(rep.name) : '<em>No name</em>');
    $('#stripText').innerHTML = parts.join(' <span class="sep">·</span> ');

    var hallEl = document.getElementById('repPickHall');
    if (hallEl) hallEl.style.display = '';
    $('#repPickDate').textContent = rep.date ? fmtDate(rep.date) : 'No date';
    $('#repPickHall').textContent = (rep.hall || 'No hall') + (rep.line ? ' \u00b7 Line ' + rep.line : '') + (rep.pg ? ' \u00b7 Style ' + rep.pg : '');
    /* On the Worker sheet the pill carries the sheet's month and nothing else:
       no hall, no line, no style from a report opened earlier. The line number
       that used to sit next to the date there was never the sheet's own. */
    if (document.body.getAttribute('data-tab') === 'sheet') {
      var ms = sheetSelection();
      $('#repPickDate').textContent = ms && ms.month ? monthTitle(ms.month) : 'Worker sheet';
      if (hallEl) { hallEl.textContent = ''; hallEl.style.display = 'none'; }
    }
    $('#pg').value = rep.pg;
    $('#date').value = rep.date;
    refreshEntryOptions();
  }

  /* the line is her own field next to the style: the line box offers the lines
     already in use, and the style box offers the styles of that hall and line,
     so two lines running one style stay two separate reports */
  function refreshEntryOptions() {
    if (!rep) return;
    var options = personView ? Object.values(personView.reports).map(function (d) { return d.payload; }) : Object.values(all);
    var seenL = {}, seenPG = {};
    var line = (($('#line') && $('#line').value) || '').trim();
    var hallNow = String((($('#hall') && $('#hall').value) || rep.hall || '')).trim();
    var lines = [];
    options.forEach(function (r) {
      if (!r) return;
      var l = String(r.line || '').trim();
      if (l && !seenL[l]) { seenL[l] = 1; lines.push(l); }
    });
    lines.sort(function (x, y) { return x.localeCompare(y, 'en', { numeric: true }); });
    var ld = $('#lineOptions');
    if (ld) ld.innerHTML = lines.map(function (v) { return '<option value="' + esc(v) + '"></option>'; }).join('');
    var pd = $('#pgOptions');
    if (pd) pd.innerHTML = options.filter(function (r) {
      if (!r || !r.pg || r.date !== rep.date) return false;
      if (String(r.hall || '').trim() !== hallNow) return false;
      if (line && String(r.line || '').trim() !== line) return false;
      if (Object.prototype.hasOwnProperty.call(seenPG, r.pg)) return false;
      seenPG[r.pg] = true;
      return true;
    }).map(function (r) { return '<option value="' + esc(r.pg) + '"></option>'; }).join('');
  }

  function setMetaOpen(open) {
    var panel = $('#metaPanel');
    panel.hidden = !open;
    $('#stripToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
    $('#stripAct').textContent = open ? 'Done' : (personView ? 'View' : 'Edit');
  }

  /* ---------------- view: operation rows ---------------- */
  var compactPref = null;   /* null = not chosen yet */
  var openRows = {};

  function loadView() {
    try {
      var raw = localStorage.getItem('alexView_v1');
      var p = raw ? JSON.parse(raw) : null;
      compactPref = p && typeof p.compact === 'boolean' ? p.compact : null;
    } catch (e) { compactPref = null; }
  }
  function saveView() {
    if (personView) return;
    try { localStorage.setItem('alexView_v1', JSON.stringify({ compact: !!wantCompact() })); } catch (e) {}
  }
  function wantCompact() {
    if (compactPref === null) return rep.rows.length > 10;
    return compactPref;
  }
  function setCompact(on) {
    compactPref = !!on;
    saveView();
    renderCards();
    var vt = $('#viewToggle');
    if (vt) vt.textContent = wantCompact() ? 'Cards' : 'Compact';
  }

  function renderCompact() {
    var w = curWin();
    var hs = viewHours();
    var brk = w.breakAfter;
    var html = rep.rows.map(function (r, i) {
      var open = !!openRows[i];
      var hours = open ? hs.map(function (h, j) {
        var arr = r.v && r.v[h];
        var has = hasEntry(arr);
        var ex = isExtraHour(h);
        return '<button type="button" class="hr' + (ex ? ' hr-extra' : '') + '" data-i="' + i + '" data-h="' + h + '" data-empty="' + (has ? 0 : 1) + '" data-rem="' + ((r.hr && r.hr[h]) ? 1 : 0) + '" title="' + esc((r.hr && r.hr[h]) || '') + '">' +
          '<span class="hr-t">' + hourLabel(h) + (ex ? '*' : '') + '</span>' +
          '<span class="hr-v">' + (has ? fmt(cellTotal(arr)) : '+') + '</span>' +
          '<span class="hr-b"></span></button>';
      }).join('') : '';
      return '<article class="line line-c" data-i="' + i + '" data-open="' + (open ? 1 : 0) + '">' +
        '<div class="lc-main">' +
          '<button type="button" class="line-no" data-toggle="' + i + '" aria-expanded="' + open + '" aria-label="Show hours for operation ' + (i + 1) + '">' + pad2(i + 1) + '</button>' +
          stageBtn(r, i, true) +
          '<label class="lc-target"><span>Target</span><input data-i="' + i + '" data-f="target" inputmode="numeric" placeholder="0" value="' + esc(r.target) + '"></label>' +
          '<b class="lc-total" data-rowtotal>' + fmt(rowTotal(r)) + '</b>' +
          '<span class="mv mv-card">' +
            '<button type="button" class="mv-btn" data-mv="' + i + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move operation ' + (i + 1) + ' up">\u25b2</button>' +
            '<button type="button" class="mv-btn" data-mv="' + i + '" data-dir="1"' + (i === rep.rows.length - 1 ? ' disabled' : '') + ' aria-label="Move operation ' + (i + 1) + ' down">\u25bc</button>' +
          '</span>' +
          '<button type="button" class="icon-btn lc-del" data-del="' + i + '" aria-label="Delete operation ' + (i + 1) + '">' +
            '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="lc-detail"' + (open ? '' : ' hidden') + '>' +
          '<div class="lc-name">' +
            '<input class="f-line" data-i="' + i + '" data-f="line" dir="auto" placeholder="Operation" aria-label="Operation name" value="' + esc(r.line) + '">' +
            '<label class="fld"><span>Operator</span><input data-i="' + i + '" data-f="worker" dir="auto" placeholder="Name" value="' + esc(r.worker) + '"></label>' +
            '<label class="fld fld-wid"><span>ID</span><input data-i="' + i + '" data-f="wid" inputmode="numeric" autocomplete="off" placeholder="Finger ID" aria-label="Worker ID" value="' + esc(r.wid) + '"></label>' +
            '<label class="fld"><span>Line</span><input data-i="' + i + '" data-f="wline" dir="auto" placeholder="Line" aria-label="Worker line" value="' + esc(r.wline || '') + '"></label>' +
            '<label class="fld fld-ref"><span>Position</span><input data-i="' + i + '" data-f="pos" dir="auto" readonly placeholder="—" aria-label="Position" value="' + esc(r.pos || '') + '"></label>' +
            '<label class="fld fld-ref"><span>Grade</span><input data-i="' + i + '" data-f="grade" dir="auto" readonly placeholder="—" aria-label="Grade" value="' + esc(r.grade || '') + '"></label>' +
          '</div>' +
          '<div class="hours">' + hours + '</div>' +
          '<label class="lc-remark"><span>6S remarks</span>' +
            '<input data-i="' + i + '" data-f="remark6s" dir="auto" placeholder="6S remarks" aria-label="6S remarks for operation ' + (i + 1) + '" value="' + esc(r.remark6s || '') + '">' +
          '</label>' +
          '<label class="lc-remark"><span>Remark</span>' +
            '<input data-i="' + i + '" data-f="remark" dir="auto" placeholder="Absence, shortage, anything worth writing down" aria-label="Remark for operation ' + (i + 1) + '" value="' + esc(r.remark || '') + '">' +
          '</label>' +
        '</div>' +
      '</article>';
    }).join('');
    $('#cards').innerHTML = html;
    $('#lineCount').textContent = rep.rows.length;
    if (personView) applyReadOnly();
  }

  function jumpTo(q) {
    q = String(q || '').trim();
    if (!q || !rep) return;
    var idx = -1;
    if (/^\d+$/.test(q)) {
      var n = parseInt(q, 10);
      if (n >= 1 && n <= rep.rows.length) idx = n - 1;
    }
    if (idx < 0) {
      for (var i = 0; i < rep.rows.length; i++) {
        var r = rep.rows[i];
        if ((r.stage && r.stage.toLowerCase().indexOf(q.toLowerCase()) > -1) || (r.line && r.line.toLowerCase().indexOf(q.toLowerCase()) > -1)) { idx = i; break; }
      }
    }
    if (idx < 0) { toast('No operation found'); return; }
    if (wantCompact()) { openRows = {}; openRows[idx] = true; renderCards(); }
    var card = $('#cards .line[data-i="' + idx + '"]');
    if (card) {
      if (card.scrollIntoView) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      card.classList.add('flash');
      setTimeout(function () { card.classList.remove('flash'); }, 1400);
    }
    var tr = $('#gridBody tr[data-i="' + idx + '"]');
    if (tr && tr.scrollIntoView) tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function stageBtn(r, i, compact) {
    var main = r.stage || 'Choose stage';
    return '<button type="button" class="stage-btn' + (r.stage ? '' : ' is-empty') + '" data-stage="' + i +
      '" title="' + esc(r.stage || 'No stage yet') + '" aria-label="Stage: ' + esc(r.stage || 'none') + '">' +
      '<span class="st-ar" dir="auto">' + esc(main) + '</span>' +
      '</button>';
  }

  /* the position and the grade come straight from the manpower list: they are
     reference data, never typed here */
  function subOf(row) {
    return String(row.pos || '').trim();
  }
  function paintSub(i, row) {
    $$('[data-sub="' + i + '"]').forEach(function (el) { el.textContent = subOf(row); });
    $$('input[data-f="pos"][data-i="' + i + '"]').forEach(function (el) { el.value = String(row.pos || ''); });
    $$('input[data-f="grade"][data-i="' + i + '"]').forEach(function (el) { el.value = String(row.grade || ''); });
  }

  function renderCards() {
    $('#viewToggle').textContent = wantCompact() ? 'Cards' : 'Compact';
    if (wantCompact()) { renderCompact(); if (personView) applyReadOnly(); return; }
    var w = curWin();
    var hs = viewHours();
    var brk = w.breakAfter;
    var html = rep.rows.map(function (r, i) {
      var hours = hs.map(function (h, j) {
        var arr = r.v && r.v[h];
        var has = hasEntry(arr);
        var ex = isExtraHour(h);
        return '<button type="button" class="hr' + (ex ? ' hr-extra' : '') + '" data-i="' + i + '" data-h="' + h + '" data-empty="' + (has ? 0 : 1) + '" data-rem="' + ((r.hr && r.hr[h]) ? 1 : 0) + '"' +
          (ex ? ' title="Kept from the other break window"' : (r.hr && r.hr[h]) ? ' title="' + esc(r.hr[h]) + '"' : '') + '>' +
          '<span class="hr-t">' + hourLabel(h) + (ex ? '*' : '') + '</span>' +
          '<span class="hr-v">' + (has ? fmt(cellTotal(arr)) : '+') + '</span>' +
          '<span class="hr-b"></span></button>';
      }).join('');

      return '<article class="line" data-i="' + i + '">' +
        '<div class="line-top">' +
          '<span class="line-no">' + pad2(i + 1) + '</span>' +
          '<input class="f-line" data-i="' + i + '" data-f="line" dir="auto" placeholder="Operation" aria-label="Operation name" value="' + esc(r.line) + '">' +
          '<span class="line-total"><b data-rowtotal>' + fmt(rowTotal(r)) + '</b><small data-rowtarget>' + (num(r.target) ? 'of ' + fmt(rowTarget(r)) : 'no target') + '</small></span>' +
          '<span class="mv mv-card">' +
            '<button type="button" class="mv-btn" data-mv="' + i + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move operation ' + (i + 1) + ' up">\u25b2</button>' +
            '<button type="button" class="mv-btn" data-mv="' + i + '" data-dir="1"' + (i === rep.rows.length - 1 ? ' disabled' : '') + ' aria-label="Move operation ' + (i + 1) + ' down">\u25bc</button>' +
          '</span>' +
          '<button type="button" class="icon-btn" data-del="' + i + '" aria-label="Delete operation ' + (i + 1) + '">' +
            '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="line-fields">' +
          '<div class="fld fld-stage"><span>Stage</span>' + stageBtn(r, i, false) + '</div>' +
          '<label class="fld"><span>Operator</span><input data-i="' + i + '" data-f="worker" dir="auto" placeholder="Name" value="' + esc(r.worker) + '"></label>' +
          '<label class="fld fld-wid"><span>ID</span><input data-i="' + i + '" data-f="wid" inputmode="numeric" autocomplete="off" placeholder="Finger ID" aria-label="Worker ID" value="' + esc(r.wid) + '"></label>' +
          '<label class="fld"><span>Line</span><input data-i="' + i + '" data-f="wline" dir="auto" placeholder="Line" aria-label="Worker line" value="' + esc(r.wline || '') + '"></label>' +
          '<label class="fld fld-ref"><span>Position</span><input data-i="' + i + '" data-f="pos" dir="auto" readonly placeholder="—" aria-label="Position" value="' + esc(r.pos || '') + '"></label>' +
          '<label class="fld fld-ref"><span>Grade</span><input data-i="' + i + '" data-f="grade" dir="auto" readonly placeholder="—" aria-label="Grade" value="' + esc(r.grade || '') + '"></label>' +
          '<label class="fld"><span>Target / h</span><input data-i="' + i + '" data-f="target" inputmode="numeric" placeholder="0" value="' + esc(r.target) + '"></label>' +
        '</div>' +
        '<div class="hours">' + hours + '</div>' +
        '<label class="line-remark"><span>6S remarks</span>' +
          '<input data-i="' + i + '" data-f="remark6s" dir="auto" placeholder="6S remarks" aria-label="6S remarks for operation ' + (i + 1) + '" value="' + esc(r.remark6s || '') + '">' +
        '</label>' +
        '<label class="line-remark"><span>Remark</span>' +
          '<input data-i="' + i + '" data-f="remark" dir="auto" placeholder="Absence, shortage, anything worth writing down" aria-label="Remark for operation ' + (i + 1) + '" value="' + esc(r.remark || '') + '">' +
        '</label>' +
      '</article>';
    }).join('');
    $('#cards').innerHTML = html;
    $('#lineCount').textContent = rep.rows.length;
  }

  /* ---------------- view: table ---------------- */
  function renderGrid() {
    var table = $('#grid');
    var w = curWin();
    var hs = viewHours();
    var brk = w.breakAfter;

    var old = table.querySelector('colgroup');
    if (old) table.removeChild(old);
    var cg = document.createElement('colgroup');
    var cols = '<col class="c-line"><col class="c-stage"><col class="c-oper"><col class="c-wid"><col class="c-wln"><col class="c-grade"><col class="c-target">';
    hs.forEach(function (h, i) {
      cols += '<col class="c-hour' + (isExtraHour(h) ? ' c-extra' : '') + '">';
    });
    cols += '<col class="c-total"><col class="c-ach"><col class="c-x">';
    cg.innerHTML = cols;
    table.insertBefore(cg, table.firstChild);

    var head = '<tr><th class="c-line">Operation</th><th>Stage</th><th>Operator</th><th class="c-wid">ID</th><th class="c-wln">Line</th><th class="c-grade">Grade</th><th>Target<br>/ hour</th>';
    hs.forEach(function (h, i) {
      head += '<th class="c-h' + (isExtraHour(h) ? ' c-extra' : '') + '">' + hourLabel(h) + (isExtraHour(h) ? '*' : '') + '</th>';
    });
    head += '<th>Total</th><th>Efficiency</th><th class="c-x"></th></tr>';
    $('#gridHead').innerHTML = head;

    var body = rep.rows.map(function (r, i) {
      var cells = '';
      hs.forEach(function (h, j) {
        var arr = r.v && r.v[h];
        var has = hasEntry(arr);
        cells += '<td class="c-num' + (isExtraHour(h) ? ' c-extra' : '') + '"><button type="button" class="hr" data-view="grid" data-i="' + i + '" data-h="' + h + '" data-empty="' + (has ? 0 : 1) + '" data-rem="' + ((r.hr && r.hr[h]) ? 1 : 0) + '" title="' + esc((r.hr && r.hr[h]) || '') + '">' +
          '<span class="hr-t">' + hourLabel(h) + '</span>' +
          '<span class="hr-v">' + (has ? fmt(cellTotal(arr)) : '') + '</span>' +
          '<span class="hr-b"></span></button></td>';
      });
      return '<tr data-i="' + i + '">' +
        '<td class="c-line op-grid"><span class="op-no">' + (i + 1) + '</span><input data-i="' + i + '" data-f="line" dir="auto" placeholder="—" aria-label="Operation name" value="' + esc(r.line) + '">' +
          '<input class="op-remark" data-i="' + i + '" data-f="remark6s" dir="auto" placeholder="6S remarks" aria-label="6S remarks for operation ' + (i + 1) + '" value="' + esc(r.remark6s || '') + '">' +
          '<input class="op-remark op-remark-2" data-i="' + i + '" data-f="remark" dir="auto" placeholder="Remark" aria-label="Remark for operation ' + (i + 1) + '" value="' + esc(r.remark || '') + '"></td>' +
        '<td class="c-stage-td">' + stageBtn(r, i, true) + '</td>' +
        '<td><input data-i="' + i + '" data-f="worker" dir="auto" placeholder="—" aria-label="Operator" value="' + esc(r.worker) + '"><i class="op-sub" data-sub="' + i + '">' + esc(subOf(r)) + '</i></td>' +
        '<td class="c-wid-td"><input data-i="' + i + '" data-f="wid" inputmode="numeric" autocomplete="off" placeholder="—" aria-label="Worker ID" value="' + esc(r.wid) + '"></td>' +
        '<td class="c-wln-td"><input data-i="' + i + '" data-f="wline" dir="auto" placeholder="—" aria-label="Worker line" value="' + esc(r.wline || '') + '"></td>' +
        '<td class="c-grade-td"><input data-i="' + i + '" data-f="grade" dir="auto" readonly placeholder="—" aria-label="Grade" value="' + esc(r.grade || '') + '"></td>' +
        '<td><input data-i="' + i + '" data-f="target" inputmode="numeric" placeholder="—" aria-label="Target per hour" value="' + esc(r.target) + '"></td>' +
        cells +
        '<td class="c-t" data-rowtotal>' + fmt(rowTotal(r)) + '</td>' +
        '<td class="c-t" data-rowattain></td>' +
        '<td class="c-x">' +
          '<span class="mv">' +
            '<button type="button" class="mv-btn" data-mv="' + i + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move operation ' + (i + 1) + ' up">\u25b2</button>' +
            '<button type="button" class="mv-btn" data-mv="' + i + '" data-dir="1"' + (i === rep.rows.length - 1 ? ' disabled' : '') + ' aria-label="Move operation ' + (i + 1) + ' down">\u25bc</button>' +
          '</span>' +
          '<button type="button" class="icon-btn" data-del="' + i + '" aria-label="Delete operation ' + (i + 1) + '">' +
          '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
        '</button></td></tr>';
    }).join('');
    $('#gridBody').innerHTML = body;

    var foot = '<tr><th class="c-line">Total</th><td colspan="5"></td>';
    hs.forEach(function (h, j) {
      foot += '<td' + (isExtraHour(h) ? ' class="c-extra"' : '') + ' data-hsum="' + h + '">0</td>';
    });
    foot += '<td data-sum>0</td><td data-attain></td><td class="c-x"></td></tr>';
    $('#gridFoot').innerHTML = foot;
  }

  /* ---------------- view: chart ---------------- */
  function renderChart() {
    var brk = curWin().breakAfter;
    var html = viewHours().map(function (h, i) {
      return '<div class="col' + (isExtraHour(h) ? ' col-extra' : '') + '" data-h="' + h + '">' +
          '<div class="col-bars"><span class="bar-t"></span><span class="bar-a"></span></div>' +
          '<span class="col-lbl">' + hourLabel(h) + '</span>' +
        '</div>';
    }).join('');
    $('#chart').innerHTML = html;
  }

  function updateChart(T) {
    var max = 1;
    var hs = viewHours();
    hs.forEach(function (h) {
      max = Math.max(max, T.perHour[h] || 0, T.perHourTarget || 0);
    });
    hs.forEach(function (h) {
      var col = $('#chart .col[data-h="' + h + '"]');
      if (!col) return;
      var a = T.perHour[h] || 0, t = T.perHourTarget || 0;
      var bt = col.querySelector('.bar-t'), ba = col.querySelector('.bar-a');
      bt.style.height = t ? Math.max(2, Math.round((t / max) * 58)) + 'px' : '0px';
      ba.style.height = a ? Math.max(2, Math.round((a / max) * 58)) + 'px' : '2px';
      col.dataset.empty = a ? '0' : '1';
      col.title = hourLabel(h) + ' · ' + fmt(a) + (t ? ' of ' + fmt(t) : '');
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
      var has = hasEntry(arr);
      var n = cellTotal(arr);
      var tgt = num(r.target);
      b.dataset.empty = has ? '0' : '1';
      var v = b.querySelector('.hr-v');
      if (v) v.textContent = has ? fmt(n) : (b.dataset.view === 'grid' ? '' : '+');
      var s = has && tgt ? (n >= tgt ? 'good' : n >= tgt * 0.8 ? 'warn' : 'bad') : '';
      if (s) b.dataset.state = s; else b.removeAttribute('data-state');
      b.setAttribute('aria-label', hourLabel(h) + ' · ' + (has ? fmt(n) : 'no entry') + (tgt ? ', target ' + fmt(tgt) : ''));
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

    viewHours().forEach(function (h) {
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

    updateChart(T);
    var chartCard = document.querySelector('.chart-card');
    if (chartCard) chartCard.hidden = !T.actual && !T.target;
    $('#empty').hidden = hasContent(rep);
    $('#footNote').textContent = personView ? 'Read-only · synced report' : (storageBroken ? 'Not saved on this device' : 'Saved on this device');
  }

  /* a row that already carries an ID shows its position and grade without her
     touching the ID again */
  function hydrateRows() {
    if (!rep || !window.Manpower || !window.Manpower.info) return;
    rep.rows.forEach(function (row) {
      if (!row || !String(row.wid || '').trim()) return;
      if (row.pos && row.grade) return;
      var mp = window.Manpower.info(row.wid);
      if (!mp) return;
      if (mp.stage && !row.pos) row.pos = mp.stage;
      if (mp.grade && !row.grade) row.grade = mp.grade;
    });
  }

  /* the carried setup says where it came from, and can be cleared */
  function renderCarry() {
    var box = $('#carryNote');
    if (!box) return;
    var on = !!(rep && rep.carriedFrom && !personView);
    box.hidden = !on;
    if (!on) return;
    var t = $('#carryTitle'), x = $('#carryText');
    if (t) t.textContent = 'Setup carried from ' + fmtDate(rep.carriedFrom, true);
    if (x) x.textContent = 'Same style and line as that day. Stages, people and targets are here; production starts empty.';
  }

  function clearCarried() {
    if (!rep || readOnly) return;
    rep.rows = [blankRow()];
    delete rep.carriedFrom;
    openRows = {};
    save();
    renderAll();
    toast('Setup cleared \u00b7 starting blank', { duration: 2400 });
  }

  function renderAll() {
    hydrateRows();
    renderStrip();
    renderCarry();
    renderBreak();
    $('#entryHour').innerHTML = '<option value="">Choose hour…</option>' + viewHours().map(function (h) { return '<option value="' + esc(h) + '">' + esc(hourLabel(h)) + (isExtraHour(h) ? ' (kept)' : '') + '</option>'; }).join('');
    renderCards();
    renderGrid();
    renderChart();
    refresh();
    if (personView) applyReadOnly();
  }

  /* ---------------- break window ---------------- */
  function renderBreak() {
    var w = curWin();
    var box = $('#breakOpts');
    if (box) {
      box.innerHTML = BREAKS.map(function (b) {
        var win = windowFor(b.id);
        return '<button type="button" class="bb-opt" role="radio" aria-checked="' + (b.id === w.id ? 'true' : 'false') +
          '" data-brk="' + esc(b.id) + '">' + esc(win.label) + '</button>';
      }).join('');
    }
    var meta = $('#breakMeta');
    if (meta) {
      var ex = extraHours();
      meta.textContent = w.hours.length + ' hours · ' + w.startLabel + ' – ' + w.endLabel +
        (ex.length ? ' · * Kept output at ' + ex.map(hourLabel).join(', ') + ' is included in totals' : '');
    }
  }

  function setBreak(id) {
    if (!rep) return;
    var w = windowFor(id);
    if (rep.break === w.id) return;
    rep.break = w.id;
    save();
    renderAll();
    var ex = extraHours();
    toast('Break ' + w.label + ' · ' + w.hours.length + ' hours' +
      (ex.length ? ' · kept ' + ex.map(hourLabel).join(', ') : ''), { duration: 3400 });
  }

  /* ---------------- stage picker ---------------- */
  var stageRow = -1;
  var stageEdit = false;
  var stageFormMode = 'add';
  var stageFormId = '';

  function stageChip(s, cur) {
    return '<button type="button" class="st-chip' + (stageName(s) === cur ? ' on' : '') + '" data-st="' + esc(s.id) + '">' +
      '<b dir="auto">' + esc(stageName(s)) + '</b>' + '</button>';
  }

  function openStageSheet(i) {
    if (!rep.rows[i]) return;
    stageRow = i;
    stageEdit = false;
    $('#stageForm').hidden = true;
    renderStageSheet();
    var dlg = $('#stageDlg');
    if (!dlg.open) dlg.showModal();
  }

  function renderStageSheet() {
    var row = rep.rows[stageRow];
    if (!row) return;
    var cur = row.stage || '';
    var sug = stageState.last ? stageById(stageState.last) : null;

    var quick = [];
    var selected = stageByText(cur);
    if (selected) quick.push(selected);
    if (sug && (!selected || sug.id !== selected.id)) quick.push(sug);
    Object.keys(stageState.use).sort(function (a, b) { return (num(stageState.use[b])) - (num(stageState.use[a])); }).forEach(function (id) {
      if (quick.length >= 4) return;
      var s = stageById(id);
      if (s && !quick.some(function (q) { return q.id === s.id; })) quick.push(s);
    });
    ['s_plain', 's_side', 's_iron', 's_qc', 's_pack'].forEach(function (id) {
      if (quick.length < 4 && !quick.some(function (q) { return q.id === id; })) quick.push(stageById(id));
    });
    $('#stageQuick').innerHTML = '<div class="st-grp"><h3>Most used</h3><div class="st-grid">' +
      quick.map(function (s) { return stageChip(s, cur); }).join('') + '</div></div>';

    var html = STAGE_GROUPS.filter(function (g) { return g.id !== 'mine'; }).map(function (g) {
      var items = STAGES.filter(function (s) { return s.g === g.id; });
      if (!items.length) return '';
      return '<div class="st-grp"><h3>' + esc(g.en) + '</h3><div class="st-grid">' +
        items.map(function (s) { return stageChip(s, cur); }).join('') + '</div></div>';
    }).join('');

    var mine = allStages().filter(function (s) { return s.custom; });
    if (mine.length) {
      html += '<div class="st-grp"><h3>My stages</h3><div class="st-grid">' +
        mine.map(function (s) {
          if (!stageEdit) return stageChip(s, cur);
          return '<div class="st-row"><button type="button" class="st-chip' + (stageName(s) === cur ? ' on' : '') + '" data-st="' + esc(s.id) + '"><b>' + esc(s.ar) + '</b></button>' +
            '<button type="button" class="st-mini" data-st-ren="' + esc(s.id) + '" aria-label="Rename stage">✎</button>' +
            '<button type="button" class="st-mini" data-st-del="' + esc(s.id) + '" aria-label="Remove stage">✕</button></div>';
        }).join('') + '</div></div>';
    }
    $('#stageGroups').innerHTML = html;
    $('#stageEdit').textContent = stageEdit ? 'Done' : 'Edit my stages';
    $('#stageClear').hidden = !cur;
    $('#stageSub').textContent = rowLabel(row, stageRow);
  }

  function pickStage(id) {
    var s = stageById(id);
    var row = rep.rows[stageRow];
    if (!s || !row) return;
    row.stage = stageName(s);
    stageState.use[id] = num(stageState.use[id]) + 1;
    stageState.last = id;
    saveStages();
    save();
    renderAll();
    var dlg = $('#stageDlg');
    if (dlg.open) dlg.close();
    toast('Stage: ' + stageName(s), { duration: 1700 });
  }

  function startStageForm(mode, id) {
    stageFormMode = mode;
    stageFormId = id || '';
    var inp = $('#stageInput');
    var s = id ? stageById(id) : null;
    inp.value = mode === 'rename' && s ? s.ar : '';
    $('#stageForm').hidden = false;
    setTimeout(function () { inp.focus(); }, 80);
  }

  function commitStageForm() {
    var v = $('#stageInput').value;
    $('#stageForm').hidden = true;
    $('#stageInput').value = '';
    if (stageFormMode === 'rename') renameStage(stageFormId, v);
    else addStage(v);
  }

  function addStage(name) {
    name = String(name || '').trim();
    if (!name) return;
    var existing = stageByText(name);
    if (existing) { pickStage(existing.id); return; }
    var id = 'c' + Date.now().toString(36);
    stageState.custom.push({ id: id, ar: name, en: '' });
    saveStages();
    pickStage(id);
  }

  function renameStage(id, name) {
    name = String(name || '').trim();
    if (!name) return;
    var duplicate = stageByText(name);
    if (duplicate && duplicate.id !== id) { toast('That stage already exists'); return; }
    var old = null;
    stageState.custom.forEach(function (s) { if (s.id === id) { old = s.ar; s.ar = name; } });
    saveStages();
    if (old && old !== name && rep) {
      rep.rows.forEach(function (r) { if (r.stage === old) r.stage = name; });
      save();
    }
    renderAll();
    renderStageSheet();
    toast('Stage renamed', { duration: 1700 });
  }

  function removeStage(id) {
    stageState.custom = stageState.custom.filter(function (s) { return s.id !== id; });
    if (stageState.last === id) stageState.last = '';
    delete stageState.use[id];
    saveStages();
    renderAll();
    renderStageSheet();
    toast('Removed from your stage list', { duration: 2000 });
  }

  function clearStage() {
    var row = rep.rows[stageRow];
    if (!row) return;
    row.stage = '';
    save();
    renderAll();
    var dlg = $('#stageDlg');
    if (dlg.open) dlg.close();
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
    rep.rows.push(blankRow());
    var idx = rep.rows.length - 1;
    openRows = {};
    openRows[idx] = true;
    save();
    renderAll();
    var card = $('#cards .line[data-i="' + idx + '"]');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    openStageSheet(idx);
  }

  /* move one operation above or below its neighbour: the rows keep everything
     they carry (hours, target, operator, stage) and the numbers follow the order */
  function moveRow(i, dir) {
    if (!rep || !rep.rows || i < 0 || i >= rep.rows.length) return;
    var j = i + dir;
    if (j < 0 || j >= rep.rows.length) return;
    var moved = rep.rows.splice(i, 1)[0];
    rep.rows.splice(j, 0, moved);
    openRows = {};
    openRows[j] = true;
    save();
    renderAll();
    toast('Operation ' + (i + 1) + ' moved ' + (dir < 0 ? 'up' : 'down'), { duration: 2200 });
    var card = $('#cards .line[data-i="' + j + '"]');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
  }

  function askDelete(o) {
    return (window.AskDelete ? window.AskDelete(o) : Promise.resolve(window.confirm(o.body || 'تأكيد الحذف؟')));
  }

  function deleteLine(i) {
    if (i < 0 || i >= rep.rows.length) return;
    var row0 = rep.rows[i];
    askDelete({
      body: 'هيتم حذف العملية ' + rowLabel(row0, i) + ' من تقرير يوم ' + (rep.date || '') +
        '، وكل الساعات المسجلة فيها. الحذف مش بيرجع.',
      yes: 'حذف العملية'
    }).then(function (ok) { if (ok) deleteLineNow(i); });
  }

  function deleteLineNow(i) {
    if (i < 0 || i >= rep.rows.length) return;
    openRows = {};
    var removed = rep.rows.splice(i, 1)[0];
    var wasOnly = rep.rows.length === 0;
    if (wasOnly) rep.rows.push(blankRow());
    save();
    renderAll();
    toast(wasOnly ? 'Operation cleared' : 'Operation deleted', {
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
  var hCur = { i: 0, h: '' };

  function hourIndex(h) { return viewHours().indexOf(h); }

  function openHour(i, h) {
    if (!rep.rows[i]) return;
    hCur.i = i;
    hCur.h = h;
    var row = rep.rows[i];
    var arr = row.v && row.v[h];
    $('#hOutput').value = hasEntry(arr) ? String(cellTotal(arr)) : '';
    var rEl = $('#hRemark');
    if (rEl) rEl.value = (row.hr && row.hr[h]) || '';
    $('#hTitle').textContent = hourLabel(h);
    $('#hSub').textContent = rowLabel(row, i);
    var tgt = $('#hTarget');
    if (tgt) tgt.value = row.target || '';
    renderStageStrip();
    updateHourPreview();
    var dlg = $('#hourDlg');
    if (!dlg.open) dlg.showModal();
    setTimeout(function () {
      var first = $('#hOutput');
      if (first) { first.focus(); first.select && first.select(); }
    }, 180);
  }

  function renderStageStrip() {
    var box = $('#stageStrip');
    if (!box) return;
    box.innerHTML = rep.rows.map(function (r, j) {
      var value = r.v && r.v[hCur.h];
      var has = hasEntry(value);
      var n = cellTotal(value);
      var lbl = '#' + (j + 1) + ' ' + (r.stage || r.line || 'Operation');
      return '<button type="button" class="strip-chip' + (j === hCur.i ? ' on' : '') + (has ? ' has' : '') + '" data-jump="' + j + '">' +
        '<b dir="auto">' + esc(lbl) + '</b>' +
        '<small>' + (has ? fmt(n) : (num(r.target) ? 'target ' + fmt(num(r.target)) : '—')) + '</small></button>';
    }).join('');
    var current = box.querySelector('.on');
    if (current) box.scrollLeft = current.offsetLeft - box.offsetLeft;
  }

  function persistHour() {
    var row = rep.rows[hCur.i];
    if (!row || !validOutput()) return false;
    var raw = $('#hOutput').value;
    var old = row.v[hCur.h];
    if (raw === '') delete row.v[hCur.h];
    else if (!hasEntry(old) || Number(raw) !== cellTotal(old)) row.v[hCur.h] = Number(raw);
    /* the remark for this hour is saved with the hour itself, so typing the
       number alone behaves exactly as before and nothing extra has to be pressed */
    var remEl = $('#hRemark');
    if (remEl) {
      var remTxt = String(remEl.value || '').trim();
      if (!row.hr) row.hr = {};
      if (remTxt) row.hr[hCur.h] = remTxt;
      else if (row.hr[hCur.h] != null) delete row.hr[hCur.h];
    }
    save();
    refresh();
    return true;
  }

  function validOutput() {
    var raw = $('#hOutput').value;
    return raw === '' || (/^\d+(?:\.\d+)?$/.test(raw) && Number(raw) <= Number.MAX_SAFE_INTEGER);
  }

  function updateHourPreview() {
    var row = rep.rows[hCur.i];
    var T = totals();
    var input = $('#hOutput');
    var after = T.actual - cellTotal(row.v[hCur.h]) + num(input.value);
    var valid = validOutput();
    $('#hShift').textContent = valid ? fmt(after) : '—';
    var small = $('#hAch');
    small.textContent = valid && T.target ? Math.round(after / T.target * 100) + '% of the day target' : '';
    if (valid && T.target) small.dataset.state = achState(after, T.target);
    else small.removeAttribute('data-state');
    $('#hErr').hidden = valid;
    input.setAttribute('aria-invalid', valid ? 'false' : 'true');
    $('#hSave').disabled = !valid;
    $('#hSaveNext').disabled = !valid;
    $('#hSaveNext').hidden = hCur.i + 1 >= rep.rows.length;
    $('#hClear').disabled = !hasEntry(row.v[hCur.h]) && input.value === '';
  }

  function jumpStage(j) {
    if (j !== hCur.i && persistHour()) openHour(j, hCur.h);
  }

  function saveHour(advance) {
    if (!persistHour()) return;
    var next = hCur.i + 1;
    if (advance === true && rep.rows[next]) { openHour(next, hCur.h); return; }
    $('#hourDlg').close();
    toast('Saved ' + hourLabel(hCur.h), { duration: 1700 });
  }

  function clearHour() {
    var row0 = rep.rows[hCur.i];
    askDelete({
      body: 'هيتم مسح أرقام الساعة ' + hourLabel(hCur.h) + ' من ' + rowLabel(row0, hCur.i) +
        '. مش هترجع، ولو عايزة ترجعيها هتكتبيها من أول وجديد.',
      yes: 'مسح الساعة'
    }).then(function (ok) {
      if (!ok) return;
      $('#hOutput').value = '';
      persistHour();
      updateHourPreview();
      renderStageStrip();
    });
  }

  function stepHour(dir) {
    var hs = viewHours();
    var idx = hourIndex(hCur.h) + dir;
    if (idx >= 0 && idx < hs.length && persistHour()) openHour(hCur.i, hs[idx]);
  }

  /* ---------------- strip / meta ---------------- */
  function onIdentityChange() {
    if (!rep) return;
    var target = key();
    if (target === curKey || target === keyOf(rep)) { save(); renderStrip(); return; }
    var existing = all[target];
    if (existing && existing !== rep && hasContent(existing)) {
      persist(true);
      openReport(target);
      toast('Opened the saved report for this date, hall and style');
      return;
    }
    delete all[curKey];
    rep.hall = ($('#hall').value || '').trim();
    all[target] = rep;
    curKey = target;
    persist(true);
    renderStrip();
    refresh();
  }

  /* ---------------- other people's reports (IE account only) ---------------- */
  /* The IE account sees every record in the same list it already knows, each
     one marked with whose it is. Opening one shows it in the normal view but
     read-only: nothing on another person's record can be changed from here,
     and nothing is written to this phone. */
  var remoteReports = {};
  var readOnly = false;
  var viewingRemote = '';
  var personView = null;

  /* another device changed this account: take its version, keep the open report
     in step, and drop nothing that is still on this phone */
  function applyCloudChange() {
    if (personView || readOnly) return;
    /* reload first: persisting the in-memory copy here would write back a
       record another device has just deleted */
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    var openKey = curKey;
    all = Object.create(null);
    loadAll();
    if (openKey && all[openKey]) { openReport(openKey); }
    else if (openKey) {
      /* the report that was open is gone: it was deleted on another device.
         Move off it, or the next save would write it straight back. */
      var rest = Object.keys(all).filter(function (x) { return hasContent(all[x]); });
      if (rest.length) openReport(rest[0]);
      else startReport(todayISO(), (rep && rep.hall) || 'ALEX - 1');
    } else renderAll();
    renderRepList();
  }

  function refreshRemote() {
    if (personView || !window.Cloud || !window.Cloud.all || !window.Cloud.isAdmin) return Promise.resolve();
    var st = window.Cloud.status ? window.Cloud.status() : null;
    if (!st || !st.signedIn) {
      if (Object.keys(remoteReports).length) { remoteReports = {}; renderRepList(); }
      return Promise.resolve();
    }
    return window.Cloud.isAdmin().then(function (yes) {
      if (!yes) {
        if (Object.keys(remoteReports).length) { remoteReports = {}; renderRepList(); }
        return;
      }
      return window.Cloud.all().then(function (r) {
        if (!r || !r.ok) return;
        var uid = (window.Cloud.status() || {}).uid || '';
        var next = {};
        (r.docs || []).forEach(function (d) {
          if (!d || d.kind !== 'report' || !d.payload) return;
          if (d.owner === uid) return;              /* my own come from this phone */
          /* a report with nothing in it is not counted or listed as a report */
          var rr = d.payload.rows || [], hasData = false;
          for (var i = 0; i < rr.length; i++) {
            var rw = rr[i] || {};
            if ((rw.v && Object.keys(rw.v).length) || String(rw.stage || '').trim() || String(rw.worker || '').trim() || String(rw.wid || '').trim() || String(rw.line || '').trim()) { hasData = true; break; }
          }
          if (!hasData) return;
          /* two people can have the same date, hall and style, so the entry is
             keyed by the record's own document id, never by that trio */
          var id = d.id || (String(d.owner || '') + '__' + String(d.key || ''));
          next[id] = {
            payload: d.payload,
            owner: d.owner,
            person: d.owner === 'CerBGRaod0ZrajqsgAh4MScnElO2' ? 'raga' : (String(d.by || '').trim() || String(d.payload.name || '').trim() || 'someone else')
          };
        });
        remoteReports = next;
        renderRepList();
      });
    }).catch(function () {});
  }

  function applyReadOnly() {
    var old = document.getElementById('roBanner');
    if (!readOnly) {
      if (old) old.remove();
      document.body.classList.remove('ro');
      $$('[data-alex-ro]').forEach(function (el) { el.disabled = false; el.removeAttribute('data-alex-ro'); });
      return;
    }
    document.body.classList.add('ro');
    if (!old) {
      old = document.createElement('div');
      old.id = 'roBanner';
      var main = $('#main');
      if (main && main.parentNode) main.parentNode.insertBefore(old, main);
      else document.body.appendChild(old);
    }
    if (personView) {
      if (!old.querySelector('#backToPeople')) {
        old.innerHTML = '<span><b>Read-only</b> · Viewing <strong>' + esc(viewingRemote) + '</strong></span>' +
          '<span class="person-actions"><button type="button" class="btn" id="personReports">Saved reports</button>' +
          '<button type="button" class="btn" id="personExport">Export</button>' +
          '<button type="button" class="btn" id="backToPeople">Back to people</button></span>';
        old.querySelector('#personExport').addEventListener('click', openExport);
        old.querySelector('#personReports').addEventListener('click', function () { $('#repPick').click(); });
        old.querySelector('#backToPeople').addEventListener('click', leavePerson);
      }
      old.querySelector('#personExport').hidden = !personView.current;
      $('#footNote').textContent = 'Read-only · synced report';
    } else {
      old.innerHTML = '<b>Read-only</b> · ' + esc(viewingRemote || 'someone else') + '’s report.';
    }
    $$('#main input, #main select, #main textarea').forEach(function (el) {
      if (personView && (el.closest('#sheetView') || el.id === 'jumpInput')) return;
      if (!el.disabled) { el.disabled = true; el.setAttribute('data-alex-ro', ''); }
    });
  }

  /* another person's record, in the normal view, locked for reading */
  function openForeign(payload, person) {
    if (!payload) return;
    rep = normalizeReport(JSON.parse(JSON.stringify(payload)));
    readOnly = true;
    viewingRemote = person || '';
    curKey = 'remote:' + (person || 'record');
    openRows = {};
    $('#date').value = rep.date || '';
    $('#hall').value = rep.hall || '';
    $('#dept').value = rep.dept;
    $('#name').value = rep.name || '';
    renderAll();
    applyReadOnly();
  }

  function openRemote(key) {
    var item = (personView ? personView.reports : remoteReports)[key];
    if (!item) return;
    if (personView) personView.current = key;
    if (personView && window.MonthlyTab && window.MonthlyTab.pickPersonReport) window.MonthlyTab.pickPersonReport(item.payload);
    openForeign(item.payload, item.person);
    curKey = 'remote:' + key;
  }

  function enterPerson(person, onBack) {
    if (!person || personView || !window.MonthlyTab || !window.MonthlyTab.beginPerson) return false;
    flush();
    personView = { rep: rep, key: curKey, rows: openRows, compact: compactPref, readOnly: readOnly,
      remote: viewingRemote, meta: !$('#metaPanel').hidden, back: onBack, reports: Object.create(null) };
    (person.reports || []).forEach(function (d) {
      if (d.id && d.payload) personView.reports[d.id] = { payload: d.payload, person: person.name };
    });
    var keys = Object.keys(personView.reports).sort(function (a, b) {
      var x = personView.reports[a].payload, y = personView.reports[b].payload;
      return String(y.date || '').localeCompare(String(x.date || '')) || (Number(y.updated) || 0) - (Number(x.updated) || 0);
    });
    readOnly = false; applyReadOnly();
    document.body.classList.add('view-person');
    $('#repHead').textContent = 'Saved reports · ' + person.name;
    var search = document.createElement('label');
    search.className = 'fld'; search.id = 'personReportFilter';
    search.innerHTML = '<span>Search reports</span><input type="search" dir="auto" placeholder="Date, hall, style or worker" autocomplete="off">';
    $('#repDlg').insertBefore(search, $('#repDlg .sheet-scroll'));
    search.querySelector('input').addEventListener('input', renderRepList);
    readOnly = true;
    viewingRemote = person.name;
    var latest = keys.length ? personView.reports[keys[0]].payload : null;
    window.MonthlyTab.beginPerson(person, latest);
    if (latest) openRemote(keys[0]);
    else {
      var blank = blankReport('', '');
      blank.date = ''; blank.hall = ''; blank.rows = [];
      openForeign(blank, person.name);
    }
    setMetaOpen(false);
    $('#empty').querySelector('p').textContent = latest ? 'No production was entered for this report.' : 'No synced Hourly reports for this person.';
    return true;
  }

  function leavePerson() {
    if (!personView) return;
    var saved = personView;
    if ($('#repDlg').open) $('#repDlg').close();
    personView = null;
    document.body.classList.remove('view-person');
    rep = saved.rep; curKey = saved.key; openRows = saved.rows; compactPref = saved.compact;
    var search = $('#personReportFilter'); if (search) search.remove();
    readOnly = saved.readOnly; viewingRemote = saved.remote;
    var banner = $('#roBanner');
    if (banner) banner.remove();
    applyReadOnly();
    $('#repHead').textContent = 'Saved reports';
    $('#empty').querySelector('p').textContent = 'Choose an hour, then tap an operation to enter its output.';
    $('#hall').value = rep.hall || ''; $('#dept').value = rep.dept || ''; $('#name').value = rep.name || '';
    setMetaOpen(saved.meta);
    window.MonthlyTab.endPerson();
    renderAll();
    if (readOnly) applyReadOnly();
    if (saved.back) saved.back();
  }

  window.AlexAdmin = { openRecord: openForeign, enterPerson: enterPerson, leavePerson: leavePerson };

  /* ---------------- saved reports ---------------- */
  function renderRepList() {
    var entries = [];
    if (!personView) Object.keys(all).forEach(function (k) {
      if (!hasContent(all[k])) return;
      entries.push({ key: k, data: all[k], mine: true });
    });
    var visibleReports = personView ? personView.reports : remoteReports;
    Object.keys(visibleReports).forEach(function (k) {
      var rr = visibleReports[k];
      if (!rr || !rr.payload) return;
      entries.push({ key: k, data: rr.payload, mine: false, person: rr.person });
    });
    entries.sort(function (a, b) {
      var da = a.data.date || '', db = b.data.date || '';
      if (da !== db) return da < db ? 1 : -1;
      var pa = a.mine ? '' : a.person, pb = b.mine ? '' : b.person;
      if (pa !== pb) return pa < pb ? -1 : 1;
      /* the report identity is hall + line + style, so the list keeps one line's
         reports together and never mixes two lines running the same style */
      return (a.data.hall || '').localeCompare(b.data.hall || '') ||
        (a.data.line || '').localeCompare(b.data.line || '', 'en', { numeric: true }) ||
        (a.data.pg || '').localeCompare(b.data.pg || '', 'en', { numeric: true });
    });
    var search = personView && $('#personReportFilter input');
    var words = search ? search.value.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    if (words.length) entries = entries.filter(function (entry) {
      var r = entry.data;
      var fields = [r.date, fmtDate(r.date, true), r.hall, r.line, r.pg, r.dept];
      (r.rows || []).forEach(function (row) { if (row) fields.push(row.line, row.stage, row.worker, row.wid, row.wline, row.pg); });
      var text = fields.join(' ').toLowerCase();
      return words.every(function (w) { return text.indexOf(w) >= 0; });
    });
    if (!entries.length) {
      $('#repList').innerHTML = words.length ? '<p class="rep-empty">No reports match this search.</p>' : personView ? '<p class="rep-empty">No synced reports for this person.</p>' : '<p class="rep-empty">No saved reports yet. Everything you type is saved automatically.</p>';
      return;
    }
    $('#repList').innerHTML = entries.map(function (en) {
      var r = en.data;
      var a = 0, t = 0;
      (r.rows || []).forEach(function (row) { a += rowTotal(row); t += rowTarget(row); });
      var p = t ? Math.round((a / t) * 100) : null;
      var st = t ? achState(a, t) : '';
      var isCur = en.mine ? (en.key === curKey) : (curKey === 'remote:' + en.key);
      return '<div class="rep' + (en.mine ? '' : ' rep-other') + '" data-cur="' + (isCur ? 1 : 0) + '">' +
        '<button type="button" class="rep-main" data-open="' + esc(en.mine ? en.key : 'remote:' + en.key) + '">' +
          (en.mine ? '' : '<span class="rep-who">' + esc(en.person) + '</span>') +
          '<span class="rep-d">' + esc(fmtDate(r.date, true)) + '</span>' +
          '<span class="rep-h">' + esc(r.hall || 'No hall') + (r.line ? ' · Line ' + esc(r.line) : '') + (r.pg ? ' · Style ' + esc(r.pg) : ' · No style') + (r.dept ? ' · ' + esc(r.dept) : '') + '</span>' +
          '<span class="rep-n"><b>' + fmt(a) + '</b><small' + (st ? ' data-state="' + st + '"' : '') + '>' + (p === null ? 'no target' : p + '%') + '</small></span>' +
        '</button>' +
        (en.mine
          ? '<button type="button" class="rep-del" data-rdel="' + esc(en.key) + '" aria-label="Delete report">' +
            '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
            '</button>'
          : '<span class="rep-ro">read-only</span>') +
        '</div>';
    }).join('');
  }

  function deleteReport(k) {
    if (personView) return;
    var r0 = all[k];
    if (!r0) return;
    askDelete({
      body: 'هيتم حذف تقرير يوم ' + (r0.date || k) + ' بالكامل، بكل العمليات والساعات اللي فيه. الحذف مش بيرجع.',
      yes: 'حذف التقرير'
    }).then(function (ok) { if (ok) deleteReportNow(k); });
  }

  function deleteReportNow(k) {
    if (personView) return;
    var r = all[k];
    if (!r) return;
    /* one report can be kept under more than one key: the plain one and copies
       numbered #2, #3 when two different reports met. They all show the same
       day, line and style in the list, so a delete that takes only the one she
       tapped leaves the others looking exactly like the report coming back.
       Every copy goes, and each one's account record with it. */
    var base = String(k).split('#')[0];
    var keys = Object.keys(all).filter(function (x) { return x === base || x.indexOf(base + '#') === 0; });
    if (keys.indexOf(k) < 0) keys.push(k);
    keys.forEach(function (x) {
      var rec = all[x];
      if (!rec) return;
      /* what this phone knew about the record, kept before the local copy goes:
         the account copy must be deleted too, or the next sync brings it back */
      var known = { had: true, updated: Number(rec.updated) || 0 };
      delete all[x];
      try { if (window.Cloud && window.Cloud.forget) window.Cloud.forget('report', x, known); } catch (e) {}
    });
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
    var owner = readOnly ? String(viewingRemote || '').trim() : '';
    var savedName = String(rep.name || '').trim();
    return {
      date: rep.date,
      hall: rep.hall,
      dept: rep.dept,
      pg: rep.pg,
      name: owner ? owner + (savedName && savedName.toLowerCase() !== owner.toLowerCase() ? ' · ' + savedName : '') : rep.name,
      exportOwner: owner,
      dateLabel: fmtDate(rep.date, true),
      hours: viewHours(),
      labels: labelsMap(false),
      shortLabels: labelsMap(true),
      breakIndex: curWin().breakAfter,
      breakLabel: curWin().label,
      breakFrom: curWin().from,
      breakTo: curWin().to,
      winCount: winHours().length,
      rows: rep.rows.map(function (r, i) {
        var cells = {};
        viewHours().forEach(function (h) {
          var a = r.v && r.v[h];
          cells[h] = hasEntry(a) ? { total: cellTotal(a) } : null;
        });
        return {
          no: i + 1,
          line: r.line,
          pg: rep.pg || r.pg,
          stage: r.stage,
          op: opLabel(r.stage, r.line),
          worker: r.worker,
          target: num(r.target),
          cells: cells,
          rem: r.hr || {},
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

  function fileName(ext, snap) {
    var date = (snap.date || todayISO()).replace(/[^\d-]/g, '');
    var hall = (snap.hall || 'report').replace(/[^\w\u0600-\u06FF-]+/g, '_').replace(/^_+|_+$/g, '') || 'report';
    var pg = String(snap.pg || '').replace(/[^\w\u0600-\u06FF-]+/g, '_');
    var person = (snap.exportOwner || '').replace(/[^\w.\u0600-\u06FF-]+/g, '_').replace(/^[._]+|[._]+$/g, '').slice(0, 65);
    return 'Alex_' + (person ? person + '_' : '') + date + '_' + hall + (pg ? '_PG_' + pg : '') + (ext ? '.' + ext : '');
  }

  function openExport() {
    if (personView && (!personView.current || document.body.getAttribute('data-tab') !== 'hourly')) return;
    var title = $('#expDlg h2');
    if (title) title.textContent = readOnly && viewingRemote ? 'Export report · ' + viewingRemote : 'Export';
    $('#expDlg').showModal();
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
  function operationName(r) { return '#' + r.no + (r.line ? ' ' + r.line : ''); }

  /* the paper shows the operation number on its own: the line is written once
     in the header. A row's own operation name only rides along when it says
     something the stage does not, so nothing typed is lost. */
  function opLabel(stage, line) {
    var s = String(stage == null ? '' : stage).trim();
    var l = String(line == null ? '' : line).trim();
    if (l && l.toLowerCase() !== s.toLowerCase()) return s ? s + ' \u00b7 ' + l : l;
    return s || l;
  }

  function csvText(snap) {
    var rows = [];
    var cell = function (v) {
      var str = String(v == null ? '' : v);
      if (typeof v === 'string' && (/^[\s]*[=+@-]/.test(str) || /^[\t\r\n]/.test(str))) str = "'" + str;
      return '"' + str.replace(/"/g, '""') + '"';
    };
    var push = function (a) { rows.push(a); };

    push(['ALEX APPARELS', 'Hourly Production Report']);
    push(['Date', snap.dateLabel, 'Hall', snap.hall || '']);
    push(['Break', snap.breakLabel]);
    if (snap.hours.length > snap.winCount) push(['* Kept entries outside the selected schedule are included in actual output.']);
    push(['Department', snap.dept || '', 'Style', snap.pg || '', 'Name', snap.name || '']);
    push(['Actual output', snap.totals.actual, 'Day target', snap.totals.target,
      'Efficiency', snap.totals.attain == null ? 'no target' : Math.round(snap.totals.attain * 100) + '%']);
    push([]);
    push(['Operation no', 'Operation', 'Operator', 'Target / hour'].concat(
      snap.hours.map(function (h) { return snap.labels[h]; }),
      ['Total', 'Target total', 'Efficiency %']));
    snap.rows.forEach(function (r) {
      push(['#' + r.no, r.op, r.worker, r.target || ''].concat(
        snap.hours.map(function (h) { return r.cells[h] ? r.cells[h].total : ''; }),
        [r.total, r.targetTotal || '', r.attain == null ? '' : Math.round(r.attain * 100)]
      ));
    });
    push(['TOTAL', '', '', ''].concat(
      snap.hours.map(function (h) { return snap.totals.perHour[h]; }),
      [snap.totals.actual, snap.totals.target || '', snap.totals.attain == null ? '' : Math.round(snap.totals.attain * 100)]
    ));
    push([]);
    push(['Operation summary']);
    push(['Operation', 'Total', 'Target', 'Efficiency %']);
    snap.rows.forEach(function (r) {
      push([operationName(r), r.total, r.targetTotal || '', r.attain == null ? '' : Math.round(r.attain * 100)]);
    });

    return '\uFEFF' + rows.map(function (a) { return a.map(cell).join(','); }).join('\r\n');
  }

  function exportCSV(snap) {
    if (saveBlob(new Blob([csvText(snap)], { type: 'text/csv;charset=utf-8' }), fileName('csv', snap))) {
      toast('CSV saved to your downloads');
    }
  }

  /* ---------------- print ---------------- */
  var printSnapshot = null;
  function preparePrint(snap) {
    if (!snap || !snap.rows) snap = printSnapshot || snapshot();
    $('#phMeta').innerHTML = [
      ['Department', snap.dept], ['Style', snap.pg], ['Hall', snap.hall], ['Name', snap.name], ['Date', snap.dateLabel]
    ].map(function (x) { return '<div><i>' + x[0] + '</i><b dir="auto">' + esc(x[1]) + '</b></div>'; }).join('');
    var headers = ['Operation no', 'Worker name', 'Operation', 'Target / hour'];
    snap.hours.forEach(function (h, i) {
      if (i === snap.breakIndex) headers.push('Break<br>' + esc(snap.breakLabel));
      headers.push(esc(snap.labels[h]));
    });
    headers.push('Total');
    var widths = [8, 20, 13, 7];
    snap.hours.forEach(function (h, i) { if (i === snap.breakIndex) widths.push(6); widths.push(5); });
    widths.push(7);
    var totalWidth = widths.reduce(function (sum, w) { return sum + w; }, 0);
    var html = '<table class="paper-grid"><colgroup>' + widths.map(function (w) { return '<col style="width:' + (w * 100 / totalWidth) + '%">'; }).join('') + '</colgroup>' +
      '<thead><tr>' + headers.map(function (h) { return '<th scope="col">' + h + '</th>'; }).join('') + '</tr></thead><tbody>';
    function td(value) { return '<td dir="auto">' + esc(value) + '</td>'; }
    /* an hour's own remark is printed as a small number in the hour's cell and
       spelled out under the table, so a column never has to grow for it */
    var remList = [];
    function remRef(row, h) {
      var t = row.rem && row.rem[h] ? String(row.rem[h]).trim() : '';
      if (!t) return '';
      remList.push({ n: remList.length + 1, row: row, h: h, text: t });
      return '<sup class="pr-ref">' + remList.length + '</sup>';
    }
    snap.rows.forEach(function (r) {
      html += '<tr>' + td('#' + r.no) + td(r.worker) + td(r.op) + td(r.target || '');
      snap.hours.forEach(function (h, i) {
        if (i === snap.breakIndex) html += '<td class="paper-break"></td>';
        html += '<td dir="auto">' + (r.cells[h] ? fmt(r.cells[h].total) : '') + remRef(r, h) + '</td>';
      });
      /* an hour kept outside the printed schedule still shows its remark */
      Object.keys(r.rem || {}).forEach(function (h) {
        if (snap.hours.indexOf(h) === -1) remRef(r, h);
      });
      html += td(fmt(r.total)) + '</tr>';
    });
    $('#paperTable').innerHTML = html + '</tbody></table>';
    var remBox = document.getElementById('paperRemarks');
    if (remBox) {
      if (!remList.length) { remBox.innerHTML = ''; remBox.hidden = true; }
      else {
        remBox.hidden = false;
        remBox.innerHTML = '<b class="pr-h">Hour remarks</b><ul class="pr-list">' + remList.map(function (x) {
          return '<li><b>' + x.n + '</b><span>#' + x.row.no + ' \u00b7 ' + esc((snap.labels && snap.labels[x.h]) || hourLabel(x.h)) + ' \u00b7 ' + esc(x.row.worker || 'no name') + '</span><em dir="auto">' + esc(x.text) + '</em></li>';
        }).join('') + '</ul>';
      }
    }

    $('#printNote').textContent = (snap.hours.length > snap.winCount ? '* Kept entries outside the selected schedule are included in actual output. ' : '') + 'Generated ' + new Date().toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    }) + ' · Alex Apparels hourly production report';
  }

  function doPrint(snap) {
    if (!snap || !snap.rows) snap = snapshot();
    var oldTitle = document.title;
    printSnapshot = snap;
    preparePrint(snap);
    if (snap.exportOwner) document.title = fileName('', snap);
    setTimeout(function () {
      try { window.print(); } finally { printSnapshot = null; document.title = oldTitle; }
    }, 60);
  }

  /* ---------------- exports ---------------- */
  function exportXLSX(snap) {
    try {
      var bytes = window.XLSXBuilder.build(snap);
      if (saveBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName('xlsx', snap))) {
        toast('Excel saved \u00b7 if it opens read-only, tap Edit a Copy once', { duration: 7000 });
      }
    } catch (e) {
      toast('Excel export failed: ' + e.message, { duration: 6000 });
    }
  }

  function exportPDF(snap) {
    toast('Building the PDF…', { duration: 90000 });
    window.PDFBuilder.build(snap).then(function (bytes) {
      hideToast();
      if (saveBlob(new Blob([bytes], { type: 'application/pdf' }), fileName('pdf', snap))) {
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
    document.addEventListener('click', function (e) {
      /* an admin reading someone's record cannot change it. Taking a PDF or an
         Excel of the worker sheet only reads it, so those two are let through. */
      if (!personView || !e.target.closest || !e.target.closest('#btnAdd,#btnExport,#btnPrint,#pgSwitch button,[data-stage],[data-brk],.hr[data-h],[data-del],[data-mv],#sheetAddWorker,#sheetDelWorker,#sheetPullBtn,#sheetPrintBtn,#repNew,#repDup,#dupGo,[data-rdel],#ieViewBtn')) return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    $('#stripToggle').addEventListener('click', function () {
      setMetaOpen($('#metaPanel').hidden);
    });

    $('#pgSwitch').addEventListener('submit', function (e) { e.preventDefault(); openByDateAndPg($('#date').value, $('#pg').value); });
    var carryBtn = $('#carryClear');
    if (carryBtn) carryBtn.addEventListener('click', clearCarried);
    document.addEventListener('alex-tab-change', renderStrip);
    ['dept', 'name'].forEach(function (id) {
      $('#' + id).addEventListener('input', function () {
        save();
        renderStrip();
      });
    });
    $('#hall').addEventListener('change', onIdentityChange);
    document.addEventListener('alex-cloud-change', applyCloudChange);
    $('#line').addEventListener('input', refreshEntryOptions);

    $('#btnAdd').addEventListener('click', addLine);
    $('#btnPrint').addEventListener('click', doPrint);
    $('#btnExport').addEventListener('click', openExport);
    $('#expClose').addEventListener('click', function () { $('#expDlg').close(); });

    $('#expDlg').addEventListener('click', function (e) {
      var opt = e.target.closest('.opt');
      if (!opt) return;
      var kind = opt.dataset.exp;
      var snap = snapshot();
      $('#expDlg').close();
      setTimeout(function () {
        if (kind === 'xlsx') exportXLSX(snap);
        else if (kind === 'pdf') exportPDF(snap);
        else if (kind === 'csv') exportCSV(snap);
        else if (kind === 'print') doPrint(snap);
      }, 80);
    });

    /* fill the name, the line and the position from the manpower list, but only
       into fields she has not typed herself */
    function fillFromManpower(i, row, mp, force) {
      /* the stage is hers to fill: never taken from the manpower list */
      row.pos = String(mp.stage || '').trim();
      row.grade = String(mp.grade || '').trim();
      paintSub(i, row);
      [['worker', mp.name], ['wline', mp.line]].forEach(function (pr) {
        var field = pr[0], val = String(pr[1] || '').trim();
        if (!val) return;
        var els = $$('input[data-f="' + field + '"][data-i="' + i + '"]');
        var wasAuto = els.some(function (el2) { return el2.dataset.auto === '1'; });
        if (!force && String(row[field] || '').trim() && !wasAuto) return;
        row[field] = val;
        els.forEach(function (el2) { el2.value = val; el2.dataset.auto = '1'; });
        if (field === 'stage') {
          $$('.stage-btn[data-stage="' + i + '"]').forEach(function (b) {
            b.textContent = val;
            b.classList.remove('is-empty');
            b.setAttribute('title', val);
          });
        }
      });
    }

    /* line fields */
    document.addEventListener('input', function (e) {
      var el = e.target;
      if (personView || !el || !el.dataset || !el.dataset.f || !rep) return;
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
      /* an ID typed in a row fills the operator name from the manpower list,
         but a name she typed herself is never replaced */
      if (f === 'worker' || f === 'wline' || f === 'stage') {
        $$('input[data-f="' + f + '"][data-i="' + i + '"]').forEach(function (el2) { delete el2.dataset.auto; });
      } else if (f === 'wid') {
        var mp = window.Manpower && window.Manpower.info ? window.Manpower.info(v) : null;
        /* editing the ID on a row that already has a name re-reads the list at
           once, so the name and line follow the new ID */
        var prevWid = row.__lastWid == null ? '' : String(row.__lastWid);
        var idChanged = String(v) !== prevWid;
        row.__lastWid = String(v);
        if (mp) fillFromManpower(i, row, mp, idChanged);
      }
      refresh();
      save();
    });

    /* compact rows, jump */
    $('#viewToggle').addEventListener('click', function () { setCompact(!wantCompact()); });
    $('#entryHour').addEventListener('change', function () { if (this.value) openHour(0, this.value); this.selectedIndex = 0; });
    $('#jumpGo').addEventListener('click', function () { jumpTo($('#jumpInput').value); });
    $('#jumpInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); jumpTo(this.value); this.blur(); }
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest) return;
      var t = e.target.closest('[data-toggle]');
      if (!t) return;
      if (e.target.closest('input, .stage-btn, [data-del], [data-mv]')) return;
      var i = +t.getAttribute('data-toggle');
      var wasOpen = openRows[i];
      openRows = {};
      openRows[i] = !wasOpen;
      renderCards();
      var toggle = $('[data-toggle="' + i + '"]');
      if (toggle) toggle.focus({ preventScroll: true });
    });

    /* stage picker + break window */
    document.addEventListener('click', function (e) {
      if (!e.target.closest) return;
      var sb = e.target.closest('[data-stage]');
      if (sb) { openStageSheet(+sb.dataset.stage); return; }
      var bb = e.target.closest('[data-brk]');
      if (bb) { setBreak(bb.dataset.brk); return; }
    });

    /* hour cells + delete */
    document.addEventListener('click', function (e) {
      var hr = e.target.closest && e.target.closest('.hr[data-h]');
      if (hr) { openHour(+hr.dataset.i, hr.dataset.h); return; }
      var del = e.target.closest && e.target.closest('[data-del]');
      if (del) { deleteLine(+del.dataset.del); return; }
      var mv = e.target.closest && e.target.closest('[data-mv]');
      if (mv) { moveRow(+mv.dataset.mv, +mv.dataset.dir); return; }
    });

    /* stage sheet */
    $('#stageClose').addEventListener('click', function () { $('#stageDlg').close(); });
    $('#stageDlg').addEventListener('click', function (e) {
      if (!e.target.closest) return;
      var ren = e.target.closest('[data-st-ren]');
      if (ren) { startStageForm('rename', ren.getAttribute('data-st-ren')); return; }
      var del = e.target.closest('[data-st-del]');
      if (del) { removeStage(del.getAttribute('data-st-del')); return; }
      var chip = e.target.closest('[data-st]');
      if (chip) { pickStage(chip.getAttribute('data-st')); return; }
    });
    $('#stageAdd').addEventListener('click', function () { startStageForm('add'); });
    $('#stageEdit').addEventListener('click', function () { stageEdit = !stageEdit; renderStageSheet(); });
    $('#stageSave').addEventListener('click', commitStageForm);
    $('#stageInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commitStageForm(); }
    });
    $('#stageClear').addEventListener('click', clearStage);

    /* hour dialog */
    $('#stageStrip').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-jump]');
      if (b) jumpStage(+b.dataset.jump);
    });

    $('#hTarget').addEventListener('input', function () {
      var row = rep.rows[hCur.i];
      if (!row) return;
      var v = digits(this.value).replace(/\./g, '');
      if (v !== this.value) this.value = v;
      row.target = v;
      $$('input[data-f="target"][data-i="' + hCur.i + '"]').forEach(function (el) {
        if (el !== document.activeElement) el.value = v;
      });
      save();
      refresh();
      renderStageStrip();
      updateHourPreview();
    });

    $('#hOutput').addEventListener('input', function () {
      // Convert Arabic numerals without silently rewriting punctuation or signs.
      this.value = this.value.replace(/[٠-٩]/g, function (d) { return d.charCodeAt(0) - 1632; })
        .replace(/[۰-۹]/g, function (d) { return d.charCodeAt(0) - 1776; }).replace(/٫/g, '.');
      updateHourPreview();
    });
    $('#hOutput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); saveHour(hCur.i + 1 < rep.rows.length); }
    });
    /* the remark box is reached with Tab or a tap; Enter in it saves the hour */
    if ($('#hRemark')) $('#hRemark').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); saveHour(false); }
    });

    $('#hSave').addEventListener('click', saveHour);
    $('#hSaveNext').addEventListener('click', function () { saveHour(true); });
    $('#hClear').addEventListener('click', clearHour);
    $('#hCancel').addEventListener('click', function () { $('#hourDlg').close(); });
    $('#hPrev').addEventListener('click', function () { stepHour(-1); });
    $('#hNext').addEventListener('click', function () { stepHour(1); });

    /* reports */
    $('#repPick').addEventListener('click', function () {
      renderRepList();
      refreshRemote();
      $('#dupPanel').hidden = true;
      $('#repDlg').showModal();
    });
    $('#repClose').addEventListener('click', function () { $('#repDlg').close(); });
    $('#repList').addEventListener('click', function (e) {
      var open = e.target.closest('[data-open]');
      if (open) {
        var k = open.dataset.open || '';
        if (k.indexOf('remote:') === 0) {
          openRemote(k.slice(7));
          $('#repDlg').close();
          toast('Reading ' + (viewingRemote || 'someone else') + '’s report · read-only', { duration: 2600 });
          return;
        }
        openReport(k);
        $('#repDlg').close();
        toast('Opened ' + fmtDate(rep.date) + ' · ' + (rep.hall || 'no hall'), { duration: 2200 });
        return;
      }
      var del = e.target.closest('[data-rdel]');
      if (del) deleteReport(del.dataset.rdel);
    });

    $('#repNew').addEventListener('click', function () {
      if (personView) return;
      var d = todayISO();
      var h = (rep.hall || '').trim() || 'ALEX - 1';
      var k = reportKey(d, h, '');
      if (all[k] && hasContent(all[k])) {
        openReport(k);
        toast('Opened today’s report without a style');
      } else {
        startReport(d, h);
        toast('Started a new report for today');
      }
      $('#repDlg').close();
      setMetaOpen(!hasContent(rep));
    });

    $('#repDup').addEventListener('click', function () {
      if (personView) return;
      var panel = $('#dupPanel');
      if (panel.hidden) {
        $('#dupDate').value = rep.date || todayISO();
        $('#dupHall').value = rep.hall || '';
        $('#dupPg').value = rep.pg;
        panel.hidden = false;
        $('#dupDate').focus();
      } else {
        panel.hidden = true;
      }
    });

    $('#dupGo').addEventListener('click', function () {
      if (personView) return;
      var d = $('#dupDate').value || todayISO();
      var h = ($('#dupHall').value || '').trim();
      if (!h) { $('#dupHall').focus(); return; }
      var pg = $('#dupPg').value.trim();
      var k = reportKey(d, h, pg);
      if (all[k] && hasContent(all[k])) { toast('A report already exists for that date, hall and style', { duration: 5000 }); return; }
      var copy = JSON.parse(JSON.stringify(rep));
      copy.date = d;
      copy.hall = h;
      if (pg !== copy.pg) copy.rows.forEach(function (r) { r.pg = ''; });
      copy.pg = pg;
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
    loadStages();
    loadView();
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
    try { var lastKey = localStorage.getItem('alexCurrentReport_v1'); if (lastKey && all[lastKey]) pick = lastKey; } catch (e) {}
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
      /* GitHub Pages serves sw.js with max-age=600, so a normal reload can keep
         an old worker (and its cached build) for up to ten minutes. updateViaCache
         'none' always checks the worker on the network, and when a new worker
         takes over the page reloads once so the fresh build is what you see. */
      var swapped = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (swapped) return;
        swapped = true;
        try { location.reload(); } catch (e) {}
      });
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(function (reg) {
          var warm = function () {
            var sw = reg.active || navigator.serviceWorker.controller;
            if (sw) sw.postMessage('warm');
          };
          if (navigator.serviceWorker.ready) navigator.serviceWorker.ready.then(warm).catch(function () {});
          setTimeout(warm, 4000);
          reg.update().catch(function () {});
          document.addEventListener('visibilitychange', function () {
            if (!document.hidden) reg.update().catch(function () {});
          });
        }).catch(function () {});
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* the IE account's list of everyone's records: fill it once the account is
     known, and refresh it when the tab is brought back */
  setTimeout(function () { try { refreshRemote(); } catch (e) {} }, 2500);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { try { refreshRemote(); } catch (e) {} }
  });
})();
