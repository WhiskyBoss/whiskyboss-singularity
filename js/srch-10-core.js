/* WhiskyBoss Singularity — SEARCH engine core (simulated web, 模擬示意).
   Copyright (c) WhiskyBoss. All Rights Reserved.
   Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Crawler simulation, inverted index, TF-IDF/BM25, PageRank, query parser,
   ranking with score explanation, spelling, suggestions, evaluation.
   Pure logic: runs headless in Node; DOM/canvas live in srch-11-ui.js. */
(function (root) {
'use strict';

/* ---------------- data access ---------------- */
function data() {
  var d = root.__SING_DATA_SRCH__;
  if ((!d || !d.pages) && typeof require !== 'undefined' && typeof __dirname !== 'undefined') {
    var fs = null;
    try { fs = require('fs'); } catch (e) { /* browser */ }
    if (fs) {
      fs.readdirSync(__dirname).filter(function (f) { return /^srch-0\d-.*\.js$/.test(f); })
        .sort().forEach(function (f) { require(__dirname + '/' + f); });
      d = root.__SING_DATA_SRCH__;
    }
  }
  return d || { pages: [], queries: [], terms: [], domains: [], topics: [], templates: [] };
}
function counts() {
  var d = data();
  return { pages: d.pages.length, queries: d.queries.length, terms: d.terms.length,
    domains: d.domains.length, topics: d.topics.length };
}

/* ---------------- deterministic rng + helpers ---------------- */
function rng(seed) {
  var s = (seed >>> 0) || 1;
  return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function hashStr(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/* ---------------- tokenisation / stemming ---------------- */
var STOP = {};
('a an the and or of to in for on with by at from as is are was were be been it its this that ' +
 'these those i you he she we they how what when where why which who whom can could should would ' +
 'do does did have has had not no yes if then than so such into about over under more most other ' +
 'some any each per via vs').split(' ').forEach(function (w) { STOP[w] = 1; });

function normalize(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[àáâä]/g, 'a').replace(/[èéêë]/g, 'e').replace(/[ìíîï]/g, 'i')
    .replace(/[òóôö]/g, 'o').replace(/[ùúûü]/g, 'u').replace(/ñ/g, 'n').replace(/ç/g, 'c');
}
/* Porter-lite stemmer: enough conflation for a simulated corpus, fully deterministic. */
var _stemCache = new Map();
function stem(w) {
  var cached = _stemCache.get(w);
  if (cached !== undefined) return cached;
  var orig = w;
  if (w.length <= 3) { _stemCache.set(orig, w); return w; }
  w = w.replace(/'s$/, '');
  if (/ies$/.test(w) && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (/(sses|shes|ches|xes|zes)$/.test(w)) w = w.slice(0, -2);
  else if (/s$/.test(w) && !/ss$/.test(w) && !/us$/.test(w)) w = w.slice(0, -1);
  if (/ing$/.test(w) && w.length > 5) { w = w.slice(0, -3); if (/(.)\1$/.test(w)) w = w.slice(0, -1); }
  else if (/ed$/.test(w) && w.length > 4) { w = w.slice(0, -2); if (/(.)\1$/.test(w)) w = w.slice(0, -1); }
  if (/ly$/.test(w) && w.length > 5) w = w.slice(0, -2);
  if (/ment$/.test(w) && w.length > 7) w = w.slice(0, -4);
  if (/ness$/.test(w) && w.length > 7) w = w.slice(0, -4);
  if (/ation$/.test(w) && w.length > 7) w = w.slice(0, -5) + 'ate';
  if (/e$/.test(w) && w.length > 4 && !/ee$/.test(w)) w = w.slice(0, -1);
  _stemCache.set(orig, w);
  return w;
}
function tokenize(text, keepStop) {
  var raw = normalize(text).split(/[^a-z0-9]+/), out = [];
  for (var i = 0; i < raw.length; i++) {
    var w = raw[i];
    if (!w || w.length < 2) continue;
    if (!keepStop && STOP[w]) continue;
    out.push(stem(w));
  }
  return out;
}
function editDistance(a, b, maxD) {
  var la = a.length, lb = b.length;
  if (Math.abs(la - lb) > (maxD || 3)) return (maxD || 3) + 1;
  var prev = [], cur = [], i, j;
  for (j = 0; j <= lb; j++) prev[j] = j;
  for (i = 1; i <= la; i++) {
    cur[0] = i; var best = cur[0];
    for (j = 1; j <= lb; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > (maxD || 3)) return (maxD || 3) + 1;
    var t = prev; prev = cur; cur = t;
  }
  return prev[lb];
}

/* ---------------- page expansion ---------------- */
var _expandCache = new Map();
var _tplCache = null;
function templates() {
  if (_tplCache) return _tplCache;
  var t = data().templates || [];
  _tplCache = { tpl: t.slice(0, 24), mods: t.slice(24, 36), suffix: t.slice(36, 46) };
  _tplCache.tplTokens = _tplCache.tpl.map(function (tpl) {
    return tokenize(tpl.replace(/\{(mod|suffix|Topic|topic|A|a|b)\}/g, ' '));
  });
  return _tplCache;
}
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
function pageTitle(raw) {
  var d = data(), T = templates();
  var topic = d.topics[raw[1]] || ['Topic', [], []];
  var kws = raw[8].split(' ');
  var a = (kws[0] || 'topic').replace(/-/g, ' '), b = (kws[1] || 'notes').replace(/-/g, ' ');
  var tpl = T.tpl[raw[7] % Math.max(1, T.tpl.length)] || '{A} and {b}';
  var r = rng(raw[0] * 2654435761 >>> 0);
  var mod = T.mods.length ? T.mods[Math.floor(r() * T.mods.length)] : 'complete';
  var suf = T.suffix.length ? T.suffix[Math.floor(r() * T.suffix.length)] : 'guide';
  return tpl.replace('{mod}', mod).replace('{suffix}', suf)
    .replace('{Topic}', topic[0]).replace('{topic}', topic[0].toLowerCase())
    .replace('{A}', cap(a)).replace('{a}', a).replace('{b}', b);
}
function expandPage(rawOrId) {
  var d = data();
  var raw = typeof rawOrId === 'number' ? d.pages[rawOrId] : rawOrId;
  if (!raw) return null;
  if (_expandCache.has(raw[0])) return _expandCache.get(raw[0]);
  var topic = d.topics[raw[1]] || ['Topic', [], []];
  var domain = d.domains[raw[2]] || ['unknown.example', 0, 0.3, 1, 500, 0];
  var kws = raw[8].split(' ');
  var year = Math.floor(raw[3] / 100), month = raw[3] % 100;
  var ageYears = Math.max(0, (2026 + 11 / 12) - (year + (month - 1) / 12));
  var page = {
    id: raw[0], topicIdx: raw[1], topic: topic[0], domainIdx: raw[2], domain: domain[0],
    domainAuthority: domain[2], robotsAllow: !!domain[3], crawlDelayMs: domain[4],
    year: year, month: month, date: year + '-' + (month < 10 ? '0' : '') + month,
    words: raw[4], quality: raw[5], authority: raw[6], titleTpl: raw[7],
    keywords: kws, outlinks: raw[9].slice(),
    title: pageTitle(raw),
    url: 'https://www.' + domain[0] + '/' + topic[0].toLowerCase().replace(/[^a-z]+/g, '-') +
      '/' + (kws[0] || 'page') + '-' + (kws[1] || 'notes') + '-' + raw[0],
    freshness: Math.exp(-ageYears / 6),
    topicKeywords: topic[1], subtopics: topic[2]
  };
  if (_expandCache.size > 4000) _expandCache.clear();
  _expandCache.set(raw[0], page);
  return page;
}
var SENT_TEMPLATES = [
  'This {sub} page examines {a} in detail, with worked examples drawn from {b} and {c}.',
  'Practitioners of {topic} return to {a} again and again; the relationship between {a} and {b} is central.',
  'A careful treatment of {a} must also consider {b}, especially where {c} is concerned.',
  'Recent notes on {a} suggest that {b} matters more than earlier {suffix} volumes assumed.',
  'For beginners, {a} is best approached through {b} before tackling {c} directly.',
  'The history of {a} within {topic} is inseparable from the development of {b}.',
  'Measurements of {a} vary with {b}; this article tabulates the main cases and caveats.',
  'Experts disagree about {a}, but most agree that {b} and {c} frame the debate.',
  'A practical checklist for {a}: start with {b}, verify {c}, and document every step.',
  'Comparing {a} with {b} reveals why {topic} specialists keep returning to first principles.'
];
function synthesizeBody(page, nSentences) {
  var r = rng((page.id + 1) * 40503 >>> 0), T = templates(), out = [];
  var pool = page.keywords.concat(page.topicKeywords || []);
  function pick() { return (pool[Math.floor(r() * pool.length)] || 'topic').replace(/-/g, ' '); }
  for (var i = 0; i < (nSentences || 6); i++) {
    var s = SENT_TEMPLATES[Math.floor(r() * SENT_TEMPLATES.length)];
    out.push(s.replace('{sub}', (page.subtopics && page.subtopics[Math.floor(r() * page.subtopics.length)]) || page.topic.toLowerCase())
      .replace('{topic}', page.topic.toLowerCase())
      .replace('{suffix}', T.suffix.length ? T.suffix[Math.floor(r() * T.suffix.length)] : 'guide')
      .replace('{a}', pick()).replace('{b}', pick()).replace('{c}', pick()));
  }
  return out;
}
/* Weighted indexed terms for a page: title x3, keywords x2 (+hyphen parts),
   topic name x2, seeded sample of topic vocabulary x1, domain tokens x1. */
var _topicTokens = {}, _domainTokens = {};
function indexedTerms(raw) {
  var d = data(), topic = d.topics[raw[1]] || ['Topic', [], []];
  var weights = new Map();
  function add(term, w) { if (term) weights.set(term, (weights.get(term) || 0) + w); }
  var T = templates(), kws0 = raw[8].split(' ');
  (T.tplTokens[raw[7] % Math.max(1, T.tplTokens.length)] || []).forEach(function (t) { add(t, 3); });
  [kws0[0], kws0[1]].forEach(function (kw) {
    if (kw) kw.split('-').forEach(function (part) { if (part.length > 2) add(stem(part), 3); });
  });
  var rTitle = rng(raw[0] * 2654435761 >>> 0);
  if (T.mods.length) add(stem(T.mods[Math.floor(rTitle() * T.mods.length)]), 3);
  if (T.suffix.length) add(stem(T.suffix[Math.floor(rTitle() * T.suffix.length)]), 3);
  raw[8].split(' ').forEach(function (kw) {
    add(stem(normalize(kw)), 2);
    kw.split('-').forEach(function (part) { if (part.length > 2) add(stem(part), 1.5); });
  });
  var tt = _topicTokens[raw[1]] || (_topicTokens[raw[1]] = tokenize(topic[0]));
  tt.forEach(function (t) { add(t, 2); });
  var r = rng((raw[0] + 7) * 2246822519 >>> 0), vocab = topic[1] || [];
  for (var i = 0; i < Math.min(8, vocab.length); i++) {
    add(stem(normalize(vocab[Math.floor(r() * vocab.length)])), 1);
  }
  var domain = d.domains[raw[2]];
  if (domain) {
    var dt = _domainTokens[raw[2]] || (_domainTokens[raw[2]] = tokenize(domain[0].replace('.example', '')));
    dt.forEach(function (t) { add(t, 0.5); });
  }
  return weights;
}

/* ---------------- inverted index ---------------- */
function InvertedIndex() {
  this.postings = new Map(); /* term -> {docs:[], tfs:[]} */
  this.docLen = null; this.N = 0; this.avgdl = 0; this.totalPostings = 0;
  this.topicDocs = new Map(); this.domainDocs = new Map();
  this.builtMs = 0; this.limit = 0;
}
InvertedIndex.prototype.build = function (limit) {
  var t0 = Date.now(), d = data();
  var n = Math.min(limit || d.pages.length, d.pages.length);
  this.N = n; this.limit = n;
  this.docLen = new Float32Array(n);
  var totalLen = 0;
  for (var i = 0; i < n; i++) {
    var raw = d.pages[i], terms = indexedTerms(raw), len = 0, self = this;
    terms.forEach(function (tf, term) {
      len += tf;
      var p = self.postings.get(term);
      if (!p) { p = { docs: [], tfs: [] }; self.postings.set(term, p); }
      p.docs.push(i); p.tfs.push(tf); self.totalPostings++;
    });
    this.docLen[i] = len; totalLen += len;
    if (!this.topicDocs.has(raw[1])) this.topicDocs.set(raw[1], []);
    this.topicDocs.get(raw[1]).push(i);
    if (!this.domainDocs.has(raw[2])) this.domainDocs.set(raw[2], []);
    this.domainDocs.get(raw[2]).push(i);
  }
  this.avgdl = n ? totalLen / n : 0;
  this.builtMs = Date.now() - t0;
  return this;
};
InvertedIndex.prototype.df = function (term) { var p = this.postings.get(term); return p ? p.docs.length : 0; };
InvertedIndex.prototype.idf = function (term) {
  var df = this.df(term);
  return Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
};
InvertedIndex.prototype.bm25 = function (term, tf, docIdx, k1, b) {
  k1 = k1 == null ? 1.2 : k1; b = b == null ? 0.75 : b;
  var dl = this.docLen[docIdx] || this.avgdl;
  return this.idf(term) * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / (this.avgdl || 1)));
};
InvertedIndex.prototype.tfidf = function (term, tf) {
  return (1 + Math.log(1 + tf)) * Math.log(1 + this.N / (1 + this.df(term)));
};
InvertedIndex.prototype.stats = function () {
  if (this._statsCache) return this._statsCache;
  var maxDf = 0, maxTerm = '';
  this.postings.forEach(function (p, t) { if (p.docs.length > maxDf) { maxDf = p.docs.length; maxTerm = t; } });
  this._statsCache = { docs: this.N, vocab: this.postings.size, postings: this.totalPostings,
    avgDocLen: Math.round(this.avgdl * 10) / 10, builtMs: this.builtMs,
    mostCommonTerm: maxTerm, mostCommonDf: maxDf };
  return this._statsCache;
};
var _index = null;
function getIndex(limit) {
  if (!_index || (limit && _index.limit !== Math.min(limit, data().pages.length))) {
    _index = new InvertedIndex().build(limit);
  }
  return _index;
}

/* ---------------- PageRank ---------------- */
var _pr = null;
function pagerank(opts) {
  opts = opts || {};
  var damping = opts.damping == null ? 0.85 : opts.damping;
  var iterations = opts.iterations || 40;
  var personalTopic = opts.personalTopic == null ? -1 : opts.personalTopic;
  if (_pr && !opts.force && _pr.damping === damping && _pr.personalTopic === personalTopic) return _pr;
  var d = data(), n = d.pages.length, t0 = Date.now();
  /* inlink CSR */
  var indeg = new Int32Array(n), outdeg = new Int32Array(n), i, j;
  for (i = 0; i < n; i++) {
    var outs = d.pages[i][9]; outdeg[i] = outs.length;
    for (j = 0; j < outs.length; j++) if (outs[j] < n) indeg[outs[j]]++;
  }
  var inStart = new Int32Array(n + 1);
  for (i = 0; i < n; i++) inStart[i + 1] = inStart[i] + indeg[i];
  var inEdges = new Int32Array(inStart[n]), cursor = inStart.slice(0, n);
  for (i = 0; i < n; i++) {
    var o2 = d.pages[i][9];
    for (j = 0; j < o2.length; j++) if (o2[j] < n) inEdges[cursor[o2[j]]++] = i;
  }
  var teleport = new Float64Array(n), tSum = 0;
  for (i = 0; i < n; i++) {
    teleport[i] = personalTopic >= 0 ? (d.pages[i][1] === personalTopic ? 8 : 1) : 1;
    tSum += teleport[i];
  }
  for (i = 0; i < n; i++) teleport[i] /= tSum;
  var rank = new Float64Array(n), next = new Float64Array(n), history = [];
  for (i = 0; i < n; i++) rank[i] = 1 / n;
  var convergedAt = iterations;
  for (var iter = 0; iter < iterations; iter++) {
    var dangling = 0;
    for (i = 0; i < n; i++) if (!outdeg[i]) dangling += rank[i];
    var delta = 0;
    for (i = 0; i < n; i++) {
      var sum = 0;
      for (j = inStart[i]; j < inStart[i + 1]; j++) {
        var src = inEdges[j];
        sum += rank[src] / Math.max(1, outdeg[src]);
      }
      next[i] = (1 - damping) * teleport[i] + damping * (sum + dangling * teleport[i]);
      delta += Math.abs(next[i] - rank[i]);
    }
    var tmp = rank; rank = next; next = tmp;
    history.push(delta);
    if (delta < 1e-10) { convergedAt = iter + 1; break; }
  }
  var order = Array.from({ length: n }, function (_, k) { return k; })
    .sort(function (a, b) { return rank[b] - rank[a]; });
  _pr = { rank: rank, damping: damping, personalTopic: personalTopic, history: history,
    iterationsRun: convergedAt, ms: Date.now() - t0, top: order.slice(0, 50),
    indeg: indeg, outdeg: outdeg,
    normalized: function (id) { /* log-scale 0..1 against top rank */
      return clamp(Math.log(rank[id] * n + 1) / Math.log(rank[order[0]] * n + 1), 0, 1);
    } };
  return _pr;
}

/* ---------------- query parser ----------------
   Grammar: or := and (OR and)* ; and := unary ((AND)? unary)* ;
   unary := NOT unary | -term | +term | '(' or ')' | phrase | field:value | term
   Fields: site: topic: intitle: after: before:                                        */
function lexQuery(q) {
  var tokens = [], i = 0, s = String(q || '');
  while (i < s.length) {
    var c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')') { tokens.push({ t: c }); i++; continue; }
    if (c === '"') {
      var end = s.indexOf('"', i + 1); if (end < 0) end = s.length;
      tokens.push({ t: 'phrase', v: s.slice(i + 1, end) }); i = end + 1; continue;
    }
    var m = /^[^\s()"]+/.exec(s.slice(i));
    var word = m[0]; i += word.length;
    var fm = /^(site|topic|intitle|after|before):(.*)$/i.exec(word);
    if (fm) {
      var val = fm[2];
      if (!val && s[i] === '"') {
        var e2 = s.indexOf('"', i + 1); if (e2 < 0) e2 = s.length;
        val = s.slice(i + 1, e2); i = e2 + 1;
      }
      tokens.push({ t: 'field', field: fm[1].toLowerCase(), v: val });
    } else if (/^(OR|AND|NOT)$/.test(word)) tokens.push({ t: word });
    else if (word[0] === '-' && word.length > 1) { tokens.push({ t: 'NOT' }); tokens.push({ t: 'term', v: word.slice(1) }); }
    else if (word[0] === '+') tokens.push({ t: 'term', v: word.slice(1), must: true });
    else tokens.push({ t: 'term', v: word });
  }
  return tokens;
}
function parseQuery(q) {
  var tokens = lexQuery(q), pos = 0;
  function peek() { return tokens[pos]; }
  function parseOr() {
    var left = parseAnd();
    while (peek() && peek().t === 'OR') { pos++; var right = parseAnd(); left = { op: 'OR', kids: [left, right] }; }
    return left;
  }
  function parseAnd() {
    var kids = [parseUnary()];
    while (peek() && peek().t !== 'OR' && peek().t !== ')') {
      if (peek().t === 'AND') pos++;
      if (!peek() || peek().t === ')') break;
      kids.push(parseUnary());
    }
    kids = kids.filter(Boolean);
    return kids.length === 1 ? kids[0] : { op: 'AND', kids: kids };
  }
  function parseUnary() {
    var tk = peek(); if (!tk) return null;
    if (tk.t === 'NOT') { pos++; return { op: 'NOT', kids: [parseUnary()] }; }
    if (tk.t === '(') { pos++; var inner = parseOr(); if (peek() && peek().t === ')') pos++; return inner; }
    pos++;
    if (tk.t === 'phrase') return { op: 'PHRASE', v: tk.v, terms: tokenize(tk.v) };
    if (tk.t === 'field') return { op: 'FIELD', field: tk.field, v: tk.v };
    return { op: 'TERM', v: tk.v, term: stem(normalize(tk.v)), must: !!tk.must };
  }
  var ast = tokens.length ? parseOr() : null;
  return { raw: String(q || ''), tokens: tokens, ast: ast };
}
function collectTerms(node, out, negated) {
  out = out || [];
  if (!node) return out;
  if (node.op === 'TERM' && !negated) out.push(node.term);
  else if (node.op === 'PHRASE' && !negated) node.terms.forEach(function (t) { out.push(t); });
  else if (node.kids) node.kids.forEach(function (k) { collectTerms(k, out, negated || node.op === 'NOT'); });
  return out;
}

/* ---------------- query evaluation + ranking ---------------- */
function evalNode(node, index, scoring) {
  /* returns Map docIdx -> bm25-ish score */
  var d = data(), out = new Map(), i;
  if (!node) return out;
  if (node.op === 'TERM') {
    var p = index.postings.get(node.term);
    if (!p) return out;
    for (i = 0; i < p.docs.length; i++) {
      var s = scoring === 'tfidf' ? index.tfidf(node.term, p.tfs[i])
        : index.bm25(node.term, p.tfs[i], p.docs[i]);
      out.set(p.docs[i], s);
    }
    return out;
  }
  if (node.op === 'PHRASE') {
    if (!node.terms.length) return out;
    var maps = node.terms.map(function (t) { return evalNode({ op: 'TERM', term: t }, index, scoring); });
    var phrase = normalize(node.v);
    maps[0].forEach(function (s0, doc) {
      var total = s0, ok = true;
      for (var k = 1; k < maps.length; k++) {
        if (!maps[k].has(doc)) { ok = false; break; }
        total += maps[k].get(doc);
      }
      if (!ok) return;
      var page = expandPage(doc);
      var hay = normalize(page.title + ' ' + page.keywords.join(' ').replace(/-/g, ' '));
      if (hay.indexOf(phrase) >= 0) total *= 2.2; else total *= 0.55;
      out.set(doc, total);
    });
    return out;
  }
  if (node.op === 'FIELD') {
    var v = normalize(node.v);
    if (node.field === 'topic') {
      d.topics.forEach(function (tp, ti) {
        if (normalize(tp[0]).indexOf(v) >= 0) {
          (index.topicDocs.get(ti) || []).forEach(function (doc) { out.set(doc, 0.001); });
        }
      });
    } else if (node.field === 'site') {
      d.domains.forEach(function (dm, di) {
        if (dm[0].indexOf(v) >= 0) {
          (index.domainDocs.get(di) || []).forEach(function (doc) { out.set(doc, 0.001); });
        }
      });
    } else if (node.field === 'intitle') {
      var term = stem(v), pp = index.postings.get(term);
      if (pp) for (i = 0; i < pp.docs.length; i++) {
        if (tokenize(pageTitle(d.pages[pp.docs[i]])).indexOf(term) >= 0) {
          out.set(pp.docs[i], index.bm25(term, pp.tfs[i], pp.docs[i]) * 1.6);
        }
      }
    } else if (node.field === 'after' || node.field === 'before') {
      var year = parseInt(node.v, 10) || 0;
      for (i = 0; i < index.N; i++) {
        var y = Math.floor(d.pages[i][3] / 100);
        if ((node.field === 'after' && y >= year) || (node.field === 'before' && y <= year)) out.set(i, 0.001);
      }
    }
    return out;
  }
  if (node.op === 'NOT') {
    var child = evalNode(node.kids[0], index, scoring);
    for (i = 0; i < index.N; i++) if (!child.has(i)) out.set(i, 0);
    return out;
  }
  if (node.op === 'AND') {
    var positives = [], negatives = [];
    node.kids.forEach(function (k) { (k.op === 'NOT' ? negatives : positives).push(k); });
    if (!positives.length) positives = node.kids, negatives = [];
    var acc = evalNode(positives[0], index, scoring);
    for (var k2 = 1; k2 < positives.length; k2++) {
      var m = evalNode(positives[k2], index, scoring), nextAcc = new Map();
      /* iterate smaller side */
      var small = acc.size <= m.size ? acc : m, big = small === acc ? m : acc;
      small.forEach(function (s, doc) { if (big.has(doc)) nextAcc.set(doc, acc.get(doc) + m.get(doc)); });
      acc = nextAcc;
      if (!acc.size) break;
    }
    negatives.forEach(function (neg) {
      var banned = evalNode(neg.kids[0], index, scoring);
      banned.forEach(function (_, doc) { acc.delete(doc); });
    });
    return acc;
  }
  if (node.op === 'OR') {
    node.kids.forEach(function (k) {
      evalNode(k, index, scoring).forEach(function (s, doc) { out.set(doc, (out.get(doc) || 0) + s); });
    });
    return out;
  }
  return out;
}
var DEFAULT_WEIGHTS = { bm25: 1.0, pagerank: 0.35, freshness: 0.15, quality: 0.2, authority: 0.1 };
function snippet(page, terms) {
  var sentences = synthesizeBody(page, 8);
  var best = sentences[0], bestHits = -1;
  sentences.forEach(function (s) {
    var hits = 0, low = normalize(s);
    terms.forEach(function (t) { if (low.indexOf(t) >= 0) hits++; });
    if (hits > bestHits) { bestHits = hits; best = s; }
  });
  var segments = [], rest = best;
  var pattern = terms.length ? new RegExp('(' + terms.map(function (t) {
    return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('|') + ')', 'ig') : null;
  if (!pattern) return [{ text: best, hit: false }];
  var last = 0, m;
  while ((m = pattern.exec(rest)) !== null) {
    if (m.index > last) segments.push({ text: rest.slice(last, m.index), hit: false });
    segments.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
    if (!m[0].length) pattern.lastIndex++;
  }
  if (last < rest.length) segments.push({ text: rest.slice(last), hit: false });
  return segments;
}
function search(query, opts) {
  opts = opts || {};
  var t0 = Date.now();
  var index = getIndex(opts.limit);
  var weights = Object.assign({}, DEFAULT_WEIGHTS, opts.weights || {});
  var parsed = parseQuery(query);
  var terms = collectTerms(parsed.ast);
  var candidates = evalNode(parsed.ast, index, opts.scoring);
  /* zero-result fallback: relax AND to OR over plain terms (labelled in result) */
  var relaxed = false;
  if (!candidates.size && terms.length > 1 && !opts.noRelax) {
    candidates = evalNode({ op: 'OR', kids: terms.map(function (t) { return { op: 'TERM', term: t }; }) }, index, opts.scoring);
    relaxed = candidates.size > 0;
  }
  var pr = opts.usePagerank === false ? null : pagerank({ damping: opts.damping });
  var maxBm = 0.0001;
  candidates.forEach(function (s) { if (s > maxBm) maxBm = s; });
  var d = data(), scored = [];
  candidates.forEach(function (bm, doc) {
    var raw = d.pages[doc];
    var year = Math.floor(raw[3] / 100), month = raw[3] % 100;
    var fresh = Math.exp(-Math.max(0, (2026 + 11 / 12) - (year + (month - 1) / 12)) / 6);
    var prN = pr ? pr.normalized(doc) : 0;
    var parts = {
      bm25: weights.bm25 * (bm / maxBm), pagerank: weights.pagerank * prN,
      freshness: weights.freshness * fresh, quality: weights.quality * raw[5],
      authority: weights.authority * raw[6]
    };
    var total = parts.bm25 + parts.pagerank + parts.freshness + parts.quality + parts.authority;
    scored.push({ doc: doc, score: total, bm25Raw: bm, parts: parts, pagerank: pr ? pr.rank[doc] : 0 });
  });
  scored.sort(function (a, b) { return b.score - a.score; });
  var total = scored.length;
  if (opts.dedupe) scored = dedupeScored(scored);
  var offset = opts.offset || 0, limit = opts.limitResults || 10;
  var pageSlice = scored.slice(offset, offset + limit);
  var results = pageSlice.map(function (r, i) {
    var page = expandPage(r.doc);
    return { rank: offset + i + 1, doc: r.doc, score: r.score, bm25Raw: r.bm25Raw,
      parts: r.parts, pagerank: r.pagerank, page: page,
      snippet: snippet(page, terms),
      matchedTerms: terms.filter(function (t) {
        var p = index.postings.get(t); return p && binaryHas(p.docs, r.doc);
      }) };
  });
  return { query: query, parsed: parsed, terms: terms, total: total, relaxed: relaxed,
    results: results, facets: facets(scored.slice(0, 800)),
    correction: correctQuery(terms, index), tookMs: Date.now() - t0,
    weights: weights, indexStats: index.stats() };
}
function binaryHas(sorted, v) {
  var lo = 0, hi = sorted.length - 1;
  while (lo <= hi) { var mid = (lo + hi) >> 1; if (sorted[mid] === v) return true; if (sorted[mid] < v) lo = mid + 1; else hi = mid - 1; }
  return false;
}
function facets(scored) {
  var d = data(), byTopic = {}, byDomain = {}, byYear = {};
  scored.forEach(function (r) {
    var raw = d.pages[r.doc];
    var tp = (d.topics[raw[1]] || ['?'])[0], dm = (d.domains[raw[2]] || ['?'])[0];
    byTopic[tp] = (byTopic[tp] || 0) + 1;
    byDomain[dm] = (byDomain[dm] || 0) + 1;
    var y = Math.floor(raw[3] / 100); byYear[y] = (byYear[y] || 0) + 1;
  });
  function top(obj, n) {
    return Object.keys(obj).map(function (k) { return [k, obj[k]]; })
      .sort(function (a, b) { return b[1] - a[1]; }).slice(0, n || 8);
  }
  return { topics: top(byTopic), domains: top(byDomain), years: top(byYear, 10) };
}
function shingles(page) {
  var words = tokenize(page.title + ' ' + page.keywords.join(' ')), set = new Set();
  for (var i = 0; i + 1 < words.length; i++) set.add(words[i] + ' ' + words[i + 1]);
  return set;
}
function jaccard(a, b) {
  var inter = 0; a.forEach(function (x) { if (b.has(x)) inter++; });
  return inter / Math.max(1, a.size + b.size - inter);
}
function dedupeScored(scored, threshold) {
  var kept = [], keptShingles = [];
  scored.forEach(function (r) {
    var sh = shingles(expandPage(r.doc)), dup = false;
    for (var i = 0; i < keptShingles.length; i++) {
      if (jaccard(sh, keptShingles[i]) > (threshold || 0.82)) { dup = true; break; }
    }
    if (!dup) { kept.push(r); keptShingles.push(sh); }
  });
  return kept;
}
function clusterResults(results) {
  var groups = {};
  results.forEach(function (r) { (groups[r.page.topic] = groups[r.page.topic] || []).push(r); });
  return Object.keys(groups).map(function (k) { return { topic: k, results: groups[k] }; })
    .sort(function (a, b) { return b.results.length - a.results.length; });
}

/* ---------------- suggestions, spelling, trending ---------------- */
function suggest(prefix, n) {
  var d = data(), p = normalize(prefix).trim(), out = [];
  if (!p) return trending(n || 8);
  var lastWord = p.split(/\s+/).pop();
  for (var i = 0; i < d.queries.length && out.length < 400; i++) {
    if (d.queries[i][0].indexOf(p) === 0) out.push({ text: d.queries[i][0], count: d.queries[i][1], kind: 'query' });
  }
  var index = getIndex();
  index.postings.forEach(function (post, term) {
    if (term.indexOf(stem(lastWord)) === 0 && term !== lastWord) {
      out.push({ text: (p.slice(0, p.length - lastWord.length) + term).trim(), count: post.docs.length, kind: 'term' });
    }
  });
  out.sort(function (a, b) { return b.count - a.count; });
  var seen = {}, dedup = [];
  out.forEach(function (o) { if (!seen[o.text]) { seen[o.text] = 1; dedup.push(o); } });
  return dedup.slice(0, n || 8);
}
function trending(n) {
  return data().queries.slice(0, n || 10).map(function (q) {
    return { text: q[0], count: q[1], ctr: q[2], topic: (data().topics[q[3]] || [''])[0], kind: 'query' };
  });
}
function relatedQueries(query, n) {
  var d = data(), terms = tokenize(query), out = [];
  for (var i = 0; i < d.queries.length; i++) {
    var q = d.queries[i][0];
    if (q === normalize(query)) continue;
    var overlap = terms.filter(function (t) { return q.indexOf(t) >= 0; }).length;
    if (overlap) out.push({ text: q, count: d.queries[i][1], overlap: overlap });
  }
  out.sort(function (a, b) { return b.overlap - a.overlap || b.count - a.count; });
  return out.slice(0, n || 6);
}
function correctTerm(term, index) {
  term = stem(normalize(term));
  index = index || getIndex();
  if (index.postings.has(term) || term.length < 4) return null;
  var best = null, bestD = 3;
  index.postings.forEach(function (post, cand) {
    if (Math.abs(cand.length - term.length) > 2) return;
    var dist = editDistance(term, cand, 2);
    if (dist < bestD || (dist === bestD && best && post.docs.length > index.df(best))) {
      if (dist <= 2) { best = cand; bestD = dist; }
    }
  });
  /* also consult the term dictionary catalog */
  if (!best) {
    var d = data();
    for (var i = 0; i < d.terms.length; i++) {
      var cand2 = stem(normalize(d.terms[i][0]));
      if (editDistance(term, cand2, 2) <= 2 && index.postings.has(cand2)) { best = cand2; break; }
    }
  }
  return best;
}
function correctQuery(terms, index) {
  var changed = false;
  var fixed = terms.map(function (t) {
    var c = correctTerm(t, index);
    if (c && c !== t) { changed = true; return c; }
    return t;
  });
  return changed ? fixed.join(' ') : null;
}
function termInfo(term) {
  var d = data(), index = getIndex(), t = stem(normalize(term));
  var dict = null;
  for (var i = 0; i < d.terms.length; i++) {
    if (normalize(d.terms[i][0]) === normalize(term)) { dict = d.terms[i]; break; }
  }
  return { term: t, df: index.df(t), idf: index.idf(t),
    dictionary: dict ? { term: dict[0], catalogDf: dict[1],
      topic: (d.topics[dict[2]] || [''])[0], synonyms: dict[3].split(' ') } : null };
}

/* ---------------- crawler simulation ---------------- */
function crawl(opts) {
  opts = opts || {};
  var d = data(), maxPages = opts.maxPages || 600;
  var seedTopic = opts.seedTopic == null ? 0 : opts.seedTopic;
  var respectRobots = opts.respectRobots !== false;
  var r = rng(opts.seed || 42);
  var index = getIndex();
  var seeds = (index.topicDocs.get(seedTopic) || [0]).slice(0, 5);
  var frontier = seeds.map(function (id) { return { id: id, depth: 0 }; });
  var seen = new Set(seeds), visited = [], blocked = 0, failed = 0;
  var clockMs = 0, byDepth = {}, byDomain = {}, byTopic = {};
  var domainLastFetch = {};
  while (frontier.length && visited.length < maxPages) {
    var item = frontier.shift();
    var raw = d.pages[item.id]; if (!raw) continue;
    var domain = d.domains[raw[2]];
    if (respectRobots && domain && !domain[3]) { blocked++; continue; }
    var delay = domain ? domain[4] : 500;
    var earliest = (domainLastFetch[raw[2]] || 0) + delay;
    clockMs = Math.max(clockMs + 12, earliest); /* politeness + fetch time */
    domainLastFetch[raw[2]] = clockMs;
    if (r() > 0.35 + raw[5] * 0.63) { failed++; continue; } /* flaky / 5xx simulation */
    visited.push({ id: item.id, depth: item.depth, atMs: clockMs, domain: domain ? domain[0] : '?',
      topic: (d.topics[raw[1]] || [''])[0], title: pageTitle(raw) });
    byDepth[item.depth] = (byDepth[item.depth] || 0) + 1;
    byDomain[domain ? domain[0] : '?'] = (byDomain[domain ? domain[0] : '?'] || 0) + 1;
    byTopic[raw[1]] = (byTopic[raw[1]] || 0) + 1;
    raw[9].forEach(function (out) {
      if (!seen.has(out) && out < d.pages.length) { seen.add(out); frontier.push({ id: out, depth: item.depth + 1 }); }
    });
  }
  return { visited: visited, fetched: visited.length, blockedByRobots: blocked, failed: failed,
    frontierLeft: frontier.length, seenUrls: seen.size, simulatedMs: clockMs,
    byDepth: byDepth,
    topDomains: Object.keys(byDomain).map(function (k) { return [k, byDomain[k]]; })
      .sort(function (a, b) { return b[1] - a[1]; }).slice(0, 8),
    topicsCovered: Object.keys(byTopic).length, seedTopic: seedTopic };
}

/* ---------------- evaluation (nDCG / MAP / P@k) ---------------- */
function dcg(grades, k) {
  var s = 0;
  for (var i = 0; i < Math.min(k, grades.length); i++) s += (Math.pow(2, grades[i]) - 1) / Math.log2(i + 2);
  return s;
}
function ndcg(grades, idealGrades, k) {
  var ideal = dcg(idealGrades.slice().sort(function (a, b) { return b - a; }), k);
  return ideal ? dcg(grades, k) / ideal : 0;
}
function precisionAtK(grades, k) {
  var rel = 0, n = Math.min(k, grades.length);
  for (var i = 0; i < n; i++) if (grades[i] > 0) rel++;
  return n ? rel / n : 0;
}
function averagePrecision(grades, totalRelevant) {
  var hits = 0, sum = 0;
  grades.forEach(function (g, i) { if (g > 0) { hits++; sum += hits / (i + 1); } });
  return totalRelevant ? sum / totalRelevant : 0;
}
/* Relevance model over the simulated corpus: grade 2 = same topic + all query
   keywords present in page keywords; grade 1 = same topic; else 0. */
function relevanceGrade(doc, topicIdx, queryTerms) {
  var raw = data().pages[doc];
  if (raw[1] !== topicIdx) return 0;
  var kws = raw[8].split(' ').map(function (k) { return stem(normalize(k)); });
  var all = queryTerms.every(function (t) { return kws.indexOf(t) >= 0; });
  return all && queryTerms.length ? 2 : 1;
}
function evaluate(opts) {
  opts = opts || {};
  var d = data(), nQueries = opts.queries || 24;
  var judged = d.queries.filter(function (_, i) { return i % Math.ceil(d.queries.length / (nQueries * 3)) === 0; })
    .slice(0, nQueries);
  var rows = [], sumN = 0, sumP = 0, sumAP = 0;
  judged.forEach(function (q) {
    var res = search(q[0], { weights: opts.weights, limitResults: 50, scoring: opts.scoring });
    var qTerms = tokenize(q[0]);
    var grades = res.results.map(function (r) { return relevanceGrade(r.doc, q[3], qTerms); });
    var ideal = [];
    var topicDocs = getIndex().topicDocs.get(q[3]) || [];
    var totalRel = 0;
    topicDocs.forEach(function (doc) {
      var g = relevanceGrade(doc, q[3], qTerms);
      if (g > 0) { totalRel++; if (ideal.length < 400) ideal.push(g); }
    });
    var row = { query: q[0], topic: (d.topics[q[3]] || [''])[0], total: res.total,
      ndcg10: ndcg(grades, ideal, 10), p10: precisionAtK(grades, 10),
      ap: averagePrecision(grades, Math.max(1, Math.min(totalRel, 50))) }; /* AP@50 */
    rows.push(row); sumN += row.ndcg10; sumP += row.p10; sumAP += row.ap;
  });
  var n = Math.max(1, rows.length);
  return { rows: rows, meanNdcg10: sumN / n, meanP10: sumP / n, map: sumAP / n,
    weights: Object.assign({}, DEFAULT_WEIGHTS, opts.weights || {}) };
}
function compareRankers() {
  return [
    { name: 'BM25 only', result: evaluate({ queries: 16, weights: { bm25: 1, pagerank: 0, freshness: 0, quality: 0, authority: 0 } }) },
    { name: 'TF-IDF only', result: evaluate({ queries: 16, scoring: 'tfidf', weights: { bm25: 1, pagerank: 0, freshness: 0, quality: 0, authority: 0 } }) },
    { name: 'BM25 + PageRank', result: evaluate({ queries: 16, weights: { bm25: 1, pagerank: 0.6, freshness: 0, quality: 0, authority: 0 } }) },
    { name: 'Full blend (default)', result: evaluate({ queries: 16 }) },
    { name: 'Freshness-heavy', result: evaluate({ queries: 16, weights: { bm25: 0.7, pagerank: 0.2, freshness: 0.9, quality: 0.1, authority: 0 } }) }
  ].map(function (r) {
    return { name: r.name, meanNdcg10: r.result.meanNdcg10, meanP10: r.result.meanP10, map: r.result.map };
  });
}

/* ---------------- corpus analytics ---------------- */
function corpusStats() {
  var d = data(), byTopic = new Array(d.topics.length).fill(0);
  var byYear = {}, qualitySum = 0, wordsSum = 0, robotsBlocked = 0;
  d.pages.forEach(function (raw) {
    byTopic[raw[1]]++; qualitySum += raw[5]; wordsSum += raw[4];
    var y = Math.floor(raw[3] / 100); byYear[y] = (byYear[y] || 0) + 1;
    var dm = d.domains[raw[2]]; if (dm && !dm[3]) robotsBlocked++;
  });
  return { counts: counts(), avgQuality: qualitySum / Math.max(1, d.pages.length),
    avgWords: Math.round(wordsSum / Math.max(1, d.pages.length)),
    robotsBlockedPages: robotsBlocked,
    topics: d.topics.map(function (t, i) { return { topic: t[0], pages: byTopic[i] }; })
      .sort(function (a, b) { return b.pages - a.pages; }),
    years: Object.keys(byYear).sort().map(function (y) { return [Number(y), byYear[y]]; }) };
}
function domainStats(limit) {
  var d = data(), index = getIndex(), rows = [];
  index.domainDocs.forEach(function (docs, di) {
    var dm = d.domains[di]; if (!dm) return;
    rows.push({ domain: dm[0], topic: (d.topics[dm[1]] || [''])[0], authority: dm[2],
      robotsAllow: !!dm[3], crawlDelayMs: dm[4], catalogPages: dm[5], indexedPages: docs.length });
  });
  rows.sort(function (a, b) { return b.indexedPages - a.indexedPages; });
  return rows.slice(0, limit || 20);
}

var Core = {
  data: data, counts: counts, rng: rng, clamp: clamp, hashStr: hashStr,
  STOP: STOP, normalize: normalize, stem: stem, tokenize: tokenize, editDistance: editDistance,
  expandPage: expandPage, pageTitle: pageTitle, synthesizeBody: synthesizeBody, indexedTerms: indexedTerms,
  InvertedIndex: InvertedIndex, getIndex: getIndex, pagerank: pagerank,
  lexQuery: lexQuery, parseQuery: parseQuery, collectTerms: collectTerms, evalNode: evalNode,
  search: search, snippet: snippet, facets: facets, dedupeScored: dedupeScored,
  clusterResults: clusterResults, suggest: suggest, trending: trending,
  relatedQueries: relatedQueries, correctTerm: correctTerm, correctQuery: correctQuery,
  termInfo: termInfo, crawl: crawl, dcg: dcg, ndcg: ndcg, precisionAtK: precisionAtK,
  averagePrecision: averagePrecision, relevanceGrade: relevanceGrade,
  evaluate: evaluate, compareRankers: compareRankers, corpusStats: corpusStats,
  domainStats: domainStats, DEFAULT_WEIGHTS: DEFAULT_WEIGHTS, shingles: shingles, jaccard: jaccard
};
root.__SING_SRCH_CORE__ = Core;
if (root.SING) { root.SING.engines = root.SING.engines || {}; root.SING.engines.searchCore = Core; }
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})(typeof window !== 'undefined' ? window : globalThis);
