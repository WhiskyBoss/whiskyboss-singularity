/* WhiskyBoss Singularity #1005 — Protein engine UI (prot)
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Simulated / 示意模擬 coarse-grained folding; not a structure prediction. */
(function () {
'use strict';
function core() {
  if (typeof window !== 'undefined' && window.SING && window.SING.engines) {
    return window.SING.engines.protCore;
  }
  return null;
}
function esc(s) {
  if (typeof window !== 'undefined' && window.SING && window.SING.util && window.SING.util.esc) {
    return window.SING.util.esc(String(s));
  }
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmt(n, digits) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return Number(n).toFixed(digits === undefined ? 2 : digits);
}
var DEFAULT_SEQ = 'MKTAYIAKQRQISFVKSHFSRQDILDLWIYHTQGYFPLIVLIVLIVKSHFSRQDILDLWIYH';

function open(el, ctx) {
  var C = core();
  if (!C) { el.innerHTML = '<p>Protein core not loaded.</p>'; return function () {}; }
  var counts = C.catalogCounts();
  var state = {
    seq: DEFAULT_SEQ, coords: null, reference: null, rotX: 0.6, rotY: 0.8,
    dragging: false, lastX: 0, lastY: 0, raf: 0, trace: [], colorMode: 'hydro',
    entry: null, destroyed: false
  };
  el.innerHTML =
    '<div class="sing-engine prot-engine">' +
    '<h2>🧬 Protein Folding Lab</h2>' +
    '<p class="sing-note">Simulated 示意模擬 — coarse-grained Cα energy model, simulated ' +
    'annealing + Langevin MD. Catalog sequences are synthetic 示意, not UniProt records.</p>' +
    '<div class="sing-stats" id="prot-stats"></div>' +
    '<div class="sing-grid">' +
      '<section class="sing-panel">' +
        '<h3>Sequence</h3>' +
        '<textarea id="prot-seq" rows="4" spellcheck="false">' + esc(state.seq) + '</textarea>' +
        '<div class="sing-row">' +
          '<button id="prot-analyse">Analyse</button>' +
          '<button id="prot-random">🎲 Catalog sequence</button>' +
          '<select id="prot-init"><option value="coil">random coil</option>' +
          '<option value="globule">globule</option><option value="helix">helix</option>' +
          '<option value="extended">extended</option><option value="sheet">sheet</option></select>' +
        '</div>' +
        '<div class="sing-row">' +
          '<label>Anneal steps <input id="prot-steps" type="number" value="6000" min="200" max="60000" step="200"></label>' +
          '<button id="prot-anneal">🔥 Simulated annealing</button>' +
        '</div>' +
        '<div class="sing-row">' +
          '<button id="prot-md">▶ Langevin MD</button>' +
          '<button id="prot-min">Minimise</button>' +
          '<button id="prot-replica">Parallel tempering</button>' +
          '<button id="prot-ref">Set reference (RMSD)</button>' +
        '</div>' +
        '<div class="sing-row">' +
          '<label>Colour <select id="prot-color"><option value="hydro">hydropathy</option>' +
          '<option value="ss">secondary</option><option value="charge">charge</option>' +
          '<option value="sasa">burial</option></select></label>' +
          '<span id="prot-status" class="sing-note"></span>' +
        '</div>' +
        '<canvas id="prot-canvas" width="640" height="440" style="width:100%;max-width:640px;background:#0b1020;border-radius:8px;touch-action:none"></canvas>' +
        '<p class="sing-note">Drag to rotate. Beads = Cα atoms; lines = backbone + contacts &lt; 8 Å.</p>' +
        '<canvas id="prot-trace" width="640" height="150" style="width:100%;max-width:640px;background:#111827;border-radius:8px"></canvas>' +
      '</section>' +
      '<section class="sing-panel">' +
        '<h3>Analysis</h3><div id="prot-analysis"></div>' +
        '<h3>Mutation explorer</h3>' +
        '<div class="sing-row"><label>Position <input id="prot-mut-pos" type="number" value="10" min="1"></label>' +
        '<label>To <select id="prot-mut-to">' +
          C.AA.map(function (a) { return '<option' + (a === 'A' ? ' selected' : '') + '>' + a + '</option>'; }).join('') +
        '</select></label><button id="prot-mut-run">Score mutation</button></div>' +
        '<div id="prot-mut-out"></div>' +
        '<h3>Alignment vs catalog neighbour</h3>' +
        '<div class="sing-row"><button id="prot-align">Find neighbours + align best</button></div>' +
        '<pre id="prot-align-out" style="overflow:auto"></pre>' +
      '</section>' +
    '</div>' +
    '<section class="sing-panel"><h3>Catalog search 示意</h3>' +
      '<div class="sing-row">' +
        '<select id="prot-cat-kind"><option value="sequences">sequences (' + counts.sequences + ')</option>' +
        '<option value="motifs">motifs (' + (counts.motifs3 + counts.motifs4) + ')</option>' +
        '<option value="mutations">mutations (' + counts.mutations + ')</option>' +
        '<option value="domains">domains (' + counts.domains + ')</option>' +
        '<option value="mods">residue mods (' + counts.residueMods + ')</option></select>' +
        '<input id="prot-cat-q" type="search" placeholder="search name / family / motif…">' +
        '<button id="prot-cat-go">Search</button>' +
      '</div><div id="prot-cat-out" style="overflow:auto;max-height:420px"></div>' +
    '</section></div>';

  function $(id) { return el.querySelector('#' + id); }
  function statCard(label, value, sub) {
    return '<div class="sing-stat"><div class="sing-stat-label">' + esc(label) + '</div>' +
      '<div class="sing-stat-value">' + esc(value) + '</div>' +
      (sub ? '<div class="sing-stat-sub">' + esc(sub) + '</div>' : '') + '</div>';
  }
  function renderStats(extra) {
    var a = C.analyse(state.seq);
    var energy = state.coords ? C.totalEnergy(state.seq, state.coords) : null;
    var rg = state.coords ? C.radiusOfGyration(state.coords) : null;
    var rmsd = (state.coords && state.reference && state.reference.length === state.coords.length)
      ? C.kabschRmsd(state.coords, state.reference) : null;
    $('prot-stats').innerHTML =
      statCard('Length', a.length + ' aa', state.entry ? state.entry.name : 'custom sequence') +
      statCard('MW', fmt(a.mw / 1000, 2) + ' kDa', 'pI ' + fmt(a.pI)) +
      statCard('GRAVY', fmt(a.gravy), 'charge@7 ' + fmt(a.charge7, 1)) +
      statCard('Energy 示意', energy === null ? '—' : fmt(energy, 1), 'coarse-grained units') +
      statCard('Rg', rg === null ? '—' : fmt(rg, 2) + ' Å', 'end-to-end ' +
        (state.coords ? fmt(C.endToEnd(state.coords), 1) + ' Å' : '—')) +
      statCard('RMSD vs ref', rmsd === null ? '—' : fmt(rmsd, 2) + ' Å',
        rmsd === null ? 'set a reference first' : 'TM-score ' + fmt(C.tmScore(state.coords, state.reference), 3)) +
      statCard('Catalog', counts.sequences + ' seq', counts.motifs3 + counts.motifs4 + ' motifs') +
      (extra || '');
  }
  function renderAnalysis() {
    var a = C.analyse(state.seq);
    var comp = C.AA.map(function (aa) {
      var pct = a.composition.frac[aa] * 100;
      return '<div class="sing-row"><span style="width:2em">' + aa + '</span>' +
        '<span style="display:inline-block;height:10px;background:#38bdf8;width:' +
        Math.round(pct * 6) + 'px"></span><span>' + fmt(pct, 1) + '%</span></div>';
    }).join('');
    var ss = a.secondary.split('').map(function (ch) {
      var color = ch === 'H' ? '#f472b6' : (ch === 'E' ? '#facc15' : '#94a3b8');
      return '<span style="color:' + color + '">' + ch + '</span>';
    }).join('');
    var comp2 = state.coords ? C.energyComponents(state.seq, state.coords) : null;
    $('prot-analysis').innerHTML =
      '<p>Secondary (Chou-Fasman 示意): helix ' + fmt(a.secondaryFractions.helix * 100, 0) +
      '% · sheet ' + fmt(a.secondaryFractions.sheet * 100, 0) + '% · coil ' +
      fmt(a.secondaryFractions.coil * 100, 0) + '%</p>' +
      '<p style="font-family:monospace;word-break:break-all">' + esc(state.seq) + '<br>' + ss + '</p>' +
      '<ul>' +
      '<li>Aromaticity ' + fmt(a.aromaticity, 3) + ' · aliphatic index ' + fmt(a.aliphatic, 1) +
      ' · instability ' + fmt(a.instability, 1) + (a.instability > 40 ? ' (unstable)' : ' (stable)') + '</li>' +
      '<li>Extinction ε280 ' + a.extinction + ' M⁻¹cm⁻¹ · disorder mean ' + fmt(a.disorderMean, 2) +
      ' · coiled-coil ' + fmt(a.coiledCoil, 2) + ' · signal peptide ' + fmt(a.signalPeptide, 2) + '</li>' +
      '<li>TM segments: ' + (a.tmSegments.length
        ? a.tmSegments.map(function (s) { return (s.start + 1) + '–' + (s.end + 1); }).join(', ')
        : 'none') + ' · low-complexity: ' + a.lowComplexity.length + '</li>' +
      (comp2 ? '<li>Energy parts: contact ' + fmt(comp2.contact, 1) + ', LJ ' + fmt(comp2.lj, 1) +
        ', electro ' + fmt(comp2.electro, 1) + ', solvation ' + fmt(comp2.solvation, 1) +
        ', angle ' + fmt(comp2.angle, 1) + ', torsion ' + fmt(comp2.torsion, 1) +
        ', H-bond ' + fmt(comp2.hbond, 1) + '</li>' : '') +
      '</ul><details><summary>Composition</summary>' + comp + '</details>';
  }
  function project(p, centre, scale, w, h) {
    var x = p[0] - centre[0], y = p[1] - centre[1], z = p[2] - centre[2];
    var cy = Math.cos(state.rotY), sy = Math.sin(state.rotY);
    var cx = Math.cos(state.rotX), sx = Math.sin(state.rotX);
    var x1 = x * cy - z * sy, z1 = x * sy + z * cy;
    var y2 = y * cx - z1 * sx, z2 = y * sx + z1 * cx;
    return [w / 2 + x1 * scale, h / 2 - y2 * scale, z2];
  }
  function beadColor(i) {
    var aa = state.seq[i], r = C.RESIDUES[aa];
    if (!r) return '#e2e8f0';
    if (state.colorMode === 'ss') {
      var ss = C.predictSecondary(state.seq)[i];
      return ss === 'H' ? '#f472b6' : (ss === 'E' ? '#facc15' : '#94a3b8');
    }
    if (state.colorMode === 'charge') {
      return r.charge > 0.3 ? '#60a5fa' : (r.charge < -0.3 ? '#f87171' : '#cbd5e1');
    }
    if (state.colorMode === 'sasa' && state.coords) {
      var s = C.sasaProxy(state.seq, state.coords)[i];
      return 'rgb(' + Math.round(56 + 199 * s) + ',' + Math.round(189 - 80 * s) + ',248)';
    }
    var t = C.clamp((r.hydropathy + 4.5) / 9, 0, 1);
    return 'rgb(' + Math.round(56 + 199 * t) + ',' + Math.round(189 - 60 * t) + ',' +
           Math.round(248 - 180 * t) + ')';
  }
  function draw() {
    var canvas = $('prot-canvas');
    if (!canvas || !state.coords) return;
    var g = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    g.clearRect(0, 0, w, h);
    var centre = C.centroid(state.coords);
    var rg = Math.max(C.radiusOfGyration(state.coords), 4);
    var scale = Math.min(w, h) / (rg * 4.4);
    var pts = state.coords.map(function (p) { return project(p, centre, scale, w, h); });
    g.strokeStyle = 'rgba(148,163,184,0.35)';
    g.lineWidth = 1;
    C.contacts(state.coords, 8).forEach(function (c) {
      g.beginPath(); g.moveTo(pts[c.i][0], pts[c.i][1]);
      g.lineTo(pts[c.j][0], pts[c.j][1]); g.stroke();
    });
    g.strokeStyle = '#e2e8f0'; g.lineWidth = 2.5;
    g.beginPath();
    pts.forEach(function (p, i) { if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
    g.stroke();
    var order = pts.map(function (p, i) { return i; })
      .sort(function (a, b) { return pts[a][2] - pts[b][2]; });
    order.forEach(function (i) {
      var radius = 4 + Math.cbrt(C.RESIDUES[state.seq[i]] ? C.RESIDUES[state.seq[i]].volume : 100) / 2.2;
      g.fillStyle = beadColor(i);
      g.beginPath(); g.arc(pts[i][0], pts[i][1], radius, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(15,23,42,0.7)'; g.lineWidth = 1; g.stroke();
    });
    g.fillStyle = '#e2e8f0'; g.font = '14px sans-serif';
    g.fillText('N', pts[0][0] + 8, pts[0][1]);
    g.fillText('C', pts[pts.length - 1][0] + 8, pts[pts.length - 1][1]);
    drawTrace();
  }
  function drawTrace() {
    var canvas = $('prot-trace');
    if (!canvas) return;
    var g = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    g.clearRect(0, 0, w, h);
    if (!state.trace.length) {
      g.fillStyle = '#94a3b8'; g.font = '13px sans-serif';
      g.fillText('Energy trace appears after annealing / MD.', 12, 24);
      return;
    }
    var values = state.trace.map(function (t) { return t.energy; });
    var lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
    if (hi - lo < 1e-9) hi = lo + 1;
    g.strokeStyle = '#38bdf8'; g.lineWidth = 2; g.beginPath();
    values.forEach(function (v, i) {
      var x = 34 + i / Math.max(1, values.length - 1) * (w - 48);
      var y = 12 + (hi - v) / (hi - lo) * (h - 36);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.stroke();
    g.fillStyle = '#e2e8f0'; g.font = '12px sans-serif';
    g.fillText('E ' + fmt(hi, 0), 4, 18);
    g.fillText('E ' + fmt(lo, 0), 4, h - 8);
  }
  function setSeq(seq, entry) {
    var v = C.validateSequence(seq);
    state.seq = v.seq || DEFAULT_SEQ;
    state.entry = entry || null;
    $('prot-seq').value = state.seq;
    state.coords = C.initCoords(state.seq, $('prot-init').value, 42);
    state.trace = [];
    $('prot-status').textContent = v.valid ? '' : 'Invalid residues ignored: ' +
      v.bad.map(function (b) { return b.ch + (b.pos + 1); }).join(' ');
    renderStats(); renderAnalysis(); draw();
    if (ctx && ctx.log) ctx.log('prot sequence ' + state.seq.length + ' aa');
  }
  function busy(label, fn) {
    $('prot-status').textContent = label + '…';
    setTimeout(function () {
      if (state.destroyed) return;
      try { fn(); } catch (err) { $('prot-status').textContent = 'Error: ' + err.message; }
    }, 20);
  }

  $('prot-analyse').addEventListener('click', function () { setSeq($('prot-seq').value, null); });
  $('prot-random').addEventListener('click', function () {
    var entry = C.randomSequence();
    if (entry) setSeq(entry.seq, entry);
  });
  $('prot-init').addEventListener('change', function () { setSeq(state.seq, state.entry); });
  $('prot-color').addEventListener('change', function () {
    state.colorMode = $('prot-color').value; draw();
  });
  $('prot-anneal').addEventListener('click', function () {
    busy('Annealing', function () {
      var steps = C.clamp(parseInt($('prot-steps').value, 10) || 6000, 200, 60000);
      var res = C.anneal(state.seq, { steps: steps, seed: 1234, init: $('prot-init').value });
      state.coords = res.coords; state.trace = res.trace;
      $('prot-status').textContent = 'Annealed E=' + fmt(res.energy, 1) + ' Rg=' + fmt(res.rg, 2) +
        ' Å acceptance ' + fmt(res.acceptance * 100, 0) + '%';
      renderStats(); renderAnalysis(); draw();
    });
  });
  $('prot-md').addEventListener('click', function () {
    busy('Running MD', function () {
      var res = C.runMD(state.seq, {
        steps: 1200, seed: 99, temp: 0.35,
        coords: state.coords || undefined, init: $('prot-init').value
      });
      state.coords = res.coords;
      state.trace = res.series.map(function (s) { return { energy: s.potential }; });
      $('prot-status').textContent = 'MD E=' + fmt(res.energy, 1) + ' Rg=' + fmt(res.rg, 2) +
        ' Å mean RMSF ' + fmt(C.mean(res.rmsf), 2) + ' Å';
      renderStats(); renderAnalysis(); draw();
    });
  });
  $('prot-min').addEventListener('click', function () {
    busy('Minimising', function () {
      var start = state.coords || C.initCoords(state.seq, $('prot-init').value, 42);
      var res = C.minimise(state.seq, start, { iterations: 80 });
      state.coords = res.coords;
      state.trace = res.trace.map(function (t) { return { energy: t.energy }; });
      $('prot-status').textContent = 'Minimised E=' + fmt(res.energy, 1);
      renderStats(); renderAnalysis(); draw();
    });
  });
  $('prot-replica').addEventListener('click', function () {
    busy('Parallel tempering', function () {
      var res = C.replicaExchange(state.seq, { rounds: 8, stepsPerRound: 300, seed: 5 });
      state.coords = res.best.coords;
      state.trace = res.history.map(function (row) { return { energy: Math.min.apply(null, row) }; });
      $('prot-status').textContent = 'Best replica E=' + fmt(res.best.energy, 1) +
        ' swaps ' + res.replicas.map(function (r) { return r.swaps; }).join('/');
      renderStats(); renderAnalysis(); draw();
    });
  });
  $('prot-ref').addEventListener('click', function () {
    if (state.coords) {
      state.reference = C.cloneCoords(state.coords);
      $('prot-status').textContent = 'Reference set — fold again to compare RMSD/TM-score.';
      renderStats();
    }
  });
  $('prot-mut-run').addEventListener('click', function () {
    var pos = (parseInt($('prot-mut-pos').value, 10) || 1) - 1;
    var to = $('prot-mut-to').value;
    var eff = C.mutationEffect(state.seq, pos, to, state.coords);
    if (!eff) { $('prot-mut-out').textContent = 'Position out of range.'; return; }
    $('prot-mut-out').innerHTML = '<p>' + eff.from + (pos + 1) + eff.to + ': ΔΔG 示意 ' +
      fmt(eff.ddG, 2) + ' (' + esc(eff.class) + '), Δhydro ' + fmt(eff.dHydro, 1) +
      ', Δcharge ' + fmt(eff.dCharge, 1) + ', Δvolume ' + fmt(eff.dVolume, 0) +
      ' Å³, subst ' + fmt(eff.substScore, 1) + ', ΔpI ' + fmt(eff.dPI, 2) + '</p>' +
      '<button id="prot-mut-apply">Apply mutation</button>';
    var apply = $('prot-mut-apply');
    if (apply) apply.addEventListener('click', function () { setSeq(eff.mutant, null); });
  });
  $('prot-align').addEventListener('click', function () {
    busy('Searching neighbours', function () {
      var neighbours = C.nearestSequences(state.seq, 5);
      if (!neighbours.length) { $('prot-align-out').textContent = 'Catalog empty.'; return; }
      var best = neighbours[0];
      var al = C.align(state.seq, best.entry.seq);
      $('prot-align-out').textContent =
        neighbours.map(function (n) {
          return n.entry.id + ' ' + n.entry.name + ' sim=' + fmt(n.similarity, 3);
        }).join('\n') + '\n\nBest alignment vs ' + best.entry.name +
        ' score=' + fmt(al.score, 1) + ' identity=' + fmt(al.identity * 100, 1) + '%\n' +
        al.alignedA + '\n' + al.midline + '\n' + al.alignedB;
      $('prot-status').textContent = '';
    });
  });
  function table(headers, rows) {
    return '<table class="sing-table"><thead><tr>' +
      headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.join('') + '</tbody></table>';
  }
  function runCatalog() {
    var kind = $('prot-cat-kind').value;
    var q = $('prot-cat-q').value.trim();
    var out = $('prot-cat-out');
    if (kind === 'sequences') {
      var rows = C.searchSequences(q, { limit: 40 });
      out.innerHTML = table(['ID', 'Name', 'Family', 'Organism 示意', 'Len', 'pI', 'GRAVY', ''],
        rows.map(function (r) {
          return '<tr><td>' + esc(r.id) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.family) +
            '</td><td>' + esc(r.organism) + '</td><td>' + r.length + '</td><td>' + fmt(r.pI) +
            '</td><td>' + fmt(r.gravy) + '</td><td><button data-seq="' + esc(r.id) + '">Load</button></td></tr>';
        }));
      out.querySelectorAll('[data-seq]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var entry = C.getSequence(btn.getAttribute('data-seq'));
          if (entry) setSeq(entry.seq, entry);
        });
      });
    } else if (kind === 'motifs') {
      var motifs = C.searchMotifs(q || 'LIV', { limit: 40 });
      out.innerHTML = table(['Motif', 'Hydro', 'Helix P', 'Sheet P', 'Extra'],
        motifs.map(function (m) {
          return '<tr><td>' + esc(m.motif) + '</td><td>' + fmt(m.hydro) + '</td><td>' +
            fmt(m.helix) + '</td><td>' + fmt(m.sheet) + '</td><td>' +
            esc(m.klass || ('charge ' + fmt(m.charge, 1))) + '</td></tr>';
        }));
    } else if (kind === 'mutations') {
      var muts = C.searchMutations({ klass: q || undefined, limit: 40 });
      out.innerHTML = table(['Seq', 'Pos', 'From→To', 'Δhydro', 'Δcharge', 'ΔΔG 示意', 'Class'],
        muts.map(function (m) {
          return '<tr><td>' + esc(m.seqId) + '</td><td>' + (m.pos + 1) + '</td><td>' + m.from +
            '→' + m.to + '</td><td>' + fmt(m.dHydro, 1) + '</td><td>' + fmt(m.dCharge, 1) +
            '</td><td>' + fmt(m.ddG, 2) + '</td><td>' + esc(m.klass) + '</td></tr>';
        }));
    } else if (kind === 'domains') {
      var doms = C.searchDomains(q, { limit: 40 });
      out.innerHTML = table(['ID', 'Name', 'Family', 'Consensus', 'Len', 'Fold'],
        doms.map(function (d) {
          return '<tr><td>' + esc(d.id) + '</td><td>' + esc(d.name) + '</td><td>' + esc(d.family) +
            '</td><td style="font-family:monospace">' + esc(d.consensus) + '</td><td>' + d.length +
            '</td><td>' + esc(d.foldClass) + '</td></tr>';
        }));
    } else {
      var mods = C.searchResidueMods(q, { limit: 40 });
      out.innerHTML = table(['Code', 'Base', 'Modification', 'Δmass', 'Δcharge', 'Context'],
        mods.map(function (m) {
          return '<tr><td>' + esc(m.code) + '</td><td>' + m.base + '</td><td>' +
            esc(m.modification) + '</td><td>' + fmt(m.massDelta, 2) + '</td><td>' +
            fmt(m.chargeDelta, 1) + '</td><td>' + esc(m.context) + '</td></tr>';
        }));
    }
  }
  $('prot-cat-go').addEventListener('click', runCatalog);
  $('prot-cat-q').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') runCatalog(); });

  var canvas = $('prot-canvas');
  canvas.addEventListener('pointerdown', function (ev) {
    state.dragging = true; state.lastX = ev.clientX; state.lastY = ev.clientY;
    canvas.setPointerCapture(ev.pointerId);
  });
  canvas.addEventListener('pointermove', function (ev) {
    if (!state.dragging) return;
    state.rotY += (ev.clientX - state.lastX) * 0.01;
    state.rotX += (ev.clientY - state.lastY) * 0.01;
    state.lastX = ev.clientX; state.lastY = ev.clientY;
    draw();
  });
  canvas.addEventListener('pointerup', function () { state.dragging = false; });

  setSeq(state.seq, null);
  runCatalog();
  return function destroy() {
    state.destroyed = true;
    if (state.raf) cancelAnimationFrame(state.raf);
    el.innerHTML = '';
  };
}

if (typeof window !== 'undefined' && window.SING && window.SING.registerEngine) {
  window.SING.registerEngine({
    id: 'prot', name: 'Protein Folding', icon: '🧬',
    tagline: 'Annealing + MD folding, RMSD, mutation effects 示意',
    open: open
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { open: open };
})();
