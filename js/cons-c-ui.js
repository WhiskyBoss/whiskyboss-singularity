/* WhiskyBoss Singularity #1005 — Consensus engine UI (cons)
 * Copyright © WhiskyBoss, All Rights Reserved.
 * Fingerprint: WHISKYBOSS-SINGULARITY-1005-CONS
 * DOM/canvas only inside open(); logic lives in cons-b-core.js.
 * The chain/BFT network is a 模擬/示意 teaching simulation.
 */
(function (root) {
  'use strict';
  if (typeof window === 'undefined' || !window.SING) return;
  var Core = root.__SING_CONS_CORE__;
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
      'max-height:340px;overflow:auto;font-size:12px"></pre>';
  }
  function btn(id, label) {
    return '<button class="sing-btn sing-btn-primary" id="' + id +
      '" style="margin:4px 6px 4px 0">' + esc(label) + '</button>';
  }
  function input(id, value, size) {
    return '<input id="' + id + '" value="' + esc(value) + '" size="' +
      (size || 16) + '" style="margin:4px 6px 4px 0;padding:6px">';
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
  function num(el, id, fallback) {
    var v = parseInt(el.querySelector('#' + id).value, 10);
    return isNaN(v) ? fallback : v;
  }

  function open(el, ctx) {
    var stats = Core.catalog.stats();
    var timers = [];
    var allocations = { alice: 10000, bob: 5000, carol: 5000, dave: 3000 };
    var built = null;

    el.innerHTML =
      '<p>A living consensus 模擬: mine a proof-of-work chain, watch ' +
      'Byzantine liars try (and fail) to break BFT quorum, split the network ' +
      'and heal it with a reorg, and gossip blocks across ' + fmt(stats.nodes) +
      ' catalog nodes.</p>' +
      '<div class="sing-stats" style="display:flex;flex-wrap:wrap;gap:10px">' +
      stat(fmt(stats.nodes), 'Catalog nodes') +
      stat(fmt(stats.byzantineNodes), 'Byzantine nodes') +
      stat(fmt(stats.txs), 'Catalog transactions') +
      stat(fmt(stats.scenarios), 'Consensus scenarios') +
      stat(fmt(stats.totalStake), 'Total stake') +
      '</div>' +

      panel('⛏️ Proof-of-work blockchain',
        '<p>Blocks are hash-chained with Merkle roots; mining grinds a nonce ' +
        'until the hash has enough leading zero bits. Tampering with history ' +
        'breaks validation instantly.</p>' +
        '<canvas id="cons-chain-canvas" width="640" height="120" ' +
        'style="max-width:100%;border:1px solid rgba(127,127,127,.4);border-radius:8px"></canvas><br>' +
        'difficulty ' + input('cons-diff', '10', 4) +
        'blocks ' + input('cons-blocks', '8', 4) +
        btn('cons-mine', '⛏️ Mine chain') +
        btn('cons-tamper', '😈 Tamper with block 2') +
        btn('cons-merkle', '🌲 Merkle proof demo') +
        out('cons-chain-out')) +

      panel('🗳️ BFT voting with Byzantine liars',
        '<p>PBFT-style prepare → commit. Safety holds while liars ≤ f ' +
        '(n ≥ 3f+1, quorum 2f+1). Liars equivocate, stay silent, vote for ' +
        'garbage digests, or delay.</p>' +
        'validators n ' + input('cons-bft-n', '31', 5) +
        'liars ' + input('cons-bft-byz', '10', 5) +
        'rounds ' + input('cons-bft-rounds', '30', 5) +
        btn('cons-bft-run', '🗳️ Run BFT rounds') +
        btn('cons-bft-catalog', '🎲 Catalog validators') +
        out('cons-bft-out')) +

      panel('🍴 Forks, partitions & reorg',
        '<p>Split the network: two miners extend rival chains. On heal, the ' +
        'heaviest chain wins and the loser’s blocks roll back (orphaned txs ' +
        'return to the mempool).</p>' +
        'chain A blocks ' + input('cons-fork-a', '3', 4) +
        'chain B blocks ' + input('cons-fork-b', '5', 4) +
        btn('cons-fork-run', '🍴 Partition & heal') +
        out('cons-fork-out')) +

      panel('🥩 Proof of stake & finality',
        btn('cons-pos-run', '🎲 Pick proposers (stake-weighted)') +
        btn('cons-finality-run', '✅ Finality gadget check') +
        out('cons-pos-out')) +

      panel('📡 Gossip propagation',
        '<canvas id="cons-gossip-canvas" width="640" height="220" ' +
        'style="max-width:100%;border:1px solid rgba(127,127,127,.4);border-radius:8px"></canvas><br>' +
        'nodes ' + input('cons-gossip-n', '200', 6) +
        'fanout ' + input('cons-gossip-fanout', '4', 4) +
        btn('cons-gossip-run', '📡 Broadcast block') +
        out('cons-gossip-out')) +

      panel('📚 Node / tx / scenario catalog',
        '<p>Search ' + fmt(stats.total) + ' catalog entries (try “taipei”, ' +
        '“transfer”, a node number), replay catalog transactions, or run an ' +
        'integrity sweep.</p>' +
        input('cons-search-q', 'taipei', 24) +
        btn('cons-search-run', '🔍 Search') +
        btn('cons-replay-run', '▶️ Replay 2,000 catalog txs') +
        btn('cons-sweep-run', '✅ Integrity sweep') +
        out('cons-search-out')) +
      '<p style="color:var(--muted)">© WhiskyBoss. All Rights Reserved. ' +
      'Fingerprint WHISKYBOSS-SINGULARITY-1005-CONS · simulation 示意</p>';

    /* ---- chain panel ---- */
    function drawChain(chain) {
      var canvas = el.querySelector('#cons-chain-canvas');
      if (!canvas || !canvas.getContext) return;
      var g = canvas.getContext('2d');
      if (!g) return; /* headless/jsdom canvas */
      g.clearRect(0, 0, canvas.width, canvas.height);
      var shown = chain.slice(-9);
      shown.forEach(function (block, i) {
        var x = 12 + i * 70, y = 34;
        g.strokeStyle = '#e8a33d';
        g.lineWidth = 2;
        g.strokeRect(x, y, 58, 52);
        g.fillStyle = '#e8a33d';
        g.font = 'bold 13px sans-serif';
        g.fillText('#' + block.height, x + 6, y + 18);
        g.fillStyle = '#888';
        g.font = '10px monospace';
        g.fillText(block.hash.slice(0, 8), x + 6, y + 33);
        g.fillText(block.txs.length + ' txs', x + 6, y + 46);
        if (i > 0) {
          g.beginPath();
          g.moveTo(x - 12, y + 26); g.lineTo(x, y + 26);
          g.strokeStyle = '#4da3ff'; g.stroke();
        }
      });
      g.fillStyle = '#888';
      g.font = '12px sans-serif';
      g.fillText('hash-chained blocks (tip on the right)', 12, 20);
    }
    function mineChain() {
      var difficulty = Math.max(0, Math.min(20, num(el, 'cons-diff', 10)));
      var blocks = Math.max(1, Math.min(30, num(el, 'cons-blocks', 8)));
      built = Core.chain.buildChain({
        seed: Date.now() % 1000000007, blocks: blocks,
        difficulty: difficulty, allocations: allocations
      });
      drawChain(built.chain);
      var validation = Core.chain.validateChain(built.chain, allocations);
      var tip = built.chain[built.chain.length - 1];
      setText(el, 'cons-chain-out',
        'mined ' + blocks + ' blocks at difficulty ' + difficulty +
        ' (expected ~' + Math.pow(2, difficulty) + ' hashes/block)\n' +
        'tip #' + tip.height + ' ' + tip.hash.slice(0, 24) + '… nonce ' + tip.nonce + '\n' +
        'chain valid: ' + validation.ok + ' · cumulative work ' +
        fmt(Core.chain.chainWork(built.chain)) + '\n' +
        'balances: ' + Object.keys(built.state.balances).map(function (a) {
          return a + '=' + built.state.balances[a];
        }).join('  ') + '\n' +
        'next difficulty (retarget): ' +
        Core.chain.retargetDifficulty(built.chain, 12, 10));
      if (window.SING.award) window.SING.award(10, 'cons mine chain');
    }
    mineChain();
    on(el, 'cons-mine', mineChain);
    on(el, 'cons-tamper', function () {
      if (!built || built.chain.length < 3) return;
      var forged = JSON.parse(JSON.stringify(built.chain));
      forged[2].txs = [];
      forged[2].merkleRoot = Core.merkle.root([]);
      var validation = Core.chain.validateChain(forged, allocations);
      setText(el, 'cons-chain-out',
        'Attacker emptied block 2 and fixed its Merkle root, but not its hash…\n' +
        'validation: ' + validation.ok + ' — ' + validation.reason + '\n' +
        'Re-mining every later block is the only way, and honest miners ' +
        'extend the real tip faster. That is proof of work.');
    });
    on(el, 'cons-merkle', function () {
      var ids = ['tx-alpha', 'tx-bravo', 'tx-charlie', 'tx-delta', 'tx-echo'];
      var rootHash = Core.merkle.root(ids);
      var proof = Core.merkle.proof(ids, 2);
      setText(el, 'cons-chain-out',
        'Merkle root: ' + rootHash + '\n' +
        'proof for tx-charlie: ' + proof.length + ' hashes\n' +
        proof.map(function (s) {
          return '  ' + s.side + ' ' + s.hash.slice(0, 16) + '…';
        }).join('\n') + '\n' +
        'light-client verify: ' + Core.merkle.verify('tx-charlie', proof, rootHash) + '\n' +
        'forged tx verify: ' + Core.merkle.verify('tx-forged', proof, rootHash));
    });

    /* ---- BFT panel ---- */
    on(el, 'cons-bft-run', function () {
      var n = Math.max(4, Math.min(301, num(el, 'cons-bft-n', 31)));
      var byz = Math.max(0, Math.min(n, num(el, 'cons-bft-byz', 10)));
      var rounds = Math.max(1, Math.min(500, num(el, 'cons-bft-rounds', 30)));
      var sim = Core.bft.simulate(n, byz, rounds, Date.now() % 1000000007);
      setText(el, 'cons-bft-out',
        'n=' + n + ' liars=' + byz + ' → f=' + sim.params.f +
        ', quorum=' + sim.params.quorum + '\n' +
        'decided ' + sim.decided + '/' + rounds + ' rounds (' +
        Math.round(sim.decisionRate * 100) + '%)\n' +
        'safety violations: ' + sim.safetyViolations +
        ' · equivocation evidence caught: ' + sim.evidence + '\n' +
        (byz <= sim.params.f
          ? '✅ liars ≤ f: BFT guarantee holds — safety + liveness.'
          : '⚠️ liars > f: guarantee void — liveness/safety can break. Try n=31, liars=10 vs 20.'));
      if (window.SING.award) window.SING.award(10, 'cons bft sim');
    });
    on(el, 'cons-bft-catalog', function () {
      var nodes = Core.catalog.selectValidators(31, Date.now() % 1000000007);
      if (!nodes.length) { setText(el, 'cons-bft-out', 'Catalog not loaded.'); return; }
      var validators = nodes.map(function (node) {
        return { id: node.id, stake: node.stake, honest: node.honest,
          behaviour: node.behaviour };
      });
      var result = Core.bft.round(validators,
        Core.hash.shortHash('catalog-block-' + Date.now()), Core.rng(123));
      setText(el, 'cons-bft-out',
        'committee of 31 drawn stake-weighted from ' + fmt(stats.nodes) +
        ' catalog nodes\nbyzantine in committee: ' + result.byzantine +
        ' (f=' + result.params.f + ', quorum=' + result.params.quorum + ')\n' +
        'prepare votes for proposal: ' + result.prepareTally +
        ' · best rival: ' + result.rivalTally + '\n' +
        'commit votes: ' + result.commitVotes + '\n' +
        'decided: ' + result.live + ' · safe: ' + result.safe +
        ' · equivocation evidence: ' + result.evidence.length);
    });

    /* ---- fork panel ---- */
    on(el, 'cons-fork-run', function () {
      var blocksA = Math.max(1, Math.min(12, num(el, 'cons-fork-a', 3)));
      var blocksB = Math.max(1, Math.min(12, num(el, 'cons-fork-b', 5)));
      var sim = Core.fork.partitionSim({
        seed: Date.now() % 1000000007, allocations: allocations,
        blocksA: blocksA, blocksB: blocksB, difficulty: 7, commonBlocks: 2
      });
      drawChain(sim.winner);
      setText(el, 'cons-fork-out',
        'partition: chain A height ' + (sim.chainA.length - 1) +
        ' work ' + fmt(sim.workA) + ' vs chain B height ' +
        (sim.chainB.length - 1) + ' work ' + fmt(sim.workB) + '\n' +
        'winner: chain ' + (sim.winnerIsA ? 'A' : 'B') + ' (heaviest)\n' +
        'reorg depth: ' + sim.reorg.depth + ' blocks rolled back, ' +
        sim.reorg.adopted.length + ' adopted, ' +
        sim.reorg.orphanedTxs.length + ' orphaned txs back to mempool\n' +
        'post-reorg chain valid: ' + sim.reorg.ok);
      if (window.SING.award) window.SING.award(10, 'cons fork reorg');
    });

    /* ---- PoS panel ---- */
    on(el, 'cons-pos-run', function () {
      var nodes = Core.catalog.selectValidators(21, 20241217);
      var validators = nodes.length ? nodes : Core.bft.makeValidators(21, 0, Core.rng(1))
        .map(function (v, i) { v.stake = 100 + i * 37; return v; });
      var lines = [];
      for (var h = 1; h <= 8; h++) {
        var proposer = Core.pos.proposer(validators, 'singularity', h);
        lines.push('height ' + h + ' → ' + proposer.id +
          ' (stake ' + proposer.stake + (proposer.region
            ? ', ' + proposer.region : '') + ')');
      }
      setText(el, 'cons-pos-out',
        'Stake-weighted proposer schedule (deterministic from seed+height,\n' +
        'so every honest node derives the same proposer):\n' + lines.join('\n') +
        '\ndouble-sign slash (5%): ' +
        Core.pos.slashAmount(10000, 'double-sign') + ' of 10000 stake');
    });
    on(el, 'cons-finality-run', function () {
      var validators = Core.bft.makeValidators(30, 0, Core.rng(2))
        .map(function (v) { v.stake = 100; return v; });
      var attest = function (count) {
        return validators.slice(0, count).map(function (v) {
          return { validator: v.id };
        });
      };
      var a = Core.bft.finalityCheck(attest(19), validators);
      var b = Core.bft.finalityCheck(attest(20), validators);
      setText(el, 'cons-pos-out',
        '19/30 attesting: ' + Math.round(a.fraction * 100) + '% stake → final: ' + a.final + '\n' +
        '20/30 attesting: ' + Math.round(b.fraction * 100) + '% stake → final: ' + b.final + '\n' +
        'Finality needs ≥ 2/3 stake; reverting a final block means burning ' +
        'at least 1/3 of all stake (accountable safety).');
    });

    /* ---- gossip panel ---- */
    function drawGossip(result) {
      var canvas = el.querySelector('#cons-gossip-canvas');
      if (!canvas || !canvas.getContext) return;
      var g = canvas.getContext('2d');
      if (!g) return; /* headless/jsdom canvas */
      var rand = Core.rng(99);
      g.clearRect(0, 0, canvas.width, canvas.height);
      var colors = ['#ff5c5c', '#e8a33d', '#ffd23d', '#7bd88a', '#4da3ff', '#9a7bff', '#888'];
      result.heardAt.forEach(function (hop) {
        var x = 14 + rand() * (canvas.width - 28);
        var y = 26 + rand() * (canvas.height - 40);
        g.beginPath();
        g.arc(x, y, hop === 0 ? 6 : 3.5, 0, Math.PI * 2);
        g.fillStyle = hop < 0 ? '#555' : colors[Math.min(hop, colors.length - 1)];
        g.fill();
      });
      g.fillStyle = '#888';
      g.font = '12px sans-serif';
      g.fillText('node colour = hops from source (red = source, grey = never heard)', 14, 16);
    }
    on(el, 'cons-gossip-run', function () {
      var n = Math.max(10, Math.min(2000, num(el, 'cons-gossip-n', 200)));
      var fanout = Math.max(1, Math.min(32, num(el, 'cons-gossip-fanout', 4)));
      var result = Core.gossip.simulate(n, fanout, Date.now() % 1000000007);
      drawGossip(result);
      setText(el, 'cons-gossip-out',
        'broadcast to ' + n + ' nodes, fanout ' + fanout + '\n' +
        'reached ' + result.reached + '/' + n + ' (' +
        Math.round(result.coverage * 100) + '%) in ' + result.rounds +
        ' rounds, max ' + result.maxHops + ' hops, ' +
        fmt(result.messages) + ' messages sent\n' +
        'Higher fanout = faster coverage, more bandwidth. Real networks ' +
        'tune this trade-off (plus peer scoring against eclipse attacks).');
    });

    /* ---- catalog panel ---- */
    on(el, 'cons-search-run', function () {
      var q = el.querySelector('#cons-search-q').value;
      var hits = Core.catalog.search(q, 12);
      if (!hits.length) {
        setText(el, 'cons-search-out', 'No hits for “' + q + '”.');
        return;
      }
      setText(el, 'cons-search-out', hits.map(function (h) {
        if (h.kind === 'node') {
          return 'node #' + h.index + ' · ' + h.region + ' · stake ' + h.stake +
            ' · ' + h.latencyMs + 'ms · ' + h.client +
            (h.honest ? '' : ' · 😈 byzantine');
        }
        if (h.kind === 'tx') {
          return 'tx #' + h.index + ' · ' + h.from + ' → ' + h.to + ' · ' +
            h.amount + ' (+fee ' + h.fee + ') · ' + h.type;
        }
        return 'scenario #' + h.index + ' · kind ' + h.scenarioKind +
          ' · outcome ' + h.outcome;
      }).join('\n'));
    });
    on(el, 'cons-replay-run', function () {
      var replay = Core.catalog.replayTxs(2000);
      setText(el, 'cons-search-out',
        'replayed ' + fmt(replay.applied) + ' catalog txs, failures: ' +
        replay.failures.length + '\ntotal supply conserved: ' +
        fmt(replay.supply) + ' (fees go to catalog-miner, nothing minted)');
    });
    on(el, 'cons-sweep-run', function () {
      var sweep = Core.catalog.sweep(60, 555);
      setText(el, 'cons-search-out',
        'Integrity sweep:\nscenarios ' + sweep.scenarios.ok + '/' +
        sweep.scenarios.tried + ' ok\ntx replay applied ' +
        fmt(sweep.txReplay.applied) + ', failures ' + sweep.txReplay.failures +
        (sweep.bft ? '\ncatalog-validator BFT: n=' + sweep.bft.n +
          ' byzantine=' + sweep.bft.byzantine + ' decided=' + sweep.bft.decided +
          ' safe=' + sweep.bft.safe : '') +
        '\nall ok: ' + sweep.allOk);
      if (window.SING.award) window.SING.award(5, 'cons catalog sweep');
    });

    return function destroy() {
      timers.forEach(function (t) { clearInterval(t); });
      el.innerHTML = '';
    };
  }

  window.SING.registerEngine({
    id: 'cons',
    name: 'Consensus Lab',
    icon: '⛓️',
    tagline: 'Blockchain · PoW/PoS · BFT voting vs Byzantine liars · forks & reorg',
    open: open
  });
})(typeof window !== 'undefined' ? window : globalThis);
