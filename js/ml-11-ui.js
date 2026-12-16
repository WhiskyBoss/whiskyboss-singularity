/* WhiskyBoss Singularity — ML engine UI (simulated datasets, 模擬示意).
   Copyright (c) WhiskyBoss. All Rights Reserved. WHISKYBOSS-SINGULARITY-1005 */
(function (root) {
'use strict';
var Core = root.__SING_ML_CORE__;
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
  '.ml-wrap{font-family:inherit;color:inherit}',
  '.ml-note{opacity:.75;font-size:.85em;margin:.4em 0}',
  '.ml-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:10px 0}',
  '.ml-bar{display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin:10px 0}',
  '.ml-bar label{font-size:.85em;display:flex;flex-direction:column;gap:3px}',
  '.ml-input,.ml-bar select,.ml-bar input{padding:8px 10px;border-radius:9px;border:1px solid var(--border,#8885);background:var(--surface,#0001);color:inherit}',
  '.ml-btn{padding:9px 14px;border-radius:10px;border:1px solid var(--border,#8885);background:var(--surface,#0001);color:inherit;cursor:pointer}',
  '.ml-btn:hover{filter:brightness(1.15)}',
  '.ml-btn-primary{background:var(--accent,#7c4dff);color:#fff;border-color:transparent;font-weight:600}',
  '.ml-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0 8px}',
  '.ml-tab{padding:7px 13px;border-radius:999px;border:1px solid var(--border,#8885);background:transparent;color:inherit;cursor:pointer}',
  '.ml-tab.on{background:var(--accent,#7c4dff);color:#fff;border-color:transparent}',
  '.ml-canvas{width:100%;max-width:560px;height:280px;border:1px solid var(--border,#8884);border-radius:10px}',
  '.ml-canvas-sq{width:100%;max-width:420px;height:420px;border:1px solid var(--border,#8884);border-radius:10px}',
  '.ml-cols{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}',
  '@media(max-width:820px){.ml-cols{grid-template-columns:1fr}}',
  '.ml-table{width:100%;border-collapse:collapse;font-size:.9em}',
  '.ml-table td,.ml-table th{padding:5px 8px;border-bottom:1px solid var(--border,#8883);text-align:left;overflow-wrap:anywhere}',
  '.ml-chip{display:inline-block;padding:3px 10px;margin:2px;border-radius:999px;border:1px solid var(--border,#8885);cursor:pointer;font-size:.85em;background:transparent;color:inherit}',
  '.ml-gen{font-size:1.05em;line-height:1.6;border:1px solid var(--border,#8884);border-radius:10px;padding:12px;margin:8px 0}',
  '.ml-glyph{display:grid;grid-template-columns:repeat(8,34px);gap:3px;margin:10px 0}',
  '.ml-glyph button{width:34px;height:34px;border-radius:5px;border:1px solid var(--border,#8885);background:transparent;cursor:pointer}',
  '.ml-glyph button.on{background:var(--accent,#7c4dff)}'
].join('\n');
var CLASS_COLORS = ['#d4a017', '#4da3ff', '#7bc47f', '#ff7b72', '#b388ff', '#4dd0e1'];

function open(el, ctx) {
  var destroyed = false, timers = [];
  function later(fn, ms) { var t = setTimeout(function () { if (!destroyed) fn(); }, ms || 0); timers.push(t); return t; }
  var counts = Core.counts();
  var datasets = Core.listDatasets();
  el.innerHTML =
    '<style>' + CSS + '</style><div class="ml-wrap">' +
    '<p class="ml-note">模擬示意 simulated data. Tensor autograd, MLP and a tiny transformer train live in this tab — no server, no libraries.</p>' +
    '<div class="ml-stats">' +
      statCard(fmt(counts.rows), 'Dataset rows') + statCard(counts.datasets, 'Datasets') +
      statCard(fmt(counts.sentences), 'Corpus sentences') + statCard(fmt(counts.embeddings), 'Embedding words') +
      statCard(fmt(counts.glyphs), 'Glyph samples') + statCard(fmt(counts.experiments), 'Logged runs (模擬)') +
    '</div>' +
    '<div class="ml-tabs" id="ml-tabs">' +
      ['MLP Lab', 'Transformer', 'Classic ML', 'Embeddings & Glyphs', 'Catalog'].map(function (t, i) {
        return '<button class="ml-tab' + (i === 0 ? ' on' : '') + '" data-tab="' + t + '">' + t + '</button>';
      }).join('') +
    '</div><div id="ml-panel"></div></div>';
  var panel = el.querySelector('#ml-panel');
  function award(xp, why) {
    try { if (root.SING && root.SING.award) root.SING.award(xp, why); } catch (e) { /* noop */ }
  }
  function datasetOptions(selected) {
    return datasets.map(function (d) {
      return '<option value="' + d.idx + '"' + (d.idx === selected ? ' selected' : '') + '>' +
        esc(d.name) + ' (' + d.kind + ', ' + d.features + 'f' +
        (d.classes ? ', ' + d.classes + ' classes' : '') + ')</option>';
    }).join('');
  }
  function drawCurves(canvas, seriesList) {
    if (!canvas || !canvas.getContext) return;
    var g = canvas.getContext('2d'); if (!g) return;
    var W = canvas.width = (canvas.clientWidth || 560) * 2, H = canvas.height = 560;
    g.clearRect(0, 0, W, H);
    var all = [];
    seriesList.forEach(function (s) { all = all.concat(s.values); });
    var max = Math.max.apply(null, all.concat([1e-9]));
    var min = Math.min.apply(null, all.concat([0]));
    g.strokeStyle = '#8886'; g.lineWidth = 1;
    for (var i = 0; i <= 4; i++) {
      var y = 30 + (H - 70) * i / 4;
      g.beginPath(); g.moveTo(70, y); g.lineTo(W - 20, y); g.stroke();
      g.fillStyle = '#999'; g.font = '22px sans-serif';
      g.fillText((max - (max - min) * i / 4).toFixed(2), 4, y + 7);
    }
    seriesList.forEach(function (s) {
      g.strokeStyle = s.color; g.lineWidth = 3; g.beginPath();
      s.values.forEach(function (v, i2) {
        var x = 70 + (W - 100) * i2 / Math.max(1, s.values.length - 1);
        var y2 = 30 + (H - 70) * (1 - (v - min) / Math.max(1e-12, max - min));
        if (i2 === 0) g.moveTo(x, y2); else g.lineTo(x, y2);
      });
      g.stroke();
    });
    g.font = '24px sans-serif';
    seriesList.forEach(function (s, i3) {
      g.fillStyle = s.color;
      g.fillText('— ' + s.label, 80 + i3 * 260, H - 12);
    });
  }
  function drawScatter(canvas, points, opts) {
    if (!canvas || !canvas.getContext) return;
    var g = canvas.getContext('2d'); if (!g) return;
    var W = canvas.width = (canvas.clientWidth || 420) * 2, H = canvas.height = 840;
    g.clearRect(0, 0, W, H);
    var xs = points.map(function (p) { return p[0]; }), ys = points.map(function (p) { return p[1]; });
    if (opts && opts.grid) { xs = xs.concat(opts.grid.xs); ys = ys.concat(opts.grid.ys); }
    var xMin = Math.min.apply(null, xs), xMax = Math.max.apply(null, xs);
    var yMin = Math.min.apply(null, ys), yMax = Math.max.apply(null, ys);
    function px(x) { return 30 + (W - 60) * (x - xMin) / Math.max(1e-9, xMax - xMin); }
    function py(y) { return H - 30 - (H - 60) * (y - yMin) / Math.max(1e-9, yMax - yMin); }
    if (opts && opts.grid) {
      var grid = opts.grid, res = grid.xs.length;
      var cellW = (W - 60) / res, cellH = (H - 60) / res;
      for (var i = 0; i < res; i++) for (var j = 0; j < res; j++) {
        var proba = grid.proba[i][j], best = 0;
        proba.forEach(function (p, c) { if (p > proba[best]) best = c; });
        g.globalAlpha = 0.14 + 0.5 * proba[best];
        g.fillStyle = CLASS_COLORS[best % CLASS_COLORS.length];
        g.fillRect(px(grid.xs[j]) - cellW / 2, py(grid.ys[i]) - cellH / 2, cellW + 1, cellH + 1);
      }
      g.globalAlpha = 1;
    }
    points.forEach(function (p) {
      g.fillStyle = CLASS_COLORS[(p[2] || 0) % CLASS_COLORS.length];
      g.beginPath(); g.arc(px(p[0]), py(p[1]), 5, 0, 2 * Math.PI); g.fill();
    });
  }

  /* ---------- MLP lab ---------- */
  function mlpPanel() {
    var moons = datasets.find(function (d) { return d.generator === 'moons'; }) || datasets[0];
    panel.innerHTML =
      '<p class="ml-note">Full-batch autograd MLP: pick a catalog dataset, architecture and optimiser, then train in-tab.</p>' +
      '<div class="ml-bar">' +
      '<label>Dataset <select id="ml-ds">' + datasetOptions(moons.idx) + '</select></label>' +
      '<label>Hidden layers <select id="ml-hidden"><option>16</option><option selected>32,16</option>' +
      '<option>64,32</option><option>64,64,32</option><option>8</option></select></label>' +
      '<label>Activation <select id="ml-act"><option>relu</option><option>tanh</option><option>gelu</option>' +
      '<option>sigmoid</option><option>swish</option></select></label>' +
      '<label>Optimiser <select id="ml-opt"><option>adam</option><option>sgd</option><option>rmsprop</option>' +
      '<option>adagrad</option><option>adamw</option></select></label>' +
      '<label>Epochs <input type="number" id="ml-epochs" value="50" min="5" max="300" style="width:80px"></label>' +
      '<label>LR <input type="number" id="ml-lr" value="0.01" step="0.001" min="0.0001" style="width:90px"></label>' +
      '<label>Dropout <input type="number" id="ml-drop" value="0" step="0.05" min="0" max="0.6" style="width:80px"></label>' +
      '<button class="ml-btn ml-btn-primary" id="ml-train">Train MLP</button></div>' +
      '<div id="ml-out"><p class="ml-note">Not trained yet.</p></div>';
    panel.querySelector('#ml-train').addEventListener('click', function () {
      var out = panel.querySelector('#ml-out');
      out.innerHTML = '<p>Training…</p>';
      later(function () {
        var dsIdx = Number(panel.querySelector('#ml-ds').value);
        var hidden = panel.querySelector('#ml-hidden').value.split(',').map(Number);
        var t0 = Date.now();
        var res = Core.trainOnDataset(dsIdx, {
          hidden: hidden,
          activation: panel.querySelector('#ml-act').value,
          optimizer: panel.querySelector('#ml-opt').value,
          epochs: Number(panel.querySelector('#ml-epochs').value) || 50,
          lr: Number(panel.querySelector('#ml-lr').value) || 0.01,
          dropout: Number(panel.querySelector('#ml-drop').value) || 0,
          seed: Math.floor(Math.random() * 1e6)
        });
        award(5, 'train MLP ' + res.meta.name);
        var hist = res.history;
        var metricCards = res.isRegression
          ? statCard(res.report.r2.toFixed(4), 'Test R²') + statCard(res.report.rmse.toFixed(4), 'Test RMSE') +
            statCard(res.report.mae.toFixed(4), 'Test MAE')
          : statCard((res.report.accuracy * 100).toFixed(2) + '%', 'Test accuracy') +
            statCard(res.report.macroF1.toFixed(4), 'Macro F1');
        out.innerHTML =
          '<div class="ml-stats">' + metricCards +
            statCard(fmt(res.mlp.paramCount()), 'Parameters') +
            statCard(hist[0].loss.toFixed(4) + ' → ' + hist[hist.length - 1].loss.toFixed(4), 'Loss') +
            statCard((Date.now() - t0) + ' ms', 'Train time') +
          '</div>' +
          '<div class="ml-cols"><div><h4>Loss + metric curves</h4>' +
          '<canvas class="ml-canvas" id="ml-loss"></canvas></div>' +
          '<div><h4>' + (res.meta.features === 2 && !res.isRegression ? 'Decision boundary (test points)' : 'Data (first 2 features / PCA)') +
          '</h4><canvas class="ml-canvas-sq" id="ml-boundary"></canvas></div></div>' +
          (res.isRegression ? '' :
            '<h4>Confusion matrix (rows = true)</h4><table class="ml-table"><tr><th></th>' +
            res.report.confusion.map(function (_, c) { return '<th>pred ' + c + '</th>'; }).join('') + '</tr>' +
            res.report.confusion.map(function (row, c) {
              return '<tr><th>true ' + c + '</th>' + row.map(function (v) { return '<td>' + v + '</td>'; }).join('') + '</tr>';
            }).join('') + '</table>' +
            '<h4>Per-class</h4><table class="ml-table"><tr><th>Class</th><th>Precision</th><th>Recall</th><th>F1</th><th>Support</th></tr>' +
            res.report.perClass.map(function (p) {
              return '<tr><td>' + p.class + '</td><td>' + p.precision.toFixed(3) + '</td><td>' +
                p.recall.toFixed(3) + '</td><td>' + p.f1.toFixed(3) + '</td><td>' + p.support + '</td></tr>';
            }).join('') + '</table>');
        drawCurves(out.querySelector('#ml-loss'), [
          { label: 'loss', color: '#ff7b72', values: hist.map(function (h) { return h.loss; }) },
          { label: res.isRegression ? 'val R²' : 'val acc', color: '#4da3ff',
            values: hist.map(function (h) { return h.valMetric; }) }
        ]);
        var canvas = out.querySelector('#ml-boundary');
        if (res.meta.features === 2 && !res.isRegression) {
          var xs = res.testX.map(function (r) { return r[0]; }), ys = res.testX.map(function (r) { return r[1]; });
          var grid = res.mlp.decisionGrid(
            [Math.min.apply(null, xs), Math.max.apply(null, xs)],
            [Math.min.apply(null, ys), Math.max.apply(null, ys)], 42);
          drawScatter(canvas, res.testX.map(function (r, i) { return [r[0], r[1], res.split.test.y[i]]; }), { grid: grid });
        } else {
          var proj = Core.pca(res.testX, 2).transform(res.testX);
          drawScatter(canvas, proj.map(function (r, i) {
            return [r[0], r[1], res.isRegression ? 0 : res.split.test.y[i]];
          }));
        }
      }, 30);
    });
  }

  /* ---------- transformer ---------- */
  var transformerState = null;
  function transformerPanel() {
    if (!transformerState) {
      var vocab = Core.buildVocab(Core.data().sentences.slice(0, 6000), 160);
      var sequences = Core.data().sentences.slice(0, 4000)
        .map(function (s) { return vocab.encode(s); })
        .filter(function (s) { return s.length >= 4; });
      transformerState = { vocab: vocab, sequences: sequences, model: null, history: [] };
    }
    var st = transformerState;
    panel.innerHTML =
      '<p class="ml-note">Tiny decoder-only transformer (2 layers, d_model 32, 4 heads, causal mask, LayerNorm, GELU) ' +
      'trained by the same autograd core on the simulated sentence corpus. Vocab ' + st.vocab.vocab.length +
      ' words from ' + fmt(st.sequences.length) + ' sequences.</p>' +
      '<div class="ml-bar">' +
      '<label>Steps <input type="number" id="ml-tf-steps" value="160" min="10" max="600" style="width:90px"></label>' +
      '<label>LR <input type="number" id="ml-tf-lr" value="0.005" step="0.001" style="width:90px"></label>' +
      '<button class="ml-btn ml-btn-primary" id="ml-tf-train">Train transformer</button>' +
      '<span id="ml-tf-status" class="ml-note">' + (st.model ? 'Model ready (' + fmt(st.model.paramCount()) + ' params).' : 'No model yet.') + '</span></div>' +
      '<div class="ml-cols"><div><h4>Training loss</h4><canvas class="ml-canvas" id="ml-tf-loss"></canvas></div>' +
      '<div><h4>Attention (layer 1, head 1)</h4><canvas class="ml-canvas-sq" id="ml-tf-attn"></canvas>' +
      '<div id="ml-tf-attn-words" class="ml-note"></div></div></div>' +
      '<h4>Generate</h4><div class="ml-bar">' +
      '<label>Prompt <input class="ml-input" id="ml-tf-prompt" value="the distiller" style="width:220px"></label>' +
      '<label>Temperature <input type="number" id="ml-tf-temp" value="0.85" step="0.05" min="0.1" max="2" style="width:90px"></label>' +
      '<label>Top-k <input type="number" id="ml-tf-topk" value="8" min="0" max="40" style="width:80px"></label>' +
      '<button class="ml-btn" id="ml-tf-gen">Generate 14 tokens</button></div>' +
      '<div class="ml-gen" id="ml-tf-out">Train first, then generate.</div>' +
      '<p class="ml-note">Vocab sample: ' + esc(st.vocab.vocab.slice(2, 42).join(' · ')) + ' …</p>';
    function drawLoss() {
      drawCurves(panel.querySelector('#ml-tf-loss'), [
        { label: 'loss', color: '#b388ff', values: st.history.map(function (h) { return h.loss; }) },
        { label: 'smoothed', color: '#d4a017',
          values: Core.smoothSeries(st.history.map(function (h) { return h.loss; }), 0.12) }
      ]);
    }
    function drawAttention() {
      if (!st.model) return;
      var prompt = panel.querySelector('#ml-tf-prompt').value || 'the distiller';
      var ids = st.vocab.encode(prompt);
      if (ids.length < 2) ids = st.vocab.encode('the distiller studies');
      var attn = st.model.attentionMap(ids);
      var canvas = panel.querySelector('#ml-tf-attn');
      if (canvas && canvas.getContext) {
        var g = canvas.getContext('2d');
        if (g) {
          var n = attn.length, W = canvas.width = 840, H = canvas.height = 840, cell = W / n;
          g.clearRect(0, 0, W, H);
          for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) {
            g.globalAlpha = Math.min(1, attn[i][j] * 1.6);
            g.fillStyle = '#7c4dff';
            g.fillRect(j * cell + 1, i * cell + 1, cell - 2, cell - 2);
          }
          g.globalAlpha = 1;
        }
      }
      panel.querySelector('#ml-tf-attn-words').textContent =
        'Rows attend to columns: ' + ids.map(function (id) { return st.vocab.vocab[id]; }).join(' | ');
    }
    if (st.history.length) { drawLoss(); drawAttention(); }
    panel.querySelector('#ml-tf-train').addEventListener('click', function () {
      var steps = Number(panel.querySelector('#ml-tf-steps').value) || 160;
      var lr = Number(panel.querySelector('#ml-tf-lr').value) || 0.005;
      st.model = new Core.TinyTransformer({ vocabSize: st.vocab.vocab.length,
        dModel: 32, nHead: 4, nLayer: 2, seed: Math.floor(Math.random() * 1e6) });
      st.history = [];
      var optimizer = Core.makeOptimizer('adam', st.model.params(), { lr: lr });
      var r = Core.rng(Math.floor(Math.random() * 1e9));
      var status = panel.querySelector('#ml-tf-status');
      var done = 0;
      award(5, 'train transformer');
      (function chunk() {
        if (destroyed) return;
        var t0 = Date.now();
        while (done < steps && Date.now() - t0 < 90) {
          var batch = [];
          for (var b = 0; b < 8; b++) batch.push(st.sequences[Math.floor(r() * st.sequences.length)]);
          optimizer.setLr(Core.lrSchedule('warmup-cosine', lr, done, steps));
          var loss = st.model.trainBatch(batch, optimizer);
          st.history.push({ step: done + 1, loss: loss });
          done++;
        }
        status.textContent = 'Step ' + done + '/' + steps + ' · loss ' +
          st.history[st.history.length - 1].loss.toFixed(3) +
          ' · perplexity ' + Math.exp(Math.min(20, st.history[st.history.length - 1].loss)).toFixed(1);
        drawLoss();
        if (done < steps) later(chunk, 10);
        else { status.textContent += ' · done (' + fmt(st.model.paramCount()) + ' params)'; drawAttention(); }
      })();
    });
    panel.querySelector('#ml-tf-gen').addEventListener('click', function () {
      var out = panel.querySelector('#ml-tf-out');
      if (!st.model) { out.textContent = 'Train the transformer first.'; return; }
      var prompt = panel.querySelector('#ml-tf-prompt').value || 'the distiller';
      var ids = st.vocab.encode(prompt);
      var generated = st.model.generate(ids, 14, {
        temperature: Number(panel.querySelector('#ml-tf-temp').value) || 0.85,
        topK: Number(panel.querySelector('#ml-tf-topk').value) || 0,
        seed: Math.floor(Math.random() * 1e9)
      });
      out.innerHTML = '<b>' + esc(prompt) + '</b> ' +
        esc(st.vocab.decode(generated.slice(ids.length))) +
        '<div class="ml-note">Simulated-corpus generation; grammar is learned, facts are fictional.</div>';
      drawAttention();
    });
  }

  /* ---------- classic ML ---------- */
  function classicPanel() {
    panel.innerHTML =
      '<p class="ml-note">kNN, CART decision tree, Gaussian naive Bayes, k-means, PCA and closed-form ridge on catalog data.</p>' +
      '<div class="ml-bar"><label>Dataset <select id="ml-cl-ds">' + datasetOptions(1) + '</select></label>' +
      '<label>k (kNN / k-means) <input type="number" id="ml-cl-k" value="5" min="1" max="25" style="width:80px"></label>' +
      '<label>Tree depth <input type="number" id="ml-cl-depth" value="6" min="1" max="12" style="width:80px"></label>' +
      '<button class="ml-btn ml-btn-primary" id="ml-cl-go">Run comparison</button></div>' +
      '<div id="ml-cl-out"><p class="ml-note">Not run yet.</p></div>';
    panel.querySelector('#ml-cl-go').addEventListener('click', function () {
      var out = panel.querySelector('#ml-cl-out');
      out.innerHTML = '<p>Running…</p>';
      later(function () {
        var ds = Core.getDataset(Number(panel.querySelector('#ml-cl-ds').value));
        var k = Number(panel.querySelector('#ml-cl-k').value) || 5;
        var isReg = ds.meta.kind === 'regression';
        var split = Core.splitData(ds.X, ds.y, 0.25, 11, !isReg);
        var norm = Core.fitNormalizer(split.train.X);
        var trainX = norm.transform(split.train.X), testX = norm.transform(split.test.X);
        var rows = [];
        if (!isReg) {
          rows.push(['kNN (k=' + k + ', distance-weighted)',
            Core.accuracy(split.test.y, Core.knnPredict(trainX, split.train.y, testX, k, true))]);
          var tree = Core.decisionTree(trainX, split.train.y,
            { maxDepth: Number(panel.querySelector('#ml-cl-depth').value) || 6 });
          rows.push(['Decision tree (' + tree.nodes + ' nodes, depth ' + tree.depth + ')',
            Core.accuracy(split.test.y, tree.predict(testX))]);
          rows.push(['Gaussian naive Bayes',
            Core.accuracy(split.test.y, Core.gaussianNB(trainX, split.train.y, ds.meta.classes).predict(testX))]);
          var mlpRes = Core.trainOnDataset(ds.meta.idx, { epochs: 35, hidden: [32, 16], seed: 5 });
          rows.push(['MLP 32,16 (autograd)', mlpRes.report.accuracy]);
        } else {
          var ridge = Core.linearRegressionClosedForm(trainX, split.train.y, 1.0);
          rows.push(['Ridge regression (closed form) R²',
            Core.regressionMetrics(split.test.y, ridge.predict(testX)).r2]);
          var mlpReg = Core.trainOnDataset(ds.meta.idx, { epochs: 35, hidden: [32, 16], seed: 5 });
          rows.push(['MLP 32,16 (autograd) R²', mlpReg.report.r2]);
        }
        var km = Core.kmeans(trainX.slice(0, 700), Math.min(k, 8), { seed: 3 });
        var proj = Core.pca(ds.X, 2);
        award(3, 'classic ML comparison');
        out.innerHTML =
          '<table class="ml-table"><tr><th>Model</th><th>' + (isReg ? 'Test R²' : 'Test accuracy') + '</th></tr>' +
          rows.map(function (r) {
            return '<tr><td>' + esc(r[0]) + '</td><td>' + (isReg ? r[1].toFixed(4) : (r[1] * 100).toFixed(2) + '%') + '</td></tr>';
          }).join('') + '</table>' +
          '<div class="ml-stats">' +
            statCard(km.sizes.join(' / '), 'k-means cluster sizes') +
            statCard(km.inertia.toFixed(1), 'k-means inertia') +
            statCard(proj.explainedRatio.slice(0, 2).map(function (v) { return (v * 100).toFixed(1) + '%'; }).join(' + '),
              'PCA variance (PC1+PC2)') +
          '</div>' +
          '<h4>PCA projection (coloured by ' + (isReg ? 'target quartile' : 'class') + ')</h4>' +
          '<canvas class="ml-canvas-sq" id="ml-cl-pca"></canvas>';
        var pts2 = proj.transform(ds.X.slice(0, 900));
        drawScatter(out.querySelector('#ml-cl-pca'), pts2.map(function (p, i) {
          var label = isReg ? Math.min(3, Math.max(0, Math.floor((ds.y[i] + 3) / 1.8))) : ds.y[i];
          return [p[0], p[1], label];
        }));
      }, 30);
    });
  }

  /* ---------- embeddings & glyphs ---------- */
  function embeddingsPanel() {
    panel.innerHTML =
      '<div class="ml-cols"><div><h4>Word embeddings (8-D catalog)</h4>' +
      '<div class="ml-bar"><label>Word <input class="ml-input" id="ml-emb-word" value="whisky"></label>' +
      '<button class="ml-btn" id="ml-emb-go">Nearest neighbours</button></div>' +
      '<div id="ml-emb-out"></div>' +
      '<h4>Analogy a : b :: c : ?</h4><div class="ml-bar">' +
      '<input class="ml-input" id="ml-an-a" value="whisky" style="width:110px">' +
      '<input class="ml-input" id="ml-an-b" value="cask" style="width:110px">' +
      '<input class="ml-input" id="ml-an-c" value="sea" style="width:110px">' +
      '<button class="ml-btn" id="ml-an-go">Solve</button></div><div id="ml-an-out"></div></div>' +
      '<div><h4>8×8 glyph classifier</h4>' +
      '<p class="ml-note">Click cells to draw a digit, or load a catalog sample. Classified by nearest class template; ' +
      'an MLP can also be trained on the glyph catalog.</p>' +
      '<div class="ml-glyph" id="ml-glyph"></div>' +
      '<div class="ml-bar"><button class="ml-btn" id="ml-glyph-random">Random sample</button>' +
      '<button class="ml-btn" id="ml-glyph-clear">Clear</button>' +
      '<button class="ml-btn ml-btn-primary" id="ml-glyph-classify">Classify</button>' +
      '<button class="ml-btn" id="ml-glyph-mlp">Train glyph MLP</button></div>' +
      '<div id="ml-glyph-out"></div></div></div>';
    function nearest() {
      var word = panel.querySelector('#ml-emb-word').value.trim().toLowerCase();
      var rows = Core.nearestWords(word, 10);
      panel.querySelector('#ml-emb-out').innerHTML = rows.length
        ? '<table class="ml-table"><tr><th>Word</th><th>Cluster</th><th>Cosine</th></tr>' +
          rows.map(function (r) {
            return '<tr><td><button class="ml-chip" data-word="' + esc(r.word) + '">' + esc(r.word) +
              '</button></td><td>' + esc(Core.clusterName(r.cluster)) + '</td><td>' + r.similarity.toFixed(3) + '</td></tr>';
          }).join('') + '</table>'
        : '<p class="ml-note">Word not in catalog. Try whisky, sea, star, cask, harbour…</p>';
      panel.querySelectorAll('[data-word]').forEach(function (b) {
        b.addEventListener('click', function () {
          panel.querySelector('#ml-emb-word').value = b.getAttribute('data-word'); nearest();
        });
      });
    }
    panel.querySelector('#ml-emb-go').addEventListener('click', nearest);
    nearest();
    panel.querySelector('#ml-an-go').addEventListener('click', function () {
      var a = panel.querySelector('#ml-an-a').value.trim().toLowerCase();
      var b = panel.querySelector('#ml-an-b').value.trim().toLowerCase();
      var c = panel.querySelector('#ml-an-c').value.trim().toLowerCase();
      var rows = Core.analogy(a, b, c, 6);
      panel.querySelector('#ml-an-out').innerHTML = rows.length
        ? '<p>' + esc(a) + ' : ' + esc(b) + ' :: ' + esc(c) + ' : <b>' + esc(rows[0].word) + '</b></p>' +
          rows.map(function (r) {
            return '<span class="ml-chip">' + esc(r.word) + ' ' + r.similarity.toFixed(3) + '</span>';
          }).join('')
        : '<p class="ml-note">One of those words is not in the catalog.</p>';
    });
    var pixels = new Array(64).fill(0), trueLabel = null;
    var glyphHost = panel.querySelector('#ml-glyph');
    function renderGlyph() {
      glyphHost.innerHTML = pixels.map(function (v, i) {
        return '<button data-cell="' + i + '" class="' + (v ? 'on' : '') + '" aria-label="cell ' + i + '"></button>';
      }).join('');
      glyphHost.querySelectorAll('[data-cell]').forEach(function (b) {
        b.addEventListener('click', function () {
          var i = Number(b.getAttribute('data-cell'));
          pixels[i] = pixels[i] ? 0 : 1; trueLabel = null; renderGlyph();
        });
      });
    }
    renderGlyph();
    panel.querySelector('#ml-glyph-random').addEventListener('click', function () {
      var glyphs = Core.data().glyphs;
      var g = glyphs[Math.floor(Math.random() * glyphs.length)];
      pixels = Core.decodeGlyph(g[1]); trueLabel = g[0]; renderGlyph();
      panel.querySelector('#ml-glyph-out').innerHTML =
        '<p class="ml-note">Catalog sample, true label ' + trueLabel + '. Now classify it.</p>';
    });
    panel.querySelector('#ml-glyph-clear').addEventListener('click', function () {
      pixels = new Array(64).fill(0); trueLabel = null; renderGlyph();
    });
    panel.querySelector('#ml-glyph-classify').addEventListener('click', function () {
      var scored = Core.classifyGlyph(pixels);
      panel.querySelector('#ml-glyph-out').innerHTML =
        '<p>Prediction: <b style="font-size:1.4em">' + scored[0].digit + '</b>' +
        (trueLabel != null ? ' (true ' + trueLabel + ')' : '') + '</p>' +
        scored.slice(0, 4).map(function (s) {
          return '<span class="ml-chip">' + s.digit + ' · dist ' + s.distance.toFixed(2) + '</span>';
        }).join('');
    });
    panel.querySelector('#ml-glyph-mlp').addEventListener('click', function () {
      var out = panel.querySelector('#ml-glyph-out');
      out.innerHTML = '<p>Training glyph MLP on 3,000 samples…</p>';
      later(function () {
        var ds = Core.glyphDataset(4000);
        var split = Core.splitData(ds.X, ds.y, 0.25, 4, true);
        var mlp = new Core.MLP([64, 48, 10], { activation: 'relu', seed: 8 });
        var hist = mlp.fit(split.train.X, split.train.y,
          { epochs: 18, batchSize: 64, lr: 0.008, task: 'classification',
            valX: split.test.X, valY: split.test.y });
        var acc = Core.accuracy(split.test.y, mlp.predict(split.test.X));
        award(4, 'train glyph MLP');
        out.innerHTML = '<p>Glyph MLP test accuracy <b>' + (acc * 100).toFixed(2) + '%</b> · loss ' +
          hist[0].loss.toFixed(3) + ' → ' + hist[hist.length - 1].loss.toFixed(3) +
          ' · ' + fmt(mlp.paramCount()) + ' params</p>';
      }, 30);
    });
  }

  /* ---------- catalog ---------- */
  function catalogPanel() {
    var models = ['mlp', 'logreg', 'knn', 'tree', 'transformer', 'cnn-lite', 'svm-rbf', 'gbm-lite'];
    panel.innerHTML =
      '<p class="ml-note">Simulated experiment log and model-zoo catalogs, queried live.</p>' +
      '<h4>Experiment leaderboard (模擬 runs)</h4>' +
      '<div class="ml-bar"><label>Model <select id="ml-cat-model"><option value="">all</option>' +
      models.map(function (m) { return '<option>' + m + '</option>'; }).join('') + '</select></label>' +
      '<button class="ml-btn" id="ml-cat-go">Query</button></div><div id="ml-cat-out"></div>' +
      '<h4>Mean performance by model family</h4><table class="ml-table">' +
      '<tr><th>Model</th><th>Runs</th><th>Mean acc</th><th>Best acc</th><th>Mean seconds</th></tr>' +
      Core.experimentStats().map(function (s) {
        return '<tr><td>' + esc(s.model) + '</td><td>' + fmt(s.runs) + '</td><td>' +
          s.meanAccuracy.toFixed(4) + '</td><td>' + s.bestAccuracy.toFixed(4) + '</td><td>' +
          s.meanSeconds.toFixed(1) + '</td></tr>';
      }).join('') + '</table>' +
      '<h4>Model zoo</h4><div class="ml-bar">' +
      '<label>Task <select id="ml-zoo-task"><option value="">all</option>' +
      ['classification', 'regression', 'sequence', 'vision', 'embedding', 'forecasting']
        .map(function (t) { return '<option>' + t + '</option>'; }).join('') + '</select></label>' +
      '<label>Search <input class="ml-input" id="ml-zoo-q" placeholder="name fragment"></label>' +
      '<button class="ml-btn" id="ml-zoo-go">Query zoo</button></div><div id="ml-zoo-out"></div>';
    function leaderboard() {
      var model = panel.querySelector('#ml-cat-model').value || null;
      var rows = Core.experimentLeaderboard({ model: model, limit: 15 });
      panel.querySelector('#ml-cat-out').innerHTML =
        '<table class="ml-table"><tr><th>Run</th><th>Model</th><th>Dataset</th><th>LR</th><th>Epochs</th><th>Hidden</th><th>Acc</th><th>Loss</th></tr>' +
        rows.map(function (r) {
          return '<tr><td>#' + r.id + '</td><td>' + esc(r.model) + '</td><td>' + esc(r.dataset) +
            '</td><td>' + r.lr + '</td><td>' + r.epochs + '</td><td>' + r.hidden + '</td><td>' +
            r.accuracy.toFixed(4) + '</td><td>' + r.loss.toFixed(4) + '</td></tr>';
        }).join('') + '</table>';
    }
    function zoo() {
      var rows = Core.modelZoo({ task: panel.querySelector('#ml-zoo-task').value || null,
        search: panel.querySelector('#ml-zoo-q').value || null, limit: 15 });
      panel.querySelector('#ml-zoo-out').innerHTML = rows.length
        ? '<table class="ml-table"><tr><th>Name</th><th>Task</th><th>Layers</th><th>Activation</th><th>Optimiser</th><th>Dropout</th><th>Params*</th></tr>' +
          rows.map(function (r) {
            return '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.task) + '</td><td>' +
              esc(r.layers.join('→')) + '</td><td>' + esc(r.activation) + '</td><td>' + esc(r.optimizer) +
              '</td><td>' + r.dropout + '</td><td>' + fmt(r.params) + '</td></tr>';
          }).join('') + '</table><p class="ml-note">*for 8→4 input/output dims.</p>'
        : '<p class="ml-note">No zoo entries match.</p>';
    }
    panel.querySelector('#ml-cat-go').addEventListener('click', leaderboard);
    panel.querySelector('#ml-zoo-go').addEventListener('click', zoo);
    leaderboard(); zoo();
  }

  var tabPanels = { 'MLP Lab': mlpPanel, 'Transformer': transformerPanel,
    'Classic ML': classicPanel, 'Embeddings & Glyphs': embeddingsPanel, 'Catalog': catalogPanel };
  function showTab(name) {
    el.querySelectorAll('.ml-tab').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-tab') === name);
    });
    tabPanels[name]();
  }
  el.querySelectorAll('.ml-tab').forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.getAttribute('data-tab')); });
  });
  mlpPanel();
  return function destroy() {
    destroyed = true;
    timers.forEach(clearTimeout);
  };
}

if (root.SING && root.SING.registerEngine) {
  root.SING.registerEngine({
    id: 'ml', name: 'Machine Learning', icon: '🧠',
    tagline: 'Tensor autograd, MLP + tiny transformer training in-tab, 48 simulated datasets',
    open: open
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { open: open };
})(typeof window !== 'undefined' ? window : globalThis);
