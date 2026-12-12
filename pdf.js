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
    var ROW_H = 19;
    var HEAD_H = 18;
    var FOOT_Y = 22;

    /* column weights */
    var cols = [
      { k: 'line', head: 'Operation', w: 0.062, align: 'left' },
      { k: 'stage', head: 'Stage', w: 0.108, align: 'left' },
      { k: 'worker', head: 'Operator', w: 0.128, align: 'left' },
      { k: 'target', head: 'Target / hour', w: 0.068, align: 'center' }
    ];
    snap.hours.forEach(function (h, i) {
      if (i === snap.breakIndex) cols.push({ k: 'brk', head: 'Break', w: 0.026, align: 'center', brk: true });
      cols.push({ k: 'h:' + h, head: snap.labels[h], w: 0.0575, align: 'center', hour: h });
    });
    cols.push({ k: 'total', head: 'Total', w: 0.062, align: 'center' });
    cols.push({ k: 'attain', head: 'Attain', w: 0.058, align: 'center' });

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

    pages.forEach(function (chunk, pi) {
      var page = doc.addPage([PAGE_W, PAGE_H]);
      pageObjs.push(page);
      var y = PAGE_H - M;

      if (pi === 0) {
        /* brand */
        T.draw(page, 'ALEX APPARELS', { x: M, y: y - 15, size: 15, font: bold, color: INK });
        T.draw(page, 'HOURLY PRODUCTION REPORT', { x: M, y: y - 26, size: 6.8, font: bold, color: MUTED });
        /* meta, right aligned */
        var items = [
          ['Date', snap.dateLabel],
          ['Hall', snap.hall || '—'],
          ['Department', snap.dept || '—'],
          ['PG', snap.pg || '—'],
          ['Name', snap.name || '—'],
          ['Break', snap.breakLabel || '—']
        ];
        var cw = 96;
        var totalW = cw * items.length;
        var mx = M + avail - totalW;
        items.forEach(function (it, i2) {
          var bx = mx + i2 * cw;
          T.draw(page, it[0].toUpperCase(), { x: bx, y: y - 9, size: 5.6, font: bold, color: MUTED, w: cw - 6, align: 'right' });
          T.draw(page, it[1], { x: bx, y: y - 20, size: 8.4, font: bold, color: INK, w: cw - 6, align: 'right', maxW: cw - 6 });
        });

        y -= 32;
        page.drawLine({ start: { x: M, y: y }, end: { x: M + avail, y: y }, thickness: 1.1, color: INK });
        y -= 12;

        /* KPI strip */
        var kpis = [
          ['Actual pieces', snap.totals.actual.toLocaleString('en-US')],
          ['Day target', snap.totals.target ? snap.totals.target.toLocaleString('en-US') : '—'],
          ['Achievement', snap.totals.attain == null ? '—' : Math.round(snap.totals.attain * 100) + '%'],
          ['Remaining', snap.totals.target ? Math.max(0, snap.totals.target - snap.totals.actual).toLocaleString('en-US') : '—'],
          ['Pace', snap.pace ? snap.pace.text : '—']
        ];
        var kw = avail / kpis.length;
        kpis.forEach(function (k, i3) {
          var bx2 = M + i3 * kw;
          page.drawRectangle({
            x: bx2, y: y - 30, width: kw - 6, height: 30,
            borderColor: LINE, borderWidth: 0.7, color: rgb(0.98, 0.985, 0.99)
          });
          T.draw(page, k[0].toUpperCase(), { x: bx2 + 6, y: y - 11, size: 5.6, font: bold, color: MUTED, w: kw - 16 });
          T.draw(page, k[1], { x: bx2 + 6, y: y - 25, size: 11.5, font: bold, color: INK, w: kw - 16, maxW: kw - 18 });
        });
        y -= 42;
      } else {
        T.draw(page, 'ALEX APPARELS · Hourly Production Report', { x: M, y: y - 12, size: 8, font: bold, color: MUTED });
        T.draw(page, (snap.hall || '') + ' · ' + snap.dateLabel, { x: M, y: y - 12, size: 8, font: bold, color: MUTED, w: avail, align: 'right' });
        y -= 24;
      }

      /* table header */
      page.drawRectangle({ x: M, y: y - HEAD_H, width: avail, height: HEAD_H, color: HEAD_BG });
      cols.forEach(function (c) {
        if (!c.head) return;
        var isHour = !!c.hour;
        T.draw(page, c.head, {
          x: c.x + (c.align === 'left' ? 4 : 0),
          y: y - HEAD_H + 6,
          size: isHour ? 7 : 6.6,
          font: bold,
          color: rgb(1, 1, 1),
          w: c.align === 'left' ? c.px - 6 : c.px,
          align: c.align
        });
      });
      var tableTop = y;
      y -= HEAD_H;

      /* rows */
      if (!chunk.length) {
        T.draw(page, 'No operations in this report.', { x: M, y: y - 14, size: 8, font: regular, color: MUTED });
        y -= ROW_H;
      }

      chunk.forEach(function (r, ri) {
        var ry = y - ROW_H;
        if (ri % 2 === 1) {
          page.drawRectangle({ x: M, y: ry, width: avail, height: ROW_H, color: STRIPE });
        }
        cols.forEach(function (c) {
          var text = '';
          var color = INK;
          var f = regular;
          if (c.k === 'line') text = '#' + r.no + (r.line ? ' ' + r.line : '');
          else if (c.k === 'stage') text = r.stage || '';
          else if (c.k === 'worker') text = r.worker || '';
          else if (c.k === 'target') text = r.target ? r.target.toLocaleString('en-US') : '';
          else if (c.k === 'total') { text = r.total ? r.total.toLocaleString('en-US') : '0'; f = bold; }
          else if (c.k === 'attain') {
            if (r.attain == null) text = '—';
            else {
              text = Math.round(r.attain * 100) + '%';
              color = r.attain >= 1 ? GOOD : r.attain >= 0.8 ? WARN : BAD;
              f = bold;
            }
          } else if (c.hour) {
            var cell = r.cells[c.hour];
            text = cell ? cell.total.toLocaleString('en-US') : '';
            if (!cell) color = rgb(0.7, 0.73, 0.76);
          }
          if (!text) return;
          var isSmall = c.hour;
          T.draw(page, text, {
            x: c.x + (c.align === 'left' ? 4 : 0),
            y: ry + 6,
            size: isSmall ? 7.6 : 7.6,
            font: c.align === 'left' ? regular : regular,
            color: color,
            w: c.align === 'left' ? c.px - 6 : c.px,
            align: c.align,
            maxW: c.px - 4
          });
          /* cartons × pieces under the number */
          if (c.hour && r.cells[c.hour] && r.cells[c.hour].pairs.length) {
            var det = r.cells[c.hour].pairs.map(function (p) {
              return (p[0] === '' ? '1' : p[0]) + '×' + p[1];
            }).join(' + ');
            T.draw(page, det, {
              x: c.x, y: ry + 2.2, size: 5, font: regular, color: MUTED,
              w: c.px, align: 'center', maxW: c.px - 2
            });
          }
        });
        /* grid line */
        page.drawLine({ start: { x: M, y: ry }, end: { x: M + avail, y: ry }, thickness: 0.5, color: LINE });
        y = ry;
      });

      /* Grand totals appear once. */
      if (pi === pages.length - 1) {
      var ty = y - ROW_H;
      page.drawRectangle({ x: M, y: ty, width: avail, height: ROW_H, color: rgb(0.933, 0.945, 0.957) });
      cols.forEach(function (c) {
        var text = '';
        if (c.k === 'line') text = 'TOTAL';
        else if (c.hour) text = snap.totals.perHour[c.hour] ? snap.totals.perHour[c.hour].toLocaleString('en-US') : '0';
        else if (c.k === 'total') text = snap.totals.actual.toLocaleString('en-US');
        else if (c.k === 'attain') text = snap.totals.attain == null ? '—' : Math.round(snap.totals.attain * 100) + '%';
        if (!text) return;
        T.draw(page, text, {
          x: c.x + (c.align === 'left' ? 4 : 0),
          y: ty + 6,
          size: c.k === 'line' ? 6.6 : 7.6,
          font: bold,
          color: INK,
          w: c.align === 'left' ? c.px - 6 : c.px,
          align: c.align,
          maxW: c.px - 4
        });
      });
      page.drawLine({ start: { x: M, y: ty }, end: { x: M + avail, y: ty }, thickness: 0.7, color: LINE });
      y = ty;
      }

      /* vertical grid */
      var top = tableTop;
      cols.forEach(function (c, ci2) {
        if (ci2 === 0) return;
        page.drawLine({ start: { x: c.x, y: top }, end: { x: c.x, y: y }, thickness: 0.5, color: LINE });
      });
      page.drawRectangle({ x: M, y: y, width: avail, height: top - y, borderColor: LINE, borderWidth: 0.7 });

      /* signature block on the last page */
      if (pi === pages.length - 1 && y - 60 > FOOT_Y + 20) {
        var sy = y - 64;
        var labels = ['Supervisor', 'Production manager', 'Quality control'];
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
      T.draw(page, gtxt, { x: M, y: FOOT_Y, size: 6.4, font: regular, color: MUTED });
      T.draw(page, 'Alex Apparels · Hourly production', { x: M, y: FOOT_Y, size: 6.4, font: regular, color: MUTED, w: avail, align: 'center' });
      T.draw(page, 'Page ' + (pi + 1) + ' of ' + pages.length, { x: M, y: FOOT_Y, size: 6.4, font: regular, color: MUTED, w: avail, align: 'right' });
    });

    return doc;
  }

  return { build: build };
})();
