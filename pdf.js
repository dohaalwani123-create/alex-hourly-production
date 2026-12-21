/* PDF export — real vector A4 document, built on the device.
   Loads pdf-lib + fontkit from ./vendor only when needed, so the app
   itself stays small. Both scripts are cached by the service worker. */
window.PDFBuilder = (function () {
  'use strict';

  var libsPromise = null;
  var fontPromise = null;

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

  function getLibs() {
    if (libsPromise) return libsPromise;
    libsPromise = Promise.resolve()
      .then(function () { return window.PDFLib ? null : loadScript('vendor/pdf-lib.min.js'); })
      .then(function () { return window.fontkit ? null : loadScript('vendor/fontkit.umd.min.js'); })
      .then(function () {
        if (!window.PDFLib) throw new Error('pdf-lib missing');
        if (!window.fontkit) throw new Error('fontkit missing');
        return { PDFLib: window.PDFLib, fontkit: window.fontkit };
      });
    return libsPromise;
  }

  function getFonts() {
    if (fontPromise) return fontPromise;
    fontPromise = Promise.all([
      fetch('fonts/plex-ar-regular.ttf').then(function (r) { return r.arrayBuffer(); }),
      fetch('fonts/plex-ar-bold.ttf').then(function (r) { return r.arrayBuffer(); })
    ]);
    return fontPromise;
  }

  /* ---------- bidi-aware text ---------- */
  var AR = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

  function splitRuns(text) {
    var out = [];
    var cur = null;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (/\s/.test(ch) && cur) { cur.t += ch; continue; }
      var rtl = AR.test(ch);
      if (!cur || cur.rtl !== rtl) { cur = { rtl: rtl, t: ch }; out.push(cur); }
      else cur.t += ch;
    }
    return out;
  }

  function makeText(fonts) {
    function measure(text, font, size) {
      var rs = splitRuns(String(text == null ? '' : text));
      var w = 0;
      for (var i = 0; i < rs.length; i++) {
        try { w += font.widthOfTextAtSize(rs[i].t, size); } catch (e) { w += rs[i].t.length * size * 0.5; }
      }
      return w;
    }

    function fit(text, font, size, maxW) {
      text = String(text == null ? '' : text);
      if (measure(text, font, size) <= maxW) return text;
      var lo = 0, hi = text.length;
      while (lo < hi) {
        var mid = Math.ceil((lo + hi) / 2);
        if (measure(text.slice(0, mid) + '…', font, size) <= maxW) lo = mid; else hi = mid - 1;
      }
      return lo > 0 ? text.slice(0, lo) + '…' : '';
    }

    function draw(page, text, o) {
      text = String(text == null ? '' : text);
      if (!text) return 0;
      var size = o.size;
      var font = o.font;
      var str = o.maxW ? fit(text, font, size, o.maxW) : text;
      var rs = splitRuns(str);
      var total = 0;
      rs.forEach(function (r) { r.w = measure(r.t, font, size); total += r.w; });
      var baseRtl = false;
      for (var i = 0; i < str.length; i++) {
        if (/\s/.test(str.charAt(i))) continue;
        baseRtl = AR.test(str.charAt(i));
        break;
      }
      var order = baseRtl ? rs.slice().reverse() : rs;
      var x = o.x;
      if (o.align === 'center') x = o.x + (o.w - total) / 2;
      else if (o.align === 'right') x = o.x + o.w - total;
      for (var k = 0; k < order.length; k++) {
        var seg = order[k];
        if (seg.t.length) {
          page.drawText(seg.t, { x: x, y: o.y, size: size, font: font, color: o.color });
        }
        x += seg.w;
      }
      return total;
    }

    return { draw: draw, measure: measure, fit: fit };
  }

  /* ---------- document ---------- */
  var PAGE_W = 841.89, PAGE_H = 595.28, M = 30;

  function build(snap) {
    return getLibs().then(function (libs) {
      var PDFLib = libs.PDFLib;
      return PDFLib.PDFDocument.create().then(function (doc) {
        doc.registerFontkit(libs.fontkit);
        return getFonts().then(function (bufs) {
          return Promise.all([
            doc.embedFont(bufs[0], { subset: true }),
            doc.embedFont(bufs[1], { subset: true })
          ]).then(function (fontsArr) {
            return render(doc, fontsArr[0], fontsArr[1], PDFLib, snap);
          });
        });
      }).then(function (doc2) {
        return doc2.save({ useObjectStreams: false });
      });
    });
  }

  function render(doc, regular, bold, PDFLib, snap) {
    var rgb = PDFLib.rgb;
    var T = makeText();

    var INK = rgb(0.059, 0.09, 0.125);
    var MUTED = rgb(0.4, 0.45, 0.5);
    var LINE = rgb(0.79, 0.82, 0.85);
    var STRIPE = rgb(0.969, 0.976, 0.984);
    var HEAD_BG = rgb(0.059, 0.09, 0.125);
    var GOOD = rgb(0.043, 0.478, 0.294);
    var WARN = rgb(0.635, 0.384, 0.039);
    var BAD = rgb(0.702, 0.149, 0.118);

    var avail = PAGE_W - M * 2;
    var ROW_H = 38;
    var HEAD_H = 24;
    var FOOT_Y = 22;

    /* column weights */
    var cols = [
      { k: 'line', head: 'Operation no', w: 8, align: 'left' },
      { k: 'worker', head: 'Worker name', w: 20, align: 'left' },
      { k: 'stage', head: 'Operation', w: 13, align: 'left' },
      { k: 'target', head: 'Target / hour', w: 7, align: 'center' }
    ];
    snap.hours.forEach(function (h, i) {
      if (i === snap.breakIndex) cols.push({ k: 'brk', head: 'Break', w: 6, align: 'center', brk: true });
      cols.push({ k: 'h:' + h, head: snap.labels[h], w: 5, align: 'center', hour: h });
    });
    cols.push({ k: 'total', head: 'Total', w: 7, align: 'center' });

    var sumW = cols.reduce(function (s, c) { return s + c.w; }, 0);
    var x = M;
    cols.forEach(function (c) {
      c.px = (c.w / sumW) * avail;
      c.x = x;
      x += c.px;
    });

    var pages = [];
    var rows = snap.rows;
    var perPageFirst = Math.max(4, Math.floor((PAGE_H - M - 150 - FOOT_Y - 60) / ROW_H));
    var perPageNext = Math.max(4, Math.floor((PAGE_H - M - 80 - FOOT_Y - 40) / ROW_H));
    var idx = 0;
    while (idx < rows.length) {
      var take = pages.length === 0 ? perPageFirst : perPageNext;
      pages.push(rows.slice(idx, idx + take));
      idx += take;
    }
    if (!pages.length) pages.push([]);

    var pageObjs = [];

    /* an hour's own remark: a small reference in the hour cell and a spelled-out
       block under the table, so no column ever has to grow for it */
    var remRefs = [], remMap = {};
    snap.rows.forEach(function (r, ri) {
      var order = snap.hours.slice();
      Object.keys(r.rem || {}).forEach(function (h) { if (order.indexOf(h) === -1) order.push(h); });
      order.forEach(function (h) {
        var t = r.rem && r.rem[h] ? String(r.rem[h]).trim() : '';
        if (!t) return;
        remRefs.push({ n: remRefs.length + 1, row: r, ri: ri, h: h, text: t });
        remMap[ri + '|' + h] = remRefs.length;
      });
    });
    function wrapPdf(txt, font, size, maxW) {
      var words = String(txt == null ? '' : txt).split(/\s+/), lines = [], cur = '';
      for (var i = 0; i < words.length; i++) {
        var t = cur ? cur + ' ' + words[i] : words[i];
        if (T.measure(t, font, size) <= maxW || !cur) cur = t;
        else { lines.push(cur); cur = words[i]; }
      }
      if (cur) lines.push(cur);
      return lines;
    }

    var pageStart = 0;
    pages.forEach(function (chunk, pi) {
      var page = doc.addPage([PAGE_W, PAGE_H]);
      pageObjs.push(page);
      var y = PAGE_H - M;

      T.draw(page, 'ALEX APPARELS', { x: M, y: y - 15, size: 15, font: bold, color: INK });
      T.draw(page, 'HOURLY PRODUCTION REPORT', { x: M, y: y - 26, size: 6.8, font: bold, color: MUTED });
      var items = [['DEPARTMENT', snap.dept], ['STYLE', snap.pg], ['HALL', snap.hall], ['NAME', snap.name], ['DATE', snap.dateLabel]];
      var cw = (avail - 195) / items.length;
      items.forEach(function (it, i) {
        var bx = M + avail - (items.length - i) * cw;
        page.drawRectangle({ x: bx, y: y - 29, width: cw, height: 28, borderColor: LINE, borderWidth: 0.6 });
        var uniform = !!snap.exportOwner || i > 0;
        T.draw(page, it[0], { x: bx, y: y - (uniform ? 9 : 16), size: uniform ? 6 : 9, font: bold, color: MUTED, w: cw - 6, align: 'center' });
        T.draw(page, it[1] || '', { x: bx, y: y - 21, size: 9, font: bold, color: INK, w: cw - 6, align: 'center', maxW: cw - 6 });
      });
      y -= 36;

      /* table header */
      page.drawRectangle({ x: M, y: y - HEAD_H, width: avail, height: HEAD_H, color: HEAD_BG });
      cols.forEach(function (c) {
        if (!c.head) return;
        var isHour = !!c.hour;
        T.draw(page, c.head, {
          x: c.x + (c.align === 'left' ? 4 : 0),
          y: y - HEAD_H + (c.brk ? 14 : 9),
          size: isHour ? 7 : 6.6,
          font: bold,
          color: rgb(1, 1, 1),
          w: c.align === 'left' ? c.px - 6 : c.px,
          align: c.align
        });
        if (c.brk) T.draw(page, snap.breakLabel, { x: c.x, y: y - HEAD_H + 5, size: 5.6, font: regular, color: rgb(1, 1, 1), w: c.px, align: 'center', maxW: c.px - 2 });
      });
      var tableTop = y;
      y -= HEAD_H;

      /* rows */
      if (!chunk.length) {
        T.draw(page, 'No operations in this report.', { x: M, y: y - 14, size: 8, font: regular, color: MUTED });
        y -= ROW_H;
      }

      chunk.forEach(function (r, ri) {
        var gi = pageStart + ri;
        var ry = y - ROW_H;
        if (ri % 2 === 1) {
          page.drawRectangle({ x: M, y: ry, width: avail, height: ROW_H, color: STRIPE });
        }
        cols.forEach(function (c) {
          if (c.brk) page.drawRectangle({ x: c.x, y: ry, width: c.px, height: ROW_H, color: STRIPE });
          var text = '';
          var color = INK;
          var f = regular;
          if (c.k === 'line') text = '#' + r.no;
          else if (c.k === 'stage') text = r.op || '';
          else if (c.k === 'worker') text = r.worker || '';
          else if (c.k === 'target') text = r.target ? r.target.toLocaleString('en-US') : '';
          else if (c.k === 'total') { text = r.total ? r.total.toLocaleString('en-US') : '0'; f = bold; }
           else if (c.hour) {
            var cell = r.cells[c.hour];
            text = cell ? cell.total.toLocaleString('en-US') : '';
            if (!cell) color = rgb(0.7, 0.73, 0.76);
          }
          var refNo = c.hour ? remMap[gi + '|' + c.hour] : 0;
          if (!text) {
            if (refNo) T.draw(page, String(refNo), { x: c.x + c.px - 8, y: ry + ROW_H - 9, size: 5, font: bold, color: INK, w: 7, align: 'right' });
            return;
          }
          var size = 8.2, max = c.px - 8;
          var lines = [text];
          if (c.k === 'worker' || c.k === 'stage' || c.k === 'line') {
            lines = [];
            var pending = '';
            text.trim().split(/\s+/).forEach(function (word) {
              var trial = pending ? pending + ' ' + word : word;
              if (pending && T.measure(trial, f, size) > max) { lines.push(pending); pending = word; }
              else pending = trial;
            });
            if (pending) lines.push(pending);
            if (lines.length > 3) { lines = [text]; size = Math.max(4.5, size * max / T.measure(text, f, size)); }
          }
          lines.forEach(function (line, li) {
            T.draw(page, line, { x: c.x + (c.align === 'left' ? 4 : 0),
              y: ry + ROW_H / 2 - 3 + (lines.length - 1) * 5 - li * 10,
              size: size, font: f, color: color, w: c.align === 'left' ? max : c.px,
              align: c.k === 'worker' && AR.test(line.charAt(0)) ? 'right' : c.align, maxW: max });
          });
          if (refNo) T.draw(page, String(refNo), { x: c.x + c.px - 8, y: ry + ROW_H - 9, size: 5, font: bold, color: INK, w: 7, align: 'right' });
        });
        /* grid line */
        page.drawLine({ start: { x: M, y: ry }, end: { x: M + avail, y: ry }, thickness: 0.5, color: LINE });
        y = ry;
      });

      /* vertical grid */
      var top = tableTop;
      cols.forEach(function (c, ci2) {
        if (ci2 === 0) return;
        page.drawLine({ start: { x: c.x, y: top }, end: { x: c.x, y: y }, thickness: 0.5, color: LINE });
      });
      page.drawRectangle({ x: M, y: y, width: avail, height: top - y, borderColor: LINE, borderWidth: 0.7 });

      /* hour remarks for the rows on this page */
      var pageRefs = remRefs.filter(function (q) { return q.ri >= pageStart && q.ri < pageStart + chunk.length; });
      if (pageRefs.length) {
        y -= 13;
        T.draw(page, 'HOUR REMARKS', { x: M, y: y, size: 6.4, font: bold, color: MUTED });
        y -= 9;
        pageRefs.forEach(function (q) {
          if (y < FOOT_Y + 26) return;
          var head = q.n + '   #' + q.row.no + ' \u00b7 ' + (snap.labels[q.h] || q.h) + ' \u00b7 ' + (q.row.worker || 'no name');
          T.draw(page, head, { x: M, y: y, size: 6.6, font: bold, color: INK, maxW: avail });
          var lines = wrapPdf(q.text, regular, 6.8, avail - 12);
          y -= 8;
          lines.forEach(function (ln) {
            if (y < FOOT_Y + 22) return;
            T.draw(page, ln, { x: M + 8, y: y, size: 6.8, font: regular, color: INK, maxW: avail - 12 });
            y -= 8;
          });
        });
      }
      pageStart += chunk.length;

      /* signature block on the last page */
      if (pi === pages.length - 1 && y - 60 > FOOT_Y + 20) {
        var sy = y - 64;
        var labels = ['Supervisor', 'Production manager', 'Factory manager', 'IE manager'];
        var sw = avail / labels.length;
        labels.forEach(function (l, li) {
          var bx3 = M + li * sw;
          page.drawLine({ start: { x: bx3, y: sy }, end: { x: bx3 + sw - 24, y: sy }, thickness: 0.6, color: rgb(0.55, 0.6, 0.65) });
          T.draw(page, l, { x: bx3, y: sy - 9, size: 6.4, font: regular, color: MUTED });
        });
      }

      /* footer */
      page.drawLine({ start: { x: M, y: FOOT_Y + 8 }, end: { x: M + avail, y: FOOT_Y + 8 }, thickness: 0.5, color: LINE });
      var gen = snap.generatedAt || new Date();
      var gtxt = 'Generated ' + gen.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) +
        ' ' + gen.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      if (snap.hours.length > snap.winCount) T.draw(page, '* Saved output outside the selected schedule is included in the total.', { x: M, y: FOOT_Y + 13, size: 6.4, font: regular, color: MUTED });
      T.draw(page, gtxt, { x: M, y: FOOT_Y, size: 6.4, font: regular, color: MUTED });
      T.draw(page, 'Alex Apparels · Hourly production', { x: M, y: FOOT_Y, size: 6.4, font: regular, color: MUTED, w: avail, align: 'center' });
      T.draw(page, 'Page ' + (pi + 1) + ' of ' + pages.length, { x: M, y: FOOT_Y, size: 6.4, font: regular, color: MUTED, w: avail, align: 'right' });
    });

    return doc;
  }

  return { build: build };
})();
