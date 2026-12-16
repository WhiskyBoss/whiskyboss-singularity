/* WhiskyBoss Singularity #1005 — Codec UI (codc)
   WBS1 block video codec playground: motion estimation, DCT,
   quantization, Huffman entropy coding, own-format roundtrip.
   Copyright (c) WhiskyBoss, All Rights Reserved. */
(function (global) {
'use strict';
var Core = global.__CODC_CORE__;
if (!Core && typeof require !== 'undefined') {
  try { Core = require('./codc-logic.js'); } catch (e) { Core = null; }
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
function statCard(label, value) {
  return '<div class="codc-stat"><div class="sing-stat-value">' + esc(value) +
    '</div><div class="codc-stat-label">' + esc(label) + '</div></div>';
}
var CSS = [
'.codc-wrap{font-family:system-ui,sans-serif;color:inherit;max-width:1080px;margin:0 auto;padding:8px}',
'.codc-wrap h2{margin:4px 0}.codc-sub{opacity:.75;margin:2px 0 12px}',
'.codc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0}',
'.codc-stat{border:1px solid rgba(128,128,128,.35);border-radius:12px;padding:10px}',
'.codc-stat-label{opacity:.7;font-size:12px;margin-top:2px}',
'.codc-panel{border:1px solid rgba(128,128,128,.35);border-radius:14px;padding:14px;margin:12px 0}',
'.codc-wrap input[type=text]{padding:8px;border-radius:8px;box-sizing:border-box}',
'.codc-wrap select{padding:8px;border-radius:8px;max-width:100%}',
'.codc-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0}',
'.codc-row label{font-size:13px;opacity:.85}',
'.codc-btn{padding:9px 18px;border-radius:999px;border:1px solid rgba(128,128,128,.5);cursor:pointer;font-size:15px;background:transparent;color:inherit}',
'.codc-btn.primary{background:#1f6fb7;color:#fff;border-color:#1f6fb7;font-weight:700}',
'.codc-canvases{display:grid;grid-template-columns:1fr 1fr;gap:12px}',
'@media(max-width:640px){.codc-canvases{grid-template-columns:1fr}}',
'.codc-canvases figure{margin:0}.codc-canvases figcaption{font-size:13px;opacity:.8;margin:4px 0}',
'.codc-wrap canvas{width:100%;border-radius:10px;background:#101418;display:block;image-rendering:pixelated}',
'.codc-results{max-height:200px;overflow:auto;font-size:14px;line-height:1.55}',
'.codc-results div{padding:3px 0;border-bottom:1px solid rgba(128,128,128,.18);cursor:pointer}',
'.codc-mono{font-family:monospace}.codc-note{font-size:12px;opacity:.7}',
'.codc-framebar{font-family:monospace;font-size:13px;white-space:pre-wrap;word-break:break-all}'
].join('\n');

function open(el, ctx) {
  if (!Core) { el.innerHTML = '<p>Codec core failed to load.</p>'; return; }
  var stats = Core.catalogStats();
  var typeOptions = Core.PATTERN_TYPES.map(function (t) {
    return '<option value="' + t + '"' + (t === 'circles' ? ' selected' : '') +
      '>' + t + '</option>';
  }).join('');
  el.innerHTML =
    '<style>' + CSS + '</style>' +
    '<div class="codc-wrap">' +
    '<h2>🎞️ Codec — WBS1 Block Video Codec</h2>' +
    '<p class="codc-sub">Motion estimation → DCT → quantization → Huffman, in an ' +
    'own bitstream format with CRC32. Synthetic test patterns 示意模擬 — encoded and ' +
    'decoded live in your browser, no video files.</p>' +
    '<div class="codc-grid">' +
      statCard('test patterns', stats.patterns.toLocaleString()) +
      statCard('motion sequences', stats.sequences.toLocaleString()) +
      statCard('quant tables', stats.quantTables.toLocaleString()) +
      statCard('Huffman presets', stats.huffmanPresets.toLocaleString()) +
      statCard('RD presets', stats.rdPresets.toLocaleString()) +
    '</div>' +
    '<div class="codc-panel">' +
      '<div class="codc-row">' +
        '<label>Pattern <select class="codc-type">' + typeOptions + '</select></label>' +
        '<label>QP <input type="range" class="codc-qp" min="4" max="48" step="1" value="28"> ' +
          '<span class="codc-qp-val">28</span></label>' +
        '<label>GOP <input type="range" class="codc-gop" min="1" max="24" step="1" value="8"> ' +
          '<span class="codc-gop-val">8</span></label>' +
        '<label>Search ±<input type="range" class="codc-range" min="2" max="16" step="1" value="6"> ' +
          '<span class="codc-range-val">6</span></label>' +
        '<label>Method <select class="codc-method">' +
          '<option value="full">full search</option>' +
          '<option value="diamond">diamond</option>' +
          '<option value="three-step">three-step</option></select></label>' +
        '<label><input type="checkbox" class="codc-deblock"> deblock</label>' +
        '<label><input type="checkbox" class="codc-mv" checked> motion vectors</label>' +
      '</div>' +
      '<div class="codc-row">' +
        '<button class="codc-btn primary codc-encode">⚙ Encode + decode roundtrip</button>' +
        '<button class="codc-btn codc-play">▶ Play</button>' +
        '<button class="codc-btn codc-rd">📈 Rate–distortion curve</button>' +
        '<span class="codc-status codc-note"></span>' +
      '</div>' +
      '<div class="codc-canvases">' +
        '<figure><figcaption>Original synthetic frame</figcaption>' +
        '<canvas class="codc-orig" width="256" height="192"></canvas></figure>' +
        '<figure><figcaption>Decoded from WBS1 bitstream</figcaption>' +
        '<canvas class="codc-dec" width="256" height="192"></canvas></figure>' +
      '</div>' +
      '<div class="codc-row">' +
        '<label>Frame <input type="range" class="codc-frame" min="0" max="11" step="1" value="0"> ' +
        '<span class="codc-frame-val">0</span></label>' +
      '</div>' +
      '<div class="codc-framebar"></div>' +
      '<div class="codc-grid codc-enc-stats"></div>' +
      '<canvas class="codc-rd-canvas" width="960" height="260" style="display:none"></canvas>' +
    '</div>' +
    '<div class="codc-panel">' +
      '<h3>🧪 Test-pattern catalog</h3>' +
      '<div class="codc-row"><input type="text" class="codc-pat-q" size="36" ' +
      'placeholder="Search patterns, e.g. plasma / amber / rings">' +
      '<button class="codc-btn codc-pat-btn">Search</button></div>' +
      '<div class="codc-results codc-pat-results"></div>' +
      '<p class="codc-note">Click a pattern to load its exact generator parameters and re-encode.</p>' +
    '</div>' +
    '<div class="codc-panel">' +
      '<h3>🔬 Inside one 8×8 block</h3>' +
      '<div class="codc-row"><button class="codc-btn codc-block-btn">Analyze center block</button></div>' +
      '<div class="codc-block-info codc-mono" style="font-size:13px;line-height:1.6"></div>' +
    '</div>' +
    '</div>';

  function q(sel) { return el.querySelector(sel); }
  var W = 112, H = 80, FRAMES = 12;
  var currentParams = {type:'circles', width:W, height:H, seed:7, speed:1,
                       scale:1, contrast:1, hue:205, noise:0.01};
  var originals = [];
  var decoded = [];
  var encStats = [];
  var timer = null;
  function drawFrame(canvas, frame, mvs) {
    var g = canvas.getContext && canvas.getContext('2d');
    if (!g) return;
    var off = document.createElement('canvas');
    off.width = frame.width; off.height = frame.height;
    var og = off.getContext && off.getContext('2d');
    if (!og || !og.createImageData) return;
    var img = og.createImageData(frame.width, frame.height);
    img.data.set(Core.planesToRgba(frame));
    og.putImageData(img, 0, 0);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(off, 0, 0, canvas.width, canvas.height);
    if (mvs && q('.codc-mv').checked) {
      var sx = canvas.width / frame.width;
      var sy = canvas.height / frame.height;
      g.strokeStyle = 'rgba(55,224,230,.85)';
      g.fillStyle = 'rgba(55,224,230,.9)';
      g.lineWidth = 1.2;
      var mbW = frame.width / 16;
      for (var i = 0; i < mvs.length; i++) {
        if (!mvs[i]) continue;
        var mbx = i % mbW, mby = Math.floor(i / mbW);
        var cx = (mbx * 16 + 8) * sx, cy = (mby * 16 + 8) * sy;
        var tx = cx + mvs[i][0] * sx, ty = cy + mvs[i][1] * sy;
        g.beginPath(); g.moveTo(cx, cy); g.lineTo(tx, ty); g.stroke();
        g.fillRect(tx - 1.5, ty - 1.5, 3, 3);
      }
    }
  }
  function showFrame(i) {
    if (!originals.length) return;
    i = Math.max(0, Math.min(originals.length - 1, i));
    q('.codc-frame').value = i;
    q('.codc-frame-val').textContent = i;
    drawFrame(q('.codc-orig'), originals[i], null);
    var st = encStats[i];
    drawFrame(q('.codc-dec'), decoded[i], st ? st.mvs : null);
    if (st) {
      var mvStats = Core.motionFieldStats(st.mvs);
      q('.codc-framebar').textContent =
        'frame ' + i + ' · ' + (st.keyframe ? 'KEY (intra)' : 'inter') +
        ' · ' + st.bytes + ' bytes · PSNR ' + st.psnr.toFixed(2) + ' dB' +
        ' · intra MBs ' + st.intraMBs + ' / inter MBs ' + st.interMBs +
        ' · mean |MV| ' + mvStats.meanMagnitude.toFixed(2) + ' pel';
    }
  }
  function encode() {
    var qp = parseInt(q('.codc-qp').value, 10);
    var gop = parseInt(q('.codc-gop').value, 10);
    var range = parseInt(q('.codc-range').value, 10);
    q('.codc-status').textContent = 'Encoding ' + FRAMES + ' frames…';
    originals = Core.generateSequence(currentParams, FRAMES);
    var t0 = Date.now();
    var enc = Core.encodeSequenceWithStats(originals, {
      qp:qp, gop:gop, searchRange:range, method:q('.codc-method').value,
      deblock:q('.codc-deblock').checked, fps:24});
    var dec = Core.decodeSequence(enc.bytes);
    var ms = Date.now() - t0;
    decoded = dec.frames;
    encStats = enc.stats;
    var s = enc.summary;
    q('.codc-enc-stats').innerHTML =
      statCard('encoded size', s.encodedBytes.toLocaleString() + ' B') +
      statCard('compression', s.ratio.toFixed(2) + '×') +
      statCard('avg PSNR', s.avgPsnr.toFixed(2) + ' dB') +
      statCard('bitrate @24fps', Math.round(s.bitrateKbps) + ' kbps') +
      statCard('SSIM (frame 0)', Core.ssimApprox(originals[0], decoded[0]).toFixed(4)) +
      statCard('roundtrip time', ms + ' ms');
    q('.codc-status').textContent = 'WBS1 roundtrip OK · ' + dec.frames.length +
      ' frames decoded · CRC32 verified per frame.';
    showFrame(parseInt(q('.codc-frame').value, 10) || 0);
  }
  function bindRange(sel, valSel) {
    q(sel).addEventListener('input', function () {
      q(valSel).textContent = q(sel).value;
    });
  }
  bindRange('.codc-qp', '.codc-qp-val');
  bindRange('.codc-gop', '.codc-gop-val');
  bindRange('.codc-range', '.codc-range-val');
  q('.codc-type').addEventListener('change', function () {
    currentParams.type = q('.codc-type').value;
    currentParams.seed = 7 + Core.PATTERN_TYPES.indexOf(currentParams.type) * 13;
    encode();
  });
  q('.codc-encode').addEventListener('click', encode);
  q('.codc-frame').addEventListener('input', function () {
    showFrame(parseInt(q('.codc-frame').value, 10));
  });
  q('.codc-mv').addEventListener('change', function () {
    showFrame(parseInt(q('.codc-frame').value, 10));
  });
  q('.codc-play').addEventListener('click', function () {
    if (timer) {
      clearInterval(timer); timer = null;
      q('.codc-play').textContent = '▶ Play';
      return;
    }
    q('.codc-play').textContent = '⏸ Pause';
    var i = parseInt(q('.codc-frame').value, 10) || 0;
    timer = setInterval(function () {
      i = (i + 1) % FRAMES;
      showFrame(i);
    }, 140);
  });
  q('.codc-rd').addEventListener('click', function () {
    var curve = Core.rdCurve(currentParams, [8, 14, 20, 26, 32, 38, 44], 8);
    var cv = q('.codc-rd-canvas');
    cv.style.display = 'block';
    var g = cv.getContext && cv.getContext('2d');
    if (!g) return;
    g.fillStyle = '#101418'; g.fillRect(0, 0, cv.width, cv.height);
    var maxB = Math.max.apply(null, curve.map(function (r) { return r.bytes; }));
    var minP = Math.min.apply(null, curve.map(function (r) { return r.psnr; })) - 2;
    var maxP = Math.max.apply(null, curve.map(function (r) { return r.psnr; })) + 2;
    g.strokeStyle = 'rgba(255,255,255,.3)';
    g.strokeRect(60, 20, cv.width - 90, cv.height - 70);
    g.strokeStyle = '#37e0e6'; g.lineWidth = 2.4; g.beginPath();
    curve.forEach(function (r, i) {
      var x = 60 + (r.bytes / maxB) * (cv.width - 90);
      var y = 20 + (1 - (r.psnr - minP) / (maxP - minP)) * (cv.height - 70);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.stroke();
    g.fillStyle = '#e8b34b'; g.font = '13px monospace';
    curve.forEach(function (r) {
      var x = 60 + (r.bytes / maxB) * (cv.width - 90);
      var y = 20 + (1 - (r.psnr - minP) / (maxP - minP)) * (cv.height - 70);
      g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
      g.fillText('QP' + r.qp + ' ' + r.psnr.toFixed(1) + 'dB', x - 26, y - 10);
    });
    g.fillStyle = 'rgba(255,255,255,.85)';
    g.fillText('bytes →', cv.width - 110, cv.height - 18);
    g.fillText('PSNR dB', 8, 30);
  });
  function patternSearch() {
    var query = q('.codc-pat-q').value.trim();
    var results = Core.searchPatterns(query, 24);
    q('.codc-pat-results').innerHTML = results.length ? results.map(function (p) {
      return '<div data-id="' + p.id + '"><b>#' + p.id + ' ' + esc(p.name) + '</b> · ' +
        esc(p.type) + ' · ' + p.width + '×' + p.height + ' · seed ' + p.seed +
        ' · speed ' + p.speed + ' · hue ' + p.hue + '</div>';
    }).join('') : '<div>No patterns match.</div>';
    Array.prototype.forEach.call(
      q('.codc-pat-results').querySelectorAll('div[data-id]'), function (div) {
        div.addEventListener('click', function () {
          var p = Core.getPattern(parseInt(div.getAttribute('data-id'), 10));
          if (!p) return;
          currentParams = {type:p.type, width:W, height:H, seed:p.seed,
                           speed:p.speed, scale:p.scale, contrast:p.contrast,
                           hue:p.hue, noise:p.noise};
          q('.codc-type').value = p.type;
          q('.codc-status').textContent = 'Loaded pattern #' + p.id + ' ' + p.name;
          encode();
        });
      });
  }
  q('.codc-pat-btn').addEventListener('click', patternSearch);
  q('.codc-pat-q').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') patternSearch();
  });
  q('.codc-block-btn').addEventListener('click', function () {
    if (!originals.length) encode();
    var frame = originals[0];
    var bx = Math.floor(frame.width / 2 / 8) * 8;
    var by = Math.floor(frame.height / 2 / 8) * 8;
    var block = new Float64Array(64);
    for (var y = 0; y < 8; y++) {
      for (var x = 0; x < 8; x++) block[y * 8 + x] = frame.y[(by + y) * frame.width + bx + x] - 128;
    }
    var coeffs = Core.dct8(block);
    var qp = parseInt(q('.codc-qp').value, 10);
    var levels = Core.quantizeBlock(coeffs, Core.JPEG_LUMA, qp);
    var symbols = Core.rleSymbols(Core.zigzagScan(levels));
    function grid(vals, fmt) {
      var rows = [];
      for (var r = 0; r < 8; r++) {
        var cells = [];
        for (var c = 0; c < 8; c++) cells.push(fmt(vals[r * 8 + c]));
        rows.push(cells.join(' '));
      }
      return rows.join('<br>');
    }
    q('.codc-block-info').innerHTML =
      'DCT coefficients (level-shifted block @ ' + bx + ',' + by + '):<br>' +
      grid(coeffs, function (v) { return String(Math.round(v)).padStart(5); }) +
      '<br><br>Quantized levels @ QP ' + qp + ':<br>' +
      grid(levels, function (v) { return String(v).padStart(4); }) +
      '<br><br>Non-zero coefficients: ' +
      levels.reduce(function (a, v) { return a + (v ? 1 : 0); }, 0) + ' / 64' +
      ' · run/category symbols: ' +
      symbols.map(function (s) { return '(' + s.run + ',' + s.level + ')'; }).join(' ');
  });
  encode();
  patternSearch();
  if (ctx && ctx.log) ctx.log('codec engine opened');
  return function destroy() {
    if (timer) { clearInterval(timer); timer = null; }
  };
}

var api = {id:'codec', name:'Codec', icon:'🎞️',
           tagline:'WBS1 block codec — motion, DCT, Huffman roundtrip',
           open:open, core:Core};
if (typeof window !== 'undefined' && window.SING && window.SING.registerEngine) {
  window.SING.registerEngine(api);
}
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
