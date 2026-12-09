/*
 * Superstore Field Guide: "The Leak".
 * One central metaphor: profit is liquid. Every profitable order line pours profit into the pool,
 * every losing line drains some back out. The app follows it from earned, to kept, to drained.
 *
 * Data: one query to the workbook's "Sample - Superstore" datasource through the Tableau
 * Extensions API, at order-line grain (order x product type x discount). Everything else is
 * computed here, so the segment control filters every number client-side.
 * Every data string is escaped before it reaches the DOM.
 */
(function () {
  'use strict';

  var root = document.getElementById('app');
  var DS_NAME = 'Sample - Superstore';
  var ASSETS = window.__ASSET_BASE || 'src/';
  var REDUCE = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
    'September', 'October', 'November', 'December'];
  var CATS = ['Furniture', 'Office Supplies', 'Technology'];
  var SEGS = ['All', 'Consumer', 'Corporate', 'Home Office'];
  var C = {
    you: '#9d9af1', gain: '#5cc49a', loss: '#d2507a', time: '#f9dca4',
    g1: '#5f6878', g2: '#3c4350', grid: '#1c2739', inkH: '#f2f3f5', inkT: '#d1d6df', inkL: '#a3acba', bg: '#050c18'
  };
  // Mark geometry (Vizmith chart library + dataviz skill)
  var G = { slot: 0.55, barMax: 32, radius: 0, dot: 6, stem: 2 };

  var S = { seg: 'All', sel: null, hoverCat: null, cap: 20, walk: 0, region: null, topPct: 20,
    cmp: 'avg', cmpOpen: false, pop: null };
  var ALL = [];
  var D = null;
  var loadedAt = null;

  // ------------------------------------------------------------ helpers
  function num(v) {
    if (v === null || v === undefined || v === '') { return 0; }
    if (typeof v === 'number') { return v; }
    if (typeof v === 'object' && 'value' in v) { return num(v.value); }
    var n = parseFloat(String(v).replace(/[^0-9eE.+-]/g, ''));
    return isNaN(n) ? 0 : n;
  }
  function str(v) {
    if (v === null || v === undefined) { return ''; }
    if (typeof v === 'object' && 'value' in v) { return str(v.value); }
    return String(v);
  }
  function pick(row, keys) {
    for (var i = 0; i < keys.length; i++) { if (row[keys[i]] !== undefined) { return row[keys[i]]; } }
    return undefined;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function money(v) {
    var a = Math.abs(v), s;
    if (a >= 1e6) { s = '$' + (a / 1e6).toFixed(2) + 'M'; }
    else if (a >= 9995) { s = '$' + Math.round(a / 1e3) + 'K'; }
    else if (a >= 1000) { s = '$' + (a / 1e3).toFixed(1) + 'K'; }
    else { s = '$' + Math.round(a); }
    return (v < 0 && Math.round(a) > 0 ? '−' : '') + s;
  }
  function smoney(v) { return (v > 0 ? '+' : '') + money(v); }
  function pct(v, d) { return (v * 100).toFixed(d || 0) + '%'; }
  function int(v) { return Math.round(v).toLocaleString('en-US'); }
  function cents(v) { return (v * 100).toFixed(1) + '¢'; }
  function f1(v) { return Math.round(v * 10) / 10; }
  // Signed value. Big text wears the colour; small text keeps ink and wears a coloured arrow
  // (the loss colour does not reach 4.5:1 on the dark ground).
  function sig(v, text, big) {
    var cls = v < 0 ? 'neg' : 'pos';
    if (big) { return '<span class="' + cls + '">' + text + '</span>'; }
    return '<span class="nw"><i class="arr ' + cls + '">' + (v < 0 ? '▼' : '▲') + '</i>' + text + '</span>';
  }
  function niceStep(span, count) {
    var raw = span / Math.max(1, count), mag = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  function ticks(lo, hi, count) {
    var st = niceStep(hi - lo, count), out = [];
    for (var v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) { out.push(Math.round(v * 1e6) / 1e6); }
    return out;
  }
  function seeded(seed) { var s = seed; return function () { s = (s * 9301 + 49297) % 233280; return s / 233280; }; }
  // Column with square corners (G.radius 0).
  function colPath(x, y0, y1, w) {
    var top = Math.min(y0, y1), bot = Math.max(y0, y1), h = bot - top;
    var r = Math.min(G.radius, h, w / 2), l = x - w / 2, rr = x + w / 2;
    if (h <= 0) { return ''; }
    if (y1 < y0) { // grows up: round the top
      return 'M' + l + ',' + bot + 'V' + (top + r) + 'Q' + l + ',' + top + ' ' + (l + r) + ',' + top +
        'H' + (rr - r) + 'Q' + rr + ',' + top + ' ' + rr + ',' + (top + r) + 'V' + bot + 'Z';
    }
    return 'M' + l + ',' + top + 'V' + (bot - r) + 'Q' + l + ',' + bot + ' ' + (l + r) + ',' + bot +
      'H' + (rr - r) + 'Q' + rr + ',' + bot + ' ' + rr + ',' + (bot - r) + 'V' + top + 'Z';
  }
  // Horizontal bar with square corners (G.radius 0).
  function hbarPath(x0, x1, yc, h) {
    var l = Math.min(x0, x1), r = Math.max(x0, x1), w = r - l, rad = Math.min(G.radius, w, h / 2), t = yc - h / 2, b = yc + h / 2;
    if (w <= 0) { return ''; }
    if (x1 > x0) {
      return 'M' + l + ',' + t + 'H' + (r - rad) + 'Q' + r + ',' + t + ' ' + r + ',' + (t + rad) + 'V' + (b - rad) +
        'Q' + r + ',' + b + ' ' + (r - rad) + ',' + b + 'H' + l + 'Z';
    }
    return 'M' + r + ',' + t + 'H' + (l + rad) + 'Q' + l + ',' + t + ' ' + l + ',' + (t + rad) + 'V' + (b - rad) +
      'Q' + l + ',' + b + ' ' + (l + rad) + ',' + b + 'H' + r + 'Z';
  }

  // ------------------------------------------------------------ tooltip (one component)
  var TIPS = {};
  var tipN = 0;
  function tipId(fn) { tipN += 1; var id = 't' + tipN; TIPS[id] = fn; return id; }
  var tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'status');
  function showTip(evt, id) {
    var fn = TIPS[id];
    if (!fn) { return; }
    var c = fn();
    var h = '<b>' + esc(c[0]) + '</b>' + c[1].map(function (r) {
      return '<div class="r"><span>' + esc(r[0]) + '</span><span>' + esc(r[1]) + '</span></div>';
    }).join('') + (c[2] ? '<div class="foot-note">' + esc(c[2]) + '</div>' : '');
    tip.innerHTML = h;
    tip.classList.add('on');
    var w = tip.offsetWidth, hh = tip.offsetHeight;
    var x = evt.clientX + 16, y = evt.clientY + 16;
    if (x + w > window.innerWidth - 8) { x = evt.clientX - w - 16; }
    if (y + hh > window.innerHeight - 8) { y = evt.clientY - hh - 16; }
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  function hideTip() { tip.classList.remove('on'); }
  function tipRows(t) {
    return [['Sales', money(t.sales)], ['Earned on profitable lines', smoney(t.earned)],
      ['Drained by losing lines', money(t.drained)], ['Profit kept', smoney(t.profit)],
      ['Margin', pct(t.margin, 1)], ['Lines that lost money', int(t.losing) + ' of ' + int(t.lines)]];
  }

  // ------------------------------------------------------------ data access
  function getDataSources() {
    var wb = tableau.extensions.workbook;
    if (wb && typeof wb.getAllDataSourcesAsync === 'function') { return wb.getAllDataSourcesAsync(); }
    var wc = tableau.extensions.worksheetContent;
    if (wc && wc.worksheet && typeof wc.worksheet.getDataSourcesAsync === 'function') { return wc.worksheet.getDataSourcesAsync(); }
    return Promise.resolve([]);
  }
  function findDataSource(list) {
    var found = null;
    (list || []).forEach(function (ds) { if (ds && ds.name === DS_NAME) { found = ds; } });
    return found || ((list && list.length) ? list[0] : null);
  }
  function F(caption, fn, alias) { return { fieldCaption: caption, 'function': fn, fieldAlias: alias }; }
  function Dm(caption, alias) { return { fieldCaption: caption, fieldAlias: alias }; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  var KEYS = [Dm('Segment', 'seg'), Dm('Order ID', 'oid'), Dm('Customer ID', 'cid'), Dm('Customer Name', 'nm'),
    Dm('Region', 'reg'), Dm('State/Province', 'st'), Dm('Category', 'cat'), Dm('Sub-Category', 'sub'),
    F('Order Date', 'YEAR', 'yr'), F('Order Date', 'MONTH', 'mo')];
  var MEASURES = [F('Sales', 'SUM', 'sales'), F('Profit', 'SUM', 'profit')];
  var VARIANTS = [
    KEYS.concat([{ fieldCaption: 'Discount level', calculation: 'ROUND([Discount]*100)', fieldAlias: 'disc' }], MEASURES),
    KEYS.concat([Dm('Discount', 'disc')], MEASURES)
  ];
  function runFirst(ds) {
    function pass() {
      var i = 0;
      function attempt() {
        return ds.queryAsync({ fields: VARIANTS[i] }).then(function (res) {
          return res && Array.isArray(res.data) ? res.data : [];
        }).catch(function (err) {
          i += 1;
          if (i < VARIANTS.length) { return attempt(); }
          throw err;
        });
      }
      return attempt();
    }
    return pass().catch(function () { return wait(900).then(pass); });
  }
  function errText(err) { return (err && (err.message || err.errorCode)) || String(err); }
  function norm(rows) {
    return rows.map(function (r) {
      var d = num(pick(r, ['disc', 'Discount level', 'Discount']));
      return {
        seg: str(pick(r, ['seg', 'Segment'])), oid: str(pick(r, ['oid', 'Order ID'])),
        cid: str(pick(r, ['cid', 'Customer ID'])), nm: str(pick(r, ['nm', 'Customer Name'])),
        reg: str(pick(r, ['reg', 'Region'])), st: str(pick(r, ['st', 'State/Province'])),
        cat: str(pick(r, ['cat', 'Category'])), sub: str(pick(r, ['sub', 'Sub-Category'])),
        yr: num(pick(r, ['yr', 'YEAR(Order Date)'])), mo: num(pick(r, ['mo', 'MONTH(Order Date)'])),
        disc: d <= 1 && d > 0 && String(d).indexOf('.') >= 0 ? Math.round(d * 100) : Math.round(d),
        sales: num(pick(r, ['sales', 'SUM(Sales)'])), profit: num(pick(r, ['profit', 'SUM(Profit)']))
      };
    });
  }

  // ------------------------------------------------------------ derive
  function tally(rows) {
    var t = { sales: 0, profit: 0, earned: 0, drained: 0, lines: 0, losing: 0, list: 0 };
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      t.sales += r.sales; t.profit += r.profit; t.lines += 1;
      if (r.profit >= 0) { t.earned += r.profit; } else { t.drained += r.profit; t.losing += 1; }
      t.list += r.disc < 100 ? r.sales / (1 - r.disc / 100) : r.sales;
    }
    t.margin = t.sales ? t.profit / t.sales : 0;
    t.avgDisc = t.list ? 1 - t.sales / t.list : 0;
    t.giveBack = t.earned ? -t.drained / t.earned : 0;
    return t;
  }
  function groupBy(rows, key) {
    var m = {}, order = [];
    rows.forEach(function (r) { var k = r[key]; if (!m[k]) { m[k] = []; order.push(k); } m[k].push(r); });
    return { m: m, keys: order };
  }
  function derive() {
    var rows = S.seg === 'All' ? ALL : ALL.filter(function (r) { return r.seg === S.seg; });
    D = { rows: rows, tot: tally(rows) };
    var gy = groupBy(rows, 'yr');
    D.years = gy.keys.sort().map(function (y) {
      var t = tally(gy.m[y]);
      var o = {}; gy.m[y].forEach(function (r) { o[r.oid] = 1; });
      t.orders = Object.keys(o).length;
      var mo = []; for (var i = 0; i < 12; i++) { mo.push(0); }
      gy.m[y].forEach(function (r) { mo[r.mo - 1] += r.sales; });
      return { y: +y, t: t, months: mo };
    });
    var gs = groupBy(rows, 'sub');
    D.subs = gs.keys.map(function (s) { return { sub: s, cat: gs.m[s][0].cat, t: tally(gs.m[s]) }; });
    D.subMap = {}; D.subs.forEach(function (s) { D.subMap[s.sub] = s; });
    var gd = groupBy(rows, 'disc');
    D.discs = gd.keys.map(Number).sort(function (a, b) { return a - b; }).map(function (d) { return { d: d, rows: gd.m[d], t: tally(gd.m[d]) }; });
    var gr = groupBy(rows, 'reg');
    D.regions = gr.keys.sort().map(function (k) {
      var gst = groupBy(gr.m[k], 'st');
      return { reg: k, t: tally(gr.m[k]), states: gst.keys.map(function (s) { return { st: s, t: tally(gst.m[s]) }; })
        .sort(function (a, b) { return b.t.profit - a.t.profit; }) };
    });
    var gc = groupBy(rows, 'cid');
    D.custs = gc.keys.map(function (k) {
      var t = tally(gc.m[k]), o = {};
      gc.m[k].forEach(function (r) { o[r.oid] = 1; });
      return { cid: k, nm: gc.m[k][0].nm, profit: t.profit, sales: t.sales, orders: Object.keys(o).length };
    }).sort(function (a, b) { return b.profit - a.profit; });
    if (!S.sel || !D.subMap[S.sel]) { S.sel = worstSub(); }
    if (!S.region || !D.regions.some(function (r) { return r.reg === S.region; })) {
      S.region = D.regions.slice().sort(function (a, b) { return a.t.margin - b.t.margin; })[0].reg;
    }
  }
  function worstSub() { return D.subs.slice().sort(function (a, b) { return a.t.drained - b.t.drained; })[0].sub; }
  function orderedSubs() {
    var out = [];
    CATS.concat(D.subs.map(function (s) { return s.cat; })).forEach(function (c) {
      if (out.some(function (s) { return s.cat === c; })) { return; }
      D.subs.filter(function (s) { return s.cat === c; }).sort(function (a, b) { return a.t.drained - b.t.drained; })
        .forEach(function (s) { out.push(s); });
    });
    return out;
  }
  function subTip(s) {
    return function () {
      return [s.sub + ' · ' + s.cat, tipRows(s.t).concat([['Average discount', pct(s.t.avgDisc)]]),
        'Gives back ' + pct(s.t.giveBack) + ' of what its profitable lines earn.'];
    };
  }

  // ------------------------------------------------------------ the tank (one component)
  // Draws a vessel: a dashed full line (everything the profitable lines earned), green water
  // (the profit kept) and a hatched red band (what drained away). Used by the hero, the
  // simulator, the regions and the comparison.
  var tankN = 0;
  function tank(o) {
    // o: x, y, w, h, r, earned, kept, ghost (optional fraction line), floor (bool: draw floor), motes
    tankN += 1;
    var id = 'tk' + tankN, x = o.x, y = o.y, w = o.w, h = o.h, r = o.r || Math.min(10, w / 10);
    var frac = o.earned > 0 ? Math.max(0, Math.min(1, o.kept / o.earned)) : 0;
    var yW = y + h - h * frac;
    var shape = 'M' + x + ',' + y + 'V' + (y + h - r) + 'Q' + x + ',' + (y + h) + ' ' + (x + r) + ',' + (y + h) +
      'H' + (x + w - r) + 'Q' + (x + w) + ',' + (y + h) + ' ' + (x + w) + ',' + (y + h - r) + 'V' + y;
    var amp = o.amp === undefined ? 4 : o.amp, per = 120, wave = 'M' + (x - per * 2) + ',' + yW;
    for (var wx = x - per * 2; wx < x + w + per * 2; wx += per) {
      wave += 'Q' + (wx + per / 4) + ',' + (yW - amp) + ' ' + (wx + per / 2) + ',' + yW + 'T' + (wx + per) + ',' + yW;
    }
    var waveFill = wave + 'V' + (y + h + 10) + 'H' + (x - per * 2) + 'Z';
    var s = '<defs><clipPath id="' + id + '"><path d="' + shape + 'Z"/></clipPath>' +
      '<pattern id="' + id + 'h" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
      '<line x1="0" y1="0" x2="0" y2="7" stroke="' + C.loss + '" stroke-width="1.5" stroke-opacity=".55"/></pattern></defs>';
    s += '<path d="' + shape + 'Z" fill="rgba(242,243,245,.025)"/>';
    s += '<g clip-path="url(#' + id + ')">';
    if (o.kept < o.earned) { s += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + (yW - y) + '" fill="url(#' + id + 'h)"/>'; }
    if (frac > 0) {
      s += '<g class="' + (REDUCE ? '' : 'wave') + '"><path d="' + waveFill + '" fill="' + C.gain + '" fill-opacity=".2"/>' +
        '<path d="' + wave + '" fill="none" stroke="' + C.gain + '" stroke-width="2"/></g>';
      if (o.motes && !REDUCE) {
        var rnd = seeded(7 + tankN);
        for (var m = 0; m < o.motes; m++) {
          var mx = x + 20 + rnd() * (w - 40), mr = 1.5 + rnd() * 3, dur = 5 + rnd() * 7;
          s += '<circle class="mote" cx="' + f1(mx) + '" cy="' + (y + h - 4) + '" r="' + f1(mr) + '" fill="none" stroke="' + C.gain +
            '" stroke-opacity=".7" style="--d:' + f1(dur) + 's;--dl:-' + f1(rnd() * dur) + 's;--h:' + f1(-(y + h - yW) + 6) + 'px"/>';
        }
      }
    }
    if (o.ghost !== undefined && o.ghost !== null) {
      var yg = y + h - h * Math.max(0, Math.min(1, o.ghost));
      s += '<line x1="' + x + '" x2="' + (x + w) + '" y1="' + yg + '" y2="' + yg + '" stroke="' + C.inkT + '" stroke-width="1.5" stroke-dasharray="2 4"/>';
    }
    s += '</g>';
    s += '<line x1="' + x + '" x2="' + (x + w) + '" y1="' + y + '" y2="' + y + '" stroke="' + C.inkL + '" stroke-width="1.5" stroke-dasharray="5 5"/>';
    s += '<path d="' + shape + '" fill="none" stroke="' + C.g1 + '" stroke-width="1.5"/>';
    return { svg: s, yW: yW, frac: frac };
  }
  function miniTank(w, h, earned, kept, ghost) {
    var t = tank({ x: 1, y: 6, w: w - 2, h: h - 8, r: Math.min(8, w / 10), earned: earned, kept: kept, ghost: ghost, amp: 3, motes: 4 });
    return '<svg width="' + w + '" height="' + h + '" aria-hidden="true">' + t.svg + '</svg>';
  }

  // ------------------------------------------------------------ shell
  function buildShell() {
    root.innerHTML =
      '<div class="frame">' +
      '<header class="brand">' +
        '<span class="brand-app"><b>Superstore</b> Field Guide</span>' +
        '<span class="brand-space"></span>' +
        '<span class="brand-source" id="src"></span>' +
      '</header>' +
      '<section class="hero" aria-label="The leak">' +
        '<div class="segbar" id="segbar"></div>' +
        '<div class="hero-top">' +
          '<p class="intro rise-in" id="intro"></p>' +
          '<h1 class="serif rise-in">Where does the profit <em>slip away</em>?</h1>' +
          '<div class="heronum rise-in" id="heronum" style="animation-delay:.15s"></div>' +
        '</div>' +
        '<div class="hboxes rise-in" style="animation-delay:.25s">' +
          '<div class="hbox panel"><span class="label time">How to read</span>' + keyHtml() + '</div>' +
          '<div class="hbox panel"><span class="label time">Glossary</span>' + defsHtml() + '</div>' +
        '</div>' +
        '<div class="leak-wrap">' +
          '<span class="swipe">Swipe the chart to see every product →</span>' +
          '<div class="leak-scroll"><div class="chart" id="leak"></div></div>' +
        '</div>' +
        '<div class="picker">' +
          '<div class="picker-l">' +
            '<span class="label">Every product</span>' +
            '<p class="note">Pick a product to highlight it in the leak above, or hover over a category name to light up all of its products.</p>' +
            '<div class="chips" id="chips" role="group" aria-label="Pick a product"></div>' +
          '</div>' +
          '<div class="sel panel" id="sel"></div>' +
        '</div>' +
      '</section>' +
      '<section class="facts" id="facts" aria-label="Key facts"></section>' +
      chapterShell('growth', 1, 'Growth', 'Is the pool <em>filling faster</em>?') +
      chapterShell('cliff', 2, 'The discount cliff', 'How deep a discount is <em>too deep</em>?') +
      chapterShell('products', 3, 'Products', 'Which products <em>spring the leaks</em>?') +
      chapterShell('regions', 4, 'Regions', 'Where does the margin <em>seep out</em>?') +
      chapterShell('customers', 5, 'Customers', 'Whose orders <em>keep it full</em>?') +
      '<section class="chapter" id="compare" aria-label="Side by side comparisons"></section>' +
      '<footer class="foot">' +
        '<span>Built from Sample - Superstore, which covers sales activity from 3 January 2023 to 30 December 2026.</span>' +
        '<span class="foot-space"></span>' +
        '<div class="sig" aria-label="VizSight Analytics. Designed by Chimdi Nwosu"><img src="' + ASSETS + 'vizsight-logo.svg" alt="VizSight Analytics logo"/>' +
        '<div><b>VizSight Analytics</b><span>Designed by Chimdi Nwosu</span></div></div></footer>' +
      '</div>';
    document.body.appendChild(tip);
  }
  function chapterShell(id, n, eyebrow, title) {
    return '<section class="chapter" id="ch-' + id + '" aria-label="' + esc(eyebrow) + '">' +
      '<div class="ch-head"><div class="ch-titles">' +
      '<span class="eyebrow">' + n + ' · ' + esc(eyebrow) + '</span>' +
      '<h2 class="serif">' + title + '</h2>' +
      '<p class="lede" id="lede-' + id + '"></p></div></div>' +
      '<div id="body-' + id + '"></div></section>';
  }
  function keyHtml() {
    return '<div class="key">' +
      '<svg width="40" height="18" aria-hidden="true"><line x1="2" x2="38" y1="9" y2="9" stroke="' + C.inkL + '" stroke-width="1.5" stroke-dasharray="5 5"/></svg>' +
      '<span><b>Dashed line:</b> full. Everything the profitable order lines earned.</span>' +
      '<svg width="40" height="22" aria-hidden="true"><rect x="2" y="6" width="36" height="14" fill="' + C.gain + '" fill-opacity=".2"/><path d="M2,6Q11,2 20,6T38,6" fill="none" stroke="' + C.gain + '" stroke-width="2"/></svg>' +
      '<span><b>Green water:</b> the profit Superstore kept.</span>' +
      '<svg width="40" height="22" aria-hidden="true"><defs><pattern id="kh" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="' + C.loss + '" stroke-width="1.5" stroke-opacity=".55"/></pattern></defs><rect x="2" y="2" width="36" height="18" fill="url(#kh)"/></svg>' +
      '<span><b>Red hatching:</b> the part that drained away.</span>' +
      '<svg width="40" height="34" aria-hidden="true"><circle cx="20" cy="4" r="3.5" fill="' + C.bg + '" stroke="' + C.loss + '" stroke-width="1.5"/><line x1="20" x2="20" y1="8" y2="16" stroke="' + C.loss + '" stroke-width="2"/><path d="' + colPath(20, 17, 33, 12) + '" fill="' + C.loss + '"/></svg>' +
      '<span><b>Drip and puddle:</b> what one product lost. Longer means more.</span>' +
      '<svg width="40" height="22" aria-hidden="true"><circle cx="20" cy="11" r="8" fill="none" stroke="' + C.you + '" stroke-width="2"/></svg>' +
      '<span><b>Purple:</b> the product you picked.</span>' +
      '</div>';
  }
  function defsHtml() {
    return '<dl class="defs">' +
      '<dt>Order line</dt><dd>One type of product on one order, such as the chairs on a single order.</dd>' +
      '<dt>Losing line</dt><dd>An order line that sold for less than it cost Superstore.</dd>' +
      '<dt>Profit kept</dt><dd>What the profitable lines earned, minus what the losing lines lost.</dd>' +
      '<dt>Discount</dt><dd>The cut from the list price. 20% off means the shopper paid 80%.</dd>' +
      '<dt>Margin</dt><dd>Profit kept as a share of sales: 12% keeps 12¢ per dollar.</dd>' +
      '</dl>';
  }

  // ------------------------------------------------------------ hero
  function renderTop() {
    $('#src').textContent = 'Sample - Superstore · extract';
    $('#segbar').innerHTML = '<span class="segbar-label">Customers</span><div class="btns" role="group" aria-label="Customer segment">' +
      SEGS.map(function (s) {
        return '<button type="button" class="btn sm" data-act="seg" data-v="' + esc(s) + '" aria-pressed="' + (S.seg === s) + '">' +
          (s === 'All' ? 'Everyone' : esc(s)) + '</button>';
      }).join('') + '</div>';
    var t = D.tot, y0 = D.years[0], y1 = D.years[D.years.length - 1], yp = D.years[D.years.length - 2];
    var introFor = function (seg) {
      var who = seg === 'All' ? 'Superstore' : 'Superstore’s ' + seg + ' customers';
      return esc(who) + ' bought <b>' + money(t.sales) + '</b> of furniture, office supplies and technology between ' +
        y0.y + ' and ' + y1.y + ' so most order lines contributed profit into the pool. Some drained it back out, and these were usually the ones that sold at a deep discount. ' +
        'This guide follows Superstore’s profit from the moment it’s earned to the moment it slips away.';
    };
    // The longest group's wording sits hidden underneath, so the intro keeps one height and the title never moves.
    var longest = SEGS.reduce(function (a, b) { return b.length > a.length ? b : a; }, 'All');
    $('#intro').innerHTML = '<span class="intro-size" aria-hidden="true">' + introFor(longest) + '</span><span>' + introFor(S.seg) + '</span>';
    var chg = yp && yp.t.profit ? (y1.t.profit - yp.t.profit) / Math.abs(yp.t.profit) : 0;
    $('#heronum').innerHTML =
      '<span class="label">Profit kept, ' + y0.y + '–' + y1.y + '</span>' +
      '<span class="heronum-n" data-tip="' + tipId(function () { return ['Profit kept', tipRows(t)]; }) + '">' + money(t.profit) + '</span>' +
      '<span class="heronum-sub">' + cents(t.margin) + ' of every sales dollar · <button type="button" class="linkbtn" data-act="pop" data-v="kept" aria-expanded="' + (S.pop === 'kept') + '">How is it counted?</button></span>' +
      (S.pop === 'kept' ? '<div class="pop" role="dialog" aria-label="How profit kept is counted" style="top:100%;right:0;width:360px">' +
        '<div class="pop-head"><span class="label">How profit kept is counted</span><button type="button" class="btn sm icon" data-act="pop" data-v="" aria-label="Close">✕</button></div>' +
        '<span class="small" style="color:var(--ink-b)">The profitable order lines earned <b>' + money(t.earned) + '</b>. The losing lines lost <b>' + money(-t.drained) +
        '</b>. What’s left, <b>' + money(t.profit) + '</b>, is the profit kept.</span></div>' : '') +
      '<span class="heronum-chg" style="color:' + (chg < 0 ? 'var(--ink-t)' : 'var(--gain)') + '"><i class="arr ' + (chg < 0 ? 'neg' : 'pos') + '">' + (chg < 0 ? '▼' : '▲') + '</i> ' + pct(Math.abs(chg)) +
      ' <span>' + (chg < 0 ? 'less' : 'more') + ' kept in ' + y1.y + ' than in ' + yp.y + '</span></span>';
  }

  function renderLeak() {
    var box = $('#leak');
    var W = Math.max(880, box.parentNode.clientWidth), inset = 2;
    var t = D.tot, subs = orderedSubs();
    var yT = 64, yB = 300, yBar = 352, Hb = 170;
    var gapU = 1, units = subs.length + gapU * (CATS.length - 1);
    var x0 = inset + 36, x1 = W - inset - 36, unit = (x1 - x0) / units;
    var xs = {}, u = 0, prev = null, groups = [];
    subs.forEach(function (s) {
      if (prev !== null && s.cat !== prev) { u += gapU; }
      if (s.cat !== prev) { groups.push({ cat: s.cat, xs: [] }); }
      prev = s.cat;
      xs[s.sub] = x0 + unit * (u + 0.5);
      groups[groups.length - 1].xs.push(xs[s.sub]);
      u += 1;
    });
    var maxDr = Math.max.apply(null, subs.map(function (s) { return -s.t.drained; }).concat([1]));
    var bw = Math.min(G.barMax, unit * G.slot);
    var tk = tank({ x: inset, y: yT, w: W - inset * 2, h: yB - yT, r: 12, earned: t.earned, kept: t.profit, motes: 26 });

    var svg = '', ov = '';
    // group brackets + labels
    groups.forEach(function (g) {
      var a = Math.min.apply(null, g.xs) - unit * 0.4, b = Math.max.apply(null, g.xs) + unit * 0.4;
      svg += '<path d="M' + a + ',' + 44 + 'V38H' + b + 'V44" fill="none" stroke="' + C.g2 + '" stroke-width="1"/>';
      ov += '<span class="grp" role="button" tabindex="0" data-catlabel="' + esc(g.cat) + '" aria-label="Highlight ' + esc(g.cat) + ' products" style="left:' + f1((a + b) / 2) + 'px;top:4px"><span>' + esc(g.cat) + '</span></span>';
    });
    svg += '<g data-tip="' + tipId(function () { return ['The profit pool', tipRows(t)]; }) + '">' + tk.svg + '</g>';
    // tank labels
    ov += '<div class="olab tank-label" style="left:' + (inset + 22) + 'px;top:' + (yT + 12) + 'px"><span class="sm" style="color:var(--ink-l)">FULL LINE</span><span class="big" style="color:var(--ink-h)">' +
      money(t.earned) + '</span><span class="sm">earned by profitable lines</span></div>';
    ov += '<div class="olab tank-label r" style="left:' + (W - inset - 22) + 'px;top:' + (yT + 12) + 'px"><span class="big neg">' + money(t.drained) +
      ' drained</span><span class="sm">' + cents(t.giveBack) + ' of every profit dollar earned</span></div>';
    var keptTop = Math.min(yB - 52, tk.yW + 14);
    ov += '<div class="olab tank-label c" style="left:' + f1(W / 2) + 'px;top:' + keptTop + 'px"><span class="big pos">' + money(t.profit) +
      ' kept</span><span class="sm">' + pct(tk.frac) + ' of what was earned</span></div>';

    // holes, drips, puddles
    var labels = [];
    subs.forEach(function (s, i) {
      var x = xs[s.sub], dr = -s.t.drained, k = dr / maxDr;
      var hr = 2.5 + 5 * Math.sqrt(k), L = dr > 0 ? Math.max(4, Hb * k) : 0;
      var fall = yBar - yB - hr - 2, dur = 2.4 - 1.4 * Math.sqrt(k);
      var id = tipId(subTip(s));
      var g = '<g class="leakitem" data-sub="' + esc(s.sub) + '" data-cat="' + esc(s.cat) + '">';
      g += '<g class="ring"><circle cx="' + f1(x) + '" cy="' + yB + '" r="' + f1(hr + 7) + '" fill="none" stroke="' + C.you + '" stroke-width="2"/>';
      if (!REDUCE) {
        g += '<circle class="pulse" cx="' + f1(x) + '" cy="' + yB + '" r="' + f1(hr + 7) + '" fill="none" stroke="' + C.you + '" stroke-width="1.5" style="--r0:' + f1(hr + 7) + 'px;--r1:' + f1(hr + 26) + 'px"/>';
      }
      g += '</g>';
      if (dr > 0) {
        g += '<line x1="' + f1(x) + '" x2="' + f1(x) + '" y1="' + f1(yB + hr) + '" y2="' + yBar + '" stroke="' + C.loss + '" stroke-opacity=".45" stroke-width="' + f1(Math.max(1.5, hr * 0.7)) + '"/>';
        if (!REDUCE) {
          for (var d = 0; d < 3; d++) {
            g += '<circle class="drop" cx="' + f1(x) + '" cy="' + f1(yB + hr + 2) + '" r="' + f1(Math.max(1.8, hr * 0.45)) + '" fill="' + C.loss + '" style="--fall:' + f1(fall) + 'px;--d:' + f1(dur) + 's;--dl:-' + f1(d * dur / 3) + 's"/>';
          }
        }
        g += '<path class="bar" d="' + colPath(x, yBar, yBar + L, bw) + '" fill="' + C.loss + '"/>';
      }
      g += '<circle cx="' + f1(x) + '" cy="' + yB + '" r="' + f1(hr) + '" fill="' + C.bg + '" stroke="' + C.loss + '" stroke-width="1.5"/>';
      g += '<rect class="hit" data-act="pick" data-v="' + esc(s.sub) + '" data-tip="' + id + '" x="' + f1(x - unit / 2) + '" y="' + (yB - 14) + '" width="' + f1(unit) + '" height="' + f1(yBar + L - yB + 60) + '"/>';
      g += '</g>';
      svg += g;
      labels.push({ s: s, x: x, top: yBar + L + 8, w: Math.max(s.sub.length * 7, money(-dr).length * 7) + 8, h: 34 });
    });
    // label collision pass: push a label down until it clears every placed neighbour
    var placed = [];
    labels.forEach(function (lb) {
      var moved = true;
      while (moved) {
        moved = false;
        for (var j = 0; j < placed.length; j++) {
          var p = placed[j];
          if (Math.abs(p.x - lb.x) < (p.w + lb.w) / 2 + 4 && lb.top < p.top + p.h && lb.top + lb.h > p.top) {
            lb.top = p.top + p.h + 2; moved = true;
          }
        }
      }
      placed.push(lb);
    });
    var H = Math.max.apply(null, labels.map(function (l) { return l.top + l.h; })) + 8;
    labels.forEach(function (lb) {
      var dr = -lb.s.t.drained;
      ov += '<div class="lk-lbl" data-sub="' + esc(lb.s.sub) + '" data-cat="' + esc(lb.s.cat) + '" style="left:' + f1(lb.x) + 'px;top:' + f1(lb.top) + 'px">' +
        '<span class="n">' + esc(lb.s.sub) + '</span><span class="v">' + (dr > 0 ? sig(-1, money(dr)) : 'no leak') + '</span></div>';
    });

    box.style.width = W + 'px';
    box.style.height = H + 'px';
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" role="img" aria-label="The leak: a pool filled with the profit kept, with a drip below it for every product that loses money on some order lines">' +
      svg + '</svg><div class="ov">' + ov + '</div>';
  }

  function renderPicker() {
    var subs = D.subs.slice().sort(function (a, b) { return a.t.drained - b.t.drained; });
    $('#chips').innerHTML = subs.map(function (s) {
      return '<button type="button" class="btn you" data-act="pick" data-v="' + esc(s.sub) + '" data-sub="' + esc(s.sub) + '" data-cat="' + esc(s.cat) +
        '" aria-pressed="' + (S.sel === s.sub) + '">' + esc(s.sub) + '<span class="v">' + money(s.t.drained) + '</span></button>';
    }).join('');
    var s = D.subMap[S.sel], t = s.t, gb = t.giveBack;
    $('#sel').innerHTML =
      '<div class="sel-head"><span class="sel-name">' + esc(s.sub) + ' <span>· ' + esc(s.cat) + '</span></span></div>' +
      '<p class="sel-big"><span class="n neg">' + money(t.drained) + '</span><span class="serif">down the drain</span></p>' +
      '<div class="trio">' +
        '<div><span class="k">Earned</span><span class="n pos">' + smoney(t.earned) + '</span></div>' +
        '<div><span class="k">Drained</span><span class="n neg">' + money(t.drained) + '</span></div>' +
        '<div><span class="k">Kept</span><span class="n ' + (t.profit < 0 ? 'neg' : 'pos') + '">' + smoney(t.profit) + '</span></div>' +
      '</div>' +
      '<div class="meter" aria-hidden="true"><i style="width:' + Math.min(100, gb * 100).toFixed(1) + '%"></i></div>' +
      '<span class="small">' + (gb >= 1 ? 'Loses more than it earns: gives back <b>' + pct(gb) + '</b> of what its profitable lines make.'
        : 'Gives back <b>' + pct(gb) + '</b> of what its profitable lines earn.') + ' ' + int(t.losing) + ' of its ' + int(t.lines) + ' order lines lost money, at ' + pct(t.avgDisc) + ' off on average.</span>' +
      '<div class="btns"><button type="button" class="btn" data-act="goto" data-v="compare">Compare it</button>' +
      '<button type="button" class="btn" data-act="goto" data-v="ch-products">See every product</button></div>';
  }

  function renderFacts() {
    var t = D.tot, y0 = D.years[0].y, y1 = D.years[D.years.length - 1].y;
    var facts = [
      { l: 'Sales in', v: money(t.sales), c: '', n: 'What customers paid in ' + (y1 - y0 + 1) + ' years.' },
      { l: 'Earned', v: smoney(t.earned), c: 'pos', n: 'From ' + int(t.lines - t.losing) + ' profitable order lines.' },
      { l: 'Drained', v: money(t.drained), c: 'neg', n: 'Lost on ' + int(t.losing) + ' losing order lines.', btn: true },
      { l: 'Kept', v: money(t.profit), c: t.profit < 0 ? 'neg' : 'pos', n: 'A ' + pct(t.margin, 1) + ' margin on sales.' }
    ];
    $('#facts').innerHTML = facts.map(function (f, i) {
      return '<div class="fact rise-in" style="animation-delay:' + (i * 0.08) + 's"><span class="label">' + f.l + '</span>' +
        '<span class="fact-n ' + f.c + '" data-tip="' + tipId(function () { return [f.l, tipRows(t)]; }) + '">' + f.v + '</span>' +
        '<span class="fact-note">' + f.n + '</span>' +
        (f.btn ? '<button type="button" class="btn sm" data-act="goto" data-v="ch-cliff">Try plugging the leak</button>' : '') + '</div>';
    }).join('');
  }

  // ------------------------------------------------------------ chapter 1: growth
  function renderGrowth() {
    var Y = D.years, last = Y[Y.length - 1], prev = Y[Y.length - 2], first = Y[0];
    var lm = last.months.map(function (v, i) { return { i: i, v: v }; }).sort(function (a, b) { return b.v - a.v; }).slice(0, 3);
    var lmo = lm.map(function (m) { return m.i; }).sort(function (a, b) { return a - b; }).map(function (i) { return MONTHS_LONG[i]; });
    var dPrev = last.t.profit - prev.t.profit, dFirst = last.t.profit - first.t.profit;
    $('#lede-growth').innerHTML = 'Superstore kept <b>' + money(last.t.profit) + '</b> in profit in ' + last.y + ', which is ' +
      sig(dPrev, pct(Math.abs(dPrev / prev.t.profit))) + (dPrev >= 0 ? ' more' : ' less') + ' than in ' + prev.y +
      ' and ' + sig(dFirst, pct(Math.abs(dFirst / first.t.profit))) + (dFirst >= 0 ? ' more' : ' less') + ' than in ' + first.y +
      '. Sales peak late in the year, and ' + lmo[0] + ', ' + lmo[1] + ' and ' + lmo[2] + ' were ' + last.y + '’s busiest months.';
    var body = $('#body-growth');
    if (!body.firstChild) {
      body.innerHTML = '<div class="row2"><div class="col-main"><span class="chart-title">Earned and drained each year</span>' +
        '<p class="note">Green shows what each year’s profitable order lines earned, and red shows what its losing lines lost.</p>' +
        '<div class="chart" id="c-years"></div></div>' +
        '<div class="col-side"><span class="chart-title">The busy season: sales by month</span>' +
        '<p class="note">Each line is one year, and the shaded months are ' + last.y + '’s three busiest.</p>' +
        '<div class="chart" id="c-months"></div></div></div>';
    }
    // main: earned up, drained down
    var box = $('#c-years'), W = box.clientWidth, H = Math.round(Math.max(180, Math.min(420, W / 1.8)));
    var p = { l: 52, r: 8, t: 34, b: 30 }, iw = W - p.l - p.r, ih = H - p.t - p.b;
    var hi = Math.max.apply(null, Y.map(function (y) { return y.t.earned; })), lo = Math.min.apply(null, Y.map(function (y) { return y.t.drained; }));
    var tk = ticks(lo, hi, 5); hi = Math.max(hi, tk[tk.length - 1]); lo = Math.min(lo, tk[0]);
    var sy = function (v) { return p.t + ih * (hi - v) / (hi - lo); };
    var slot = iw / Y.length, bw = Math.min(G.barMax, slot * G.slot);
    var svg = '', ov = '';
    tk.forEach(function (v) {
      svg += '<line x1="' + p.l + '" x2="' + (W - p.r) + '" y1="' + f1(sy(v)) + '" y2="' + f1(sy(v)) + '" stroke="' + (v === 0 ? C.g1 : C.grid) + '"/>';
      ov += '<span class="olab r" style="left:' + (p.l - 8) + 'px;top:' + f1(sy(v) - 8) + 'px">' + money(v) + '</span>';
    });
    Y.forEach(function (y, i) {
      var x = p.l + slot * (i + 0.5);
      var id = tipId(function () { return [String(y.y), tipRows(y.t).concat([['Orders', int(y.t.orders)]])]; });
      svg += '<g data-tip="' + id + '"><rect x="' + f1(x - slot / 2) + '" y="' + p.t + '" width="' + f1(slot) + '" height="' + ih + '" fill="transparent"/>' +
        '<path class="grow" d="' + colPath(x, sy(0), sy(y.t.earned), bw) + '" fill="' + C.gain + '"/>' +
        '<path class="grow" d="' + colPath(x, sy(0), sy(y.t.drained), bw) + '" fill="' + C.loss + '"/></g>';
      ov += '<span class="olab c" style="left:' + f1(x) + 'px;top:' + f1(sy(y.t.earned) - 34) + 'px"><b style="color:var(--ink-t)">' + money(y.t.profit) + '</b><br>kept</span>';
      ov += '<span class="olab c" style="left:' + f1(x) + 'px;top:' + (H - p.b + 8) + 'px;color:var(--time);font-weight:700">' + y.y + '</span>';
    });
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" role="img" aria-label="Profit earned and drained by year">' + svg + '</svg><div class="ov">' + ov + '</div>';

    // companion: monthly sales lines
    var bx = $('#c-months'), Wc = bx.clientWidth, Hc = Math.round(Math.max(240, Math.min(380, Wc / 1.15)));
    var q = { l: 44, r: 8, t: 30, b: 28 }, cw = Wc - q.l - q.r, ch = Hc - q.t - q.b;
    var mx = 0; Y.forEach(function (y) { y.months.forEach(function (v) { mx = Math.max(mx, v); }); });
    var tk2 = ticks(0, mx, 4); mx = Math.max(mx, tk2[tk2.length - 1]);
    var sx = function (i) { return q.l + cw * i / 11; }, sy2 = function (v) { return q.t + ch * (1 - v / mx); };
    var s2 = '', o2 = '';
    lm.forEach(function (m) {
      var a = Math.max(q.l, sx(m.i) - cw / 22), b = Math.min(Wc - q.r, sx(m.i) + cw / 22);
      s2 += '<rect x="' + f1(a) + '" y="' + q.t + '" width="' + f1(b - a) + '" height="' + ch + '" fill="' + C.inkT + '" fill-opacity=".06"/>';
    });
    tk2.forEach(function (v) {
      s2 += '<line x1="' + q.l + '" x2="' + (Wc - q.r) + '" y1="' + f1(sy2(v)) + '" y2="' + f1(sy2(v)) + '" stroke="' + (v === 0 ? C.g1 : C.grid) + '"/>';
      o2 += '<span class="olab r" style="left:' + (q.l - 8) + 'px;top:' + f1(sy2(v) - 8) + 'px">' + money(v) + '</span>';
    });
    Y.forEach(function (y, k) {
      var isLast = k === Y.length - 1;
      var d = y.months.map(function (v, i) { return (i ? 'L' : 'M') + f1(sx(i)) + ',' + f1(sy2(v)); }).join('');
      s2 += '<path d="' + d + '" fill="none" stroke="' + (isLast ? C.time : C.g1) + '" stroke-width="' + (isLast ? 2 : 1.5) + '" stroke-linejoin="round"' + (isLast ? '' : ' stroke-opacity=".9"') + '/>';
    });
    [0, 3, 6, 9, 11].forEach(function (i) {
      o2 += '<span class="olab c" style="left:' + f1(sx(i)) + 'px;top:' + (Hc - q.b + 8) + 'px">' + MONTHS[i] + '</span>';
    });
    for (var i = 0; i < 12; i++) {
      (function (i) {
        var id = tipId(function () {
          return [MONTHS_LONG[i] + ' sales', Y.slice().reverse().map(function (y) { return [String(y.y), money(y.months[i])]; })];
        });
        s2 += '<g class="hx" data-tip="' + id + '"><rect x="' + f1(sx(i) - cw / 22) + '" y="' + q.t + '" width="' + f1(cw / 11) + '" height="' + ch + '" fill="transparent"/>' +
          '<line class="xh" x1="' + f1(sx(i)) + '" x2="' + f1(sx(i)) + '" y1="' + q.t + '" y2="' + (q.t + ch) + '" stroke="' + C.inkL + '"/>' +
          '<circle class="xh" cx="' + f1(sx(i)) + '" cy="' + f1(sy2(last.months[i])) + '" r="4" fill="' + C.time + '"/></g>';
      })(i);
    }
    o2 += '<span class="olab" style="left:' + q.l + 'px;top:0"><svg width="18" height="8" style="display:inline-block;vertical-align:middle"><line x1="0" x2="18" y1="4" y2="4" stroke="' + C.time + '" stroke-width="2"/></svg> ' + last.y +
      ' &nbsp; <svg width="18" height="8" style="display:inline-block;vertical-align:middle"><line x1="0" x2="18" y1="4" y2="4" stroke="' + C.g1 + '" stroke-width="1.5"/></svg> ' + first.y + '–' + prev.y + '</span>';
    bx.innerHTML = '<svg width="' + Wc + '" height="' + Hc + '" role="img" aria-label="Sales by month, one line per year">' + s2 + '</svg><div class="ov">' + o2 + '</div>';
  }

  // ------------------------------------------------------------ chapter 2: the discount cliff + simulator
  function simulate(cap, walk) {
    var kept = 0, sales = 0;
    D.rows.forEach(function (r) {
      if (r.disc > cap) {
        var list = r.sales / (1 - r.disc / 100), ns = list * (1 - cap / 100), np = r.profit + (ns - r.sales);
        kept += np * (1 - walk); sales += ns * (1 - walk);
      } else { kept += r.profit; sales += r.sales; }
    });
    return { kept: kept, sales: sales };
  }
  function breakEvenWalk(cap) {
    var lo = 0, hi = 1, base = D.tot.profit;
    if (simulate(cap, 1).kept >= base) { return 1; }
    if (simulate(cap, 0).kept <= base) { return 0; }
    for (var i = 0; i < 20; i++) { var m = (lo + hi) / 2; if (simulate(cap, m).kept > base) { lo = m; } else { hi = m; } }
    return lo;
  }
  function renderCliff() {
    var ds = D.discs, deep = ds.filter(function (d) { return d.d > 20; });
    var deepT = tally([].concat.apply([], deep.map(function (d) { return d.rows; })));
    var firstLoss = ds.filter(function (d) { return d.t.profit < 0; })[0];
    $('#lede-cliff').innerHTML = 'Every discount level up to 20% off still makes a profit. Past 20% the ground falls away, ' +
      (firstLoss ? 'so every level from ' + firstLoss.d + '% off loses money, and ' : 'and ') +
      'the order lines sold above 20% off lost <b>' + money(-deepT.profit) + '</b> between them.';
    var body = $('#body-cliff');
    if (!body.firstChild) {
      body.innerHTML = '<div class="row2"><div class="col-main"><span class="chart-title">Profit kept at each discount level</span>' +
        '<div class="ctrl"><span class="ctrl-k">Cap every discount at</span>' +
        '<div class="slider" style="flex:1 1 240px"><button type="button" class="btn icon" data-act="cap" data-v="-5" aria-label="Lower cap">−</button>' +
        '<input type="range" class="range" id="cap" min="0" max="80" step="5" aria-label="Discount cap, percent"/>' +
        '<button type="button" class="btn icon" data-act="cap" data-v="5" aria-label="Raise cap">+</button></div>' +
        '<span class="ctrl-v" id="cap-v"></span></div>' +
        '<p class="note">Drag the cap to plug every discount level to its right, and the simulator recounts the profit.</p>' +
        '<div class="chart" id="c-disc"></div></div>' +
        '<div class="col-side"><div class="sim panel" id="sim"></div></div></div>';
    }
    $('#cap').value = S.cap;
    $('#cap-v').textContent = S.cap + '%';
    var box = $('#c-disc'), W = box.clientWidth, H = Math.round(Math.max(180, Math.min(420, W / 1.8)));
    var p = { l: 52, r: 8, t: 30, b: 30 }, iw = W - p.l - p.r, ih = H - p.t - p.b;
    var hi = Math.max.apply(null, ds.map(function (d) { return d.t.profit; }).concat([0]));
    var lo = Math.min.apply(null, ds.map(function (d) { return d.t.profit; }).concat([0]));
    var tk = ticks(lo, hi, 5); hi = Math.max(hi, tk[tk.length - 1]); lo = Math.min(lo - (hi - lo) * 0.1, tk[0]);
    var sy = function (v) { return p.t + ih * (hi - v) / (hi - lo); };
    var slot = iw / ds.length, bw = Math.min(G.barMax, slot * G.slot);
    var svg = '', ov = '', capX = null;
    tk.forEach(function (v) {
      svg += '<line x1="' + p.l + '" x2="' + (W - p.r) + '" y1="' + f1(sy(v)) + '" y2="' + f1(sy(v)) + '" stroke="' + (v === 0 ? C.g1 : C.grid) + '"/>';
      ov += '<span class="olab r" style="left:' + (p.l - 8) + 'px;top:' + f1(sy(v) - 8) + 'px">' + money(v) + '</span>';
    });
    var minD = ds.reduce(function (a, b) { return b.t.profit < a.t.profit ? b : a; }, ds[0]);
    ds.forEach(function (d, i) {
      var x = p.l + slot * (i + 0.5), capped = d.d > S.cap;
      if (capped && capX === null) { capX = p.l + slot * i; }
      var id = tipId(function () {
        return [d.d + '% off', [['Order lines', int(d.t.lines)], ['Sales', money(d.t.sales)], ['Profit kept', smoney(d.t.profit)],
          ['Lines that lost money', pct(d.t.losing / d.t.lines)]], capped ? 'Plugged by your ' + S.cap + '% cap.' : ''];
      });
      var h = Math.abs(sy(d.t.profit) - sy(0));
      var y1 = h < 4 ? sy(0) + (d.t.profit < 0 ? 4 : -4) : sy(d.t.profit);
      svg += '<g data-tip="' + id + '" style="opacity:' + (capped ? 0.3 : 1) + ';transition:opacity .3s"><rect x="' + f1(x - slot / 2) + '" y="' + p.t + '" width="' + f1(slot) + '" height="' + ih + '" fill="transparent"/>' +
        '<path d="' + colPath(x, sy(0), y1, bw) + '" fill="' + (d.t.profit < 0 ? C.loss : C.gain) + '"/></g>';
      if (slot >= 34 || i % 2 === 0) { ov += '<span class="olab c" style="left:' + f1(x) + 'px;top:' + (H - p.b + 8) + 'px">' + d.d + '%</span>'; }
      if (i === 0 || d === minD) {
        var above = d.t.profit >= 0;
        ov += '<span class="olab c" style="left:' + f1(x) + 'px;top:' + f1(above ? y1 - 22 : sy(0) - 22) + 'px;color:var(--ink-t);font-weight:700">' + smoney(d.t.profit) + '</span>';
      }
    });
    if (capX !== null) {
      svg += '<line x1="' + f1(capX) + '" x2="' + f1(capX) + '" y1="' + (p.t - 8) + '" y2="' + (p.t + ih) + '" stroke="' + C.time + '" stroke-width="2" stroke-dasharray="4 4"/>';
      ov += '<span class="olab" style="left:' + f1(capX + 8) + 'px;top:' + (p.t - 28) + 'px;color:var(--time);font-weight:700">Your cap: ' + S.cap + '% →</span>';
    }
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" role="img" aria-label="Profit kept at each discount level, with your discount cap">' + svg + '</svg><div class="ov">' + ov + '</div>';
    renderSim();
  }
  function renderSim() {
    var base = D.tot.profit, sim = simulate(S.cap, S.walk / 100), delta = sim.kept - base;
    var be = breakEvenWalk(S.cap);
    var verdict;
    if (Math.abs(delta) < 1) { verdict = 'No order was sold above ' + S.cap + '% off, so nothing changes. Lower the cap to plug something.'; }
    else if (delta > 0) {
      verdict = 'Capping at ' + S.cap + '% keeps <b>' + money(delta) + '</b> more' + (S.walk ? ', even with ' + S.walk + '% of those shoppers walking away.' : '.') +
        (be < 1 ? ' It still pays off until more than ' + pct(be) + ' of them walk away.' : ' It pays off even if every one of them walks away.');
    } else {
      verdict = 'With ' + S.walk + '% of those shoppers walking away, the cap costs <b>' + money(-delta) + '</b>, so it only pays off while fewer than ' + pct(be) + ' of them leave.';
    }
    var earned = D.tot.earned;
    $('#sim').innerHTML =
      '<span class="label time">Plug the leak</span>' +
      '<div class="sim-nums"><div><span class="k">Profit kept now</span><span class="n" style="color:var(--ink-h)">' + money(base) + '</span></div>' +
      '<span class="to" aria-hidden="true">→</span>' +
      '<div style="text-align:right"><span class="k">With a ' + S.cap + '% cap</span><span class="n ' + (sim.kept < base ? 'neg' : 'pos') + '">' + money(sim.kept) + '</span></div></div>' +
      '<div data-tip="' + tipId(function () {
        return ['With a ' + S.cap + '% cap', [['Profit kept now', money(base)], ['Profit kept with the cap', money(sim.kept)], ['Difference', smoney(delta)],
          ['Sales with the cap', money(sim.sales)]], 'The dotted line marks today’s level.'];
      }) + '">' + miniTank(Math.min(360, Math.max(200, ($('#sim').clientWidth || 300) - 60)), 110, Math.max(earned, sim.kept), sim.kept, base / Math.max(earned, sim.kept)) + '<span class="small">Dotted: today’s level.<br>Dashed: everything earned.</span></div>' +
      '<div class="ctrl" style="flex-direction:column;align-items:stretch;gap:8px"><div style="display:flex;justify-content:space-between"><span class="ctrl-k">Shoppers who’d walk away</span><span class="ctrl-v">' + S.walk + '%</span></div>' +
      '<div class="slider"><button type="button" class="btn icon" data-act="walk" data-v="-5" aria-label="Fewer walk away">−</button>' +
      '<input type="range" class="range" id="walk" min="0" max="100" step="5" value="' + S.walk + '" aria-label="Share of capped shoppers who walk away, percent"/>' +
      '<button type="button" class="btn icon" data-act="walk" data-v="5" aria-label="More walk away">+</button></div>' +
      '<span class="small">Orders lost because the deal got smaller.</span></div>' +
      '<div class="sim-verdict"><p>' + verdict + '</p><span class="small">This assumes each capped order still sells at the capped price.</span></div>';
  }

  // ------------------------------------------------------------ chapter 3: products
  function renderProducts() {
    var losers = D.subs.filter(function (s) { return s.t.profit < 0; }).sort(function (a, b) { return a.t.profit - b.t.profit; });
    var worst = D.subs.slice().sort(function (a, b) { return a.t.drained - b.t.drained; })[0];
    $('#lede-products').innerHTML = (losers.length ? esc(losers.map(function (s) { return s.sub; }).join(', ').replace(/, ([^,]*)$/, ' and $1')) +
      (losers.length > 1 ? ' lose' : ' loses') + ' more money than ' + (losers.length > 1 ? 'they earn' : 'it earns') + '. ' : 'Every product keeps a profit overall. ') +
      'The biggest single leak is <b>' + esc(worst.sub) + '</b>, and it drained <b>' + money(-worst.t.drained) + '</b> on its own.';
    var body = $('#body-products');
    body.innerHTML = '<div style="display:flex;flex-direction:column;gap:12px">' +
      '<p class="note">Pick a product to highlight it in the leak above, or hover over a category name to light up all of its products.</p>' +
      '<div class="cats">' + CATS.map(function (c) {
        return '<span class="grp" role="button" tabindex="0" data-catlabel="' + esc(c) + '"><span>' + esc(c) + '</span></span>';
      }).join('') + '</div><div class="chart" id="c-subs"></div></div>';
    var subs = D.subs.slice().sort(function (a, b) { return b.t.profit - a.t.profit; });
    var box = $('#c-subs'), W = box.clientWidth, rowH = 26, nameW = W < 560 ? 104 : 140, valW = 72;
    var H = subs.length * rowH + 30;
    var maxE = Math.max.apply(null, subs.map(function (s) { return s.t.earned; })), maxD = Math.max.apply(null, subs.map(function (s) { return -s.t.drained; }));
    var iw = W - nameW - valW - 16, zx = nameW + 8 + iw * maxD / (maxD + maxE), sc = iw / (maxD + maxE);
    var svg = '', ov = '';
    svg += '<line x1="' + f1(zx) + '" x2="' + f1(zx) + '" y1="22" y2="' + H + '" stroke="' + C.g1 + '"/>';
    ov += '<span class="olab r" style="left:' + f1(zx - 8) + 'px;top:0">← drained</span><span class="olab" style="left:' + f1(zx + 8) + 'px;top:0">earned →</span>';
    ov += '<span class="olab r" style="left:' + W + 'px;top:0">Kept</span>';
    subs.forEach(function (s, i) {
      var yc = 30 + i * rowH + rowH / 2, bh = 14;
      var id = tipId(subTip(s));
      svg += '<g class="leakitem" data-sub="' + esc(s.sub) + '" data-cat="' + esc(s.cat) + '">' +
        '<rect x="0" y="' + (yc - rowH / 2) + '" width="' + W + '" height="' + rowH + '" fill="transparent" class="hit" data-act="pick" data-v="' + esc(s.sub) + '" data-tip="' + id + '"/>' +
        '<path class="bar" d="' + hbarPath(zx, zx + s.t.earned * sc, yc, bh) + '" fill="' + C.gain + '" pointer-events="none"/>' +
        '<path class="bar" d="' + hbarPath(zx, zx + s.t.drained * sc, yc, bh) + '" fill="' + C.loss + '" pointer-events="none"/></g>';
      ov += '<span class="olab lk-lbl" data-sub="' + esc(s.sub) + '" data-cat="' + esc(s.cat) + '" style="left:0;top:' + (yc - 9) + 'px;transform:none;text-align:left"><span class="n">' + esc(s.sub) + '</span></span>';
      ov += '<span class="olab r" data-sub="' + esc(s.sub) + '" data-cat="' + esc(s.cat) + '" style="left:' + W + 'px;top:' + (yc - 9) + 'px;color:var(--ink-t);font-weight:700">' + sig(s.t.profit, money(s.t.profit)) + '</span>';
    });
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" role="img" aria-label="Profit earned and drained by product">' + svg + '</svg><div class="ov">' + ov + '</div>';
  }

  // ------------------------------------------------------------ chapter 4: regions
  function renderRegions() {
    var R = D.regions.slice().sort(function (a, b) { return a.t.margin - b.t.margin; });
    var lo = R[0], hi = R[R.length - 1];
    $('#lede-regions').innerHTML = '<b>' + esc(lo.reg) + '</b> keeps ' + cents(lo.t.margin) + ' of every sales dollar while <b>' + esc(hi.reg) + '</b> keeps ' +
      cents(hi.t.margin) + ', even though both sell the same products at the same prices. That gap is the profit ' + esc(lo.reg) + ' lets drain away.';
    var body = $('#body-regions');
    var pw = Math.max(120, Math.min(260, ((body.clientWidth || 900) - 48) / (window.innerWidth <= 720 ? 2 : 4) - 36));
    var reg = D.regions.filter(function (r) { return r.reg === S.region; })[0];
    body.innerHTML = '<div style="display:flex;flex-direction:column;gap:20px">' +
      '<p class="note">Pick a region to see its states. Each pool fills up to the profit that region kept.</p>' +
      '<div class="pools">' + D.regions.map(function (r) {
        return '<button type="button" class="pool panel" data-act="region" data-v="' + esc(r.reg) + '" aria-pressed="' + (S.region === r.reg) + '" data-tip="' +
          tipId(function () { return [r.reg, tipRows(r.t)]; }) + '">' +
          '<span class="pool-name">' + esc(r.reg) + '</span>' + miniTank(pw, 80, r.t.earned, r.t.profit) +
          '<span class="pool-n">' + sig(r.t.profit, money(r.t.profit)) + ' kept<br>' + pct(r.t.margin, 1) + ' margin</span></button>';
      }).join('') + '</div>' +
      '<div class="row2"><div class="col-main"><span class="chart-title">' + esc(reg.reg) + ': profit kept by state</span>' +
      '<div class="chart" id="c-states"></div></div>' +
      '<div class="col-side"><span class="chart-title">Average discount by state <span style="font-weight:600;color:var(--ink-l)">· peach is past the 20% cliff</span></span><div class="chart" id="c-stdisc"></div></div></div></div>';
    var sts = reg.states, rowH = 24;
    // Values are labelled on every row, so no axis labels or gridlines: only the zero line.
    var top = 4, box = $('#c-states'), W = box.clientWidth, nameW = 116, H = sts.length * rowH + top;
    var lo2 = Math.min(0, Math.min.apply(null, sts.map(function (s) { return s.t.profit; })));
    var hi2 = Math.max(0, Math.max.apply(null, sts.map(function (s) { return s.t.profit; })));
    var tk = ticks(lo2, hi2, 4); lo2 = Math.min(lo2, tk[0]); hi2 = Math.max(hi2, tk[tk.length - 1]);
    var iw = W - nameW - 64, sx = function (v) { return nameW + iw * (v - lo2) / (hi2 - lo2); };
    var svg = '', ov = '';
    svg += '<line x1="' + f1(sx(0)) + '" x2="' + f1(sx(0)) + '" y1="0" y2="' + H + '" stroke="' + C.g1 + '"/>';
    sts.forEach(function (s, i) {
      var yc = top + i * rowH + rowH / 2, x = sx(s.t.profit), col = s.t.profit < 0 ? C.loss : C.gain;
      var id = tipId(function () { return [s.st + ' · ' + reg.reg, tipRows(s.t).concat([['Average discount', pct(s.t.avgDisc)]])]; });
      svg += '<g data-tip="' + id + '"><rect x="0" y="' + (yc - rowH / 2) + '" width="' + W + '" height="' + rowH + '" fill="transparent"/>' +
        '<line x1="' + f1(sx(0)) + '" x2="' + f1(x) + '" y1="' + yc + '" y2="' + yc + '" stroke="' + col + '" stroke-width="' + G.stem + '"/>' +
        '<circle cx="' + f1(x) + '" cy="' + yc + '" r="' + G.dot + '" fill="' + col + '"/></g>';
      ov += '<span class="olab" style="left:0;top:' + (yc - 9) + 'px;color:var(--ink-t)">' + esc(s.st) + '</span>';
      ov += '<span class="olab" style="left:' + f1(Math.max(x, sx(0)) + 12) + 'px;top:' + (yc - 9) + 'px">' + money(s.t.profit) + '</span>';
    });
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" role="img" aria-label="Profit kept by state">' + svg + '</svg><div class="ov">' + ov + '</div>';
    // companion: discount by state, same rows
    var b2 = $('#c-stdisc'), W2 = b2.clientWidth, n2 = W2 < 300 ? 0 : 0;
    var mxd = Math.max(0.3, Math.max.apply(null, sts.map(function (s) { return s.t.avgDisc; })));
    var x0 = (W2 < 380 ? 0 : 0), iw2 = W2 - 44 - n2, sx2 = function (v) { return x0 + iw2 * v / mxd; };
    var s2 = '', o2 = '';
    s2 += '<line x1="' + f1(sx2(0)) + '" x2="' + f1(sx2(0)) + '" y1="0" y2="' + H + '" stroke="' + C.g1 + '"/>';
    sts.forEach(function (s, i) {
      var yc = top + i * rowH + rowH / 2, x = sx2(s.t.avgDisc), deepish = s.t.avgDisc > 0.2;
      var id = tipId(function () { return [s.st, [['Average discount', pct(s.t.avgDisc)], ['Profit kept', smoney(s.t.profit)], ['Margin', pct(s.t.margin, 1)]]]; });
      s2 += '<g data-tip="' + id + '"><rect x="0" y="' + (yc - rowH / 2) + '" width="' + W2 + '" height="' + rowH + '" fill="transparent"/>' +
        '<line x1="' + f1(sx2(0)) + '" x2="' + f1(x) + '" y1="' + yc + '" y2="' + yc + '" stroke="' + (deepish ? C.time : C.g1) + '" stroke-width="' + G.stem + '"/>' +
        '<circle cx="' + f1(x) + '" cy="' + yc + '" r="' + G.dot + '" fill="' + (deepish ? C.time : C.g1) + '"/></g>';
      o2 += '<span class="olab" style="left:' + f1(x + 10) + 'px;top:' + (yc - 9) + 'px">' + pct(s.t.avgDisc) + '</span>';
    });
    b2.innerHTML = '<svg width="' + W2 + '" height="' + H + '" role="img" aria-label="Average discount by state">' + s2 + '</svg><div class="ov">' + o2 + '</div>';
  }

  // ------------------------------------------------------------ chapter 5: customers
  function renderCustomers() {
    var cs = D.custs, N = cs.length, total = D.tot.profit;
    var k = Math.max(1, Math.round(N * S.topPct / 100));
    var cum = [], run = 0; cs.forEach(function (c) { run += c.profit; cum.push(run); });
    var share = total ? cum[k - 1] / total : 0;
    var losers = cs.filter(function (c) { return c.profit < 0; });
    var lossSum = losers.reduce(function (a, c) { return a + c.profit; }, 0);
    $('#lede-customers').innerHTML = 'The best <b>' + S.topPct + '%</b> of customers bring in <b>' + pct(share) + '</b> of the profit Superstore kept. At the other end, <b>' +
      int(losers.length) + '</b> of ' + int(N) + ' customers drained more than they added, and they cost ' + sig(-1, money(-lossSum)) + ' between them.';
    var body = $('#body-customers');
    if (!body.firstChild) {
      body.innerHTML = '<div class="row2"><div class="col-main"><span class="chart-title">Running share of profit kept, best customers first</span>' +
        '<div class="ctrl"><span class="ctrl-k">Your top</span><div class="slider" style="flex:1 1 240px">' +
        '<button type="button" class="btn icon" data-act="top" data-v="-5" aria-label="Fewer customers">−</button>' +
        '<input type="range" class="range" id="top" min="5" max="60" step="5" aria-label="Top share of customers, percent"/>' +
        '<button type="button" class="btn icon" data-act="top" data-v="5" aria-label="More customers">+</button></div><span class="ctrl-v" id="top-v" style="color:var(--you)"></span></div>' +
        '<p class="note">The line climbs past 100% because the last customers drain some of the profit back out. Hover anywhere on the line to see the customers at that rank.</p>' +
        '<div class="chart" id="c-pareto"></div></div>' +
        '<div class="col-side"><span class="chart-title">Every customer, best first</span>' +
        '<p class="note">Each dot is one customer, and the purple rings mark your top group.</p>' +
        '<div class="chart" id="c-dots"></div></div></div>';
    }
    $('#top').value = S.topPct; $('#top-v').textContent = S.topPct + '%';
    var box = $('#c-pareto'), W = box.clientWidth, H = Math.round(Math.max(180, Math.min(420, W / 1.8)));
    var p = { l: 48, r: 12, t: 20, b: 30 }, iw = W - p.l - p.r, ih = H - p.t - p.b;
    var mx = Math.max(1, Math.max.apply(null, cum) / total), mn = Math.min(0, Math.min.apply(null, cum) / total);
    var tk = ticks(mn, mx, 4); mx = Math.max(mx, tk[tk.length - 1]);
    var sx = function (i) { return p.l + iw * i / N; }, sy = function (v) { return p.t + ih * (mx - v) / (mx - mn); };
    var svg = '', ov = '';
    tk.forEach(function (v) {
      svg += '<line x1="' + p.l + '" x2="' + (W - p.r) + '" y1="' + f1(sy(v)) + '" y2="' + f1(sy(v)) + '" stroke="' + (Math.abs(v - 1) < 1e-9 ? C.g1 : C.grid) + '"' + (Math.abs(v - 1) < 1e-9 ? ' stroke-dasharray="4 4"' : '') + '/>';
      ov += '<span class="olab r" style="left:' + (p.l - 8) + 'px;top:' + f1(sy(v) - 8) + 'px">' + pct(v) + '</span>';
    });
    var step = Math.max(1, Math.floor(N / 400)), d = 'M' + p.l + ',' + f1(sy(0)), area = d;
    for (var i = 0; i < N; i += step) { d += 'L' + f1(sx(i + 1)) + ',' + f1(sy(cum[i] / total)); }
    d += 'L' + f1(sx(N)) + ',' + f1(sy(cum[N - 1] / total));
    for (var j = 0; j < k; j += step) { area += 'L' + f1(sx(j + 1)) + ',' + f1(sy(cum[j] / total)); }
    area += 'L' + f1(sx(k)) + ',' + f1(sy(cum[k - 1] / total)) + 'L' + f1(sx(k)) + ',' + f1(sy(0)) + 'Z';
    svg += '<path d="' + area + '" fill="' + C.you + '" fill-opacity=".16"/>';
    svg += '<path d="' + d + '" fill="none" stroke="' + C.inkT + '" stroke-width="2" stroke-linejoin="round"/>';
    svg += '<line x1="' + f1(sx(k)) + '" x2="' + f1(sx(k)) + '" y1="' + f1(sy(share)) + '" y2="' + f1(sy(0)) + '" stroke="' + C.you + '" stroke-width="1.5"/>';
    svg += '<circle cx="' + f1(sx(k)) + '" cy="' + f1(sy(share)) + '" r="' + G.dot + '" fill="' + C.you + '"/>';
    ov += '<span class="olab" style="left:' + f1(sx(k) + 12) + 'px;top:' + f1(sy(share) + 6) + 'px;color:var(--you);font-weight:700;font-size:13px">Top ' + S.topPct + '% → ' + pct(share) + '</span>';
    ov += '<span class="olab" style="left:' + (p.l + 8) + 'px;top:' + f1(sy(1) - 20) + 'px">100% of profit kept</span>';
    [0, 25, 50, 75, 100].forEach(function (v) {
      ov += '<span class="olab c" style="left:' + f1(sx(N * v / 100)) + 'px;top:' + (H - p.b + 8) + 'px">' + v + '%</span>';
    });
    var buckets = 50;
    for (var b = 0; b < buckets; b++) {
      (function (b) {
        var a = Math.floor(N * b / buckets), e = Math.max(a + 1, Math.floor(N * (b + 1) / buckets));
        var id = tipId(function () {
          var seg = cs.slice(a, e), s = seg.reduce(function (q, c) { return q + c.profit; }, 0);
          return ['Customers ranked ' + int(a + 1) + '–' + int(e), [['Their profit kept', smoney(s)], ['Running share at rank ' + int(e), pct(cum[e - 1] / total)],
            ['Best of the group', seg[0].nm + ' ' + money(seg[0].profit)]]];
        });
        svg += '<g class="hx" data-tip="' + id + '"><rect x="' + f1(sx(a)) + '" y="' + p.t + '" width="' + f1(sx(e) - sx(a)) + '" height="' + ih + '" fill="transparent"/>' +
          '<line class="xh" x1="' + f1(sx(e)) + '" x2="' + f1(sx(e)) + '" y1="' + p.t + '" y2="' + (p.t + ih) + '" stroke="' + C.inkL + '"/></g>';
      })(b);
    }
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" role="img" aria-label="Running share of profit kept by customer rank">' + svg + '</svg><div class="ov">' + ov + '</div>';

    // companion: one dot per customer
    var bx = $('#c-dots'), Wc = bx.clientWidth, Ht = Math.round(Wc / 1.1);
    var cols = Math.max(10, Math.round(Math.sqrt(N * Wc / Ht))), rows = Math.ceil(N / cols);
    var cell = Math.min(Wc / cols, Ht / rows), r = Math.max(4, cell * 0.36), Hc = Math.ceil(rows * cell);
    var s2 = '';
    cs.forEach(function (c, i) {
      var cx = (i % cols + 0.5) * cell, cy = (Math.floor(i / cols) + 0.5) * cell;
      var id = tipId(function () { return [c.nm, [['Profit kept', smoney(c.profit)], ['Sales', money(c.sales)], ['Orders', int(c.orders)], ['Rank', int(i + 1) + ' of ' + int(N)]]]; });
      s2 += '<circle data-tip="' + id + '" cx="' + f1(cx) + '" cy="' + f1(cy) + '" r="' + f1(r) + '" fill="' + (c.profit < 0 ? C.loss : C.gain) + '"' +
        (i < k ? ' stroke="' + C.you + '" stroke-width="1.5"' : '') + '/>';
    });
    bx.innerHTML = '<svg width="' + Wc + '" height="' + Hc + '" role="img" aria-label="One dot per customer, green for profit and red for loss">' + s2 + '</svg>';
  }

  // ------------------------------------------------------------ chapter 6: side by side
  function avgProduct() {
    var n = D.subs.length, t = D.tot;
    var a = { sales: t.sales / n, profit: t.profit / n, earned: t.earned / n, drained: t.drained / n, lines: t.lines / n, losing: t.losing / n, margin: t.margin, avgDisc: t.avgDisc, giveBack: t.giveBack };
    return { sub: 'Average product', cat: 'All ' + n + ' products', t: a };
  }
  function renderCompare() {
    var A = D.subMap[S.sel];
    var B = S.cmp === 'avg' || !D.subMap[S.cmp] || S.cmp === S.sel ? avgProduct() : D.subMap[S.cmp];
    var bIsAvg = B.sub === 'Average product';
    var spread = A.t.margin - B.t.margin;
    var rows = [
      ['Sales', money(A.t.sales), money(B.t.sales)],
      ['Earned', sig(1, smoney(A.t.earned)), sig(1, smoney(B.t.earned))],
      ['Drained', sig(-1, money(A.t.drained)), sig(-1, money(B.t.drained))],
      ['Profit kept', sig(A.t.profit, smoney(A.t.profit)), sig(B.t.profit, smoney(B.t.profit))],
      ['Margin', pct(A.t.margin, 1), pct(B.t.margin, 1)],
      ['Gives back', pct(A.t.giveBack), pct(B.t.giveBack)],
      ['Average discount', pct(A.t.avgDisc), pct(B.t.avgDisc)],
      ['Losing lines', pct(A.t.losing / A.t.lines), pct(B.t.losing / B.t.lines)]
    ];
    var tw = Math.min(320, Math.max(180, (($('#compare').clientWidth || 900) - 160) / 2));
    var others = D.subs.filter(function (s) { return s.sub !== S.sel; });
    $('#compare').innerHTML =
      '<div class="cmp-head"><div class="ch-titles"><span class="eyebrow">6 · Compare</span>' +
      '<h2 class="serif">Side by side <em>comparisons</em></h2>' +
      '<p class="note">Compare the product you picked in the leak above with the average product or any other one.</p></div>' +
      '<div class="cmp-pick"><span class="cmp-tag">' + esc(A.sub) + '</span><span class="vs serif">vs</span>' +
      '<div class="btns" role="group" aria-label="Compare against"><button type="button" class="btn" data-act="cmp" data-v="avg" aria-pressed="' + bIsAvg + '">Average product</button>' +
      '<button type="button" class="btn" data-act="pop" data-v="cmp" aria-expanded="' + (S.pop === 'cmp') + '" aria-pressed="' + !bIsAvg + '">' + (bIsAvg ? 'Another product' : esc(B.sub)) + ' ▾</button></div>' +
      (S.pop === 'cmp' ? '<div class="pop" role="dialog" aria-label="Pick a product to compare" style="top:calc(100% + 10px);right:0;width:420px">' +
        '<div class="pop-head"><span class="label">Compare ' + esc(A.sub) + ' with</span><button type="button" class="btn sm icon" data-act="pop" data-v="" aria-label="Close">✕</button></div>' +
        CATS.map(function (c) {
          var list = others.filter(function (s) { return s.cat === c; });
          if (!list.length) { return ''; }
          return '<span class="small">' + esc(c) + '</span><div class="btns">' + list.map(function (s) {
            return '<button type="button" class="btn sm" data-act="cmp" data-v="' + esc(s.sub) + '" aria-pressed="' + (B.sub === s.sub) + '">' + esc(s.sub) + '<span class="v">' + money(s.t.profit) + '</span></button>';
          }).join('') + '</div>';
        }).join('') + '</div>' : '') +
      '</div></div>' +
      '<div class="cmp panel">' +
        side(A, C.you, tw, spread, B) + side(B, C.g1, tw) +
        '<div class="cmp-table"><span class="h">Measure</span><span class="h v">' + esc(A.sub) + '</span><span class="h v">' + esc(bIsAvg ? 'Average' : B.sub) + '</span>' +
        rows.map(function (r) { return '<span class="k">' + r[0] + '</span><span class="v">' + r[1] + '</span><span class="v">' + r[2] + '</span>'; }).join('') +
        '</div></div>';
    function side(X, col, w, spr, other) {
      return '<div class="cmp-side" data-tip="' + tipId(function () { return [X.sub, tipRows(X.t)]; }) + '">' +
        '<span class="who"><i style="background:' + col + '"></i>' + esc(X.sub) + ' · ' + esc(X.cat) + '</span>' +
        '<span class="n ' + (X.t.profit < 0 ? 'neg' : 'pos') + '">' + smoney(X.t.profit) + '</span>' +
        (spr !== undefined ? '<span class="small">' + sig(spr, (Math.abs(spr) * 100).toFixed(1) + ' points') + ' ' + (spr < 0 ? 'lower' : 'higher') + ' margin than ' + esc(other.sub.toLowerCase() === 'average product' ? 'the average product' : other.sub) + '</span>' : '<span class="small">' + pct(X.t.margin, 1) + ' margin</span>') +
        miniTank(w, 90, X.t.earned, X.t.profit) + '</div>';
    }
  }

  // ------------------------------------------------------------ highlight (pick lights up everywhere)
  function applyHighlight() {
    var hc = S.hoverCat;
    $$('[data-sub]').forEach(function (n) {
      var s = n.getAttribute('data-sub'), c = n.getAttribute('data-cat');
      n.classList.toggle('is-sel', s === S.sel);
      n.classList.toggle('is-dim', !!hc && c !== hc);
      if (n.matches('button')) { n.setAttribute('aria-pressed', String(s === S.sel)); }
    });
    $$('[data-catlabel]').forEach(function (n) { n.classList.toggle('is-on', n.getAttribute('data-catlabel') === hc); });
  }

  // ------------------------------------------------------------ render
  function renderAll() {
    TIPS = {}; tipN = 0;
    derive();
    renderTop(); renderLeak(); renderPicker(); renderFacts();
    renderGrowth(); renderCliff(); renderProducts(); renderRegions(); renderCustomers(); renderCompare();
    applyHighlight();
  }
  function renderPick() {
    renderPicker(); renderCompare(); applyHighlight();
  }

  function bind() {
    root.addEventListener('click', function (e) {
      var a = e.target.closest('[data-act]');
      if (!a) { if (S.pop && !e.target.closest('.pop')) { S.pop = null; renderTop(); renderCompare(); applyHighlight(); } return; }
      var act = a.getAttribute('data-act'), v = a.getAttribute('data-v');
      if (act === 'seg') { S.seg = v; S.pop = null; renderAll(); }
      else if (act === 'pick') { S.sel = v; if (S.cmp === v) { S.cmp = 'avg'; } renderPick(); }
      else if (act === 'pop') { S.pop = S.pop === v || !v ? null : v; renderTop(); renderCompare(); applyHighlight(); }
      else if (act === 'cmp') { S.cmp = v; S.pop = null; renderCompare(); }
      else if (act === 'region') { S.region = v; renderRegions(); }
      else if (act === 'cap') { S.cap = Math.max(0, Math.min(80, S.cap + +v)); renderCliff(); }
      else if (act === 'walk') { S.walk = Math.max(0, Math.min(100, S.walk + +v)); renderSim(); }
      else if (act === 'top') { S.topPct = Math.max(5, Math.min(60, S.topPct + +v)); renderCustomers(); }
      else if (act === 'goto') { var t = document.getElementById(v); if (t) { t.scrollIntoView({ behavior: REDUCE ? 'auto' : 'smooth', block: 'start' }); } }
    });
    root.addEventListener('input', function (e) {
      var id = e.target.id;
      if (id === 'cap') { S.cap = +e.target.value; renderCliff(); }
      else if (id === 'walk') { S.walk = +e.target.value; renderSim(); var w = $('#walk'); if (w) { w.focus(); } }
      else if (id === 'top') { S.topPct = +e.target.value; renderCustomers(); }
    });
    function setCat(c) { if (S.hoverCat !== c) { S.hoverCat = c; applyHighlight(); } }
    root.addEventListener('mouseover', function (e) {
      var g = e.target.closest('[data-catlabel]'); if (g) { setCat(g.getAttribute('data-catlabel')); }
    });
    root.addEventListener('mouseout', function (e) {
      var g = e.target.closest('[data-catlabel]'); if (g && !g.contains(e.relatedTarget)) { setCat(null); }
    });
    root.addEventListener('focusin', function (e) { var g = e.target.closest('[data-catlabel]'); if (g) { setCat(g.getAttribute('data-catlabel')); } });
    root.addEventListener('focusout', function (e) { var g = e.target.closest('[data-catlabel]'); if (g) { setCat(null); } });
    root.addEventListener('keydown', function (e) {
      var g = e.target.closest('[data-catlabel]');
      if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setCat(S.hoverCat === g.getAttribute('data-catlabel') ? null : g.getAttribute('data-catlabel')); }
      if (e.key === 'Escape' && S.pop) { S.pop = null; renderTop(); renderCompare(); applyHighlight(); }
    });
    root.addEventListener('pointermove', function (e) {
      var t = e.target.closest && e.target.closest('[data-tip]');
      if (t) { showTip(e, t.getAttribute('data-tip')); } else { hideTip(); }
    });
    root.addEventListener('pointerleave', hideTip);
    window.addEventListener('scroll', hideTip, { passive: true });
    var rt = null, lastW = window.innerWidth;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () { if (window.innerWidth !== lastW) { lastW = window.innerWidth; renderAll(); } }, 150);
    });
  }

  function renderError(msg) {
    root.innerHTML = '<p class="error">Query unavailable: ' + esc(msg) + '</p>';
  }

  function boot() {
    if (!window.tableau || !tableau.extensions) { renderError('Extensions API not loaded'); return; }
    if (!root) { return; }
    root.innerHTML = '<p class="loading">Filling the pool from Sample - Superstore…</p>';
    var stage = 'starting the extension';
    tableau.extensions.initializeAsync().then(function () {
      stage = 'finding the datasource';
      return getDataSources();
    }).then(function (list) {
      var ds = findDataSource(list);
      if (!ds) { renderError('no data source found in the workbook'); return null; }
      stage = 'querying ' + (ds.name || 'the datasource');
      return runFirst(ds);
    }).then(function (rows) {
      if (rows === null) { return; }
      ALL = norm(rows).filter(function (r) { return r.sub && r.yr; });
      if (!ALL.length) { renderError('the query returned no rows (while ' + stage + ')'); return; }
      stage = 'drawing the app';
      loadedAt = new Date();
      buildShell();
      bind();
      renderAll();
    }).catch(function (err) {
      renderError(errText(err) + ' (while ' + stage + ')');
    });
  }

  boot();
})();
