/* WhiskyBoss Singularity #1005 — Protein engine core (prot)
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Simulated / 示意模擬: coarse-grained Cα model, not a real structure predictor.
   Pure logic, headless in Node. Catalog data arrives via prot-data-p*.js parts
   appending to globalThis.__SING_DATA_PROT__ (loaded after this file alphabetically,
   so every catalog access below is lazy). */
(function () {
'use strict';
function data() {
  var g = (typeof window !== 'undefined') ? window : globalThis;
  return g.__SING_DATA_PROT__ || { sequences: [], motifs3: [], motifs4: [], mutations: [], domains: [], residueMods: [] };
}
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function rng(seed) {
  var s = (seed >>> 0) || 1;
  return function () {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
function mean(a) { if (!a.length) return 0; var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t / a.length; }
function stdev(a) {
  if (a.length < 2) return 0;
  var m = mean(a), t = 0;
  for (var i = 0; i < a.length; i++) t += (a[i] - m) * (a[i] - m);
  return Math.sqrt(t / (a.length - 1));
}
function median(a) {
  if (!a.length) return 0;
  var b = a.slice().sort(function (x, y) { return x - y; });
  var m = b.length >> 1;
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
}
function quantile(a, q) {
  if (!a.length) return 0;
  var b = a.slice().sort(function (x, y) { return x - y; });
  var pos = clamp(q, 0, 1) * (b.length - 1), lo = Math.floor(pos), hi = Math.ceil(pos);
  return b[lo] + (b[hi] - b[lo]) * (pos - lo);
}

/* Residue table: code, name3, name, mass(Da residue), Kyte-Doolittle hydropathy,
   volume(A^3), charge@7, polarity, helix P, sheet P, turn P, pKa side chain (0=none),
   aromatic, sulfur, hydroxyl, amide, basic, acidic, aliphatic, tiny, small */
var RESIDUE_ROWS = [
  ['A','Ala','Alanine',71.08,1.8,88.6,0,8.1,1.42,0.83,0.66,0,0,0,0,0,0,0,1,1,1],
  ['R','Arg','Arginine',156.19,-4.5,173.4,1,10.5,0.98,0.93,0.95,12.48,0,0,0,0,1,0,0,0,0],
  ['N','Asn','Asparagine',114.10,-3.5,114.1,0,11.6,0.67,0.89,1.56,0,0,0,0,1,0,0,0,0,1],
  ['D','Asp','Aspartate',115.09,-3.5,111.1,-1,13.0,1.01,0.54,1.46,3.65,0,0,0,0,0,1,0,0,1],
  ['C','Cys','Cysteine',103.14,2.5,108.5,0,5.5,0.70,1.19,1.19,8.18,0,1,0,0,0,0,0,1,1],
  ['Q','Gln','Glutamine',128.13,-3.5,143.8,0,10.5,1.11,1.10,0.98,0,0,0,0,1,0,0,0,0,0],
  ['E','Glu','Glutamate',129.11,-3.5,138.4,-1,12.3,1.51,0.37,0.74,4.25,0,0,0,0,0,1,0,0,0],
  ['G','Gly','Glycine',57.05,-0.4,60.1,0,9.0,0.57,0.75,1.56,0,0,0,0,0,0,0,0,1,1],
  ['H','His','Histidine',137.14,-3.2,153.2,0.1,10.4,1.00,0.87,0.95,6.04,1,0,0,0,1,0,0,0,0],
  ['I','Ile','Isoleucine',113.16,4.5,166.7,0,5.2,1.08,1.60,0.47,0,0,0,0,0,0,0,1,0,0],
  ['L','Leu','Leucine',113.16,3.8,166.7,0,4.9,1.21,1.30,0.59,0,0,0,0,0,0,0,1,0,0],
  ['K','Lys','Lysine',128.17,-3.9,168.6,1,11.3,1.16,0.74,1.01,10.53,0,0,0,0,1,0,0,0,0],
  ['M','Met','Methionine',131.19,1.9,162.9,0,5.7,1.45,1.05,0.60,0,0,1,0,0,0,0,1,0,0],
  ['F','Phe','Phenylalanine',147.18,2.8,189.9,0,5.2,1.13,1.38,0.60,0,1,0,0,0,0,0,0,0,0],
  ['P','Pro','Proline',97.12,-1.6,112.7,0,8.0,0.57,0.55,1.52,0,0,0,0,0,0,0,0,0,1],
  ['S','Ser','Serine',87.08,-0.8,89.0,0,9.2,0.77,0.75,1.43,0,0,0,1,0,0,0,0,1,1],
  ['T','Thr','Threonine',101.11,-0.7,116.1,0,8.6,0.83,1.19,0.96,0,0,0,1,0,0,0,0,0,1],
  ['W','Trp','Tryptophan',186.21,-0.9,227.8,0,5.4,1.08,1.37,0.96,0,1,0,0,0,0,0,0,0,0],
  ['Y','Tyr','Tyrosine',163.17,-1.3,193.6,0,6.2,0.69,1.47,1.14,10.07,1,0,1,0,0,0,0,0,0],
  ['V','Val','Valine',99.13,4.2,140.0,0,5.9,1.06,1.70,0.50,0,0,0,0,0,0,1,0,0]
];
var AA = RESIDUE_ROWS.map(function (r) { return r[0]; });
var RESIDUES = {};
RESIDUE_ROWS.forEach(function (r) {
  RESIDUES[r[0]] = {
    code: r[0], code3: r[1], name: r[2], mass: r[3], hydropathy: r[4], volume: r[5],
    charge: r[6], polarity: r[7], helix: r[8], sheet: r[9], turn: r[10], pKa: r[11],
    aromatic: !!r[12], sulfur: !!r[13], hydroxyl: !!r[14], amide: !!r[15],
    basic: !!r[16], acidic: !!r[17], aliphatic: !!r[18], tiny: !!r[19], small: !!r[20]
  };
});
var AA_INDEX = {};
AA.forEach(function (c, i) { AA_INDEX[c] = i; });

/* Codon table (standard genetic code), consumed by translate/back-translate. */
var CODONS = {
  TTT:'F',TTC:'F',TTA:'L',TTG:'L',TCT:'S',TCC:'S',TCA:'S',TCG:'S',
  TAT:'Y',TAC:'Y',TAA:'*',TAG:'*',TGT:'C',TGC:'C',TGA:'*',TGG:'W',
  CTT:'L',CTC:'L',CTA:'L',CTG:'L',CCT:'P',CCC:'P',CCA:'P',CCG:'P',
  CAT:'H',CAC:'H',CAA:'Q',CAG:'Q',CGT:'R',CGC:'R',CGA:'R',CGG:'R',
  ATT:'I',ATC:'I',ATA:'I',ATG:'M',ACT:'T',ACC:'T',ACA:'T',ACG:'T',
  AAT:'N',AAC:'N',AAA:'K',AAG:'K',AGT:'S',AGC:'S',AGA:'R',AGG:'R',
  GTT:'V',GTC:'V',GTA:'V',GTG:'V',GCT:'A',GCC:'A',GCA:'A',GCG:'A',
  GAT:'D',GDC:'D',GAA:'E',GAG:'E',GGT:'G',GGC:'G',GGA:'G',GGG:'G'
};
CODONS.GAC = 'D'; delete CODONS.GDC;
var CODON_USAGE = { /* human-ish per-thousand, 示意 */
  TTT:17.6,TTC:20.3,TTA:7.7,TTG:12.9,TCT:15.2,TCC:17.7,TCA:12.2,TCG:4.4,
  TAT:12.2,TAC:15.3,TGT:10.6,TGC:12.6,TGG:13.2,CTT:13.2,CTC:19.6,CTA:7.2,
  CTG:39.6,CCT:17.5,CCC:19.8,CCA:16.9,CCG:6.9,CAT:10.9,CAC:15.1,CAA:12.3,
  CAG:34.2,CGT:4.5,CGC:10.4,CGA:6.2,CGG:11.4,ATT:16.0,ATC:20.8,ATA:7.5,
  ATG:22.0,ACT:13.1,ACC:18.9,ACA:15.1,ACG:6.1,AAT:17.0,AAC:19.1,AAA:24.4,
  AAG:31.9,AGT:12.1,AGC:19.5,AGA:12.2,AGG:12.0,GTT:11.0,GTC:14.5,GTA:7.1,
  GTG:28.1,GCT:18.4,GCC:27.7,GCA:15.8,GCG:7.4,GAT:21.8,GAC:25.1,GAA:29.0,
  GAG:39.6,GGT:10.8,GGC:22.2,GGA:16.5,GGG:16.5
};

/* Pairwise contact energy (MJ-like, 示意): hydrophobic-hydrophobic attractive,
   like-charge repulsive, opposite-charge attractive, aromatic stacking bonus. */
function pairEnergy(a, b) {
  var A = RESIDUES[a], B = RESIDUES[b];
  if (!A || !B) return 0;
  var e = -0.55 * Math.max(0, A.hydropathy) * Math.max(0, B.hydropathy) / 4.5;
  e += 0.35 * Math.max(0, -A.hydropathy) * Math.max(0, -B.hydropathy) / 4.5;
  e += 1.8 * A.charge * B.charge;
  if (A.aromatic && B.aromatic) e -= 0.9;
  if (A.sulfur && B.sulfur) e -= 1.4;
  if ((A.hydroxyl || A.amide) && (B.hydroxyl || B.amide)) e -= 0.35;
  if (a === 'P' || b === 'P') e += 0.25;
  if (a === 'G' || b === 'G') e += 0.15;
  return e;
}
var PAIR = AA.map(function (a) { return AA.map(function (b) { return pairEnergy(a, b); }); });

/* BLOSUM-like substitution score derived from property distance (示意, not BLOSUM62). */
function substitutionScore(a, b) {
  if (a === b) return 5;
  var A = RESIDUES[a], B = RESIDUES[b];
  if (!A || !B) return -4;
  var d = Math.abs(A.hydropathy - B.hydropathy) / 3 +
          Math.abs(A.volume - B.volume) / 90 +
          Math.abs(A.charge - B.charge) * 1.6 +
          Math.abs(A.polarity - B.polarity) / 5;
  var s = 2.5 - d;
  if (A.aromatic && B.aromatic) s += 1;
  if (A.aliphatic && B.aliphatic) s += 0.8;
  if ((A.basic && B.basic) || (A.acidic && B.acidic)) s += 1;
  return Math.round(s * 2) / 2;
}
var SUBST = AA.map(function (a) { return AA.map(function (b) { return substitutionScore(a, b); }); });

function cleanSequence(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
}
function validateSequence(s) {
  var seq = cleanSequence(s), bad = [];
  for (var i = 0; i < seq.length; i++) if (!RESIDUES[seq[i]]) bad.push({ pos: i, ch: seq[i] });
  return { seq: seq, length: seq.length, valid: bad.length === 0 && seq.length > 0, bad: bad };
}
function composition(seq) {
  seq = cleanSequence(seq);
  var counts = {}, i;
  AA.forEach(function (c) { counts[c] = 0; });
  for (i = 0; i < seq.length; i++) if (counts[seq[i]] !== undefined) counts[seq[i]]++;
  var frac = {};
  AA.forEach(function (c) { frac[c] = seq.length ? counts[c] / seq.length : 0; });
  return { counts: counts, frac: frac, length: seq.length };
}
function molecularWeight(seq) {
  seq = cleanSequence(seq);
  var mw = 18.015; /* terminal water */
  for (var i = 0; i < seq.length; i++) if (RESIDUES[seq[i]]) mw += RESIDUES[seq[i]].mass;
  return mw;
}
function netCharge(seq, pH) {
  seq = cleanSequence(seq); pH = (pH === undefined) ? 7 : pH;
  var q = 1 / (1 + Math.pow(10, pH - 7.5));        /* N-terminus */
  q -= 1 / (1 + Math.pow(10, 3.65 - pH));           /* C-terminus */
  for (var i = 0; i < seq.length; i++) {
    var r = RESIDUES[seq[i]];
    if (!r || !r.pKa) continue;
    if (r.basic || seq[i] === 'C' || seq[i] === 'Y') {
      if (seq[i] === 'C' || seq[i] === 'Y') q -= 1 / (1 + Math.pow(10, r.pKa - pH));
      else q += 1 / (1 + Math.pow(10, pH - r.pKa));
    } else if (r.acidic) q -= 1 / (1 + Math.pow(10, r.pKa - pH));
  }
  return q;
}
function isoelectricPoint(seq) {
  var lo = 0, hi = 14;
  for (var i = 0; i < 60; i++) {
    var mid = (lo + hi) / 2;
    if (netCharge(seq, mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
function gravy(seq) {
  seq = cleanSequence(seq);
  if (!seq.length) return 0;
  var t = 0, n = 0;
  for (var i = 0; i < seq.length; i++) if (RESIDUES[seq[i]]) { t += RESIDUES[seq[i]].hydropathy; n++; }
  return n ? t / n : 0;
}
function aromaticity(seq) {
  var c = composition(seq);
  return c.length ? (c.counts.F + c.counts.W + c.counts.Y) / c.length : 0;
}
function aliphaticIndex(seq) {
  var c = composition(seq);
  if (!c.length) return 0;
  return 100 * (c.frac.A + 2.9 * c.frac.V + 3.9 * (c.frac.I + c.frac.L));
}
function extinctionCoefficient(seq, cystines) {
  var c = composition(seq);
  return 5500 * c.counts.W + 1490 * c.counts.Y + (cystines ? 125 * Math.floor(c.counts.C / 2) : 0);
}
function instabilityIndex(seq) {
  /* Guruprasad-style dipeptide weights approximated from property jumps (示意). */
  seq = cleanSequence(seq);
  if (seq.length < 2) return 0;
  var t = 0;
  for (var i = 0; i + 1 < seq.length; i++) {
    var A = RESIDUES[seq[i]], B = RESIDUES[seq[i + 1]];
    if (!A || !B) continue;
    t += 1 + Math.abs(A.hydropathy - B.hydropathy) * 0.55 +
         Math.abs(A.charge - B.charge) * 2.2 +
         (seq[i + 1] === 'P' ? 4.5 : 0) + (seq[i] === 'M' ? 1.5 : 0);
  }
  return 10 * t / seq.length;
}
function chargeProfile(seq, window) {
  seq = cleanSequence(seq); window = window || 11;
  var out = [], half = Math.floor(window / 2);
  for (var i = 0; i < seq.length; i++) {
    var t = 0, n = 0;
    for (var j = Math.max(0, i - half); j <= Math.min(seq.length - 1, i + half); j++) {
      if (RESIDUES[seq[j]]) { t += RESIDUES[seq[j]].charge; n++; }
    }
    out.push(n ? t / n : 0);
  }
  return out;
}
function hydropathyProfile(seq, window) {
  seq = cleanSequence(seq); window = window || 9;
  var out = [], half = Math.floor(window / 2);
  for (var i = 0; i < seq.length; i++) {
    var t = 0, n = 0;
    for (var j = Math.max(0, i - half); j <= Math.min(seq.length - 1, i + half); j++) {
      if (RESIDUES[seq[j]]) { t += RESIDUES[seq[j]].hydropathy; n++; }
    }
    out.push(n ? t / n : 0);
  }
  return out;
}
function propensityProfile(seq, kind, window) {
  seq = cleanSequence(seq); window = window || 7;
  var key = (kind === 'sheet' || kind === 'turn') ? kind : 'helix';
  var out = [], half = Math.floor(window / 2);
  for (var i = 0; i < seq.length; i++) {
    var t = 0, n = 0;
    for (var j = Math.max(0, i - half); j <= Math.min(seq.length - 1, i + half); j++) {
      if (RESIDUES[seq[j]]) { t += RESIDUES[seq[j]][key]; n++; }
    }
    out.push(n ? t / n : 0);
  }
  return out;
}
function predictSecondary(seq) {
  /* Chou-Fasman-flavoured window voting (示意). Returns string of H/E/C. */
  seq = cleanSequence(seq);
  var h = propensityProfile(seq, 'helix', 6);
  var e = propensityProfile(seq, 'sheet', 6);
  var t = propensityProfile(seq, 'turn', 4);
  var out = '';
  for (var i = 0; i < seq.length; i++) {
    if (seq[i] === 'P' || seq[i] === 'G') { out += (t[i] > 1.15 ? 'C' : 'C'); continue; }
    if (h[i] >= e[i] && h[i] > 1.03) out += 'H';
    else if (e[i] > h[i] && e[i] > 1.05) out += 'E';
    else out += 'C';
  }
  /* smooth singletons */
  var a = out.split('');
  for (var j = 1; j + 1 < a.length; j++) {
    if (a[j] !== a[j - 1] && a[j - 1] === a[j + 1]) a[j] = a[j - 1];
  }
  return a.join('');
}
function secondaryFractions(ss) {
  var n = ss.length || 1, h = 0, e = 0, c = 0;
  for (var i = 0; i < ss.length; i++) {
    if (ss[i] === 'H') h++; else if (ss[i] === 'E') e++; else c++;
  }
  return { helix: h / n, sheet: e / n, coil: c / n };
}
function transmembraneSegments(seq, window, threshold) {
  var prof = hydropathyProfile(seq, window || 19);
  var thr = (threshold === undefined) ? 1.6 : threshold;
  var segs = [], start = -1;
  for (var i = 0; i <= prof.length; i++) {
    var on = i < prof.length && prof[i] >= thr;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      if (i - start >= 7) segs.push({ start: start, end: i - 1, meanHydro: mean(prof.slice(start, i)) });
      start = -1;
    }
  }
  return segs;
}
function disorderProfile(seq) {
  /* Charge/hydropathy disorder proxy (Uversky-flavoured, 示意). */
  var hydro = hydropathyProfile(seq, 15);
  var charge = chargeProfile(seq, 15);
  return hydro.map(function (h, i) {
    var logit = -1.2 - h * 0.55 + Math.abs(charge[i]) * 3.0;
    return 1 / (1 + Math.exp(-logit));
  });
}
function coiledCoilScore(seq) {
  seq = cleanSequence(seq);
  if (seq.length < 14) return 0;
  var best = 0;
  for (var off = 0; off < 7; off++) {
    var hits = 0, total = 0;
    for (var i = off; i < seq.length; i += 7) {
      [0, 3].forEach(function (d) {
        if (i + d < seq.length) {
          total++;
          if ('LIVM'.indexOf(seq[i + d]) >= 0) hits++;
        }
      });
    }
    if (total) best = Math.max(best, hits / total);
  }
  return best;
}
function signalPeptideScore(seq) {
  seq = cleanSequence(seq).slice(0, 30);
  if (seq.length < 12) return 0;
  var hydro = hydropathyProfile(seq, 9);
  var core = Math.max.apply(null, hydro.slice(4, 20));
  var nCharge = 0;
  for (var i = 0; i < Math.min(6, seq.length); i++) if (RESIDUES[seq[i]]) nCharge += RESIDUES[seq[i]].charge;
  return clamp(0.5 + core / 6 + nCharge * 0.08, 0, 1);
}
function lowComplexityRegions(seq, window) {
  seq = cleanSequence(seq); window = window || 12;
  var regions = [], start = -1;
  function entropy(s) {
    var c = {}, i;
    for (i = 0; i < s.length; i++) c[s[i]] = (c[s[i]] || 0) + 1;
    var h = 0;
    Object.keys(c).forEach(function (k) { var p = c[k] / s.length; h -= p * Math.log(p) / Math.LN2; });
    return h;
  }
  for (var i = 0; i + window <= seq.length; i++) {
    var low = entropy(seq.slice(i, i + window)) < 1.9;
    if (low && start < 0) start = i;
    if (!low && start >= 0) { regions.push({ start: start, end: i + window - 2 }); start = -1; }
  }
  if (start >= 0) regions.push({ start: start, end: seq.length - 1 });
  return regions;
}
function kmerCounts(seq, k) {
  seq = cleanSequence(seq); k = k || 3;
  var map = {};
  for (var i = 0; i + k <= seq.length; i++) {
    var km = seq.slice(i, i + k);
    map[km] = (map[km] || 0) + 1;
  }
  return map;
}
function findMotif(seq, pattern) {
  /* pattern: literal residues, X = any, [LIV] = class. Returns start positions. */
  seq = cleanSequence(seq);
  var tokens = [], i = 0;
  pattern = String(pattern || '').toUpperCase();
  while (i < pattern.length) {
    if (pattern[i] === '[') {
      var j = pattern.indexOf(']', i);
      if (j < 0) break;
      tokens.push(pattern.slice(i + 1, j)); i = j + 1;
    } else if (/[A-Z]/.test(pattern[i])) { tokens.push(pattern[i]); i++; }
    else i++;
  }
  var hits = [];
  for (var s = 0; s + tokens.length <= seq.length; s++) {
    var ok = true;
    for (var t = 0; t < tokens.length; t++) {
      if (tokens[t] === 'X') continue;
      if (tokens[t].indexOf(seq[s + t]) < 0) { ok = false; break; }
    }
    if (ok) hits.push(s);
  }
  return hits;
}
function translate(dna) {
  dna = String(dna || '').toUpperCase().replace(/U/g, 'T').replace(/[^ACGT]/g, '');
  var out = '';
  for (var i = 0; i + 3 <= dna.length; i += 3) out += CODONS[dna.slice(i, i + 3)] || 'X';
  return out;
}
function backTranslate(seq, seed) {
  seq = cleanSequence(seq);
  var byAA = {};
  Object.keys(CODON_USAGE).forEach(function (codon) {
    var aa = CODONS[codon];
    if (!byAA[aa]) byAA[aa] = [];
    byAA[aa].push([codon, CODON_USAGE[codon]]);
  });
  var rand = rng(seed || 42), out = '';
  for (var i = 0; i < seq.length; i++) {
    var opts = byAA[seq[i]];
    if (!opts) continue;
    var total = opts.reduce(function (t, o) { return t + o[1]; }, 0);
    var pick = rand() * total, chosen = opts[0][0];
    for (var j = 0; j < opts.length; j++) { pick -= opts[j][1]; if (pick <= 0) { chosen = opts[j][0]; break; } }
    out += chosen;
  }
  return out;
}
function gcContent(dna) {
  dna = String(dna || '').toUpperCase().replace(/[^ACGT]/g, '');
  if (!dna.length) return 0;
  var gc = 0;
  for (var i = 0; i < dna.length; i++) if (dna[i] === 'G' || dna[i] === 'C') gc++;
  return gc / dna.length;
}
function codonAdaptationIndex(dna) {
  dna = String(dna || '').toUpperCase().replace(/U/g, 'T').replace(/[^ACGT]/g, '');
  var maxByAA = {};
  Object.keys(CODON_USAGE).forEach(function (c) {
    var aa = CODONS[c];
    maxByAA[aa] = Math.max(maxByAA[aa] || 0, CODON_USAGE[c]);
  });
  var logSum = 0, n = 0;
  for (var i = 0; i + 3 <= dna.length; i += 3) {
    var codon = dna.slice(i, i + 3), aa = CODONS[codon];
    if (!aa || aa === '*' || !CODON_USAGE[codon]) continue;
    logSum += Math.log(CODON_USAGE[codon] / maxByAA[aa]); n++;
  }
  return n ? Math.exp(logSum / n) : 0;
}

/* ---------- Cα geometry ---------- */
var BOND = 3.8; /* Cα-Cα distance, angstrom */
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vcross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vlen(a) { return Math.sqrt(vdot(a, a)); }
function vnorm(a) { var l = vlen(a) || 1; return vscale(a, 1 / l); }
function dist(a, b) { return vlen(vsub(a, b)); }
function centroid(coords) {
  var c = [0, 0, 0];
  coords.forEach(function (p) { c = vadd(c, p); });
  return coords.length ? vscale(c, 1 / coords.length) : c;
}
function cloneCoords(coords) { return coords.map(function (p) { return p.slice(); }); }

function initHelix(n) {
  var coords = [];
  for (var i = 0; i < n; i++) {
    var ang = i * 100 * Math.PI / 180; /* 3.6 residues / turn */
    coords.push([2.3 * Math.cos(ang), 2.3 * Math.sin(ang), i * 1.5]);
  }
  return coords;
}
function initExtended(n) {
  var coords = [];
  for (var i = 0; i < n; i++) coords.push([i * BOND * 0.92, (i % 2) * 1.1, 0]);
  return coords;
}
function initSheet(n) {
  var coords = [], perStrand = Math.max(4, Math.round(Math.sqrt(n)));
  for (var i = 0; i < n; i++) {
    var strand = Math.floor(i / perStrand), k = i % perStrand;
    var along = (strand % 2 === 0) ? k : (perStrand - 1 - k);
    coords.push([along * 3.0, strand * 4.8, (k % 2) * 1.6 - 0.8]);
  }
  return coords;
}
function initRandomCoil(n, seed) {
  var rand = rng(seed || 7), coords = [[0, 0, 0]], dir = [1, 0, 0];
  for (var i = 1; i < n; i++) {
    var jitter = [(rand() - 0.5) * 1.5, (rand() - 0.5) * 1.5, (rand() - 0.5) * 1.5];
    dir = vnorm(vadd(vscale(dir, 0.18), jitter));
    coords.push(vadd(coords[i - 1], vscale(dir, BOND)));
  }
  return coords;
}
function initGlobule(n, seed) {
  /* Self-avoiding-ish compact walk pulled toward centre (示意 native-like start). */
  var rand = rng(seed || 11), coords = [[0, 0, 0]], dir = [1, 0, 0];
  for (var i = 1; i < n; i++) {
    var toCentre = vnorm(vscale(centroid(coords), -1));
    var jitter = [(rand() - 0.5) * 2, (rand() - 0.5) * 2, (rand() - 0.5) * 2];
    dir = vnorm(vadd(vadd(vscale(dir, 0.18), jitter), vscale(toCentre, i > 12 ? 0.55 : 0.1)));
    var next = vadd(coords[i - 1], vscale(dir, BOND));
    for (var attempt = 0; attempt < 8; attempt++) {
      var clash = false;
      for (var j = 0; j < i - 2; j++) if (dist(next, coords[j]) < 3.4) { clash = true; break; }
      if (!clash) break;
      dir = vnorm([(rand() - 0.5) * 2, (rand() - 0.5) * 2, (rand() - 0.5) * 2]);
      next = vadd(coords[i - 1], vscale(dir, BOND));
    }
    coords.push(next);
  }
  return coords;
}
function initCoords(seq, mode, seed) {
  var n = cleanSequence(seq).length;
  if (mode === 'helix') return initHelix(n);
  if (mode === 'extended') return initExtended(n);
  if (mode === 'sheet') return initSheet(n);
  if (mode === 'globule') return initGlobule(n, seed);
  return initRandomCoil(n, seed);
}
function radiusOfGyration(coords) {
  if (!coords.length) return 0;
  var c = centroid(coords), t = 0;
  coords.forEach(function (p) { var d = vsub(p, c); t += vdot(d, d); });
  return Math.sqrt(t / coords.length);
}
function endToEnd(coords) {
  return coords.length < 2 ? 0 : dist(coords[0], coords[coords.length - 1]);
}
function contactMap(coords, cutoff) {
  cutoff = cutoff || 8;
  var n = coords.length, map = [];
  for (var i = 0; i < n; i++) {
    var row = [];
    for (var j = 0; j < n; j++) row.push(Math.abs(i - j) > 2 && dist(coords[i], coords[j]) <= cutoff ? 1 : 0);
    map.push(row);
  }
  return map;
}
function contacts(coords, cutoff) {
  cutoff = cutoff || 8;
  var out = [];
  for (var i = 0; i < coords.length; i++) {
    for (var j = i + 3; j < coords.length; j++) {
      var d = dist(coords[i], coords[j]);
      if (d <= cutoff) out.push({ i: i, j: j, d: d, order: j - i });
    }
  }
  return out;
}
function contactOrder(coords, cutoff) {
  var cs = contacts(coords, cutoff);
  if (!cs.length || !coords.length) return 0;
  return mean(cs.map(function (c) { return c.order; })) / coords.length;
}
function sasaProxy(seq, coords) {
  /* Neighbour-count burial proxy per residue, 0 buried .. 1 exposed (示意). */
  seq = cleanSequence(seq);
  return coords.map(function (p, i) {
    var neighbours = 0;
    for (var j = 0; j < coords.length; j++) {
      if (Math.abs(i - j) > 1 && dist(p, coords[j]) < 10) neighbours++;
    }
    var size = RESIDUES[seq[i]] ? Math.cbrt(RESIDUES[seq[i]].volume) / 5 : 1;
    return clamp((1 - neighbours / 22) * size, 0, 1);
  });
}
function bondAngles(coords) {
  var out = [];
  for (var i = 1; i + 1 < coords.length; i++) {
    var a = vnorm(vsub(coords[i - 1], coords[i]));
    var b = vnorm(vsub(coords[i + 1], coords[i]));
    out.push(Math.acos(clamp(vdot(a, b), -1, 1)) * 180 / Math.PI);
  }
  return out;
}
function dihedrals(coords) {
  var out = [];
  for (var i = 0; i + 3 < coords.length; i++) {
    var b0 = vscale(vsub(coords[i + 1], coords[i]), -1);
    var b1 = vnorm(vsub(coords[i + 2], coords[i + 1]));
    var b2 = vsub(coords[i + 3], coords[i + 2]);
    var v = vsub(b0, vscale(b1, vdot(b0, b1)));
    var w = vsub(b2, vscale(b1, vdot(b2, b1)));
    var x = vdot(v, w), y = vdot(vcross(b1, v), w);
    out.push(Math.atan2(y, x) * 180 / Math.PI);
  }
  return out;
}
function assignSecondaryFromCoords(coords) {
  /* Distance-pattern assignment: i..i+3 tight = helix-ish, extended = strand-ish. */
  var n = coords.length, out = new Array(n).fill('C');
  for (var i = 0; i + 3 < n; i++) {
    if (dist(coords[i], coords[i + 3]) < 6.2) { out[i] = 'H'; out[i + 1] = 'H'; out[i + 2] = 'H'; }
  }
  for (var j = 0; j + 2 < n; j++) {
    if (out[j] === 'C' && dist(coords[j], coords[j + 2]) > 6.4) out[j + 1] = 'E';
  }
  return out.join('');
}
function rmsd(a, b) {
  var n = Math.min(a.length, b.length);
  if (!n) return 0;
  var t = 0;
  for (var i = 0; i < n; i++) { var d = vsub(a[i], b[i]); t += vdot(d, d); }
  return Math.sqrt(t / n);
}
function jacobiEigen4(mIn) {
  /* Eigen-decomposition of symmetric 4x4 by cyclic Jacobi rotations. */
  var a = mIn.map(function (r) { return r.slice(); });
  var v = [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]];
  for (var sweep = 0; sweep < 60; sweep++) {
    var off = 0;
    for (var p = 0; p < 4; p++) for (var q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
    if (off < 1e-14) break;
    for (var p2 = 0; p2 < 3; p2++) for (var q2 = p2 + 1; q2 < 4; q2++) {
      if (Math.abs(a[p2][q2]) < 1e-14) continue;
      var theta = 0.5 * Math.atan2(2 * a[p2][q2], a[q2][q2] - a[p2][p2]);
      var c = Math.cos(theta), s = Math.sin(theta);
      for (var k = 0; k < 4; k++) {
        var akp = a[k][p2], akq = a[k][q2];
        a[k][p2] = c * akp - s * akq;
        a[k][q2] = s * akp + c * akq;
      }
      for (var k2 = 0; k2 < 4; k2++) {
        var apk = a[p2][k2], aqk = a[q2][k2];
        a[p2][k2] = c * apk - s * aqk;
        a[q2][k2] = s * apk + c * aqk;
      }
      for (var k3 = 0; k3 < 4; k3++) {
        var vkp = v[k3][p2], vkq = v[k3][q2];
        v[k3][p2] = c * vkp - s * vkq;
        v[k3][q2] = s * vkp + c * vkq;
      }
    }
  }
  return { values: [a[0][0], a[1][1], a[2][2], a[3][3]], vectors: v };
}
function kabsch(a, b) {
  /* Optimal superposition of a onto b (Horn quaternion method). Returns
     {rmsd, rotation (3x3), transformed}. */
  var n = Math.min(a.length, b.length);
  if (!n) return { rmsd: 0, rotation: [[1,0,0],[0,1,0],[0,0,1]], transformed: [] };
  var ca = centroid(a.slice(0, n)), cb = centroid(b.slice(0, n));
  var S = [[0,0,0],[0,0,0],[0,0,0]];
  for (var i = 0; i < n; i++) {
    var pa = vsub(a[i], ca), pb = vsub(b[i], cb);
    for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) S[r][c] += pa[r] * pb[c];
  }
  var N = [
    [S[0][0]+S[1][1]+S[2][2], S[1][2]-S[2][1], S[2][0]-S[0][2], S[0][1]-S[1][0]],
    [S[1][2]-S[2][1], S[0][0]-S[1][1]-S[2][2], S[0][1]+S[1][0], S[2][0]+S[0][2]],
    [S[2][0]-S[0][2], S[0][1]+S[1][0], -S[0][0]+S[1][1]-S[2][2], S[1][2]+S[2][1]],
    [S[0][1]-S[1][0], S[2][0]+S[0][2], S[1][2]+S[2][1], -S[0][0]-S[1][1]+S[2][2]]
  ];
  var eig = jacobiEigen4(N);
  var best = 0;
  for (var e = 1; e < 4; e++) if (eig.values[e] > eig.values[best]) best = e;
  var q = [eig.vectors[0][best], eig.vectors[1][best], eig.vectors[2][best], eig.vectors[3][best]];
  var ql = Math.sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3]) || 1;
  q = q.map(function (x) { return x / ql; });
  var w = q[0], x = q[1], y = q[2], z = q[3];
  var R = [
    [1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
    [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
    [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]
  ];
  var transformed = a.slice(0, n).map(function (p) {
    var d = vsub(p, ca);
    return [
      R[0][0]*d[0] + R[0][1]*d[1] + R[0][2]*d[2] + cb[0],
      R[1][0]*d[0] + R[1][1]*d[1] + R[1][2]*d[2] + cb[1],
      R[2][0]*d[0] + R[2][1]*d[1] + R[2][2]*d[2] + cb[2]
    ];
  });
  return { rmsd: rmsd(transformed, b.slice(0, n)), rotation: R, transformed: transformed };
}
function kabschRmsd(a, b) { return kabsch(a, b).rmsd; }
function tmScore(a, b) {
  /* TM-score-flavoured similarity after superposition (示意). */
  var n = Math.min(a.length, b.length);
  if (!n) return 0;
  var sup = kabsch(a, b).transformed;
  var d0 = Math.max(0.5, 1.24 * Math.cbrt(Math.max(n, 22) - 15) - 1.8);
  var t = 0;
  for (var i = 0; i < n; i++) {
    var d = dist(sup[i], b[i]);
    t += 1 / (1 + (d / d0) * (d / d0));
  }
  return t / n;
}
function gdtTs(a, b) {
  var n = Math.min(a.length, b.length);
  if (!n) return 0;
  var sup = kabsch(a, b).transformed;
  var counts = [1, 2, 4, 8].map(function (cut) {
    var hit = 0;
    for (var i = 0; i < n; i++) if (dist(sup[i], b[i]) <= cut) hit++;
    return hit / n;
  });
  return mean(counts) * 100;
}

/* ---------- Energy function (coarse-grained, 示意, kJ/mol-ish units) ---------- */
function energyComponents(seq, coords, opts) {
  opts = opts || {};
  seq = cleanSequence(seq);
  var n = Math.min(seq.length, coords.length);
  var bond = 0, angle = 0, torsion = 0, contact = 0, lj = 0, electro = 0, solvation = 0, hbond = 0;
  var i, j;
  for (i = 0; i + 1 < n; i++) {
    var d = dist(coords[i], coords[i + 1]);
    bond += 40 * (d - BOND) * (d - BOND);
  }
  var angles = bondAngles(coords.slice(0, n));
  for (i = 0; i < angles.length; i++) {
    var target = (seq[i + 1] === 'P' || seq[i + 1] === 'G') ? 112 : 104;
    angle += 0.004 * (angles[i] - target) * (angles[i] - target);
  }
  var dihs = dihedrals(coords.slice(0, n));
  for (i = 0; i < dihs.length; i++) {
    var rad = dihs[i] * Math.PI / 180;
    torsion += 0.35 * (1 + Math.cos(3 * rad)) + 0.2 * (1 - Math.cos(rad));
  }
  var sasa = sasaProxy(seq.slice(0, n), coords.slice(0, n));
  for (i = 0; i < n; i++) {
    var r = RESIDUES[seq[i]];
    if (r) solvation += -0.55 * r.hydropathy * (1 - sasa[i]) + 0.3 * Math.abs(r.charge) * (1 - sasa[i]) * 4;
  }
  var dielectric = opts.dielectric || 20;
  for (i = 0; i < n; i++) {
    for (j = i + 3; j < n; j++) {
      var dij = Math.max(dist(coords[i], coords[j]), 2.6);
      var sigma = 5.2 + 0.5 * (Math.cbrt(RESIDUES[seq[i]].volume) + Math.cbrt(RESIDUES[seq[j]].volume)) / 5;
      var ljD = Math.sqrt(dij * dij + 12); /* soft core: no singularity on clash */
      var sr6 = Math.pow(sigma / ljD, 6);
      lj += 0.22 * (sr6 * sr6 - 2 * sr6);
      if (dij < 11) contact += pairEnergy(seq[i], seq[j]) * Math.exp(-Math.pow(dij - 6, 2) / 6.48);
      electro += 332 * RESIDUES[seq[i]].charge * RESIDUES[seq[j]].charge /
                 (dielectric * dij) * Math.exp(-dij / 14);
      if (j === i + 4 && dij < 6.8 && RESIDUES[seq[i]].helix > 1 && RESIDUES[seq[j]].helix > 1) {
        hbond -= 1.1 * (1 - Math.abs(dij - 5.4) / 2);
      }
    }
  }
  var total = bond + angle + torsion + contact + lj + electro + solvation + hbond;
  return {
    total: total, bond: bond, angle: angle, torsion: torsion, contact: contact,
    lj: lj, electro: electro, solvation: solvation, hbond: hbond,
    perResidue: n ? total / n : 0
  };
}
function totalEnergy(seq, coords, opts) { return energyComponents(seq, coords, opts).total; }

function rotateAroundAxis(point, axisPoint, axisDir, angleRad) {
  var u = vnorm(axisDir);
  var p = vsub(point, axisPoint);
  var cos = Math.cos(angleRad), sin = Math.sin(angleRad);
  var rotated = vadd(
    vadd(vscale(p, cos), vscale(vcross(u, p), sin)),
    vscale(u, vdot(u, p) * (1 - cos))
  );
  return vadd(axisPoint, rotated);
}
function pivotMove(coords, index, angleRad, axisDir) {
  var out = cloneCoords(coords);
  if (index < 1 || index >= coords.length - 1) return out;
  var axisPoint = coords[index];
  var dir = axisDir || vsub(coords[index + 1], coords[index]);
  for (var i = index + 1; i < coords.length; i++) {
    out[i] = rotateAroundAxis(coords[i], axisPoint, dir, angleRad);
  }
  return out;
}
function crankshaftMove(coords, index, angleRad) {
  var out = cloneCoords(coords);
  if (index < 1 || index + 2 >= coords.length) return out;
  var axisDir = vsub(coords[index + 2], coords[index]);
  out[index + 1] = rotateAroundAxis(coords[index + 1], coords[index], axisDir, angleRad);
  return out;
}
function anneal(seq, opts) {
  /* Simulated-annealing folding with pivot + crankshaft moves (示意). */
  opts = opts || {};
  seq = cleanSequence(seq);
  var steps = opts.steps || 4000;
  var t0 = (opts.t0 === undefined) ? 2.2 : opts.t0;
  var t1 = (opts.t1 === undefined) ? 0.05 : opts.t1;
  var rand = rng(opts.seed || 1234);
  var coords = opts.coords ? cloneCoords(opts.coords) : initCoords(seq, opts.init || 'coil', opts.seed || 1234);
  var energy = totalEnergy(seq, coords);
  var best = cloneCoords(coords), bestEnergy = energy;
  var trace = [{ step: 0, energy: energy, temp: t0, rg: radiusOfGyration(coords) }];
  var accepted = 0;
  for (var step = 1; step <= steps; step++) {
    var frac = step / steps;
    var temp = t0 * Math.pow(t1 / t0, frac);
    var idx = 1 + Math.floor(rand() * Math.max(1, coords.length - 2));
    var angle = (rand() - 0.5) * 2 * (0.25 + 1.5 * temp);
    var trial;
    if (rand() < 0.45) {
      trial = crankshaftMove(coords, idx, angle);
    } else {
      var axis = [(rand() - 0.5), (rand() - 0.5), (rand() - 0.5)];
      trial = pivotMove(coords, idx, angle * 0.6, axis);
    }
    var trialEnergy = totalEnergy(seq, trial);
    var dE = trialEnergy - energy;
    if (dE <= 0 || rand() < Math.exp(-dE / Math.max(temp, 1e-6))) {
      coords = trial; energy = trialEnergy; accepted++;
      if (energy < bestEnergy) { bestEnergy = energy; best = cloneCoords(coords); }
    }
    if (step % Math.max(1, Math.floor(steps / 40)) === 0) {
      trace.push({ step: step, energy: energy, temp: temp, rg: radiusOfGyration(coords) });
    }
  }
  return {
    coords: best, energy: bestEnergy, finalEnergy: energy, trace: trace,
    accepted: accepted, steps: steps, acceptance: steps ? accepted / steps : 0,
    rg: radiusOfGyration(best), components: energyComponents(seq, best)
  };
}
function minimise(seq, coords, opts) {
  /* Steepest-descent-ish minimisation by numerical gradient (small chains). */
  opts = opts || {};
  seq = cleanSequence(seq);
  var cur = cloneCoords(coords);
  var stepSize = opts.step || 0.02, iterations = opts.iterations || 120;
  var energy = totalEnergy(seq, cur);
  var trace = [{ iter: 0, energy: energy }];
  for (var iter = 1; iter <= iterations; iter++) {
    var grad = cur.map(function () { return [0, 0, 0]; });
    var eps = 0.01;
    for (var i = 0; i < cur.length; i++) {
      for (var axis = 0; axis < 3; axis++) {
        var saved = cur[i][axis];
        cur[i][axis] = saved + eps;
        var ePlus = totalEnergy(seq, cur);
        cur[i][axis] = saved - eps;
        var eMinus = totalEnergy(seq, cur);
        cur[i][axis] = saved;
        grad[i][axis] = (ePlus - eMinus) / (2 * eps);
      }
    }
    var gnorm = Math.sqrt(grad.reduce(function (t, g) { return t + vdot(g, g); }, 0)) || 1;
    var scale = stepSize * Math.min(1, 30 / gnorm);
    var trial = cur.map(function (p, idx) { return vsub(p, vscale(grad[idx], scale)); });
    var trialEnergy = totalEnergy(seq, trial);
    if (trialEnergy < energy) { cur = trial; energy = trialEnergy; stepSize *= 1.05; }
    else stepSize *= 0.5;
    if (iter % 10 === 0) trace.push({ iter: iter, energy: energy });
    if (stepSize < 1e-5) break;
  }
  return { coords: cur, energy: energy, trace: trace, rg: radiusOfGyration(cur) };
}

/* ---------- Langevin MD (coarse-grained, 示意) ---------- */
function computeForces(seq, coords, opts) {
  opts = opts || {};
  seq = cleanSequence(seq);
  var n = Math.min(seq.length, coords.length);
  var forces = [];
  var i, j;
  for (i = 0; i < n; i++) forces.push([0, 0, 0]);
  function addPair(a, b, fVec) {
    forces[a] = vadd(forces[a], fVec);
    forces[b] = vsub(forces[b], fVec);
  }
  for (i = 0; i + 1 < n; i++) {
    var dvec = vsub(coords[i + 1], coords[i]);
    var d = Math.max(vlen(dvec), 0.1);
    var f = 80 * (d - BOND) / d;
    addPair(i, i + 1, vscale(dvec, f));
  }
  for (i = 0; i + 2 < n; i++) {
    var dvec2 = vsub(coords[i + 2], coords[i]);
    var d2 = Math.max(vlen(dvec2), 0.1);
    var target = 6.0;
    var f2 = 3 * (d2 - target) / d2;
    addPair(i, i + 2, vscale(dvec2, f2));
  }
  for (i = 0; i < n; i++) {
    for (j = i + 3; j < n; j++) {
      var dv = vsub(coords[j], coords[i]);
      var dij = Math.max(vlen(dv), 2.8);
      var sigma = 5.4;
      var ljD = Math.sqrt(dij * dij + 12);
      var sr6 = Math.pow(sigma / ljD, 6);
      /* F_i = (dU/dr) * (x_j-x_i)/r  for each potential U(r) */
      var ljF = 0.22 * 12 * (-sr6 * sr6 + sr6) / (ljD * ljD);
      var pairF = pairEnergy(seq[i], seq[j]) * Math.exp(-Math.pow(dij - 6, 2) / 6.48) * (-(dij - 6) / 3.24) / dij;
      var elecF = -332 * RESIDUES[seq[i]].charge * RESIDUES[seq[j]].charge /
                  (20 * dij * dij * dij) * Math.exp(-dij / 14);
      var total = ljF + pairF + elecF;
      total = clamp(total, -2.5, 2.5);
      addPair(i, j, vscale(dv, total));
    }
  }
  var centre = centroid(coords.slice(0, n));
  var confine = opts.confine || 0;
  if (confine > 0) {
    for (i = 0; i < n; i++) {
      forces[i] = vadd(forces[i], vscale(vsub(centre, coords[i]), confine));
    }
  }
  return forces;
}
function runMD(seq, opts) {
  /* Velocity-Verlet + Langevin thermostat. Returns frames + observables. */
  opts = opts || {};
  seq = cleanSequence(seq);
  var steps = opts.steps || 600;
  var dt = opts.dt || 0.005;
  var temp = (opts.temp === undefined) ? 0.6 : opts.temp;
  var gamma = (opts.gamma === undefined) ? 4 : opts.gamma;
  var rand = rng(opts.seed || 99);
  var coords = opts.coords ? cloneCoords(opts.coords) : initCoords(seq, opts.init || 'globule', opts.seed || 99);
  var n = coords.length;
  var masses = [];
  for (var i = 0; i < n; i++) masses.push(RESIDUES[seq[i]] ? RESIDUES[seq[i]].mass / 100 : 1);
  function gauss() {
    var u = Math.max(rand(), 1e-9), v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  var vel = coords.map(function () { return [gauss() * Math.sqrt(temp), gauss() * Math.sqrt(temp), gauss() * Math.sqrt(temp)]; });
  var frames = [cloneCoords(coords)];
  var series = [];
  var forces = computeForces(seq, coords, opts);
  for (var step = 1; step <= steps; step++) {
    var newCoords = [], newVel = [];
    for (var a = 0; a < n; a++) {
      var acc = vscale(forces[a], 1 / masses[a]);
      var halfVel = vadd(vel[a], vscale(acc, dt / 2));
      newCoords.push(vadd(coords[a], vscale(halfVel, dt)));
      newVel.push(halfVel);
    }
    var newForces = computeForces(seq, newCoords, opts);
    var kinetic = 0;
    for (var b = 0; b < n; b++) {
      var acc2 = vscale(newForces[b], 1 / masses[b]);
      var v = vadd(newVel[b], vscale(acc2, dt / 2));
      var drag = Math.exp(-gamma * dt);
      var noise = Math.sqrt(Math.max(0, temp * (1 - drag * drag) / masses[b]));
      v = [v[0] * drag + gauss() * noise, v[1] * drag + gauss() * noise, v[2] * drag + gauss() * noise];
      newVel[b] = v;
      kinetic += 0.5 * masses[b] * vdot(v, v);
    }
    coords = newCoords; vel = newVel; forces = newForces;
    if (step % Math.max(1, Math.floor(steps / 30)) === 0) {
      frames.push(cloneCoords(coords));
      series.push({
        step: step, kinetic: kinetic,
        temperature: n ? 2 * kinetic / (3 * n) : 0,
        potential: totalEnergy(seq, coords), rg: radiusOfGyration(coords)
      });
    }
  }
  return {
    coords: coords, frames: frames, series: series,
    energy: totalEnergy(seq, coords), rg: radiusOfGyration(coords),
    rmsf: rmsf(frames)
  };
}
function rmsf(frames) {
  if (!frames.length) return [];
  var n = frames[0].length, out = [];
  var aligned = frames.map(function (f) { return kabsch(f, frames[0]).transformed; });
  for (var i = 0; i < n; i++) {
    var meanPos = [0, 0, 0];
    aligned.forEach(function (f) { meanPos = vadd(meanPos, f[i]); });
    meanPos = vscale(meanPos, 1 / aligned.length);
    var t = 0;
    aligned.forEach(function (f) { var d = vsub(f[i], meanPos); t += vdot(d, d); });
    out.push(Math.sqrt(t / aligned.length));
  }
  return out;
}
function replicaExchange(seq, opts) {
  /* Small parallel-tempering run: replicas swap by Metropolis criterion. */
  opts = opts || {};
  seq = cleanSequence(seq);
  var temps = opts.temps || [0.3, 0.6, 1.0, 1.6, 2.4];
  var rounds = opts.rounds || 12;
  var rand = rng(opts.seed || 5);
  var replicas = temps.map(function (t, i) {
    var coords = initCoords(seq, i % 2 ? 'coil' : 'globule', (opts.seed || 5) + i * 17);
    return { temp: t, coords: coords, energy: totalEnergy(seq, coords), swaps: 0 };
  });
  var history = [];
  for (var round = 0; round < rounds; round++) {
    replicas.forEach(function (rep, i) {
      var res = anneal(seq, {
        coords: rep.coords, steps: opts.stepsPerRound || 250,
        t0: rep.temp, t1: rep.temp * 0.85, seed: Math.floor(rand() * 1e9)
      });
      rep.coords = res.coords; rep.energy = res.energy;
      void i;
    });
    for (var k = 0; k + 1 < replicas.length; k++) {
      var a = replicas[k], b = replicas[k + 1];
      var delta = (1 / a.temp - 1 / b.temp) * (b.energy - a.energy);
      if (delta <= 0 || rand() < Math.exp(-delta)) {
        var tmp = a.coords; a.coords = b.coords; b.coords = tmp;
        var te = a.energy; a.energy = b.energy; b.energy = te;
        a.swaps++; b.swaps++;
      }
    }
    history.push(replicas.map(function (r) { return Math.round(r.energy * 10) / 10; }));
  }
  var best = replicas.slice().sort(function (x, y) { return x.energy - y.energy; })[0];
  return { replicas: replicas, history: history, best: best };
}

/* ---------- Alignment ---------- */
function align(a, b, opts) {
  /* Needleman-Wunsch (global) or Smith-Waterman (local) with subst matrix. */
  opts = opts || {};
  a = cleanSequence(a); b = cleanSequence(b);
  var gap = (opts.gap === undefined) ? -3 : opts.gap;
  var local = !!opts.local;
  var n = a.length, m = b.length;
  var score = [], trace = [], i, j;
  for (i = 0; i <= n; i++) { score.push(new Array(m + 1).fill(0)); trace.push(new Array(m + 1).fill('')); }
  for (i = 1; i <= n; i++) { score[i][0] = local ? 0 : i * gap; trace[i][0] = 'U'; }
  for (j = 1; j <= m; j++) { score[0][j] = local ? 0 : j * gap; trace[0][j] = 'L'; }
  var bestI = n, bestJ = m, bestScore = -Infinity;
  for (i = 1; i <= n; i++) {
    for (j = 1; j <= m; j++) {
      var diag = score[i - 1][j - 1] + substitutionScore(a[i - 1], b[j - 1]);
      var up = score[i - 1][j] + gap;
      var left = score[i][j - 1] + gap;
      var best = Math.max(diag, up, left, local ? 0 : -Infinity);
      score[i][j] = best;
      trace[i][j] = best === diag ? 'D' : (best === up ? 'U' : (best === left ? 'L' : ''));
      if (local && best > bestScore) { bestScore = best; bestI = i; bestJ = j; }
    }
  }
  var endI = local ? bestI : n, endJ = local ? bestJ : m;
  var alA = '', alB = '', mid = '', identities = 0, positives = 0;
  i = endI; j = endJ;
  while (i > 0 || j > 0) {
    if (local && score[i][j] <= 0) break;
    var t = trace[i][j];
    if (t === 'D' || (i > 0 && j > 0 && t === '')) {
      alA = a[i - 1] + alA; alB = b[j - 1] + alB;
      if (a[i - 1] === b[j - 1]) { mid = '|' + mid; identities++; positives++; }
      else if (substitutionScore(a[i - 1], b[j - 1]) > 0) { mid = ':' + mid; positives++; }
      else mid = '.' + mid;
      i--; j--;
    } else if (t === 'U' || j === 0) {
      alA = a[i - 1] + alA; alB = '-' + alB; mid = ' ' + mid; i--;
    } else {
      alA = '-' + alA; alB = b[j - 1] + alB; mid = ' ' + mid; j--;
    }
  }
  var len = alA.length || 1;
  return {
    score: local ? bestScore : score[n][m],
    alignedA: alA, alignedB: alB, midline: mid,
    identity: identities / len, positives: positives / len,
    length: alA.length, identities: identities
  };
}
function sequenceIdentity(a, b) {
  a = cleanSequence(a); b = cleanSequence(b);
  var n = Math.min(a.length, b.length);
  if (!n) return 0;
  var hit = 0;
  for (var i = 0; i < n; i++) if (a[i] === b[i]) hit++;
  return hit / Math.max(a.length, b.length);
}
function hamming(a, b) {
  a = cleanSequence(a); b = cleanSequence(b);
  var n = Math.min(a.length, b.length), d = Math.abs(a.length - b.length);
  for (var i = 0; i < n; i++) if (a[i] !== b[i]) d++;
  return d;
}
function mutate(seq, pos, to) {
  seq = cleanSequence(seq);
  if (pos < 0 || pos >= seq.length || !RESIDUES[to]) return seq;
  return seq.slice(0, pos) + to + seq.slice(pos + 1);
}
function mutationEffect(seq, pos, to, coords) {
  seq = cleanSequence(seq);
  var from = seq[pos];
  if (!RESIDUES[from] || !RESIDUES[to]) return null;
  var mutant = mutate(seq, pos, to);
  var result = {
    from: from, to: to, pos: pos, mutant: mutant,
    dHydro: RESIDUES[to].hydropathy - RESIDUES[from].hydropathy,
    dCharge: RESIDUES[to].charge - RESIDUES[from].charge,
    dVolume: RESIDUES[to].volume - RESIDUES[from].volume,
    dMass: RESIDUES[to].mass - RESIDUES[from].mass,
    substScore: substitutionScore(from, to),
    dPI: isoelectricPoint(mutant) - isoelectricPoint(seq),
    dGravy: gravy(mutant) - gravy(seq)
  };
  if (coords) {
    result.ddG = totalEnergy(mutant, coords) - totalEnergy(seq, coords);
  } else {
    /* Burial-free estimate: hydrophobic core loss destabilises (示意). */
    result.ddG = -result.dHydro * 0.8 + Math.abs(result.dCharge) * 1.5 +
                 Math.abs(result.dVolume) / 60 - result.substScore * 0.3;
  }
  result.class = result.ddG > 2 ? 'destabilising' : (result.ddG < -1 ? 'stabilising' : 'tolerated');
  return result;
}
function saturationMutagenesis(seq, coords) {
  seq = cleanSequence(seq);
  var rows = [];
  for (var i = 0; i < seq.length; i++) {
    AA.forEach(function (to) {
      if (to !== seq[i]) rows.push(mutationEffect(seq, i, to, coords));
    });
  }
  return rows;
}
function analyse(seq) {
  seq = cleanSequence(seq);
  var ss = predictSecondary(seq);
  return {
    seq: seq, length: seq.length,
    mw: molecularWeight(seq), pI: isoelectricPoint(seq),
    charge7: netCharge(seq, 7), gravy: gravy(seq),
    aromaticity: aromaticity(seq), aliphatic: aliphaticIndex(seq),
    instability: instabilityIndex(seq),
    extinction: extinctionCoefficient(seq, true),
    composition: composition(seq),
    secondary: ss, secondaryFractions: secondaryFractions(ss),
    tmSegments: transmembraneSegments(seq),
    disorderMean: mean(disorderProfile(seq)),
    coiledCoil: coiledCoilScore(seq),
    signalPeptide: signalPeptideScore(seq),
    lowComplexity: lowComplexityRegions(seq)
  };
}

/* ---------- Catalog decoding / search (data parts, 示意 simulated) ----------
   Row schemas (arrays, compact on disk):
   sequences:   [id, name, family, organism, seq, mw, pI, gravy, foldClass]
   motifs3:     [tripeptide, hydroMean, helixMean, sheetMean, chargeSum, mass]
   motifs4:     [tetrapeptide, score, hydroMean, helixMean, sheetMean, klass]
   mutations:   [seqId, pos, from, to, dHydro, dCharge, ddG, klass]
   domains:     [id, name, family, consensus, length, foldClass, helixFrac, sheetFrac]
   residueMods: [code, baseAA, modification, massDelta, chargeDelta, hydroDelta, context] */
function decodeSequence(r) {
  return { id: r[0], name: r[1], family: r[2], organism: r[3], seq: r[4],
           length: r[4].length, mw: r[5], pI: r[6], gravy: r[7], foldClass: r[8] };
}
function catalogCounts() {
  var d = data();
  return {
    sequences: d.sequences.length, motifs3: d.motifs3.length,
    motifs4: d.motifs4.length, mutations: d.mutations.length,
    domains: d.domains.length, residueMods: d.residueMods.length,
    residues: AA.length
  };
}
function searchSequences(query, opts) {
  opts = opts || {};
  var q = String(query || '').toLowerCase();
  var rows = data().sequences;
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (opts.family && r[2] !== opts.family) continue;
    if (opts.foldClass && r[8] !== opts.foldClass) continue;
    if (opts.minLen && r[4].length < opts.minLen) continue;
    if (opts.maxLen && r[4].length > opts.maxLen) continue;
    if (q && (r[1] + ' ' + r[2] + ' ' + r[3] + ' ' + r[0]).toLowerCase().indexOf(q) < 0 &&
        r[4].indexOf(q.toUpperCase()) < 0) continue;
    out.push(decodeSequence(r));
    if (out.length >= (opts.limit || 60)) break;
  }
  return out;
}
function getSequence(id) {
  var rows = data().sequences;
  for (var i = 0; i < rows.length; i++) if (rows[i][0] === id) return decodeSequence(rows[i]);
  return null;
}
function randomSequence(seed) {
  var rows = data().sequences;
  if (!rows.length) return null;
  var rand = rng(seed || Math.floor(Math.random() * 1e9));
  return decodeSequence(rows[Math.floor(rand() * rows.length)]);
}
function families() {
  var seen = {};
  data().sequences.forEach(function (r) { seen[r[2]] = (seen[r[2]] || 0) + 1; });
  return Object.keys(seen).sort().map(function (k) { return { family: k, count: seen[k] }; });
}
function searchMotifs(query, opts) {
  opts = opts || {};
  var q = String(query || '').toUpperCase();
  var pool = q.length >= 4 ? data().motifs4 : data().motifs3;
  var out = [];
  for (var i = 0; i < pool.length; i++) {
    var r = pool[i];
    if (q && r[0].indexOf(q) < 0) continue;
    if (opts.minHelix !== undefined && r[3] < opts.minHelix) continue;
    out.push(q.length >= 4
      ? { motif: r[0], score: r[1], hydro: r[2], helix: r[3], sheet: r[4], klass: r[5] }
      : { motif: r[0], hydro: r[1], helix: r[2], sheet: r[3], charge: r[4], mass: r[5] });
    if (out.length >= (opts.limit || 60)) break;
  }
  return out;
}
function motifStats(motif) {
  motif = cleanSequence(motif);
  if (!motif.length) return null;
  var hydro = mean(motif.split('').map(function (c) { return RESIDUES[c].hydropathy; }));
  var helix = mean(motif.split('').map(function (c) { return RESIDUES[c].helix; }));
  var sheet = mean(motif.split('').map(function (c) { return RESIDUES[c].sheet; }));
  var inCatalog = searchMotifs(motif, { limit: 5 }).filter(function (m) { return m.motif === motif; })[0] || null;
  var occurrences = 0, scanned = 0;
  var rows = data().sequences;
  for (var i = 0; i < rows.length; i += 7) {
    scanned++;
    if (rows[i][4].indexOf(motif) >= 0) occurrences++;
  }
  return { motif: motif, hydro: hydro, helix: helix, sheet: sheet,
           catalog: inCatalog, sampledOccurrence: scanned ? occurrences / scanned : 0 };
}
function searchMutations(opts) {
  opts = opts || {};
  var rows = data().mutations, out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (opts.klass && r[7] !== opts.klass) continue;
    if (opts.from && r[2] !== opts.from) continue;
    if (opts.to && r[3] !== opts.to) continue;
    if (opts.minDdG !== undefined && r[6] < opts.minDdG) continue;
    out.push({ seqId: r[0], pos: r[1], from: r[2], to: r[3], dHydro: r[4],
               dCharge: r[5], ddG: r[6], klass: r[7] });
    if (out.length >= (opts.limit || 60)) break;
  }
  return out;
}
function searchDomains(query, opts) {
  opts = opts || {};
  var q = String(query || '').toLowerCase();
  var rows = data().domains, out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (q && (r[1] + ' ' + r[2] + ' ' + r[3]).toLowerCase().indexOf(q) < 0) continue;
    out.push({ id: r[0], name: r[1], family: r[2], consensus: r[3], length: r[4],
               foldClass: r[5], helixFrac: r[6], sheetFrac: r[7] });
    if (out.length >= (opts.limit || 60)) break;
  }
  return out;
}
function searchResidueMods(query, opts) {
  opts = opts || {};
  var q = String(query || '').toLowerCase();
  var rows = data().residueMods, out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (opts.base && r[1] !== opts.base) continue;
    if (q && (r[0] + ' ' + r[2] + ' ' + r[6]).toLowerCase().indexOf(q) < 0) continue;
    out.push({ code: r[0], base: r[1], modification: r[2], massDelta: r[3],
               chargeDelta: r[4], hydroDelta: r[5], context: r[6] });
    if (out.length >= (opts.limit || 60)) break;
  }
  return out;
}
function catalogStats() {
  var d = data();
  var lens = d.sequences.map(function (r) { return r[4].length; });
  var pis = d.sequences.map(function (r) { return r[6]; });
  var gravies = d.sequences.map(function (r) { return r[7]; });
  var ddgs = d.mutations.map(function (r) { return r[6]; });
  return {
    counts: catalogCounts(),
    length: { mean: mean(lens), median: median(lens), min: Math.min.apply(null, lens.concat([0])),
              max: Math.max.apply(null, lens.concat([0])), p90: quantile(lens, 0.9) },
    pI: { mean: mean(pis), stdev: stdev(pis) },
    gravy: { mean: mean(gravies), stdev: stdev(gravies) },
    mutationDdG: { mean: mean(ddgs), p10: quantile(ddgs, 0.1), p90: quantile(ddgs, 0.9) },
    families: families().slice(0, 12)
  };
}
function nearestSequences(seq, limit) {
  /* K-mer cosine nearest neighbours over a stride sample of the catalog. */
  seq = cleanSequence(seq);
  var target = kmerCounts(seq, 3);
  var targetNorm = Math.sqrt(Object.keys(target).reduce(function (t, k) { return t + target[k] * target[k]; }, 0)) || 1;
  var rows = data().sequences, scored = [];
  var stride = Math.max(1, Math.floor(rows.length / 4000));
  for (var i = 0; i < rows.length; i += stride) {
    var km = kmerCounts(rows[i][4], 3);
    var dot = 0, norm = 0;
    Object.keys(km).forEach(function (k) {
      norm += km[k] * km[k];
      if (target[k]) dot += target[k] * km[k];
    });
    scored.push({ entry: decodeSequence(rows[i]), similarity: dot / (targetNorm * (Math.sqrt(norm) || 1)) });
  }
  scored.sort(function (a, b) { return b.similarity - a.similarity; });
  return scored.slice(0, limit || 8);
}

var Core = {
  AA: AA, RESIDUES: RESIDUES, RESIDUE_ROWS: RESIDUE_ROWS, CODONS: CODONS,
  CODON_USAGE: CODON_USAGE, PAIR: PAIR, SUBST: SUBST, BOND: BOND,
  clamp: clamp, rng: rng, mean: mean, stdev: stdev, median: median, quantile: quantile,
  pairEnergy: pairEnergy, substitutionScore: substitutionScore,
  cleanSequence: cleanSequence, validateSequence: validateSequence,
  composition: composition, molecularWeight: molecularWeight, netCharge: netCharge,
  isoelectricPoint: isoelectricPoint, gravy: gravy, aromaticity: aromaticity,
  aliphaticIndex: aliphaticIndex, extinctionCoefficient: extinctionCoefficient,
  instabilityIndex: instabilityIndex, chargeProfile: chargeProfile,
  hydropathyProfile: hydropathyProfile, propensityProfile: propensityProfile,
  predictSecondary: predictSecondary, secondaryFractions: secondaryFractions,
  transmembraneSegments: transmembraneSegments, disorderProfile: disorderProfile,
  coiledCoilScore: coiledCoilScore, signalPeptideScore: signalPeptideScore,
  lowComplexityRegions: lowComplexityRegions, kmerCounts: kmerCounts,
  findMotif: findMotif, translate: translate, backTranslate: backTranslate,
  gcContent: gcContent, codonAdaptationIndex: codonAdaptationIndex,
  initHelix: initHelix, initExtended: initExtended, initSheet: initSheet,
  initRandomCoil: initRandomCoil, initGlobule: initGlobule, initCoords: initCoords,
  centroid: centroid, cloneCoords: cloneCoords, dist: dist,
  radiusOfGyration: radiusOfGyration, endToEnd: endToEnd, contactMap: contactMap,
  contacts: contacts, contactOrder: contactOrder, sasaProxy: sasaProxy,
  bondAngles: bondAngles, dihedrals: dihedrals,
  assignSecondaryFromCoords: assignSecondaryFromCoords,
  rmsd: rmsd, kabsch: kabsch, kabschRmsd: kabschRmsd, tmScore: tmScore, gdtTs: gdtTs,
  energyComponents: energyComponents, totalEnergy: totalEnergy,
  rotateAroundAxis: rotateAroundAxis, pivotMove: pivotMove, crankshaftMove: crankshaftMove,
  anneal: anneal, minimise: minimise, computeForces: computeForces, runMD: runMD,
  rmsf: rmsf, replicaExchange: replicaExchange,
  align: align, sequenceIdentity: sequenceIdentity, hamming: hamming,
  mutate: mutate, mutationEffect: mutationEffect,
  saturationMutagenesis: saturationMutagenesis, analyse: analyse,
  catalogCounts: catalogCounts, searchSequences: searchSequences,
  getSequence: getSequence, randomSequence: randomSequence, families: families,
  searchMotifs: searchMotifs, motifStats: motifStats, searchMutations: searchMutations,
  searchDomains: searchDomains, searchResidueMods: searchResidueMods,
  catalogStats: catalogStats, nearestSequences: nearestSequences, data: data
};
if (typeof window !== 'undefined') {
  window.SING = window.SING || {};
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.protCore = Core;
}
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})();
