/* WhiskyBoss Singularity #1005 — Codec engine (codc)
   A from-scratch block video codec: 16x16 macroblocks, intra prediction
   modes, full/diamond block motion estimation with half-pel refinement,
   8x8 DCT + quantization (catalog quant tables), zigzag scan, run/category
   symbols entropy-coded with length-limited canonical Huffman codes
   (package-merge), YCbCr 4:2:0, GOP structure, CRC32 integrity, and the
   own "WBS1" bitstream format with exact encode/decode roundtrip on
   synthetic frames generated from the test-pattern catalog.
   Copyright (c) WhiskyBoss, All Rights Reserved. */
(function (global) {
'use strict';

function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
function hashString(s) {
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function makeRng(seed) {
  var state = (seed >>> 0) || 1;
  return function () {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

/* --------------------------- catalog ------------------------------- */
function catalog() {
  return global.__SING_DATA_CODC__ ||
    {patterns:[], sequences:[], quantRows:[], huffRows:[], rdPresets:[]};
}
function patternToObj(p) {
  return {id:p[0], name:p[1], type:p[2], width:p[3], height:p[4], seed:p[5],
          speed:p[6], scale:p[7], contrast:p[8], hue:p[9], noise:p[10]};
}
function getPattern(id) {
  var ps = catalog().patterns;
  if (!ps.length) return null;
  var i = ((id % ps.length) + ps.length) % ps.length;
  return patternToObj(ps[i]);
}
function searchPatterns(query, limit) {
  limit = limit || 20;
  var q = String(query || '').toLowerCase();
  var ps = catalog().patterns;
  var out = [];
  for (var i = 0; i < ps.length && out.length < limit; i++) {
    if (!q || ps[i][1].toLowerCase().indexOf(q) >= 0 || ps[i][2] === q) {
      out.push(patternToObj(ps[i]));
    }
  }
  return out;
}
function sequenceToObj(s) {
  return {id:s[0], name:s[1], type:s[2], width:s[3], height:s[4], frames:s[5],
          dx:s[6], dy:s[7], zoom:s[8], noise:s[9], fps:s[10], seed:s[11]};
}
function getSequence(id) {
  var ss = catalog().sequences;
  if (!ss.length) return null;
  return sequenceToObj(ss[((id % ss.length) + ss.length) % ss.length]);
}
function searchSequences(query, limit) {
  limit = limit || 20;
  var q = String(query || '').toLowerCase();
  var ss = catalog().sequences;
  var out = [];
  for (var i = 0; i < ss.length && out.length < limit; i++) {
    if (!q || ss[i][1].toLowerCase().indexOf(q) >= 0 || ss[i][2] === q) {
      out.push(sequenceToObj(ss[i]));
    }
  }
  return out;
}
/* Quant tables are stored as rows of 8; table t = rows[8t .. 8t+7]. */
function quantTableCount() { return Math.floor(catalog().quantRows.length / 8); }
function getQuantTable(id) {
  var rows = catalog().quantRows;
  var count = quantTableCount();
  if (!count) return JPEG_LUMA.slice();
  var t = ((id % count) + count) % count;
  var out = [];
  for (var r = 0; r < 8; r++) {
    for (var c = 0; c < 8; c++) out.push(rows[t * 8 + r][c]);
  }
  return out;
}
/* Huffman presets: 65 code lengths (run alphabet 0..64) stored as
   5 rows of 13 per table. */
function huffPresetCount() { return Math.floor(catalog().huffRows.length / 5); }
function getHuffmanPreset(id) {
  var rows = catalog().huffRows;
  var count = huffPresetCount();
  if (!count) return null;
  var t = ((id % count) + count) % count;
  var lengths = [];
  for (var r = 0; r < 5; r++) {
    for (var c = 0; c < 13; c++) lengths.push(rows[t * 5 + r][c]);
  }
  return lengths;
}
function rdPresetToObj(r) {
  return {id:r[0], name:r[1], patternType:r[2], qp:r[3], gop:r[4],
          searchRange:r[5], frames:r[6], width:r[7], height:r[8]};
}
function searchRdPresets(query, limit) {
  limit = limit || 20;
  var q = String(query || '').toLowerCase();
  var rs = catalog().rdPresets;
  var out = [];
  for (var i = 0; i < rs.length && out.length < limit; i++) {
    if (!q || rs[i][1].toLowerCase().indexOf(q) >= 0 || rs[i][2] === q) {
      out.push(rdPresetToObj(rs[i]));
    }
  }
  return out;
}
function catalogStats() {
  var c = catalog();
  return {patterns:c.patterns.length, sequences:c.sequences.length,
          quantTables:quantTableCount(), huffmanPresets:huffPresetCount(),
          rdPresets:c.rdPresets.length};
}

/* ------------------------- color conversion ------------------------ */
function rgbToYcbcr(r, g, b) {
  return [clamp(Math.round(0.299 * r + 0.587 * g + 0.114 * b), 0, 255),
          clamp(Math.round(128 - 0.168736 * r - 0.331264 * g + 0.5 * b), 0, 255),
          clamp(Math.round(128 + 0.5 * r - 0.418688 * g - 0.081312 * b), 0, 255)];
}
function ycbcrToRgb(y, cb, cr) {
  var r = y + 1.402 * (cr - 128);
  var g = y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128);
  var b = y + 1.772 * (cb - 128);
  return [clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255),
          clamp(Math.round(b), 0, 255)];
}
function rgbaToPlanes(rgba, w, h) {
  var y = new Uint8Array(w * h);
  var cw = Math.ceil(w / 2), ch = Math.ceil(h / 2);
  var uFull = new Float64Array(w * h);
  var vFull = new Float64Array(w * h);
  for (var i = 0; i < w * h; i++) {
    var c = rgbToYcbcr(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    y[i] = c[0]; uFull[i] = c[1]; vFull[i] = c[2];
  }
  var u = new Uint8Array(cw * ch);
  var v = new Uint8Array(cw * ch);
  for (var cy = 0; cy < ch; cy++) {
    for (var cx = 0; cx < cw; cx++) {
      var su = 0, sv = 0, cnt = 0;
      for (var dy = 0; dy < 2; dy++) {
        for (var dx = 0; dx < 2; dx++) {
          var px = Math.min(w - 1, cx * 2 + dx);
          var py = Math.min(h - 1, cy * 2 + dy);
          su += uFull[py * w + px]; sv += vFull[py * w + px]; cnt++;
        }
      }
      u[cy * cw + cx] = Math.round(su / cnt);
      v[cy * cw + cx] = Math.round(sv / cnt);
    }
  }
  return {width:w, height:h, y:y, u:u, v:v, cw:cw, ch:ch};
}
function planesToRgba(frame) {
  var w = frame.width, h = frame.height;
  var cw = frame.cw || Math.ceil(w / 2);
  var rgba = new Uint8ClampedArray(w * h * 4);
  for (var py = 0; py < h; py++) {
    for (var px = 0; px < w; px++) {
      var i = py * w + px;
      var ci = Math.floor(py / 2) * cw + Math.floor(px / 2);
      var rgb = ycbcrToRgb(frame.y[i], frame.u[ci], frame.v[ci]);
      rgba[i * 4] = rgb[0]; rgba[i * 4 + 1] = rgb[1];
      rgba[i * 4 + 2] = rgb[2]; rgba[i * 4 + 3] = 255;
    }
  }
  return rgba;
}
function cloneFrame(f) {
  return {width:f.width, height:f.height, y:new Uint8Array(f.y),
          u:new Uint8Array(f.u), v:new Uint8Array(f.v),
          cw:f.cw, ch:f.ch};
}
function padFrame(f, pw, ph) {
  if (f.width === pw && f.height === ph) return cloneFrame(f);
  var y = new Uint8Array(pw * ph);
  var cw = pw / 2, ch = ph / 2;
  var u = new Uint8Array(cw * ch);
  var v = new Uint8Array(cw * ch);
  var x, yy;
  for (yy = 0; yy < ph; yy++) {
    for (x = 0; x < pw; x++) {
      y[yy * pw + x] = f.y[Math.min(yy, f.height - 1) * f.width +
                           Math.min(x, f.width - 1)];
    }
  }
  for (yy = 0; yy < ch; yy++) {
    for (x = 0; x < cw; x++) {
      var si = Math.min(yy, f.ch - 1) * f.cw + Math.min(x, f.cw - 1);
      u[yy * cw + x] = f.u[si];
      v[yy * cw + x] = f.v[si];
    }
  }
  return {width:pw, height:ph, y:y, u:u, v:v, cw:cw, ch:ch};
}
function cropFrame(f, w, h) {
  if (f.width === w && f.height === h) return cloneFrame(f);
  var y = new Uint8Array(w * h);
  var cw = Math.ceil(w / 2), ch = Math.ceil(h / 2);
  var u = new Uint8Array(cw * ch);
  var v = new Uint8Array(cw * ch);
  var x, yy;
  for (yy = 0; yy < h; yy++) {
    for (x = 0; x < w; x++) y[yy * w + x] = f.y[yy * f.width + x];
  }
  for (yy = 0; yy < ch; yy++) {
    for (x = 0; x < cw; x++) {
      u[yy * cw + x] = f.u[yy * f.cw + x];
      v[yy * cw + x] = f.v[yy * f.cw + x];
    }
  }
  return {width:w, height:h, y:y, u:u, v:v, cw:cw, ch:ch};
}

/* --------------------- synthetic frame source ---------------------- */
var PATTERN_TYPES = ['gradient','checker','circles','bars','plasma','rings',
  'diagonal','noise','blocks','waves','spiral','grid','stars','textbars'];
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  var p = 2 * l - q;
  function hue2rgb(t) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }
  if (s === 0) return [l * 255, l * 255, l * 255];
  return [hue2rgb(h + 1 / 3) * 255, hue2rgb(h) * 255, hue2rgb(h - 1 / 3) * 255];
}
/* Generate one synthetic frame. params: pattern object or plain
   {type,width,height,seed,speed,scale,contrast,hue,noise,dx,dy}.
   frameIndex animates the scene (translation / phase). */
function generateFrame(params, frameIndex) {
  params = params || {};
  var w = params.width || 128;
  var h = params.height || 96;
  var type = params.type || 'circles';
  var seed = params.seed == null ? 42 : params.seed;
  var speed = params.speed == null ? 1 : params.speed;
  var scale = params.scale == null ? 1 : params.scale;
  var contrast = params.contrast == null ? 1 : params.contrast;
  var hue = params.hue == null ? 210 : params.hue;
  var noiseAmp = params.noise || 0;
  var t = (frameIndex || 0) * speed;
  var dx = (params.dx || 0) * (frameIndex || 0);
  var dy = (params.dy || 0) * (frameIndex || 0);
  var rng = makeRng(seed * 2654435761 + (frameIndex || 0) * 97 + 11);
  var rgba = new Uint8ClampedArray(w * h * 4);
  var cx0 = w / 2 + Math.sin(t * 0.11) * w * 0.22 + dx;
  var cy0 = h / 2 + Math.cos(t * 0.09) * h * 0.22 + dy;
  var i, x, y;
  for (y = 0; y < h; y++) {
    for (x = 0; x < w; x++) {
      var u = (x - dx) / Math.max(1, w);
      var v = (y - dy) / Math.max(1, h);
      var lum = 0.5;
      var sat = 0.65;
      var hh = hue;
      if (type === 'gradient') {
        lum = 0.15 + 0.7 * (u * 0.7 + v * 0.3);
        hh = hue + u * 120 + t * 2;
      } else if (type === 'checker') {
        var cell = Math.max(2, Math.round(8 * scale));
        var on = (Math.floor((x - dx) / cell) + Math.floor((y - dy) / cell)) % 2 === 0;
        lum = on ? 0.85 : 0.15;
        sat = 0.25;
        hh = hue + (on ? 0 : 140);
      } else if (type === 'circles') {
        var d1 = Math.hypot(x - cx0, y - cy0);
        var d2 = Math.hypot(x - (w - cx0), y - (h - cy0));
        var r1 = Math.min(w, h) * 0.24 * scale;
        lum = 0.25 + 0.25 * u;
        if (d1 < r1) { lum = 0.85 - 0.4 * d1 / r1; hh = hue; sat = 0.8; }
        else if (d2 < r1 * 0.7) { lum = 0.75; hh = hue + 150; sat = 0.8; }
        else if (Math.abs(d1 - r1 * 1.5) < 2) { lum = 0.9; sat = 0.2; }
      } else if (type === 'bars') {
        var bar = Math.floor(u * 7 * scale + t * 0.05) % 7;
        hh = hue + bar * 45;
        lum = 0.3 + 0.5 * (1 - v);
        sat = 0.85;
      } else if (type === 'plasma') {
        var p = Math.sin((x - dx) * 0.045 * scale + t * 0.14) +
                Math.sin((y - dy) * 0.06 * scale - t * 0.11) +
                Math.sin((x + y) * 0.03 * scale + t * 0.07) +
                Math.sin(Math.hypot(x - cx0, y - cy0) * 0.05 * scale);
        lum = 0.5 + p * 0.13;
        hh = hue + p * 42;
        sat = 0.8;
      } else if (type === 'rings') {
        var dd = Math.hypot(x - cx0, y - cy0);
        lum = 0.5 + 0.42 * Math.sin(dd * 0.22 * scale - t * 0.35);
        hh = hue + dd * 0.7;
      } else if (type === 'diagonal') {
        lum = 0.5 + 0.45 * Math.sin(((x - dx) + (y - dy)) * 0.09 * scale + t * 0.2);
        hh = hue + u * 90;
      } else if (type === 'noise') {
        lum = rng();
        sat = 0.35;
        hh = hue + rng() * 80;
      } else if (type === 'blocks') {
        var bx = Math.floor((x - dx) / Math.max(4, 16 * scale));
        var by = Math.floor((y - dy) / Math.max(4, 16 * scale));
        var bh = hashString(seed + ':' + bx + ':' + by);
        lum = 0.2 + (bh % 1000) / 1000 * 0.65;
        hh = hue + (bh % 180);
        sat = 0.6;
      } else if (type === 'waves') {
        lum = 0.5 + 0.4 * Math.sin(x * 0.05 * scale + Math.sin(y * 0.04 + t * 0.15) * 3 + t * 0.1);
        hh = hue + v * 100;
      } else if (type === 'spiral') {
        var ang = Math.atan2(y - cy0, x - cx0);
        var rad = Math.hypot(x - cx0, y - cy0);
        lum = 0.5 + 0.45 * Math.sin(ang * 3 + rad * 0.14 * scale - t * 0.25);
        hh = hue + ang * 40;
      } else if (type === 'grid') {
        var gs = Math.max(4, Math.round(12 * scale));
        var onLine = ((x - Math.round(dx)) % gs === 0) || ((y - Math.round(dy)) % gs === 0);
        lum = onLine ? 0.9 : 0.22 + 0.3 * u;
        sat = onLine ? 0.15 : 0.6;
      } else if (type === 'stars') {
        var sh = hashString(seed + ':' + Math.floor((x - dx) / 3) + ':' + Math.floor((y - dy) / 3));
        lum = (sh % 997) < 14 ? 0.95 : 0.06 + 0.12 * v;
        sat = 0.3;
        hh = hue + (sh % 60);
      } else if (type === 'textbars') {
        var row = Math.floor((y - dy) / Math.max(4, 9 * scale));
        var rh = hashString(seed + ':row:' + row);
        var inRow = ((y - Math.round(dy)) % Math.max(4, 9 * scale)) < 5 * scale;
        var segLen = 14 + (rh % 40);
        var inSeg = ((x - Math.round(dx) + (rh % 23)) % (segLen + 9)) < segLen;
        lum = inRow && inSeg && u < 0.92 ? 0.88 : 0.18;
        sat = 0.12;
      } else {
        lum = 0.5 + 0.4 * Math.sin(u * 12 + t * 0.1) * Math.cos(v * 12);
      }
      lum = clamp(0.5 + (lum - 0.5) * contrast, 0.02, 0.98);
      if (noiseAmp > 0) lum = clamp(lum + (rng() - 0.5) * noiseAmp, 0, 1);
      var rgb = hslToRgb(hh, sat, lum);
      i = (y * w + x) * 4;
      rgba[i] = rgb[0]; rgba[i + 1] = rgb[1]; rgba[i + 2] = rgb[2]; rgba[i + 3] = 255;
    }
  }
  return rgbaToPlanes(rgba, w, h);
}
function generateSequence(params, frames) {
  var out = [];
  for (var i = 0; i < frames; i++) out.push(generateFrame(params, i));
  return out;
}

/* --------------------------- 8x8 DCT ------------------------------- */
var JPEG_LUMA = [
  16,11,10,16,24,40,51,61, 12,12,14,19,26,58,60,55,
  14,13,16,24,40,57,69,56, 14,17,22,29,51,87,80,62,
  18,22,37,56,68,109,103,77, 24,35,55,64,81,104,113,92,
  49,64,78,87,103,121,120,101, 72,92,95,98,112,100,103,99];
var JPEG_CHROMA = [
  17,18,24,47,99,99,99,99, 18,21,26,66,99,99,99,99,
  24,26,56,99,99,99,99,99, 47,66,99,99,99,99,99,99,
  99,99,99,99,99,99,99,99, 99,99,99,99,99,99,99,99,
  99,99,99,99,99,99,99,99, 99,99,99,99,99,99,99,99];
var ZIGZAG = [
  0,1,8,16,9,2,3,10, 17,24,32,25,18,11,4,5,
  12,19,26,33,40,48,41,34, 27,20,13,6,7,14,21,28,
  35,42,49,56,57,50,43,36, 29,22,15,23,30,37,44,51,
  58,59,52,45,38,31,39,46, 53,60,61,54,47,55,62,63];
var COS_TABLE = [];
(function buildCos() {
  for (var u = 0; u < 8; u++) {
    COS_TABLE.push([]);
    for (var x = 0; x < 8; x++) {
      COS_TABLE[u].push(Math.cos((2 * x + 1) * u * Math.PI / 16));
    }
  }
})();
function alpha(u) { return u === 0 ? Math.SQRT1_2 : 1; }
/* Orthonormal separable DCT-II on a 64-element block (row-major). */
function dct8(block) {
  var tmp = new Float64Array(64);
  var out = new Float64Array(64);
  var x, y, u, v, sum;
  for (y = 0; y < 8; y++) {
    for (u = 0; u < 8; u++) {
      sum = 0;
      for (x = 0; x < 8; x++) sum += block[y * 8 + x] * COS_TABLE[u][x];
      tmp[y * 8 + u] = sum * 0.5 * alpha(u);
    }
  }
  for (u = 0; u < 8; u++) {
    for (v = 0; v < 8; v++) {
      sum = 0;
      for (y = 0; y < 8; y++) sum += tmp[y * 8 + u] * COS_TABLE[v][y];
      out[v * 8 + u] = sum * 0.5 * alpha(v);
    }
  }
  return out;
}
function idct8(coeffs) {
  var tmp = new Float64Array(64);
  var out = new Float64Array(64);
  var x, y, u, v, sum;
  for (v = 0; v < 8; v++) {
    for (x = 0; x < 8; x++) {
      sum = 0;
      for (u = 0; u < 8; u++) sum += alpha(u) * coeffs[v * 8 + u] * COS_TABLE[u][x];
      tmp[v * 8 + x] = sum * 0.5;
    }
  }
  for (x = 0; x < 8; x++) {
    for (y = 0; y < 8; y++) {
      sum = 0;
      for (v = 0; v < 8; v++) sum += alpha(v) * tmp[v * 8 + x] * COS_TABLE[v][y];
      out[y * 8 + x] = sum * 0.5;
    }
  }
  return out;
}
function qpScale(qp) { return Math.pow(2, (clamp(qp, 0, 51) - 24) / 6); }
function quantizeBlock(coeffs, table, qp) {
  var scale = qpScale(qp);
  var out = new Int32Array(64);
  for (var i = 0; i < 64; i++) {
    var step = Math.max(1, table[i] * scale / 8);
    out[i] = Math.round(coeffs[i] / step);
  }
  return out;
}
function dequantizeBlock(levels, table, qp) {
  var scale = qpScale(qp);
  var out = new Float64Array(64);
  for (var i = 0; i < 64; i++) {
    var step = Math.max(1, table[i] * scale / 8);
    out[i] = levels[i] * step;
  }
  return out;
}
function zigzagScan(levels) {
  var out = new Int32Array(64);
  for (var i = 0; i < 64; i++) out[i] = levels[ZIGZAG[i]];
  return out;
}
function zigzagUnscan(scanned) {
  var out = new Int32Array(64);
  for (var i = 0; i < 64; i++) out[ZIGZAG[i]] = scanned[i];
  return out;
}
/* Run/category symbolization of a zigzag-scanned block.
   Returns [{run, level}] terminated implicitly (EOB added by coder). */
function rleSymbols(scanned) {
  var out = [];
  var run = 0;
  for (var i = 0; i < 64; i++) {
    if (scanned[i] === 0) { run++; continue; }
    out.push({run:run, level:scanned[i]});
    run = 0;
  }
  return out;
}
function levelCategory(level) {
  var a = Math.abs(level);
  var cat = 0;
  while (a > 0) { cat++; a >>= 1; }
  return cat;
}

/* ------------------------- Huffman coding -------------------------- */
/* Length-limited canonical Huffman via package-merge. freqs: array of
   counts; returns code lengths (0 for unused symbols). Guarantees the
   Kraft sum equals 1 when at least two symbols are used. */
function packageMergeLengths(freqs, maxLen) {
  maxLen = maxLen || 15;
  var items = [];
  var i;
  for (i = 0; i < freqs.length; i++) {
    if (freqs[i] > 0) items.push({w:freqs[i], syms:[i]});
  }
  var lengths = new Array(freqs.length).fill(0);
  if (items.length === 0) return lengths;
  if (items.length === 1) { lengths[items[0].syms[0]] = 1; return lengths; }
  items.sort(function (a, b) { return a.w - b.w; });
  var list = items;
  for (var depth = 0; depth < maxLen - 1; depth++) {
    var packaged = [];
    for (i = 0; i + 1 < list.length; i += 2) {
      packaged.push({w:list[i].w + list[i + 1].w,
                     syms:list[i].syms.concat(list[i + 1].syms)});
    }
    /* merge packages with original leaves, sorted by weight */
    var merged = [];
    var a = 0, b = 0;
    while (a < items.length || b < packaged.length) {
      if (b >= packaged.length ||
          (a < items.length && items[a].w <= packaged[b].w)) {
        merged.push(items[a++]);
      } else {
        merged.push(packaged[b++]);
      }
    }
    list = merged;
  }
  var need = 2 * items.length - 2;
  for (i = 0; i < Math.min(need, list.length); i++) {
    for (var j = 0; j < list[i].syms.length; j++) lengths[list[i].syms[j]]++;
  }
  return lengths;
}
function canonicalCodes(lengths) {
  var maxLen = 0;
  var i;
  for (i = 0; i < lengths.length; i++) maxLen = Math.max(maxLen, lengths[i]);
  var blCount = new Array(maxLen + 1).fill(0);
  for (i = 0; i < lengths.length; i++) if (lengths[i]) blCount[lengths[i]]++;
  var nextCode = new Array(maxLen + 1).fill(0);
  var code = 0;
  for (var bits = 1; bits <= maxLen; bits++) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }
  var codes = new Array(lengths.length).fill(0);
  for (i = 0; i < lengths.length; i++) {
    if (lengths[i]) codes[i] = nextCode[lengths[i]]++;
  }
  return codes;
}
function kraftSum(lengths) {
  var s = 0;
  for (var i = 0; i < lengths.length; i++) {
    if (lengths[i]) s += Math.pow(2, -lengths[i]);
  }
  return s;
}
function huffmanBuild(freqs, maxLen) {
  var lengths = packageMergeLengths(freqs, maxLen || 15);
  /* symbols with zero frequency still need a code if the alphabet is
     fixed-size (preset tables): give them the longest length and let
     the caller decide; here we keep 0 = unused. */
  var codes = canonicalCodes(lengths);
  return {lengths:lengths, codes:codes};
}
function entropyBits(freqs) {
  var total = 0, i;
  for (i = 0; i < freqs.length; i++) total += freqs[i];
  if (!total) return 0;
  var h = 0;
  for (i = 0; i < freqs.length; i++) {
    if (freqs[i] > 0) {
      var p = freqs[i] / total;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

/* --------------------------- bitstream ----------------------------- */
function BitWriter() {
  this.bytes = [];
  this.acc = 0;
  this.nbits = 0;
  this.totalBits = 0;
}
BitWriter.prototype.writeBits = function (value, count) {
  for (var i = count - 1; i >= 0; i--) {
    this.acc = (this.acc << 1) | ((value >> i) & 1);
    this.nbits++;
    this.totalBits++;
    if (this.nbits === 8) {
      this.bytes.push(this.acc & 255);
      this.acc = 0;
      this.nbits = 0;
    }
  }
};
BitWriter.prototype.writeExpGolomb = function (value) {
  var codeNum = value + 1;
  var bits = 0;
  var tmp = codeNum;
  while (tmp > 1) { tmp >>= 1; bits++; }
  this.writeBits(0, bits);
  this.writeBits(codeNum, bits + 1);
};
BitWriter.prototype.writeSignedExpGolomb = function (value) {
  var codeNum = value <= 0 ? -2 * value : 2 * value - 1;
  this.writeExpGolomb(codeNum);
};
BitWriter.prototype.finish = function () {
  if (this.nbits > 0) {
    this.bytes.push((this.acc << (8 - this.nbits)) & 255);
    this.acc = 0;
    this.nbits = 0;
  }
  return new Uint8Array(this.bytes);
};
function BitReader(bytes) {
  this.bytes = bytes;
  this.pos = 0;
  this.totalBits = bytes.length * 8;
}
BitReader.prototype.readBit = function () {
  if (this.pos >= this.totalBits) return 0;
  var byte = this.bytes[this.pos >> 3];
  var bit = (byte >> (7 - (this.pos & 7))) & 1;
  this.pos++;
  return bit;
};
BitReader.prototype.readBits = function (count) {
  var v = 0;
  for (var i = 0; i < count; i++) v = (v << 1) | this.readBit();
  return v;
};
BitReader.prototype.readExpGolomb = function () {
  var zeros = 0;
  while (this.readBit() === 0) {
    zeros++;
    if (zeros > 31) throw new Error('exp-golomb overflow');
  }
  var suffix = zeros ? this.readBits(zeros) : 0;
  return (1 << zeros) + suffix - 1;
};
BitReader.prototype.readSignedExpGolomb = function () {
  var codeNum = this.readExpGolomb();
  return codeNum % 2 === 0 ? -codeNum / 2 : (codeNum + 1) / 2;
};
/* Canonical Huffman decoder built from code lengths. */
function HuffmanDecoder(lengths) {
  this.lengths = lengths;
  this.codes = canonicalCodes(lengths);
  this.map = Object.create(null);
  this.maxLen = 0;
  for (var i = 0; i < lengths.length; i++) {
    if (lengths[i]) {
      this.map[lengths[i] + ':' + this.codes[i]] = i;
      this.maxLen = Math.max(this.maxLen, lengths[i]);
    }
  }
}
HuffmanDecoder.prototype.decode = function (reader) {
  var code = 0;
  for (var len = 1; len <= this.maxLen; len++) {
    code = (code << 1) | reader.readBit();
    var sym = this.map[len + ':' + code];
    if (sym !== undefined) return sym;
  }
  throw new Error('invalid Huffman code');
};

/* ------------------------------ CRC32 ------------------------------ */
var CRC_TABLE = (function () {
  var table = new Uint32Array(256);
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  var crc = 0xFFFFFFFF;
  for (var i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/* ------------------------- intra prediction ------------------------ */
var INTRA_MODES = ['DC','VERTICAL','HORIZONTAL','DIAGONAL_DOWN_LEFT',
  'DIAGONAL_DOWN_RIGHT','VERTICAL_RIGHT','HORIZONTAL_DOWN','PLANE'];
/* Predict an 8x8 block from reconstructed neighbours.
   top: 16 samples above (8 block + 8 right), left: 8 samples,
   topLeft: corner sample. Returns Float64Array(64). */
function intraPredict(mode, top, left, topLeft) {
  var out = new Float64Array(64);
  var x, y, i, sum = 0;
  if (mode === 0) {
    for (i = 0; i < 8; i++) sum += top[i] + left[i];
    var dc = Math.round(sum / 16);
    for (i = 0; i < 64; i++) out[i] = dc;
  } else if (mode === 1) {
    for (y = 0; y < 8; y++) for (x = 0; x < 8; x++) out[y * 8 + x] = top[x];
  } else if (mode === 2) {
    for (y = 0; y < 8; y++) for (x = 0; x < 8; x++) out[y * 8 + x] = left[y];
  } else if (mode === 3) {
    for (y = 0; y < 8; y++) {
      for (x = 0; x < 8; x++) out[y * 8 + x] = top[Math.min(15, x + y + 1)];
    }
  } else if (mode === 4) {
    for (y = 0; y < 8; y++) {
      for (x = 0; x < 8; x++) {
        var idx = x - y;
        out[y * 8 + x] = idx > 0 ? top[idx - 1]
          : (idx === 0 ? topLeft : left[-idx - 1]);
      }
    }
  } else if (mode === 5) {
    for (y = 0; y < 8; y++) {
      for (x = 0; x < 8; x++) {
        var src = x - Math.floor(y / 2);
        out[y * 8 + x] = src >= 0 ? top[src] : left[y - 1] || topLeft;
      }
    }
  } else if (mode === 6) {
    for (y = 0; y < 8; y++) {
      for (x = 0; x < 8; x++) {
        var src2 = y - Math.floor(x / 2);
        out[y * 8 + x] = src2 >= 0 ? left[src2] : top[x - 1] || topLeft;
      }
    }
  } else {
    /* PLANE: linear fit a + b*(x-3) + c*(y-3) from border samples */
    var H = 0, V = 0;
    for (i = 0; i < 4; i++) {
      H += (i + 1) * (top[4 + i] - top[2 - i]);
      V += (i + 1) * (left[4 + i] - left[2 - i]);
    }
    var a = 16 * (top[7] + left[7]);
    var b = Math.round((5 * H + 32) / 64);
    var c = Math.round((5 * V + 32) / 64);
    for (y = 0; y < 8; y++) {
      for (x = 0; x < 8; x++) {
        out[y * 8 + x] = clamp((a + b * (x - 3) + c * (y - 3) + 16) >> 5, 0, 255);
      }
    }
  }
  return out;
}
function blockSAD(a, b) {
  var s = 0;
  for (var i = 0; i < 64; i++) s += Math.abs(a[i] - b[i]);
  return s;
}
function blockSATD(a, b) {
  /* sum of absolute Hadamard-transformed differences (4x4 sub-blocks) */
  var total = 0;
  for (var by = 0; by < 2; by++) {
    for (var bx = 0; bx < 2; bx++) {
      var d = [];
      var y, x;
      for (y = 0; y < 4; y++) {
        d.push([]);
        for (x = 0; x < 4; x++) {
          d[y].push(a[(by * 4 + y) * 8 + bx * 4 + x] -
                    b[(by * 4 + y) * 8 + bx * 4 + x]);
        }
      }
      var tmp = [];
      for (y = 0; y < 4; y++) {
        tmp.push([
          d[y][0] + d[y][1] + d[y][2] + d[y][3],
          d[y][0] - d[y][1] + d[y][2] - d[y][3],
          d[y][0] + d[y][1] - d[y][2] - d[y][3],
          d[y][0] - d[y][1] - d[y][2] + d[y][3]]);
      }
      for (x = 0; x < 4; x++) {
        total += Math.abs(tmp[0][x] + tmp[1][x] + tmp[2][x] + tmp[3][x]);
        total += Math.abs(tmp[0][x] - tmp[1][x] + tmp[2][x] - tmp[3][x]);
        total += Math.abs(tmp[0][x] + tmp[1][x] - tmp[2][x] - tmp[3][x]);
        total += Math.abs(tmp[0][x] - tmp[1][x] - tmp[2][x] + tmp[3][x]);
      }
    }
  }
  return total / 2;
}

/* ------------------------ motion estimation ------------------------ */
function sadAt(prev, cur, w, h, bx, by, dx, dy, size, limit) {
  var sad = 0;
  for (var y = 0; y < size; y++) {
    var cy = by + y;
    var py = clamp(cy + dy, 0, h - 1);
    var curRow = cy * w + bx;
    var prevRow = py * w + bx + dx;
    for (var x = 0; x < size; x++) {
      var px = bx + x + dx;
      var pv = px < 0 ? prev[py * w] : (px >= w ? prev[py * w + w - 1]
                                               : prev[prevRow + x]);
      sad += Math.abs(cur[curRow + x] - pv);
    }
    /* early termination: partial SAD already worse than the best */
    if (limit !== undefined && sad > limit) return sad;
  }
  return sad;
}
/* Search the best motion vector for one block. method: 'full' scans
   every candidate in range; 'diamond' walks a large/small diamond
   pattern; 'three-step' does logarithmic search. Returns integer-pel
   vector plus optional half-pel refinement (dx2, dy2 in half units). */
function motionEstimate(prev, cur, w, h, bx, by, opts) {
  opts = opts || {};
  var range = opts.searchRange == null ? 8 : opts.searchRange;
  var size = opts.size || 16;
  var method = opts.method || 'full';
  var lambda = opts.lambda == null ? 4 : opts.lambda;
  var best = {dx:0, dy:0, sad:Infinity, candidates:0};
  function test(dx, dy) {
    if (dx < -range || dx > range || dy < -range || dy > range) return;
    var sad = sadAt(prev, cur, w, h, bx, by, dx, dy, size,
                    best.sad === Infinity ? undefined : best.sad);
    var cost = sad + lambda * (Math.abs(dx) + Math.abs(dy));
    best.candidates++;
    if (cost < best.sad) best = {dx:dx, dy:dy, sad:cost, rawSad:sad,
                                 candidates:best.candidates};
  }
  var dx, dy, i;
  if (method === 'full') {
    for (dy = -range; dy <= range; dy++) {
      for (dx = -range; dx <= range; dx++) test(dx, dy);
    }
  } else if (method === 'diamond') {
    var cx = 0, cy = 0;
    test(0, 0);
    var large = [[0,-2],[-1,-1],[1,-1],[-2,0],[2,0],[-1,1],[1,1],[0,2]];
    var guard = 0;
    while (guard++ < 64) {
      var px = cx, py = cy;
      for (i = 0; i < large.length; i++) test(cx + large[i][0], cy + large[i][1]);
      cx = best.dx; cy = best.dy;
      if (cx === px && cy === py) break;
    }
    var small = [[0,-1],[-1,0],[1,0],[0,1]];
    for (i = 0; i < small.length; i++) test(cx + small[i][0], cy + small[i][1]);
  } else { /* three-step */
    var step = 1;
    while (step * 2 <= range) step *= 2;
    var ccx = 0, ccy = 0;
    test(0, 0);
    while (step >= 1) {
      for (dy = -1; dy <= 1; dy++) {
        for (dx = -1; dx <= 1; dx++) {
          if (dx || dy) test(ccx + dx * step, ccy + dy * step);
        }
      }
      ccx = best.dx; ccy = best.dy;
      step = Math.floor(step / 2);
    }
  }
  var result = {dx:best.dx, dy:best.dy, sad:best.rawSad,
                cost:best.sad, candidates:best.candidates, method:method};
  if (opts.halfPel) {
    var hp = halfPelRefine(prev, cur, w, h, bx, by, best.dx, best.dy, size);
    result.dx2 = hp.dx2;
    result.dy2 = hp.dy2;
    result.halfSad = hp.sad;
  }
  return result;
}
function sampleBilinear(plane, w, h, x2, y2) {
  /* x2, y2 in half-pel units */
  var x = Math.floor(x2 / 2), y = Math.floor(y2 / 2);
  var fx = x2 - x * 2, fy = y2 - y * 2;
  function at(px, py) {
    return plane[clamp(py, 0, h - 1) * w + clamp(px, 0, w - 1)];
  }
  var top = at(x, y) * (2 - fx) + at(x + 1, y) * fx;
  var bot = at(x, y + 1) * (2 - fx) + at(x + 1, y + 1) * fx;
  return (top * (2 - fy) + bot * fy) / 4;
}
function halfPelRefine(prev, cur, w, h, bx, by, dx, dy, size) {
  size = size || 16;
  var best = {dx2:dx * 2, dy2:dy * 2, sad:Infinity};
  for (var hy = -1; hy <= 1; hy++) {
    for (var hx = -1; hx <= 1; hx++) {
      var sad = 0;
      for (var y = 0; y < size; y++) {
        for (var x = 0; x < size; x++) {
          var pred = sampleBilinear(prev, w, h,
            (bx + x + dx) * 2 + hx, (by + y + dy) * 2 + hy);
          sad += Math.abs(cur[(by + y) * w + bx + x] - pred);
        }
      }
      if (sad < best.sad) best = {dx2:dx * 2 + hx, dy2:dy * 2 + hy, sad:sad};
    }
  }
  return best;
}
function motionCompensate(prev, w, h, bx, by, dx, dy, size) {
  var out = new Float64Array(size * size);
  for (var y = 0; y < size; y++) {
    for (var x = 0; x < size; x++) {
      out[y * size + x] = prev[clamp(by + y + dy, 0, h - 1) * w +
                               clamp(bx + x + dx, 0, w - 1)];
    }
  }
  return out;
}

/* ------------------------- deblocking ------------------------------ */
function deblockPlane(plane, w, h, qp) {
  var out = new Uint8Array(plane);
  var threshold = 4 + Math.floor(qp / 3);
  var x, y;
  for (x = 8; x < w; x += 8) {
    for (y = 0; y < h; y++) {
      var i = y * w + x;
      var p1 = plane[i - 2], p0 = plane[i - 1], q0 = plane[i], q1 = plane[i + 1];
      if (Math.abs(p0 - q0) < threshold && Math.abs(p1 - p0) < threshold &&
          Math.abs(q1 - q0) < threshold) {
        out[i - 1] = clamp(Math.round((p1 + 2 * p0 + q0) / 4), 0, 255);
        out[i] = clamp(Math.round((p0 + 2 * q0 + q1) / 4), 0, 255);
      }
    }
  }
  var tmp = new Uint8Array(out);
  for (y = 8; y < h; y += 8) {
    for (x = 0; x < w; x++) {
      var j = y * w + x;
      var p1b = tmp[j - 2 * w], p0b = tmp[j - w], q0b = tmp[j], q1b = tmp[j + w];
      if (Math.abs(p0b - q0b) < threshold && Math.abs(p1b - p0b) < threshold &&
          Math.abs(q1b - q0b) < threshold) {
        out[j - w] = clamp(Math.round((p1b + 2 * p0b + q0b) / 4), 0, 255);
        out[j] = clamp(Math.round((p0b + 2 * q0b + q1b) / 4), 0, 255);
      }
    }
  }
  return out;
}

/* --------------------------- frame codec --------------------------- */
function neighbours(plane, w, h, bx, by) {
  var top = [];
  var left = [];
  var i;
  for (i = 0; i < 16; i++) {
    top.push(by > 0 ? plane[(by - 1) * w + clamp(bx + i, 0, w - 1)] : 128);
  }
  for (i = 0; i < 8; i++) {
    left.push(bx > 0 ? plane[(by + i) * w + bx - 1] : 128);
  }
  var topLeft = (bx > 0 && by > 0) ? plane[(by - 1) * w + bx - 1] : 128;
  return {top:top, left:left, topLeft:topLeft};
}
function extractBlock(plane, w, bx, by) {
  var out = new Float64Array(64);
  for (var y = 0; y < 8; y++) {
    for (var x = 0; x < 8; x++) out[y * 8 + x] = plane[(by + y) * w + bx + x];
  }
  return out;
}
function writeBlock(plane, w, bx, by, block) {
  for (var y = 0; y < 8; y++) {
    for (var x = 0; x < 8; x++) {
      plane[(by + y) * w + bx + x] = clamp(Math.round(block[y * 8 + x]), 0, 255);
    }
  }
}
/* Encode one padded frame. prevRecon may be null (keyframe).
   Returns {payload, recon, type, mvs, intraMBs, interMBs}. */
function encodeFrame(frame, prevRecon, opts) {
  opts = opts || {};
  var qp = opts.qp == null ? 28 : opts.qp;
  var w = frame.width, h = frame.height;
  var cw = frame.cw, ch = frame.ch;
  var lumaTable = opts.quantTable || JPEG_LUMA;
  var chromaTable = opts.chromaTable || JPEG_CHROMA;
  var recon = {width:w, height:h, y:new Uint8Array(w * h),
               u:new Uint8Array(cw * ch), v:new Uint8Array(cw * ch), cw:cw, ch:ch};
  var mbW = w / 16, mbH = h / 16;
  var mbData = [];
  var intraMBs = 0, interMBs = 0;
  var runFreq = new Array(65).fill(0);
  var catFreq = new Array(13).fill(0);
  for (var mby = 0; mby < mbH; mby++) {
    for (var mbx = 0; mbx < mbW; mbx++) {
      var bx = mbx * 16, by = mby * 16;
      var mv = null;
      var useInter = false;
      if (prevRecon && !opts.forceIntra) {
        mv = motionEstimate(prevRecon.y, frame.y, w, h, bx, by, {
          searchRange:opts.searchRange == null ? 8 : opts.searchRange,
          method:opts.method || 'full', size:16,
          lambda:opts.lambda == null ? 3 : opts.lambda});
        var sadPerPel = mv.sad / 256;
        useInter = sadPerPel < 10 + qp * 0.55;
      }
      var mb = {inter:useInter, mv:mv, modes:[], blocks:[]};
      var preds = [];
      var b, sub;
      if (useInter) {
        interMBs++;
        var pred16 = motionCompensate(prevRecon.y, w, h, bx, by, mv.dx, mv.dy, 16);
        for (b = 0; b < 4; b++) {
          var ox = (b % 2) * 8, oy = Math.floor(b / 2) * 8;
          var p = new Float64Array(64);
          for (var yy = 0; yy < 8; yy++) {
            for (var xx = 0; xx < 8; xx++) p[yy * 8 + xx] = pred16[(oy + yy) * 16 + ox + xx];
          }
          preds.push(p);
        }
        var cdx = Math.round(mv.dx / 2), cdy = Math.round(mv.dy / 2);
        preds.push(motionCompensate(prevRecon.u, cw, ch, mbx * 8, mby * 8, cdx, cdy, 8));
        preds.push(motionCompensate(prevRecon.v, cw, ch, mbx * 8, mby * 8, cdx, cdy, 8));
      } else {
        intraMBs++;
        for (b = 0; b < 4; b++) {
          var sbx = bx + (b % 2) * 8, sby = by + Math.floor(b / 2) * 8;
          /* neighbours come from the partially reconstructed frame; to
             know them we must reconstruct earlier sub-blocks first, so
             intra MBs are coded sub-block by sub-block below. */
          preds.push(null);
          mb.modes.push(0);
        }
        preds.push(null); preds.push(null);
      }
      /* code the six 8x8 blocks */
      for (b = 0; b < 6; b++) {
        var isChroma = b >= 4;
        var plane = b < 4 ? frame.y : (b === 4 ? frame.u : frame.v);
        var reconPlane = b < 4 ? recon.y : (b === 4 ? recon.u : recon.v);
        var pw = isChroma ? cw : w;
        var ph = isChroma ? ch : h;
        var pbx = isChroma ? mbx * 8 : bx + (b % 2) * 8;
        var pby = isChroma ? mby * 8 : by + Math.floor(b / 2) * 8;
        var orig = extractBlock(plane, pw, pbx, pby);
        var pred = preds[b];
        if (!useInter) {
          var nb = neighbours(reconPlane, pw, ph, pbx, pby);
          if (isChroma) {
            pred = intraPredict(0, nb.top, nb.left, nb.topLeft);
          } else {
            var bestMode = 0, bestCost = Infinity;
            for (var mode = 0; mode < 8; mode++) {
              var cand = intraPredict(mode, nb.top, nb.left, nb.topLeft);
              var cost = blockSATD(orig, cand) + (mode === 0 ? 0 : 24);
              if (cost < bestCost) { bestCost = cost; bestMode = mode; pred = cand; }
            }
            mb.modes[b] = bestMode;
          }
        }
        var residual = new Float64Array(64);
        for (var i = 0; i < 64; i++) residual[i] = orig[i] - pred[i];
        var coeffs = dct8(residual);
        var levels = quantizeBlock(coeffs, isChroma ? chromaTable : lumaTable, qp);
        var scanned = zigzagScan(levels);
        var symbols = rleSymbols(scanned);
        var hasCoeff = symbols.length > 0;
        mb.blocks.push({cbp:hasCoeff ? 1 : 0, symbols:symbols});
        if (hasCoeff) {
          var pos = 0;
          for (var s = 0; s < symbols.length; s++) {
            runFreq[symbols[s].run]++;
            catFreq[levelCategory(symbols[s].level)]++;
            pos += symbols[s].run + 1;
          }
          if (pos < 64) runFreq[64]++;
        }
        /* reconstruct this block into recon for neighbours / reference */
        var deq = dequantizeBlock(levels, isChroma ? chromaTable : lumaTable, qp);
        var recRes = idct8(deq);
        var rec = new Float64Array(64);
        for (i = 0; i < 64; i++) rec[i] = pred[i] + recRes[i];
        writeBlock(reconPlane, pw, pbx, pby, rec);
      }
      mbData.push(mb);
    }
  }
  /* entropy tables */
  var entropyMode = opts.entropy === 'preset' && getHuffmanPreset(opts.presetId || 0) ? 1 : 0;
  var runLengths, catLengths;
  if (entropyMode === 1) {
    runLengths = getHuffmanPreset(opts.presetId || 0);
  } else {
    runLengths = packageMergeLengths(runFreq, 15);
  }
  catLengths = packageMergeLengths(catFreq, 15);
  var runCodes = canonicalCodes(runLengths);
  var catCodes = canonicalCodes(catLengths);
  var writer = new BitWriter();
  for (var mi = 0; mi < mbData.length; mi++) {
    var mb2 = mbData[mi];
    writer.writeBits(mb2.inter ? 1 : 0, 1);
    if (mb2.inter) {
      writer.writeSignedExpGolomb(mb2.mv.dx);
      writer.writeSignedExpGolomb(mb2.mv.dy);
    } else {
      for (var m2 = 0; m2 < 4; m2++) writer.writeBits(mb2.modes[m2], 3);
    }
    for (var bb = 0; bb < 6; bb++) {
      var blk = mb2.blocks[bb];
      writer.writeBits(blk.cbp, 1);
      if (!blk.cbp) continue;
      var pos2 = 0;
      for (var si = 0; si < blk.symbols.length; si++) {
        var sym = blk.symbols[si];
        writer.writeBits(runCodes[sym.run], runLengths[sym.run]);
        var cat = levelCategory(sym.level);
        writer.writeBits(catCodes[cat], catLengths[cat]);
        writer.writeBits(sym.level < 0 ? 1 : 0, 1);
        if (cat > 1) writer.writeBits(Math.abs(sym.level) - (1 << (cat - 1)), cat - 1);
        pos2 += sym.run + 1;
      }
      if (pos2 < 64) writer.writeBits(runCodes[64], runLengths[64]);
    }
  }
  var bits = writer.finish();
  var headerLen = 3 + (entropyMode === 1 ? 2 : 65) + 13;
  var payload = new Uint8Array(headerLen + bits.length);
  payload[0] = prevRecon && !opts.forceIntra ? 1 : 0;
  payload[1] = qp;
  payload[2] = entropyMode;
  var off = 3;
  if (entropyMode === 1) {
    var pid = (opts.presetId || 0) & 0xFFFF;
    payload[off++] = pid >> 8;
    payload[off++] = pid & 255;
  } else {
    for (var ri = 0; ri < 65; ri++) payload[off++] = runLengths[ri];
  }
  for (var ci = 0; ci < 13; ci++) payload[off++] = catLengths[ci];
  payload.set(bits, off);
  if (opts.deblock) {
    recon.y = deblockPlane(recon.y, w, h, qp);
  }
  return {payload:payload, recon:recon, type:payload[0],
          intraMBs:intraMBs, interMBs:interMBs,
          mvs:mbData.map(function (m) { return m.inter ? [m.mv.dx, m.mv.dy] : null; })};
}
function decodeFrame(payload, w, h, prevRecon, opts) {
  opts = opts || {};
  var cw = w / 2, ch = h / 2;
  var qp = payload[1];
  var entropyMode = payload[2];
  var off = 3;
  var runLengths;
  if (entropyMode === 1) {
    var pid = (payload[off] << 8) | payload[off + 1];
    off += 2;
    runLengths = getHuffmanPreset(pid);
    if (!runLengths) throw new Error('huffman preset unavailable: ' + pid);
  } else {
    runLengths = Array.prototype.slice.call(payload, off, off + 65);
    off += 65;
  }
  var catLengths = Array.prototype.slice.call(payload, off, off + 13);
  off += 13;
  var runDec = new HuffmanDecoder(runLengths);
  var catDec = new HuffmanDecoder(catLengths);
  var reader = new BitReader(payload.subarray(off));
  var lumaTable = opts.quantTable || JPEG_LUMA;
  var chromaTable = opts.chromaTable || JPEG_CHROMA;
  var recon = {width:w, height:h, y:new Uint8Array(w * h),
               u:new Uint8Array(cw * ch), v:new Uint8Array(cw * ch), cw:cw, ch:ch};
  var mbW = w / 16, mbH = h / 16;
  var mvs = [];
  for (var mby = 0; mby < mbH; mby++) {
    for (var mbx = 0; mbx < mbW; mbx++) {
      var bx = mbx * 16, by = mby * 16;
      var inter = reader.readBits(1) === 1;
      var mv = null, modes = [0, 0, 0, 0];
      if (inter) {
        if (!prevRecon) throw new Error('inter macroblock without reference');
        mv = {dx:reader.readSignedExpGolomb(), dy:reader.readSignedExpGolomb()};
      } else {
        for (var m = 0; m < 4; m++) modes[m] = reader.readBits(3);
      }
      mvs.push(mv ? [mv.dx, mv.dy] : null);
      for (var b = 0; b < 6; b++) {
        var isChroma = b >= 4;
        var reconPlane = b < 4 ? recon.y : (b === 4 ? recon.u : recon.v);
        var pw = isChroma ? cw : w;
        var ph = isChroma ? ch : h;
        var pbx = isChroma ? mbx * 8 : bx + (b % 2) * 8;
        var pby = isChroma ? mby * 8 : by + Math.floor(b / 2) * 8;
        var pred;
        if (inter) {
          if (isChroma) {
            var prevPlane = b === 4 ? prevRecon.u : prevRecon.v;
            pred = motionCompensate(prevPlane, cw, ch, pbx, pby,
              Math.round(mv.dx / 2), Math.round(mv.dy / 2), 8);
          } else {
            pred = motionCompensate(prevRecon.y, w, h, pbx, pby, mv.dx, mv.dy, 8);
          }
        } else {
          var nb = neighbours(reconPlane, pw, ph, pbx, pby);
          pred = intraPredict(isChroma ? 0 : modes[b], nb.top, nb.left, nb.topLeft);
        }
        var cbp = reader.readBits(1);
        var scanned = new Int32Array(64);
        if (cbp) {
          var pos = 0;
          while (pos < 64) {
            var run = runDec.decode(reader);
            if (run === 64) break;
            pos += run;
            if (pos >= 64) throw new Error('coefficient run overflow');
            var cat = catDec.decode(reader);
            var sign = reader.readBits(1);
            var mag = (1 << (cat - 1)) + (cat > 1 ? reader.readBits(cat - 1) : 0);
            scanned[pos] = sign ? -mag : mag;
            pos++;
          }
        }
        var levels = zigzagUnscan(scanned);
        var deq = dequantizeBlock(levels, isChroma ? chromaTable : lumaTable, qp);
        var recRes = idct8(deq);
        var rec = new Float64Array(64);
        for (var i = 0; i < 64; i++) rec[i] = pred[i] + recRes[i];
        writeBlock(reconPlane, pw, pbx, pby, rec);
      }
    }
  }
  if (opts.deblock) recon.y = deblockPlane(recon.y, w, h, qp);
  return {frame:recon, type:payload[0], qp:qp, mvs:mvs};
}

/* ------------------------- sequence format ------------------------- */
/* WBS1 container:
   magic(4) version(1) width(2) height(2) paddedW(2) paddedH(2)
   fps(1) qp(1) gop(1) frameCount(2) quantTableId(2 signed)
   flags(1: bit0 deblock) reserved(1)
   then per frame: type(1) payloadLen(4) crc32(4) payload            */
function encodeSequence(frames, opts) {
  return encodeSequenceWithStats(frames, opts).bytes;
}
function encodeSequenceWithStats(frames, opts) {
  opts = opts || {};
  if (!frames.length) throw new Error('no frames to encode');
  var qp = opts.qp == null ? 28 : opts.qp;
  var gop = opts.gop == null ? 12 : opts.gop;
  var fps = opts.fps || 24;
  var w0 = frames[0].width, h0 = frames[0].height;
  var pw = Math.ceil(w0 / 16) * 16;
  var ph = Math.ceil(h0 / 16) * 16;
  var quantTable = opts.quantTableId != null && opts.quantTableId >= 0
    ? getQuantTable(opts.quantTableId) : (opts.quantTable || JPEG_LUMA);
  var chunks = [];
  var header = new Uint8Array(21);
  header[0] = 0x57; header[1] = 0x42; header[2] = 0x53; header[3] = 0x31;
  header[4] = 1;
  function put16(off, v) { header[off] = (v >> 8) & 255; header[off + 1] = v & 255; }
  put16(5, w0); put16(7, h0); put16(9, pw); put16(11, ph);
  header[13] = fps; header[14] = qp; header[15] = gop;
  put16(16, frames.length);
  var qid = opts.quantTableId == null ? -1 : opts.quantTableId;
  put16(18, qid & 0xFFFF);
  header[20] = opts.deblock ? 1 : 0;
  chunks.push(header);
  var prevRecon = null;
  var stats = [];
  var totalPayload = 0;
  for (var i = 0; i < frames.length; i++) {
    var padded = padFrame(frames[i], pw, ph);
    var keyframe = i === 0 || (gop > 0 && i % gop === 0);
    var enc = encodeFrame(padded, keyframe ? null : prevRecon, {
      qp:qp, searchRange:opts.searchRange, method:opts.method,
      quantTable:quantTable, chromaTable:opts.chromaTable,
      entropy:opts.entropy, presetId:opts.presetId,
      deblock:opts.deblock, forceIntra:keyframe});
    prevRecon = enc.recon;
    var fh = new Uint8Array(9);
    fh[0] = enc.type;
    var len = enc.payload.length;
    fh[1] = (len >>> 24) & 255; fh[2] = (len >>> 16) & 255;
    fh[3] = (len >>> 8) & 255; fh[4] = len & 255;
    var crc = crc32(enc.payload);
    fh[5] = (crc >>> 24) & 255; fh[6] = (crc >>> 16) & 255;
    fh[7] = (crc >>> 8) & 255; fh[8] = crc & 255;
    chunks.push(fh);
    chunks.push(enc.payload);
    totalPayload += len + 9;
    stats.push({index:i, type:enc.type, keyframe:keyframe, bytes:len + 9,
                intraMBs:enc.intraMBs, interMBs:enc.interMBs,
                psnr:psnr(frames[i], cropFrame(enc.recon, w0, h0)),
                mvs:enc.mvs});
  }
  var total = 21 + totalPayload;
  var bytes = new Uint8Array(total);
  var off = 0;
  for (var c = 0; c < chunks.length; c++) {
    bytes.set(chunks[c], off);
    off += chunks[c].length;
  }
  var rawBytes = w0 * h0 * 1.5 * frames.length;
  return {bytes:bytes, stats:stats,
          summary:{frames:frames.length, width:w0, height:h0, qp:qp, gop:gop,
                   fps:fps, encodedBytes:total, rawBytes:rawBytes,
                   ratio:rawBytes / total,
                   bitrateKbps:total * 8 * fps / frames.length / 1000,
                   avgPsnr:stats.reduce(function (a, s) { return a + s.psnr; }, 0) /
                            stats.length}};
}
function decodeSequence(bytes, opts) {
  opts = opts || {};
  if (bytes.length < 21) throw new Error('stream too short');
  if (bytes[0] !== 0x57 || bytes[1] !== 0x42 || bytes[2] !== 0x53 || bytes[3] !== 0x31) {
    throw new Error('bad magic: not a WBS1 stream');
  }
  function get16(off) { return (bytes[off] << 8) | bytes[off + 1]; }
  var version = bytes[4];
  var w0 = get16(5), h0 = get16(7), pw = get16(9), ph = get16(11);
  var fps = bytes[13], qp = bytes[14], gop = bytes[15];
  var frameCount = get16(16);
  var qid = get16(18);
  if (qid >= 0x8000) qid -= 0x10000;
  var deblock = (bytes[20] & 1) === 1;
  var quantTable = qid >= 0 ? getQuantTable(qid) : JPEG_LUMA;
  var off = 21;
  var frames = [];
  var types = [];
  var prevRecon = null;
  for (var i = 0; i < frameCount; i++) {
    if (off + 9 > bytes.length) throw new Error('truncated frame header');
    var type = bytes[off];
    var len = ((bytes[off + 1] << 24) | (bytes[off + 2] << 16) |
               (bytes[off + 3] << 8) | bytes[off + 4]) >>> 0;
    var crc = ((bytes[off + 5] << 24) | (bytes[off + 6] << 16) |
               (bytes[off + 7] << 8) | bytes[off + 8]) >>> 0;
    off += 9;
    if (off + len > bytes.length) throw new Error('truncated frame payload');
    var payload = bytes.subarray(off, off + len);
    if (crc32(payload) !== crc) {
      throw new Error('CRC32 mismatch on frame ' + i + ' (stream corrupted)');
    }
    off += len;
    var dec = decodeFrame(payload, pw, ph, type === 0 ? null : prevRecon,
                          {quantTable:quantTable, deblock:deblock});
    prevRecon = dec.frame;
    frames.push(cropFrame(dec.frame, w0, h0));
    types.push(type);
  }
  return {frames:frames, types:types, width:w0, height:h0, fps:fps,
          qp:qp, gop:gop, version:version, bytesConsumed:off};
}

/* ----------------------------- metrics ----------------------------- */
function mse(a, b) {
  var sum = 0, n = 0;
  var planes = ['y', 'u', 'v'];
  for (var p = 0; p < 3; p++) {
    var pa = a[planes[p]], pb = b[planes[p]];
    var len = Math.min(pa.length, pb.length);
    for (var i = 0; i < len; i++) {
      var d = pa[i] - pb[i];
      sum += d * d;
      n++;
    }
  }
  return n ? sum / n : 0;
}
function psnr(a, b) {
  var m = mse(a, b);
  if (m === 0) return 99;
  return 10 * Math.log10(255 * 255 / m);
}
function mae(a, b) {
  var sum = 0, n = 0;
  for (var i = 0; i < Math.min(a.y.length, b.y.length); i++) {
    sum += Math.abs(a.y[i] - b.y[i]);
    n++;
  }
  return n ? sum / n : 0;
}
function ssimApprox(a, b) {
  /* global-statistics SSIM on luma (single window approximation) */
  var n = Math.min(a.y.length, b.y.length);
  var ma = 0, mb = 0, i;
  for (i = 0; i < n; i++) { ma += a.y[i]; mb += b.y[i]; }
  ma /= n; mb /= n;
  var va = 0, vb = 0, cov = 0;
  for (i = 0; i < n; i++) {
    var da = a.y[i] - ma, db = b.y[i] - mb;
    va += da * da; vb += db * db; cov += da * db;
  }
  va /= n; vb /= n; cov /= n;
  var c1 = 6.5025, c2 = 58.5225;
  return ((2 * ma * mb + c1) * (2 * cov + c2)) /
         ((ma * ma + mb * mb + c1) * (va + vb + c2));
}
function blockiness(frame) {
  var w = frame.width, h = frame.height;
  var boundary = 0, interior = 0, nb = 0, ni = 0;
  for (var y = 0; y < h; y++) {
    for (var x = 1; x < w; x++) {
      var d = Math.abs(frame.y[y * w + x] - frame.y[y * w + x - 1]);
      if (x % 8 === 0) { boundary += d; nb++; }
      else { interior += d; ni++; }
    }
  }
  return (boundary / Math.max(1, nb)) / Math.max(0.001, interior / Math.max(1, ni));
}

/* ---------------------- rate control / RD -------------------------- */
function encodeToTargetBytes(frames, targetBytes, opts) {
  opts = opts || {};
  var lo = 0, hi = 51, best = null;
  for (var iter = 0; iter < 8 && lo <= hi; iter++) {
    var qp = Math.floor((lo + hi) / 2);
    var attempt = encodeSequenceWithStats(frames,
      Object.assign({}, opts, {qp:qp}));
    var size = attempt.bytes.length;
    if (!best || Math.abs(size - targetBytes) < Math.abs(best.bytes.length - targetBytes)) {
      best = attempt;
      best.qp = qp;
    }
    if (size > targetBytes) lo = qp + 1;
    else hi = qp - 1;
  }
  return best;
}
function rdCurve(params, qps, frameCount) {
  var frames = generateSequence(params, frameCount || 8);
  return (qps || [12, 18, 24, 30, 36, 42]).map(function (qp) {
    var enc = encodeSequenceWithStats(frames, {qp:qp, gop:8, searchRange:8});
    return {qp:qp, bytes:enc.bytes.length, psnr:enc.summary.avgPsnr,
            ratio:enc.summary.ratio, bitrateKbps:enc.summary.bitrateKbps};
  });
}
function runRdExperiment(preset) {
  var params = {type:preset.patternType, width:preset.width, height:preset.height,
                seed:1000 + preset.id, speed:1, scale:1, contrast:1,
                hue:(preset.id * 37) % 360, noise:0.02};
  var frames = generateSequence(params, preset.frames);
  var enc = encodeSequenceWithStats(frames, {qp:preset.qp, gop:preset.gop,
                                             searchRange:preset.searchRange});
  var dec = decodeSequence(enc.bytes);
  var ps = dec.frames.map(function (f, i) { return psnr(frames[i], f); });
  return {preset:preset, bytes:enc.bytes.length, ratio:enc.summary.ratio,
          avgPsnr:ps.reduce(function (a, b) { return a + b; }, 0) / ps.length,
          bitrateKbps:enc.summary.bitrateKbps, frames:dec.frames.length};
}
function motionFieldStats(mvs) {
  var mags = [];
  var intra = 0;
  for (var i = 0; i < mvs.length; i++) {
    if (!mvs[i]) { intra++; continue; }
    mags.push(Math.hypot(mvs[i][0], mvs[i][1]));
  }
  var mean = mags.length ? mags.reduce(function (a, b) { return a + b; }, 0) / mags.length : 0;
  var max = mags.length ? Math.max.apply(null, mags) : 0;
  return {vectors:mags.length, intra:intra, meanMagnitude:mean, maxMagnitude:max};
}

var Core = {
  PATTERN_TYPES:PATTERN_TYPES, INTRA_MODES:INTRA_MODES,
  JPEG_LUMA:JPEG_LUMA, JPEG_CHROMA:JPEG_CHROMA, ZIGZAG:ZIGZAG,
  catalog:catalog, catalogStats:catalogStats,
  getPattern:getPattern, searchPatterns:searchPatterns,
  getSequence:getSequence, searchSequences:searchSequences,
  quantTableCount:quantTableCount, getQuantTable:getQuantTable,
  huffPresetCount:huffPresetCount, getHuffmanPreset:getHuffmanPreset,
  searchRdPresets:searchRdPresets,
  rgbToYcbcr:rgbToYcbcr, ycbcrToRgb:ycbcrToRgb,
  rgbaToPlanes:rgbaToPlanes, planesToRgba:planesToRgba,
  cloneFrame:cloneFrame, padFrame:padFrame, cropFrame:cropFrame,
  generateFrame:generateFrame, generateSequence:generateSequence,
  dct8:dct8, idct8:idct8, qpScale:qpScale,
  quantizeBlock:quantizeBlock, dequantizeBlock:dequantizeBlock,
  zigzagScan:zigzagScan, zigzagUnscan:zigzagUnscan,
  rleSymbols:rleSymbols, levelCategory:levelCategory,
  packageMergeLengths:packageMergeLengths, canonicalCodes:canonicalCodes,
  kraftSum:kraftSum, huffmanBuild:huffmanBuild, entropyBits:entropyBits,
  BitWriter:BitWriter, BitReader:BitReader, HuffmanDecoder:HuffmanDecoder,
  crc32:crc32, intraPredict:intraPredict, blockSAD:blockSAD, blockSATD:blockSATD,
  motionEstimate:motionEstimate, halfPelRefine:halfPelRefine,
  motionCompensate:motionCompensate, sampleBilinear:sampleBilinear,
  deblockPlane:deblockPlane,
  encodeFrame:encodeFrame, decodeFrame:decodeFrame,
  encodeSequence:encodeSequence, encodeSequenceWithStats:encodeSequenceWithStats,
  decodeSequence:decodeSequence,
  mse:mse, psnr:psnr, mae:mae, ssimApprox:ssimApprox, blockiness:blockiness,
  encodeToTargetBytes:encodeToTargetBytes, rdCurve:rdCurve,
  runRdExperiment:runRdExperiment, motionFieldStats:motionFieldStats,
  clamp:clamp
};
global.__CODC_CORE__ = Core;
if (typeof window !== 'undefined' && window.SING) {
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.codecCore = Core;
  window.SING.codecCore = Core;
}
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})(typeof globalThis !== 'undefined' ? globalThis : this);
