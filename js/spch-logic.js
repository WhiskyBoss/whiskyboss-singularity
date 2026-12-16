/* WhiskyBoss Singularity #1005 — Speech engine (spch)
   Formant speech synthesis from mathematics: phoneme inventory with
   formant targets, grapheme-to-phoneme rules, dictionary lookup over the
   catalog in spch-data-*.js, prosody planning (declination / accent /
   phrase-final contours), coarticulation smoothing through the diphone
   transition catalog, Klatt-style cascade resonators driven by a glottal
   source plus frication noise, headless PCM rendering, WAV encoding and
   DFT spectrogram analysis. No external dependencies.
   Copyright (c) WhiskyBoss, All Rights Reserved. */
(function (global) {
'use strict';

/* ------------------------------------------------------------------ */
/* Phoneme inventory. Formants F1..F3 (Hz) and bandwidths are classic  */
/* adult-male targets (Peterson & Barney / Klatt tables), scaled at   */
/* render time by the voice formant factor. dur = intrinsic duration  */
/* in ms at rate 1. amp = relative amplitude. noise = frication level.*/
/* ------------------------------------------------------------------ */
var PHONEMES = {
  IY:{kind:'vowel',f:[270,2290,3010],bw:[60,90,120],dur:95,amp:1.0,voiced:1,noise:0,height:'high',back:'front',round:0},
  IH:{kind:'vowel',f:[390,1990,2550],bw:[70,100,140],dur:75,amp:0.92,voiced:1,noise:0,height:'high',back:'front',round:0},
  EH:{kind:'vowel',f:[530,1840,2480],bw:[80,110,150],dur:85,amp:0.98,voiced:1,noise:0,height:'mid',back:'front',round:0},
  AE:{kind:'vowel',f:[660,1720,2410],bw:[90,120,160],dur:110,amp:1.0,voiced:1,noise:0,height:'low',back:'front',round:0},
  AA:{kind:'vowel',f:[730,1090,2440],bw:[90,110,160],dur:110,amp:1.0,voiced:1,noise:0,height:'low',back:'back',round:0},
  AO:{kind:'vowel',f:[570,840,2410],bw:[80,100,150],dur:115,amp:0.98,voiced:1,noise:0,height:'mid',back:'back',round:1},
  UH:{kind:'vowel',f:[440,1020,2240],bw:[70,100,140],dur:80,amp:0.9,voiced:1,noise:0,height:'high',back:'back',round:1},
  UW:{kind:'vowel',f:[300,870,2240],bw:[60,90,130],dur:100,amp:0.95,voiced:1,noise:0,height:'high',back:'back',round:1},
  AH:{kind:'vowel',f:[640,1190,2390],bw:[90,110,160],dur:80,amp:0.95,voiced:1,noise:0,height:'mid',back:'central',round:0},
  ER:{kind:'vowel',f:[490,1350,1690],bw:[80,110,150],dur:100,amp:0.95,voiced:1,noise:0,height:'mid',back:'central',round:0,rhotic:1},
  AX:{kind:'vowel',f:[500,1200,2400],bw:[90,120,170],dur:55,amp:0.7,voiced:1,noise:0,height:'mid',back:'central',round:0,schwa:1},
  EY:{kind:'diphthong',f:[530,1840,2480],f2:[390,1990,2550],bw:[80,110,150],dur:130,amp:1.0,voiced:1,noise:0},
  AY:{kind:'diphthong',f:[730,1090,2440],f2:[390,1990,2550],bw:[90,110,160],dur:150,amp:1.0,voiced:1,noise:0},
  AW:{kind:'diphthong',f:[730,1090,2440],f2:[440,1020,2240],bw:[90,110,160],dur:150,amp:1.0,voiced:1,noise:0},
  OY:{kind:'diphthong',f:[570,840,2410],f2:[390,1990,2550],bw:[80,100,150],dur:150,amp:1.0,voiced:1,noise:0},
  OW:{kind:'diphthong',f:[570,840,2410],f2:[440,1020,2240],bw:[80,100,150],dur:130,amp:0.98,voiced:1,noise:0},
  P:{kind:'stop',f:[400,1100,2400],bw:[90,120,170],dur:70,amp:0.55,voiced:0,noise:0.25,place:'bilabial',burst:900},
  B:{kind:'stop',f:[400,1100,2400],bw:[90,120,170],dur:60,amp:0.6,voiced:1,noise:0.12,place:'bilabial',burst:800},
  T:{kind:'stop',f:[400,1700,2600],bw:[90,120,170],dur:70,amp:0.55,voiced:0,noise:0.35,place:'alveolar',burst:3800},
  D:{kind:'stop',f:[400,1700,2600],bw:[90,120,170],dur:55,amp:0.6,voiced:1,noise:0.15,place:'alveolar',burst:3200},
  K:{kind:'stop',f:[400,1900,2600],bw:[90,120,170],dur:75,amp:0.55,voiced:0,noise:0.3,place:'velar',burst:2300},
  G:{kind:'stop',f:[400,1900,2600],bw:[90,120,170],dur:60,amp:0.6,voiced:1,noise:0.13,place:'velar',burst:2000},
  F:{kind:'fricative',f:[450,1400,2600],bw:[120,180,240],dur:110,amp:0.5,voiced:0,noise:0.85,place:'labiodental',fric:6500},
  V:{kind:'fricative',f:[450,1400,2600],bw:[120,180,240],dur:85,amp:0.55,voiced:1,noise:0.55,place:'labiodental',fric:5500},
  TH:{kind:'fricative',f:[450,1500,2600],bw:[120,180,240],dur:100,amp:0.45,voiced:0,noise:0.7,place:'dental',fric:7000},
  DH:{kind:'fricative',f:[450,1500,2600],bw:[120,180,240],dur:75,amp:0.5,voiced:1,noise:0.4,place:'dental',fric:6000},
  S:{kind:'fricative',f:[450,1600,2700],bw:[120,180,240],dur:125,amp:0.65,voiced:0,noise:1.0,place:'alveolar',fric:7500},
  Z:{kind:'fricative',f:[450,1600,2700],bw:[120,180,240],dur:95,amp:0.6,voiced:1,noise:0.7,place:'alveolar',fric:6500},
  SH:{kind:'fricative',f:[450,1800,2600],bw:[120,180,240],dur:130,amp:0.65,voiced:0,noise:0.95,place:'postalveolar',fric:4200},
  ZH:{kind:'fricative',f:[450,1800,2600],bw:[120,180,240],dur:100,amp:0.6,voiced:1,noise:0.65,place:'postalveolar',fric:3800},
  HH:{kind:'fricative',f:[500,1300,2500],bw:[140,200,260],dur:70,amp:0.45,voiced:0,noise:0.5,place:'glottal',fric:2500},
  CH:{kind:'affricate',f:[450,1800,2600],bw:[120,180,240],dur:125,amp:0.6,voiced:0,noise:0.9,place:'postalveolar',fric:4300,closure:45},
  JH:{kind:'affricate',f:[450,1800,2600],bw:[120,180,240],dur:105,amp:0.6,voiced:1,noise:0.6,place:'postalveolar',fric:3900,closure:35},
  M:{kind:'nasal',f:[270,1000,2300],bw:[80,140,200],dur:85,amp:0.75,voiced:1,noise:0,place:'bilabial',nasal:250},
  N:{kind:'nasal',f:[270,1400,2400],bw:[80,140,200],dur:75,amp:0.75,voiced:1,noise:0,place:'alveolar',nasal:280},
  NG:{kind:'nasal',f:[270,1700,2500],bw:[80,140,200],dur:90,amp:0.75,voiced:1,noise:0,place:'velar',nasal:300},
  L:{kind:'liquid',f:[360,1300,2600],bw:[80,120,180],dur:75,amp:0.85,voiced:1,noise:0,place:'alveolar'},
  R:{kind:'liquid',f:[470,1200,1600],bw:[80,120,180],dur:80,amp:0.85,voiced:1,noise:0,place:'postalveolar',rhotic:1},
  W:{kind:'glide',f:[300,700,2200],bw:[70,110,170],dur:70,amp:0.85,voiced:1,noise:0,place:'bilabial',round:1},
  Y:{kind:'glide',f:[270,2300,3000],bw:[60,100,150],dur:65,amp:0.85,voiced:1,noise:0,place:'palatal'},
  SIL:{kind:'silence',f:[500,1200,2400],bw:[120,180,260],dur:120,amp:0,voiced:0,noise:0}
};
var PHONEME_LIST = Object.keys(PHONEMES);
var VOWELS = PHONEME_LIST.filter(function (p) {
  return PHONEMES[p].kind === 'vowel' || PHONEMES[p].kind === 'diphthong';
});
function isVowel(p) { return VOWELS.indexOf(p) >= 0; }
function phonemeInfo(p) { return PHONEMES[p] || null; }

/* Voice presets built into the core (catalog adds thousands more). */
var BUILTIN_VOICES = [
  {name:'Boss Baritone',baseF0:98,formantScale:0.92,breathiness:0.08,nasal:0.1,rate:0.96,brightness:0.9},
  {name:'Neutral Narrator',baseF0:120,formantScale:1.0,breathiness:0.05,nasal:0.08,rate:1.0,brightness:1.0},
  {name:'Bright Alto',baseF0:196,formantScale:1.12,breathiness:0.1,nasal:0.06,rate:1.02,brightness:1.1},
  {name:'Soprano Guide',baseF0:247,formantScale:1.2,breathiness:0.12,nasal:0.05,rate:1.0,brightness:1.15},
  {name:'Whisky Elder',baseF0:85,formantScale:0.88,breathiness:0.2,nasal:0.15,rate:0.88,brightness:0.8},
  {name:'Childlike Sprite',baseF0:320,formantScale:1.35,breathiness:0.08,nasal:0.1,rate:1.08,brightness:1.2},
  {name:'Robot Announcer',baseF0:110,formantScale:0.98,breathiness:0.0,nasal:0.3,rate:0.94,brightness:0.85,monotone:0.85},
  {name:'Radio Host',baseF0:132,formantScale:1.02,breathiness:0.04,nasal:0.12,rate:1.06,brightness:1.08}
];
var EMOTIONS = {
  neutral:{f0:1.0,range:1.0,rate:1.0,amp:1.0,breath:0.0},
  happy:{f0:1.12,range:1.35,rate:1.06,amp:1.05,breath:0.02},
  sad:{f0:0.88,range:0.65,rate:0.86,amp:0.85,breath:0.08},
  angry:{f0:1.08,range:1.5,rate:1.1,amp:1.2,breath:0.0},
  calm:{f0:0.96,range:0.8,rate:0.92,amp:0.92,breath:0.05},
  excited:{f0:1.2,range:1.6,rate:1.16,amp:1.12,breath:0.03},
  whisper:{f0:1.0,range:0.5,rate:0.9,amp:0.55,breath:0.85,voiceless:1},
  formal:{f0:0.98,range:0.85,rate:0.94,amp:1.0,breath:0.0}
};

/* ------------------------- small utilities ------------------------- */
function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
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

/* ------------------------- catalog access -------------------------- */
function catalog() {
  return global.__SING_DATA_SPCH__ || {dict:[],sentences:[],voices:[],prosody:[],diphones:[]};
}
var _dictMap = null;
var _dictSize = -1;
function dictMap() {
  var d = catalog().dict;
  if (_dictMap && _dictSize === d.length) return _dictMap;
  _dictMap = Object.create(null);
  for (var i = 0; i < d.length; i++) {
    var e = d[i];
    if (!_dictMap[e[0]]) _dictMap[e[0]] = e;
  }
  _dictSize = d.length;
  return _dictMap;
}
function lookupWord(word) {
  if (!word) return null;
  var w = String(word).toLowerCase().replace(/[^a-z'-]/g, '');
  var e = dictMap()[w];
  if (!e) return null;
  return {word:e[0], phonemes:e[1].split(' '), stress:e[2], syllables:e[3],
          rank:e[4], pos:e[5], gloss:e[6] || ''};
}
function dictionaryStats() {
  var d = catalog().dict;
  var pos = {};
  var syll = 0;
  for (var i = 0; i < d.length; i++) {
    pos[d[i][5]] = (pos[d[i][5]] || 0) + 1;
    syll += d[i][3];
  }
  return {entries:d.length, avgSyllables:d.length ? syll / d.length : 0, byPos:pos,
          sentences:catalog().sentences.length, voices:catalog().voices.length,
          prosodyPresets:catalog().prosody.length, diphones:catalog().diphones.length};
}
function dictionarySearch(query, limit) {
  limit = limit || 25;
  var q = String(query || '').toLowerCase();
  var d = catalog().dict;
  var out = [];
  if (!q) return out;
  var i, e;
  for (i = 0; i < d.length && out.length < limit; i++) {
    e = d[i];
    if (e[0].indexOf(q) === 0) out.push(entryToObj(e));
  }
  if (out.length < limit) {
    for (i = 0; i < d.length && out.length < limit; i++) {
      e = d[i];
      if (e[0].indexOf(q) > 0 || (e[6] && e[6].indexOf(q) >= 0)) out.push(entryToObj(e));
    }
  }
  return out;
}
function entryToObj(e) {
  return {word:e[0], phonemes:e[1].split(' '), stress:e[2], syllables:e[3],
          rank:e[4], pos:e[5], gloss:e[6] || ''};
}
function sentenceSearch(query, limit) {
  limit = limit || 20;
  var q = String(query || '').toLowerCase();
  var s = catalog().sentences;
  var out = [];
  for (var i = 0; i < s.length && out.length < limit; i++) {
    if (!q || s[i][0].toLowerCase().indexOf(q) >= 0) {
      out.push({text:s[i][0], phonemes:s[i][1].split(' '), type:s[i][2], words:s[i][3]});
    }
  }
  return out;
}
function randomSentence(seed) {
  var s = catalog().sentences;
  if (!s.length) return null;
  var i = Math.abs(seed == null ? Math.floor(Math.random() * s.length)
                                : hashString(String(seed)) % s.length);
  var e = s[i];
  return {text:e[0], phonemes:e[1].split(' '), type:e[2], words:e[3], index:i};
}
function voiceSearch(query, limit) {
  limit = limit || 20;
  var q = String(query || '').toLowerCase();
  var v = catalog().voices;
  var out = [];
  for (var i = 0; i < v.length && out.length < limit; i++) {
    if (!q || v[i][0].toLowerCase().indexOf(q) >= 0) out.push(voiceToObj(v[i]));
  }
  return out;
}
function voiceToObj(v) {
  return {name:v[0], baseF0:v[1], formantScale:v[2], breathiness:v[3],
          nasal:v[4], rate:v[5], brightness:v[6]};
}
function getVoice(nameOrIndex) {
  if (typeof nameOrIndex === 'number') {
    var v = catalog().voices;
    if (v.length) return voiceToObj(v[((nameOrIndex % v.length) + v.length) % v.length]);
    return BUILTIN_VOICES[((nameOrIndex % BUILTIN_VOICES.length) + BUILTIN_VOICES.length) % BUILTIN_VOICES.length];
  }
  if (nameOrIndex && typeof nameOrIndex === 'object') return nameOrIndex;
  var i;
  for (i = 0; i < BUILTIN_VOICES.length; i++) {
    if (BUILTIN_VOICES[i].name === nameOrIndex) return BUILTIN_VOICES[i];
  }
  var found = voiceSearch(nameOrIndex, 1);
  return found.length ? found[0] : BUILTIN_VOICES[1];
}
function prosodyPresetSearch(query, limit) {
  limit = limit || 20;
  var q = String(query || '').toLowerCase();
  var p = catalog().prosody;
  var out = [];
  for (var i = 0; i < p.length && out.length < limit; i++) {
    if (!q || p[i][0].toLowerCase().indexOf(q) >= 0) {
      out.push({name:p[i][0], emotion:p[i][1], f0Scale:p[2] === undefined ? p[i][2] : p[i][2],
                range:p[i][3], rate:p[i][4], pauseScale:p[i][5]});
    }
  }
  return out;
}
var _diphoneMap = null;
function diphoneTransition(a, b) {
  var d = catalog().diphones;
  if (d.length) {
    if (!_diphoneMap || _diphoneMap._n !== d.length) {
      _diphoneMap = Object.create(null);
      for (var i = 0; i < d.length; i++) _diphoneMap[d[i][0] + '>' + d[i][1]] = d[i];
      _diphoneMap._n = d.length;
    }
    var e = _diphoneMap[a + '>' + b];
    if (e) return {from:a, to:b, transitionMs:e[2], locusF1:e[3], locusF2:e[4], coartic:e[5]};
  }
  var pa = PHONEMES[a] || PHONEMES.AX;
  var pb = PHONEMES[b] || PHONEMES.AX;
  var base = (pa.kind === 'stop' || pb.kind === 'stop') ? 28 : 45;
  if (isVowel(a) && isVowel(b)) base = 70;
  return {from:a, to:b, transitionMs:base,
          locusF1:Math.round((pa.f[0] + pb.f[0]) / 2),
          locusF2:Math.round((pa.f[1] + pb.f[1]) / 2), coartic:0.5};
}

/* ---------------------- text normalization ------------------------- */
var ONES = ['zero','one','two','three','four','five','six','seven','eight','nine','ten',
  'eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
var TENS = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
function numberToWords(n) {
  n = Math.floor(Math.abs(n));
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' +
    (n % 100 ? ' ' + numberToWords(n % 100) : '');
  if (n < 1000000) return numberToWords(Math.floor(n / 1000)) + ' thousand' +
    (n % 1000 ? ' ' + numberToWords(n % 1000) : '');
  if (n < 1000000000) return numberToWords(Math.floor(n / 1000000)) + ' million' +
    (n % 1000000 ? ' ' + numberToWords(n % 1000000) : '');
  return numberToWords(Math.floor(n / 1000000000)) + ' billion' +
    (n % 1000000000 ? ' ' + numberToWords(n % 1000000000) : '');
}
function ordinalToWords(n) {
  var w = numberToWords(n).split(' ');
  var last = w[w.length - 1];
  var irr = {one:'first',two:'second',three:'third',five:'fifth',eight:'eighth',
             nine:'ninth',twelve:'twelfth'};
  if (irr[last]) w[w.length - 1] = irr[last];
  else if (/y$/.test(last)) w[w.length - 1] = last.slice(0, -1) + 'ieth';
  else w[w.length - 1] = last + 'th';
  return w.join(' ');
}
var ABBREV = {mr:'mister',mrs:'missus',ms:'miss',dr:'doctor',st:'street',ave:'avenue',
  etc:'et cetera',vs:'versus',approx:'approximately',dept:'department',govt:'government',
  inc:'incorporated',ltd:'limited',prof:'professor',sr:'senior',jr:'junior',fig:'figure',
  no:'number',vol:'volume',pp:'pages',jan:'january',feb:'february',mar:'march',
  apr:'april',jun:'june',jul:'july',aug:'august',sep:'september',sept:'september',
  oct:'october',nov:'november',dec:'december',mon:'monday',tue:'tuesday',wed:'wednesday',
  thu:'thursday',fri:'friday',sat:'saturday',sun:'sunday',km:'kilometers',kg:'kilograms',
  cm:'centimeters',mm:'millimeters',hz:'hertz',khz:'kilohertz',mb:'megabytes',
  gb:'gigabytes',usd:'dollars',twd:'taiwan dollars',ai:'a i',tts:'text to speech'};
function normalizeText(text) {
  var t = ' ' + String(text == null ? '' : text) + ' ';
  t = t.replace(/(\d+)\.(\d+)/g, function (m, a, b) {
    return ' ' + numberToWords(+a) + ' point ' +
      b.split('').map(function (d) { return ONES[+d]; }).join(' ') + ' ';
  });
  t = t.replace(/(\d+)(st|nd|rd|th)\b/gi, function (m, a) { return ' ' + ordinalToWords(+a) + ' '; });
  t = t.replace(/\$(\d[\d,]*)/g, function (m, a) {
    return ' ' + numberToWords(parseInt(a.replace(/,/g, ''), 10)) + ' dollars ';
  });
  t = t.replace(/(\d[\d,]*)%/g, function (m, a) {
    return ' ' + numberToWords(parseInt(a.replace(/,/g, ''), 10)) + ' percent ';
  });
  t = t.replace(/\b\d[\d,]*\b/g, function (m) {
    return ' ' + numberToWords(parseInt(m.replace(/,/g, ''), 10)) + ' ';
  });
  t = t.replace(/&/g, ' and ').replace(/\+/g, ' plus ').replace(/=/g, ' equals ')
       .replace(/@/g, ' at ').replace(/#/g, ' number ').replace(/\*/g, ' star ');
  t = t.replace(/\b([A-Za-z]+)\./g, function (m, w) {
    var lw = w.toLowerCase();
    return ABBREV[lw] ? ABBREV[lw] : m;
  });
  return t.replace(/\s+/g, ' ').trim();
}
function tokenize(text) {
  var norm = normalizeText(text);
  var tokens = [];
  var re = /([A-Za-z]+(?:'[A-Za-z]+)?)|([.!?;:,])|(\S)/g;
  var m;
  while ((m = re.exec(norm)) !== null) {
    if (m[1]) tokens.push({type:'word', text:m[1].toLowerCase()});
    else if (m[2]) tokens.push({type:'punct', text:m[2]});
  }
  return tokens;
}

/* ------------------- grapheme-to-phoneme rules --------------------- */
/* Ordered longest-match rules; context checked by lookahead chars.   */
var G2P_RULES = [
  ['tion',['SH','AH','N']],['sion',['ZH','AH','N']],['cian',['SH','AH','N']],
  ['ture',['CH','ER']],['ough',['OW']],['augh',['AO']],['eigh',['EY']],
  ['igh',['AY']],['sch',['S','K']],['chr',['K','R']],['ph',['F']],
  ['sh',['SH']],['ch',['CH']],['th',['TH']],['wh',['W']],['ck',['K']],
  ['ng',['NG']],['qu',['K','W']],['wr',['R']],['kn',['N']],['gn',['N']],
  ['mb',['M']],['dg',['JH']],['tch',['CH']],['dge',['JH']],
  ['ee',['IY']],['ea',['IY']],['ai',['EY']],['ay',['EY']],['oa',['OW']],
  ['ow',['OW']],['oo',['UW']],['ou',['AW']],['oi',['OY']],['oy',['OY']],
  ['au',['AO']],['aw',['AO']],['eu',['Y','UW']],['ew',['Y','UW']],
  ['ie',['IY']],['ei',['EY']],['ey',['IY']],['ue',['UW']],['ui',['UW']],
  ['er',['ER']],['ir',['ER']],['ur',['ER']],['ar',['AA','R']],['or',['AO','R']],
  ['x',['K','S']],['j',['JH']],['v',['V']],['z',['Z']],['q',['K']],
  ['b',['B']],['d',['D']],['f',['F']],['h',['HH']],['k',['K']],
  ['l',['L']],['m',['M']],['n',['N']],['p',['P']],['r',['R']],
  ['s',['S']],['t',['T']],['w',['W']],['y',['Y']]
];
var LETTER_VOWEL = {a:'AE',e:'EH',i:'IH',o:'AA',u:'AH'};
var LONG_VOWEL = {a:'EY',e:'IY',i:'AY',o:'OW',u:'Y UW'};
function g2p(word) {
  var w = String(word || '').toLowerCase().replace(/[^a-z']/g, '');
  if (!w) return [];
  w = w.replace(/'s$/, 'S').replace(/n't$/, 'NT').replace(/'re$/, 'ER')
       .replace(/'ve$/, 'V').replace(/'ll$/, 'L').replace(/'d$/, 'D')
       .replace(/'/g, '');
  var out = [];
  var i = 0;
  var n = w.length;
  while (i < n) {
    var rest = w.slice(i);
    var ch = w[i];
    /* silent-e long vowel: a_e, i_e, o_e, u_e, e_e */
    if ('aeiou'.indexOf(ch) >= 0 && i + 2 < n && w[i + 2] === 'e' &&
        'bcdfgklmnprstvz'.indexOf(w[i + 1]) >= 0 &&
        (i + 3 >= n || 'aeiou'.indexOf(w[i + 3]) < 0)) {
      var lv = LONG_VOWEL[ch].split(' ');
      for (var q = 0; q < lv.length; q++) out.push(lv[q]);
      i += 1;
      continue;
    }
    if (ch === 'e' && i === n - 1 && out.length > 1) { i += 1; continue; }
    if (ch === 'c') {
      var nx = w[i + 1] || '';
      out.push('eiy'.indexOf(nx) >= 0 ? 'S' : 'K');
      i += 1; continue;
    }
    if (ch === 'g') {
      var ng = w[i + 1] || '';
      out.push('eiy'.indexOf(ng) >= 0 && i > 0 ? 'JH' : 'G');
      i += 1; continue;
    }
    if (ch === 'y') {
      if (i === n - 1 && n > 1) out.push('IY');
      else if (i === 0) out.push('Y');
      else out.push('IH');
      i += 1; continue;
    }
    if ('aeiou'.indexOf(ch) >= 0) {
      var matched = false;
      for (var r = 0; r < G2P_RULES.length; r++) {
        var pat = G2P_RULES[r][0];
        if (pat.length > 1 && rest.indexOf(pat) === 0) {
          var phs = G2P_RULES[r][1];
          for (var s = 0; s < phs.length; s++) out.push(phs[s]);
          i += pat.length;
          matched = true;
          break;
        }
      }
      if (matched) continue;
      out.push(LETTER_VOWEL[ch]);
      i += 1; continue;
    }
    var hit = false;
    for (var r2 = 0; r2 < G2P_RULES.length; r2++) {
      var pat2 = G2P_RULES[r2][0];
      if (rest.indexOf(pat2) === 0) {
        var phs2 = G2P_RULES[r2][1];
        for (var s2 = 0; s2 < phs2.length; s2++) out.push(phs2[s2]);
        i += pat2.length;
        hit = true;
        break;
      }
    }
    if (!hit) i += 1;
    /* collapse doubled consonants: "ball" -> B AE L */
    if (i < n && w[i] === ch && 'bcdfgklmnprstz'.indexOf(ch) >= 0) i += 1;
  }
  if (!out.some(isVowel)) out.splice(Math.floor(out.length / 2), 0, 'AX');
  return out;
}
function countSyllables(phonemes) {
  var c = 0;
  for (var i = 0; i < phonemes.length; i++) if (isVowel(phonemes[i])) c++;
  return Math.max(1, c);
}
function syllabify(phonemes) {
  var syllables = [];
  var cur = [];
  for (var i = 0; i < phonemes.length; i++) {
    cur.push(phonemes[i]);
    if (isVowel(phonemes[i])) {
      /* look ahead: single intervocalic consonant starts next syllable */
      var j = i + 1;
      var cons = 0;
      while (j < phonemes.length && !isVowel(phonemes[j])) { cons++; j++; }
      if (j >= phonemes.length) {
        while (i + 1 < phonemes.length) { i++; cur.push(phonemes[i]); }
      } else if (cons >= 2) {
        i++; cur.push(phonemes[i]);
      }
      syllables.push(cur);
      cur = [];
    }
  }
  if (cur.length) {
    if (syllables.length) syllables[syllables.length - 1] =
      syllables[syllables.length - 1].concat(cur);
    else syllables.push(cur);
  }
  return syllables;
}
var FUNCTION_WORDS = {};
('the of and a to in is you that it he was for on are with as i his they be at one have this from or had by but what some we can out other were all there when up your how said an each she which their if will about then them would so these her into than its over under after before between through during each other more most such only own same too very just should now').split(' ')
  .forEach(function (w) { FUNCTION_WORDS[w] = 1; });
function transcribeWord(word) {
  var entry = lookupWord(word);
  if (entry) {
    return {word:word, phonemes:entry.phonemes, stress:entry.stress,
            syllables:entry.syllables, pos:entry.pos, gloss:entry.gloss,
            source:'dictionary', content:!FUNCTION_WORDS[word]};
  }
  /* morphological fallback: strip common suffix, look up stem */
  var suffixes = [['ing',['IH','NG']],['edly',['AH','D','L','IY']],
    ['ed',['T']],['es',['AH','Z']],['ly',['L','IY']],['er',['ER']],
    ['est',['AH','S','T']],['ness',['N','AH','S']],['s',['S']]];
  for (var i = 0; i < suffixes.length; i++) {
    var suf = suffixes[i][0];
    if (word.length > suf.length + 2 && word.slice(-suf.length) === suf) {
      var stem = lookupWord(word.slice(0, -suf.length)) ||
                 lookupWord(word.slice(0, -suf.length) + 'e');
      if (stem) {
        var ph = stem.phonemes.concat(suffixes[i][1]);
        return {word:word, phonemes:ph, stress:stem.stress,
                syllables:countSyllables(ph), pos:stem.pos, gloss:stem.gloss,
                source:'morphology', content:!FUNCTION_WORDS[word]};
      }
    }
  }
  var ph2 = g2p(word);
  return {word:word, phonemes:ph2, stress:0, syllables:countSyllables(ph2),
          pos:'unknown', gloss:'', source:'g2p', content:!FUNCTION_WORDS[word]};
}
function transcribe(text) {
  var tokens = tokenize(text);
  var out = [];
  for (var i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'word') out.push(transcribeWord(tokens[i].text));
    else out.push({word:tokens[i].text, phonemes:[], punct:tokens[i].text,
                   syllables:0, source:'punct', content:false});
  }
  return out;
}
function phonemeString(text) {
  return transcribe(text).map(function (w) {
    return w.punct ? w.punct : w.phonemes.join(' ');
  }).join(' | ');
}

/* --------------------------- prosody ------------------------------- */
/* Build a segment plan: one entry per phoneme (plus SIL pauses) with
   duration, F0 endpoints, amplitude and accent flags. Intonation:
   declination across the phrase, pitch accent on stressed syllables
   of content words, pre-boundary lengthening, final lowering for
   statements and final rise for questions. */
function sentenceTypeOf(text) {
  var t = String(text || '').trim();
  if (/\?\s*$/.test(t)) return 'question';
  if (/!\s*$/.test(t)) return 'exclamation';
  return 'statement';
}
function prosodyPlan(text, opts) {
  opts = opts || {};
  var voice = getVoice(opts.voice);
  var emotion = EMOTIONS[opts.emotion] || EMOTIONS.neutral;
  if (opts.prosodyPreset) {
    var pp = prosodyPresetSearch(opts.prosodyPreset, 1)[0];
    if (pp) emotion = {f0:pp.f0Scale, range:pp.range, rate:pp.rate, amp:1, breath:0};
  }
  var rate = (opts.rate || 1) * (voice.rate || 1) * emotion.rate;
  var baseF0 = (opts.pitch || voice.baseF0 || 120) * emotion.f0;
  var range = emotion.range * (1 - (voice.monotone || 0));
  var words = transcribe(text);
  var type = opts.type || sentenceTypeOf(text);
  /* first pass: flat phoneme list with word/syllable metadata */
  var segs = [];
  var wi, pi;
  for (wi = 0; wi < words.length; wi++) {
    var w = words[wi];
    if (w.punct) {
      var pause = w.punct === ',' ? 160 : (w.punct === ';' || w.punct === ':') ? 240 : 380;
      segs.push({phoneme:'SIL', word:w.punct, dur:pause / rate, amp:0,
                 pause:true, phraseEnd:pause >= 240});
      continue;
    }
    var syllOfPhoneme = [];
    var syl = 0;
    for (pi = 0; pi < w.phonemes.length; pi++) {
      syllOfPhoneme.push(syl);
      if (isVowel(w.phonemes[pi])) syl++;
    }
    for (pi = 0; pi < w.phonemes.length; pi++) {
      var p = w.phonemes[pi];
      var info = PHONEMES[p] || PHONEMES.AX;
      var stressed = syllOfPhoneme[pi] === w.stress && w.content;
      var dur = info.dur;
      if (isVowel(p)) dur *= stressed ? 1.35 : 0.82;
      if (w.syllables >= 3 && isVowel(p) && !stressed) dur *= 0.85;
      segs.push({phoneme:p, word:w.word, dur:dur / rate, amp:info.amp,
                 stressed:!!stressed, vowel:isVowel(p),
                 wordIndex:wi, syllable:syllOfPhoneme[pi]});
    }
    segs.push({phoneme:'SIL', word:'', dur:28 / rate, amp:0, wordGap:true});
  }
  if (!segs.length) segs.push({phoneme:'SIL', word:'', dur:100, amp:0});
  /* phrase spans between major pauses for declination reset */
  var total = segs.length;
  var phraseStart = 0;
  function applyPhrase(a, b, isFinal) {
    var span = Math.max(1, b - a);
    for (var i = a; i < b; i++) {
      var s = segs[i];
      var t = (i - a) / span;
      var decl = lerp(1.14, 0.86, t);
      var f0 = baseF0 * decl;
      if (s.stressed && s.vowel) f0 *= 1 + 0.16 * range;
      else if (s.stressed) f0 *= 1 + 0.07 * range;
      if (isFinal && t > 0.78) {
        var ft = (t - 0.78) / 0.22;
        if (type === 'question') f0 *= 1 + 0.34 * range * ft;
        else if (type === 'exclamation') f0 *= 1 + 0.1 * range * (1 - ft);
        else f0 *= 1 - 0.16 * ft;
      }
      s.f0 = f0;
      s.f0End = f0;
      /* pre-boundary lengthening */
      if (b - i <= 3 && s.vowel) s.dur *= 1.25;
    }
    /* smooth F0 endpoints toward the next segment */
    for (var j = a; j < b - 1; j++) {
      segs[j].f0End = lerp(segs[j].f0, segs[j + 1].f0, 0.65);
    }
  }
  for (var i = 0; i < total; i++) {
    if (segs[i].phraseEnd || i === total - 1) {
      applyPhrase(phraseStart, i + 1, i === total - 1);
      phraseStart = i + 1;
    }
  }
  var totalDur = 0;
  for (i = 0; i < segs.length; i++) {
    segs[i].start = totalDur;
    totalDur += segs[i].dur;
    segs[i].end = totalDur;
    if (segs[i].f0 === undefined) { segs[i].f0 = baseF0; segs[i].f0End = baseF0; }
  }
  return {segments:segs, durationMs:totalDur, words:words, type:type,
          voice:voice, emotion:opts.emotion || 'neutral', baseF0:baseF0, rate:rate};
}
function estimateDuration(text, opts) {
  return prosodyPlan(text, opts).durationMs / 1000;
}

/* --------------------- formant frame generation -------------------- */
/* 5 ms frames. Formant targets come from the phoneme table, diphongs
   glide to their second target, and every boundary is smoothed with a
   time constant derived from the diphone transition catalog so that
   e.g. a velar stop pulls F2 toward its locus before release. */
function formantFrames(plan, opts) {
  opts = opts || {};
  var voice = plan.voice || getVoice(opts.voice);
  var scale = (voice.formantScale || 1) * (opts.formantScale || 1);
  var frameMs = opts.frameMs || 5;
  var segs = plan.segments;
  var frames = [];
  var prev = null;
  for (var si = 0; si < segs.length; si++) {
    var s = segs[si];
    var info = PHONEMES[s.phoneme] || PHONEMES.AX;
    var nFrames = Math.max(1, Math.round(s.dur / frameMs));
    var next = segs[si + 1] ? (PHONEMES[segs[si + 1].phoneme] || PHONEMES.AX) : info;
    var trans = segs[si + 1] ? diphoneTransition(s.phoneme, segs[si + 1].phoneme)
                              : {transitionMs:30, coartic:0.4};
    for (var k = 0; k < nFrames; k++) {
      var t = nFrames === 1 ? 0.5 : k / (nFrames - 1);
      var f = [info.f[0], info.f[1], info.f[2]];
      if (info.f2) {
        var gt = smoothstep(clamp((t - 0.25) / 0.6, 0, 1));
        f = [lerp(info.f[0], info.f2[0], gt), lerp(info.f[1], info.f2[1], gt),
             lerp(info.f[2], info.f2[2], gt)];
      }
      /* coarticulation: blend toward next phoneme near the boundary */
      var blendWindow = clamp(trans.transitionMs / Math.max(20, s.dur), 0.1, 0.9);
      if (t > 1 - blendWindow) {
        var bt = smoothstep((t - (1 - blendWindow)) / blendWindow) *
                 (0.35 + 0.45 * trans.coartic);
        f = [lerp(f[0], next.f[0], bt), lerp(f[1], next.f[1], bt),
             lerp(f[2], next.f[2], bt)];
      }
      /* amplitude envelope: attack/release inside the segment */
      var env = Math.min(1, Math.min(k, nFrames - 1 - k) / 2 + 0.35);
      if (info.kind === 'stop' || info.kind === 'affricate') {
        var closure = (info.closure || 40) / Math.max(30, s.dur);
        env = t < closure ? 0.06 : Math.min(1, (t - closure) * 6 + 0.25);
      }
      var frame = {
        t: frames.length * frameMs,
        phoneme: s.phoneme,
        f0: lerp(s.f0, s.f0End, t),
        f1: f[0] * scale, f2: f[1] * scale, f3: f[2] * scale,
        bw1: info.bw[0], bw2: info.bw[1], bw3: info.bw[2],
        amp: s.amp * env * (opts.amp || 1),
        voiced: info.voiced ? 1 : 0,
        noise: info.noise || 0,
        fric: (info.fric || 4500) * scale,
        nasal: info.nasal ? (voice.nasal || 0.1) + 0.55 : (voice.nasal || 0.1) * 0.4,
        nasalFreq: (info.nasal || 280) * scale,
        breathiness: voice.breathiness || 0.05,
        brightness: voice.brightness || 1
      };
      if (prev && Math.abs(frame.f1 - prev.f1) > 260) {
        frame.f1 = prev.f1 + Math.sign(frame.f1 - prev.f1) * 260;
      }
      frames.push(frame);
      prev = frame;
    }
  }
  return frames;
}

/* ------------------------- resonator math -------------------------- */
/* Klatt digital resonator: y[n] = A x[n] + B y[n-1] + C y[n-2] with
   R = exp(-pi BW / sr), theta = 2 pi F / sr, C = -R^2,
   B = 2 R cos(theta), A = 1 - B - C (unity DC gain). */
function resonatorCoeffs(freq, bw, sampleRate) {
  var R = Math.exp(-Math.PI * bw / sampleRate);
  var theta = 2 * Math.PI * clamp(freq, 40, sampleRate * 0.48) / sampleRate;
  var C = -R * R;
  var B = 2 * R * Math.cos(theta);
  var A = 1 - B - C;
  return {A:A, B:B, C:C, R:R, theta:theta};
}
function Resonator() { this.y1 = 0; this.y2 = 0; this.A = 1; this.B = 0; this.C = 0; }
Resonator.prototype.set = function (freq, bw, sr) {
  var c = resonatorCoeffs(freq, bw, sr);
  this.A = c.A; this.B = c.B; this.C = c.C;
};
Resonator.prototype.step = function (x) {
  var y = this.A * x + this.B * this.y1 + this.C * this.y2;
  this.y2 = this.y1; this.y1 = y;
  return y;
};
Resonator.prototype.reset = function () { this.y1 = 0; this.y2 = 0; };
/* Glottal flow derivative approximation (LF-model inspired pulse):
   skewed raised cosine with a sharp return phase. phase in [0,1). */
function glottalPulse(phase, openQuotient) {
  var oq = openQuotient || 0.62;
  if (phase >= oq) {
    var r = (phase - oq) / (1 - oq);
    return -0.55 * Math.exp(-r * 9);
  }
  var x = phase / oq;
  return Math.sin(Math.PI * Math.pow(x, 1.35)) * (1 - 0.35 * x);
}

/* --------------------------- PCM render ---------------------------- */
function renderPCM(text, opts) {
  opts = opts || {};
  var sr = opts.sampleRate || 22050;
  var plan = typeof text === 'object' && text.segments ? text : prosodyPlan(text, opts);
  var frames = formantFrames(plan, opts);
  var frameMs = opts.frameMs || 5;
  var samplesPerFrame = Math.max(1, Math.round(sr * frameMs / 1000));
  var total = frames.length * samplesPerFrame;
  var out = new Float32Array(total);
  var rng = makeRng(opts.seed == null ? 1234567 : opts.seed);
  var r1 = new Resonator(), r2 = new Resonator(), r3 = new Resonator();
  var rFric = new Resonator(), rNasal = new Resonator();
  var phase = 0;
  var prevNoise = 0;
  var prevOut = 0;
  var emotion = EMOTIONS[opts.emotion] || EMOTIONS.neutral;
  var idx = 0;
  for (var fi = 0; fi < frames.length; fi++) {
    var fr = frames[fi];
    r1.set(fr.f1, fr.bw1, sr);
    r2.set(fr.f2, fr.bw2, sr);
    r3.set(fr.f3, fr.bw3, sr);
    rFric.set(fr.fric, 900, sr);
    rNasal.set(fr.nasalFreq, 160, sr);
    var voicing = emotion.voiceless ? 0 : fr.voiced;
    for (var n = 0; n < samplesPerFrame; n++, idx++) {
      phase += fr.f0 / sr;
      if (phase >= 1) phase -= Math.floor(phase);
      var src = 0;
      if (voicing && fr.amp > 0) src += glottalPulse(phase) * 1.6;
      var white = rng() * 2 - 1;
      var breath = white * (fr.breathiness + (emotion.breath || 0)) * 0.35;
      var cascade = r3.step(r2.step(r1.step(src + breath)));
      var nasalOut = rNasal.step(src) * fr.nasal * 0.8;
      var fric = 0;
      if (fr.noise > 0 && fr.amp > 0) {
        var hp = white - 0.72 * prevNoise;
        prevNoise = white;
        fric = rFric.step(hp) * fr.noise * 1.15;
      }
      var raw = (cascade * 1.9 + nasalOut + fric) * fr.amp * (emotion.amp || 1);
      /* lip radiation: +6 dB/octave differentiator */
      var y = raw - 0.96 * prevOut;
      prevOut = raw;
      out[idx] = y;
    }
  }
  /* gentle overall envelope + peak normalize to 0.89 */
  var peak = 0;
  var i;
  var energy = 0;
  for (i = 0; i < total; i++) {
    peak = Math.max(peak, Math.abs(out[i]));
    energy += out[i] * out[i];
  }
  var rawRms = total ? Math.sqrt(energy / total) : 0;
  var gain = peak > 0 ? Math.min(0.92 / peak, rawRms > 0 ? 0.19 / rawRms : 1) : 1;
  var fade = Math.min(Math.floor(sr * 0.008), Math.floor(total / 4));
  for (i = 0; i < total; i++) {
    var g = gain;
    if (i < fade) g *= i / fade;
    if (i >= total - fade) g *= (total - i) / fade;
    out[i] *= g;
  }
  return {samples:out, sampleRate:sr, duration:total / sr,
          frames:frames, plan:plan, peak:peak};
}
function renderVowel(phoneme, opts) {
  opts = opts || {};
  var plan = {segments:[{phoneme:phoneme, word:phoneme, dur:opts.dur || 400,
                          amp:1, f0:opts.f0 || 120, f0End:opts.f0 || 120,
                          vowel:true, stressed:true}],
              voice:getVoice(opts.voice), durationMs:opts.dur || 400};
  return renderPCM(plan, opts);
}

/* ------------------------------ WAV -------------------------------- */
function encodeWAV(samples, sampleRate) {
  var n = samples.length;
  var buf = new ArrayBuffer(44 + n * 2);
  var v = new DataView(buf);
  function wstr(off, s) { for (var i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); }
  wstr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wstr(8, 'WAVE');
  wstr(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); wstr(36, 'data'); v.setUint32(40, n * 2, true);
  for (var i = 0; i < n; i++) {
    v.setInt16(44 + i * 2, Math.round(clamp(samples[i], -1, 1) * 32767), true);
  }
  return new Uint8Array(buf);
}
function decodeWAVHeader(bytes) {
  var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function rstr(off, len) {
    var s = '';
    for (var i = 0; i < len; i++) s += String.fromCharCode(v.getUint8(off + i));
    return s;
  }
  return {riff:rstr(0, 4), wave:rstr(8, 4), audioFormat:v.getUint16(20, true),
          channels:v.getUint16(22, true), sampleRate:v.getUint32(24, true),
          bitsPerSample:v.getUint16(34, true), dataBytes:v.getUint32(40, true)};
}

/* --------------------------- analysis ------------------------------ */
function rms(samples) {
  var s = 0;
  for (var i = 0; i < samples.length; i++) s += samples[i] * samples[i];
  return samples.length ? Math.sqrt(s / samples.length) : 0;
}
function zeroCrossingRate(samples) {
  var c = 0;
  for (var i = 1; i < samples.length; i++) {
    if ((samples[i - 1] < 0) !== (samples[i] < 0)) c++;
  }
  return samples.length ? c / samples.length : 0;
}
/* Radix-2 FFT (iterative, in-place on split real/imag arrays). */
function fft(re, im) {
  var n = re.length;
  var j = 0;
  var i, bit, len, ang, wr, wi, tr, ti;
  for (i = 1; i < n; i++) {
    bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      tr = re[i]; re[i] = re[j]; re[j] = tr;
      ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (len = 2; len <= n; len <<= 1) {
    ang = -2 * Math.PI / len;
    wr = Math.cos(ang); wi = Math.sin(ang);
    for (i = 0; i < n; i += len) {
      var cwr = 1, cwi = 0;
      for (j = 0; j < len / 2; j++) {
        var a = i + j, b = i + j + len / 2;
        tr = re[b] * cwr - im[b] * cwi;
        ti = re[b] * cwi + im[b] * cwr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        var nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
}
function spectrum(samples, sampleRate, fftSize) {
  fftSize = fftSize || 1024;
  var re = new Float64Array(fftSize);
  var im = new Float64Array(fftSize);
  var start = Math.max(0, Math.floor((samples.length - fftSize) / 2));
  for (var i = 0; i < fftSize && start + i < samples.length; i++) {
    var win = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (fftSize - 1));
    re[i] = samples[start + i] * win;
  }
  fft(re, im);
  var mags = new Float64Array(fftSize / 2);
  for (i = 0; i < fftSize / 2; i++) mags[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
  return {magnitudes:mags, binHz:sampleRate / fftSize, fftSize:fftSize};
}
function spectralCentroid(samples, sampleRate) {
  var sp = spectrum(samples, sampleRate, 1024);
  var num = 0, den = 0;
  for (var i = 1; i < sp.magnitudes.length; i++) {
    num += i * sp.binHz * sp.magnitudes[i];
    den += sp.magnitudes[i];
  }
  return den ? num / den : 0;
}
function spectralPeaks(samples, sampleRate, count) {
  var sp = spectrum(samples, sampleRate, 2048);
  var peaks = [];
  for (var i = 2; i < sp.magnitudes.length - 2; i++) {
    var m = sp.magnitudes[i];
    if (m > sp.magnitudes[i - 1] && m > sp.magnitudes[i + 1] &&
        m > sp.magnitudes[i - 2] && m > sp.magnitudes[i + 2]) {
      peaks.push({freq:i * sp.binHz, mag:m});
    }
  }
  peaks.sort(function (a, b) { return b.mag - a.mag; });
  return peaks.slice(0, count || 5).sort(function (a, b) { return a.freq - b.freq; });
}
function spectrogram(samples, sampleRate, opts) {
  opts = opts || {};
  var fftSize = opts.fftSize || 512;
  var hop = opts.hop || 256;
  var cols = [];
  var re = new Float64Array(fftSize);
  var im = new Float64Array(fftSize);
  for (var start = 0; start + fftSize <= samples.length; start += hop) {
    re.fill(0); im.fill(0);
    for (var i = 0; i < fftSize; i++) {
      var win = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (fftSize - 1));
      re[i] = samples[start + i] * win;
    }
    fft(re, im);
    var col = new Float64Array(fftSize / 2);
    for (i = 0; i < fftSize / 2; i++) {
      col[i] = Math.log(1 + Math.sqrt(re[i] * re[i] + im[i] * im[i]) * 40);
    }
    cols.push(col);
  }
  return {columns:cols, binHz:sampleRate / fftSize, hopMs:hop / sampleRate * 1000,
          fftSize:fftSize};
}
function estimatePitch(samples, sampleRate, minF0, maxF0) {
  minF0 = minF0 || 60; maxF0 = maxF0 || 400;
  var minLag = Math.floor(sampleRate / maxF0);
  var maxLag = Math.min(Math.floor(sampleRate / minF0), Math.floor(samples.length / 2));
  var start = Math.floor(samples.length / 4);
  var len = Math.min(samples.length - start, sampleRate / 2);
  var scores = [];
  var bestLag = -1, best = -Infinity;
  for (var lag = minLag; lag <= maxLag; lag++) {
    var sum = 0, norm = 0;
    for (var i = 0; i < len - lag; i += 2) {
      sum += samples[start + i] * samples[start + i + lag];
      norm += samples[start + i] * samples[start + i];
    }
    var score = norm ? sum / norm : 0;
    scores[lag] = score;
    if (score > best) { best = score; bestLag = lag; }
  }
  /* octave correction: prefer the shortest lag whose score is within
     8% of the best (autocorrelation peaks repeat at period multiples) */
  for (var l2 = minLag; l2 < bestLag; l2++) {
    if (scores[l2] >= best * 0.92 &&
        scores[l2] >= (scores[l2 - 1] || 0) &&
        scores[l2] >= (scores[l2 + 1] || 0)) {
      bestLag = l2;
      break;
    }
  }
  return bestLag > 0 ? {f0:sampleRate / bestLag, confidence:best} : {f0:0, confidence:0};
}
function waveformPeaks(samples, buckets) {
  buckets = buckets || 240;
  var out = [];
  var per = Math.max(1, Math.floor(samples.length / buckets));
  for (var b = 0; b < buckets; b++) {
    var mn = 0, mx = 0;
    for (var i = b * per; i < Math.min(samples.length, (b + 1) * per); i++) {
      if (samples[i] < mn) mn = samples[i];
      if (samples[i] > mx) mx = samples[i];
    }
    out.push({min:mn, max:mx});
  }
  return out;
}

var Core = {
  PHONEMES:PHONEMES, PHONEME_LIST:PHONEME_LIST, VOWELS:VOWELS,
  BUILTIN_VOICES:BUILTIN_VOICES, EMOTIONS:EMOTIONS,
  isVowel:isVowel, phonemeInfo:phonemeInfo,
  catalog:catalog, lookupWord:lookupWord, dictionaryStats:dictionaryStats,
  dictionarySearch:dictionarySearch, sentenceSearch:sentenceSearch,
  randomSentence:randomSentence, voiceSearch:voiceSearch, getVoice:getVoice,
  prosodyPresetSearch:prosodyPresetSearch, diphoneTransition:diphoneTransition,
  numberToWords:numberToWords, ordinalToWords:ordinalToWords,
  normalizeText:normalizeText, tokenize:tokenize, g2p:g2p,
  countSyllables:countSyllables, syllabify:syllabify,
  transcribeWord:transcribeWord, transcribe:transcribe, phonemeString:phonemeString,
  sentenceTypeOf:sentenceTypeOf, prosodyPlan:prosodyPlan,
  estimateDuration:estimateDuration, formantFrames:formantFrames,
  resonatorCoeffs:resonatorCoeffs, Resonator:Resonator, glottalPulse:glottalPulse,
  renderPCM:renderPCM, renderVowel:renderVowel,
  encodeWAV:encodeWAV, decodeWAVHeader:decodeWAVHeader,
  rms:rms, zeroCrossingRate:zeroCrossingRate, fft:fft, spectrum:spectrum,
  spectralCentroid:spectralCentroid, spectralPeaks:spectralPeaks,
  spectrogram:spectrogram, estimatePitch:estimatePitch, waveformPeaks:waveformPeaks,
  clamp:clamp, lerp:lerp
};
global.__SPCH_CORE__ = Core;
if (typeof window !== 'undefined' && window.SING) {
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.speechCore = Core;
  window.SING.speechCore = Core;
}
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})(typeof globalThis !== 'undefined' ? globalThis : this);
