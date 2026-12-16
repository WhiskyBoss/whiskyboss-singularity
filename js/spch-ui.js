/* WhiskyBoss Singularity #1005 — Speech UI (spch)
   Formant TTS front-end: text -> phonemes -> prosody -> WebAudio.
   Copyright (c) WhiskyBoss, All Rights Reserved. */
(function (global) {
'use strict';
var Core = global.__SPCH_CORE__;
if (!Core && typeof require !== 'undefined') {
  try { Core = require('./spch-logic.js'); } catch (e) { Core = null; }
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
function statCard(label, value) {
  return '<div class="spch-stat"><div class="sing-stat-value">' + esc(value) +
    '</div><div class="spch-stat-label">' + esc(label) + '</div></div>';
}
var CSS = [
'.spch-wrap{font-family:system-ui,sans-serif;color:inherit;max-width:1080px;margin:0 auto;padding:8px}',
'.spch-wrap h2{margin:4px 0}.spch-sub{opacity:.75;margin:2px 0 12px}',
'.spch-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0}',
'.spch-stat{border:1px solid rgba(128,128,128,.35);border-radius:12px;padding:10px}',
'.spch-stat-label{opacity:.7;font-size:12px;margin-top:2px}',
'.spch-panel{border:1px solid rgba(128,128,128,.35);border-radius:14px;padding:14px;margin:12px 0}',
'.spch-wrap textarea{width:100%;min-height:74px;border-radius:10px;padding:10px;font-size:16px;box-sizing:border-box}',
'.spch-wrap input[type=text]{padding:8px;border-radius:8px;box-sizing:border-box}',
'.spch-wrap select{padding:8px;border-radius:8px;max-width:100%}',
'.spch-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0}',
'.spch-row label{font-size:13px;opacity:.85}',
'.spch-btn{padding:9px 18px;border-radius:999px;border:1px solid rgba(128,128,128,.5);cursor:pointer;font-size:15px;background:transparent;color:inherit}',
'.spch-btn.primary{background:#b7791f;color:#fff;border-color:#b7791f;font-weight:700}',
'.spch-chips{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0}',
'.spch-chip{border:1px solid rgba(128,128,128,.4);border-radius:8px;padding:3px 8px;font-size:13px;font-family:monospace}',
'.spch-chip.stressed{background:rgba(183,121,31,.25);font-weight:700}',
'.spch-chip.pause{opacity:.45}',
'.spch-wrap canvas{width:100%;border-radius:10px;background:#101418;display:block}',
'.spch-results{max-height:220px;overflow:auto;font-size:14px;line-height:1.55}',
'.spch-results div{padding:3px 0;border-bottom:1px solid rgba(128,128,128,.18)}',
'.spch-mono{font-family:monospace}.spch-note{font-size:12px;opacity:.7}'
].join('\n');

function open(el, ctx) {
  if (!Core) { el.innerHTML = '<p>Speech core failed to load.</p>'; return; }
  var stats = Core.dictionaryStats();
  var voiceOptions = Core.BUILTIN_VOICES.map(function (v, i) {
    return '<option value="b:' + i + '">' + esc(v.name) + ' (' + v.baseF0 + ' Hz)</option>';
  }).join('');
  var catalogVoices = Core.voiceSearch('', 40).map(function (v, i) {
    return '<option value="c:' + i + '">' + esc(v.name) + ' (' + v.baseF0 + ' Hz)</option>';
  }).join('');
  var emotionOptions = Object.keys(Core.EMOTIONS).map(function (e) {
    return '<option value="' + e + '">' + e + '</option>';
  }).join('');
  el.innerHTML =
    '<style>' + CSS + '</style>' +
    '<div class="spch-wrap">' +
    '<h2>🗣️ Speech — Formant TTS</h2>' +
    '<p class="spch-sub">A voice built from mathematics: phonemes → prosody → ' +
    'Klatt cascade resonators. Synthetic speech 模擬示意 — not a recording, no audio files.</p>' +
    '<div class="spch-grid">' +
      statCard('dictionary entries', stats.entries.toLocaleString()) +
      statCard('example sentences', stats.sentences.toLocaleString()) +
      statCard('catalog voices', stats.voices.toLocaleString()) +
      statCard('diphone transitions', stats.diphones.toLocaleString()) +
      statCard('phonemes', Core.PHONEME_LIST.length) +
    '</div>' +
    '<div class="spch-panel">' +
      '<textarea class="spch-text">Hello world. Welcome to WhiskyBoss Singularity, ' +
      'where a voice is synthesized from formants, pitch contours and pure math.</textarea>' +
      '<div class="spch-row">' +
        '<label>Voice <select class="spch-voice">' + voiceOptions + catalogVoices + '</select></label>' +
        '<label>Emotion <select class="spch-emotion">' + emotionOptions + '</select></label>' +
        '<label>Rate <input type="range" class="spch-rate" min="0.5" max="1.8" step="0.05" value="1"></label>' +
        '<label>Pitch <input type="range" class="spch-pitch" min="0.6" max="1.7" step="0.05" value="1"></label>' +
      '</div>' +
      '<div class="spch-row">' +
        '<button class="spch-btn primary spch-speak">▶ Speak</button>' +
        '<button class="spch-btn spch-stop">■ Stop</button>' +
        '<button class="spch-btn spch-random">🎲 Random sentence</button>' +
        '<button class="spch-btn spch-wav">⬇ Download WAV</button>' +
        '<span class="spch-status spch-note"></span>' +
      '</div>' +
      '<div class="spch-chips"></div>' +
      '<canvas class="spch-wave" width="960" height="130"></canvas>' +
      '<p class="spch-note">Waveform (top) and spectrogram with F1/F2 formant tracks (bottom). ' +
      'Bright bands are resonances of the vocal tract model.</p>' +
      '<canvas class="spch-spec" width="960" height="240"></canvas>' +
      '<div class="spch-grid spch-render-stats"></div>' +
    '</div>' +
    '<div class="spch-panel">' +
      '<h3>📖 Phoneme dictionary</h3>' +
      '<div class="spch-row"><input type="text" class="spch-dict-q" ' +
      'placeholder="Search word or meaning, e.g. chron / time / whisky" size="38">' +
      '<button class="spch-btn spch-dict-btn">Search</button></div>' +
      '<div class="spch-results spch-dict-results"></div>' +
    '</div>' +
    '<div class="spch-panel">' +
      '<h3>🎙️ Vowel formant explorer</h3>' +
      '<p class="spch-note">Each vowel is three resonances. Click to hear the steady-state vowel ' +
      'and see its spectral peaks.</p><div class="spch-row spch-vowels"></div>' +
      '<div class="spch-vowel-info spch-mono"></div>' +
    '</div>' +
    '</div>';

  function q(sel) { return el.querySelector(sel); }
  var audioCtx = null;
  var currentSource = null;
  var lastRender = null;
  function selectedVoice() {
    var v = q('.spch-voice').value;
    var idx = parseInt(v.slice(2), 10);
    if (v[0] === 'b') return Core.BUILTIN_VOICES[idx];
    return Core.voiceSearch('', 40)[idx] || Core.BUILTIN_VOICES[1];
  }
  function renderOpts() {
    var voice = selectedVoice();
    return {voice:voice, emotion:q('.spch-emotion').value,
            rate:parseFloat(q('.spch-rate').value),
            pitch:voice.baseF0 * parseFloat(q('.spch-pitch').value),
            sampleRate:22050};
  }
  function drawWave(samples) {
    var cv = q('.spch-wave');
    var g = cv.getContext && cv.getContext('2d');
    if (!g) return;
    g.fillStyle = '#101418'; g.fillRect(0, 0, cv.width, cv.height);
    g.strokeStyle = 'rgba(255,255,255,.25)';
    g.beginPath(); g.moveTo(0, cv.height / 2); g.lineTo(cv.width, cv.height / 2); g.stroke();
    var peaks = Core.waveformPeaks(samples, cv.width);
    g.strokeStyle = '#e8b34b';
    g.beginPath();
    for (var x = 0; x < peaks.length; x++) {
      var mid = cv.height / 2;
      g.moveTo(x, mid + peaks[x].min * mid * 0.92);
      g.lineTo(x, mid + peaks[x].max * mid * 0.92);
    }
    g.stroke();
  }
  function drawSpectrogram(render) {
    var cv = q('.spch-spec');
    var g = cv.getContext && cv.getContext('2d');
    if (!g) return;
    var spec = Core.spectrogram(render.samples, render.sampleRate,
                                {fftSize:512, hop:256});
    g.fillStyle = '#101418'; g.fillRect(0, 0, cv.width, cv.height);
    var cols = spec.columns.length;
    var maxBin = Math.floor(4200 / spec.binHz);
    var cw = cv.width / Math.max(1, cols);
    for (var x = 0; x < cols; x++) {
      for (var b = 0; b < maxBin; b++) {
        var v = Math.min(1, spec.columns[x][b] / 4.2);
        if (v < 0.06) continue;
        var y = cv.height - (b / maxBin) * cv.height;
        g.fillStyle = 'rgba(' + Math.round(60 + 195 * v) + ',' +
          Math.round(40 + 140 * v) + ',' + Math.round(120 - 80 * v) + ',' +
          (0.25 + 0.75 * v) + ')';
        g.fillRect(x * cw, y - cv.height / maxBin, Math.ceil(cw), cv.height / maxBin + 1);
      }
    }
    /* formant tracks F1 (cyan) and F2 (lime) from the frame plan */
    var frames = render.frames;
    [['f1', '#37e0e6'], ['f2', '#9be15d']].forEach(function (pair) {
      g.strokeStyle = pair[1];
      g.lineWidth = 1.6;
      g.beginPath();
      for (var i = 0; i < frames.length; i++) {
        var fx = i / frames.length * cv.width;
        var fy = cv.height - (frames[i][pair[0]] / 4200) * cv.height;
        if (i === 0) g.moveTo(fx, fy); else g.lineTo(fx, fy);
      }
      g.stroke();
    });
    g.fillStyle = 'rgba(255,255,255,.8)';
    g.font = '12px monospace';
    g.fillText('4.2kHz', 6, 14);
    g.fillText('F1', cv.width - 52, 14);
    g.fillStyle = '#37e0e6'; g.fillRect(cv.width - 34, 6, 10, 3);
    g.fillStyle = 'rgba(255,255,255,.8)';
    g.fillText('F2', cv.width - 52, 30);
    g.fillStyle = '#9be15d'; g.fillRect(cv.width - 34, 22, 10, 3);
  }
  function analyze() {
    var text = q('.spch-text').value;
    var opts = renderOpts();
    lastRender = Core.renderPCM(text, opts);
    var plan = lastRender.plan;
    var chips = plan.segments.filter(function (s) { return !s.wordGap; })
      .map(function (s) {
        var cls = 'spch-chip' + (s.stressed ? ' stressed' : '') +
                  (s.phoneme === 'SIL' ? ' pause' : '');
        return '<span class="' + cls + '" title="' + esc(s.word) + ' ' +
          Math.round(s.dur) + 'ms ' + Math.round(s.f0) + 'Hz">' +
          esc(s.phoneme) + '</span>';
      }).join('');
    q('.spch-chips').innerHTML = chips;
    drawWave(lastRender.samples);
    drawSpectrogram(lastRender);
    var words = plan.words.filter(function (w) { return !w.punct; });
    var fromDict = words.filter(function (w) { return w.source === 'dictionary'; }).length;
    q('.spch-render-stats').innerHTML =
      statCard('duration', lastRender.duration.toFixed(2) + ' s') +
      statCard('words', words.length) +
      statCard('dictionary hits', fromDict + ' / ' + words.length) +
      statCard('base F0', Math.round(plan.baseF0) + ' Hz') +
      statCard('RMS level', Core.rms(lastRender.samples).toFixed(3)) +
      statCard('sample rate', lastRender.sampleRate + ' Hz');
    return lastRender;
  }
  function playSamples(samples, sampleRate) {
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) { q('.spch-status').textContent = 'WebAudio not available in this browser.'; return; }
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    stop();
    var buffer = audioCtx.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);
    currentSource = audioCtx.createBufferSource();
    currentSource.buffer = buffer;
    currentSource.connect(audioCtx.destination);
    currentSource.start();
    q('.spch-status').textContent = 'Speaking… (formant synthesis 模擬)';
  }
  function stop() {
    if (currentSource) {
      try { currentSource.stop(); } catch (e) { /* already stopped */ }
      currentSource = null;
    }
  }
  q('.spch-speak').addEventListener('click', function () {
    var r = analyze();
    playSamples(r.samples, r.sampleRate);
  });
  q('.spch-stop').addEventListener('click', function () {
    stop();
    q('.spch-status').textContent = 'Stopped.';
  });
  q('.spch-random').addEventListener('click', function () {
    var s = Core.randomSentence(Date.now() % 100000);
    if (s) {
      q('.spch-text').value = s.text;
      analyze();
    }
  });
  q('.spch-wav').addEventListener('click', function () {
    var r = lastRender || analyze();
    var wav = Core.encodeWAV(r.samples, r.sampleRate);
    var blob = new Blob([wav], {type:'audio/wav'});
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'whiskyboss-speech.wav';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  });
  ['.spch-voice', '.spch-emotion', '.spch-rate', '.spch-pitch'].forEach(function (sel) {
    q(sel).addEventListener('change', analyze);
  });
  q('.spch-text').addEventListener('change', analyze);
  function dictSearch() {
    var query = q('.spch-dict-q').value.trim();
    var results = Core.dictionarySearch(query, 30);
    if (!results.length) {
      var w = Core.transcribeWord(query.toLowerCase());
      q('.spch-dict-results').innerHTML = '<div>No catalog entry for “' + esc(query) +
        '”. G2P fallback: <span class="spch-mono">' + esc(w.phonemes.join(' ')) + '</span></div>';
      return;
    }
    q('.spch-dict-results').innerHTML = results.map(function (r) {
      return '<div><b>' + esc(r.word) + '</b> <span class="spch-mono">/' +
        esc(r.phonemes.join(' ')) + '/</span> · ' + esc(r.pos) + ' · ' +
        r.syllables + ' syll · stress ' + (r.stress + 1) +
        (r.gloss ? ' · ' + esc(r.gloss) : '') + '</div>';
    }).join('');
  }
  q('.spch-dict-btn').addEventListener('click', dictSearch);
  q('.spch-dict-q').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') dictSearch();
  });
  var vowelHost = q('.spch-vowels');
  Core.VOWELS.forEach(function (v) {
    var info = Core.PHONEMES[v];
    var btn = document.createElement('button');
    btn.className = 'spch-btn';
    btn.textContent = v + ' · ' + info.f[0] + '/' + info.f[1];
    btn.addEventListener('click', function () {
      var r = Core.renderVowel(v, {voice:selectedVoice(), dur:650});
      playSamples(r.samples, r.sampleRate);
      drawWave(r.samples);
      var peaks = Core.spectralPeaks(r.samples, r.sampleRate, 6)
        .map(function (p) { return Math.round(p.freq) + 'Hz'; }).join(', ');
      q('.spch-vowel-info').textContent = v + ' targets F1/F2/F3 = ' +
        info.f.join(' / ') + ' Hz · measured peaks: ' + peaks;
    });
    vowelHost.appendChild(btn);
  });
  analyze();
  if (ctx && ctx.log) ctx.log('speech engine opened');
  return function destroy() {
    stop();
    if (audioCtx) { audioCtx.close(); audioCtx = null; }
  };
}

var api = {id:'speech', name:'Speech', icon:'🗣️',
           tagline:'Formant TTS from math — phonemes, prosody, resonators',
           open:open, core:Core};
if (typeof window !== 'undefined' && window.SING && window.SING.registerEngine) {
  window.SING.registerEngine(api);
}
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
