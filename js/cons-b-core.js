/* WhiskyBoss Singularity #1005 — Consensus engine core (cons)
 * Copyright © WhiskyBoss, All Rights Reserved.
 * Fingerprint: WHISKYBOSS-SINGULARITY-1005-CONS
 * Real simulations: hash-chained blockchain, PoW mining, PoS validator
 * selection, PBFT-style BFT voting with Byzantine liars (equivocation /
 * silence / wrong-digest), fork choice + reorg, Merkle proofs, slashing
 * evidence, gossip propagation. All 模擬/示意 — a teaching model, not a
 * production chain. Headless: no DOM here. Catalog data in cons-a-data-p*.js
 * is read lazily from the global registry.
 */
(function (root) {
  'use strict';

  /* ---------------- deterministic RNG (mulberry32) ---------------- */
  function rng(seed) {
    var s = (seed >>> 0) || 0x85ebca6b;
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

  /* ---------------- hashing (cyrb64-based, 256-bit output) ----------------
   * Four decorrelated 64-bit lanes (BigInt) mixed FNV-style. This is a fast
   * simulation hash for the demo chain — labelled 示意; a real chain would
   * use SHA-256/Keccak. Deterministic across Node and browsers. */
  var MASK64 = (1n << 64n) - 1n;
  function lane(str, seed) {
    var h = seed & MASK64;
    for (var i = 0; i < str.length; i++) {
      h ^= BigInt(str.charCodeAt(i) & 255);
      h = (h * 0x100000001b3n) & MASK64;               /* FNV prime */
      h ^= h >> 29n;
      h = (h * 0xbf58476d1ce4e5b9n) & MASK64;          /* splitmix-ish mix */
      h ^= h >> 32n;
    }
    h ^= BigInt(str.length);
    h = (h * 0x94d049bb133111ebn) & MASK64;
    h ^= h >> 31n;
    return h & MASK64;
  }
  function hash256(str) {
    str = String(str);
    var parts = [
      lane(str, 0xcbf29ce484222325n),
      lane(str, 0x84222325cbf29ce4n),
      lane(str.split('').reverse().join(''), 0x9e3779b97f4a7c15n),
      lane(str + '#' + str.length, 0x2545f4914f6cdd1dn)
    ];
    return parts.map(function (v) { return v.toString(16).padStart(16, '0'); }).join('');
  }
  function shortHash(str) { return hash256(str).slice(0, 16); }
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
  function hashMeetsDifficulty(hex, difficultyBits) {
    return leadingZeroBits(hex) >= difficultyBits;
  }

  /* ---------------- transactions & accounts ---------------- */
  var TX_TYPES = ['transfer', 'stake', 'unstake', 'vote', 'contract', 'bridge'];
  function makeTx(from, to, amount, fee, nonce, type) {
    var tx = {
      from: from, to: to, amount: amount, fee: fee || 0,
      nonce: nonce || 0, type: type || 'transfer'
    };
    tx.id = shortHash(['tx', from, to, amount, tx.fee, tx.nonce, tx.type].join('|'));
    return tx;
  }
  function txCanonical(tx) {
    return [tx.from, tx.to, tx.amount, tx.fee, tx.nonce, tx.type].join('|');
  }
  /* Ledger state derived by replaying blocks from genesis allocations. */
  function genesisState(allocations) {
    var balances = {}, nonces = {};
    Object.keys(allocations || {}).forEach(function (addr) {
      balances[addr] = allocations[addr];
      nonces[addr] = 0;
    });
    return { balances: balances, nonces: nonces };
  }
  function cloneState(state) {
    return {
      balances: Object.assign({}, state.balances),
      nonces: Object.assign({}, state.nonces)
    };
  }
  function balanceOf(state, addr) { return state.balances[addr] || 0; }
  function nonceOf(state, addr) { return state.nonces[addr] || 0; }
  /* Validate a tx against state; returns {ok, reason}. Does not mutate. */
  function validateTx(state, tx) {
    if (!tx || typeof tx.amount !== 'number' || tx.amount <= 0) {
      return { ok: false, reason: 'amount must be positive' };
    }
    if (tx.fee < 0) return { ok: false, reason: 'negative fee' };
    if (tx.from === tx.to && tx.type === 'transfer') {
      return { ok: false, reason: 'self-transfer' };
    }
    if (balanceOf(state, tx.from) < tx.amount + tx.fee) {
      return { ok: false, reason: 'insufficient balance' };
    }
    if (tx.nonce !== nonceOf(state, tx.from)) {
      return { ok: false, reason: 'nonce mismatch: expected ' +
        nonceOf(state, tx.from) + ' got ' + tx.nonce };
    }
    return { ok: true, reason: 'ok' };
  }
  function applyTx(state, tx, minerAddr) {
    var check = validateTx(state, tx);
    if (!check.ok) return check;
    state.balances[tx.from] = balanceOf(state, tx.from) - tx.amount - tx.fee;
    state.balances[tx.to] = balanceOf(state, tx.to) + tx.amount;
    if (minerAddr && tx.fee > 0) {
      state.balances[minerAddr] = balanceOf(state, minerAddr) + tx.fee;
    }
    state.nonces[tx.from] = nonceOf(state, tx.from) + 1;
    return { ok: true, reason: 'applied' };
  }
  function totalSupply(state) {
    return Object.keys(state.balances)
      .reduce(function (sum, a) { return sum + state.balances[a]; }, 0);
  }

  /* ---------------- Merkle tree ---------------- */
  function merkleRoot(txIds) {
    if (!txIds.length) return hash256('empty-block');
    var level = txIds.map(function (id) { return hash256('leaf:' + id); });
    while (level.length > 1) {
      var next = [];
      for (var i = 0; i < level.length; i += 2) {
        var left = level[i];
        var right = level[i + 1] !== undefined ? level[i + 1] : left;
        next.push(hash256('node:' + left + right));
      }
      level = next;
    }
    return level[0];
  }
  function merkleProof(txIds, index) {
    if (index < 0 || index >= txIds.length) return null;
    var level = txIds.map(function (id) { return hash256('leaf:' + id); });
    var proof = [], idx = index;
    while (level.length > 1) {
      var siblingIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
      var sibling = siblingIdx < level.length ? level[siblingIdx] : level[idx];
      proof.push({ hash: sibling, side: idx % 2 === 0 ? 'right' : 'left' });
      var next = [];
      for (var i = 0; i < level.length; i += 2) {
        var left = level[i];
        var right = level[i + 1] !== undefined ? level[i + 1] : left;
        next.push(hash256('node:' + left + right));
      }
      level = next;
      idx = Math.floor(idx / 2);
    }
    return proof;
  }
  function merkleVerify(txId, proof, rootHash) {
    var cur = hash256('leaf:' + txId);
    proof.forEach(function (step) {
      cur = step.side === 'right'
        ? hash256('node:' + cur + step.hash)
        : hash256('node:' + step.hash + cur);
    });
    return cur === rootHash;
  }

  /* ---------------- blocks & chain ---------------- */
  function blockHeaderString(block) {
    return [block.height, block.prevHash, block.merkleRoot, block.timestamp,
      block.miner, block.difficulty, block.nonce].join('|');
  }
  function hashBlock(block) { return hash256('block:' + blockHeaderString(block)); }
  function makeBlock(height, prevHash, txs, miner, difficulty, timestamp) {
    var block = {
      height: height, prevHash: prevHash, txs: txs.slice(),
      miner: miner, difficulty: difficulty || 0,
      timestamp: timestamp || 1700000000 + height * 12,
      nonce: 0, reward: 50
    };
    block.merkleRoot = merkleRoot(txs.map(function (t) { return t.id; }));
    block.hash = hashBlock(block);
    return block;
  }
  function genesisBlock(miner) {
    var g = makeBlock(0, '0'.repeat(64), [], miner || 'genesis', 0, 1700000000);
    g.reward = 0;
    return g;
  }
  /* Proof-of-work: grind nonce until hash has `difficulty` leading zero bits. */
  function mineBlock(block, maxNonce) {
    var limit = maxNonce || 20000000, start = Date.now();
    for (var nonce = 0; nonce < limit; nonce++) {
      block.nonce = nonce;
      block.hash = hashBlock(block);
      if (hashMeetsDifficulty(block.hash, block.difficulty)) {
        return { block: block, tries: nonce + 1, ms: Date.now() - start };
      }
    }
    return null;
  }
  function blockWork(block) { return Math.pow(2, block.difficulty); }
  function chainWork(blocks) {
    return blocks.reduce(function (s, b) { return s + blockWork(b); }, 0);
  }
  /* Full chain validation: linkage, hashes, PoW, merkle, tx replay, rewards. */
  function validateChain(blocks, allocations) {
    if (!blocks.length) return { ok: false, reason: 'empty chain' };
    var state = genesisState(allocations);
    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      if (block.height !== i) {
        return { ok: false, reason: 'height gap at ' + i, height: i };
      }
      if (i > 0 && block.prevHash !== blocks[i - 1].hash) {
        return { ok: false, reason: 'broken link at height ' + i, height: i };
      }
      if (hashBlock(block) !== block.hash) {
        return { ok: false, reason: 'hash mismatch at height ' + i, height: i };
      }
      if (!hashMeetsDifficulty(block.hash, block.difficulty)) {
        return { ok: false, reason: 'insufficient work at height ' + i, height: i };
      }
      var root = merkleRoot(block.txs.map(function (t) { return t.id; }));
      if (root !== block.merkleRoot) {
        return { ok: false, reason: 'merkle mismatch at height ' + i, height: i };
      }
      for (var j = 0; j < block.txs.length; j++) {
        var res = applyTx(state, block.txs[j], block.miner);
        if (!res.ok) {
          return { ok: false, reason: 'tx invalid at height ' + i + ': ' + res.reason, height: i };
        }
      }
      if (block.reward > 0) {
        state.balances[block.miner] = balanceOf(state, block.miner) + block.reward;
      }
    }
    return { ok: true, reason: 'valid', state: state, height: blocks.length - 1 };
  }
  function replayState(blocks, allocations) {
    var v = validateChain(blocks, allocations);
    return v.ok ? v.state : null;
  }
  /* Difficulty adjustment (Bitcoin-style retarget, simplified). */
  function retargetDifficulty(blocks, targetBlockTime, windowSize) {
    windowSize = windowSize || 10;
    if (blocks.length < 2) return blocks.length ? blocks[0].difficulty : 8;
    var slice = blocks.slice(-Math.min(windowSize, blocks.length));
    var actual = slice[slice.length - 1].timestamp - slice[0].timestamp;
    var expected = targetBlockTime * (slice.length - 1);
    var current = slice[slice.length - 1].difficulty;
    if (actual <= 0) return current + 1;
    var ratio = expected / actual;
    var delta = Math.round(Math.log2(ratio));
    return Math.max(0, Math.min(32, current + Math.max(-2, Math.min(2, delta))));
  }

  /* ---------------- mempool ---------------- */
  function Mempool(capacity) {
    this.capacity = capacity || 5000;
    this.txs = new Map();
  }
  Mempool.prototype.add = function (tx) {
    if (this.txs.has(tx.id)) return { ok: false, reason: 'duplicate' };
    if (this.txs.size >= this.capacity) {
      /* evict lowest-fee tx if the newcomer pays more */
      var worst = null;
      this.txs.forEach(function (t) { if (!worst || t.fee < worst.fee) worst = t; });
      if (worst && tx.fee <= worst.fee) return { ok: false, reason: 'mempool full, fee too low' };
      if (worst) this.txs.delete(worst.id);
    }
    this.txs.set(tx.id, tx);
    return { ok: true, reason: 'added' };
  };
  Mempool.prototype.remove = function (id) { return this.txs.delete(id); };
  Mempool.prototype.size = function () { return this.txs.size; };
  /* Pick highest-fee txs that are sequentially valid against state. */
  Mempool.prototype.selectForBlock = function (state, maxTxs) {
    var sorted = Array.from(this.txs.values())
      .sort(function (a, b) { return b.fee - a.fee; });
    var sim = cloneState(state), chosen = [];
    for (var i = 0; i < sorted.length && chosen.length < (maxTxs || 100); i++) {
      if (validateTx(sim, sorted[i]).ok) {
        applyTx(sim, sorted[i], null);
        chosen.push(sorted[i]);
      }
    }
    return chosen;
  };
  Mempool.prototype.pruneConfirmed = function (blocks) {
    var self = this, removed = 0;
    blocks.forEach(function (block) {
      block.txs.forEach(function (tx) { if (self.txs.delete(tx.id)) removed++; });
    });
    return removed;
  };
  Mempool.prototype.stats = function () {
    var fees = Array.from(this.txs.values()).map(function (t) { return t.fee; });
    fees.sort(function (a, b) { return a - b; });
    return {
      size: fees.length,
      minFee: fees.length ? fees[0] : 0,
      medianFee: fees.length ? fees[Math.floor(fees.length / 2)] : 0,
      maxFee: fees.length ? fees[fees.length - 1] : 0
    };
  };

  /* ---------------- proof of stake ---------------- */
  function totalStake(validators) {
    return validators.reduce(function (s, v) { return s + v.stake; }, 0);
  }
  /* Stake-weighted proposer selection, seeded by (seed, height) so every
   * honest node independently derives the same proposer. */
  function posProposer(validators, seed, height) {
    var total = totalStake(validators);
    if (!total) return null;
    var roll = parseInt(hash256('pos:' + seed + ':' + height).slice(0, 12), 16) / 0x1000000000000;
    var target = roll * total, acc = 0;
    for (var i = 0; i < validators.length; i++) {
      acc += validators[i].stake;
      if (target < acc) return validators[i];
    }
    return validators[validators.length - 1];
  }
  function posCommittee(validators, seed, height, size) {
    var rand = rng(parseInt(hash256('committee:' + seed + ':' + height).slice(0, 8), 16));
    var pool = validators.slice(), committee = [];
    while (committee.length < Math.min(size, pool.length)) {
      var chosen = posProposer(pool, seed + ':' + committee.length, height);
      committee.push(chosen);
      pool = pool.filter(function (v) { return v !== chosen; });
      void rand;
    }
    return committee;
  }
  /* Nothing-at-stake / long-range sanity: slash fraction for equivocation. */
  function slashAmount(stake, offence) {
    var rates = { 'double-sign': 0.05, 'surround-vote': 0.01, 'downtime': 0.001 };
    return Math.floor(stake * (rates[offence] || 0.01));
  }
  /* Double-sign evidence: two different blocks, same height, same proposer. */
  function findDoubleSignEvidence(blocksA, blocksB) {
    var evidence = [];
    var byHeight = {};
    blocksA.forEach(function (b) { byHeight[b.height + ':' + b.miner] = b; });
    blocksB.forEach(function (b) {
      var other = byHeight[b.height + ':' + b.miner];
      if (other && other.hash !== b.hash) {
        evidence.push({
          validator: b.miner, height: b.height,
          hashA: other.hash, hashB: b.hash,
          offence: 'double-sign'
        });
      }
    });
    return evidence;
  }

  /* ---------------- BFT voting (PBFT-style) ----------------
   * n validators, f Byzantine tolerated when n >= 3f+1, quorum = 2f+1.
   * Phases: pre-prepare (leader proposal) -> prepare votes -> commit votes.
   * Byzantine behaviours: 'equivocate' (vote for two digests), 'silent',
   * 'wrong-digest' (vote for a garbage digest), 'delay' (vote arrives late).
   * Safety: two different digests can never both reach quorum when
   * byzantine <= f. Liveness fails (no quorum) when too many are silent. */
  var BYZANTINE_BEHAVIOURS = ['equivocate', 'silent', 'wrong-digest', 'delay'];
  function bftParams(n) {
    var f = Math.floor((n - 1) / 3);
    return { n: n, f: f, quorum: 2 * f + 1, tolerable: n >= 3 * f + 1 };
  }
  function makeValidators(n, byzantineCount, rand, behaviours) {
    var validators = [];
    for (var i = 0; i < n; i++) {
      validators.push({
        id: 'v' + i, stake: 100, honest: i >= byzantineCount,
        behaviour: i < byzantineCount
          ? (behaviours && behaviours[i]) || pick(rand, BYZANTINE_BEHAVIOURS)
          : 'honest'
      });
    }
    return shuffle(rand, validators);
  }
  function bftRound(validators, proposalDigest, rand, options) {
    options = options || {};
    var n = validators.length;
    var params = bftParams(n);
    var leader = validators[options.leaderIndex || 0];
    var log = [];
    log.push({ phase: 'pre-prepare', from: leader.id, digest: proposalDigest });
    /* --- prepare phase: collect votes per digest --- */
    var prepareVotes = {};   /* digest -> Set of voter ids */
    var votes = [];
    function castVote(validator, digest, phase) {
      votes.push({ voter: validator.id, digest: digest, phase: phase,
        honest: validator.honest, behaviour: validator.behaviour });
      if (phase === 'prepare') {
        prepareVotes[digest] = prepareVotes[digest] || {};
        prepareVotes[digest][validator.id] = true;
      }
    }
    validators.forEach(function (v) {
      if (v.honest) { castVote(v, proposalDigest, 'prepare'); return; }
      if (v.behaviour === 'silent') return;
      if (v.behaviour === 'wrong-digest') {
        castVote(v, shortHash('garbage:' + v.id + ':' + proposalDigest), 'prepare');
      } else if (v.behaviour === 'equivocate') {
        castVote(v, proposalDigest, 'prepare');
        castVote(v, shortHash('rival:' + proposalDigest), 'prepare');
      } else if (v.behaviour === 'delay') {
        if (rand() < 0.5) castVote(v, proposalDigest, 'prepare');
      }
    });
    function countVotes(map, digest) {
      return map[digest] ? Object.keys(map[digest]).length : 0;
    }
    var preparedDigests = Object.keys(prepareVotes).filter(function (d) {
      return countVotes(prepareVotes, d) >= params.quorum;
    });
    log.push({ phase: 'prepare', tally: Object.keys(prepareVotes).map(function (d) {
      return { digest: d, votes: countVotes(prepareVotes, d) };
    }) });
    /* --- commit phase: honest validators commit only to prepared digests --- */
    var commitVotes = {};
    if (preparedDigests.indexOf(proposalDigest) !== -1) {
      validators.forEach(function (v) {
        if (v.honest || v.behaviour === 'equivocate' || v.behaviour === 'delay') {
          if (v.behaviour === 'delay' && rand() < 0.5) return;
          commitVotes[v.id] = proposalDigest;
          votes.push({ voter: v.id, digest: proposalDigest, phase: 'commit',
            honest: v.honest, behaviour: v.behaviour });
        }
      });
    }
    var commitCount = Object.keys(commitVotes).length;
    var decided = commitCount >= params.quorum ? proposalDigest : null;
    log.push({ phase: 'commit', votes: commitCount, quorum: params.quorum });
    /* equivocation evidence: same voter, two digests, same phase */
    var evidence = [], seen = {};
    votes.forEach(function (vote) {
      var key = vote.voter + ':' + vote.phase;
      if (seen[key] && seen[key] !== vote.digest) {
        evidence.push({ validator: vote.voter, phase: vote.phase,
          digestA: seen[key], digestB: vote.digest, offence: 'equivocation' });
      }
      seen[key] = vote.digest;
    });
    var byzantine = validators.filter(function (v) { return !v.honest; }).length;
    return {
      decided: decided, digest: proposalDigest,
      params: params, byzantine: byzantine,
      prepareTally: countVotes(prepareVotes, proposalDigest),
      rivalTally: Math.max.apply(null, [0].concat(Object.keys(prepareVotes)
        .filter(function (d) { return d !== proposalDigest; })
        .map(function (d) { return countVotes(prepareVotes, d); }))),
      commitVotes: commitCount,
      safe: preparedDigests.length <= 1,
      live: decided !== null,
      evidence: evidence, votes: votes, log: log,
      guaranteeHolds: byzantine <= params.f
    };
  }
  /* Run many BFT rounds; report decision rate + any safety violation. */
  function bftSimulate(n, byzantineCount, rounds, seed) {
    var rand = rng(seed || 777);
    var decided = 0, safetyViolations = 0, totalEvidence = 0;
    for (var r = 0; r < rounds; r++) {
      var validators = makeValidators(n, byzantineCount, rand);
      var result = bftRound(validators, shortHash('proposal:' + seed + ':' + r), rand);
      if (result.decided) decided++;
      if (!result.safe) safetyViolations++;
      totalEvidence += result.evidence.length;
    }
    return {
      n: n, byzantine: byzantineCount, rounds: rounds,
      decided: decided, decisionRate: rounds ? decided / rounds : 0,
      safetyViolations: safetyViolations, evidence: totalEvidence,
      params: bftParams(n)
    };
  }
  /* Finality gadget: a block is final once >= 2/3 stake attests to it. */
  function finalityCheck(attestations, validators) {
    var total = totalStake(validators);
    var byId = {};
    validators.forEach(function (v) { byId[v.id] = v; });
    var attested = 0, seen = {};
    attestations.forEach(function (a) {
      if (byId[a.validator] && !seen[a.validator]) {
        seen[a.validator] = true;
        attested += byId[a.validator].stake;
      }
    });
    return {
      attestedStake: attested, totalStake: total,
      fraction: total ? attested / total : 0,
      final: total > 0 && attested * 3 >= total * 2
    };
  }

  /* ---------------- forks & reorg ---------------- */
  /* Fork choice: heaviest chain (most cumulative work), tie -> longer,
   * then lexicographically smaller tip hash (deterministic for all nodes). */
  function forkChoice(chains) {
    var best = null, bestWork = -1;
    chains.forEach(function (chain) {
      var work = chainWork(chain);
      var tip = chain.length ? chain[chain.length - 1].hash : '';
      if (work > bestWork ||
          (work === bestWork && best && chain.length > best.length) ||
          (work === bestWork && best && chain.length === best.length &&
           tip < best[best.length - 1].hash)) {
        best = chain; bestWork = work;
      }
    });
    return best;
  }
  function commonAncestor(chainA, chainB) {
    var i = 0;
    while (i < chainA.length && i < chainB.length &&
           chainA[i].hash === chainB[i].hash) i++;
    return i - 1; /* height of last shared block, -1 if none */
  }
  /* Reorg from current chain to new chain: returns rolled-back blocks,
   * adopted blocks, orphaned txs (back to mempool) and the new state. */
  function reorg(current, incoming, allocations) {
    var ancestor = commonAncestor(current, incoming);
    var rolledBack = current.slice(ancestor + 1);
    var adopted = incoming.slice(ancestor + 1);
    var validation = validateChain(incoming, allocations);
    if (!validation.ok) {
      return { ok: false, reason: validation.reason, depth: rolledBack.length };
    }
    var adoptedTxIds = {};
    adopted.forEach(function (b) {
      b.txs.forEach(function (tx) { adoptedTxIds[tx.id] = true; });
    });
    var orphanedTxs = [];
    rolledBack.forEach(function (b) {
      b.txs.forEach(function (tx) {
        if (!adoptedTxIds[tx.id]) orphanedTxs.push(tx);
      });
    });
    return {
      ok: true, ancestorHeight: ancestor, depth: rolledBack.length,
      rolledBack: rolledBack, adopted: adopted,
      orphanedTxs: orphanedTxs, chain: incoming, state: validation.state
    };
  }
  /* Simulate a network partition: two groups mine independently, then heal. */
  function partitionSim(options) {
    var rand = rng(options.seed || 99);
    var allocations = options.allocations;
    var base = [genesisBlock('genesis')];
    var state = genesisState(allocations);
    var i;
    for (i = 0; i < (options.commonBlocks || 2); i++) {
      var common = makeBlock(base.length, base[base.length - 1].hash, [],
        'miner-common', options.difficulty || 6);
      mineBlock(common);
      base.push(common);
      state.balances['miner-common'] = balanceOf(state, 'miner-common') + common.reward;
    }
    function extend(chain, miner, count, txFactory) {
      var out = chain.slice();
      for (var j = 0; j < count; j++) {
        var txs = txFactory ? txFactory(out.length) : [];
        var block = makeBlock(out.length, out[out.length - 1].hash, txs,
          miner, options.difficulty || 6,
          1700000000 + out.length * 12 + randInt(rand, 0, 5));
        mineBlock(block);
        out.push(block);
      }
      return out;
    }
    var chainA = extend(base, 'miner-a', options.blocksA || 3, options.txFactoryA);
    var chainB = extend(base, 'miner-b', options.blocksB || 5, options.txFactoryB);
    var winner = forkChoice([chainA, chainB]);
    var loser = winner === chainA ? chainB : chainA;
    var result = reorg(loser, winner, allocations);
    return {
      chainA: chainA, chainB: chainB, winner: winner, loser: loser,
      winnerIsA: winner === chainA, reorg: result,
      workA: chainWork(chainA), workB: chainWork(chainB)
    };
  }

  /* ---------------- gossip propagation ---------------- */
  /* Epidemic broadcast over a random geometric-ish graph; returns the round
   * each node first hears the message (latency in hops). */
  function gossipSim(nodeCount, fanout, seed, sourceIndex) {
    var rand = rng(seed || 1234);
    var peers = [];
    var i, j;
    for (i = 0; i < nodeCount; i++) {
      var set = {};
      while (Object.keys(set).length < Math.min(fanout, nodeCount - 1)) {
        var p = randInt(rand, 0, nodeCount - 1);
        if (p !== i) set[p] = true;
      }
      peers.push(Object.keys(set).map(Number));
    }
    var heardAt = new Array(nodeCount).fill(-1);
    var source = sourceIndex || 0;
    heardAt[source] = 0;
    var frontier = [source], round = 0, messages = 0;
    while (frontier.length && round < 100) {
      round++;
      var next = [];
      frontier.forEach(function (node) {
        peers[node].forEach(function (peer) {
          messages++;
          if (heardAt[peer] === -1) { heardAt[peer] = round; next.push(peer); }
        });
      });
      frontier = next;
    }
    var reached = heardAt.filter(function (h) { return h >= 0; }).length;
    return {
      nodeCount: nodeCount, fanout: fanout, heardAt: heardAt,
      rounds: round, messages: messages, reached: reached,
      coverage: nodeCount ? reached / nodeCount : 0,
      maxHops: Math.max.apply(null, heardAt)
    };
  }
  /* Chain builder used by UI + tests: mine `count` blocks with txs. */
  function buildChain(options) {
    var rand = rng(options.seed || 2024);
    var allocations = options.allocations || { alice: 10000, bob: 5000, carol: 5000 };
    var accounts = Object.keys(allocations);
    var chain = [genesisBlock('genesis')];
    var mempool = new Mempool(10000);
    var state = genesisState(allocations);
    for (var h = 1; h <= (options.blocks || 10); h++) {
      var txCount = options.txsPerBlock !== undefined
        ? options.txsPerBlock : randInt(rand, 1, 5);
      for (var t = 0; t < txCount; t++) {
        var from = pick(rand, accounts);
        var to = pick(rand, accounts);
        if (to === from) continue;
        mempool.add(makeTx(from, to, randInt(rand, 1, 50),
          randInt(rand, 0, 5), nonceOf(state, from) +
          Array.from(mempool.txs.values()).filter(function (x) {
            return x.from === from;
          }).length));
      }
      var chosen = mempool.selectForBlock(state, 20);
      var miner = options.miners
        ? options.miners[h % options.miners.length] : 'miner-' + (h % 3);
      var block = makeBlock(h, chain[h - 1].hash, chosen, miner,
        options.difficulty !== undefined ? options.difficulty : 8,
        1700000000 + h * 12);
      var mined = mineBlock(block);
      if (!mined) throw new Error('buildChain: mining failed at height ' + h);
      chain.push(block);
      mempool.pruneConfirmed([block]);
      chosen.forEach(function (tx) { applyTx(state, tx, miner); });
      state.balances[miner] = balanceOf(state, miner) + block.reward;
    }
    return { chain: chain, state: state, mempool: mempool, allocations: allocations };
  }

  /* ---------------- node / tx / scenario catalog ----------------
   * Data parts (cons-a-data-p*.js, generated) append compact arrays to
   * root.__SING_DATA_CONS__ = { nodes:[], txs:[], scenarios:[] } where
   *   nodes:     [stake, regionIdx, latencyMs, reliabilityPermille, byz, clientIdx]
   *   txs:       [fromIdx, toIdx, amount, fee, nonce, typeIdx]
   *              (sequentially valid against catalogAllocations())
   *   scenarios: [kind, a, b, c, d, outcome]
   *              kind 0 BFT tally: a=n b=honestVotes c=byzFor d=byzAgainst
   *              kind 1 fork:      a=workA b=workB c=lenA d=lenB, outcome 0/1 = winner
   *              kind 2 finality:  a=attestedStake b=totalStake c=validators d=attesters
   * Every entry is consumed: validator selection, tx replay, scenario
   * evaluation and search below all read the real catalog. */
  var REGIONS = ['taipei', 'tokyo', 'singapore', 'frankfurt', 'virginia',
    'oregon', 'london', 'sydney', 'mumbai', 'sao-paulo', 'toronto', 'seoul'];
  var CLIENTS = ['whisky-geth', 'bosschain', 'singularity-node', 'cask-client',
    'barrel-core', 'peatd', 'stillhouse', 'angel-share'];
  var CATALOG_ACCOUNTS = 1000;
  function catalogData() {
    var d = root.__SING_DATA_CONS__;
    if (!d) return { nodes: [], txs: [], scenarios: [] };
    return d;
  }
  function catalogStats() {
    var d = catalogData();
    var byz = 0, stake = 0;
    d.nodes.forEach(function (e) { byz += e[4]; stake += e[0]; });
    var kinds = [0, 0, 0];
    d.scenarios.forEach(function (e) { if (kinds[e[0]] !== undefined) kinds[e[0]]++; });
    return {
      nodes: d.nodes.length, txs: d.txs.length, scenarios: d.scenarios.length,
      total: d.nodes.length + d.txs.length + d.scenarios.length,
      byzantineNodes: byz, totalStake: stake, scenarioKinds: kinds
    };
  }
  function decodeNode(entry, index) {
    return {
      kind: 'node', index: index, id: 'node-' + index,
      stake: entry[0], region: REGIONS[entry[1] % REGIONS.length],
      latencyMs: entry[2], reliability: entry[3] / 1000,
      honest: entry[4] === 0,
      behaviour: entry[4] === 0 ? 'honest'
        : BYZANTINE_BEHAVIOURS[index % BYZANTINE_BEHAVIOURS.length],
      client: CLIENTS[entry[5] % CLIENTS.length]
    };
  }
  function accountName(idx) { return 'acct-' + idx; }
  function decodeTx(entry, index) {
    var tx = makeTx(accountName(entry[0]), accountName(entry[1]),
      entry[2], entry[3], entry[4], TX_TYPES[entry[5] % TX_TYPES.length]);
    tx.kind = 'tx'; tx.index = index;
    return tx;
  }
  function decodeScenario(entry, index) {
    return { kind: 'scenario', index: index, scenarioKind: entry[0],
      a: entry[1], b: entry[2], c: entry[3], d: entry[4], outcome: entry[5] };
  }
  var DECODERS = { node: decodeNode, tx: decodeTx, scenario: decodeScenario };
  var CATALOG_KEYS = { node: 'nodes', tx: 'txs', scenario: 'scenarios' };
  function catalogGet(kind, index) {
    var arr = catalogData()[CATALOG_KEYS[kind]];
    if (!arr || index < 0 || index >= arr.length) return null;
    return DECODERS[kind](arr[index], index);
  }
  function catalogRandom(rand, kind) {
    var arr = catalogData()[CATALOG_KEYS[kind]];
    if (!arr || !arr.length) return null;
    return catalogGet(kind, Math.floor(rand() * arr.length));
  }
  function catalogSearch(query, limit) {
    limit = limit || 25;
    var q = String(query).toLowerCase().trim(), out = [], d = catalogData();
    if (!q) return out;
    ['node', 'tx', 'scenario'].forEach(function (kind) {
      var arr = d[CATALOG_KEYS[kind]] || [];
      for (var i = 0; i < arr.length && out.length < limit; i++) {
        var decoded = DECODERS[kind](arr[i], i);
        var hay = (kind + ' ' + i + ' ' + arr[i].join(' ') + ' ' +
          (decoded.region || '') + ' ' + (decoded.client || '') + ' ' +
          (decoded.type || '')).toLowerCase();
        if (hay.indexOf(q) !== -1) out.push(decoded);
      }
    });
    return out;
  }
  /* Genesis allocations the catalog tx stream was generated against.
   * MUST match the generator: balance(i) = 1000 + (i * 37) % 5000. */
  function catalogAllocations() {
    var allocations = {};
    for (var i = 0; i < CATALOG_ACCOUNTS; i++) {
      allocations[accountName(i)] = 1000 + (i * 37) % 5000;
    }
    return allocations;
  }
  /* Replay the first `count` catalog txs; every one must apply cleanly. */
  function replayCatalogTxs(count, offset) {
    var d = catalogData();
    var state = genesisState(catalogAllocations());
    var start = offset || 0;
    /* replaying from an offset still needs the prefix for nonce/balance */
    var end = Math.min(d.txs.length, start + (count || d.txs.length));
    var applied = 0, failures = [];
    for (var i = 0; i < end; i++) {
      var tx = decodeTx(d.txs[i], i);
      var res = applyTx(state, tx, 'catalog-miner');
      if (res.ok) { if (i >= start) applied++; }
      else failures.push({ index: i, reason: res.reason });
    }
    return { applied: applied, failures: failures, state: state,
      supply: totalSupply(state) };
  }
  /* Stake-weighted validator committee drawn from the node catalog. */
  function selectCatalogValidators(count, seed) {
    var d = catalogData();
    if (!d.nodes.length) return [];
    var rand = rng(seed || 31337);
    var chosen = [], used = {};
    var guard = 0;
    while (chosen.length < Math.min(count, d.nodes.length) && guard++ < count * 100) {
      /* weighted sample: roll over cumulative stake via random node + accept
       * with probability stake/maxStake (rejection sampling) */
      var idx = Math.floor(rand() * d.nodes.length);
      if (used[idx]) continue;
      var node = decodeNode(d.nodes[idx], idx);
      if (rand() * 10000 <= node.stake || guard > count * 50) {
        used[idx] = true;
        chosen.push(node);
      }
    }
    return chosen;
  }
  /* Evaluate one catalog scenario from first principles; compare outcome. */
  function evaluateScenario(entry) {
    var s = Array.isArray(entry) ? decodeScenario(entry, -1) : entry;
    if (s.scenarioKind === 0) {
      /* BFT tally: decided iff votes-for reach quorum; safe iff the rival
       * tally cannot also reach quorum. outcome: 1 decided, 0 not. */
      var params = bftParams(s.a);
      var votesFor = s.b + s.c;
      var decided = votesFor >= params.quorum ? 1 : 0;
      return { kind: 0, decided: decided === 1, quorum: params.quorum,
        votesFor: votesFor, votesAgainst: s.d,
        safe: !(votesFor >= params.quorum && s.d >= params.quorum),
        ok: decided === s.outcome };
    }
    if (s.scenarioKind === 1) {
      /* fork choice on descriptors: work, then length, then A on tie */
      var winner;
      if (s.a !== s.b) winner = s.a > s.b ? 0 : 1;
      else if (s.c !== s.d) winner = s.c > s.d ? 0 : 1;
      else winner = 0;
      return { kind: 1, winner: winner, workA: s.a, workB: s.b,
        ok: winner === s.outcome };
    }
    /* finality: final iff attested >= 2/3 of total stake */
    var final = s.b > 0 && s.a * 3 >= s.b * 2 ? 1 : 0;
    return { kind: 2, final: final === 1,
      fraction: s.b ? s.a / s.b : 0, ok: final === s.outcome };
  }
  function runCatalogScenario(index) {
    var s = catalogGet('scenario', index);
    if (!s) throw new Error('runCatalogScenario: no entry ' + index);
    var result = evaluateScenario(s);
    result.index = index;
    result.entry = s;
    return result;
  }
  /* Integrity sweep: sampled scenarios + a catalog tx replay slice +
   * a BFT round with catalog validators. */
  function catalogSweep(sampleScenarios, seed) {
    var rand = rng(seed || 555);
    var d = catalogData();
    var ok = 0, tried = 0;
    var count = Math.min(sampleScenarios || 50, d.scenarios.length);
    for (var i = 0; i < count; i++) {
      var idx = Math.floor(rand() * d.scenarios.length);
      tried++;
      if (runCatalogScenario(idx).ok) ok++;
    }
    var replay = replayCatalogTxs(Math.min(2000, d.txs.length));
    var validators = selectCatalogValidators(31, seed || 555)
      .map(function (node) {
        return { id: node.id, stake: node.stake, honest: node.honest,
          behaviour: node.behaviour };
      });
    var bft = validators.length
      ? bftRound(validators, shortHash('catalog-sweep'), rand) : null;
    return {
      scenarios: { tried: tried, ok: ok },
      txReplay: { applied: replay.applied, failures: replay.failures.length },
      bft: bft ? { decided: !!bft.decided, safe: bft.safe,
        byzantine: bft.byzantine, n: validators.length } : null,
      allOk: ok === tried && replay.failures.length === 0
    };
  }

  var Core = {
    id: 'cons',
    fingerprint: 'WHISKYBOSS-SINGULARITY-1005-CONS',
    rng: rng, randInt: randInt, pick: pick, shuffle: shuffle,
    hash: {
      hash256: hash256, shortHash: shortHash,
      leadingZeroBits: leadingZeroBits,
      hashMeetsDifficulty: hashMeetsDifficulty
    },
    tx: {
      TYPES: TX_TYPES, makeTx: makeTx, canonical: txCanonical,
      genesisState: genesisState, cloneState: cloneState,
      balanceOf: balanceOf, nonceOf: nonceOf,
      validateTx: validateTx, applyTx: applyTx, totalSupply: totalSupply
    },
    merkle: { root: merkleRoot, proof: merkleProof, verify: merkleVerify },
    chain: {
      makeBlock: makeBlock, genesisBlock: genesisBlock, hashBlock: hashBlock,
      mineBlock: mineBlock, blockWork: blockWork, chainWork: chainWork,
      validateChain: validateChain, replayState: replayState,
      retargetDifficulty: retargetDifficulty, buildChain: buildChain
    },
    Mempool: Mempool,
    pos: {
      totalStake: totalStake, proposer: posProposer, committee: posCommittee,
      slashAmount: slashAmount, findDoubleSignEvidence: findDoubleSignEvidence
    },
    bft: {
      BEHAVIOURS: BYZANTINE_BEHAVIOURS, params: bftParams,
      makeValidators: makeValidators, round: bftRound,
      simulate: bftSimulate, finalityCheck: finalityCheck
    },
    fork: {
      forkChoice: forkChoice, commonAncestor: commonAncestor,
      reorg: reorg, partitionSim: partitionSim
    },
    gossip: { simulate: gossipSim },
    catalog: {
      REGIONS: REGIONS, CLIENTS: CLIENTS, data: catalogData,
      stats: catalogStats, get: catalogGet, random: catalogRandom,
      search: catalogSearch, allocations: catalogAllocations,
      replayTxs: replayCatalogTxs,
      selectValidators: selectCatalogValidators,
      evaluateScenario: evaluateScenario,
      runScenario: runCatalogScenario, sweep: catalogSweep
    }
  };

  if (typeof window !== 'undefined' && window.SING) {
    window.SING.engines = window.SING.engines || {};
    window.SING.engines.consCore = Core;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  root.__SING_CONS_CORE__ = Core;
})(typeof window !== 'undefined' ? window : globalThis);
