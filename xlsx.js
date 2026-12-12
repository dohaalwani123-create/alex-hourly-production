/* Minimal XLSX writer — no dependencies, works offline.
   Produces a real Excel workbook that mirrors the printed report:
   same header block, same hourly columns, same totals row. */
window.XLSXBuilder = (function () {
  'use strict';

  /* ---------- CRC32 + ZIP (stored) ---------- */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(buf) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  var ENC = new TextEncoder();

  function zip(files) {
    var now = new Date();
    var dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    var dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    var locals = [], central = [], offset = 0;

    files.forEach(function (f) {
      var nameBytes = ENC.encode(f.name);
      var data = f.data instanceof Uint8Array ? f.data : ENC.encode(String(f.data));
      var crc = crc32(data);

      var lh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      locals.push(lh, data);

      var cd = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      central.push(cd);
      offset += lh.length + data.length;
    });

    var cdSize = central.reduce(function (s, b) { return s + b.length; }, 0);
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    var out = new Uint8Array(offset + cdSize + end.length);
    var p = 0;
    locals.forEach(function (b) { out.set(b, p); p += b.length; });
    central.forEach(function (b) { out.set(b, p); p += b.length; });
    out.set(end, p);
    return out;
  }

  /* ---------- helpers ---------- */
  function xesc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  }
  function colName(i) {
    var s = '';
    i = i + 1;
    while (i > 0) {
      var m = (i - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      i = Math.floor((i - m) / 26);
    }
    return s;
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function cellXml(ref, value, style) {
    if (value == null || value === '') {
      return style ? '<c r="' + ref + '" s="' + style + '"/>' : '';
    }
    if (isNum(value)) {
      return '<c r="' + ref + '"' + (style ? ' s="' + style + '"' : '') + '><v>' + value + '</v></c>';
    }
    return '<c r="' + ref + '"' + (style ? ' s="' + style + '"' : '') + ' t="inlineStr"><is><t xml:space="preserve">' +
      xesc(value) + '</t></is></c>';
  }

  function rowXml(r, cells, height) {
    var inner = '';
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i];
      if (!c) continue;
      inner += cellXml(colName(i) + r, c.v, c.s);
    }
    return '<row r="' + r + '"' + (height ? ' ht="' + height + '" customHeight="1"' : '') + '>' + inner + '</row>';
  }

  /* ---------- styles ---------- */
  var BASE = 18;

  var BASE_XFS = [
    /* 0 default */ '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    /* 1 title   */ '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    /* 2 label   */ '<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    /* 3 meta    */ '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    /* 4 head    */ '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    /* 5 text    */ '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    /* 6 num     */ '<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    /* 7 center  */ '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    /* 8 totText */ '<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    /* 9 totNum  */ '<xf numFmtId="3" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    /* 10 pct    */ '<xf numFmtId="9" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    /* 11 totPct */ '<xf numFmtId="9" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    /* 12 h2     */ '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    /* 13 note   */ '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    /* 14 sub    */ '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    /* 15 bigNum */ '<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    /* 16 boldNum*/ '<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    /* 17 bigPct */ '<xf numFmtId="9" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>'
  ];

  var S = {
    title: 1, label: 2, meta: 3, head: 4, text: 5, num: 6, center: 7,
    totText: 8, totNum: 9, pct: 10, totPct: 11, h2: 12, note: 13, sub: 14,
    bigNum: 15, boldNum: 16, bigPct: 17
  };

  function buildStyles(dynFormats) {
    var numFmts = '';
    if (dynFormats.length) {
      numFmts = '<numFmts count="' + dynFormats.length + '">' +
        dynFormats.map(function (f, i) {
          return '<numFmt numFmtId="' + (164 + i) + '" formatCode="' + xesc(f) + '"/>';
        }).join('') + '</numFmts>';
    }
    var dynXfs = dynFormats.map(function (f, i) {
      return '<xf numFmtId="' + (164 + i) + '" fontId="0" fillId="0" borderId="1" xfId="0" ' +
        'applyNumberFormat="1" applyBorder="1" applyAlignment="1">' +
        '<alignment horizontal="center" vertical="center" wrapText="1"/></xf>';
    }).join('');

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      numFmts +
      '<fonts count="7">' +
        '<font><sz val="11"/><color rgb="FF0F1720"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="11"/><color rgb="FF0F1720"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="15"/><color rgb="FF0F1720"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><sz val="9"/><color rgb="FF66727F"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="8.5"/><color rgb="FF66727F"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><sz val="11"/><color rgb="FF3D4A58"/><name val="Calibri"/><family val="2"/></font>' +
      '</fonts>' +
      '<fills count="6">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF0F1720"/><bgColor indexed="64"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F5"/><bgColor indexed="64"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF7F9FB"/><bgColor indexed="64"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFE7F5EE"/><bgColor indexed="64"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="5">' +
        '<border><left/><right/><top/><bottom/><diagonal/></border>' +
        '<border><left style="thin"><color rgb="FFC9D2DA"/></left><right style="thin"><color rgb="FFC9D2DA"/></right>' +
          '<top style="thin"><color rgb="FFC9D2DA"/></top><bottom style="thin"><color rgb="FFC9D2DA"/></bottom><diagonal/></border>' +
        '<border><left/><right/><top style="medium"><color rgb="FF0F1720"/></top><bottom/><diagonal/></border>' +
        '<border><left/><right/><top/><bottom style="thin"><color rgb="FFC9D2DA"/></bottom><diagonal/></border>' +
        '<border><left/><right/><top/><bottom style="thin"><color rgb="FFE9EDF1"/></bottom><diagonal/></border>' +
      '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + (BASE + dynFormats.length) + '">' +
        BASE_XFS.join('') + dynXfs +
      '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>';
  }

  /* ---------- sheet 1: the report ---------- */
  function sheetReport(snap, ctx) {
    var rows = [];
    var merges = [];
    var nCols = 8 + snap.hours.length;
    var dyn = [];

    function hourStyle(note) {
      var code = '#,##0' + (note ? '" · ' + String(note).replace(/"/g, "'") + '"' : '');
      var at = dyn.indexOf(code);
      if (at < 0) { dyn.push(code); at = dyn.length - 1; }
      return BASE + at;
    }

    function place(spans, cells) {
      var out = new Array(nCols);
      for (var i = 0; i < out.length; i++) out[i] = null;
      spans.forEach(function (sp, i) { out[sp[0]] = cells[i]; });
      return out;
    }

    /* title band */
    rows.push(rowXml(1, place([[0, 7], [8, 16]], [
      { v: 'ALEX APPARELS', s: S.title },
      { v: 'HOURLY PRODUCTION REPORT', s: S.sub }
    ]), 26));
    merges.push('A1:H1');
    merges.push('I1:Q1');

    /* report details */
    var spans = [[0, 2], [3, 5], [6, 8], [9, 11], [12, 16]];
    var metaPairs = [
      ['Date', snap.dateLabel],
      ['Hall', snap.hall || '—'],
      ['Department', snap.dept || '—'],
      ['PG', snap.pg || '—'],
      ['Name', snap.name || '—']
    ];
    rows.push(rowXml(2, place(spans, metaPairs.map(function (p) {
      return { v: p[0].toUpperCase(), s: S.label };
    })), 13));
    rows.push(rowXml(3, place(spans, metaPairs.map(function (p) {
      return { v: p[1], s: S.meta };
    })), 20));
    spans.forEach(function (sp) {
      merges.push(colName(sp[0]) + '2:' + colName(sp[1]) + '2');
      merges.push(colName(sp[0]) + '3:' + colName(sp[1]) + '3');
    });

    /* shift summary */
    var kpis = [
      ['Actual pieces', snap.totals.actual, S.bigNum],
      ['Day target', snap.totals.target || 0, S.bigNum],
      ['Achievement', snap.totals.attain == null ? '—' : snap.totals.attain, snap.totals.attain == null ? S.bigNum : S.bigPct],
      ['Remaining', snap.totals.target ? Math.max(0, snap.totals.target - snap.totals.actual) : '—', S.bigNum],
      ['Pace', snap.pace ? snap.pace.text : '—', S.bigNum]
    ];
    rows.push(rowXml(5, place(spans, kpis.map(function (k) {
      return { v: k[0].toUpperCase(), s: S.label };
    })), 13));
    rows.push(rowXml(6, place(spans, kpis.map(function (k) {
      return { v: k[1], s: k[2] };
    })), 24));
    spans.forEach(function (sp) {
      merges.push(colName(sp[0]) + '5:' + colName(sp[1]) + '5');
      merges.push(colName(sp[0]) + '6:' + colName(sp[1]) + '6');
    });

    /* table header — same columns, same order as the app */
    var head = [
      { v: 'Operation', s: S.head },
      { v: 'Stage', s: S.head },
      { v: 'Operator', s: S.head },
      { v: 'Target / hour', s: S.head }
    ];
    snap.hours.forEach(function (h, i) {
      if (i === snap.breakIndex) head.push({ v: snap.breakLabel, s: S.head });
      head.push({ v: snap.labels[h], s: S.head });
    });
    head.push({ v: 'Total', s: S.head }, { v: 'Target total', s: S.head }, { v: 'Attain %', s: S.head });
    rows.push(rowXml(8, head, 30));

    /* rows */
    var first = 9;
    snap.rows.forEach(function (rd, i) {
      var cells = [
        { v: '#' + rd.no + (rd.line ? ' ' + rd.line : ''), s: S.text },
        { v: rd.stage, s: S.text },
        { v: rd.worker, s: S.text },
        { v: rd.target || '', s: S.num }
      ];
      snap.hours.forEach(function (h, j) {
        if (j === snap.breakIndex) cells.push({ v: '', s: S.center });
        var c = rd.cells[h];
        if (!c) { cells.push({ v: '', s: S.num }); return; }
        cells.push({ v: c.total, s: hourStyle(c.note) });
      });
      cells.push({ v: rd.total, s: S.num });
      cells.push({ v: rd.targetTotal || '', s: S.num });
      cells.push({ v: rd.attain == null ? '' : rd.attain, s: rd.attain == null ? S.center : S.pct });
      rows.push(rowXml(first + i, cells, 20));
    });

    /* totals row — the bottom line of the sheet */
    var totRow = first + snap.rows.length;
    var totCells = [
      { v: 'TOTAL', s: S.totText },
      { v: '', s: S.totText },
      { v: '', s: S.totText },
      { v: '', s: S.totNum }
    ];
    snap.hours.forEach(function (h, j) {
      if (j === snap.breakIndex) totCells.push({ v: '', s: S.totNum });
      totCells.push({ v: snap.totals.perHour[h], s: S.totNum });
    });
    totCells.push({ v: snap.totals.actual, s: S.totNum });
    totCells.push({ v: snap.totals.target || '', s: S.totNum });
    totCells.push({ v: snap.totals.attain == null ? '' : snap.totals.attain, s: snap.totals.attain == null ? S.totNum : S.totPct });
    rows.push(rowXml(totRow, totCells, 20));

    /* entry detail */
    var r2 = totRow + 2;
    rows.push(rowXml(r2, [{ v: 'Cartons × pieces entered', s: S.h2 }], 22));
    var h2 = r2 + 1;
    rows.push(rowXml(h2, [
      { v: 'Operation', s: S.head }, { v: 'Hour', s: S.head }, { v: 'Cartons', s: S.head },
      { v: 'Pieces / carton', s: S.head }, { v: 'Pieces', s: S.head }
    ], 24));

    var rr = h2 + 1;
    snap.rows.forEach(function (rd) {
      snap.hours.forEach(function (h) {
        var c = rd.cells[h];
        if (!c) return;
        c.pairs.forEach(function (p) {
          var cartons = p[0] === '' ? 1 : Number(p[0]);
          var pieces = Number(p[1]);
          rows.push(rowXml(rr, [
            { v: '#' + rd.no + (rd.line ? ' ' + rd.line : ''), s: S.text },
            { v: snap.labels[h], s: S.center },
            { v: cartons, s: S.num },
            { v: pieces, s: S.num },
            { v: cartons * pieces, s: S.num }
          ], 16));
          rr++;
        });
      });
    });
    if (rr === h2 + 1) {
      rows.push(rowXml(rr, [{ v: 'No hourly entries yet', s: S.note }], 16));
      rr++;
    }

    /* line summary */
    rr += 1;
    rows.push(rowXml(rr, [{ v: 'Operation summary', s: S.h2 }], 22));
    rr++;
    rows.push(rowXml(rr, [
      { v: 'Operation', s: S.head }, { v: 'Stage', s: S.head }, { v: 'Operator', s: S.head },
      { v: 'Total', s: S.head }, { v: 'Target', s: S.head }, { v: 'Attain %', s: S.head }
    ], 24));
    rr++;
    snap.rows.forEach(function (rd) {
      rows.push(rowXml(rr, [
        { v: '#' + rd.no + (rd.line ? ' ' + rd.line : ''), s: S.text },
        { v: rd.stage, s: S.text },
        { v: rd.worker, s: S.text },
        { v: rd.total, s: S.num },
        { v: rd.targetTotal || '', s: S.num },
        { v: rd.attain == null ? '' : rd.attain, s: rd.attain == null ? S.center : S.pct }
      ], 16));
      rr++;
    });

    var noteRow = rr + 1;
    rows.push(rowXml(noteRow, [{ v: 'Generated ' + stamp(snap) + ' · Alex Apparels hourly production', s: S.note }], 16));

    var widths = [14, 20, 19, 10];
    snap.hours.forEach(function (h, i) {
      if (i === snap.breakIndex) widths.push(13);
      widths.push(13);
    });
    widths.push(11, 11, 10);
    var cols = '<cols>' + widths.map(function (width, i) {
      return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + width + '" customWidth="1"/>';
    }).join('') + '</cols>';

    var mergeXml = '<mergeCells count="' + merges.length + '">' +
      merges.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join('') + '</mergeCells>';

    var xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
      '<dimension ref="A1:' + colName(nCols - 1) + noteRow + '"/>' +
      '<sheetViews><sheetView tabSelected="1" workbookViewId="0">' +
        '<pane ySplit="8" topLeftCell="A9" activePane="bottomLeft" state="frozen"/>' +
        '<selection pane="bottomLeft" activeCell="A9" sqref="A9"/>' +
      '</sheetView></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="15"/>' +
      cols +
      '<sheetData>' + rows.join('') + '</sheetData>' +
      mergeXml +
      '<printOptions horizontalCentered="1"/>' +
      '<pageMargins left="0.3" right="0.3" top="0.45" bottom="0.45" header="0.25" footer="0.25"/>' +
      '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
      '<headerFooter><oddFooter>&amp;L' + xesc('Alex Apparels') + '&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>' +
      '</worksheet>';

    return { xml: xml, dyn: dyn };
  }

  function stamp(snap) {
    var d = snap.generatedAt || new Date();
    var dd = ('0' + d.getDate()).slice(-2);
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var hh = ('0' + d.getHours()).slice(-2);
    var mm = ('0' + d.getMinutes()).slice(-2);
    return dd + ' ' + months[d.getMonth()] + ' ' + d.getFullYear() + ' ' + hh + ':' + mm;
  }

  /* ---------- sheet 2: summary ---------- */
  function sheetSummary(snap) {
    var rows = [];
    var r = 1;
    rows.push(rowXml(r, [{ v: 'Shift summary', s: S.title }], 24));
    rows.push(rowXml(r + 1, [{ v: snap.dateLabel + ' · ' + (snap.hall || '—') + ' · ' + (snap.dept || '—'), s: S.note }], 18));

    r = 3;
    rows.push(rowXml(r, [
      { v: 'Actual', s: S.head }, { v: 'Day target', s: S.head }, { v: 'Achievement', s: S.head },
      { v: 'Remaining', s: S.head }, { v: 'Pace', s: S.head }
    ], 26));
    rows.push(rowXml(r + 1, [
      { v: snap.totals.actual, s: S.num },
      { v: snap.totals.target || 0, s: S.num },
      { v: snap.totals.attain == null ? '—' : snap.totals.attain, s: snap.totals.attain == null ? S.center : S.pct },
      { v: Math.max(0, (snap.totals.target || 0) - snap.totals.actual), s: S.num },
      { v: snap.pace ? snap.pace.text : '—', s: S.center }
    ], 20));

    r = 6;
    rows.push(rowXml(r, [{ v: 'By hour', s: S.h2 }], 22));
    r++;
    rows.push(rowXml(r, [
      { v: 'Hour', s: S.head }, { v: 'Actual', s: S.head }, { v: 'Target', s: S.head }, { v: 'Attain %', s: S.head }
    ], 24));
    r++;
    snap.hours.forEach(function (h) {
      var a = snap.totals.perHour[h] || 0;
      var t = snap.totals.perHourTarget || 0;
      rows.push(rowXml(r, [
        { v: snap.labels[h], s: S.center },
        { v: a, s: S.num },
        { v: t, s: S.num },
        { v: t ? a / t : '', s: t ? S.pct : S.center }
      ], 16));
      r++;
    });
    rows.push(rowXml(r, [
      { v: 'Total', s: S.totText },
      { v: snap.totals.actual, s: S.totNum },
      { v: snap.totals.target || 0, s: S.totNum },
      { v: snap.totals.attain == null ? '' : snap.totals.attain, s: snap.totals.attain == null ? S.totNum : S.totPct }
    ], 18));

    var cols = '<cols>' +
      '<col min="1" max="1" width="14" customWidth="1"/>' +
      '<col min="2" max="2" width="14" customWidth="1"/>' +
      '<col min="3" max="3" width="14" customWidth="1"/>' +
      '<col min="4" max="4" width="14" customWidth="1"/>' +
      '<col min="5" max="5" width="18" customWidth="1"/>' +
      '</cols>';

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<dimension ref="A1:E' + r + '"/>' +
      '<sheetViews><sheetView workbookViewId="0"/></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="15"/>' +
      cols +
      '<sheetData>' + rows.join('') + '</sheetData>' +
      '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
      '<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>' +
      '</worksheet>';
  }

  /* ---------- package ---------- */
  function build(snap) {
    /* attach the cartons × pieces note to every hour cell first */
    snap.rows.forEach(function (rd) {
      snap.hours.forEach(function (h) {
        var c = rd.cells[h];
        if (!c) return;
        if (!c.pairs || !c.pairs.length) { c.note = ''; return; }
        var parts = c.pairs.map(function (p) {
          return (p[0] === '' ? '1' : p[0]) + '×' + p[1];
        });
        c.note = parts.length === 1 ? parts[0] : parts[0] + ' +' + (parts.length - 1);
      });
    });

    var report = sheetReport(snap, {});
    var summary = sheetSummary(snap);

    var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>';

    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';

    var workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' +
      '<sheet name="Hourly report" sheetId="1" r:id="rId1"/>' +
      '<sheet name="Summary" sheetId="2" r:id="rId2"/>' +
      '</sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">&apos;Hourly report&apos;!$8:$8</definedName></definedNames></workbook>';

    var wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    return zip([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rels },
      { name: 'xl/workbook.xml', data: workbook },
      { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
      { name: 'xl/styles.xml', data: buildStyles(report.dyn) },
      { name: 'xl/worksheets/sheet1.xml', data: report.xml },
      { name: 'xl/worksheets/sheet2.xml', data: summary }
    ]);
  }

  return { build: build, zip: zip };
})();
