/* WhiskyBoss Singularity #1005 — Crypto engine core (cryp)
 * Copyright © WhiskyBoss, All Rights Reserved.
 * Fingerprint: WHISKYBOSS-SINGULARITY-1005-CRYP
 * Real implementations: BigInt RSA + Pollard-rho factoring, ECC/ECDH/ECDSA,
 * Schnorr zero-knowledge proofs, SHA-256/HMAC, ChaCha20, toy LWE (post-quantum
 * lattice demo, 示意/模擬 — NOT production cryptography; small parameters).
 * Headless: no DOM access here. Catalog data lives in cryp-a-data-p*.js and is
 * read lazily from the global registry so load order never matters for logic.
 */
(function (root) {
  'use strict';

  /* ---------------- deterministic RNG (mulberry32) ---------------- */
  function rng(seed) {
    var s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function randInt(rand, lo, hi) { return lo + Math.floor(rand() * (hi - lo + 1)); }
  function pick(rand, arr) { return arr[Math.floor(rand() * arr.length)]; }
  function shuffle(rand, arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  /* Random BigInt with exactly `bits` bits (top bit set), from seeded rand. */
  function randBigInt(rand, bits) {
    var out = 0n, remaining = bits;
    while (remaining > 0) {
      var chunk = Math.min(30, remaining);
      var v = BigInt(Math.floor(rand() * Math.pow(2, chunk)));
      out = (out << BigInt(chunk)) | v;
      remaining -= chunk;
    }
    out |= 1n << BigInt(bits - 1);
    return out;
  }
  function randBelow(rand, n) { /* uniform-ish in [0,n) for BigInt n */
    if (n <= 0n) throw new Error('randBelow: n must be positive');
    var bits = n.toString(2).length;
    for (var tries = 0; tries < 200; tries++) {
      var v = randBigInt(rand, bits) & ((1n << BigInt(bits)) - 1n);
      if (v < n) return v;
    }
    return randBigInt(rand, bits) % n;
  }

  /* ---------------- BigInt number theory ---------------- */
  function bgcd(a, b) {
    a = a < 0n ? -a : a; b = b < 0n ? -b : b;
    while (b !== 0n) { var t = a % b; a = b; b = t; }
    return a;
  }
  function egcd(a, b) { /* returns [g, x, y] with a*x + b*y = g */
    if (b === 0n) return [a, 1n, 0n];
    var r = egcd(b, a % b);
    return [r[0], r[2], r[1] - (a / b) * r[2]];
  }
  function modNorm(a, m) { var r = a % m; return r < 0n ? r + m : r; }
  function modInv(a, m) {
    var r = egcd(modNorm(a, m), m);
    if (r[0] !== 1n) throw new Error('modInv: not invertible');
    return modNorm(r[1], m);
  }
  function modPow(base, exp, mod) {
    if (mod === 1n) return 0n;
    var result = 1n;
    base = modNorm(base, mod);
    while (exp > 0n) {
      if (exp & 1n) result = (result * base) % mod;
      exp >>= 1n;
      base = (base * base) % mod;
    }
    return result;
  }
  function isqrt(n) {
    if (n < 0n) throw new Error('isqrt: negative');
    if (n < 2n) return n;
    var x = n, y = (x + 1n) / 2n;
    while (y < x) { x = y; y = (x + n / x) / 2n; }
    return x;
  }
  var SMALL_PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47,
    53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101, 103, 107, 109, 113, 127, 131,
    137, 139, 149, 151, 157, 163, 167, 173, 179, 181, 191, 193, 197, 199];
  /* Miller-Rabin. Deterministic for n < 3.3e24 with the first 13 prime bases;
   * beyond that it is a strong probable-prime test with the given bases. */
  function isProbablePrime(n, extraBases) {
    if (n < 2n) return false;
    for (var i = 0; i < SMALL_PRIMES.length; i++) {
      var p = BigInt(SMALL_PRIMES[i]);
      if (n === p) return true;
      if (n % p === 0n) return false;
    }
    var d = n - 1n, r = 0;
    while ((d & 1n) === 0n) { d >>= 1n; r++; }
    var bases = SMALL_PRIMES.slice(0, 13).map(BigInt);
    if (extraBases) bases = bases.concat(extraBases);
    for (var bi = 0; bi < bases.length; bi++) {
      var a = bases[bi] % n;
      if (a === 0n) continue;
      var x = modPow(a, d, n);
      if (x === 1n || x === n - 1n) continue;
      var composite = true;
      for (var j = 0; j < r - 1; j++) {
        x = (x * x) % n;
        if (x === n - 1n) { composite = false; break; }
      }
      if (composite) return false;
    }
    return true;
  }
  function nextPrime(n) {
    if (n <= 2n) return 2n;
    var c = n % 2n === 0n ? n + 1n : n;
    while (!isProbablePrime(c)) c += 2n;
    return c;
  }
  function randomPrime(rand, bits) {
    for (var tries = 0; tries < 10000; tries++) {
      var c = randBigInt(rand, bits) | 1n;
      if (isProbablePrime(c)) return c;
    }
    throw new Error('randomPrime: no prime found');
  }
  function lcm(a, b) { return (a / bgcd(a, b)) * b; }
  function eulerPhiPrimePower(p, k) { /* phi(p^k) */
    var out = p - 1n;
    for (var i = 1; i < k; i++) out *= p;
    return out;
  }
  function carmichaelSemiprime(p, q) { return lcm(p - 1n, q - 1n); }

  /* ---------------- factoring ---------------- */
  function trialDivision(n, limit) {
    limit = limit || 100000;
    if (n % 2n === 0n) return 2n;
    for (var d = 3n; d * d <= n && d <= BigInt(limit); d += 2n) {
      if (n % d === 0n) return d;
    }
    return null;
  }
  /* Pollard's rho (Brent cycle detection). Returns a nontrivial factor or null. */
  function pollardRho(n, seed) {
    if (n % 2n === 0n) return 2n;
    if (n % 3n === 0n) return 3n;
    var rand = rng(seed || 12345);
    for (var attempt = 0; attempt < 64; attempt++) {
      var y = randBelow(rand, n - 1n) + 1n;
      var c = randBelow(rand, n - 1n) + 1n;
      var m = 128n, g = 1n, r = 1n, q = 1n, x = 0n, ys = 0n;
      var f = function (v) { return (v * v + c) % n; };
      while (g === 1n) {
        x = y;
        for (var i = 0n; i < r; i++) y = f(y);
        var k = 0n;
        while (k < r && g === 1n) {
          ys = y;
          var lim = m < r - k ? m : r - k;
          for (var j = 0n; j < lim; j++) {
            y = f(y);
            q = (q * (x > y ? x - y : y - x)) % n;
          }
          g = bgcd(q, n);
          k += m;
        }
        r <<= 1n;
        if (r > (1n << 26n)) break; /* give up this polynomial */
      }
      if (g === n) {
        do {
          ys = f(ys);
          g = bgcd(x > ys ? x - ys : ys - x, n);
        } while (g === 1n);
      }
      if (g !== n && g !== 1n) return g;
    }
    return null;
  }
  /* Pollard p-1 (stage 1). Good when p-1 is smooth. */
  function pollardPMinus1(n, bound) {
    bound = bound || 100000;
    var a = 2n;
    for (var i = 2; i <= bound; i++) {
      a = modPow(a, BigInt(i), n);
      if (i % 512 === 0) {
        var g = bgcd(a - 1n, n);
        if (g > 1n && g < n) return g;
        if (g === n) return null;
      }
    }
    var g2 = bgcd(a - 1n, n);
    return g2 > 1n && g2 < n ? g2 : null;
  }
  /* Fermat factorisation: fast when factors are close together. */
  function fermatFactor(n, maxIter) {
    maxIter = maxIter || 1000000;
    var a = isqrt(n);
    if (a * a === n) return a;
    a += 1n;
    for (var i = 0; i < maxIter; i++) {
      var b2 = a * a - n;
      var b = isqrt(b2);
      if (b * b === b2) return a - b;
      a += 1n;
    }
    return null;
  }
  /* Full factorisation into sorted prime factors (with multiplicity). */
  function factorize(n, seed) {
    n = BigInt(n);
    if (n < 2n) return [];
    if (isProbablePrime(n)) return [n];
    var d = trialDivision(n, 10000) || pollardRho(n, seed) || fermatFactor(n, 100000);
    if (!d) throw new Error('factorize: could not factor ' + n.toString());
    return factorize(d, seed).concat(factorize(n / d, seed))
      .sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
  }
  /* Discrete log by baby-step giant-step: solve g^x = y (mod p), x < bound. */
  function bsgs(g, y, p, bound) {
    g = BigInt(g); y = BigInt(y); p = BigInt(p);
    var m = BigInt(Math.ceil(Math.sqrt(Number(bound || p))));
    if (m > 5000000n) throw new Error('bsgs: bound too large for demo');
    var table = new Map(), cur = 1n;
    for (var j = 0n; j < m; j++) {
      if (!table.has(cur)) table.set(cur, j);
      cur = (cur * g) % p;
    }
    var factor = modInv(modPow(g, m, p), p);
    cur = y;
    for (var i = 0n; i <= m; i++) {
      if (table.has(cur)) {
        var x = i * m + table.get(cur);
        if (modPow(g, x, p) === y) return x;
      }
      cur = (cur * factor) % p;
    }
    return null;
  }

  /* ---------------- SHA-256 (pure JS, FIPS 180-4) ---------------- */
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.codePointAt(i);
      if (c > 0xffff) i++;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function bytesToHex(bytes) {
    return bytes.map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function hexToBytes(hex) {
    var out = [];
    for (var i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
    return out;
  }
  function sha256Bytes(input) {
    var bytes = typeof input === 'string' ? utf8Bytes(input) : input.slice();
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    /* 64-bit length; demo inputs are far below 2^32 bits */
    bytes.push(0, 0, 0, 0,
      (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
             0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Array(64);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    for (var block = 0; block < bytes.length; block += 64) {
      var t;
      for (t = 0; t < 16; t++) {
        var o = block + t * 4;
        w[t] = (bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3];
      }
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3],
          e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + SHA_K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0;
      H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0;
      H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = [];
    H.forEach(function (word) {
      out.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
    });
    return out;
  }
  function sha256Hex(str) { return bytesToHex(sha256Bytes(str)); }
  function hashToBigInt(str, mod) {
    var v = BigInt('0x' + sha256Hex(str));
    return mod ? v % mod : v;
  }
  function hmacSha256Hex(key, msg) {
    var k = utf8Bytes(key);
    if (k.length > 64) k = sha256Bytes(k);
    while (k.length < 64) k.push(0);
    var ipad = k.map(function (b) { return b ^ 0x36; });
    var opad = k.map(function (b) { return b ^ 0x5c; });
    return bytesToHex(sha256Bytes(opad.concat(sha256Bytes(ipad.concat(utf8Bytes(msg))))));
  }
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i) & 255;
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  /* Iterated hashing (toy KDF demo, 示意 — real systems use Argon2/bcrypt). */
  function kdfDemo(password, salt, iterations) {
    var cur = salt + ':' + password;
    for (var i = 0; i < (iterations || 1000); i++) cur = sha256Hex(cur);
    return cur;
  }
  function leadingZeroBits(hex) {
    var bits = 0;
    for (var i = 0; i < hex.length; i++) {
      var nib = parseInt(hex[i], 16);
      if (nib === 0) { bits += 4; continue; }
      bits += nib < 2 ? 3 : nib < 4 ? 2 : nib < 8 ? 1 : 0;
      break;
    }
    return bits;
  }
  /* Hashcash-style proof of work over SHA-256. */
  function hashPow(challenge, difficultyBits, maxNonce) {
    maxNonce = maxNonce || 5000000;
    for (var nonce = 0; nonce < maxNonce; nonce++) {
      var h = sha256Hex(challenge + ':' + nonce);
      if (leadingZeroBits(h) >= difficultyBits) {
        return { nonce: nonce, hash: h, tries: nonce + 1 };
      }
    }
    return null;
  }

  /* ---------------- RSA (textbook + hash padding demo) ---------------- */
  function rsaKeygen(rand, bits) {
    bits = bits || 64;
    var half = Math.floor(bits / 2);
    var p = randomPrime(rand, half);
    var q = randomPrime(rand, bits - half);
    while (q === p) q = randomPrime(rand, bits - half);
    if (p < q) { var t = p; p = q; q = t; }
    var n = p * q;
    var lambda = carmichaelSemiprime(p, q);
    var e = 65537n;
    while (bgcd(e, lambda) !== 1n) e += 2n;
    var d = modInv(e, lambda);
    return {
      p: p, q: q, n: n, e: e, d: d, bits: n.toString(2).length,
      dp: d % (p - 1n), dq: d % (q - 1n), qInv: modInv(q, p)
    };
  }
  function rsaEncryptInt(m, e, n) {
    m = BigInt(m);
    if (m < 0n || m >= n) throw new Error('rsaEncryptInt: message out of range');
    return modPow(m, BigInt(e), BigInt(n));
  }
  function rsaDecryptInt(c, key) { return modPow(BigInt(c), key.d, key.n); }
  /* CRT decryption: ~4x faster than plain modPow with d. */
  function rsaDecryptCRT(c, key) {
    c = BigInt(c);
    var m1 = modPow(c % key.p, key.dp, key.p);
    var m2 = modPow(c % key.q, key.dq, key.q);
    var h = modNorm(key.qInv * (m1 - m2), key.p);
    return m2 + h * key.q;
  }
  function textToBigInt(str) {
    var bytes = utf8Bytes(str), v = 0n;
    bytes.forEach(function (b) { v = (v << 8n) | BigInt(b); });
    return v;
  }
  function bigIntToText(v) {
    var bytes = [];
    while (v > 0n) { bytes.unshift(Number(v & 255n)); v >>= 8n; }
    /* decode UTF-8 */
    var out = '', i = 0;
    while (i < bytes.length) {
      var b = bytes[i];
      if (b < 0x80) { out += String.fromCharCode(b); i += 1; }
      else if (b < 0xe0) { out += String.fromCharCode(((b & 31) << 6) | (bytes[i + 1] & 63)); i += 2; }
      else if (b < 0xf0) {
        out += String.fromCharCode(((b & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63));
        i += 3;
      } else {
        var cp = ((b & 7) << 18) | ((bytes[i + 1] & 63) << 12) |
                 ((bytes[i + 2] & 63) << 6) | (bytes[i + 3] & 63);
        out += String.fromCodePoint(cp); i += 4;
      }
    }
    return out;
  }
  /* Chunked text encryption so any message fits a small demo modulus. */
  function rsaEncryptText(text, e, n) {
    var chunkBytes = Math.max(1, Math.floor((BigInt(n).toString(2).length - 1) / 8));
    var bytes = utf8Bytes(text), blocks = [];
    for (var i = 0; i < bytes.length; i += chunkBytes) {
      var v = 1n; /* leading 1 preserves leading zero bytes */
      bytes.slice(i, i + chunkBytes).forEach(function (b) { v = (v << 8n) | BigInt(b); });
      blocks.push(rsaEncryptInt(v, e, n).toString());
    }
    return blocks;
  }
  function rsaDecryptText(blocks, key) {
    var bytes = [];
    blocks.forEach(function (block) {
      var v = rsaDecryptCRT(BigInt(block), key);
      var chunk = [];
      while (v > 1n) { chunk.unshift(Number(v & 255n)); v >>= 8n; }
      bytes = bytes.concat(chunk);
    });
    return bigIntToText(bytes.reduce(function (acc, b) { return (acc << 8n) | BigInt(b); }, 0n));
  }
  function rsaSign(message, key) {
    return modPow(hashToBigInt('rsa-sign:' + message, key.n), key.d, key.n);
  }
  function rsaVerify(message, signature, e, n) {
    return modPow(BigInt(signature), BigInt(e), BigInt(n)) ===
      hashToBigInt('rsa-sign:' + message, BigInt(n));
  }
  /* Break RSA by factoring n (the whole point of the challenge catalog). */
  function rsaBreak(n, e, seed) {
    n = BigInt(n); e = BigInt(e);
    var factors = factorize(n, seed);
    if (factors.length !== 2) throw new Error('rsaBreak: n is not a semiprime');
    var p = factors[0], q = factors[1];
    var lambda = carmichaelSemiprime(p, q);
    return { p: p, q: q, d: modInv(e, lambda), lambda: lambda };
  }
  /* Wiener-style sanity: is d suspiciously small? (continued fractions) */
  function continuedFraction(num, den, maxTerms) {
    var terms = [];
    while (den !== 0n && terms.length < (maxTerms || 64)) {
      terms.push(num / den);
      var r = num % den; num = den; den = r;
    }
    return terms;
  }
  function convergents(terms) {
    var out = [], h1 = 1n, h2 = 0n, k1 = 0n, k2 = 1n;
    terms.forEach(function (a) {
      var h = a * h1 + h2, k = a * k1 + k2;
      out.push([h, k]); h2 = h1; h1 = h; k2 = k1; k1 = k;
    });
    return out;
  }

  /* ---------------- elliptic curves over Fp ---------------- */
  function makeCurve(name, p, a, b, gx, gy, n) {
    return {
      name: name, p: BigInt(p), a: BigInt(a), b: BigInt(b),
      G: gx === null ? null : { x: BigInt(gx), y: BigInt(gy) },
      n: n ? BigInt(n) : null
    };
  }
  var CURVES = {
    secp256k1: makeCurve('secp256k1',
      '0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F', 0, 7,
      '0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798',
      '0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8',
      '0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141'),
    p256: makeCurve('P-256',
      '0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF',
      '0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFC',
      '0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B',
      '0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296',
      '0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5',
      '0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551'),
    /* small teaching curve y^2 = x^3 + 2x + 3 (mod 97) */
    toy97: makeCurve('toy-97', 97, 2, 3, 3, 6, null)
  };
  function ecOnCurve(curve, P) {
    if (P === null) return true; /* point at infinity */
    var p = curve.p;
    return modNorm(P.y * P.y - (P.x * P.x * P.x + curve.a * P.x + curve.b), p) === 0n;
  }
  function ecNeg(curve, P) {
    return P === null ? null : { x: P.x, y: modNorm(-P.y, curve.p) };
  }
  function ecAdd(curve, P, Q) {
    if (P === null) return Q;
    if (Q === null) return P;
    var p = curve.p;
    if (P.x === Q.x && modNorm(P.y + Q.y, p) === 0n) return null;
    var lambda;
    if (P.x === Q.x && P.y === Q.y) {
      if (P.y === 0n) return null;
      lambda = modNorm((3n * P.x * P.x + curve.a) * modInv(2n * P.y, p), p);
    } else {
      lambda = modNorm((Q.y - P.y) * modInv(Q.x - P.x, p), p);
    }
    var x = modNorm(lambda * lambda - P.x - Q.x, p);
    var y = modNorm(lambda * (P.x - x) - P.y, p);
    return { x: x, y: y };
  }
  function ecDouble(curve, P) { return ecAdd(curve, P, P); }
  /* Double-and-add scalar multiplication. */
  function ecMul(curve, k, P) {
    k = BigInt(k);
    if (curve.n) k = modNorm(k, curve.n);
    if (k < 0n) return ecMul(curve, -k, ecNeg(curve, P));
    var result = null, addend = P;
    while (k > 0n) {
      if (k & 1n) result = ecAdd(curve, result, addend);
      addend = ecDouble(curve, addend);
      k >>= 1n;
    }
    return result;
  }
  /* Windowed NAF-ish: plain double-and-add trace for visualisation. */
  function ecMulTrace(curve, k, P) {
    var steps = [], result = null, addend = P, kk = BigInt(k), bit = 0;
    while (kk > 0n) {
      var take = (kk & 1n) === 1n;
      if (take) result = ecAdd(curve, result, addend);
      steps.push({ bit: bit, take: take, result: result, addend: addend });
      addend = ecDouble(curve, addend);
      kk >>= 1n; bit++;
    }
    return steps;
  }
  function ecOrder(curve, P, limit) {
    var cur = null, max = limit || 100000;
    for (var i = 1; i <= max; i++) {
      cur = ecAdd(curve, cur, P);
      if (cur === null) return i;
    }
    return null;
  }
  function ecEnumeratePoints(curve) {
    var pts = [], p = Number(curve.p);
    if (p > 200000) throw new Error('ecEnumeratePoints: curve too large');
    for (var x = 0; x < p; x++) {
      var rhs = (x * x * x + Number(curve.a) * x + Number(curve.b)) % p;
      for (var y = 0; y < p; y++) if ((y * y) % p === rhs) pts.push({ x: BigInt(x), y: BigInt(y) });
    }
    return pts;
  }
  function ecKeygen(rand, curve) {
    var priv = curve.n
      ? randBelow(rand, curve.n - 1n) + 1n
      : BigInt(randInt(rand, 2, 100000));
    return { priv: priv, pub: ecMul(curve, priv, curve.G), curve: curve.name };
  }
  function ecdhShared(curve, priv, otherPub) {
    var shared = ecMul(curve, priv, otherPub);
    if (shared === null) throw new Error('ecdh: shared secret is infinity');
    return shared;
  }
  function ecdhKeyHex(curve, priv, otherPub) {
    return sha256Hex('ecdh:' + ecdhShared(curve, priv, otherPub).x.toString(16));
  }
  /* ECDSA with deterministic nonce k = H(priv || msg) (RFC6979-flavoured demo). */
  function ecdsaSign(curve, priv, message) {
    var z = hashToBigInt('ecdsa:' + message, curve.n);
    for (var counter = 0; counter < 100; counter++) {
      var k = hashToBigInt('ecdsa-k:' + priv.toString(16) + ':' + message + ':' + counter,
        curve.n - 1n) + 1n;
      var R = ecMul(curve, k, curve.G);
      var r = modNorm(R.x, curve.n);
      if (r === 0n) continue;
      var s = modNorm(modInv(k, curve.n) * (z + r * priv), curve.n);
      if (s === 0n) continue;
      if (s > curve.n / 2n) s = curve.n - s; /* low-s normalisation */
      return { r: r, s: s };
    }
    throw new Error('ecdsaSign: failed');
  }
  function ecdsaVerify(curve, pub, message, sig) {
    var r = BigInt(sig.r), s = BigInt(sig.s);
    if (r <= 0n || r >= curve.n || s <= 0n || s >= curve.n) return false;
    var z = hashToBigInt('ecdsa:' + message, curve.n);
    var w = modInv(s, curve.n);
    var u1 = modNorm(z * w, curve.n), u2 = modNorm(r * w, curve.n);
    var P = ecAdd(curve, ecMul(curve, u1, curve.G), ecMul(curve, u2, pub));
    return P !== null && modNorm(P.x, curve.n) === r;
  }
  function ecCompress(curve, P) {
    if (P === null) return '00';
    var prefix = (P.y & 1n) === 1n ? '03' : '02';
    var width = Math.ceil(curve.p.toString(16).length / 2) * 2;
    return prefix + P.x.toString(16).padStart(width, '0');
  }
  /* Tonelli-Shanks square root mod prime p (for point decompression). */
  function modSqrt(a, p) {
    a = modNorm(a, p);
    if (a === 0n) return 0n;
    if (modPow(a, (p - 1n) / 2n, p) !== 1n) return null;
    if (p % 4n === 3n) return modPow(a, (p + 1n) / 4n, p);
    var q = p - 1n, s = 0;
    while ((q & 1n) === 0n) { q >>= 1n; s++; }
    var z = 2n;
    while (modPow(z, (p - 1n) / 2n, p) !== p - 1n) z++;
    var c = modPow(z, q, p), x = modPow(a, (q + 1n) / 2n, p),
        t = modPow(a, q, p), m = s;
    while (t !== 1n) {
      var i = 1, t2 = (t * t) % p;
      while (t2 !== 1n) { t2 = (t2 * t2) % p; i++; }
      var b = modPow(c, 1n << BigInt(m - i - 1), p);
      x = (x * b) % p; c = (b * b) % p; t = (t * c) % p; m = i;
    }
    return x;
  }
  function ecDecompress(curve, hex) {
    var prefix = hex.slice(0, 2), x = BigInt('0x' + hex.slice(2));
    var rhs = modNorm(x * x * x + curve.a * x + curve.b, curve.p);
    var y = modSqrt(rhs, curve.p);
    if (y === null) return null;
    var wantOdd = prefix === '03';
    if (((y & 1n) === 1n) !== wantOdd) y = curve.p - y;
    return { x: x, y: y };
  }

  /* ---------------- Schnorr zero-knowledge proofs ----------------
   * Prove knowledge of x with P = x·G without revealing x.
   * Interactive: prover sends R=k·G, verifier challenges e, prover replies
   * s = k + e·x; verifier checks s·G = R + e·P.
   * Fiat-Shamir makes it non-interactive: e = H(R || P || message). */
  function schnorrCommit(rand, curve) {
    var k = curve.n ? randBelow(rand, curve.n - 1n) + 1n : BigInt(randInt(rand, 2, 100000));
    return { k: k, R: ecMul(curve, k, curve.G) };
  }
  function schnorrRespond(curve, commit, challenge, priv) {
    var mod = curve.n;
    return mod ? modNorm(commit.k + challenge * priv, mod)
               : commit.k + challenge * priv;
  }
  function schnorrVerify(curve, pub, R, challenge, s) {
    var lhs = ecMul(curve, s, curve.G);
    var rhs = ecAdd(curve, R, ecMul(curve, challenge, pub));
    return lhs !== null && rhs !== null && lhs.x === rhs.x && lhs.y === rhs.y;
  }
  function schnorrChallenge(curve, R, pub, message) {
    return hashToBigInt('schnorr:' + R.x.toString(16) + ':' +
      pub.x.toString(16) + ':' + (message || ''), curve.n);
  }
  function schnorrProveFS(rand, curve, priv, message) {
    var pub = ecMul(curve, priv, curve.G);
    var commit = schnorrCommit(rand, curve);
    var e = schnorrChallenge(curve, commit.R, pub, message);
    var s = schnorrRespond(curve, commit, e, priv);
    return { pub: pub, R: commit.R, e: e, s: s, message: message || '' };
  }
  function schnorrVerifyFS(curve, proof) {
    var e = schnorrChallenge(curve, proof.R, proof.pub, proof.message);
    if (e !== proof.e) return false;
    return schnorrVerify(curve, proof.pub, proof.R, e, proof.s);
  }
  /* Mod-p Schnorr (classic DL group) — used by the DL challenge catalog. */
  function schnorrModPProve(rand, p, g, x, message) {
    p = BigInt(p); g = BigInt(g); x = BigInt(x);
    var y = modPow(g, x, p);
    var k = randBelow(rand, p - 2n) + 1n;
    var R = modPow(g, k, p);
    var e = hashToBigInt('schnorr-modp:' + R + ':' + y + ':' + (message || ''), p - 1n);
    var s = modNorm(k - e * x, p - 1n); /* g^s · y^e = R */
    return { p: p, g: g, y: y, R: R, e: e, s: s, message: message || '' };
  }
  function schnorrModPVerify(proof) {
    var e = hashToBigInt('schnorr-modp:' + proof.R + ':' + proof.y + ':' +
      (proof.message || ''), proof.p - 1n);
    if (e !== proof.e) return false;
    return (modPow(proof.g, proof.s, proof.p) *
            modPow(proof.y, proof.e, proof.p)) % proof.p === proof.R;
  }
  /* Pedersen commitment C = v·G + r·H (hiding + binding, homomorphic). */
  function pedersenSetup(curve) {
    var hScalar = hashToBigInt('pedersen-H:' + curve.name, curve.n);
    return { G: curve.G, H: ecMul(curve, hScalar, curve.G) };
  }
  function pedersenCommit(curve, setup, value, blinding) {
    return ecAdd(curve, ecMul(curve, BigInt(value), setup.G),
      ecMul(curve, BigInt(blinding), setup.H));
  }
  function pedersenOpen(curve, setup, commitment, value, blinding) {
    var c = pedersenCommit(curve, setup, value, blinding);
    return c !== null && commitment !== null && c.x === commitment.x && c.y === commitment.y;
  }
  /* Equality-of-discrete-log (Chaum-Pedersen): prove log_G(P) = log_H(Q). */
  function chaumPedersenProve(rand, curve, setup, x, message) {
    var P = ecMul(curve, x, setup.G), Q = ecMul(curve, x, setup.H);
    var k = randBelow(rand, curve.n - 1n) + 1n;
    var R1 = ecMul(curve, k, setup.G), R2 = ecMul(curve, k, setup.H);
    var e = hashToBigInt('cp:' + R1.x.toString(16) + ':' + R2.x.toString(16) +
      ':' + (message || ''), curve.n);
    var s = modNorm(k + e * x, curve.n);
    return { P: P, Q: Q, R1: R1, R2: R2, e: e, s: s, message: message || '' };
  }
  function chaumPedersenVerify(curve, setup, proof) {
    var e = hashToBigInt('cp:' + proof.R1.x.toString(16) + ':' +
      proof.R2.x.toString(16) + ':' + (proof.message || ''), curve.n);
    if (e !== proof.e) return false;
    var lhs1 = ecMul(curve, proof.s, setup.G);
    var rhs1 = ecAdd(curve, proof.R1, ecMul(curve, e, proof.P));
    var lhs2 = ecMul(curve, proof.s, setup.H);
    var rhs2 = ecAdd(curve, proof.R2, ecMul(curve, e, proof.Q));
    function eq(A, B) { return A && B && A.x === B.x && A.y === B.y; }
    return eq(lhs1, rhs1) && eq(lhs2, rhs2);
  }

  /* ---------------- post-quantum toy: LWE + lattices (示意) ----------------
   * Learning With Errors with tiny parameters so the geometry is visible.
   * Real Kyber uses module-LWE over rings with n=256; this is a teaching
   * model only and offers no real security at these sizes. */
  function lweKeygen(rand, n, q) {
    n = n || 8; q = q || 257;
    var s = [], A = [], e = [], b = [];
    var i, j;
    /* secret must be SMALL (like Kyber): decryption noise contains e_u·s,
     * so a uniform secret would drown the message. */
    for (i = 0; i < n; i++) s.push(randInt(rand, -2, 2));
    for (i = 0; i < n; i++) {
      A.push([]);
      for (j = 0; j < n; j++) A[i].push(randInt(rand, 0, q - 1));
      e.push(randInt(rand, -2, 2)); /* small error */
    }
    for (i = 0; i < n; i++) {
      var sum = e[i];
      for (j = 0; j < n; j++) sum += A[i][j] * s[j];
      b.push(((sum % q) + q) % q);
    }
    return { n: n, q: q, A: A, b: b, secret: s, error: e };
  }
  function lweEncrypt(rand, pub, bit) {
    var n = pub.n, q = pub.q, r = [], u = [], i, j;
    for (i = 0; i < n; i++) r.push(randInt(rand, 0, 1));
    for (j = 0; j < n; j++) {
      var sum = randInt(rand, -1, 1);
      for (i = 0; i < n; i++) sum += r[i] * pub.A[i][j];
      u.push(((sum % q) + q) % q);
    }
    var v = randInt(rand, -1, 1) + (bit ? Math.floor(q / 2) : 0);
    for (i = 0; i < n; i++) v += r[i] * pub.b[i];
    return { u: u, v: ((v % q) + q) % q };
  }
  function lweDecrypt(key, cipher) {
    var q = key.q, dot = 0;
    for (var i = 0; i < key.n; i++) dot += cipher.u[i] * key.secret[i];
    var m = (((cipher.v - dot) % q) + q) % q;
    /* closer to q/2 than to 0 (circularly) means bit 1 */
    var distToHalf = Math.abs(m - Math.floor(q / 2));
    var distToZero = Math.min(m, q - m);
    return distToHalf < distToZero ? 1 : 0;
  }
  function lweEncryptText(rand, pub, text) {
    var bits = [];
    utf8Bytes(text).forEach(function (byte) {
      for (var i = 7; i >= 0; i--) bits.push((byte >> i) & 1);
    });
    return bits.map(function (bit) { return lweEncrypt(rand, pub, bit); });
  }
  function lweDecryptText(key, ciphers) {
    var bytes = [];
    for (var i = 0; i < ciphers.length; i += 8) {
      var byte = 0;
      for (var j = 0; j < 8; j++) byte = (byte << 1) | lweDecrypt(key, ciphers[i + j]);
      bytes.push(byte);
    }
    return bigIntToText(bytes.reduce(function (acc, b) { return (acc << 8n) | BigInt(b); }, 0n));
  }
  /* 2-D lattice: basis reduction (Gauss) + Babai nearest plane. */
  function latticeReduce2D(b1, b2) {
    function norm2(v) { return v[0] * v[0] + v[1] * v[1]; }
    function dot(a, b) { return a[0] * b[0] + a[1] * b[1]; }
    var u = b1.slice(), v = b2.slice(), guard = 0;
    while (guard++ < 1000) {
      if (norm2(v) < norm2(u)) { var t = u; u = v; v = t; }
      var mu = Math.round(dot(u, v) / norm2(u));
      if (mu === 0) break;
      v = [v[0] - mu * u[0], v[1] - mu * u[1]];
    }
    return [u, v];
  }
  function babaiCVP(basis, target) {
    var b1 = basis[0], b2 = basis[1];
    var det = b1[0] * b2[1] - b1[1] * b2[0];
    if (det === 0) throw new Error('babaiCVP: degenerate basis');
    var c1 = (target[0] * b2[1] - target[1] * b2[0]) / det;
    var c2 = (b1[0] * target[1] - b1[1] * target[0]) / det;
    var r1 = Math.round(c1), r2 = Math.round(c2);
    var point = [r1 * b1[0] + r2 * b2[0], r1 * b1[1] + r2 * b2[1]];
    var dx = target[0] - point[0], dy = target[1] - point[1];
    return { coeffs: [r1, r2], point: point, distance: Math.sqrt(dx * dx + dy * dy) };
  }
  function latticePoints(basis, range) {
    var pts = [];
    for (var i = -range; i <= range; i++) {
      for (var j = -range; j <= range; j++) {
        pts.push([i * basis[0][0] + j * basis[1][0],
                  i * basis[0][1] + j * basis[1][1]]);
      }
    }
    return pts;
  }
  function shortestVectorBrute(basis, range) {
    var best = null, bestLen = Infinity;
    latticePoints(basis, range || 6).forEach(function (p) {
      if (p[0] === 0 && p[1] === 0) return;
      var len = Math.hypot(p[0], p[1]);
      if (len < bestLen) { bestLen = len; best = p; }
    });
    return { vector: best, length: bestLen };
  }
  /* Toy NTRU-style polynomial arithmetic mod (x^N - 1), coefficients mod q. */
  function polyMulMod(a, b, q) {
    var N = a.length, out = new Array(N).fill(0);
    for (var i = 0; i < N; i++) {
      for (var j = 0; j < N; j++) {
        out[(i + j) % N] = (out[(i + j) % N] + a[i] * b[j]) % q;
      }
    }
    return out.map(function (v) { return ((v % q) + q) % q; });
  }
  function polyCenter(v, q) { return v > q / 2 ? v - q : v; }

  /* ---------------- classical + stream ciphers ---------------- */
  function caesar(text, shift) {
    return text.replace(/[a-z]/gi, function (ch) {
      var base = ch <= 'Z' ? 65 : 97;
      return String.fromCharCode(base + ((ch.charCodeAt(0) - base + shift) % 26 + 26) % 26);
    });
  }
  function vigenere(text, key, decrypt) {
    var ki = 0;
    return text.replace(/[a-z]/gi, function (ch) {
      var base = ch <= 'Z' ? 65 : 97;
      var k = key.toLowerCase().charCodeAt(ki++ % key.length) - 97;
      var shift = decrypt ? -k : k;
      return String.fromCharCode(base + ((ch.charCodeAt(0) - base + shift) % 26 + 26) % 26);
    });
  }
  function xorCipher(text, key) {
    var bytes = utf8Bytes(text), kb = utf8Bytes(key);
    return bytes.map(function (b, i) { return b ^ kb[i % kb.length]; });
  }
  function letterFrequency(text) {
    var counts = new Array(26).fill(0), total = 0;
    text.toLowerCase().replace(/[^a-z]/g, '').split('').forEach(function (ch) {
      counts[ch.charCodeAt(0) - 97]++; total++;
    });
    return counts.map(function (c) { return total ? c / total : 0; });
  }
  var ENGLISH_FREQ = [0.0817, 0.0149, 0.0278, 0.0425, 0.1270, 0.0223, 0.0202,
    0.0609, 0.0697, 0.0015, 0.0077, 0.0403, 0.0241, 0.0675, 0.0751, 0.0193,
    0.0010, 0.0599, 0.0633, 0.0906, 0.0276, 0.0098, 0.0236, 0.0015, 0.0197, 0.0007];
  function crackCaesar(ciphertext) {
    var best = null;
    for (var shift = 0; shift < 26; shift++) {
      var plain = caesar(ciphertext, -shift);
      var freq = letterFrequency(plain), score = 0;
      for (var i = 0; i < 26; i++) score += Math.abs(freq[i] - ENGLISH_FREQ[i]);
      if (!best || score < best.score) best = { shift: shift, plaintext: plain, score: score };
    }
    return best;
  }
  /* ChaCha20 block function (RFC 8439). key/nonce as byte arrays. */
  function chacha20Block(key, nonce, counter) {
    function rotl(v, c) { return (v << c) | (v >>> (32 - c)); }
    function qr(s, a, b, c, d) {
      s[a] = (s[a] + s[b]) | 0; s[d] = rotl(s[d] ^ s[a], 16);
      s[c] = (s[c] + s[d]) | 0; s[b] = rotl(s[b] ^ s[c], 12);
      s[a] = (s[a] + s[b]) | 0; s[d] = rotl(s[d] ^ s[a], 8);
      s[c] = (s[c] + s[d]) | 0; s[b] = rotl(s[b] ^ s[c], 7);
    }
    function word(bytes, o) {
      return bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24);
    }
    var constants = utf8Bytes('expand 32-byte k');
    var state = [];
    var i;
    for (i = 0; i < 4; i++) state.push(word(constants, i * 4));
    for (i = 0; i < 8; i++) state.push(word(key, i * 4));
    state.push(counter | 0);
    for (i = 0; i < 3; i++) state.push(word(nonce, i * 4));
    var work = state.slice();
    for (var round = 0; round < 10; round++) {
      qr(work, 0, 4, 8, 12); qr(work, 1, 5, 9, 13);
      qr(work, 2, 6, 10, 14); qr(work, 3, 7, 11, 15);
      qr(work, 0, 5, 10, 15); qr(work, 1, 6, 11, 12);
      qr(work, 2, 7, 8, 13); qr(work, 3, 4, 9, 14);
    }
    var out = [];
    for (i = 0; i < 16; i++) {
      var v = (work[i] + state[i]) | 0;
      out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
    }
    return out;
  }
  function chacha20(keyBytes, nonceBytes, dataBytes) {
    var out = [], counter = 1;
    for (var i = 0; i < dataBytes.length; i += 64) {
      var keystream = chacha20Block(keyBytes, nonceBytes, counter++);
      for (var j = 0; j < 64 && i + j < dataBytes.length; j++) {
        out.push(dataBytes[i + j] ^ keystream[j]);
      }
    }
    return out;
  }
  /* Diffie-Hellman over mod-p group + MITM demo helper. */
  function dhKeypair(rand, p, g) {
    var priv = randBelow(rand, BigInt(p) - 2n) + 1n;
    return { priv: priv, pub: modPow(BigInt(g), priv, BigInt(p)) };
  }
  function dhShared(p, priv, otherPub) {
    return modPow(BigInt(otherPub), BigInt(priv), BigInt(p));
  }
  /* Shamir secret sharing over a prime field (threshold scheme). */
  function shamirSplit(rand, secret, threshold, shares, prime) {
    prime = BigInt(prime || 2147483647); /* Mersenne prime 2^31-1 */
    secret = modNorm(BigInt(secret), prime);
    var coeffs = [secret];
    for (var i = 1; i < threshold; i++) coeffs.push(randBelow(rand, prime));
    var out = [];
    for (var x = 1; x <= shares; x++) {
      var y = 0n, xPow = 1n;
      coeffs.forEach(function (c) {
        y = (y + c * xPow) % prime;
        xPow = (xPow * BigInt(x)) % prime;
      });
      out.push({ x: x, y: y });
    }
    return { shares: out, prime: prime, threshold: threshold };
  }
  function shamirCombine(shares, prime) {
    prime = BigInt(prime);
    var secret = 0n;
    shares.forEach(function (share, i) {
      var num = 1n, den = 1n;
      shares.forEach(function (other, j) {
        if (i === j) return;
        num = (num * modNorm(-BigInt(other.x), prime)) % prime;
        den = (den * modNorm(BigInt(share.x - other.x), prime)) % prime;
      });
      secret = (secret + BigInt(share.y) * num % prime * modInv(den, prime)) % prime;
    });
    return modNorm(secret, prime);
  }

  /* ---------------- challenge / parameter catalog ----------------
   * Data parts (cryp-a-data-p*.js, generated) append compact arrays to
   * root.__SING_DATA_CRYP__ = { rsa:[], ecc:[], dl:[], vec:[] } where
   *   rsa: [n, p, bits]            semiprime n = p*q (q derived)
   *   ecc: [p, a, b, gx, gy, ord]  small curve + generator + its order
   *   dl:  [p, g, y, x]            y = g^x mod p (x = answer, for checking)
   *   vec: [seed, sha256hex]       hash test vector for "singularity-<seed>"
   * Every entry is consumed: search, random pick, solve-and-verify below. */
  function catalogData() {
    var d = root.__SING_DATA_CRYP__;
    if (!d) return { rsa: [], ecc: [], dl: [], vec: [] };
    return d;
  }
  function catalogStats() {
    var d = catalogData();
    var byBits = {};
    d.rsa.forEach(function (e) { byBits[e[2]] = (byBits[e[2]] || 0) + 1; });
    return {
      rsa: d.rsa.length, ecc: d.ecc.length, dl: d.dl.length, vec: d.vec.length,
      total: d.rsa.length + d.ecc.length + d.dl.length + d.vec.length,
      rsaByBits: byBits
    };
  }
  function decodeRsa(entry, index) {
    var n = BigInt(entry[0]), p = BigInt(entry[1]);
    return { kind: 'rsa', index: index, n: n, p: p, q: n / p, bits: entry[2] };
  }
  function decodeEcc(entry, index) {
    return {
      kind: 'ecc', index: index,
      curve: makeCurve('catalog-' + index, entry[0], entry[1], entry[2],
        entry[3], entry[4], entry[5]),
      order: entry[5]
    };
  }
  function decodeDl(entry, index) {
    return {
      kind: 'dl', index: index, p: BigInt(entry[0]), g: BigInt(entry[1]),
      y: BigInt(entry[2]), x: BigInt(entry[3])
    };
  }
  function decodeVec(entry, index) {
    return { kind: 'vec', index: index, seed: entry[0],
      input: 'singularity-' + entry[0], sha256: entry[1] };
  }
  var DECODERS = { rsa: decodeRsa, ecc: decodeEcc, dl: decodeDl, vec: decodeVec };
  function catalogGet(kind, index) {
    var arr = catalogData()[kind];
    if (!arr || index < 0 || index >= arr.length) return null;
    return DECODERS[kind](arr[index], index);
  }
  function catalogRandom(rand, kind) {
    var arr = catalogData()[kind];
    if (!arr || !arr.length) return null;
    return catalogGet(kind, Math.floor(rand() * arr.length));
  }
  /* Text/number search across the catalog (used by the UI search box). */
  function catalogSearch(query, limit) {
    limit = limit || 25;
    var q = String(query).toLowerCase().trim(), out = [], d = catalogData();
    if (!q) return out;
    ['rsa', 'ecc', 'dl', 'vec'].forEach(function (kind) {
      var arr = d[kind] || [];
      for (var i = 0; i < arr.length && out.length < limit; i++) {
        var hay = kind + ' ' + i + ' ' + arr[i].join(' ');
        if (hay.toLowerCase().indexOf(q) !== -1) out.push(catalogGet(kind, i));
      }
    });
    return out;
  }
  /* Solve a catalog challenge for real and verify against stored answer.
   * RSA: factor n with Pollard rho (stored p is only used to check).
   * ECC: verify generator order + run an ECDH round-trip on that curve.
   * DL: recover x with baby-step giant-step. Vec: recompute SHA-256. */
  function runChallenge(kind, index, seed) {
    var item = catalogGet(kind, index);
    if (!item) throw new Error('runChallenge: no such entry ' + kind + '/' + index);
    var rand = rng(seed || (index * 2654435761 + 97));
    if (kind === 'rsa') {
      var t0 = Date.now();
      var factors = factorize(item.n, seed || index + 1);
      var ok = factors.length === 2 && factors[0] * factors[1] === item.n &&
        ((factors[0] === item.p && factors[1] === item.q) ||
         (factors[0] === item.q && factors[1] === item.p));
      var broken = rsaBreak(item.n, 65537n, seed || index + 1);
      return { kind: kind, index: index, ok: ok, n: item.n.toString(),
        p: factors[0].toString(), q: factors[1].toString(), bits: item.bits,
        recoveredD: broken.d.toString(), ms: Date.now() - t0 };
    }
    if (kind === 'ecc') {
      var curve = item.curve;
      var ordOk = ecMul(curve, BigInt(item.order), curve.G) === null &&
        ecOnCurve(curve, curve.G);
      var alice = ecKeygen(rand, curve), bob = ecKeygen(rand, curve);
      /* keys must stay inside the generator subgroup for tiny curves */
      alice.priv = BigInt(randInt(rand, 2, Math.max(3, item.order - 1)));
      bob.priv = BigInt(randInt(rand, 2, Math.max(3, item.order - 1)));
      alice.pub = ecMul(curve, alice.priv, curve.G);
      bob.pub = ecMul(curve, bob.priv, curve.G);
      var s1 = ecdhShared(curve, alice.priv, bob.pub);
      var s2 = ecdhShared(curve, bob.priv, alice.pub);
      return { kind: kind, index: index, ok: ordOk && s1.x === s2.x && s1.y === s2.y,
        p: curve.p.toString(), order: item.order,
        sharedX: s1.x.toString() };
    }
    if (kind === 'dl') {
      var found = bsgs(item.g, item.y, item.p, item.p);
      return { kind: kind, index: index, ok: found === item.x,
        p: item.p.toString(), x: found === null ? null : found.toString() };
    }
    var digest = sha256Hex(item.input);
    return { kind: kind, index: index, ok: digest === item.sha256,
      input: item.input, sha256: digest };
  }
  /* Batch-verify a strided sample of the whole catalog (integrity sweep). */
  function catalogSweep(samplePerKind, seed) {
    var rand = rng(seed || 4242), results = {}, allOk = true;
    ['rsa', 'ecc', 'dl', 'vec'].forEach(function (kind) {
      var arr = catalogData()[kind] || [], ok = 0, tried = 0;
      var count = Math.min(samplePerKind || 20, arr.length);
      for (var i = 0; i < count; i++) {
        var idx = Math.floor(rand() * arr.length);
        var r = runChallenge(kind, idx, idx + 7);
        tried++; if (r.ok) ok++; else allOk = false;
      }
      results[kind] = { tried: tried, ok: ok };
    });
    results.allOk = allOk;
    return results;
  }
  /* Difficulty ladder: smallest/largest RSA challenge per bit-size. */
  function rsaLadder() {
    var d = catalogData(), ladder = {};
    d.rsa.forEach(function (e, i) {
      if (!ladder[e[2]]) ladder[e[2]] = { bits: e[2], count: 0, firstIndex: i };
      ladder[e[2]].count++;
    });
    return Object.keys(ladder).map(function (k) { return ladder[k]; })
      .sort(function (a, b) { return a.bits - b.bits; });
  }

  var Core = {
    id: 'cryp',
    fingerprint: 'WHISKYBOSS-SINGULARITY-1005-CRYP',
    rng: rng, randInt: randInt, pick: pick, shuffle: shuffle,
    randBigInt: randBigInt, randBelow: randBelow,
    math: {
      bgcd: bgcd, egcd: egcd, modNorm: modNorm, modInv: modInv,
      modPow: modPow, isqrt: isqrt, isProbablePrime: isProbablePrime,
      nextPrime: nextPrime, randomPrime: randomPrime, lcm: lcm,
      eulerPhiPrimePower: eulerPhiPrimePower,
      carmichaelSemiprime: carmichaelSemiprime,
      trialDivision: trialDivision, pollardRho: pollardRho,
      pollardPMinus1: pollardPMinus1, fermatFactor: fermatFactor,
      factorize: factorize, bsgs: bsgs,
      continuedFraction: continuedFraction, convergents: convergents
    },
    hash: {
      sha256Hex: sha256Hex, sha256Bytes: sha256Bytes, hmacSha256Hex: hmacSha256Hex,
      fnv1a: fnv1a, hashToBigInt: hashToBigInt, kdfDemo: kdfDemo,
      leadingZeroBits: leadingZeroBits, hashPow: hashPow,
      utf8Bytes: utf8Bytes, bytesToHex: bytesToHex, hexToBytes: hexToBytes
    },
    rsa: {
      keygen: rsaKeygen, encryptInt: rsaEncryptInt, decryptInt: rsaDecryptInt,
      decryptCRT: rsaDecryptCRT, encryptText: rsaEncryptText,
      decryptText: rsaDecryptText, sign: rsaSign, verify: rsaVerify,
      break: rsaBreak, textToBigInt: textToBigInt, bigIntToText: bigIntToText
    },
    ecc: {
      CURVES: CURVES, makeCurve: makeCurve, onCurve: ecOnCurve, neg: ecNeg,
      add: ecAdd, double: ecDouble, mul: ecMul, mulTrace: ecMulTrace,
      order: ecOrder, enumeratePoints: ecEnumeratePoints, keygen: ecKeygen,
      ecdhShared: ecdhShared, ecdhKeyHex: ecdhKeyHex,
      ecdsaSign: ecdsaSign, ecdsaVerify: ecdsaVerify,
      compress: ecCompress, decompress: ecDecompress, modSqrt: modSqrt
    },
    zk: {
      schnorrCommit: schnorrCommit, schnorrRespond: schnorrRespond,
      schnorrVerify: schnorrVerify, schnorrProveFS: schnorrProveFS,
      schnorrVerifyFS: schnorrVerifyFS,
      schnorrModPProve: schnorrModPProve, schnorrModPVerify: schnorrModPVerify,
      pedersenSetup: pedersenSetup, pedersenCommit: pedersenCommit,
      pedersenOpen: pedersenOpen,
      chaumPedersenProve: chaumPedersenProve,
      chaumPedersenVerify: chaumPedersenVerify
    },
    pq: {
      lweKeygen: lweKeygen, lweEncrypt: lweEncrypt, lweDecrypt: lweDecrypt,
      lweEncryptText: lweEncryptText, lweDecryptText: lweDecryptText,
      latticeReduce2D: latticeReduce2D, babaiCVP: babaiCVP,
      latticePoints: latticePoints, shortestVectorBrute: shortestVectorBrute,
      polyMulMod: polyMulMod, polyCenter: polyCenter
    },
    cipher: {
      caesar: caesar, vigenere: vigenere, xorCipher: xorCipher,
      crackCaesar: crackCaesar, letterFrequency: letterFrequency,
      chacha20: chacha20, chacha20Block: chacha20Block,
      dhKeypair: dhKeypair, dhShared: dhShared,
      shamirSplit: shamirSplit, shamirCombine: shamirCombine
    },
    catalog: {
      data: catalogData, stats: catalogStats, get: catalogGet,
      random: catalogRandom, search: catalogSearch,
      runChallenge: runChallenge, sweep: catalogSweep, rsaLadder: rsaLadder
    }
  };

  if (typeof window !== 'undefined' && window.SING) {
    window.SING.engines = window.SING.engines || {};
    window.SING.engines.crypCore = Core;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  root.__SING_CRYP_CORE__ = Core;
})(typeof window !== 'undefined' ? window : globalThis);
