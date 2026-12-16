/* WhiskyBoss Singularity #1005 — GAME team: Go engine core.
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Rules: captures, simple ko + positional superko, suicide illegal, handicap,
   area (Chinese) and territory (Japanese-style, all stones assumed alive)
   scoring, SGF parse/emit. Engine: UCT MCTS with heuristic playouts
   (capture / defend-atari / save / pattern prior / avoid filling own eyes),
   3x3 pattern table (game-go-patterns-p*.js, complete 3^9 catalog with
   rule-computed weights, simulated 示意/模擬) and a generated fuseki book
   (game-go-book-p*.js, seeded heuristic self-play). Headless: runs in Node. */
(function () {
'use strict';

var EMPTY = 0, BLACK = 1, WHITE = 2;
var PASS = -1, RESIGN = -2;
var LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'; /* Go notation skips I */

function opponent(color) { return color === BLACK ? WHITE : BLACK; }
function rng(seed) {
  var a = (seed >>> 0) || 1;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- board / state ---------------- */
function newGame(size, opts) {
  opts = opts || {};
  size = size || 9;
  if ([9, 13, 19].indexOf(size) < 0 && (size < 5 || size > 19)) throw new Error('Bad board size ' + size);
  var st = {
    size: size,
    board: new Int8Array(size * size),
    turn: BLACK,
    captures: { 1: 0, 2: 0 },       /* stones captured BY black / BY white */
    ko: -1,                          /* simple-ko forbidden point for side to move */
    history: [],                     /* board hashes (superko), incl. initial */
    moves: [],                       /* {color, point} point=-1 pass, -2 resign */
    passes: 0,
    komi: opts.komi != null ? opts.komi : (size === 9 ? 7.5 : size === 13 ? 7.5 : 7.5),
    handicap: 0,
    result: null,
    lastMove: -1,
    prisonersRemoved: 0
  };
  if (opts.handicap) setupHandicap(st, opts.handicap);
  st.history = [boardHash(st)];
  return st;
}
function handicapPoints(size, n) {
  /* standard star-point handicap placement */
  var edge = size >= 13 ? 3 : 2; /* 0-based: 4th line on 13/19, 3rd on 9 */
  var lo = edge, hi = size - 1 - edge, mid = (size - 1) / 2;
  var corners = [[hi, lo], [lo, hi], [hi, hi], [lo, lo]]; /* [x,y] y from top */
  var sides = [[mid, lo], [mid, hi], [lo, mid], [hi, mid]];
  var pts = [], i;
  if (n === 1) return [[mid, mid]];
  for (i = 0; i < Math.min(4, n); i++) pts.push(corners[i]);
  if (n === 5 || n === 7 || n === 9) pts.push([mid, mid]);
  if (n >= 6) { pts.push(sides[2]); pts.push(sides[3]); }
  if (n >= 8) { pts.push(sides[0]); pts.push(sides[1]); }
  return pts.slice(0, n);
}
function setupHandicap(st, n) {
  var pts = handicapPoints(st.size, n);
  for (var i = 0; i < pts.length; i++) st.board[pts[i][1] * st.size + pts[i][0]] = BLACK;
  st.handicap = n;
  st.turn = WHITE;
  if (n > 0) st.komi = 0.5;
  return st;
}
function cloneState(st) {
  return {
    size: st.size, board: Int8Array.from(st.board), turn: st.turn,
    captures: { 1: st.captures[1], 2: st.captures[2] }, ko: st.ko,
    history: st.history.slice(), moves: st.moves.slice(), passes: st.passes,
    komi: st.komi, handicap: st.handicap, result: st.result,
    lastMove: st.lastMove, prisonersRemoved: st.prisonersRemoved || 0
  };
}
function xy(st, point) { return { x: point % st.size, y: Math.floor(point / st.size) }; }
function pointAt(st, x, y) { return y * st.size + x; }
function inBoard(st, x, y) { return x >= 0 && x < st.size && y >= 0 && y < st.size; }
function neighbors(st, point) {
  var x = point % st.size, y = Math.floor(point / st.size), out = [];
  if (x > 0) out.push(point - 1);
  if (x < st.size - 1) out.push(point + 1);
  if (y > 0) out.push(point - st.size);
  if (y < st.size - 1) out.push(point + st.size);
  return out;
}
function coordName(st, point) {
  if (point === PASS) return 'pass';
  if (point === RESIGN) return 'resign';
  var x = point % st.size, y = Math.floor(point / st.size);
  return LETTERS[x] + (st.size - y);
}
function parseCoord(st, s) {
  s = String(s || '').trim().toUpperCase();
  if (s === 'PASS' || s === '') return PASS;
  if (s === 'RESIGN') return RESIGN;
  var x = LETTERS.indexOf(s[0]);
  var rank = parseInt(s.slice(1), 10);
  if (x < 0 || x >= st.size || !(rank >= 1 && rank <= st.size)) return -99;
  return (st.size - rank) * st.size + x;
}

/* Zobrist-ish double hash for superko + book keys */
var Z1 = null, Z2 = null;
function initZobrist() {
  var r1 = rng(0x60B00C11), r2 = rng(0x60B00C22);
  Z1 = []; Z2 = [];
  for (var i = 0; i < 19 * 19 * 2; i++) { Z1.push((r1() * 0xFFFFFFFF) >>> 0); Z2.push((r2() * 0xFFFFFFFF) >>> 0); }
}
initZobrist();
function boardHashPair(st) {
  var h1 = (st.size * 2654435761) >>> 0, h2 = (st.size * 2246822519) >>> 0;
  for (var i = 0; i < st.board.length; i++) {
    var c = st.board[i];
    if (c) {
      var idx = (i * 2 + (c - 1)) % Z1.length;
      h1 = (h1 ^ Z1[idx]) >>> 0; h2 = (h2 ^ Z2[idx]) >>> 0;
    }
  }
  if (st.turn === WHITE) { h1 = (h1 ^ 0x9E3779B9) >>> 0; h2 = (h2 ^ 0x85EBCA6B) >>> 0; }
  return [h1, h2];
}
function boardHash(st) { var p = boardHashPair(st); return p[0].toString(16) + ':' + p[1].toString(16); }
function bookKey(st) { return st.size + '|' + boardHash(st); }

/* ---------------- groups / liberties ---------------- */
var _stamp = new Int32Array(361), _libStamp = new Int32Array(361), _gen = 0;
function groupInfo(st, point, libCap) {
  /* flood fill with stamp arrays (no Set allocation); liberty count is
     exact when <= libCap, otherwise early-exits with count > libCap and
     a partial stone list (sufficient for heuristics). */
  var color = st.board[point];
  if (!color) return null;
  libCap = libCap == null ? 999 : libCap;
  _gen++;
  var stones = [], libs = 0, stack = [point];
  _stamp[point] = _gen;
  while (stack.length) {
    var cur = stack.pop();
    stones.push(cur);
    var nbs = neighbors(st, cur);
    for (var i = 0; i < nbs.length; i++) {
      var nb = nbs[i], c = st.board[nb];
      if (c === EMPTY) {
        if (_libStamp[nb] !== _gen) { _libStamp[nb] = _gen; libs++; if (libs > libCap) return { color: color, stones: stones, libertyCount: libs, liberties: [] }; }
      } else if (c === color && _stamp[nb] !== _gen) { _stamp[nb] = _gen; stack.push(nb); }
    }
  }
  var liberties = [];
  for (var j = 0; j < st.board.length; j++) if (_libStamp[j] === _gen) liberties.push(j);
  return { color: color, stones: stones, liberties: liberties, libertyCount: libs };
}
function groupAt(st, point) { return groupInfo(st, point, 999); }
function allGroups(st) {
  var seen = new Set(), groups = [];
  for (var i = 0; i < st.board.length; i++) {
    if (st.board[i] && !seen.has(i)) {
      var g = groupAt(st, i);
      g.stones.forEach(function (s) { seen.add(s); });
      groups.push(g);
    }
  }
  return groups;
}
function isEye(st, point, color) {
  /* true-ish eye: all orthogonal neighbours own colour (or edge), and
     diagonal check for false eyes */
  if (st.board[point] !== EMPTY) return false;
  var nbs = neighbors(st, point), i;
  for (i = 0; i < nbs.length; i++) if (st.board[nbs[i]] !== color) return false;
  var x = point % st.size, y = Math.floor(point / st.size);
  var enemyDiag = 0, diag = 0;
  var ds = [[1,1],[1,-1],[-1,1],[-1,-1]];
  for (i = 0; i < 4; i++) {
    var nx = x + ds[i][0], ny = y + ds[i][1];
    if (inBoard(st, nx, ny)) { diag++; if (st.board[ny * st.size + nx] === opponent(color)) enemyDiag++; }
  }
  /* edge/corner eyes tolerate 1 enemy diagonal; centre eyes tolerate 1 too
     under the usual heuristic only if <2 */
  var onEdge = x === 0 || y === 0 || x === st.size - 1 || y === st.size - 1;
  return enemyDiag < (onEdge ? 1 : 2);
}

/* ---------------- move legality / play ---------------- */
function tryPlay(st, point, color) {
  /* returns {ok, captured:[points], reason} without mutating */
  color = color || st.turn;
  if (point === PASS) return { ok: true, captured: [], pass: true };
  if (point === RESIGN) return { ok: true, captured: [], resign: true };
  if (point < 0 || point >= st.board.length) return { ok: false, reason: 'off board' };
  if (st.board[point] !== EMPTY) return { ok: false, reason: 'occupied' };
  if (point === st.ko && color === st.turn) return { ok: false, reason: 'ko' };
  var enemy = opponent(color), captured = [], seenGroups = new Set();
  var nbs = neighbors(st, point), i, nb;
  for (i = 0; i < nbs.length; i++) {
    nb = nbs[i];
    if (st.board[nb] === enemy && !seenGroups.has(nb)) {
      var g = groupInfo(st, nb, 1);
      g.stones.forEach(function (s) { seenGroups.add(s); });
      if (g.libertyCount === 1) captured = captured.concat(g.stones);
    }
  }
  if (!captured.length) {
    /* suicide check: an adjacent empty point, or a friendly group with
       a liberty besides `point`, makes the move legal */
    var hasLiberty = false;
    for (i = 0; i < nbs.length && !hasLiberty; i++) {
      nb = nbs[i];
      if (st.board[nb] === EMPTY) hasLiberty = true;
      else if (st.board[nb] === color && groupInfo(st, nb, 2).libertyCount > 1) hasLiberty = true;
    }
    if (!hasLiberty) return { ok: false, reason: 'suicide' };
  }
  return { ok: true, captured: captured };
}
function play(st, point, opts) {
  opts = opts || {};
  if (st.result) return { ok: false, reason: 'game over' };
  var color = st.turn;
  if (point === RESIGN) {
    st.moves.push({ color: color, point: RESIGN });
    st.result = (color === BLACK ? 'W' : 'B') + '+R';
    return { ok: true, captured: [], resign: true, result: st.result };
  }
  var trial = tryPlay(st, point, color);
  if (!trial.ok) return trial;
  if (point === PASS) {
    st.moves.push({ color: color, point: PASS });
    st.passes++; st.ko = -1; st.lastMove = PASS;
    st.turn = opponent(color);
    st.history.push(boardHash(st));
    if (st.passes >= 2 && !opts.noEnd) {
      var sc = scoreArea(st);
      st.result = sc.winner === BLACK ? 'B+' + sc.margin : sc.winner === WHITE ? 'W+' + sc.margin : 'Draw';
    }
    return { ok: true, captured: [], pass: true, result: st.result };
  }
  if (opts.fast) {
    st.board[point] = color;
    trial.captured.forEach(function (s) { st.board[s] = EMPTY; });
    st.captures[color] += trial.captured.length;
    st.ko = -1;
    if (trial.captured.length === 1) {
      var fg = groupInfo(st, point, 1);
      if (fg.stones.length === 1 && fg.libertyCount === 1) st.ko = trial.captured[0];
    }
    st.moves.push({ color: color, point: point, captured: trial.captured.length });
    st.passes = 0; st.lastMove = point;
    st.turn = opponent(color);
    return { ok: true, captured: trial.captured };
  }
  /* superko: resulting position (with opponent to move) must be new */
  var next = cloneState(st);
  next.board[point] = color;
  trial.captured.forEach(function (s) { next.board[s] = EMPTY; });
  next.turn = opponent(color);
  var h = boardHash(next);
  if (!opts.allowSuperko && st.history.indexOf(h) >= 0) {
    return { ok: false, reason: 'superko' };
  }
  st.board[point] = color;
  trial.captured.forEach(function (s) { st.board[s] = EMPTY; });
  st.captures[color] += trial.captured.length;
  /* simple ko: single stone captured by a single stone that now has 1 liberty */
  st.ko = -1;
  if (trial.captured.length === 1) {
    var g = groupAt(st, point);
    if (g.stones.length === 1 && g.libertyCount === 1) st.ko = trial.captured[0];
  }
  st.moves.push({ color: color, point: point, captured: trial.captured.length });
  st.passes = 0; st.lastMove = point;
  st.turn = opponent(color);
  st.history.push(h);
  return { ok: true, captured: trial.captured };
}
function legalMoves(st, color) {
  color = color || st.turn;
  var out = [];
  for (var i = 0; i < st.board.length; i++) {
    if (st.board[i] === EMPTY && tryPlay(st, i, color).ok) out.push(i);
  }
  return out;
}
function undo(st) {
  /* replay from scratch minus last move (simple, always correct) */
  if (!st.moves.length) return false;
  var moves = st.moves.slice(0, -1);
  var fresh = newGame(st.size, { komi: st.komi });
  if (st.handicap) { fresh.komi = st.komi; setupHandicap(fresh, st.handicap); fresh.komi = st.komi; fresh.history = [boardHash(fresh)]; }
  for (var i = 0; i < moves.length; i++) play(fresh, moves[i].point, { noEnd: true });
  var keepKomi = st.komi;
  Object.keys(fresh).forEach(function (k) { st[k] = fresh[k]; });
  st.komi = keepKomi;
  st.result = null;
  return true;
}

/* ---------------- scoring ---------------- */
function territoryMap(st) {
  /* flood empty regions; region belongs to a colour iff it touches only it */
  var owner = new Int8Array(st.board.length); /* 0 neutral, 1 black, 2 white, 3 stone */
  var visited = new Set(), i;
  for (i = 0; i < st.board.length; i++) if (st.board[i]) owner[i] = 3;
  for (i = 0; i < st.board.length; i++) {
    if (st.board[i] !== EMPTY || visited.has(i)) continue;
    var region = [], touches = new Set(), stack = [i];
    visited.add(i);
    while (stack.length) {
      var cur = stack.pop(); region.push(cur);
      var nbs = neighbors(st, cur);
      for (var j = 0; j < nbs.length; j++) {
        var nb = nbs[j];
        if (st.board[nb] === EMPTY) { if (!visited.has(nb)) { visited.add(nb); stack.push(nb); } }
        else touches.add(st.board[nb]);
      }
    }
    var o = touches.size === 1 ? Array.from(touches)[0] : 0;
    region.forEach(function (s) { owner[s] = o; });
  }
  return owner;
}
function scoreArea(st) {
  /* Chinese area scoring: stones + surrounded empty points; komi to White */
  var owner = territoryMap(st), black = 0, white = 0, i;
  for (i = 0; i < st.board.length; i++) {
    if (st.board[i] === BLACK || owner[i] === BLACK) black++;
    else if (st.board[i] === WHITE || owner[i] === WHITE) white++;
  }
  var whiteTotal = white + st.komi;
  var diff = black - whiteTotal;
  return {
    black: black, white: white, komi: st.komi, whiteTotal: whiteTotal,
    diff: diff, margin: Math.abs(diff),
    winner: diff > 0 ? BLACK : diff < 0 ? WHITE : 0,
    owner: owner, method: 'area (Chinese), all stones assumed alive'
  };
}
function scoreTerritory(st) {
  /* Japanese-style: empty territory + prisoners; komi to White.
     All stones assumed alive (no dead-stone removal). */
  var owner = territoryMap(st), blackTerr = 0, whiteTerr = 0, i;
  for (i = 0; i < st.board.length; i++) {
    if (st.board[i] === EMPTY && owner[i] === BLACK) blackTerr++;
    else if (st.board[i] === EMPTY && owner[i] === WHITE) whiteTerr++;
  }
  var black = blackTerr + st.captures[BLACK];
  var white = whiteTerr + st.captures[WHITE] + st.komi;
  var diff = black - white;
  return {
    blackTerritory: blackTerr, whiteTerritory: whiteTerr,
    blackPrisoners: st.captures[BLACK], whitePrisoners: st.captures[WHITE],
    black: black, white: white, komi: st.komi, diff: diff, margin: Math.abs(diff),
    winner: diff > 0 ? BLACK : diff < 0 ? WHITE : 0, owner: owner,
    method: 'territory (Japanese-style), all stones assumed alive'
  };
}
function estimateScore(st) {
  /* mid-game estimate from diffused influence (not final scoring):
     each point contributes tanh-like soft territory to the influencing side */
  var map = influenceMap(st, 8), black = 0, white = 0, i, v;
  for (i = 0; i < map.length; i++) {
    v = map[i];
    var soft = v / (1 + Math.abs(v)); /* -0.5..0.5 */
    if (soft > 0) black += soft * 2; else white += -soft * 2;
    if (st.board[i] === BLACK) black += 0.5;
    else if (st.board[i] === WHITE) white += 0.5;
  }
  var diff = black - white - st.komi;
  return { black: Math.round(black * 10) / 10, white: Math.round(white * 10) / 10,
           komi: st.komi, diff: Math.round(diff * 10) / 10,
           leader: diff > 0 ? BLACK : diff < 0 ? WHITE : 0,
           method: 'influence estimate (not final score)' };
}
function influenceMap(st, iterations) {
  /* simple diffusion influence for UI heatmap: stones radiate, decay per step */
  var n = st.size, map = new Float32Array(n * n), i, it;
  for (i = 0; i < n * n; i++) map[i] = st.board[i] === BLACK ? 1 : st.board[i] === WHITE ? -1 : 0;
  iterations = iterations || 6;
  for (it = 0; it < iterations; it++) {
    var next = new Float32Array(map);
    for (i = 0; i < n * n; i++) {
      if (st.board[i]) continue;
      var nbs = neighbors(st, i), sum = 0;
      for (var j = 0; j < nbs.length; j++) sum += map[nbs[j]];
      next[i] = map[i] * 0.35 + (sum / nbs.length) * 0.65;
    }
    map = next;
  }
  return map;
}

/* ---------------- pattern table (data parts) ----------------
   Registry: __SING_DATA_GAME__.goPatterns = [[key, weight, classCode], ...]
   key: base-3 number over the 3x3 neighbourhood from the mover's perspective
   (0 empty, 1 own, 2 enemy), row-major. Complete 3^9 = 19683 entries.
   classCode: 0 quiet, 1 capture-ish, 2 atari/defence, 3 connection, 4 eye-ish,
   5 cutting, 6 self-atari risk. Weights are rule-computed (simulated). */
var patternTable = null;
function dataRegistry() {
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
  return root.__SING_DATA_GAME__ || null;
}
function buildPatternTable() {
  var data = dataRegistry();
  patternTable = new Int16Array(19683);
  var classes = new Int8Array(19683);
  if (data && data.goPatterns) {
    for (var i = 0; i < data.goPatterns.length; i++) {
      var e = data.goPatterns[i];
      patternTable[e[0]] = e[1]; classes[e[0]] = e[2];
    }
  }
  patternTable.classes = classes;
  return patternTable;
}
function patternKey(st, point, color) {
  var x = point % st.size, y = Math.floor(point / st.size), key = 0, mult = 1;
  for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
    var nx = x + dx, ny = y + dy, v;
    if (dx === 0 && dy === 0) v = 0;
    else if (!inBoard(st, nx, ny)) v = 1; /* off-board counts as own wall (edge shapes/eyes) */
    else {
      var c = st.board[ny * st.size + nx];
      v = c === EMPTY ? 0 : c === color ? 1 : 2;
    }
    key += v * mult; mult *= 3;
  }
  return key;
}
function patternWeight(st, point, color) {
  if (!patternTable) buildPatternTable();
  return patternTable[patternKey(st, point, color)];
}
function patternInfo(st, point, color) {
  if (!patternTable) buildPatternTable();
  var key = patternKey(st, point, color);
  var names = ['quiet', 'capture', 'atari/defence', 'connection', 'eye shape', 'cut', 'self-atari risk'];
  return { key: key, weight: patternTable[key], classCode: patternTable.classes[key],
           className: names[patternTable.classes[key]] || 'quiet' };
}
function patternStats() {
  var data = dataRegistry();
  return { entries: data && data.goPatterns ? data.goPatterns.length : 0, totalPossible: 19683 };
}

/* ---------------- fuseki book (data parts) ----------------
   __SING_DATA_GAME__.goBook = [[bookKey, coord, weight, scoreDiff], ...]
   Generated by seeded heuristic self-play (simulated 示意/模擬). */
var goBookIndex = null;
function buildGoBookIndex() {
  var data = dataRegistry();
  goBookIndex = new Map();
  if (!data || !data.goBook) return goBookIndex;
  for (var i = 0; i < data.goBook.length; i++) {
    var e = data.goBook[i];
    var arr = goBookIndex.get(e[0]);
    if (!arr) { arr = []; goBookIndex.set(e[0], arr); }
    arr.push({ coord: e[1], weight: e[2], score: e[3] });
  }
  goBookIndex.forEach(function (arr) { arr.sort(function (a, b) { return b.weight - a.weight; }); });
  return goBookIndex;
}
function goBookLookup(st) {
  if (!goBookIndex) buildGoBookIndex();
  var entries = goBookIndex.get(bookKey(st)) || [], out = [];
  for (var i = 0; i < entries.length; i++) {
    var pt = parseCoord(st, entries[i].coord);
    if (pt >= 0 && tryPlay(st, pt).ok) {
      out.push({ point: pt, coord: entries[i].coord, weight: entries[i].weight, score: entries[i].score });
    }
  }
  return out;
}
function goBookStats() {
  var data = dataRegistry();
  if (!goBookIndex) buildGoBookIndex();
  return { entries: data && data.goBook ? data.goBook.length : 0, positions: goBookIndex.size };
}

/* ---------------- move heuristics (playout policy) ---------------- */
function moveHeuristic(st, point, color) {
  /* higher = more attractive for `color` to play at point; -Infinity illegal.
     Single pass over neighbouring groups (captures, ataris, saves, suicide). */
  if (st.board[point] !== EMPTY) return -Infinity;
  if (point === st.ko && color === st.turn) return -Infinity;
  var enemy = opponent(color), score = 0;
  var nbs = neighbors(st, point), i, nb, g;
  var seen = {}, captured = 0, emptyNbs = 0, friendlyLiberty = false, friendly = 0;
  for (i = 0; i < nbs.length; i++) {
    nb = nbs[i];
    var c = st.board[nb];
    if (c === EMPTY) { emptyNbs++; continue; }
    if (seen[nb]) continue;
    g = groupInfo(st, nb, 2);
    for (var j = 0; j < g.stones.length; j++) seen[g.stones[j]] = 1;
    if (c === enemy) {
      if (g.libertyCount === 1) captured += g.stones.length;
      else if (g.libertyCount === 2) score += 6 + g.stones.length * 2; /* atari threat */
    } else {
      friendly++;
      if (g.libertyCount > 1) friendlyLiberty = true;
      if (g.libertyCount === 1) score += 10 + g.stones.length * 3;    /* save own group */
      else if (g.libertyCount === 2) score += 3 + g.stones.length;
    }
  }
  if (!captured && !emptyNbs && !friendlyLiberty) return -Infinity;     /* suicide */
  score += captured * 30;
  score += patternWeight(st, point, color) / 10;
  if (!captured && isEye(st, point, color)) score -= 60;                /* don't fill own eye */
  if (!captured && friendly === 0) {
    if (emptyNbs === 0) score -= 25;                                    /* self-atari */
    else if (emptyNbs === 1) score -= 6;
  }
  var x = point % st.size, y = Math.floor(point / st.size);
  var edgeDist = Math.min(x, y, st.size - 1 - x, st.size - 1 - y);
  if (st.moves.length < st.size * 2) {
    if (edgeDist === 0) score -= 8;
    else if (edgeDist === 1) score -= 2;
    else if (edgeDist === 2 || edgeDist === 3) score += 4;
  }
  return score;
}
function candidateMoves(st, color, limit) {
  color = color || st.turn;
  var scored = [];
  for (var i = 0; i < st.board.length; i++) {
    if (st.board[i] !== EMPTY) continue;
    var s = moveHeuristic(st, i, color);
    if (s > -Infinity) scored.push({ point: i, score: s });
  }
  scored.sort(function (a, b) { return b.score - a.score; });
  return limit ? scored.slice(0, limit) : scored;
}

/* ---------------- MCTS ---------------- */
function MCTSNode(state, move, parent) {
  this.state = state; this.move = move; this.parent = parent || null;
  this.children = []; this.visits = 0; this.wins = 0; /* wins for player who moved INTO this node */
  this.untried = null; this.prior = 0;
}
function playout(st, rand, maxMoves) {
  /* heuristic random playout on a clone; returns winner (BLACK/WHITE/0).
     Policy: sample empty points plus the neighbourhood of the last move
     (where captures / saves / ataris usually live), score with
     moveHeuristic + temperature, take the best. Fast legality: simple ko
     kept, superko skipped. */
  var s = cloneState(st);
  s.history = []; s.moves = new Array(st.moves.length);
  var limit = maxMoves || Math.floor(s.size * s.size * 1.5);
  var consecutivePasses = 0, last = s.lastMove;
  for (var step = 0; step < limit; step++) {
    if (consecutivePasses >= 2) break;
    var color = s.turn;
    var empties = [];
    for (var i = 0; i < s.board.length; i++) if (s.board[i] === EMPTY) empties.push(i);
    if (!empties.length) break;
    var pool = [], inPool = {};
    var sampleN = Math.min(empties.length, s.size <= 9 ? 16 : 22);
    for (var k = 0; k < sampleN; k++) {
      var cand = empties[Math.floor(rand() * empties.length)];
      if (!inPool[cand]) { inPool[cand] = 1; pool.push(cand); }
    }
    if (last >= 0) {
      var lx = last % s.size, ly = Math.floor(last / s.size);
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
        var nx = lx + dx, ny = ly + dy;
        if (inBoard(s, nx, ny)) {
          var np = ny * s.size + nx;
          if (s.board[np] === EMPTY && !inPool[np]) { inPool[np] = 1; pool.push(np); }
        }
      }
    }
    var best = -1, bestScore = -Infinity;
    for (var j = 0; j < pool.length; j++) {
      var pt = pool[j];
      if (pt === s.ko) continue;
      var h = moveHeuristic(s, pt, color);
      if (h === -Infinity) continue;
      h += rand() * 14; /* temperature */
      if (h > bestScore) { bestScore = h; best = pt; }
    }
    if (best < 0 || bestScore < -40) {
      s.turn = opponent(color); s.ko = -1; consecutivePasses++; last = -1;
      continue;
    }
    var res = play(s, best, { noEnd: true, fast: true });
    if (!res.ok) {
      s.turn = opponent(color); s.ko = -1; consecutivePasses++; last = -1;
      continue;
    }
    consecutivePasses = 0; last = best;
  }
  return scoreArea(s).winner;
}
function makeUntried(state, limit) {
  var cands = candidateMoves(state, state.turn, limit);
  if (!cands.length) return [];
  var maxScore = cands[0].score, total = 0, i;
  var entries = cands.map(function (c) {
    var prior = Math.exp((c.score - maxScore) / 15) + 0.02;
    total += prior;
    return { point: c.point, prior: prior };
  });
  for (i = 0; i < entries.length; i++) entries[i].prior /= total;
  return entries;
}
function mctsSearch(st, opts) {
  opts = opts || {};
  var iterations = opts.iterations || 800;
  var timeMs = opts.timeMs || 0;
  var exploration = opts.exploration || 0.9;
  var rand = opts.rng || Math.random;
  var start = Date.now();
  var rootColor = st.turn;
  /* fuseki book first */
  if (opts.useBook !== false) {
    var book = goBookLookup(st);
    if (book.length && st.moves.length < 24) {
      var total = 0, i;
      for (i = 0; i < book.length; i++) total += Math.max(1, book[i].weight);
      var r = rand() * total, pick = book[0];
      for (i = 0; i < book.length; i++) { r -= Math.max(1, book[i].weight); if (r <= 0) { pick = book[i]; break; } }
      return {
        point: pick.point, coord: pick.coord, book: true, iterations: 0,
        winRate: 0.5, children: book.map(function (b) {
          return { point: b.point, coord: b.coord, visits: b.weight, winRate: 0.5, prior: b.weight };
        }),
        ms: Date.now() - start, pv: [pick.point]
      };
    }
  }
  var rootState = cloneState(st); rootState.history = [];
  var root = new MCTSNode(rootState, -99, null);
  root.untried = makeUntried(root.state, st.size === 19 ? 30 : 24);
  var done = 0;
  for (var iter = 0; iter < iterations; iter++) {
    if (timeMs && (iter & 31) === 0 && Date.now() - start > timeMs) break;
    var node = root;
    /* selection */
    while (!node.untried.length && node.children.length) {
      var bestChild = null, bestUct = -Infinity;
      for (var ci = 0; ci < node.children.length; ci++) {
        var ch = node.children[ci];
        var exploit = ch.visits ? ch.wins / ch.visits : 0;
        var uct = exploit + exploration * Math.sqrt(Math.log(node.visits + 1) / (ch.visits + 1)) +
                  1.8 * (ch.prior || 0) * Math.sqrt(node.visits + 1) / (ch.visits + 1); /* PUCT prior term */
        if (uct > bestUct) { bestUct = uct; bestChild = ch; }
      }
      node = bestChild;
    }
    /* expansion */
    if (node.untried.length && !node.state.result) {
      var idx = Math.floor(rand() * Math.min(node.untried.length, 8)); /* bias to heuristic-best */
      var entry = node.untried.splice(idx, 1)[0];
      var mv = entry.point;
      var childState = cloneState(node.state); childState.history = [];
      var res = play(childState, mv, { noEnd: true, fast: true });
      if (res.ok) {
        var child = new MCTSNode(childState, mv, node);
        child.prior = entry.prior;
        child.untried = makeUntried(childState, st.size === 19 ? 24 : 30);
        node.children.push(child);
        node = child;
      }
    }
    /* simulation */
    var winner;
    if (node.state.result) {
      winner = node.state.result[0] === 'B' ? BLACK : WHITE;
    } else {
      winner = playout(node.state, rand);
    }
    /* backpropagation: node.wins counts wins for the player who moved into it.
       Root's mover is opponent(rootColor) conceptually; track by depth parity. */
    var cur = node, depth = 0, tmp = node;
    while (tmp.parent) { depth++; tmp = tmp.parent; }
    while (cur) {
      cur.visits++;
      var moverColor = (depth % 2 === 1) ? rootColor : opponent(rootColor);
      if (winner === moverColor) cur.wins += 1;
      else if (winner === 0) cur.wins += 0.5;
      cur = cur.parent; depth--;
    }
    done++;
  }
  root.children.sort(function (a, b) { return b.visits - a.visits; });
  var best = root.children[0];
  if (!best) {
    return { point: PASS, coord: 'pass', book: false, iterations: done, winRate: 0,
             children: [], ms: Date.now() - start, pv: [] };
  }
  /* principal variation: follow most-visited children */
  var pv = [], curNode = root;
  while (curNode.children.length && pv.length < 12) {
    var sorted = curNode.children.slice().sort(function (a, b) { return b.visits - a.visits; });
    pv.push(sorted[0].move);
    curNode = sorted[0];
  }
  return {
    point: best.move, coord: coordName(st, best.move), book: false,
    iterations: done, winRate: best.visits ? best.wins / best.visits : 0,
    children: root.children.slice(0, 12).map(function (c) {
      return { point: c.move, coord: coordName(st, c.move), visits: c.visits,
               winRate: c.visits ? c.wins / c.visits : 0, prior: c.prior };
    }),
    ms: Date.now() - start, pv: pv,
    pvCoords: pv.map(function (p) { return coordName(st, p); })
  };
}
function greedyMove(st) {
  var cands = candidateMoves(st, st.turn, 1);
  return cands.length ? cands[0].point : PASS;
}

/* ---------------- SGF ---------------- */
function sgfCoord(st, point) {
  if (point === PASS) return '';
  var x = point % st.size, y = Math.floor(point / st.size);
  return 'abcdefghijklmnopqrstuvwxyz'[x] + 'abcdefghijklmnopqrstuvwxyz'[y];
}
function parseSgfCoord(st, s) {
  if (!s || s.length < 2) return PASS;
  var x = s.charCodeAt(0) - 97, y = s.charCodeAt(1) - 97;
  if (x < 0 || y < 0 || x >= st.size || y >= st.size) return PASS;
  return y * st.size + x;
}
function toSGF(st, meta) {
  meta = meta || {};
  var out = '(;GM[1]FF[4]CA[UTF-8]AP[WhiskyBossSingularity]SZ[' + st.size + ']KM[' + st.komi + ']';
  if (st.handicap) {
    out += 'HA[' + st.handicap + ']AB';
    handicapPoints(st.size, st.handicap).forEach(function (p) {
      out += '[' + 'abcdefghijklmnopqrstuvwxyz'[p[0]] + 'abcdefghijklmnopqrstuvwxyz'[p[1]] + ']';
    });
  }
  if (meta.black) out += 'PB[' + meta.black + ']';
  if (meta.white) out += 'PW[' + meta.white + ']';
  if (st.result) out += 'RE[' + st.result + ']';
  st.moves.forEach(function (m) {
    if (m.point === RESIGN) return;
    out += ';' + (m.color === BLACK ? 'B' : 'W') + '[' + sgfCoord(st, m.point) + ']';
  });
  out += ')';
  return out;
}
function parseSGF(sgf) {
  var text = String(sgf || '');
  var sizeMatch = /SZ\[(\d+)\]/.exec(text);
  var size = sizeMatch ? parseInt(sizeMatch[1], 10) : 19;
  var komiMatch = /KM\[([\d.]+)\]/.exec(text);
  var st = newGame(size, { komi: komiMatch ? parseFloat(komiMatch[1]) : 7.5 });
  /* setup stones AB/AW (first occurrence, main line only) */
  var setupRe = /(AB|AW)((?:\[[a-z]{2}\])+)/g, sm;
  var mainText = text;
  while ((sm = setupRe.exec(text)) !== null) {
    var color = sm[1] === 'AB' ? BLACK : WHITE;
    var pts = sm[2].match(/\[([a-z]{2})\]/g) || [];
    pts.forEach(function (p) {
      var pt = parseSgfCoord(st, p.slice(1, 3));
      if (pt >= 0) st.board[pt] = color;
    });
    if (color === BLACK && pts.length > 1) { st.handicap = pts.length; st.turn = WHITE; }
  }
  st.history = [boardHash(st)];
  /* main-line moves: strip variations by taking text up to first nested '(' after root */
  var moveRe = /;([BW])\[([a-z]{0,2})\]/g, mm, played = 0;
  while ((mm = moveRe.exec(mainText)) !== null) {
    var color2 = mm[1] === 'B' ? BLACK : WHITE;
    if (st.turn !== color2) {
      /* tolerate: insert a pass for the side to move */
      play(st, PASS, { noEnd: true });
    }
    var pt2 = parseSgfCoord(st, mm[2]);
    var res = play(st, pt2, { noEnd: true });
    if (!res.ok) throw new Error('SGF illegal move ' + mm[0] + ': ' + res.reason);
    played++;
  }
  var reMatch = /RE\[([^\]]+)\]/.exec(text);
  if (reMatch) st.result = reMatch[1];
  return { state: st, movesPlayed: played };
}
function asciiBoard(st) {
  var lines = [], y, x;
  var header = '   ';
  for (x = 0; x < st.size; x++) header += LETTERS[x] + ' ';
  lines.push(header);
  for (y = 0; y < st.size; y++) {
    var row = String(st.size - y).padStart(2, ' ') + ' ';
    for (x = 0; x < st.size; x++) {
      var c = st.board[y * st.size + x];
      row += (c === BLACK ? '●' : c === WHITE ? '○' : '·') + ' ';
    }
    lines.push(row + (st.size - y));
  }
  lines.push(header);
  return lines.join('\n');
}
function starPoints(size) {
  if (size === 9) return [2, 4, 6].reduce(function (acc, y) {
    return acc.concat([2, 4, 6].map(function (x) { return y * size + x; }));
  }, []);
  var edge = size >= 13 ? 3 : 2, mid = (size - 1) / 2;
  var coords = [edge, mid, size - 1 - edge];
  var out = [];
  coords.forEach(function (y) { coords.forEach(function (x) { out.push(y * size + x); }); });
  return out;
}

var Core = {
  EMPTY: EMPTY, BLACK: BLACK, WHITE: WHITE, PASS: PASS, RESIGN: RESIGN,
  opponent: opponent, newGame: newGame, cloneState: cloneState,
  handicapPoints: handicapPoints, setupHandicap: setupHandicap,
  xy: xy, pointAt: pointAt, inBoard: inBoard, neighbors: neighbors,
  coordName: coordName, parseCoord: parseCoord,
  boardHash: boardHash, bookKey: bookKey,
  groupAt: groupAt, groupInfo: groupInfo, allGroups: allGroups, isEye: isEye,
  tryPlay: tryPlay, play: play, legalMoves: legalMoves, undo: undo,
  territoryMap: territoryMap, scoreArea: scoreArea, scoreTerritory: scoreTerritory,
  estimateScore: estimateScore, influenceMap: influenceMap,
  patternKey: patternKey, patternWeight: patternWeight, patternInfo: patternInfo,
  patternStats: patternStats, buildPatternTable: buildPatternTable,
  goBookLookup: goBookLookup, goBookStats: goBookStats, buildGoBookIndex: buildGoBookIndex,
  moveHeuristic: moveHeuristic, candidateMoves: candidateMoves,
  mctsSearch: mctsSearch, playout: playout, greedyMove: greedyMove, rng: rng,
  toSGF: toSGF, parseSGF: parseSGF, asciiBoard: asciiBoard, starPoints: starPoints
};

var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
if (root) {
  root.__SING_GO__ = Core;
  if (root.SING && root.SING.engines) root.SING.engines.gameGoCore = Core;
}
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})();
