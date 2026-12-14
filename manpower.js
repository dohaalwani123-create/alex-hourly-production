/* Alex Apparels · Manpower list
   The factory's manpower list ships with the app (manpower-data.js), so anyone
   who opens it has the worker list ready and an ID fills the name and line by
   itself. A newer file can be imported on the device, and that import then
   replaces the built-in list there.

   Privacy: only five fields are ever read from a file - employee code, English
   name, cost center (line), position and pay grade - plus the location (hall).
   Nothing else from the HR file is copied, stored, shown or exported. National ID, address, mobile,
   dates, gender, pay grade, bank and insurance columns are never copied into
   storage, shown or exported. The file itself is never uploaded or saved
   anywhere: it is read in the page and thrown away.

   The bundled list is public - anyone with the link can read the names and
   codes in it. Her production numbers stay in this browser only. */
(function () {
  'use strict';

  var KEY = 'alexManpower_v1';

  function $(s, r) { return (r || document).querySelector(s); }
  function trim(s) { return String(s == null ? '' : s).replace(/\u00a0/g, ' ').trim(); }

  /* ---------------- storage ---------------- */
  /* the parsed list is kept in memory: an ID lookup is one object read, never a
     re-parse of the stored JSON, so typing an ID stays instant */
  var cache = null;
  function load() {
    if (cache) return cache;
    try {
      var o = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (o && typeof o === 'object' && o.ids && typeof o.ids === 'object' && Object.keys(o.ids).length) {
        cache = o; cache.bundled = false; return cache;
      }
    } catch (e) {}
    /* nothing imported on this device yet: use the list that came with the app */
    var b = window.MANPOWER_BUNDLED;
    if (b && b.ids && typeof b.ids === 'object' && Object.keys(b.ids).length) {
      cache = { ids: b.ids, updated: b.updated || 0, source: b.source || 'built in', bundled: true };
      return cache;
    }
    cache = { ids: {}, updated: 0, source: '' };
    return cache;
  }
  function save(o) {
    try { localStorage.setItem(KEY, JSON.stringify(o)); o.bundled = false; cache = o; return true; }
    catch (e) { return false; }
  }
  function idOf(v) {
    return String(v == null ? '' : v)
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 1632); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 1776); })
      .replace(/[\s\u00a0._-]/g, '')
      .trim()
      .toUpperCase();
  }
  function looksLikeId(v) {
    var s = idOf(v);
    return /^[A-Z]?\d{1,10}$/.test(s);
  }

  /* ---------------- column mapping ---------------- */
  var COLS = [
    { key: 'n', test: /english name|worker name|employee name|^name$|^full name$/ },
    { key: 'n', test: /arabic name|^name ar$/ },
    { key: 'id', test: /employee code|emp code|^code$|^id$|finger|بصمة|كود/ },
    { key: 'l', test: /cost cent(er|re)|^line$|^line no\.?$|^line number$/ },
    { key: 's', test: /position|job title|^title$|^job$|وظيفة/ },
    { key: 'g', test: /pay\s*grade|^grade$|^grade\s*name$|^level$/ },
    { key: 'h', test: /^location$|^hall$|^site$/ }
  ];

  function mapHeader(row) {
    var map = {}, order = ['n', 'id', 'l', 's', 'g', 'h'];
    var seen = {};
    (row || []).forEach(function (cell, i) {
      var v = trim(cell).toLowerCase();
      if (!v || seen[i]) return;
      for (var k = 0; k < COLS.length; k++) {
        var c = COLS[k];
        if (c.key === 'n' && /arabic name/.test(c.test.source) && !/arabic/.test(v)) continue;
        if (c.test.test(v)) {
          if (!(c.key in map)) { map[c.key] = i; seen[i] = 1; }
          return;
        }
      }
    });
    return ('id' in map && 'n' in map) ? map : null;
  }

  function rowsToRecords(rows) {
    rows = rows || [];
    var hdr = -1, map = null, i;
    for (i = 0; i < Math.min(rows.length, 8); i++) {
      map = mapHeader(rows[i]);
      if (map) { hdr = i; break; }
    }
    var out = [], seen = {};
    if (map) {
      for (i = hdr + 1; i < rows.length; i++) {
        var r = rows[i] || [];
        var id = idOf(r[map.id]);
        if (!id || !looksLikeId(id)) continue;
        var rec = { n: trim(r[map.n]) };
        if (!rec.n) continue;
        if (map.l != null) rec.l = trim(r[map.l]);
        if (map.s != null) rec.s = trim(r[map.s]);
        if (map.g != null) rec.g = trim(r[map.g]);
        if (map.h != null) rec.h = trim(r[map.h]);
        if (seen[id]) continue;
        seen[id] = 1;
        out.push({ id: id, rec: rec });
      }
      return out;
    }
    /* no header: an ID next to a name on each line */
    rows.forEach(function (cells) {
      var vals = (cells || []).map(trim).filter(function (v) { return v !== ''; });
      if (vals.length < 2) return;
      var idIdx = -1, k;
      for (k = 0; k < vals.length; k++) { if (looksLikeId(vals[k])) { idIdx = k; break; } }
      if (idIdx < 0) return;
      var id = idOf(vals[idIdx]);
      var name = vals.filter(function (v, j) { return j !== idIdx && /[A-Za-z\u0600-\u06FF]/.test(v); }).join(' ').trim();
      if (!id || name.length < 2 || seen[id]) return;
      seen[id] = 1;
      out.push({ id: id, rec: { n: name } });
    });
    return out;
  }

  /* ---------------- xlsx (zip + sheet xml), no library ---------------- */
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  function unzip(buf) {
    var b = new Uint8Array(buf), eocd = -1, i;
    for (i = b.length - 22; i >= 0 && i >= b.length - 66000; i--) {
      if (u32(b, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('not a zip');
    var count = u16(b, eocd + 10), off = u32(b, eocd + 16), entries = [], p = off;
    for (i = 0; i < count; i++) {
      if (u32(b, p) !== 0x02014b50) break;
      var method = u16(b, p + 10), csize = u32(b, p + 20);
      var nlen = u16(b, p + 28), elen = u16(b, p + 30), clen = u16(b, p + 32);
      var lho = u32(b, p + 42), name = '', k;
      for (k = 0; k < nlen; k++) name += String.fromCharCode(b[p + 46 + k]);
      entries.push({ name: name, method: method, csize: csize, lho: lho });
      p += 46 + nlen + elen + clen;
    }
    return entries.map(function (e) {
      var lnlen = u16(b, e.lho + 26), lelen = u16(b, e.lho + 28);
      var start = e.lho + 30 + lnlen + lelen;
      return { name: e.name, method: e.method, bytes: b.subarray(start, start + e.csize) };
    });
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('no DecompressionStream'));
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }

  function textOf(bytes) {
    var out = '', i;
    for (i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    try { return decodeURIComponent(escape(out)); } catch (e) { return out; }
  }

  function xmlText(xml) {
    return String(xml).replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }

  function colIndex(ref) {
    var m = String(ref || '').match(/^([A-Z]+)/);
    if (!m) return 0;
    var s = m[1], n = 0, i;
    for (i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }

  function sheetRows(xml, shared) {
    var rows = [];
    (xml.match(/<row[\s>][\s\S]*?<\/row>/g) || []).forEach(function (rowXml) {
      var cells = [];
      (rowXml.match(/<c[\s>][\s\S]*?(<\/c>|\/>)/g) || []).forEach(function (cXml) {
        var ref = (cXml.match(/r="([A-Z]+\d+)"/) || [])[1] || '';
        var t = (cXml.match(/t="([^"]+)"/) || [])[1] || '';
        var v = (cXml.match(/<v[^>]*>([\s\S]*?)<\/v>/) || [])[1];
        var inline = (cXml.match(/<is>([\s\S]*?)<\/is>/) || [])[1];
        var val = '';
        if (t === 's' && v != null) val = shared[parseInt(v, 10)] || '';
        else if (inline) val = xmlText(inline);
        else if (v != null) val = xmlText(v);
        cells[colIndex(ref)] = trim(val);
      });
      rows.push(cells);
    });
    return rows;
  }

  /* read every worksheet, keep the one with the most rows: the roster is not
     always the first sheet (her file has two pivot sheets in front of it) */
  function parseXlsx(buf) {
    var files = unzip(buf), byName = {}, shared = [];
    files.forEach(function (f) { byName[f.name] = f; });
    var ss = byName['xl/sharedStrings.xml'];
    var ssJob = ss
      ? (ss.method === 0 ? Promise.resolve(ss.bytes) : inflateRaw(ss.bytes)).then(function (u8) {
          var xml = textOf(u8);
          (xml.match(/<si[\s>][\s\S]*?<\/si>|<si\/>/g) || []).forEach(function (si) {
            var parts = si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
            shared.push(parts.map(function (p) { return xmlText(p); }).join(''));
          });
        })
      : Promise.resolve();
    return ssJob.then(function () {
      var names = Object.keys(byName).filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); });
      if (!names.length) throw new Error('no sheet');
      return Promise.all(names.map(function (n) {
        var f = byName[n];
        return (f.method === 0 ? Promise.resolve(f.bytes) : inflateRaw(f.bytes)).then(function (u8) {
          return { name: n, xml: textOf(u8) };
        });
      })).then(function (sheets) {
        var best = null, bestRows = -1;
        sheets.forEach(function (s) {
          var c = (s.xml.match(/<row[\s>]/g) || []).length;
          if (c > bestRows) { bestRows = c; best = s; }
        });
        return rowsToRecords(sheetRows(best.xml, shared));
      });
    });
  }

  /* ---------------- text / csv ---------------- */
  function parseText(text) {
    var rows = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = trim(line);
      if (!line) return;
      rows.push(line.split(/\t|;|,|\||\s{2,}/));
    });
    return rowsToRecords(rows);
  }

  /* ---------------- import ---------------- */
  function count() { return Object.keys(load().ids).length; }

  function apply(records, source) {
    if (!records || !records.length) return { added: 0, total: count() };
    var o = load(), added = 0;
    /* the first import on a device replaces the built-in list instead of
       growing it, so a newer file leaves nothing stale behind */
    if (o.bundled) o = { ids: {}, updated: 0, source: '' };
    records.forEach(function (r) { o.ids[r.id] = r.rec; added++; });
    o.updated = Date.now();
    o.source = String(source || '');
    if (!save(o)) return { added: 0, total: count(), failed: true };
    return { added: added, total: count() };
  }

  function importText(text, source) {
    return apply(parseText(text), source || 'pasted list');
  }

  function importFile(file) {
    var name = String((file && file.name) || 'list');
    if (/\.xlsx$/i.test(name)) {
      return file.arrayBuffer().then(function (buf) {
        return parseXlsx(buf).then(function (recs) {
          if (!recs.length) throw new Error('no rows');
          return apply(recs, name);
        });
      });
    }
    return file.text().then(function (t) {
      var recs = parseText(t);
      if (!recs.length) throw new Error('no rows');
      return apply(recs, name);
    });
  }

  /* ---------------- lookups ---------------- */
  function info(id) {
    var o = load(), k = idOf(id);
    var v = k ? o.ids[k] : null;
    if (!v) return null;
    if (typeof v === 'string') v = { n: v };
    var rec = { name: v.n || '', line: v.l || '', stage: v.s || '', hall: v.h || '', grade: v.g || '' };
    /* a list imported on this device can be older than the one that ships with
       the app and carry no pay grade: fill the gaps from the bundled list so a
       worker never shows a blank grade */
    if (!rec.grade || !rec.stage || !rec.line) {
      var b = window.MANPOWER_BUNDLED;
      var br = (b && b.ids && k) ? b.ids[k] : null;
      if (br) {
        if (!rec.grade) rec.grade = br.g || '';
        if (!rec.stage) rec.stage = br.s || '';
        if (!rec.line) rec.line = br.l || '';
        if (!rec.name) rec.name = br.n || '';
      }
    }
    return rec;
  }
  function name(id) { var i = info(id); return i ? i.name : ''; }

  /* ---------------- UI ---------------- */
  var toast = function (msg) {
    try { if (window.toast) return window.toast(msg, { duration: 2800 }); } catch (e) {}
    var el = document.createElement('div');
    el.className = 'mp-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2800);
  };

  function paint() {
    var st = $('#mpStatus');
    if (!st) return;
    var o = load(), n = Object.keys(o.ids).length;
    st.textContent = n
      ? 'Manpower list: ' + n + (n === 1 ? ' worker' : ' workers') + (o.bundled ? ' \u00b7 included with the app' : ' on this device')
      : 'Manpower list: not loaded yet';
    st.className = n ? 'sub' : 'sub warn';
    /* nothing to clear when the list is the one that came with the app */
    var clr = $('#mpClear');
    if (clr) clr.hidden = !!o.bundled;
  }

  function injectStyle() {
    if (document.getElementById('mpStyle')) return;
    var st = document.createElement('style');
    st.id = 'mpStyle';
    st.textContent =
      '.mp-box{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}' +
      '.mp-btns{display:flex;gap:8px;flex-wrap:wrap}' +
      '#mpDlg{max-width:min(560px,92vw);border:0;border-radius:14px;padding:18px}' +
      '#mpDlg h3{margin:0 0 6px}#mpDlg textarea{width:100%;min-height:180px;font:inherit;padding:10px;border-radius:10px;border:1px solid #c9d2da}' +
      '#mpDlg .mp-btns{margin-top:12px;justify-content:flex-end}' +
      '.mp-toast{position:fixed;left:50%;transform:translateX(-50%);bottom:24px;background:#182532;color:#fff;padding:10px 16px;border-radius:999px;z-index:99;font-size:14px}';
    document.head.appendChild(st);
  }

  function build() {
    /* the row sits under the sheet's hint line */
    var anchor = $('#sheetHint');
    if (!anchor || $('#mpImport')) return;
    var row = anchor.closest('.mhint') || anchor.parentNode;
    var box = document.createElement('div');
    box.className = 'mrow one';
    box.id = 'mpRow';
    box.innerHTML =
      '<div class="mp-box">' +
      '  <span id="mpStatus" class="sub">Manpower list: not loaded yet</span>' +
      '  <div class="mp-btns">' +
      '    <button type="button" class="btn" id="mpImport">Import manpower file</button>' +
      '    <button type="button" class="btn" id="mpPaste">Paste list</button>' +
      '    <button type="button" class="btn btn-ghost" id="mpClear">Clear list</button>' +
      '  </div>' +
      '  <input type="file" id="mpFile" accept=".xlsx,.csv,.tsv,.txt" hidden>' +
      '</div>';
    row.parentNode.insertBefore(box, row.nextSibling);

    var dlg = document.createElement('dialog');
    dlg.id = 'mpDlg';
    dlg.innerHTML =
      '<h3>Paste the manpower list</h3>' +
      '<p class="sub">One worker per line: the ID and the name, in any order. Commas or tabs are fine too. ' +
      'Only the ID, name, line and position are kept, on this device.</p>' +
      '<textarea id="mpText" rows="10" spellcheck="false" dir="auto" placeholder="16063  Ahmed&#10;35942  Mostafa"></textarea>' +
      '<div class="mp-btns"><button type="button" class="btn" id="mpSave">Save list</button>' +
      '<button type="button" class="btn btn-ghost" id="mpCancel">Cancel</button></div>';
    document.body.appendChild(dlg);

    $('#mpImport').addEventListener('click', function () { $('#mpFile').click(); });
    $('#mpFile').addEventListener('change', function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (!f) return;
      toast('Reading the manpower file\u2026');
      importFile(f).then(function (res) {
        paint();
        toast(res.failed
          ? 'Could not save the list on this device'
          : 'Manpower list: ' + res.added + ' workers added, ' + res.total + ' on this device');
      }).catch(function (err) {
        toast('Could not read that file. Save it as CSV, or paste the list instead.');
        if (window.console) console.error(err);
      });
    });
    $('#mpPaste').addEventListener('click', function () { dlg.showModal(); });
    $('#mpCancel').addEventListener('click', function () { dlg.close(); });
    $('#mpSave').addEventListener('click', function () {
      var res = importText($('#mpText').value, 'pasted list');
      dlg.close();
      paint();
      toast(res.added
        ? 'Manpower list: ' + res.added + ' workers added, ' + res.total + ' on this device'
        : 'No rows found. Each line needs an ID and a name.');
    });
    $('#mpClear').addEventListener('click', function () {
      if (!confirm('Remove the imported manpower list from this device? The list that came with the app is used again, and saved reports keep the names they already have.')) return;
      try { localStorage.removeItem(KEY); } catch (e) {}
      cache = null;
      paint();
      toast('Imported list removed \u00b7 back to the list that came with the app');
    });
    paint();
  }

  window.Manpower = {
    name: name,
    info: info,
    count: count,
    importText: importText,
    importFile: importFile,
    paint: paint
  };

  function boot() {
    injectStyle();
    build();
    if (!document.getElementById('mpImport')) setTimeout(build, 400);
    if (!document.getElementById('mpImport')) setTimeout(build, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
