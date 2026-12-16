/* WhiskyBoss Singularity — ML engine core (simulated datasets, 模擬示意).
   Copyright (c) WhiskyBoss. All Rights Reserved.
   Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Tensor library with reverse-mode autograd, MLP + tiny transformer training
   in-tab, classic ML (kNN/k-means/PCA/tree/NB/regression), dataset catalog.
   Pure logic: runs headless in Node; DOM/canvas live in ml-11-ui.js. */
(function (root) {
'use strict';

function data() {
  var d = root.__SING_DATA_ML__;
  if ((!d || !d.rows) && typeof require !== 'undefined' && typeof __dirname !== 'undefined') {
    var fs = null;
    try { fs = require('fs'); } catch (e) { /* browser */ }
    if (fs) {
      fs.readdirSync(__dirname).filter(function (f) { return /^ml-0\d-.*\.js$/.test(f); })
        .sort().forEach(function (f) { require(__dirname + '/' + f); });
      d = root.__SING_DATA_ML__;
    }
  }
  return d || { rows: [], sentences: [], embeddings: [], glyphs: [], experiments: [], zoo: [], datasets: [], clusters: [] };
}
function counts() {
  var d = data();
  return { rows: d.rows.length, sentences: d.sentences.length, embeddings: d.embeddings.length,
    glyphs: d.glyphs.length, experiments: d.experiments.length, zoo: d.zoo.length,
    datasets: d.datasets.length, clusters: d.clusters.length };
}
function rng(seed) {
  var s = (seed >>> 0) || 1;
  return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
function gauss(r) {
  var u = Math.max(1e-12, r()), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function shuffle(arr, r) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(r() * (i + 1)), t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

/* ================= scalar autograd (teaching core) ================= */
function Value(v, parents, op) {
  this.data = v; this.grad = 0; this._parents = parents || []; this._op = op || '';
  this._backward = function () {};
}
Value.prototype.add = function (o) {
  o = o instanceof Value ? o : new Value(o);
  var out = new Value(this.data + o.data, [this, o], '+'), self = this;
  out._backward = function () { self.grad += out.grad; o.grad += out.grad; };
  return out;
};
Value.prototype.mul = function (o) {
  o = o instanceof Value ? o : new Value(o);
  var out = new Value(this.data * o.data, [this, o], '*'), self = this;
  out._backward = function () { self.grad += o.data * out.grad; o.grad += self.data * out.grad; };
  return out;
};
Value.prototype.tanh = function () {
  var t = Math.tanh(this.data), out = new Value(t, [this], 'tanh'), self = this;
  out._backward = function () { self.grad += (1 - t * t) * out.grad; };
  return out;
};
Value.prototype.relu = function () {
  var out = new Value(Math.max(0, this.data), [this], 'relu'), self = this;
  out._backward = function () { self.grad += (self.data > 0 ? out.grad : 0); };
  return out;
};
Value.prototype.pow = function (n) {
  var out = new Value(Math.pow(this.data, n), [this], 'pow'), self = this;
  out._backward = function () { self.grad += n * Math.pow(self.data, n - 1) * out.grad; };
  return out;
};
Value.prototype.backward = function () {
  var topo = [], seen = new Set();
  (function build(v) {
    if (seen.has(v)) return; seen.add(v);
    v._parents.forEach(build); topo.push(v);
  })(this);
  this.grad = 1;
  for (var i = topo.length - 1; i >= 0; i--) topo[i]._backward();
};

/* ================= 2-D tensor autograd ================= */
function Tensor(rows, cols, dataArr, requiresGrad) {
  this.rows = rows; this.cols = cols;
  this.data = dataArr instanceof Float64Array ? dataArr : new Float64Array(dataArr || rows * cols);
  this.grad = null;
  this.requiresGrad = !!requiresGrad;
  this._parents = []; /* [{t, bw(gOut)->Float64Array}] */
}
Tensor.zeros = function (r, c, grad) { return new Tensor(r, c, new Float64Array(r * c), grad); };
Tensor.from2D = function (arr, grad) {
  var r = arr.length, c = arr[0].length, d = new Float64Array(r * c);
  for (var i = 0; i < r; i++) for (var j = 0; j < c; j++) d[i * c + j] = arr[i][j];
  return new Tensor(r, c, d, grad);
};
Tensor.randn = function (r, c, scale, rand) {
  var d = new Float64Array(r * c);
  for (var i = 0; i < d.length; i++) d[i] = gauss(rand) * scale;
  return new Tensor(r, c, d, true);
};
Tensor.prototype.to2D = function () {
  var out = [];
  for (var i = 0; i < this.rows; i++) out.push(Array.from(this.data.slice(i * this.cols, (i + 1) * this.cols)));
  return out;
};
Tensor.prototype.item = function () { return this.data[0]; };
function opResult(rows, cols, dataArr, parents) {
  var t = new Tensor(rows, cols, dataArr, false);
  t._parents = parents;
  return t;
}
Tensor.prototype.backward = function () {
  var topo = [], seen = new Set();
  (function build(t) {
    if (seen.has(t)) return; seen.add(t);
    t._parents.forEach(function (p) { build(p.t); });
    topo.push(t);
  })(this);
  topo.forEach(function (t) { if (!t.grad) t.grad = new Float64Array(t.rows * t.cols); });
  this.grad[0] += 1;
  for (var i = topo.length - 1; i >= 0; i--) {
    var t = topo[i];
    if (!t._parents.length) continue;
    var g = t.grad;
    t._parents.forEach(function (p) {
      var pg = p.bw(g);
      var dst = p.t.grad;
      for (var k = 0; k < dst.length; k++) dst[k] += pg[k];
    });
  }
};
function matmulRaw(a, ar, ac, b, bc) {
  var out = new Float64Array(ar * bc);
  for (var i = 0; i < ar; i++) {
    for (var k = 0; k < ac; k++) {
      var aik = a[i * ac + k]; if (!aik) continue;
      var bo = k * bc, oo = i * bc;
      for (var j = 0; j < bc; j++) out[oo + j] += aik * b[bo + j];
    }
  }
  return out;
}
function transposeRaw(a, r, c) {
  var out = new Float64Array(r * c);
  for (var i = 0; i < r; i++) for (var j = 0; j < c; j++) out[j * r + i] = a[i * c + j];
  return out;
}
function matmul(A, B) {
  if (A.cols !== B.rows) throw new Error('matmul shape ' + A.rows + 'x' + A.cols + ' @ ' + B.rows + 'x' + B.cols);
  var out = matmulRaw(A.data, A.rows, A.cols, B.data, B.cols);
  return opResult(A.rows, B.cols, out, [
    { t: A, bw: function (g) { return matmulRaw(g, A.rows, B.cols, transposeRaw(B.data, B.rows, B.cols), B.rows); } },
    { t: B, bw: function (g) { return matmulRaw(transposeRaw(A.data, A.rows, A.cols), A.cols, A.rows, g, B.cols); } }
  ]);
}
function transpose(A) {
  return opResult(A.cols, A.rows, transposeRaw(A.data, A.rows, A.cols), [
    { t: A, bw: function (g) { return transposeRaw(g, A.cols, A.rows); } }
  ]);
}
function broadcastShape(A, B) {
  var rows = Math.max(A.rows, B.rows), cols = Math.max(A.cols, B.cols);
  if ((A.rows !== rows && A.rows !== 1) || (B.rows !== rows && B.rows !== 1) ||
      (A.cols !== cols && A.cols !== 1) || (B.cols !== cols && B.cols !== 1)) {
    throw new Error('broadcast shape ' + A.rows + 'x' + A.cols + ' vs ' + B.rows + 'x' + B.cols);
  }
  return [rows, cols];
}
function expandAt(T, i, j) { return T.data[(T.rows === 1 ? 0 : i) * T.cols + (T.cols === 1 ? 0 : j)]; }
function reduceGrad(g, rows, cols, T) {
  var out = new Float64Array(T.rows * T.cols);
  for (var i = 0; i < rows; i++) for (var j = 0; j < cols; j++) {
    out[(T.rows === 1 ? 0 : i) * T.cols + (T.cols === 1 ? 0 : j)] += g[i * cols + j];
  }
  return out;
}
function add(A, B) {
  var shape = broadcastShape(A, B), rows = shape[0], cols = shape[1];
  var out = new Float64Array(rows * cols);
  for (var i = 0; i < rows; i++) for (var j = 0; j < cols; j++) out[i * cols + j] = expandAt(A, i, j) + expandAt(B, i, j);
  return opResult(rows, cols, out, [
    { t: A, bw: function (g) { return reduceGrad(g, rows, cols, A); } },
    { t: B, bw: function (g) { return reduceGrad(g, rows, cols, B); } }
  ]);
}
function sub(A, B) { return add(A, scale(B, -1)); }
function mul(A, B) {
  var shape = broadcastShape(A, B), rows = shape[0], cols = shape[1];
  var out = new Float64Array(rows * cols);
  for (var i = 0; i < rows; i++) for (var j = 0; j < cols; j++) out[i * cols + j] = expandAt(A, i, j) * expandAt(B, i, j);
  return opResult(rows, cols, out, [
    { t: A, bw: function (g) {
        var full = new Float64Array(rows * cols);
        for (var i2 = 0; i2 < rows; i2++) for (var j2 = 0; j2 < cols; j2++) full[i2 * cols + j2] = g[i2 * cols + j2] * expandAt(B, i2, j2);
        return reduceGrad(full, rows, cols, A); } },
    { t: B, bw: function (g) {
        var full = new Float64Array(rows * cols);
        for (var i2 = 0; i2 < rows; i2++) for (var j2 = 0; j2 < cols; j2++) full[i2 * cols + j2] = g[i2 * cols + j2] * expandAt(A, i2, j2);
        return reduceGrad(full, rows, cols, B); } }
  ]);
}
function scale(A, c) {
  var out = new Float64Array(A.data.length);
  for (var i = 0; i < out.length; i++) out[i] = A.data[i] * c;
  return opResult(A.rows, A.cols, out, [
    { t: A, bw: function (g) { var o = new Float64Array(g.length); for (var k = 0; k < g.length; k++) o[k] = g[k] * c; return o; } }
  ]);
}
function elementwise(A, f, df) {
  var out = new Float64Array(A.data.length);
  for (var i = 0; i < out.length; i++) out[i] = f(A.data[i]);
  return opResult(A.rows, A.cols, out, [
    { t: A, bw: function (g) {
        var o = new Float64Array(g.length);
        for (var k = 0; k < g.length; k++) o[k] = g[k] * df(A.data[k], out[k]);
        return o; } }
  ]);
}
function relu(A) { return elementwise(A, function (x) { return x > 0 ? x : 0; }, function (x) { return x > 0 ? 1 : 0; }); }
function leakyRelu(A, a) { a = a == null ? 0.01 : a; return elementwise(A, function (x) { return x > 0 ? x : a * x; }, function (x) { return x > 0 ? 1 : a; }); }
function tanhT(A) { return elementwise(A, Math.tanh, function (x, y) { return 1 - y * y; }); }
function sigmoidT(A) {
  return elementwise(A, function (x) { return 1 / (1 + Math.exp(-x)); },
    function (x, y) { return y * (1 - y); });
}
function gelu(A) {
  var c = Math.sqrt(2 / Math.PI);
  return elementwise(A,
    function (x) { return 0.5 * x * (1 + Math.tanh(c * (x + 0.044715 * x * x * x))); },
    function (x) {
      var u = c * (x + 0.044715 * x * x * x), t = Math.tanh(u);
      var du = c * (1 + 3 * 0.044715 * x * x);
      return 0.5 * (1 + t) + 0.5 * x * (1 - t * t) * du;
    });
}
function swish(A) {
  return elementwise(A,
    function (x) { return x / (1 + Math.exp(-x)); },
    function (x, y) { var s = 1 / (1 + Math.exp(-x)); return y + s * (1 - y); });
}
var ACTIVATIONS = { relu: relu, tanh: tanhT, sigmoid: sigmoidT, gelu: gelu, swish: swish,
  'leaky-relu': function (A) { return leakyRelu(A); },
  identity: function (A) { return scale(A, 1); } };
function softmaxRows(A) {
  var out = new Float64Array(A.data.length);
  for (var i = 0; i < A.rows; i++) {
    var mx = -Infinity, j;
    for (j = 0; j < A.cols; j++) mx = Math.max(mx, A.data[i * A.cols + j]);
    var sum = 0;
    for (j = 0; j < A.cols; j++) { out[i * A.cols + j] = Math.exp(A.data[i * A.cols + j] - mx); sum += out[i * A.cols + j]; }
    for (j = 0; j < A.cols; j++) out[i * A.cols + j] /= sum;
  }
  return opResult(A.rows, A.cols, out, [
    { t: A, bw: function (g) {
        var o = new Float64Array(g.length);
        for (var i2 = 0; i2 < A.rows; i2++) {
          var dot = 0, j2;
          for (j2 = 0; j2 < A.cols; j2++) dot += g[i2 * A.cols + j2] * out[i2 * A.cols + j2];
          for (j2 = 0; j2 < A.cols; j2++) o[i2 * A.cols + j2] = out[i2 * A.cols + j2] * (g[i2 * A.cols + j2] - dot);
        }
        return o; } }
  ]);
}
function sliceCols(A, a, b) {
  var cols = b - a, out = new Float64Array(A.rows * cols);
  for (var i = 0; i < A.rows; i++) for (var j = 0; j < cols; j++) out[i * cols + j] = A.data[i * A.cols + a + j];
  return opResult(A.rows, cols, out, [
    { t: A, bw: function (g) {
        var o = new Float64Array(A.rows * A.cols);
        for (var i2 = 0; i2 < A.rows; i2++) for (var j2 = 0; j2 < cols; j2++) o[i2 * A.cols + a + j2] = g[i2 * cols + j2];
        return o; } }
  ]);
}
function concatCols(list) {
  var rows = list[0].rows, cols = list.reduce(function (s, t) { return s + t.cols; }, 0);
  var out = new Float64Array(rows * cols), offsets = [], off = 0;
  list.forEach(function (t) { offsets.push(off); off += t.cols; });
  list.forEach(function (t, ti) {
    for (var i = 0; i < rows; i++) for (var j = 0; j < t.cols; j++) {
      out[i * cols + offsets[ti] + j] = t.data[i * t.cols + j];
    }
  });
  return opResult(rows, cols, out, list.map(function (t, ti) {
    return { t: t, bw: function (g) {
      var o = new Float64Array(rows * t.cols);
      for (var i = 0; i < rows; i++) for (var j = 0; j < t.cols; j++) o[i * t.cols + j] = g[i * cols + offsets[ti] + j];
      return o; } };
  }));
}
function embeddingLookup(table, ids) {
  var d = table.cols, out = new Float64Array(ids.length * d);
  ids.forEach(function (id, i) {
    for (var j = 0; j < d; j++) out[i * d + j] = table.data[id * d + j];
  });
  return opResult(ids.length, d, out, [
    { t: table, bw: function (g) {
        var o = new Float64Array(table.rows * d);
        ids.forEach(function (id, i) {
          for (var j = 0; j < d; j++) o[id * d + j] += g[i * d + j];
        });
        return o; } }
  ]);
}
function layernorm(X, gamma, beta, eps) {
  eps = eps == null ? 1e-5 : eps;
  var rows = X.rows, cols = X.cols, out = new Float64Array(rows * cols);
  var means = new Float64Array(rows), invStd = new Float64Array(rows), xhat = new Float64Array(rows * cols);
  for (var i = 0; i < rows; i++) {
    var mean = 0, j;
    for (j = 0; j < cols; j++) mean += X.data[i * cols + j];
    mean /= cols; means[i] = mean;
    var variance = 0;
    for (j = 0; j < cols; j++) { var dv = X.data[i * cols + j] - mean; variance += dv * dv; }
    variance /= cols;
    invStd[i] = 1 / Math.sqrt(variance + eps);
    for (j = 0; j < cols; j++) {
      xhat[i * cols + j] = (X.data[i * cols + j] - mean) * invStd[i];
      out[i * cols + j] = gamma.data[j] * xhat[i * cols + j] + beta.data[j];
    }
  }
  return opResult(rows, cols, out, [
    { t: X, bw: function (g) {
        var o = new Float64Array(rows * cols);
        for (var i2 = 0; i2 < rows; i2++) {
          var dxhat = new Float64Array(cols), sumDxhat = 0, sumDxhatXhat = 0, j2;
          for (j2 = 0; j2 < cols; j2++) {
            dxhat[j2] = g[i2 * cols + j2] * gamma.data[j2];
            sumDxhat += dxhat[j2];
            sumDxhatXhat += dxhat[j2] * xhat[i2 * cols + j2];
          }
          for (j2 = 0; j2 < cols; j2++) {
            o[i2 * cols + j2] = invStd[i2] / cols *
              (cols * dxhat[j2] - sumDxhat - xhat[i2 * cols + j2] * sumDxhatXhat);
          }
        }
        return o; } },
    { t: gamma, bw: function (g) {
        var o = new Float64Array(cols);
        for (var i2 = 0; i2 < rows; i2++) for (var j2 = 0; j2 < cols; j2++) o[j2] += g[i2 * cols + j2] * xhat[i2 * cols + j2];
        return o; } },
    { t: beta, bw: function (g) {
        var o = new Float64Array(cols);
        for (var i2 = 0; i2 < rows; i2++) for (var j2 = 0; j2 < cols; j2++) o[j2] += g[i2 * cols + j2];
        return o; } }
  ]);
}
function crossEntropy(logits, labels) {
  var rows = logits.rows, cols = logits.cols, loss = 0;
  var probs = new Float64Array(rows * cols);
  for (var i = 0; i < rows; i++) {
    var mx = -Infinity, j;
    for (j = 0; j < cols; j++) mx = Math.max(mx, logits.data[i * cols + j]);
    var sum = 0;
    for (j = 0; j < cols; j++) { probs[i * cols + j] = Math.exp(logits.data[i * cols + j] - mx); sum += probs[i * cols + j]; }
    for (j = 0; j < cols; j++) probs[i * cols + j] /= sum;
    loss += -Math.log(Math.max(1e-12, probs[i * cols + labels[i]]));
  }
  loss /= rows;
  return opResult(1, 1, new Float64Array([loss]), [
    { t: logits, bw: function (g) {
        var o = new Float64Array(rows * cols);
        for (var i2 = 0; i2 < rows; i2++) for (var j2 = 0; j2 < cols; j2++) {
          o[i2 * cols + j2] = g[0] * (probs[i2 * cols + j2] - (j2 === labels[i2] ? 1 : 0)) / rows;
        }
        return o; } }
  ]);
}
function mseLoss(pred, target) {
  var n = pred.data.length, loss = 0;
  for (var i = 0; i < n; i++) { var dv = pred.data[i] - target.data[i]; loss += dv * dv; }
  loss /= n;
  return opResult(1, 1, new Float64Array([loss]), [
    { t: pred, bw: function (g) {
        var o = new Float64Array(n);
        for (var k = 0; k < n; k++) o[k] = g[0] * 2 * (pred.data[k] - target.data[k]) / n;
        return o; } }
  ]);
}
function sumSquares(A) {
  var s = 0;
  for (var i = 0; i < A.data.length; i++) s += A.data[i] * A.data[i];
  return opResult(1, 1, new Float64Array([s]), [
    { t: A, bw: function (g) {
        var o = new Float64Array(A.data.length);
        for (var k = 0; k < o.length; k++) o[k] = g[0] * 2 * A.data[k];
        return o; } }
  ]);
}
function sumAll(A) {
  var s = 0;
  for (var i = 0; i < A.data.length; i++) s += A.data[i];
  return opResult(1, 1, new Float64Array([s]), [
    { t: A, bw: function (g) { return new Float64Array(A.data.length).fill(g[0]); } }
  ]);
}

/* ================= optimizers + schedules ================= */
function zeroGrad(params) { params.forEach(function (p) { p.grad = new Float64Array(p.data.length); }); }
function clipGradNorm(params, maxNorm) {
  var total = 0;
  params.forEach(function (p) { if (p.grad) for (var i = 0; i < p.grad.length; i++) total += p.grad[i] * p.grad[i]; });
  total = Math.sqrt(total);
  if (total > maxNorm) {
    var f = maxNorm / total;
    params.forEach(function (p) { if (p.grad) for (var i = 0; i < p.grad.length; i++) p.grad[i] *= f; });
  }
  return total;
}
function makeOptimizer(name, params, opts) {
  opts = opts || {};
  var lr = opts.lr || 0.01, wd = opts.weightDecay || 0;
  var state = params.map(function (p) {
    return { m: new Float64Array(p.data.length), v: new Float64Array(p.data.length) };
  });
  var stepCount = 0;
  return {
    name: name, lr: lr,
    setLr: function (v) { this.lr = v; },
    step: function () {
      stepCount++;
      var self = this;
      params.forEach(function (p, pi) {
        if (!p.grad) return;
        var st = state[pi];
        for (var i = 0; i < p.data.length; i++) {
          var g = p.grad[i] + wd * p.data[i];
          if (name === 'sgd') {
            st.m[i] = (opts.momentum || 0) * st.m[i] - self.lr * g;
            p.data[i] += st.m[i];
          } else if (name === 'adam' || name === 'adamw') {
            var b1 = 0.9, b2 = 0.999;
            st.m[i] = b1 * st.m[i] + (1 - b1) * g;
            st.v[i] = b2 * st.v[i] + (1 - b2) * g * g;
            var mHat = st.m[i] / (1 - Math.pow(b1, stepCount));
            var vHat = st.v[i] / (1 - Math.pow(b2, stepCount));
            p.data[i] -= self.lr * mHat / (Math.sqrt(vHat) + 1e-8);
            if (name === 'adamw') p.data[i] -= self.lr * wd * p.data[i];
          } else if (name === 'rmsprop') {
            st.v[i] = 0.9 * st.v[i] + 0.1 * g * g;
            p.data[i] -= self.lr * g / (Math.sqrt(st.v[i]) + 1e-8);
          } else if (name === 'adagrad') {
            st.v[i] += g * g;
            p.data[i] -= self.lr * g / (Math.sqrt(st.v[i]) + 1e-8);
          } else {
            p.data[i] -= self.lr * g;
          }
        }
      });
    }
  };
}
function lrSchedule(kind, baseLr, step, totalSteps) {
  var t = clamp(step / Math.max(1, totalSteps), 0, 1);
  if (kind === 'cosine') return baseLr * 0.5 * (1 + Math.cos(Math.PI * t));
  if (kind === 'step') return baseLr * Math.pow(0.5, Math.floor(t * 4));
  if (kind === 'exponential') return baseLr * Math.exp(-3 * t);
  if (kind === 'warmup-cosine') {
    if (t < 0.08) return baseLr * (t / 0.08);
    return baseLr * 0.5 * (1 + Math.cos(Math.PI * (t - 0.08) / 0.92));
  }
  return baseLr;
}

/* ================= datasets catalog access ================= */
var _dsCache = {};
function listDatasets() {
  return data().datasets.map(function (d) {
    return { idx: d[0], name: d[1], kind: d[2], features: d[3], classes: d[4], generator: d[5], description: d[6] };
  });
}
function getDataset(idx) {
  if (_dsCache[idx]) return _dsCache[idx];
  var meta = listDatasets()[idx];
  if (!meta) return null;
  var X = [], y = [];
  data().rows.forEach(function (row) {
    if (row[0] !== idx) return;
    X.push(row.slice(1, 1 + meta.features));
    y.push(row[1 + meta.features]);
  });
  var ds = { meta: meta, X: X, y: y, n: X.length };
  _dsCache[idx] = ds;
  return ds;
}
function splitData(X, y, testFrac, seed, stratify) {
  var r = rng(seed || 7), idx = X.map(function (_, i) { return i; });
  var trainIdx = [], testIdx = [];
  if (stratify) {
    var byClass = {};
    idx.forEach(function (i) { (byClass[y[i]] = byClass[y[i]] || []).push(i); });
    Object.keys(byClass).forEach(function (c) {
      var arr = shuffle(byClass[c].slice(), r);
      var nTest = Math.max(1, Math.round(arr.length * testFrac));
      testIdx = testIdx.concat(arr.slice(0, nTest));
      trainIdx = trainIdx.concat(arr.slice(nTest));
    });
  } else {
    shuffle(idx, r);
    var nT = Math.round(idx.length * testFrac);
    testIdx = idx.slice(0, nT); trainIdx = idx.slice(nT);
  }
  function pick(ids) { return { X: ids.map(function (i) { return X[i]; }), y: ids.map(function (i) { return y[i]; }), idx: ids }; }
  return { train: pick(trainIdx), test: pick(testIdx) };
}
function fitNormalizer(X) {
  var d = X[0].length, mean = new Array(d).fill(0), std = new Array(d).fill(0);
  X.forEach(function (row) { row.forEach(function (v, j) { mean[j] += v / X.length; }); });
  X.forEach(function (row) { row.forEach(function (v, j) { std[j] += (v - mean[j]) * (v - mean[j]) / X.length; }); });
  std = std.map(function (v) { return Math.sqrt(v) || 1; });
  return { mean: mean, std: std,
    transform: function (rows) {
      return rows.map(function (row) { return row.map(function (v, j) { return (v - mean[j]) / std[j]; }); });
    } };
}
function oneHot(labels, classes) {
  return labels.map(function (y) {
    var row = new Array(classes).fill(0); row[y] = 1; return row;
  });
}

/* ================= metrics ================= */
function accuracy(yTrue, yPred) {
  var ok = 0;
  yTrue.forEach(function (y, i) { if (y === yPred[i]) ok++; });
  return yTrue.length ? ok / yTrue.length : 0;
}
function confusionMatrix(yTrue, yPred, classes) {
  var m = Array.from({ length: classes }, function () { return new Array(classes).fill(0); });
  yTrue.forEach(function (y, i) { if (m[y] && m[y][yPred[i]] != null) m[y][yPred[i]]++; });
  return m;
}
function classificationReport(yTrue, yPred, classes) {
  var cm = confusionMatrix(yTrue, yPred, classes), per = [];
  for (var c = 0; c < classes; c++) {
    var tp = cm[c][c], fp = 0, fn = 0;
    for (var i = 0; i < classes; i++) { fp += cm[i][c]; fn += cm[c][i]; }
    fp -= tp; fn -= tp;
    var precision = tp + fp ? tp / (tp + fp) : 0;
    var recall = tp + fn ? tp / (tp + fn) : 0;
    per.push({ class: c, precision: precision, recall: recall,
      f1: precision + recall ? 2 * precision * recall / (precision + recall) : 0, support: tp + fn });
  }
  return { accuracy: accuracy(yTrue, yPred), confusion: cm, perClass: per,
    macroF1: per.reduce(function (s, p) { return s + p.f1; }, 0) / Math.max(1, classes) };
}
function regressionMetrics(yTrue, yPred) {
  var n = yTrue.length, mean = yTrue.reduce(function (a, b) { return a + b; }, 0) / n;
  var ssRes = 0, ssTot = 0, mae = 0;
  yTrue.forEach(function (y, i) {
    ssRes += (y - yPred[i]) * (y - yPred[i]);
    ssTot += (y - mean) * (y - mean);
    mae += Math.abs(y - yPred[i]);
  });
  return { rmse: Math.sqrt(ssRes / n), mae: mae / n, r2: ssTot ? 1 - ssRes / ssTot : 0 };
}
function rocAuc(yTrue, scores) {
  var pairs = yTrue.map(function (y, i) { return [scores[i], y]; })
    .sort(function (a, b) { return b[0] - a[0]; });
  var pos = yTrue.filter(function (y) { return y === 1; }).length, neg = yTrue.length - pos;
  if (!pos || !neg) return 0.5;
  var tp = 0, fp = 0, auc = 0, prevFpr = 0, prevTpr = 0;
  pairs.forEach(function (p) {
    if (p[1] === 1) tp++; else fp++;
    var fpr = fp / neg, tpr = tp / pos;
    auc += (fpr - prevFpr) * (tpr + prevTpr) / 2;
    prevFpr = fpr; prevTpr = tpr;
  });
  return auc;
}

/* ================= MLP ================= */
function MLP(sizes, opts) {
  opts = opts || {};
  this.sizes = sizes.slice();
  this.activation = opts.activation || 'relu';
  this.dropout = opts.dropout || 0;
  var r = rng(opts.seed || 1234);
  this.W = []; this.b = [];
  for (var l = 0; l < sizes.length - 1; l++) {
    var fanIn = sizes[l], fanOut = sizes[l + 1];
    var scaleInit = this.activation === 'relu' || this.activation === 'gelu'
      ? Math.sqrt(2 / fanIn) : Math.sqrt(1 / fanIn);
    this.W.push(Tensor.randn(fanIn, fanOut, scaleInit, r));
    this.b.push(Tensor.zeros(1, fanOut, true));
  }
  this._rng = r;
}
MLP.prototype.params = function () {
  var out = [];
  for (var l = 0; l < this.W.length; l++) { out.push(this.W[l]); out.push(this.b[l]); }
  return out;
};
MLP.prototype.paramCount = function () {
  return this.params().reduce(function (s, p) { return s + p.data.length; }, 0);
};
MLP.prototype.forward = function (X, training) {
  var h = X instanceof Tensor ? X : Tensor.from2D(X);
  var act = ACTIVATIONS[this.activation] || relu;
  for (var l = 0; l < this.W.length; l++) {
    h = add(matmul(h, this.W[l]), this.b[l]);
    if (l < this.W.length - 1) {
      h = act(h);
      if (training && this.dropout > 0) {
        var mask = new Float64Array(h.data.length), keep = 1 - this.dropout;
        for (var i = 0; i < mask.length; i++) mask[i] = this._rng() < keep ? 1 / keep : 0;
        h = mul(h, new Tensor(h.rows, h.cols, mask, false));
      }
    }
  }
  return h;
};
MLP.prototype.predictProba = function (X) { return softmaxRows(this.forward(X, false)).to2D(); };
MLP.prototype.predict = function (X) {
  return this.forward(X, false).to2D().map(function (row) {
    var best = 0;
    row.forEach(function (v, j) { if (v > row[best]) best = j; });
    return best;
  });
};
MLP.prototype.predictValues = function (X) {
  return this.forward(X, false).to2D().map(function (row) { return row[0]; });
};
/* Train with minibatches. task: 'classification' | 'regression'.
   onEpoch(epoch, {loss, trainMetric, valMetric}) may return false to stop. */
MLP.prototype.fit = function (X, y, opts) {
  opts = opts || {};
  var epochs = opts.epochs || 60, batchSize = opts.batchSize || 32;
  var task = opts.task || 'classification';
  var r = rng(opts.seed || 99);
  var optimizer = makeOptimizer(opts.optimizer || 'adam', this.params(),
    { lr: opts.lr || 0.01, momentum: opts.momentum == null ? 0.9 : opts.momentum,
      weightDecay: opts.weightDecay || 0 });
  var history = [], n = X.length, totalSteps = epochs * Math.ceil(n / batchSize), step = 0;
  var bestVal = task === 'classification' ? -Infinity : Infinity, patienceLeft = opts.patience || 0;
  for (var epoch = 0; epoch < epochs; epoch++) {
    var order = shuffle(X.map(function (_, i) { return i; }), r);
    var epochLoss = 0, batches = 0;
    for (var s = 0; s < n; s += batchSize) {
      var ids = order.slice(s, s + batchSize);
      var xb = Tensor.from2D(ids.map(function (i) { return X[i]; }));
      var logits = this.forward(xb, true);
      var loss;
      if (task === 'classification') {
        loss = crossEntropy(logits, ids.map(function (i) { return y[i]; }));
      } else {
        loss = mseLoss(logits, Tensor.from2D(ids.map(function (i) { return [y[i]]; })));
      }
      if (opts.l2) {
        var reg = null;
        this.W.forEach(function (w) { reg = reg ? add(reg, sumSquares(w)) : sumSquares(w); });
        loss = add(loss, scale(reg, opts.l2));
      }
      zeroGrad(this.params());
      loss.backward();
      if (opts.clip) clipGradNorm(this.params(), opts.clip);
      optimizer.setLr(lrSchedule(opts.schedule || 'constant', opts.lr || 0.01, step, totalSteps));
      optimizer.step();
      epochLoss += loss.item(); batches++; step++;
    }
    var trainMetric = task === 'classification'
      ? accuracy(y, this.predict(X))
      : regressionMetrics(y, this.predictValues(X)).r2;
    var valMetric = null;
    if (opts.valX) {
      valMetric = task === 'classification'
        ? accuracy(opts.valY, this.predict(opts.valX))
        : regressionMetrics(opts.valY, this.predictValues(opts.valX)).r2;
    }
    var rec = { epoch: epoch + 1, loss: epochLoss / Math.max(1, batches),
      trainMetric: trainMetric, valMetric: valMetric, lr: optimizer.lr };
    history.push(rec);
    if (opts.onEpoch && opts.onEpoch(epoch + 1, rec) === false) break;
    if (patienceLeft && valMetric != null) {
      var improved = task === 'classification' ? valMetric > bestVal + 1e-4 : valMetric > bestVal + 1e-4;
      if (improved) { bestVal = valMetric; patienceLeft = opts.patience; }
      else if (--patienceLeft <= 0) break;
    }
  }
  return history;
};
MLP.prototype.decisionGrid = function (xRange, yRange, resolution, fixed) {
  var pts = [], xs = [], ys = [];
  for (var i = 0; i < resolution; i++) {
    var yv = yRange[0] + (yRange[1] - yRange[0]) * i / (resolution - 1);
    ys.push(yv);
    for (var j = 0; j < resolution; j++) {
      var xv = xRange[0] + (xRange[1] - xRange[0]) * j / (resolution - 1);
      if (i === 0) xs.push(xv);
      var row = (fixed || []).slice(); row[0] = xv; row[1] = yv;
      pts.push(row);
    }
  }
  var proba = this.predictProba(pts);
  var grid = [];
  for (var k = 0; k < resolution; k++) grid.push(proba.slice(k * resolution, (k + 1) * resolution));
  return { xs: xs, ys: ys, proba: grid };
};

/* ================= classic ML ================= */
function euclidean(a, b) {
  var s = 0;
  for (var i = 0; i < a.length; i++) s += (a[i] - b[i]) * (a[i] - b[i]);
  return Math.sqrt(s);
}
function knnPredict(trainX, trainY, testX, k, weighted) {
  return testX.map(function (x) {
    var dists = trainX.map(function (tx, i) { return [euclidean(x, tx), trainY[i]]; })
      .sort(function (a, b) { return a[0] - b[0]; }).slice(0, k || 5);
    var votes = {};
    dists.forEach(function (d) {
      votes[d[1]] = (votes[d[1]] || 0) + (weighted ? 1 / (d[0] + 1e-6) : 1);
    });
    var best = null, bestV = -1;
    Object.keys(votes).forEach(function (c) { if (votes[c] > bestV) { bestV = votes[c]; best = Number(c); } });
    return best;
  });
}
function kmeans(X, k, opts) {
  opts = opts || {};
  var r = rng(opts.seed || 5), n = X.length, d = X[0].length;
  /* k-means++ seeding */
  var centers = [X[Math.floor(r() * n)].slice()];
  while (centers.length < k) {
    var dists = X.map(function (x) {
      return Math.min.apply(null, centers.map(function (c) { return euclidean(x, c); }));
    });
    var total = dists.reduce(function (s, v) { return s + v * v; }, 0), pick = r() * total, acc = 0, chosen = 0;
    for (var i = 0; i < n; i++) { acc += dists[i] * dists[i]; if (acc >= pick) { chosen = i; break; } }
    centers.push(X[chosen].slice());
  }
  var labels = new Array(n).fill(0), history = [];
  for (var iter = 0; iter < (opts.iterations || 60); iter++) {
    var inertia = 0, changed = 0;
    X.forEach(function (x, i2) {
      var best = 0, bestD = Infinity;
      centers.forEach(function (c, ci) {
        var dist = euclidean(x, c);
        if (dist < bestD) { bestD = dist; best = ci; }
      });
      if (labels[i2] !== best) changed++;
      labels[i2] = best; inertia += bestD * bestD;
    });
    history.push(inertia);
    var sums = centers.map(function () { return new Array(d).fill(0); });
    var countsC = new Array(k).fill(0);
    X.forEach(function (x, i3) {
      countsC[labels[i3]]++;
      x.forEach(function (v, j) { sums[labels[i3]][j] += v; });
    });
    centers = centers.map(function (c, ci) {
      return countsC[ci] ? sums[ci].map(function (v) { return v / countsC[ci]; }) : c;
    });
    if (!changed) break;
  }
  return { centers: centers, labels: labels, inertia: history[history.length - 1],
    history: history, iterations: history.length,
    sizes: centers.map(function (_, ci) { return labels.filter(function (l) { return l === ci; }).length; }) };
}
function solveLinear(A, b) {
  var n = A.length, M = A.map(function (row, i) { return row.concat([b[i]]); });
  for (var col = 0; col < n; col++) {
    var piv = col;
    for (var r2 = col + 1; r2 < n; r2++) if (Math.abs(M[r2][col]) > Math.abs(M[piv][col])) piv = r2;
    var tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
    var div = M[col][col] || 1e-12;
    for (var j = col; j <= n; j++) M[col][j] /= div;
    for (var r3 = 0; r3 < n; r3++) {
      if (r3 === col) continue;
      var f = M[r3][col];
      for (var j2 = col; j2 <= n; j2++) M[r3][j2] -= f * M[col][j2];
    }
  }
  return M.map(function (row) { return row[n]; });
}
function linearRegressionClosedForm(X, y, ridge) {
  var d = X[0].length + 1;
  var A = Array.from({ length: d }, function () { return new Array(d).fill(0); });
  var b = new Array(d).fill(0);
  X.forEach(function (row, i) {
    var xr = [1].concat(row);
    for (var p = 0; p < d; p++) {
      b[p] += xr[p] * y[i];
      for (var q = 0; q < d; q++) A[p][q] += xr[p] * xr[q];
    }
  });
  for (var k = 1; k < d; k++) A[k][k] += ridge || 1e-6;
  var w = solveLinear(A, b);
  return { weights: w.slice(1), bias: w[0],
    predict: function (rows) {
      return rows.map(function (row) {
        return w[0] + row.reduce(function (s, v, j) { return s + v * w[j + 1]; }, 0);
      });
    } };
}
function jacobiEigen(Ain, sweeps) {
  var n = Ain.length, A = Ain.map(function (row) { return row.slice(); });
  var V = Array.from({ length: n }, function (_, i) {
    return Array.from({ length: n }, function (_, j) { return i === j ? 1 : 0; });
  });
  for (var sweep = 0; sweep < (sweeps || 60); sweep++) {
    var off = 0, p, q;
    for (p = 0; p < n; p++) for (q = p + 1; q < n; q++) off += A[p][q] * A[p][q];
    if (off < 1e-14) break;
    for (p = 0; p < n; p++) for (q = p + 1; q < n; q++) {
      if (Math.abs(A[p][q]) < 1e-14) continue;
      var theta = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
      var c = Math.cos(theta), s = Math.sin(theta);
      for (var k = 0; k < n; k++) {
        var akp = A[k][p], akq = A[k][q];
        A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq;
      }
      for (var k2 = 0; k2 < n; k2++) {
        var apk = A[p][k2], aqk = A[q][k2];
        A[p][k2] = c * apk - s * aqk; A[q][k2] = s * apk + c * aqk;
        var vkp = V[k2][p], vkq = V[k2][q];
        V[k2][p] = c * vkp - s * vkq; V[k2][q] = s * vkp + c * vkq;
      }
    }
  }
  var order = Array.from({ length: n }, function (_, i) { return i; })
    .sort(function (a, b) { return A[b][b] - A[a][a]; });
  return { values: order.map(function (i) { return A[i][i]; }),
    vectors: order.map(function (i) { return V.map(function (row) { return row[i]; }); }) };
}
function pca(X, components) {
  var d = X[0].length, mean = new Array(d).fill(0);
  X.forEach(function (row) { row.forEach(function (v, j) { mean[j] += v / X.length; }); });
  var cov = Array.from({ length: d }, function () { return new Array(d).fill(0); });
  X.forEach(function (row) {
    for (var p = 0; p < d; p++) for (var q = 0; q < d; q++) {
      cov[p][q] += (row[p] - mean[p]) * (row[q] - mean[q]) / Math.max(1, X.length - 1);
    }
  });
  var eig = jacobiEigen(cov);
  var totalVar = eig.values.reduce(function (s, v) { return s + Math.max(0, v); }, 0) || 1;
  var comps = eig.vectors.slice(0, components || 2);
  return { mean: mean, components: comps, values: eig.values,
    explainedRatio: eig.values.map(function (v) { return Math.max(0, v) / totalVar; }),
    transform: function (rows) {
      return rows.map(function (row) {
        return comps.map(function (comp) {
          return comp.reduce(function (s, v, j) { return s + v * (row[j] - mean[j]); }, 0);
        });
      });
    } };
}
function gaussianNB(X, y, classes) {
  var d = X[0].length, stats = [];
  for (var c = 0; c < classes; c++) {
    var rows = X.filter(function (_, i) { return y[i] === c; });
    var mean = new Array(d).fill(0), variance = new Array(d).fill(0);
    rows.forEach(function (row) { row.forEach(function (v, j) { mean[j] += v / Math.max(1, rows.length); }); });
    rows.forEach(function (row) { row.forEach(function (v, j) { variance[j] += (v - mean[j]) * (v - mean[j]) / Math.max(1, rows.length); }); });
    stats.push({ mean: mean, variance: variance.map(function (v) { return v + 1e-9; }),
      prior: rows.length / X.length });
  }
  return { stats: stats,
    predict: function (rows) {
      return rows.map(function (row) {
        var best = 0, bestScore = -Infinity;
        stats.forEach(function (st, c2) {
          var score = Math.log(st.prior || 1e-12);
          row.forEach(function (v, j) {
            score += -0.5 * Math.log(2 * Math.PI * st.variance[j]) -
              (v - st.mean[j]) * (v - st.mean[j]) / (2 * st.variance[j]);
          });
          if (score > bestScore) { bestScore = score; best = c2; }
        });
        return best;
      });
    } };
}
function decisionTree(X, y, opts) {
  opts = opts || {};
  var maxDepth = opts.maxDepth || 5, minLeaf = opts.minLeaf || 8;
  var classes = Math.max.apply(null, y) + 1;
  function gini(ids) {
    var countsC = new Array(classes).fill(0);
    ids.forEach(function (i) { countsC[y[i]]++; });
    var s = 1;
    countsC.forEach(function (c) { var p = c / ids.length; s -= p * p; });
    return s;
  }
  function majority(ids) {
    var countsC = new Array(classes).fill(0);
    ids.forEach(function (i) { countsC[y[i]]++; });
    var best = 0;
    countsC.forEach(function (c, i) { if (c > countsC[best]) best = i; });
    return { label: best, distribution: countsC.map(function (c) { return c / ids.length; }) };
  }
  function build(ids, depth) {
    var maj = majority(ids);
    var node = { label: maj.label, distribution: maj.distribution, n: ids.length, depth: depth };
    if (depth >= maxDepth || ids.length <= minLeaf || gini(ids) === 0) return node;
    var bestGain = 1e-9, bestSplit = null, baseGini = gini(ids), d = X[0].length;
    for (var f = 0; f < d; f++) {
      var sorted = ids.slice().sort(function (a, b) { return X[a][f] - X[b][f]; });
      for (var s = minLeaf; s < sorted.length - minLeaf; s += Math.max(1, Math.floor(sorted.length / 24))) {
        var threshold = (X[sorted[s - 1]][f] + X[sorted[s]][f]) / 2;
        var left = sorted.slice(0, s), right = sorted.slice(s);
        var gain = baseGini - (left.length * gini(left) + right.length * gini(right)) / ids.length;
        if (gain > bestGain) { bestGain = gain; bestSplit = { feature: f, threshold: threshold, left: left, right: right }; }
      }
    }
    if (!bestSplit) return node;
    node.feature = bestSplit.feature; node.threshold = bestSplit.threshold; node.gain = bestGain;
    node.left = build(bestSplit.left, depth + 1);
    node.right = build(bestSplit.right, depth + 1);
    return node;
  }
  var rootNode = build(X.map(function (_, i) { return i; }), 0);
  function countNodes(node) { return node.left ? 1 + countNodes(node.left) + countNodes(node.right) : 1; }
  function treeDepth(node) { return node.left ? 1 + Math.max(treeDepth(node.left), treeDepth(node.right)) : 0; }
  return { root: rootNode, nodes: countNodes(rootNode), depth: treeDepth(rootNode),
    predict: function (rows) {
      return rows.map(function (row) {
        var node = rootNode;
        while (node.left) node = row[node.feature] <= node.threshold ? node.left : node.right;
        return node.label;
      });
    } };
}

/* ================= tiny transformer (char/word LM) ================= */
function buildVocab(sentences, maxVocab) {
  var freq = {};
  sentences.forEach(function (s) {
    s.split(/\s+/).forEach(function (w) { if (w) freq[w] = (freq[w] || 0) + 1; });
  });
  var words = Object.keys(freq).sort(function (a, b) { return freq[b] - freq[a]; })
    .slice(0, (maxVocab || 160) - 2);
  var vocab = ['<pad>', '<unk>'].concat(words);
  var stoi = {};
  vocab.forEach(function (w, i) { stoi[w] = i; });
  return { vocab: vocab, stoi: stoi, freq: freq,
    encode: function (text) {
      return text.toLowerCase().split(/\s+/).filter(Boolean)
        .map(function (w) { return stoi[w] == null ? 1 : stoi[w]; });
    },
    decode: function (ids) { return ids.map(function (i) { return vocab[i] || '<unk>'; }).join(' '); } };
}
function TinyTransformer(opts) {
  opts = opts || {};
  this.vocabSize = opts.vocabSize;
  this.dModel = opts.dModel || 32;
  this.nHead = opts.nHead || 4;
  this.nLayer = opts.nLayer || 2;
  this.maxLen = opts.maxLen || 16;
  if (this.dModel % this.nHead) throw new Error('dModel must divide by nHead');
  var r = rng(opts.seed || 2026), d = this.dModel;
  var s = function (fanIn) { return Math.sqrt(2 / fanIn); };
  this.tokEmb = Tensor.randn(this.vocabSize, d, 0.08, r);
  this.posEmb = Tensor.randn(this.maxLen, d, 0.04, r);
  this.layers = [];
  for (var l = 0; l < this.nLayer; l++) {
    this.layers.push({
      ln1g: Tensor.from2D([new Array(d).fill(1)], true), ln1b: Tensor.zeros(1, d, true),
      Wq: Tensor.randn(d, d, s(d), r), Wk: Tensor.randn(d, d, s(d), r),
      Wv: Tensor.randn(d, d, s(d), r), Wo: Tensor.randn(d, d, s(d), r),
      ln2g: Tensor.from2D([new Array(d).fill(1)], true), ln2b: Tensor.zeros(1, d, true),
      W1: Tensor.randn(d, d * 4, s(d), r), b1: Tensor.zeros(1, d * 4, true),
      W2: Tensor.randn(d * 4, d, s(d * 4), r), b2: Tensor.zeros(1, d, true)
    });
  }
  this.lnFg = Tensor.from2D([new Array(d).fill(1)], true);
  this.lnFb = Tensor.zeros(1, d, true);
  this.head = Tensor.randn(d, this.vocabSize, s(d), r);
  this.headBias = Tensor.zeros(1, this.vocabSize, true);
  this._rng = r;
}
TinyTransformer.prototype.params = function () {
  var out = [this.tokEmb, this.posEmb];
  this.layers.forEach(function (L) {
    ['ln1g', 'ln1b', 'Wq', 'Wk', 'Wv', 'Wo', 'ln2g', 'ln2b', 'W1', 'b1', 'W2', 'b2']
      .forEach(function (k) { out.push(L[k]); });
  });
  out.push(this.lnFg, this.lnFb, this.head, this.headBias);
  return out;
};
TinyTransformer.prototype.paramCount = function () {
  return this.params().reduce(function (s2, p) { return s2 + p.data.length; }, 0);
};
TinyTransformer.prototype.forward = function (ids) {
  var seq = ids.length, d = this.dModel, headDim = d / this.nHead;
  var x = add(embeddingLookup(this.tokEmb, ids),
    embeddingLookup(this.posEmb, ids.map(function (_, i) { return Math.min(i, this.maxLen - 1); }, this)));
  var maskData = new Float64Array(seq * seq);
  for (var i = 0; i < seq; i++) for (var j = 0; j < seq; j++) {
    if (j > i) maskData[i * seq + j] = -1e9;
  }
  var mask = new Tensor(seq, seq, maskData, false);
  for (var l = 0; l < this.nLayer; l++) {
    var L = this.layers[l];
    var h = layernorm(x, L.ln1g, L.ln1b);
    var Q = matmul(h, L.Wq), K = matmul(h, L.Wk), V = matmul(h, L.Wv);
    var heads = [];
    for (var hd = 0; hd < this.nHead; hd++) {
      var Qh = sliceCols(Q, hd * headDim, (hd + 1) * headDim);
      var Kh = sliceCols(K, hd * headDim, (hd + 1) * headDim);
      var Vh = sliceCols(V, hd * headDim, (hd + 1) * headDim);
      var scores = add(scale(matmul(Qh, transpose(Kh)), 1 / Math.sqrt(headDim)), mask);
      heads.push(matmul(softmaxRows(scores), Vh));
    }
    var attn = matmul(concatCols(heads), L.Wo);
    x = add(x, attn);
    var h2 = layernorm(x, L.ln2g, L.ln2b);
    var ff = add(matmul(gelu(add(matmul(h2, L.W1), L.b1)), L.W2), L.b2);
    x = add(x, ff);
  }
  var xf = layernorm(x, this.lnFg, this.lnFb);
  return add(matmul(xf, this.head), this.headBias);
};
/* Attention weights of layer 0 / head 0 for visualisation (no grad graph kept). */
TinyTransformer.prototype.attentionMap = function (ids) {
  var seq = ids.length, d = this.dModel, headDim = d / this.nHead;
  var x = add(embeddingLookup(this.tokEmb, ids),
    embeddingLookup(this.posEmb, ids.map(function (_, i) { return Math.min(i, this.maxLen - 1); }, this)));
  var L = this.layers[0];
  var h = layernorm(x, L.ln1g, L.ln1b);
  var Q = sliceCols(matmul(h, L.Wq), 0, headDim);
  var K = sliceCols(matmul(h, L.Wk), 0, headDim);
  var maskData = new Float64Array(seq * seq);
  for (var i = 0; i < seq; i++) for (var j = 0; j < seq; j++) if (j > i) maskData[i * seq + j] = -1e9;
  var scores = add(scale(matmul(Q, transpose(K)), 1 / Math.sqrt(headDim)),
    new Tensor(seq, seq, maskData, false));
  return softmaxRows(scores).to2D();
};
TinyTransformer.prototype.lossOn = function (ids) {
  if (ids.length < 2) return null;
  var logits = this.forward(ids.slice(0, -1));
  return crossEntropy(logits, ids.slice(1));
};
/* One optimiser step over a batch of token-id sequences. Returns mean loss. */
TinyTransformer.prototype.trainBatch = function (batchIds, optimizer) {
  var losses = [];
  batchIds.forEach(function (ids) {
    var l = this.lossOn(ids);
    if (l) losses.push(l);
  }, this);
  if (!losses.length) return null;
  var total = losses[0];
  for (var i = 1; i < losses.length; i++) total = add(total, losses[i]);
  total = scale(total, 1 / losses.length);
  zeroGrad(this.params());
  total.backward();
  clipGradNorm(this.params(), 1.0);
  optimizer.step();
  return total.item();
};
TinyTransformer.prototype.train = function (sequences, opts) {
  opts = opts || {};
  var steps = opts.steps || 120, batchSize = opts.batchSize || 8;
  var r = rng(opts.seed || 314);
  var optimizer = makeOptimizer(opts.optimizer || 'adam', this.params(),
    { lr: opts.lr || 0.004, weightDecay: opts.weightDecay || 0 });
  var history = [];
  for (var step = 0; step < steps; step++) {
    var batch = [];
    for (var b = 0; b < batchSize; b++) batch.push(sequences[Math.floor(r() * sequences.length)]);
    optimizer.setLr(lrSchedule(opts.schedule || 'warmup-cosine', opts.lr || 0.004, step, steps));
    var loss = this.trainBatch(batch, optimizer);
    history.push({ step: step + 1, loss: loss, perplexity: Math.exp(Math.min(20, loss)), lr: optimizer.lr });
    if (opts.onStep && opts.onStep(step + 1, history[history.length - 1]) === false) break;
  }
  return history;
};
TinyTransformer.prototype.nextTokenProbs = function (ids, temperature) {
  var logits = this.forward(ids.slice(-this.maxLen));
  var last = Array.from(logits.data.slice((logits.rows - 1) * logits.cols));
  var temp = temperature || 1;
  var mx = Math.max.apply(null, last.map(function (v) { return v / temp; }));
  var exps = last.map(function (v) { return Math.exp(v / temp - mx); });
  var sum = exps.reduce(function (a, b) { return a + b; }, 0);
  return exps.map(function (v) { return v / sum; });
};
TinyTransformer.prototype.generate = function (promptIds, nTokens, opts) {
  opts = opts || {};
  var r = rng(opts.seed || 2718), ids = promptIds.slice();
  var temperature = opts.temperature == null ? 0.9 : opts.temperature;
  var topK = opts.topK || 0;
  for (var i = 0; i < nTokens; i++) {
    var probs = this.nextTokenProbs(ids, Math.max(0.05, temperature));
    var order = probs.map(function (p, idx) { return [p, idx]; })
      .sort(function (a, b) { return b[0] - a[0]; });
    if (topK) order = order.slice(0, topK);
    var total = order.reduce(function (s, o) { return s + o[0]; }, 0);
    var pick = r() * total, chosen = order[0][1];
    for (var k = 0; k < order.length; k++) {
      pick -= order[k][0];
      if (pick <= 0) { chosen = order[k][1]; break; }
    }
    if (chosen === 0) chosen = order[order.length > 1 ? 1 : 0][1]; /* never emit <pad> */
    ids.push(chosen);
  }
  return ids;
};

/* ================= embeddings / glyphs / experiments / zoo ================= */
var _embIndex = null;
function embeddingIndex() {
  if (_embIndex) return _embIndex;
  var map = new Map();
  data().embeddings.forEach(function (e) { map.set(e[0], { cluster: e[1], vec: e.slice(2) }); });
  _embIndex = map;
  return map;
}
function cosine(a, b) {
  var dot = 0, na = 0, nb = 0;
  for (var i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na * nb) || 1);
}
function nearestWords(word, n) {
  var idx = embeddingIndex(), entry = idx.get(word);
  if (!entry) return [];
  var out = [];
  idx.forEach(function (e, w) {
    if (w !== word) out.push({ word: w, cluster: e.cluster, similarity: cosine(entry.vec, e.vec) });
  });
  out.sort(function (a, b) { return b.similarity - a.similarity; });
  return out.slice(0, n || 10);
}
function analogy(a, b, c, n) {
  var idx = embeddingIndex();
  if (!idx.get(a) || !idx.get(b) || !idx.get(c)) return [];
  var target = idx.get(b).vec.map(function (v, i) { return v - idx.get(a).vec[i] + idx.get(c).vec[i]; });
  var out = [];
  idx.forEach(function (e, w) {
    if ([a, b, c].indexOf(w) < 0) out.push({ word: w, cluster: e.cluster, similarity: cosine(target, e.vec) });
  });
  out.sort(function (x, y) { return y.similarity - x.similarity; });
  return out.slice(0, n || 8);
}
function clusterName(i) {
  var c = data().clusters[i];
  return c ? c[1] : 'cluster-' + i;
}
function decodeGlyph(hex) {
  var out = [];
  for (var i = 0; i < 8; i++) {
    var byte = parseInt(hex.substr(i * 2, 2), 16);
    for (var j = 7; j >= 0; j--) out.push((byte >> j) & 1);
  }
  return out;
}
function glyphDataset(limit) {
  var rows = data().glyphs.slice(0, limit || data().glyphs.length);
  return { X: rows.map(function (g) { return decodeGlyph(g[1]); }),
    y: rows.map(function (g) { return g[0]; }), n: rows.length };
}
function glyphTemplates() {
  var sums = Array.from({ length: 10 }, function () { return new Array(64).fill(0); });
  var countsC = new Array(10).fill(0);
  data().glyphs.forEach(function (g) {
    countsC[g[0]]++;
    decodeGlyph(g[1]).forEach(function (v, i) { sums[g[0]][i] += v; });
  });
  return sums.map(function (s, c) { return s.map(function (v) { return v / Math.max(1, countsC[c]); }); });
}
function shiftGlyph(pixels, dx, dy) {
  var out = new Array(64).fill(0);
  for (var y = 0; y < 8; y++) for (var x = 0; x < 8; x++) {
    var sx = x - dx, sy = y - dy;
    if (sx >= 0 && sx < 8 && sy >= 0 && sy < 8) out[y * 8 + x] = pixels[sy * 8 + sx];
  }
  return out;
}
/* Shift-invariant template matching: catalog glyphs jitter by +-1px, so the
   distance to each class template is minimised over the 9 neighbouring shifts. */
function classifyGlyph(pixels, templates) {
  templates = templates || glyphTemplates();
  var shifts = [];
  for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) shifts.push(shiftGlyph(pixels, dx, dy));
  var scored = templates.map(function (t, c) {
    var best = Infinity;
    shifts.forEach(function (sh) { best = Math.min(best, euclidean(sh, t)); });
    return { digit: c, distance: best };
  }).sort(function (a, b) { return a.distance - b.distance; });
  return scored;
}
function experimentLeaderboard(opts) {
  opts = opts || {};
  var rows = data().experiments.map(function (e) {
    return { id: e[0], model: e[1], datasetIdx: e[2],
      dataset: (listDatasets()[e[2]] || {}).name || '?', lr: e[3], epochs: e[4],
      batch: e[5], hidden: e[6], accuracy: e[7], loss: e[8], seconds: e[9] };
  });
  if (opts.model) rows = rows.filter(function (r) { return r.model === opts.model; });
  if (opts.datasetIdx != null) rows = rows.filter(function (r) { return r.datasetIdx === opts.datasetIdx; });
  rows.sort(function (a, b) { return b.accuracy - a.accuracy; });
  return rows.slice(0, opts.limit || 20);
}
function experimentStats() {
  var byModel = {};
  data().experiments.forEach(function (e) {
    var m = byModel[e[1]] || (byModel[e[1]] = { model: e[1], runs: 0, accSum: 0, best: 0, secSum: 0 });
    m.runs++; m.accSum += e[7]; m.best = Math.max(m.best, e[7]); m.secSum += e[9];
  });
  return Object.keys(byModel).map(function (k) {
    var m = byModel[k];
    return { model: m.model, runs: m.runs, meanAccuracy: m.accSum / m.runs,
      bestAccuracy: m.best, meanSeconds: m.secSum / m.runs };
  }).sort(function (a, b) { return b.meanAccuracy - a.meanAccuracy; });
}
function zooParamCount(layers, inputDim, outputDim) {
  var dims = [inputDim || 8].concat(layers).concat([outputDim || 4]), total = 0;
  for (var i = 0; i + 1 < dims.length; i++) total += dims[i] * dims[i + 1] + dims[i + 1];
  return total;
}
function modelZoo(opts) {
  opts = opts || {};
  var rows = data().zoo.map(function (z) {
    return { name: z[0], task: z[1], layers: z[2], activation: z[3], optimizer: z[4],
      dropout: z[5], params: zooParamCount(z[2]) };
  });
  if (opts.task) rows = rows.filter(function (r) { return r.task === opts.task; });
  if (opts.search) {
    var q = String(opts.search).toLowerCase();
    rows = rows.filter(function (r) { return r.name.toLowerCase().indexOf(q) >= 0; });
  }
  rows.sort(function (a, b) { return b.params - a.params; });
  return rows.slice(0, opts.limit || 24);
}
function smoothSeries(values, alpha) {
  var out = [], s = null;
  values.forEach(function (v) {
    s = s == null ? v : alpha * v + (1 - alpha) * s;
    out.push(s);
  });
  return out;
}
/* Convenience: train an MLP on a catalog dataset end-to-end. */
function trainOnDataset(datasetIdx, opts) {
  opts = opts || {};
  var ds = getDataset(datasetIdx);
  var isReg = ds.meta.kind === 'regression';
  var split = splitData(ds.X, ds.y, 0.25, opts.seed || 11, !isReg);
  var norm = fitNormalizer(split.train.X);
  var trainX = norm.transform(split.train.X), testX = norm.transform(split.test.X);
  var hidden = opts.hidden || [32, 16];
  var outDim = isReg ? 1 : ds.meta.classes;
  var mlp = new MLP([ds.meta.features].concat(hidden).concat([outDim]),
    { activation: opts.activation || 'relu', dropout: opts.dropout || 0, seed: opts.seed || 5 });
  var history = mlp.fit(trainX, split.train.y, {
    epochs: opts.epochs || 50, batchSize: opts.batchSize || 32,
    lr: opts.lr || 0.01, optimizer: opts.optimizer || 'adam',
    task: isReg ? 'regression' : 'classification',
    valX: testX, valY: split.test.y, l2: opts.l2 || 0,
    schedule: opts.schedule || 'cosine', onEpoch: opts.onEpoch
  });
  var report = isReg
    ? regressionMetrics(split.test.y, mlp.predictValues(testX))
    : classificationReport(split.test.y, mlp.predict(testX), ds.meta.classes);
  return { mlp: mlp, history: history, report: report, split: split, normalizer: norm,
    trainX: trainX, testX: testX, isRegression: isReg, meta: ds.meta };
}

var Core = {
  data: data, counts: counts, rng: rng, gauss: gauss, clamp: clamp, shuffle: shuffle,
  Value: Value, Tensor: Tensor, matmul: matmul, transpose: transpose, add: add, sub: sub,
  mul: mul, scale: scale, relu: relu, leakyRelu: leakyRelu, tanhT: tanhT, sigmoidT: sigmoidT,
  gelu: gelu, swish: swish, ACTIVATIONS: ACTIVATIONS, softmaxRows: softmaxRows,
  sliceCols: sliceCols, concatCols: concatCols, embeddingLookup: embeddingLookup,
  layernorm: layernorm, crossEntropy: crossEntropy, mseLoss: mseLoss,
  sumSquares: sumSquares, sumAll: sumAll,
  zeroGrad: zeroGrad, clipGradNorm: clipGradNorm, makeOptimizer: makeOptimizer, lrSchedule: lrSchedule,
  listDatasets: listDatasets, getDataset: getDataset, splitData: splitData,
  fitNormalizer: fitNormalizer, oneHot: oneHot,
  accuracy: accuracy, confusionMatrix: confusionMatrix, classificationReport: classificationReport,
  regressionMetrics: regressionMetrics, rocAuc: rocAuc,
  MLP: MLP, euclidean: euclidean, knnPredict: knnPredict, kmeans: kmeans,
  solveLinear: solveLinear, linearRegressionClosedForm: linearRegressionClosedForm,
  jacobiEigen: jacobiEigen, pca: pca, gaussianNB: gaussianNB, decisionTree: decisionTree,
  buildVocab: buildVocab, TinyTransformer: TinyTransformer,
  embeddingIndex: embeddingIndex, cosine: cosine, nearestWords: nearestWords, analogy: analogy,
  clusterName: clusterName, decodeGlyph: decodeGlyph, shiftGlyph: shiftGlyph, glyphDataset: glyphDataset,
  glyphTemplates: glyphTemplates, classifyGlyph: classifyGlyph,
  experimentLeaderboard: experimentLeaderboard, experimentStats: experimentStats,
  zooParamCount: zooParamCount, modelZoo: modelZoo, smoothSeries: smoothSeries,
  trainOnDataset: trainOnDataset
};
root.__SING_ML_CORE__ = Core;
if (root.SING) { root.SING.engines = root.SING.engines || {}; root.SING.engines.mlCore = Core; }
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})(typeof window !== 'undefined' ? window : globalThis);
