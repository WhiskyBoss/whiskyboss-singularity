/* WhiskyBoss Singularity #1005 — Crypto engine UI (cryp)
 * Copyright © WhiskyBoss, All Rights Reserved.
 * Fingerprint: WHISKYBOSS-SINGULARITY-1005-CRYP
 * DOM/canvas only inside open(); logic lives in cryp-b-core.js.
 * Small parameters are 模擬/示意 teaching models, not production crypto.
 */
(function (root) {
  'use strict';
  if (typeof window === 'undefined' || !window.SING) return;
  var Core = root.__SING_CRYP_CORE__;
  if (!Core) return;

  function esc(s) {
    return window.SING.util ? window.SING.util.esc(s) : String(s);
  }
  function fmt(n) {
    return window.SING.util ? window.SING.util.fmt(n) : String(n);
  }
  function stat(value, label) {
    return '<div class="sing-stat"><div class="sing-stat-value">' + esc(value) +
      '</div><div class="sing-stat-label">' + esc(label) + '</div></div>';
  }
  function panel(title, bodyHtml) {
    return '<section class="sing-card" style="margin:12px 0;padding:14px">' +
      '<h3 style="margin-top:0">' + esc(title) + '</h3>' + bodyHtml + '</section>';
  }
  function out(id) {
    return '<pre id="' + id + '" style="white-space:pre-wrap;word-break:break-all;' +
      'background:rgba(127,127,127,.12);padding:10px;border-radius:8px;' +
      'max-height:320px;overflow:auto;font-size:12px"></pre>';
  }
  function btn(id, label) {
    return '<button class="sing-btn sing-btn-primary" id="' + id +
      '" style="margin:4px 6px 4px 0">' + esc(label) + '</button>';
  }
  function input(id, value, size) {
    return '<input id="' + id + '" value="' + esc(value) + '" size="' +
      (size || 28) + '" style="margin:4px 6px 4px 0;padding:6px">';
  }
  function setText(el, id, text) {
    var node = el.querySelector('#' + id);
    if (node) node.textContent = text;
  }
  function on(el, id, handler) {
    var node = el.querySelector('#' + id);
    if (node) node.addEventListener('click', function () {
      try { handler(); } catch (e) { window.alert('Error: ' + e.message); }
    });
  }
  function shortBig(v, keep) {
    var s = String(v);
    keep = keep || 42;
    return s.length > keep ? s.slice(0, keep) + '…(' + s.length + ' digits)' : s;
  }

  function open(el, ctx) {
    var stats = Core.catalog.stats();
    var seed = (Date.now() % 1000000000) + 17;
    var rand = Core.rng(seed);
    var timers = [];

    el.innerHTML =
      '<p>Real BigInt cryptography in your browser: factor RSA moduli with ' +
      'Pollard rho, run ECDH/ECDSA on secp256k1, prove knowledge of a secret ' +
      'with a Schnorr zero-knowledge proof, and peek at post-quantum lattice ' +
      'crypto. Small parameters are 模擬/示意 (teaching models) — never use ' +
      'them to protect real secrets.</p>' +
      '<div class="sing-stats" style="display:flex;flex-wrap:wrap;gap:10px">' +
      stat(fmt(stats.total), 'Catalog challenges') +
      stat(fmt(stats.rsa), 'RSA semiprimes') +
      stat(fmt(stats.ecc), 'ECC curves') +
      stat(fmt(stats.dl), 'Discrete-log challenges') +
      stat(fmt(stats.vec), 'SHA-256 vectors') +
      '</div>' +

      panel('🔓 RSA factoring challenge (Pollard rho)',
        '<p>Pick a random semiprime from the catalog and break it live. ' +
        'Recovering p and q lets us rebuild the private exponent d.</p>' +
        btn('cryp-rsa-random', '🎲 Random challenge') +
        btn('cryp-rsa-break', '💥 Factor it') +
        btn('cryp-rsa-keygen', '🔑 Generate 128-bit RSA + encrypt') +
        out('cryp-rsa-out')) +

      panel('📈 Elliptic curves, ECDH & ECDSA (secp256k1)',
        '<p>Two parties derive the same shared secret; a signature verifies ' +
        'only for the exact message. Canvas: points of the toy curve ' +
        'y² = x³ + 2x + 3 (mod 97).</p>' +
        '<canvas id="cryp-ec-canvas" width="420" height="300" ' +
        'style="max-width:100%;border:1px solid rgba(127,127,127,.4);border-radius:8px"></canvas><br>' +
        btn('cryp-ecdh', '🤝 Run ECDH + ECDSA') +
        btn('cryp-ec-catalog', '🎲 Catalog curve ECDH') +
        out('cryp-ec-out')) +

      panel('🕵️ Schnorr zero-knowledge proof',
        '<p>Prove “I know x” for P = x·G without revealing x. ' +
        'Fiat-Shamir makes the proof non-interactive; tampering breaks it.</p>' +
        input('cryp-zk-msg', 'I know the secret 🥃', 30) +
        btn('cryp-zk-prove', '🧾 Prove + verify') +
        btn('cryp-zk-tamper', '😈 Tamper & re-verify') +
        out('cryp-zk-out')) +

      panel('🧊 Post-quantum lattice (toy LWE, 示意)',
        '<p>Learning With Errors: b = A·s + e hides the secret in noise. ' +
        'Canvas shows a 2-D lattice, its reduced basis and Babai closest-vector.</p>' +
        '<canvas id="cryp-lattice-canvas" width="420" height="300" ' +
        'style="max-width:100%;border:1px solid rgba(127,127,127,.4);border-radius:8px"></canvas><br>' +
        input('cryp-lwe-msg', 'PQ hello', 20) +
        btn('cryp-lwe-run', '🔐 LWE encrypt + decrypt') +
        btn('cryp-lattice-run', '📐 Reduce basis + Babai CVP') +
        out('cryp-pq-out')) +

      panel('🧮 Hash, ChaCha20 & classical ciphers',
        input('cryp-hash-msg', 'WhiskyBoss Singularity', 30) +
        btn('cryp-hash-run', 'Hash it') +
        btn('cryp-pow-run', '⛏️ Hashcash PoW (16 bits)') +
        btn('cryp-caesar-run', '🏛️ Crack a Caesar cipher') +
        out('cryp-hash-out')) +

      panel('📚 Challenge catalog search',
        '<p>Search ' + fmt(stats.total) + ' generated challenges / parameters ' +
        '(try a number, “rsa”, or part of a modulus), then solve one for real.</p>' +
        input('cryp-search-q', 'rsa', 24) +
        btn('cryp-search-run', '🔍 Search') +
        btn('cryp-sweep-run', '✅ Integrity sweep (sample)') +
        out('cryp-search-out')) +
      '<p style="color:var(--muted)">© WhiskyBoss. All Rights Reserved. ' +
      'Fingerprint WHISKYBOSS-SINGULARITY-1005-CRYP</p>';

    /* ---- RSA panel ---- */
    var currentChallenge = Core.catalog.random(rand, 'rsa');
    function showChallenge() {
      if (!currentChallenge) {
        setText(el, 'cryp-rsa-out', 'Catalog not loaded yet.');
        return;
      }
      setText(el, 'cryp-rsa-out',
        'Challenge #' + currentChallenge.index + ' · ' + currentChallenge.bits + '-bit\n' +
        'n = ' + currentChallenge.n.toString() + '\n' +
        'e = 65537\nPress “Factor it” to run Pollard rho…');
    }
    showChallenge();
    on(el, 'cryp-rsa-random', function () {
      currentChallenge = Core.catalog.random(Core.rng(Date.now() % 1000000007), 'rsa');
      showChallenge();
    });
    on(el, 'cryp-rsa-break', function () {
      if (!currentChallenge) return;
      var result = Core.catalog.runChallenge('rsa', currentChallenge.index,
        currentChallenge.index + 1);
      if (ctx && window.SING.award) window.SING.award(10, 'cryp factor challenge');
      setText(el, 'cryp-rsa-out',
        'n = ' + result.n + '\n' +
        'p = ' + result.p + '\nq = ' + result.q + '\n' +
        'recovered d = ' + result.recoveredD + '\n' +
        'verified p·q = n: ' + result.ok + ' · factored in ' + result.ms + ' ms\n' +
        'Lesson: RSA security = factoring hardness. Real keys are 2048+ bits.');
    });
    on(el, 'cryp-rsa-keygen', function () {
      var key = Core.rsa.keygen(Core.rng(Date.now() % 1000000007), 128);
      var message = 'Singularity 🥃 #1005';
      var blocks = Core.rsa.encryptText(message, key.e, key.n);
      var plain = Core.rsa.decryptText(blocks, key);
      var sig = Core.rsa.sign(message, key);
      setText(el, 'cryp-rsa-out',
        'p = ' + shortBig(key.p) + '\nq = ' + shortBig(key.q) +
        '\nn = ' + shortBig(key.n) + ' (' + key.bits + ' bits)\n' +
        'cipher blocks: ' + blocks.length + '\ndecrypted: ' + plain + '\n' +
        'signature verifies: ' + Core.rsa.verify(message, sig, key.e, key.n));
    });

    /* ---- ECC panel ---- */
    function drawToyCurve() {
      var canvas = el.querySelector('#cryp-ec-canvas');
      if (!canvas || !canvas.getContext) return;
      var g = canvas.getContext('2d');
      if (!g) return; /* headless/jsdom canvas */
      var curve = Core.ecc.CURVES.toy97;
      var pts = Core.ecc.enumeratePoints(curve);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = 'rgba(127,127,127,.25)';
      for (var i = 0; i <= 4; i++) {
        g.fillRect(20 + i * 95, 10, 1, 280);
        g.fillRect(20, 10 + i * 70, 380, 1);
      }
      pts.forEach(function (p) {
        var x = 20 + Number(p.x) / 97 * 380;
        var y = 290 - Number(p.y) / 97 * 280;
        g.beginPath();
        g.arc(x, y, 3, 0, Math.PI * 2);
        g.fillStyle = '#e8a33d';
        g.fill();
      });
      /* generator multiples highlighted */
      var cur = null;
      for (var k = 1; k <= 5; k++) {
        cur = Core.ecc.add(curve, cur, curve.G);
        if (!cur) break;
        g.beginPath();
        g.arc(20 + Number(cur.x) / 97 * 380, 290 - Number(cur.y) / 97 * 280,
          6, 0, Math.PI * 2);
        g.strokeStyle = '#4da3ff';
        g.lineWidth = 2;
        g.stroke();
      }
      g.fillStyle = '#888';
      g.font = '12px sans-serif';
      g.fillText('y²=x³+2x+3 mod 97 · ' + pts.length + ' points · blue = <G>', 24, 22);
    }
    drawToyCurve();
    on(el, 'cryp-ecdh', function () {
      var curve = Core.ecc.CURVES.secp256k1;
      var r = Core.rng(Date.now() % 1000000007);
      var alice = Core.ecc.keygen(r, curve);
      var bob = Core.ecc.keygen(r, curve);
      var keyA = Core.ecc.ecdhKeyHex(curve, alice.priv, bob.pub);
      var keyB = Core.ecc.ecdhKeyHex(curve, bob.priv, alice.pub);
      var sig = Core.ecc.ecdsaSign(curve, alice.priv, 'pay 1 whisky');
      setText(el, 'cryp-ec-out',
        'Alice pub (compressed): ' + Core.ecc.compress(curve, alice.pub).slice(0, 50) + '…\n' +
        'Bob pub (compressed):   ' + Core.ecc.compress(curve, bob.pub).slice(0, 50) + '…\n' +
        'shared key match: ' + (keyA === keyB) + '\nshared key: ' + keyA + '\n' +
        'ECDSA verify("pay 1 whisky"): ' +
        Core.ecc.ecdsaVerify(curve, alice.pub, 'pay 1 whisky', sig) + '\n' +
        'ECDSA verify("pay 2 whisky"): ' +
        Core.ecc.ecdsaVerify(curve, alice.pub, 'pay 2 whisky', sig));
    });
    on(el, 'cryp-ec-catalog', function () {
      var item = Core.catalog.random(Core.rng(Date.now() % 1000000007), 'ecc');
      if (!item) { setText(el, 'cryp-ec-out', 'Catalog not loaded.'); return; }
      var result = Core.catalog.runChallenge('ecc', item.index);
      setText(el, 'cryp-ec-out',
        'Catalog curve #' + item.index + ': y² = x³ + ' + item.curve.a +
        'x + ' + item.curve.b + ' (mod ' + item.curve.p + ')\n' +
        'generator order: ' + result.order + '\n' +
        'ECDH round-trip ok: ' + result.ok + ' · shared x = ' + result.sharedX);
    });

    /* ---- ZK panel ---- */
    var lastProof = null, lastPriv = null;
    on(el, 'cryp-zk-prove', function () {
      var curve = Core.ecc.CURVES.secp256k1;
      var r = Core.rng(Date.now() % 1000000007);
      var keys = Core.ecc.keygen(r, curve);
      lastPriv = keys.priv;
      var msg = el.querySelector('#cryp-zk-msg').value;
      lastProof = Core.zk.schnorrProveFS(r, curve, keys.priv, msg);
      setText(el, 'cryp-zk-out',
        'public P = x·G, P.x = ' + shortBig(lastProof.pub.x.toString(16)) + '\n' +
        'commitment R.x = ' + shortBig(lastProof.R.x.toString(16)) + '\n' +
        'challenge e = H(R‖P‖msg) = ' + shortBig(lastProof.e.toString(16)) + '\n' +
        'response s = k + e·x = ' + shortBig(lastProof.s.toString(16)) + '\n' +
        'verify s·G = R + e·P: ' + Core.zk.schnorrVerifyFS(curve, lastProof) + '\n' +
        'x was never sent. 🕵️');
      if (window.SING.award) window.SING.award(10, 'cryp schnorr proof');
    });
    on(el, 'cryp-zk-tamper', function () {
      if (!lastProof) {
        setText(el, 'cryp-zk-out', 'Prove first, then tamper.');
        return;
      }
      var curve = Core.ecc.CURVES.secp256k1;
      var forged = {
        pub: lastProof.pub, R: lastProof.R, e: lastProof.e,
        s: lastProof.s + 1n, message: lastProof.message
      };
      setText(el, 'cryp-zk-out',
        'forged s+1 verifies: ' + Core.zk.schnorrVerifyFS(curve, forged) + '\n' +
        'original still verifies: ' + Core.zk.schnorrVerifyFS(curve, lastProof) +
        '\n(private x stayed hidden: ' + (lastPriv !== null) + ')');
    });

    /* ---- PQ panel ---- */
    function drawLattice() {
      var canvas = el.querySelector('#cryp-lattice-canvas');
      if (!canvas || !canvas.getContext) return;
      var g = canvas.getContext('2d');
      if (!g) return; /* headless/jsdom canvas */
      var basis = [[37, 11], [13, 41]];
      var reduced = Core.pq.latticeReduce2D(basis[0], basis[1]);
      var target = [55, 62];
      var cvp = Core.pq.babaiCVP(reduced, target);
      function px(p) { return [210 + p[0] * 1.6, 150 - p[1] * 1.6]; }
      g.clearRect(0, 0, canvas.width, canvas.height);
      Core.pq.latticePoints(reduced, 4).forEach(function (p) {
        var s = px(p);
        if (s[0] < 0 || s[0] > 420 || s[1] < 0 || s[1] > 300) return;
        g.beginPath(); g.arc(s[0], s[1], 3, 0, Math.PI * 2);
        g.fillStyle = '#9a7bff'; g.fill();
      });
      function arrow(p, color, label) {
        var s = px(p), o = px([0, 0]);
        g.beginPath(); g.moveTo(o[0], o[1]); g.lineTo(s[0], s[1]);
        g.strokeStyle = color; g.lineWidth = 2; g.stroke();
        g.fillStyle = color; g.font = '12px sans-serif';
        g.fillText(label, s[0] + 5, s[1] - 5);
      }
      arrow(reduced[0], '#e8a33d', 'b1');
      arrow(reduced[1], '#4da3ff', 'b2');
      var ts = px(target), cs = px(cvp.point);
      g.beginPath(); g.arc(ts[0], ts[1], 5, 0, Math.PI * 2);
      g.fillStyle = '#ff5c5c'; g.fill();
      g.fillText('target', ts[0] + 7, ts[1]);
      g.beginPath(); g.moveTo(ts[0], ts[1]); g.lineTo(cs[0], cs[1]);
      g.strokeStyle = '#ff5c5c'; g.setLineDash([4, 4]); g.stroke();
      g.setLineDash([]);
      g.fillStyle = '#888';
      g.fillText('lattice + reduced basis + Babai closest vector (示意)', 14, 20);
    }
    drawLattice();
    on(el, 'cryp-lwe-run', function () {
      var r = Core.rng(Date.now() % 1000000007);
      var key = Core.pq.lweKeygen(r, 8, 257);
      var msg = el.querySelector('#cryp-lwe-msg').value || 'PQ';
      var ciphers = Core.pq.lweEncryptText(r, key, msg);
      var plain = Core.pq.lweDecryptText(key, ciphers);
      setText(el, 'cryp-pq-out',
        'LWE params: n=8, q=257 (toy 示意; Kyber uses n=256 module-LWE)\n' +
        'secret s = [' + key.secret.join(', ') + ']\n' +
        'error e = [' + key.error.join(', ') + ']\n' +
        'ciphertext bits: ' + ciphers.length + '\ndecrypted: ' + plain +
        '\nround-trip ok: ' + (plain === msg));
    });
    on(el, 'cryp-lattice-run', function () {
      var basis = [[37, 11], [13, 41]];
      var reduced = Core.pq.latticeReduce2D(basis[0], basis[1]);
      var svp = Core.pq.shortestVectorBrute(reduced, 6);
      var cvp = Core.pq.babaiCVP(reduced, [55, 62]);
      setText(el, 'cryp-pq-out',
        'basis: [' + basis[0] + '] [' + basis[1] + ']\n' +
        'Gauss-reduced: [' + reduced[0] + '] [' + reduced[1] + ']\n' +
        'shortest vector ≈ [' + svp.vector + '] length ' + svp.length.toFixed(2) + '\n' +
        'Babai CVP for (55,62): [' + cvp.point + '] distance ' +
        cvp.distance.toFixed(2));
    });

    /* ---- hash panel ---- */
    on(el, 'cryp-hash-run', function () {
      var msg = el.querySelector('#cryp-hash-msg').value;
      var key = new Array(32).fill(7), nonce = new Array(12).fill(3);
      var cipher = Core.cipher.chacha20(key, nonce, Core.hash.utf8Bytes(msg));
      var back = Core.cipher.chacha20(key, nonce, cipher);
      setText(el, 'cryp-hash-out',
        'SHA-256: ' + Core.hash.sha256Hex(msg) + '\n' +
        'HMAC-SHA-256(key="whisky"): ' + Core.hash.hmacSha256Hex('whisky', msg) + '\n' +
        'FNV-1a: ' + Core.hash.fnv1a(msg) + '\n' +
        'ChaCha20 cipher (hex): ' + Core.hash.bytesToHex(cipher) + '\n' +
        'ChaCha20 round-trip ok: ' +
        (Core.hash.bytesToHex(back) === Core.hash.bytesToHex(Core.hash.utf8Bytes(msg))));
    });
    on(el, 'cryp-pow-run', function () {
      var msg = el.querySelector('#cryp-hash-msg').value;
      var result = Core.hash.hashPow(msg, 16);
      setText(el, 'cryp-hash-out', result
        ? 'Hashcash: nonce ' + result.nonce + ' after ' + result.tries +
          ' tries\nhash: ' + result.hash + '\nleading zero bits: ' +
          Core.hash.leadingZeroBits(result.hash)
        : 'No nonce found (unlucky) — try again.');
    });
    on(el, 'cryp-caesar-run', function () {
      var plain = 'the quick brown fox jumps over the lazy dog and drinks whisky';
      var cipher = Core.cipher.caesar(plain, 13);
      var cracked = Core.cipher.crackCaesar(cipher);
      setText(el, 'cryp-hash-out',
        'cipher: ' + cipher + '\ncracked shift: ' + cracked.shift +
        '\nplaintext: ' + cracked.plaintext);
    });

    /* ---- catalog panel ---- */
    on(el, 'cryp-search-run', function () {
      var q = el.querySelector('#cryp-search-q').value;
      var hits = Core.catalog.search(q, 12);
      if (!hits.length) {
        setText(el, 'cryp-search-out', 'No hits for “' + q + '”.');
        return;
      }
      setText(el, 'cryp-search-out', hits.map(function (h) {
        if (h.kind === 'rsa') return 'rsa #' + h.index + ' · ' + h.bits + '-bit n=' + h.n;
        if (h.kind === 'ecc') return 'ecc #' + h.index + ' · mod ' + h.curve.p +
          ' order ' + h.order;
        if (h.kind === 'dl') return 'dl #' + h.index + ' · p=' + h.p + ' g=' + h.g;
        return 'vec #' + h.index + ' · ' + h.input + ' → ' + h.sha256.slice(0, 16) + '…';
      }).join('\n'));
    });
    on(el, 'cryp-sweep-run', function () {
      var sweep = Core.catalog.sweep(8, 4242);
      setText(el, 'cryp-search-out',
        'Integrity sweep (random sample, solved for real):\n' +
        ['rsa', 'ecc', 'dl', 'vec'].map(function (kind) {
          return kind + ': ' + sweep[kind].ok + '/' + sweep[kind].tried + ' ok';
        }).join('\n') + '\nall ok: ' + sweep.allOk);
      if (window.SING.award) window.SING.award(5, 'cryp catalog sweep');
    });

    return function destroy() {
      timers.forEach(function (t) { clearInterval(t); });
      el.innerHTML = '';
    };
  }

  window.SING.registerEngine({
    id: 'cryp',
    name: 'Crypto Lab',
    icon: '🔐',
    tagline: 'RSA factoring · ECC/ECDH · Schnorr ZK proofs · post-quantum lattices',
    open: open
  });
})(typeof window !== 'undefined' ? window : globalThis);
