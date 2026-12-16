/* WhiskyBoss Singularity — SEARCH engine UI (simulated web, 模擬示意).
   Copyright (c) WhiskyBoss. All Rights Reserved. WHISKYBOSS-SINGULARITY-1005 */
(function (root) {
'use strict';
var Core = root.__SING_SRCH_CORE__;
if (!Core) return;
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmt(n) { return Number(n).toLocaleString('en-US'); }
function statCard(value, label) {
  return '<div class="sing-stat"><div class="sing-stat-value" style="overflow-wrap:anywhere">' +
    esc(value) + '</div><div class="sing-stat-label">' + esc(label) + '</div></div>';
}
var CSS = [
  '.srch-wrap{font-family:inherit;color:inherit}',
  '.srch-note{opacity:.75;font-size:.85em;margin:.4em 0}',
  '.srch-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:10px 0}',
  '.srch-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0;position:relative}',
  '.srch-input{flex:1;min-width:220px;padding:10px 12px;border-radius:10px;border:1px solid var(--border,#8885);background:var(--surface,#0001);color:inherit;font-size:1rem}',
  '.srch-btn{padding:9px 14px;border-radius:10px;border:1px solid var(--border,#8885);background:var(--surface,#0001);color:inherit;cursor:pointer}',
  '.srch-btn:hover{filter:brightness(1.15)}',
  '.srch-btn-primary{background:var(--accent,#b8860b);color:#fff;border-color:transparent;font-weight:600}',
  '.srch-chip{display:inline-block;padding:3px 10px;margin:2px;border-radius:999px;border:1px solid var(--border,#8885);cursor:pointer;font-size:.85em;background:transparent;color:inherit}',
  '.srch-chip:hover{border-color:var(--accent,#b8860b)}',
  '.srch-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0 8px}',
  '.srch-tab{padding:7px 13px;border-radius:999px;border:1px solid var(--border,#8885);background:transparent;color:inherit;cursor:pointer}',
  '.srch-tab.on{background:var(--accent,#b8860b);color:#fff;border-color:transparent}',
  '.srch-cols{display:grid;grid-template-columns:200px 1fr;gap:16px;align-items:start}',
  '@media(max-width:760px){.srch-cols{grid-template-columns:1fr}}',
  '.srch-facet h4{margin:.8em 0 .3em;font-size:.9em;opacity:.8}',
  '.srch-facet button{display:block;background:none;border:none;color:inherit;cursor:pointer;padding:2px 0;text-align:left;font-size:.9em}',
  '.srch-facet button:hover{text-decoration:underline}',
  '.srch-result{padding:12px 0;border-bottom:1px solid var(--border,#8883)}',
  '.srch-result h3{margin:.1em 0;font-size:1.08em}',
  '.srch-url{color:var(--accent,#b8860b);font-size:.85em;overflow-wrap:anywhere}',
  '.srch-meta{opacity:.7;font-size:.82em;margin:.2em 0}',
  '.srch-snippet{margin:.3em 0;line-height:1.45}',
  '.srch-snippet mark{background:#ffd54d88;color:inherit;padding:0 1px;border-radius:2px}',
  '.srch-parts{display:flex;gap:10px;flex-wrap:wrap;font-size:.78em;opacity:.9;margin-top:4px}',
  '.srch-part{min-width:86px}',
  '.srch-partbar{height:5px;border-radius:3px;background:#8883;overflow:hidden}',
  '.srch-partbar i{display:block;height:100%;background:var(--accent,#b8860b)}',
  '.srch-sliders{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:8px 0;font-size:.85em}',
  '.srch-sliders label{display:block}',
  '.srch-sliders input[type=range]{width:100%}',
  '.srch-suggest{position:absolute;top:100%;left:0;right:120px;z-index:20;background:var(--bg,#222);border:1px solid var(--border,#8885);border-radius:10px;overflow:hidden;box-shadow:0 8px 24px #0005}',
  '.srch-suggest button{display:flex;justify-content:space-between;width:100%;padding:8px 12px;background:none;border:none;color:inherit;cursor:pointer;text-align:left}',
  '.srch-suggest button:hover{background:#8882}',
  '.srch-table{width:100%;border-collapse:collapse;font-size:.9em}',
  '.srch-table td,.srch-table th{padding:5px 8px;border-bottom:1px solid var(--border,#8883);text-align:left;overflow-wrap:anywhere}',
  '.srch-canvas{width:100%;max-width:720px;height:200px;border:1px solid var(--border,#8884);border-radius:10px}',
  '.srch-log{max-height:300px;overflow:auto;font-size:.85em;line-height:1.5}',
  '.srch-kbd{font-family:monospace;background:#8882;padding:1px 5px;border-radius:4px;font-size:.9em}'
].join('\n');

function open(el, ctx) {
  var destroyed = false, timers = [];
  function later(fn, ms) { var t = setTimeout(function () { if (!destroyed) fn(); }, ms || 0); timers.push(t); return t; }
  var counts = Core.counts();
  el.innerHTML =
    '<style>' + CSS + '</style>' +
    '<div class="srch-wrap">' +
    '<p class="srch-note">模擬示意 simulated web: ' + fmt(counts.pages) + ' fictional pages on .example domains, ' +
    fmt(counts.domains) + ' domains, ' + counts.topics + ' topics. Real inverted index + BM25/TF-IDF + PageRank, all in-tab.</p>' +
    '<div class="srch-stats" id="srch-stats">' +
      statCard(fmt(counts.pages), 'Pages (模擬)') + statCard(fmt(counts.queries), 'Logged queries') +
      statCard(fmt(counts.terms), 'Dictionary terms') + statCard('building…', 'Index') +
    '</div>' +
    '<div class="srch-bar">' +
      '<input class="srch-input" id="srch-q" type="text" autocomplete="off" ' +
        'placeholder="Search the simulated web… e.g. whisky cask maturation" value="whisky cask maturation">' +
      '<button class="srch-btn srch-btn-primary" id="srch-go">Search</button>' +
      '<div class="srch-suggest" id="srch-suggest" style="display:none"></div>' +
    '</div>' +
    '<div id="srch-trending"></div>' +
    '<p class="srch-note">Syntax: <span class="srch-kbd">"phrase"</span> <span class="srch-kbd">a OR b</span> ' +
    '<span class="srch-kbd">-exclude</span> <span class="srch-kbd">site:amber</span> <span class="srch-kbd">topic:whisky</span> ' +
    '<span class="srch-kbd">intitle:cask</span> <span class="srch-kbd">after:2022</span> <span class="srch-kbd">(a OR b) c</span></p>' +
    '<div class="srch-tabs" id="srch-tabs">' +
      ['Results', 'Crawler', 'PageRank', 'Evaluation', 'Corpus'].map(function (t, i) {
        return '<button class="srch-tab' + (i === 0 ? ' on' : '') + '" data-tab="' + t + '">' + t + '</button>';
      }).join('') +
    '</div>' +
    '<div id="srch-panel"></div>' +
    '</div>';
  var panel = el.querySelector('#srch-panel');
  var input = el.querySelector('#srch-q');
  var suggestBox = el.querySelector('#srch-suggest');
  var state = { weights: Object.assign({}, Core.DEFAULT_WEIGHTS), scoring: 'bm25',
    dedupe: false, offset: 0, lastQuery: '', ready: false };

  function award(xp, why) {
    try { if (root.SING && root.SING.award) root.SING.award(xp, why); } catch (e) { /* noop */ }
  }
  function drawLine(canvas, series, color, label) {
    if (!canvas || !canvas.getContext) return;
    var g = canvas.getContext('2d'); if (!g) return;
    var W = canvas.width = canvas.clientWidth * 2 || 960, H = canvas.height = 400;
    g.clearRect(0, 0, W, H);
    var max = Math.max.apply(null, series.concat([1e-9]));
    var min = Math.min.apply(null, series.concat([0]));
    g.strokeStyle = color || '#d4a017'; g.lineWidth = 3; g.beginPath();
    series.forEach(function (v, i) {
      var x = 30 + (W - 60) * i / Math.max(1, series.length - 1);
      var y = H - 40 - (H - 80) * (v - min) / Math.max(1e-12, max - min);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.stroke();
    g.fillStyle = '#999'; g.font = '24px sans-serif';
    g.fillText(label + '  max ' + max.toExponential(2), 30, 34);
  }
  function drawBars(canvas, pairs, color) {
    if (!canvas || !canvas.getContext) return;
    var g = canvas.getContext('2d'); if (!g) return;
    var W = canvas.width = canvas.clientWidth * 2 || 960, H = canvas.height = 400;
    g.clearRect(0, 0, W, H);
    var max = Math.max.apply(null, pairs.map(function (p) { return p[1]; }).concat([1]));
    var bw = (W - 40) / Math.max(1, pairs.length);
    g.font = '20px sans-serif';
    pairs.forEach(function (p, i) {
      var h = (H - 90) * p[1] / max;
      g.fillStyle = color || '#d4a017';
      g.fillRect(20 + i * bw + 2, H - 50 - h, bw - 4, h);
      g.fillStyle = '#999';
      g.save();
      g.translate(20 + i * bw + bw / 2, H - 42); g.rotate(-0.5);
      g.textAlign = 'right'; g.fillText(String(p[0]).slice(0, 14), 0, 0);
      g.restore();
    });
  }

  /* ---------- results panel ---------- */
  function weightsHtml() {
    var w = state.weights;
    function slider(key, label, max) {
      return '<label>' + label + ' <b id="srch-wv-' + key + '">' + w[key].toFixed(2) + '</b>' +
        '<input type="range" min="0" max="' + max + '" step="0.05" value="' + w[key] + '" data-weight="' + key + '"></label>';
    }
    return '<div class="srch-sliders">' +
      slider('bm25', 'BM25 relevance', 2) + slider('pagerank', 'PageRank', 1.5) +
      slider('freshness', 'Freshness', 1.5) + slider('quality', 'Quality', 1.5) +
      slider('authority', 'Authority', 1.5) +
      '<label>Scoring <select id="srch-scoring"><option value="bm25">BM25</option>' +
      '<option value="tfidf">TF-IDF</option></select></label>' +
      '<label><input type="checkbox" id="srch-dedupe"> Near-duplicate removal</label>' +
      '</div>';
  }
  function resultHtml(r) {
    var parts = ['bm25', 'pagerank', 'freshness', 'quality', 'authority'].map(function (k) {
      var v = r.parts[k];
      return '<div class="srch-part">' + k + ' ' + v.toFixed(3) +
        '<div class="srch-partbar"><i style="width:' + Math.min(100, v * 70) + '%"></i></div></div>';
    }).join('');
    var snippet = r.snippet.map(function (seg) {
      return seg.hit ? '<mark>' + esc(seg.text) + '</mark>' : esc(seg.text);
    }).join('');
    return '<div class="srch-result">' +
      '<div class="srch-url">' + esc(r.page.url) + '</div>' +
      '<h3>' + r.rank + '. ' + esc(r.page.title) + '</h3>' +
      '<div class="srch-meta">' + esc(r.page.topic) + ' · ' + esc(r.page.date) + ' · ' +
        fmt(r.page.words) + ' words · score ' + r.score.toFixed(3) +
        ' · PageRank ' + r.pagerank.toExponential(2) + ' · quality ' + r.page.quality.toFixed(2) + '</div>' +
      '<p class="srch-snippet">' + snippet + '</p>' +
      '<div class="srch-parts">' + parts + '</div>' +
      '<div style="margin-top:6px"><button class="srch-btn" data-expand="' + r.doc + '">Read page + outlinks</button></div>' +
      '<div id="srch-page-' + r.doc + '"></div></div>';
  }
  function runSearch(keepOffset) {
    if (!state.ready) return;
    if (!keepOffset) state.offset = 0;
    var q = input.value.trim();
    state.lastQuery = q;
    var res = Core.search(q, { weights: state.weights, scoring: state.scoring,
      dedupe: state.dedupe, offset: state.offset, limitResults: 10 });
    award(2, 'search: ' + q.slice(0, 40));
    var related = Core.relatedQueries(q, 6);
    var facetHtml = '<div class="srch-facet"><h4>Topics</h4>' +
      res.facets.topics.map(function (f) {
        return '<button data-facet-topic="' + esc(f[0]) + '">' + esc(f[0]) + ' (' + f[1] + ')</button>';
      }).join('') + '<h4>Domains</h4>' +
      res.facets.domains.map(function (f) {
        return '<button data-facet-site="' + esc(f[0].replace('.example', '')) + '">' + esc(f[0]) + ' (' + f[1] + ')</button>';
      }).join('') + '<h4>Years</h4>' +
      res.facets.years.map(function (f) { return '<div style="font-size:.9em">' + f[0] + ' (' + f[1] + ')</div>'; }).join('') +
      '</div>';
    panel.innerHTML = weightsHtml() +
      '<p class="srch-note">' + fmt(res.total) + ' results in ' + res.tookMs + ' ms' +
      (res.relaxed ? ' · <b>relaxed AND→OR</b> (no exact match)' : '') +
      (res.correction ? ' · did you mean <button class="srch-chip" id="srch-fix">' + esc(res.correction) + '</button>' : '') +
      '</p>' +
      '<div class="srch-cols">' + facetHtml + '<div>' +
      (res.results.length ? res.results.map(resultHtml).join('') : '<p>No results. Try fewer terms or a trending query.</p>') +
      '<div class="srch-bar">' +
        '<button class="srch-btn" id="srch-prev" ' + (state.offset === 0 ? 'disabled' : '') + '>← Prev</button>' +
        '<span>Page ' + (Math.floor(state.offset / 10) + 1) + '</span>' +
        '<button class="srch-btn" id="srch-next" ' + (state.offset + 10 >= res.total ? 'disabled' : '') + '>Next →</button>' +
      '</div>' +
      (related.length ? '<h4>Related searches</h4>' + related.map(function (r) {
        return '<button class="srch-chip" data-related="' + esc(r.text) + '">' + esc(r.text) + '</button>';
      }).join('') : '') +
      '</div></div>';
    wireResults();
  }
  function wireResults() {
    panel.querySelectorAll('[data-weight]').forEach(function (slider) {
      slider.addEventListener('input', function () {
        var key = slider.getAttribute('data-weight');
        state.weights[key] = Number(slider.value);
        var label = panel.querySelector('#srch-wv-' + key);
        if (label) label.textContent = state.weights[key].toFixed(2);
      });
      slider.addEventListener('change', function () { runSearch(true); });
    });
    var scoring = panel.querySelector('#srch-scoring');
    if (scoring) {
      scoring.value = state.scoring;
      scoring.addEventListener('change', function () { state.scoring = scoring.value; runSearch(true); });
    }
    var dedupe = panel.querySelector('#srch-dedupe');
    if (dedupe) {
      dedupe.checked = state.dedupe;
      dedupe.addEventListener('change', function () { state.dedupe = dedupe.checked; runSearch(true); });
    }
    var fix = panel.querySelector('#srch-fix');
    if (fix) fix.addEventListener('click', function () { input.value = fix.textContent; runSearch(); });
    var prev = panel.querySelector('#srch-prev'), next = panel.querySelector('#srch-next');
    if (prev) prev.addEventListener('click', function () { state.offset = Math.max(0, state.offset - 10); runSearch(true); });
    if (next) next.addEventListener('click', function () { state.offset += 10; runSearch(true); });
    panel.querySelectorAll('[data-related]').forEach(function (b) {
      b.addEventListener('click', function () { input.value = b.getAttribute('data-related'); runSearch(); });
    });
    panel.querySelectorAll('[data-facet-topic]').forEach(function (b) {
      b.addEventListener('click', function () {
        input.value = state.lastQuery + ' topic:' + b.getAttribute('data-facet-topic').toLowerCase().replace(/\s+/g, '-');
        runSearch();
      });
    });
    panel.querySelectorAll('[data-facet-site]').forEach(function (b) {
      b.addEventListener('click', function () {
        input.value = state.lastQuery + ' site:' + b.getAttribute('data-facet-site');
        runSearch();
      });
    });
    panel.querySelectorAll('[data-expand]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = Number(b.getAttribute('data-expand'));
        var page = Core.expandPage(id);
        var host = panel.querySelector('#srch-page-' + id);
        if (!host || !page) return;
        host.innerHTML = '<div style="border:1px solid var(--border,#8884);border-radius:10px;padding:12px;margin-top:8px">' +
          Core.synthesizeBody(page, 6).map(function (s) { return '<p style="margin:.4em 0">' + esc(s) + '</p>'; }).join('') +
          '<p class="srch-meta">Keywords: ' + esc(page.keywords.join(', ')) + '</p>' +
          '<p class="srch-meta">Outlinks:</p>' +
          page.outlinks.map(function (out) {
            var target = Core.expandPage(out);
            return target ? '<button class="srch-chip" data-outlink="' + out + '">' + esc(target.title) + '</button>' : '';
          }).join('') + '</div>';
        host.querySelectorAll('[data-outlink]').forEach(function (ob) {
          ob.addEventListener('click', function () {
            var target = Core.expandPage(Number(ob.getAttribute('data-outlink')));
            if (target) { input.value = target.keywords.slice(0, 2).join(' '); runSearch(); }
          });
        });
      });
    });
  }

  /* ---------- crawler panel ---------- */
  function crawlerPanel() {
    var topics = Core.data().topics;
    panel.innerHTML =
      '<p class="srch-note">Breadth-first crawl simulation with robots.txt rules and per-domain politeness delays (simulated clock).</p>' +
      '<div class="srch-bar"><label>Seed topic <select id="srch-crawl-topic">' +
      topics.map(function (t, i) { return '<option value="' + i + '">' + esc(t[0]) + '</option>'; }).join('') +
      '</select></label>' +
      '<label>Max pages <input type="number" id="srch-crawl-max" value="600" min="50" max="5000" style="width:90px"></label>' +
      '<label><input type="checkbox" id="srch-crawl-robots" checked> Respect robots</label>' +
      '<button class="srch-btn srch-btn-primary" id="srch-crawl-go">Run crawl</button></div>' +
      '<div id="srch-crawl-out"><p class="srch-note">Not run yet.</p></div>';
    panel.querySelector('#srch-crawl-go').addEventListener('click', function () {
      var out = panel.querySelector('#srch-crawl-out');
      out.innerHTML = '<p>Crawling…</p>';
      later(function () {
        var res = Core.crawl({
          seedTopic: Number(panel.querySelector('#srch-crawl-topic').value),
          maxPages: Number(panel.querySelector('#srch-crawl-max').value) || 600,
          respectRobots: panel.querySelector('#srch-crawl-robots').checked,
          seed: Math.floor(Math.random() * 1e9)
        });
        award(3, 'crawl simulation');
        var depthPairs = Object.keys(res.byDepth).sort(function (a, b) { return a - b; })
          .map(function (k) { return ['d' + k, res.byDepth[k]]; });
        out.innerHTML =
          '<div class="srch-stats">' +
            statCard(fmt(res.fetched), 'Fetched') + statCard(fmt(res.blockedByRobots), 'Robots-blocked') +
            statCard(fmt(res.failed), 'Failed (5xx sim)') + statCard(fmt(res.seenUrls), 'URLs seen') +
            statCard(res.topicsCovered + ' / ' + topics.length, 'Topics covered') +
            statCard((res.simulatedMs / 1000).toFixed(1) + 's', 'Simulated crawl time') +
          '</div>' +
          '<h4>Pages by crawl depth</h4><canvas class="srch-canvas" id="srch-crawl-chart"></canvas>' +
          '<h4>Top domains</h4><table class="srch-table"><tr><th>Domain</th><th>Pages</th></tr>' +
          res.topDomains.map(function (d) { return '<tr><td>' + esc(d[0]) + '</td><td>' + d[1] + '</td></tr>'; }).join('') +
          '</table><h4>Fetch log (first 60)</h4><div class="srch-log">' +
          res.visited.slice(0, 60).map(function (v) {
            return '<div>[' + (v.atMs / 1000).toFixed(2) + 's d' + v.depth + '] ' + esc(v.title) +
              ' <span style="opacity:.6">' + esc(v.domain) + ' · ' + esc(v.topic) + '</span></div>';
          }).join('') + '</div>';
        drawBars(out.querySelector('#srch-crawl-chart'), depthPairs, '#4da3ff');
      }, 30);
    });
  }

  /* ---------- pagerank panel ---------- */
  function pagerankPanel() {
    panel.innerHTML =
      '<p class="srch-note">Power-iteration PageRank over the full simulated link graph (' +
      fmt(counts.pages) + ' nodes, ' + fmt(counts.pages * 3) + ' edges).</p>' +
      '<div class="srch-bar"><label>Damping <input type="range" id="srch-pr-damping" min="0.5" max="0.95" step="0.01" value="0.85"> ' +
      '<b id="srch-pr-dv">0.85</b></label>' +
      '<label>Personalise topic <select id="srch-pr-topic"><option value="-1">none</option>' +
      Core.data().topics.map(function (t, i) { return '<option value="' + i + '">' + esc(t[0]) + '</option>'; }).join('') +
      '</select></label>' +
      '<button class="srch-btn srch-btn-primary" id="srch-pr-go">Compute PageRank</button></div>' +
      '<div id="srch-pr-out"><p class="srch-note">Not computed yet in this panel (search already uses the default).</p></div>';
    var slider = panel.querySelector('#srch-pr-damping');
    slider.addEventListener('input', function () {
      panel.querySelector('#srch-pr-dv').textContent = Number(slider.value).toFixed(2);
    });
    panel.querySelector('#srch-pr-go').addEventListener('click', function () {
      var out = panel.querySelector('#srch-pr-out');
      out.innerHTML = '<p>Iterating…</p>';
      later(function () {
        var pr = Core.pagerank({ damping: Number(slider.value), force: true,
          personalTopic: Number(panel.querySelector('#srch-pr-topic').value), iterations: 60 });
        award(3, 'pagerank');
        out.innerHTML =
          '<div class="srch-stats">' +
            statCard(pr.iterationsRun, 'Iterations') + statCard(pr.ms + ' ms', 'Compute time') +
            statCard(pr.history[pr.history.length - 1].toExponential(2), 'Final L1 delta') +
            statCard(pr.rank[pr.top[0]].toExponential(2), 'Top rank') +
          '</div>' +
          '<h4>Convergence (L1 delta per iteration)</h4><canvas class="srch-canvas" id="srch-pr-chart"></canvas>' +
          '<h4>Top pages by PageRank</h4><table class="srch-table"><tr><th>#</th><th>Page</th><th>Topic</th><th>Inlinks</th><th>Rank</th></tr>' +
          pr.top.slice(0, 20).map(function (id, i) {
            var page = Core.expandPage(id);
            return '<tr><td>' + (i + 1) + '</td><td>' + esc(page.title) + '<br><span class="srch-url">' +
              esc(page.domain) + '</span></td><td>' + esc(page.topic) + '</td><td>' + pr.indeg[id] +
              '</td><td>' + pr.rank[id].toExponential(3) + '</td></tr>';
          }).join('') + '</table>';
        drawLine(out.querySelector('#srch-pr-chart'),
          pr.history.map(function (v) { return Math.log10(Math.max(1e-12, v)); }), '#d4a017', 'log10 delta');
      }, 30);
    });
  }

  /* ---------- evaluation panel ---------- */
  function evaluationPanel() {
    panel.innerHTML =
      '<p class="srch-note">Offline evaluation on judged queries sampled from the simulated query log. ' +
      'Relevance model: grade 2 = same topic + all query keywords on page, grade 1 = same topic.</p>' +
      '<div class="srch-bar"><button class="srch-btn srch-btn-primary" id="srch-eval-go">Compare 5 rankers</button></div>' +
      '<div id="srch-eval-out"><p class="srch-note">Not run yet.</p></div>';
    panel.querySelector('#srch-eval-go').addEventListener('click', function () {
      var out = panel.querySelector('#srch-eval-out');
      out.innerHTML = '<p>Evaluating…</p>';
      later(function () {
        var rows = Core.compareRankers();
        var detail = Core.evaluate({ queries: 16 });
        award(3, 'ranking evaluation');
        out.innerHTML =
          '<table class="srch-table"><tr><th>Ranker</th><th>nDCG@10</th><th>P@10</th><th>AP@50</th></tr>' +
          rows.map(function (r) {
            return '<tr><td>' + esc(r.name) + '</td><td>' + r.meanNdcg10.toFixed(4) + '</td><td>' +
              r.meanP10.toFixed(4) + '</td><td>' + r.map.toFixed(4) + '</td></tr>';
          }).join('') + '</table>' +
          '<h4>Per-query detail (default blend)</h4>' +
          '<table class="srch-table"><tr><th>Query</th><th>Topic</th><th>Results</th><th>nDCG@10</th><th>P@10</th></tr>' +
          detail.rows.map(function (r) {
            return '<tr><td>' + esc(r.query) + '</td><td>' + esc(r.topic) + '</td><td>' + fmt(r.total) +
              '</td><td>' + r.ndcg10.toFixed(3) + '</td><td>' + r.p10.toFixed(3) + '</td></tr>';
          }).join('') + '</table>';
      }, 30);
    });
  }

  /* ---------- corpus panel ---------- */
  function corpusPanel() {
    var stats = Core.corpusStats();
    panel.innerHTML =
      '<div class="srch-stats">' +
        statCard(fmt(stats.counts.pages), 'Pages') + statCard(fmt(stats.counts.domains), 'Domains') +
        statCard(stats.avgQuality.toFixed(3), 'Avg quality') + statCard(fmt(stats.avgWords), 'Avg words/page') +
        statCard(fmt(stats.robotsBlockedPages), 'Robots-blocked pages') +
      '</div>' +
      '<h4>Pages per topic (top 18)</h4><canvas class="srch-canvas" id="srch-corpus-chart"></canvas>' +
      '<h4>Term explorer</h4><div class="srch-bar">' +
      '<input class="srch-input" id="srch-term" placeholder="term, e.g. cask" value="cask">' +
      '<button class="srch-btn" id="srch-term-go">Inspect term</button></div>' +
      '<div id="srch-term-out"></div>' +
      '<h4>Largest domains</h4><table class="srch-table"><tr><th>Domain</th><th>Topic</th><th>Indexed</th><th>Authority</th><th>Robots</th><th>Delay</th></tr>' +
      Core.domainStats(15).map(function (d) {
        return '<tr><td>' + esc(d.domain) + '</td><td>' + esc(d.topic) + '</td><td>' + d.indexedPages +
          '</td><td>' + d.authority.toFixed(2) + '</td><td>' + (d.robotsAllow ? 'allow' : 'disallow') +
          '</td><td>' + d.crawlDelayMs + 'ms</td></tr>';
      }).join('') + '</table>';
    drawBars(panel.querySelector('#srch-corpus-chart'),
      stats.topics.slice(0, 18).map(function (t) { return [t.topic, t.pages]; }), '#7bc47f');
    function inspect() {
      var term = panel.querySelector('#srch-term').value;
      var info = Core.termInfo(term);
      panel.querySelector('#srch-term-out').innerHTML =
        '<p>Stem <span class="srch-kbd">' + esc(info.term) + '</span> · document frequency ' + fmt(info.df) +
        ' · idf ' + info.idf.toFixed(3) +
        (info.dictionary ? ' · dictionary topic ' + esc(info.dictionary.topic) +
          ' · synonyms: ' + info.dictionary.synonyms.map(function (s) {
            return '<button class="srch-chip" data-syn="' + esc(s) + '">' + esc(s) + '</button>';
          }).join('') : ' · not in dictionary catalog') + '</p>';
      panel.querySelectorAll('[data-syn]').forEach(function (b) {
        b.addEventListener('click', function () { input.value = b.getAttribute('data-syn'); showTab('Results'); runSearch(); });
      });
    }
    panel.querySelector('#srch-term-go').addEventListener('click', inspect);
    inspect();
  }

  /* ---------- wiring ---------- */
  var tabPanels = { Results: function () { runSearch(true); }, Crawler: crawlerPanel,
    PageRank: pagerankPanel, Evaluation: evaluationPanel, Corpus: corpusPanel };
  function showTab(name) {
    el.querySelectorAll('.srch-tab').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-tab') === name);
    });
    if (name !== 'Results' && !state.ready) {
      panel.innerHTML = '<p>Building index…</p>';
      return;
    }
    tabPanels[name]();
  }
  el.querySelectorAll('.srch-tab').forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.getAttribute('data-tab')); });
  });
  el.querySelector('#srch-go').addEventListener('click', function () { showTab('Results'); runSearch(); });
  input.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { suggestBox.style.display = 'none'; showTab('Results'); runSearch(); }
  });
  input.addEventListener('input', function () {
    if (!state.ready) return;
    var suggestions = Core.suggest(input.value, 8);
    if (!suggestions.length || !input.value.trim()) { suggestBox.style.display = 'none'; return; }
    suggestBox.innerHTML = suggestions.map(function (s) {
      return '<button data-suggest="' + esc(s.text) + '"><span>' + esc(s.text) +
        '</span><span style="opacity:.6">' + esc(s.kind) + ' · ' + fmt(s.count) + '</span></button>';
    }).join('');
    suggestBox.style.display = 'block';
    suggestBox.querySelectorAll('[data-suggest]').forEach(function (b) {
      b.addEventListener('click', function () {
        input.value = b.getAttribute('data-suggest');
        suggestBox.style.display = 'none';
        showTab('Results'); runSearch();
      });
    });
  });
  input.addEventListener('blur', function () {
    later(function () { suggestBox.style.display = 'none'; }, 180);
  });

  panel.innerHTML = '<p>Building inverted index over ' + fmt(counts.pages) + ' simulated pages…</p>';
  later(function () {
    var index = Core.getIndex();
    Core.pagerank();
    state.ready = true;
    var st = index.stats();
    el.querySelector('#srch-stats').innerHTML =
      statCard(fmt(st.docs), 'Pages indexed') + statCard(fmt(st.vocab), 'Vocabulary') +
      statCard(fmt(st.postings), 'Postings') + statCard(st.avgDocLen, 'Avg weighted doc len') +
      statCard(st.builtMs + ' ms', 'Index build') + statCard(fmt(counts.queries), 'Logged queries');
    el.querySelector('#srch-trending').innerHTML =
      '<span class="srch-note">Trending:</span> ' + Core.trending(8).map(function (t) {
        return '<button class="srch-chip" data-trend="' + esc(t.text) + '">' + esc(t.text) + '</button>';
      }).join('');
    el.querySelectorAll('[data-trend]').forEach(function (b) {
      b.addEventListener('click', function () { input.value = b.getAttribute('data-trend'); showTab('Results'); runSearch(); });
    });
    runSearch();
  }, 40);

  return function destroy() {
    destroyed = true;
    timers.forEach(clearTimeout);
  };
}

if (root.SING && root.SING.registerEngine) {
  root.SING.registerEngine({
    id: 'search', name: 'Search Engine', icon: '🔎',
    tagline: 'Crawler sim, inverted index, BM25 + PageRank over 70k simulated pages',
    open: open
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { open: open };
})(typeof window !== 'undefined' ? window : globalThis);
