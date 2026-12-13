/* Alex Apparels · Manpower list
   Import the factory's manpower list once (Excel, CSV, TSV or a pasted list),
   keep the finger ID -> worker name mapping on this device, and let the rest of
   the app fill the name in as soon as an ID is typed.
   Nothing here ever leaves the device: the list lives in localStorage only. */
(function () {
  'use strict';

  var KEY = 'alexManpower_v1';
  var NOTE = 'alexManpowerNote_v1';

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- storage ---------------- */
  function load() {
    try {
      var o = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (o && typeof o === 'object' && o.ids && typeof o.ids === 'object') return o;
    } catch (e) {}
    return { ids: {}, updated: 0, source: '' };
  }
  function save(o) {
    try { localStorage.setItem(KEY, JSON.stringify(o)); return true; }
    catch (e) { return false; }
  }
  function idOf(v) {
    var s = String(v == null ? '' : v)
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 1632); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 1776); })
      .replace(/[\s\u00a0._-]/g, '')
      .trim();
    return s.toUpperCase();
  }
  function looksLikeId(v) {
    var s = idOf(v);
    return /^[A-Z]?\d{2,10}$/.test(s);
  }

  /* ---------------- parsing ---------------- */
  function trim(s) { return String(s == null ? '' : s).replace(/\u00a0/g, ' ').trim(); }

  /* a header row like "Finger ID | Worker name | Line" tells us the columns */
  function headerCols(rows) {
    var limit = Math.min(rows.length, 6), r, i;
    for (r = 0; r < limit; r++) {
      var cells = rows[r] || [], idC = -1, nmC = -1;
      for (i = 0; i < cells.length; i++) {
        var v = trim(cells[i]).toLowerCase();
        if (!v) continue;
        if (nmC < 0 && /(name|worker|اسم|عامل|الاسم)/.test(v)) nmC = i;
        else if (idC < 0 && /(id|code|finger|بصمة|كود|رقم)/.test(v)) idC = i;
      }
      if (idC >= 0 && nmC >= 0) return { row: r, id: idC, name: nmC };
    }
    return null;
  }
  function lineLike(v) { return /^[A-Za-z\u0600-\u06FF]{2,}\s*-\s*\d+$/.test(trim(v)); }

  function rowsToPairs(rows) {
    rows = rows || [];
    var out = [], seen = {}, hdr = headerCols(rows);
    rows.forEach(function (cells, rowIdx) {
      if (hdr && rowIdx <= hdr.row) return;
      var vals = (cells || []).map(trim);
      if (hdr) {
        var hid = idOf(vals[hdr.id]), hname = trim(vals[hdr.name]);
        if (!looksLikeId(vals[hdr.id]) || hname.length < 2) return;
        if (seen[hid]) return;
        seen[hid] = 1;
        out.push({ id: hid, name: hname });
        return;
      }
      var keep = vals.filter(function (v) { return v !== ''; });
      if (keep.length < 2) return;
      var idIdx = -1, i;
      for (i = 0; i < keep.length; i++) { if (looksLikeId(keep[i])) { idIdx = i; break; } }
      if (idIdx < 0) return;
      var id = idOf(keep[idIdx]);
      var name = keep.filter(function (v, k) {
        return k !== idIdx && /[A-Za-z\u0600-\u06FF]/.test(v) && !lineLike(v);
      }).join(' ').trim();
      if (!id || name.length < 2 || !/[A-Za-z\u0600-\u06FF]/.test(name)) return;
      if (seen[id]) return;
      seen[id] = 1;
      out.push({ id: id, name: name });
    });
    return out;
  }

  function parseText(text) {
    var rows = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = trim(line);
      if (!line) return;
      var cells = line.split(/\t|;|,|\|/);
      if (cells.length >= 2) { rows.push(cells); return; }
      var m = line.match(/^([A-Za-z]?\d{2,10})\s+(.+)$/);
      if (m) { rows.push([m[1], m[2]]); return; }
      var m2 = line.match(/^(.+?)\s+([A-Za-z]?\d{2,10})$/);
      if (m2) { rows.push([m2[2], m2[1]]); }
    });
    return rowsToPairs(rows);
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
      var method = u16(b, p + 10);
      var csize = u32(b, p + 20);
      var nlen = u16(b, p + 28), elen = u16(b, p + 30), clen = u16(b, p + 32);
      var lho = u32(b, p + 42);
      var name = '';
      for (var k = 0; k < nlen; k++) name += String.fromCharCode(b[p + 46 + k]);
      entries.push({ name: name, method: method, csize: csize, lho: lho });
      p += 46 + nlen + elen + clen;
    }
    function raw(e) {
      var lnlen = u16(b, e.lho + 26), lelen = u16(b, e.lho + 28);
      var start = e.lho + 30 + lnlen + lelen;
      return b.subarray(start, start + e.csize);
    }
    return entries.map(function (e) { return { name: e.name, method: e.method, bytes: raw(e) }; });
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('no DecompressionStream'));
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }

  function textOf(bytes) {
    var out = '', i;
    for (i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    try { return decodeURIComponent(escape(out)); } catch (e) { return out; }
  }

  function xmlText(xml) {
    return String(xml)
      .replace(/<[^>]*>/g, '')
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

  function parseXlsx(buf) {
    var files = unzip(buf), byName = {};
    files.forEach(function (f) { byName[f.name] = f; });
    var shared = [], sheet = byName['xl/worksheets/sheet1.xml'];
    if (!sheet) {
      Object.keys(byName).forEach(function (n) {
        if (!sheet && /^xl\/worksheets\/sheet\d+\.xml$/.test(n)) sheet = byName[n];
      });
    }
    if (!sheet) return Promise.reject(new Error('no sheet'));
    var jobs = [];
    var ss = byName['xl/sharedStrings.xml'];
    if (ss) {
      jobs.push((ss.method === 0 ? Promise.resolve(ss.bytes) : inflateRaw(ss.bytes)).then(function (u8) {
        var xml = textOf(u8);
        (xml.match(/<si[\s>][\s\S]*?<\/si>|<si\/>/g) || []).forEach(function (si) {
          var parts = si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
          shared.push(parts.map(function (p) { return xmlText(p); }).join(''));
        });
      }));
    }
    var sheetXml = null;
    jobs.push((sheet.method === 0 ? Promise.resolve(sheet.bytes) : inflateRaw(sheet.bytes)).then(function (u8) {
      sheetXml = textOf(u8);
    }));
    return Promise.all(jobs).then(function () {
      var rows = [];
      (sheetXml.match(/<row[\s>][\s\S]*?<\/row>/g) || []).forEach(function (rowXml) {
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
      return rowsToPairs(rows);
    });
  }

  /* ---------------- import ---------------- */
  function apply(pairs, source) {
    if (!pairs || !pairs.length) return { added: 0, total: count() };
    var o = load();
    pairs.forEach(function (p) { o.ids[p.id] = p.name; });
    o.updated = Date.now();
    o.source = source || '';
    if (!save(o)) return { added: 0, total: count(), failed: true };
    try { localStorage.setItem(NOTE, String(source || '')); } catch (e) {}
    return { added: pairs.length, total: count() };
  }

  function count() { return Object.keys(load().ids).length; }

  function importText(text, source) {
    var pairs = parseText(text);
    if (!pairs.length) return { added: 0, total: count() };
    return apply(pairs, source);
  }

  function importFile(file) {
    var name = String((file && file.name) || 'list');
    if (/\.xlsx$/i.test(name)) {
      return file.arrayBuffer().then(function (buf) {
        return parseXlsx(buf).then(function (pairs) {
          if (!pairs.length) throw new Error('no rows');
          return apply(pairs, name);
        });
      });
    }
    return file.text().then(function (t) {
      var pairs = parseText(t);
      if (!pairs.length) throw new Error('no rows');
      return apply(pairs, name);
    });
  }

  /* ---------------- lookups used by the rest of the app ---------------- */
  function name(id) {
    var o = load(), k = idOf(id);
    return k && o.ids[k] ? o.ids[k] : '';
  }

  /* ---------------- UI ---------------- */
  var toast = function (msg) {
    try {
      if (window.toast) return window.toast(msg, { duration: 2600 });
    } catch (e) {}
    var el = document.createElement('div');
    el.className = 'mp-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2600);
  };

  function paint() {
    var st = $('#mpStatus');
    if (!st) return;
    var n = count(), o = load();
    st.textContent = n
      ? 'Manpower list: ' + n + (n === 1 ? ' worker' : ' workers') + ' on this device'
      : 'Manpower list: not loaded yet';
    st.className = n ? 'sub' : 'sub warn';
  }

  function build() {
    var anchor = $('#sheetDemoFill');
    if (!anchor || $('#mpImport')) return;
    var row = anchor.closest('.mrow') || anchor.parentNode;
    var box = document.createElement('div');
    box.className = 'mrow one';
    box.id = 'mpRow';
    box.innerHTML =
      '<div class="mp-box">' +
      '  <span id="mpStatus" class="sub">Manpower list: not loaded yet</span>' +
      '  <div class="mp-btns">' +
      '    <button type="button" class="btn" id="mpImport">Import list</button>' +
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
      '<p class="sub">One worker per line: the finger ID and the name, in any order. ' +
      'Commas or tabs are fine too. Nothing leaves this device.</p>' +
      '<textarea id="mpText" rows="10" spellcheck="false" dir="auto" placeholder="46175  Menna&#10;55210  Sara"></textarea>' +
      '<div class="mp-btns"><button type="button" class="btn" id="mpSave">Save list</button>' +
      '<button type="button" class="btn btn-ghost" id="mpCancel">Cancel</button></div>';
    document.body.appendChild(dlg);

    $('#mpImport').addEventListener('click', function () { $('#mpFile').click(); });
    $('#mpFile').addEventListener('change', function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (!f) return;
      importFile(f).then(function (res) {
        paint();
        toast(res.failed
          ? 'Could not save the list on this device'
          : 'Manpower list: ' + res.added + ' names added, ' + res.total + ' on this device');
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
        ? 'Manpower list: ' + res.added + ' names added, ' + res.total + ' on this device'
        : 'No rows found. Each line needs an ID and a name.');
    });
    $('#mpClear').addEventListener('click', function () {
      if (!confirm('Remove the manpower list from this device? Reports already saved keep their names.')) return;
      try { localStorage.removeItem(KEY); localStorage.removeItem(NOTE); } catch (e) {}
      paint();
      toast('Manpower list removed');
    });
    paint();
  }

  window.Manpower = {
    name: name,
    count: count,
    importText: importText,
    importFile: importFile,
    paint: paint
  };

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

  function boot() {
    injectStyle();
    build();
    if (!document.getElementById('mpImport')) setTimeout(build, 400);
    if (!document.getElementById('mpImport')) setTimeout(build, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
