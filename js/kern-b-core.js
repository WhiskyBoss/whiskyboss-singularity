/* WhiskyBoss Singularity #1005 — Kernel engine core.
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Simulated operating-system kernel （模擬）: scheduler, paging/VM+TLB, VFS,
   syscalls, processes/threads, shell, journal crash recovery. Headless-safe. */
(function () {
'use strict';
var ROOT = (typeof window !== 'undefined') ? window : globalThis;
function catalog() {
  return ROOT.__SING_DATA_KERN__ || { programs: [], files: [], syscalls: [], workloads: [], devices: [], signals: [] };
}
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function rng(seed) {
  var s = (seed >>> 0) || 1;
  return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
function avg(a) { return a.length ? sum(a) / a.length : 0; }

/* ============================ Scheduler ============================
   Policies: fcfs, sjf (non-preemptive), srtf (preemptive), rr (quantum),
   priority (preemptive or not, aging), mlfq (multi-level feedback queue
   with per-level quantum/allotment, demotion, periodic priority boost).
   A workload process: {pid,name,arrival,burst,priority,ioEvery,ioTime}
   ioEvery: after this many CPU ticks the process blocks for ioTime ticks. */
var POLICIES = ['fcfs', 'sjf', 'srtf', 'rr', 'priority', 'mlfq'];
function normalizeWorkload(workload) {
  return (workload || []).map(function (p, i) {
    return {
      pid: p.pid != null ? p.pid : i + 1,
      name: p.name || ('proc-' + (i + 1)),
      arrival: Math.max(0, p.arrival | 0),
      burst: Math.max(1, p.burst | 0),
      priority: p.priority != null ? p.priority : 5,
      ioEvery: p.ioEvery | 0,
      ioTime: Math.max(0, p.ioTime | 0),
      remaining: Math.max(1, p.burst | 0),
      state: 'new', firstRun: -1, finish: -1, waiting: 0,
      ioUntil: -1, sinceIo: 0, level: 0, allotmentUsed: 0,
      effectivePriority: p.priority != null ? p.priority : 5,
      cpuUsed: 0, ioCount: 0, preemptions: 0
    };
  });
}
function simulateScheduler(workload, policy, opts) {
  opts = opts || {};
  policy = POLICIES.indexOf(policy) >= 0 ? policy : 'rr';
  var quantum = Math.max(1, opts.quantum | 0 || 4);
  var levels = clamp(opts.levels | 0 || 4, 2, 8);
  var boostEvery = opts.boostEvery != null ? opts.boostEvery | 0 : 50;
  var agingEvery = opts.agingEvery != null ? opts.agingEvery | 0 : 10;
  var preemptive = opts.preemptive !== false;
  var maxTicks = opts.maxTicks | 0 || 1000000;
  var procs = normalizeWorkload(workload);
  var byPid = {}; procs.forEach(function (p) { byPid[p.pid] = p; });
  var ready = [];               // pids, order maintained by policy
  var queues = []; for (var q = 0; q < levels; q++) queues.push([]);
  var timeline = [];            // {tick,pid} pid 0 = idle
  var events = [];              // arrivals, blocks, boosts, demotions...
  var tick = 0, running = null, quantumUsed = 0, switches = 0, lastPid = 0;
  var done = 0, idleTicks = 0, boosts = 0, demotions = 0;
  function mlfqQuantum(level) { return quantum * Math.pow(2, level); }
  function enqueue(p, front) {
    p.state = 'ready';
    if (policy === 'mlfq') { if (front) queues[p.level].unshift(p.pid); else queues[p.level].push(p.pid); }
    else if (front) ready.unshift(p.pid); else ready.push(p.pid);
  }
  function readyCount() {
    if (policy === 'mlfq') return sum(queues.map(function (x) { return x.length; }));
    return ready.length;
  }
  function pickNext() {
    if (policy === 'mlfq') {
      for (var i = 0; i < levels; i++) if (queues[i].length) return byPid[queues[i].shift()];
      return null;
    }
    if (!ready.length) return null;
    var idx = 0;
    if (policy === 'sjf' || policy === 'srtf') {
      for (var j = 1; j < ready.length; j++)
        if (byPid[ready[j]].remaining < byPid[ready[idx]].remaining) idx = j;
    } else if (policy === 'priority') {
      for (var k = 1; k < ready.length; k++)
        if (byPid[ready[k]].effectivePriority < byPid[ready[idx]].effectivePriority) idx = k;
    }
    return byPid[ready.splice(idx, 1)[0]];
  }
  function bestReadyKey() {
    // Key of the best ready process, for preemption decisions.
    if (policy === 'srtf') {
      var m = Infinity; ready.forEach(function (pid) { m = Math.min(m, byPid[pid].remaining); }); return m;
    }
    if (policy === 'priority') {
      var n = Infinity; ready.forEach(function (pid) { n = Math.min(n, byPid[pid].effectivePriority); }); return n;
    }
    if (policy === 'mlfq') {
      for (var i = 0; i < levels; i++) if (queues[i].length) return i;
      return Infinity;
    }
    return Infinity;
  }
  while (done < procs.length && tick < maxTicks) {
    // Arrivals.
    procs.forEach(function (p) {
      if (p.state === 'new' && p.arrival === tick) { enqueue(p); events.push({ tick: tick, type: 'arrival', pid: p.pid }); }
    });
    // I/O completions.
    procs.forEach(function (p) {
      if (p.state === 'blocked' && p.ioUntil <= tick) {
        p.sinceIo = 0; enqueue(p); events.push({ tick: tick, type: 'io-done', pid: p.pid });
      }
    });
    // MLFQ priority boost: everyone back to the top queue.
    if (policy === 'mlfq' && boostEvery > 0 && tick > 0 && tick % boostEvery === 0) {
      var moved = [];
      for (var b = 1; b < levels; b++) { moved = moved.concat(queues[b]); queues[b] = []; }
      moved.forEach(function (pid) { byPid[pid].level = 0; byPid[pid].allotmentUsed = 0; });
      queues[0] = queues[0].concat(moved);
      if (running && running.level > 0) { running.level = 0; running.allotmentUsed = 0; }
      boosts++; events.push({ tick: tick, type: 'boost', pid: 0, moved: moved.length });
    }
    // Priority aging: long-waiting ready processes gain priority.
    if (policy === 'priority' && agingEvery > 0 && tick > 0 && tick % agingEvery === 0) {
      ready.forEach(function (pid) {
        var p = byPid[pid];
        if (p.effectivePriority > 0) p.effectivePriority--;
      });
    }
    // Preemption checks.
    if (running && preemptive) {
      var preempt = false;
      if (policy === 'srtf' && bestReadyKey() < running.remaining) preempt = true;
      if (policy === 'priority' && bestReadyKey() < running.effectivePriority) preempt = true;
      if (policy === 'mlfq' && bestReadyKey() < running.level) preempt = true;
      if (preempt) {
        running.preemptions++; enqueue(running); running = null;
        events.push({ tick: tick, type: 'preempt', pid: 0 });
      }
    }
    // Quantum expiry (RR / MLFQ allotment).
    if (running && policy === 'rr' && quantumUsed >= quantum && readyCount() > 0) {
      running.preemptions++; enqueue(running); running = null;
    }
    if (running && policy === 'mlfq' && running.allotmentUsed >= mlfqQuantum(running.level)) {
      if (running.level < levels - 1) {
        running.level++; demotions++;
        events.push({ tick: tick, type: 'demote', pid: running.pid, level: running.level });
      }
      running.allotmentUsed = 0; running.preemptions++;
      enqueue(running); running = null;
    }
    if (!running) {
      running = pickNext(); quantumUsed = 0;
      if (running) {
        running.state = 'running';
        if (running.firstRun < 0) running.firstRun = tick;
      }
    }
    // Waiting-time accounting for ready processes.
    var readyPids = policy === 'mlfq' ? [].concat.apply([], queues) : ready.slice();
    readyPids.forEach(function (pid) { byPid[pid].waiting++; });
    if (!running) {
      timeline.push({ tick: tick, pid: 0 }); idleTicks++;
      if (lastPid !== 0) { switches++; lastPid = 0; }
      tick++;
      // Fast-forward over a long idle gap with nothing blocked.
      var future = procs.filter(function (p) { return p.state === 'new'; })
        .map(function (p) { return p.arrival; });
      var blocked = procs.some(function (p) { return p.state === 'blocked'; });
      if (!blocked && future.length && Math.min.apply(null, future) > tick) {
        var jump = Math.min.apply(null, future);
        while (tick < jump && tick < maxTicks) { timeline.push({ tick: tick, pid: 0 }); idleTicks++; tick++; }
      }
      continue;
    }
    if (running.pid !== lastPid) { switches++; lastPid = running.pid; }
    timeline.push({ tick: tick, pid: running.pid });
    running.remaining--; running.cpuUsed++; running.sinceIo++;
    quantumUsed++; running.allotmentUsed++;
    tick++;
    if (running.remaining <= 0) {
      running.state = 'done'; running.finish = tick; done++;
      events.push({ tick: tick, type: 'exit', pid: running.pid });
      running = null;
    } else if (running.ioEvery > 0 && running.sinceIo >= running.ioEvery) {
      running.state = 'blocked'; running.ioUntil = tick + Math.max(1, running.ioTime);
      running.ioCount++; running.allotmentUsed = 0; // yielding for I/O keeps MLFQ level
      events.push({ tick: tick, type: 'io-block', pid: running.pid, until: running.ioUntil });
      running = null;
    } else if (policy === 'rr' && quantumUsed >= quantum && readyCount() === 0) {
      quantumUsed = 0; // alone on CPU: fresh quantum, no switch
    }
  }
  var results = procs.map(function (p) {
    var turnaround = p.finish - p.arrival;
    return {
      pid: p.pid, name: p.name, arrival: p.arrival, burst: p.burst,
      priority: p.priority, firstRun: p.firstRun, finish: p.finish,
      turnaround: turnaround, waiting: p.waiting,
      response: p.firstRun - p.arrival, cpuUsed: p.cpuUsed,
      ioCount: p.ioCount, preemptions: p.preemptions, finalLevel: p.level
    };
  });
  var busy = timeline.length - idleTicks;
  return {
    policy: policy, quantum: quantum, levels: levels,
    timeline: timeline, events: events, processes: results,
    stats: {
      makespan: tick, idleTicks: idleTicks, busyTicks: busy,
      cpuUtilization: timeline.length ? busy / timeline.length : 0,
      contextSwitches: switches, boosts: boosts, demotions: demotions,
      avgWaiting: avg(results.map(function (r) { return r.waiting; })),
      avgTurnaround: avg(results.map(function (r) { return r.turnaround; })),
      avgResponse: avg(results.map(function (r) { return r.response; })),
      throughput: tick ? results.length / tick : 0
    }
  };
}
function comparePolicies(workload, opts) {
  return POLICIES.map(function (policy) {
    var r = simulateScheduler(workload, policy, opts);
    return { policy: policy, avgWaiting: r.stats.avgWaiting, avgTurnaround: r.stats.avgTurnaround,
      avgResponse: r.stats.avgResponse, contextSwitches: r.stats.contextSwitches,
      cpuUtilization: r.stats.cpuUtilization, makespan: r.stats.makespan };
  });
}
function ganttSegments(timeline) {
  var segs = [];
  (timeline || []).forEach(function (t) {
    var last = segs[segs.length - 1];
    if (last && last.pid === t.pid && last.end === t.tick) last.end = t.tick + 1;
    else segs.push({ pid: t.pid, start: t.tick, end: t.tick + 1 });
  });
  return segs;
}

/* ================= Deadlock: Banker's algorithm ================= */
function bankersAlgorithm(alloc, max, available) {
  var n = alloc.length, m = available.length;
  var need = alloc.map(function (row, i) { return row.map(function (v, j) { return max[i][j] - v; }); });
  var work = available.slice(), finish = alloc.map(function () { return false; }), order = [];
  var progress = true;
  while (progress) {
    progress = false;
    for (var i = 0; i < n; i++) {
      if (finish[i]) continue;
      var ok = true;
      for (var j = 0; j < m; j++) if (need[i][j] > work[j]) { ok = false; break; }
      if (ok) {
        finish[i] = true; order.push(i); progress = true;
        for (var k = 0; k < m; k++) work[k] += alloc[i][k];
      }
    }
  }
  return { safe: order.length === n, order: order, need: need,
    deadlocked: finish.map(function (f, i) { return f ? -1 : i; }).filter(function (i) { return i >= 0; }) };
}
function detectDeadlockGraph(edges) {
  // edges: {from,to} wait-for graph; returns one cycle (array) or null.
  var adj = {}, nodes = {};
  (edges || []).forEach(function (e) {
    (adj[e.from] = adj[e.from] || []).push(e.to); nodes[e.from] = 1; nodes[e.to] = 1;
  });
  var state = {}, stack = [], cycle = null;
  function dfs(u) {
    state[u] = 1; stack.push(u);
    var next = adj[u] || [];
    for (var i = 0; i < next.length && !cycle; i++) {
      var v = next[i];
      if (state[v] === 1) cycle = stack.slice(stack.indexOf(v)).concat([v]);
      else if (!state[v]) dfs(v);
    }
    stack.pop(); state[u] = 2;
  }
  Object.keys(nodes).forEach(function (u) { if (!state[u] && !cycle) dfs(u); });
  return cycle;
}

/* ================= Synchronization primitives (simulated) ================= */
function Mutex() { this.owner = null; this.queue = []; this.lockCount = 0; }
Mutex.prototype.lock = function (tid) {
  if (this.owner === null) { this.owner = tid; this.lockCount++; return true; }
  if (this.owner === tid) return false; // non-recursive
  if (this.queue.indexOf(tid) < 0) this.queue.push(tid);
  return false;
};
Mutex.prototype.unlock = function (tid) {
  if (this.owner !== tid) return null;
  this.owner = this.queue.length ? this.queue.shift() : null;
  if (this.owner !== null) this.lockCount++;
  return this.owner;
};
Mutex.prototype.tryLock = function (tid) {
  if (this.owner === null) { this.owner = tid; this.lockCount++; return true; }
  return false;
};
function Semaphore(count) { this.count = count | 0; this.queue = []; }
Semaphore.prototype.wait = function (tid) {
  if (this.count > 0) { this.count--; return true; }
  if (this.queue.indexOf(tid) < 0) this.queue.push(tid);
  return false;
};
Semaphore.prototype.signal = function () {
  if (this.queue.length) return this.queue.shift(); // hand off, count unchanged
  this.count++; return null;
};
function simulateProducerConsumer(capacity, produces, consumes) {
  var buffer = [], produced = 0, consumed = 0, steps = [], maxOccupancy = 0, blockedP = 0, blockedC = 0;
  var p = 0, c = 0, guard = 0;
  while ((p < produces || c < consumes) && guard++ < 100000) {
    if (p < produces && buffer.length < capacity) {
      buffer.push(++produced); p++;
      maxOccupancy = Math.max(maxOccupancy, buffer.length);
      steps.push({ op: 'produce', item: produced, occupancy: buffer.length });
    } else if (p < produces) blockedP++;
    if (c < consumes && buffer.length) {
      var item = buffer.shift(); consumed++; c++;
      steps.push({ op: 'consume', item: item, occupancy: buffer.length });
    } else if (c < consumes) blockedC++;
    if (p >= produces && !buffer.length && c < consumes) break; // starved consumer
  }
  return { produced: produced, consumed: consumed, remaining: buffer.length,
    maxOccupancy: maxOccupancy, blockedProducer: blockedP, blockedConsumer: blockedC, steps: steps };
}

/* ============================ Paging / VM + TLB ============================
   Virtual address = [vpn | offset]. Page table entries carry frame,
   present, dirty, referenced, protection bits. TLB is set-associative-ish
   (fully associative with LRU/FIFO eviction) and flushed on context switch
   unless entries are ASID-tagged. Replacement: fifo / lru / clock / opt. */
function TLB(capacity, policy) {
  this.capacity = Math.max(1, capacity | 0 || 16);
  this.policy = policy === 'fifo' ? 'fifo' : 'lru';
  this.entries = []; // {asid,vpn,frame,stamp}
  this.clock = 0; this.hits = 0; this.misses = 0; this.evictions = 0;
}
TLB.prototype.lookup = function (asid, vpn) {
  for (var i = 0; i < this.entries.length; i++) {
    var e = this.entries[i];
    if (e.asid === asid && e.vpn === vpn) {
      this.hits++; if (this.policy === 'lru') e.stamp = ++this.clock;
      return e.frame;
    }
  }
  this.misses++; return -1;
};
TLB.prototype.insert = function (asid, vpn, frame) {
  for (var i = 0; i < this.entries.length; i++)
    if (this.entries[i].asid === asid && this.entries[i].vpn === vpn) {
      this.entries[i].frame = frame; this.entries[i].stamp = ++this.clock; return;
    }
  if (this.entries.length >= this.capacity) {
    var victim = 0;
    for (var j = 1; j < this.entries.length; j++)
      if (this.entries[j].stamp < this.entries[victim].stamp) victim = j;
    this.entries.splice(victim, 1); this.evictions++;
  }
  this.entries.push({ asid: asid, vpn: vpn, frame: frame, stamp: ++this.clock });
};
TLB.prototype.flush = function (asid) {
  if (asid == null) this.entries = [];
  else this.entries = this.entries.filter(function (e) { return e.asid !== asid; });
};
TLB.prototype.invalidate = function (asid, vpn) {
  this.entries = this.entries.filter(function (e) { return !(e.asid === asid && e.vpn === vpn); });
};
TLB.prototype.hitRate = function () {
  var total = this.hits + this.misses; return total ? this.hits / total : 0;
};

function VirtualMemory(opts) {
  opts = opts || {};
  this.pageSize = opts.pageSize || 4096;
  this.offsetBits = Math.round(Math.log2(this.pageSize));
  this.numFrames = Math.max(1, opts.numFrames | 0 || 16);
  this.policy = ['fifo', 'lru', 'clock', 'opt'].indexOf(opts.policy) >= 0 ? opts.policy : 'lru';
  this.tlb = new TLB(opts.tlbSize || 16, opts.tlbPolicy);
  this.frames = []; // {asid,vpn,dirty,ref,loadedAt,lastUsed} or null
  for (var i = 0; i < this.numFrames; i++) this.frames.push(null);
  this.tables = {}; // asid -> {vpn: {frame,present,dirty,prot}}
  this.clockHand = 0; this.time = 0;
  this.stats = { accesses: 0, faults: 0, evictions: 0, writebacks: 0, tlbHits: 0, tlbMisses: 0, protectionFaults: 0 };
  this.futureRefs = []; // for OPT: upcoming vpns (single address space)
}
VirtualMemory.prototype.table = function (asid) {
  if (!this.tables[asid]) this.tables[asid] = {};
  return this.tables[asid];
};
VirtualMemory.prototype.mapPage = function (asid, vpn, prot) {
  var t = this.table(asid);
  if (!t[vpn]) t[vpn] = { frame: -1, present: false, dirty: false, prot: prot || 'rw' };
  else if (prot) t[vpn].prot = prot;
  return t[vpn];
};
VirtualMemory.prototype.unmapPage = function (asid, vpn) {
  var t = this.table(asid), pte = t[vpn];
  if (pte && pte.present && pte.frame >= 0) this.frames[pte.frame] = null;
  delete t[vpn]; this.tlb.invalidate(asid, vpn);
};
VirtualMemory.prototype.freeFrames = function () {
  return this.frames.filter(function (f) { return !f; }).length;
};
VirtualMemory.prototype.chooseVictim = function () {
  var i, f;
  if (this.policy === 'fifo') {
    var best = 0;
    for (i = 1; i < this.numFrames; i++)
      if (this.frames[i].loadedAt < this.frames[best].loadedAt) best = i;
    return best;
  }
  if (this.policy === 'lru') {
    var b2 = 0;
    for (i = 1; i < this.numFrames; i++)
      if (this.frames[i].lastUsed < this.frames[b2].lastUsed) b2 = i;
    return b2;
  }
  if (this.policy === 'clock') {
    for (var spins = 0; spins < this.numFrames * 3; spins++) {
      f = this.frames[this.clockHand];
      if (f && f.ref) { f.ref = 0; this.clockHand = (this.clockHand + 1) % this.numFrames; }
      else { var v = this.clockHand; this.clockHand = (this.clockHand + 1) % this.numFrames; return v; }
    }
    return 0;
  }
  // OPT: evict page whose next use is farthest in the future.
  var victim = 0, farthest = -1;
  for (i = 0; i < this.numFrames; i++) {
    f = this.frames[i];
    var next = this.futureRefs.indexOf(f.vpn);
    var distance = next < 0 ? Infinity : next;
    if (distance > farthest) { farthest = distance; victim = i; }
  }
  return victim;
};
VirtualMemory.prototype.access = function (asid, vaddr, write) {
  this.time++; this.stats.accesses++;
  var vpn = Math.floor(vaddr / this.pageSize);
  var offset = vaddr % this.pageSize;
  var pte = this.mapPage(asid, vpn);
  if (write && pte.prot.indexOf('w') < 0) {
    this.stats.protectionFaults++;
    return { ok: false, fault: 'protection', vpn: vpn, paddr: -1, tlbHit: false };
  }
  var frame = this.tlb.lookup(asid, vpn);
  var tlbHit = frame >= 0;
  if (tlbHit) this.stats.tlbHits++; else this.stats.tlbMisses++;
  var pageFault = false, evicted = null;
  if (!pte.present) {
    pageFault = true; this.stats.faults++;
    frame = this.frames.indexOf(null);
    if (frame < 0) {
      frame = this.chooseVictim();
      var old = this.frames[frame];
      evicted = { asid: old.asid, vpn: old.vpn, dirty: old.dirty };
      this.stats.evictions++;
      if (old.dirty) this.stats.writebacks++;
      var oldPte = this.table(old.asid)[old.vpn];
      if (oldPte) { oldPte.present = false; oldPte.frame = -1; oldPte.dirty = false; }
      this.tlb.invalidate(old.asid, old.vpn);
    }
    this.frames[frame] = { asid: asid, vpn: vpn, dirty: false, ref: 1, loadedAt: this.time, lastUsed: this.time };
    pte.frame = frame; pte.present = true; pte.dirty = false;
    this.tlb.insert(asid, vpn, frame);
  } else {
    frame = pte.frame;
    if (!tlbHit) this.tlb.insert(asid, vpn, frame);
  }
  var fr = this.frames[frame];
  if (fr) { fr.lastUsed = this.time; fr.ref = 1; if (write) { fr.dirty = true; pte.dirty = true; } }
  return { ok: true, vpn: vpn, offset: offset, frame: frame,
    paddr: frame * this.pageSize + offset, tlbHit: tlbHit,
    pageFault: pageFault, evicted: evicted };
};
VirtualMemory.prototype.residentSet = function (asid) {
  var t = this.table(asid), out = [];
  Object.keys(t).forEach(function (vpn) { if (t[vpn].present) out.push(+vpn); });
  return out.sort(function (a, b) { return a - b; });
};
VirtualMemory.prototype.faultRate = function () {
  return this.stats.accesses ? this.stats.faults / this.stats.accesses : 0;
};
function simulatePaging(refs, numFrames, policy, pageSize) {
  pageSize = pageSize || 4096;
  var vm = new VirtualMemory({ numFrames: numFrames, policy: policy, pageSize: pageSize, tlbSize: 1024 });
  var trace = [];
  refs.forEach(function (ref, i) {
    var vpn = typeof ref === 'object' ? ref.vpn : ref;
    var write = typeof ref === 'object' && !!ref.write;
    vm.futureRefs = refs.slice(i + 1).map(function (r) { return typeof r === 'object' ? r.vpn : r; });
    var r = vm.access(1, vpn * pageSize, write);
    trace.push({ index: i, vpn: vpn, write: write, fault: r.pageFault, frame: r.frame,
      evicted: r.evicted ? r.evicted.vpn : null,
      frames: vm.frames.map(function (f) { return f ? f.vpn : null; }) });
  });
  return { policy: policy, numFrames: numFrames, refs: refs.length,
    faults: vm.stats.faults, hits: refs.length - vm.stats.faults,
    faultRate: vm.faultRate(), evictions: vm.stats.evictions,
    writebacks: vm.stats.writebacks, trace: trace, vm: vm };
}
function comparePaging(refs, numFrames) {
  return ['fifo', 'lru', 'clock', 'opt'].map(function (policy) {
    var r = simulatePaging(refs, numFrames, policy);
    return { policy: policy, faults: r.faults, faultRate: r.faultRate, writebacks: r.writebacks };
  });
}
function workingSet(refs, windowSize) {
  // Distinct pages in each sliding window; peak + average working-set size.
  var sizes = [];
  for (var i = 0; i < refs.length; i++) {
    var seen = {}, n = 0;
    for (var j = Math.max(0, i - windowSize + 1); j <= i; j++) {
      var vpn = typeof refs[j] === 'object' ? refs[j].vpn : refs[j];
      if (!seen[vpn]) { seen[vpn] = 1; n++; }
    }
    sizes.push(n);
  }
  return { sizes: sizes, peak: sizes.length ? Math.max.apply(null, sizes) : 0, average: avg(sizes) };
}
function detectThrashing(refs, numFrames, windowSize) {
  var ws = workingSet(refs, windowSize || 20);
  var sim = simulatePaging(refs, numFrames, 'lru');
  return { thrashing: ws.average > numFrames && sim.faultRate > 0.5,
    avgWorkingSet: ws.average, peakWorkingSet: ws.peak,
    numFrames: numFrames, faultRate: sim.faultRate };
}
function generateRefs(seed, count, pages, locality) {
  var rand = rng(seed), refs = [], hot = Math.floor(rand() * pages);
  locality = locality == null ? 0.8 : locality;
  for (var i = 0; i < count; i++) {
    if (rand() < 0.02) hot = Math.floor(rand() * pages); // phase change
    var vpn;
    if (rand() < locality) vpn = (hot + Math.floor(rand() * 5)) % pages;
    else vpn = Math.floor(rand() * pages);
    refs.push({ vpn: vpn, write: rand() < 0.3 });
  }
  return refs;
}

/* ============================ VFS ============================
   Inode tree with directories, files, symlinks, hard links, permission
   bits, ownership, timestamps (logical clock) and a write-ahead journal:
   every mutation appends a journal record first, so crash()+recover()
   replays committed operations onto the last checkpoint. */
var ERRNO = { EPERM: 1, ENOENT: 2, EIO: 5, EEXIST: 17, ENOTDIR: 20, EISDIR: 21,
  EINVAL: 22, ENOSPC: 28, EROFS: 30, ENOTEMPTY: 39, ELOOP: 40, ENAMETOOLONG: 36 };
function fsError(code, path) {
  var e = new Error(code + (path ? ': ' + path : ''));
  e.code = code; e.errno = ERRNO[code] || 1; return e;
}
function VFS(opts) {
  opts = opts || {};
  this.capacityBytes = opts.capacityBytes || 64 * 1024 * 1024;
  this.clock = 0; this.nextInode = 1; this.journal = []; this.lsn = 0;
  this.checkpointLsn = 0; this.crashed = false;
  this.root = this.newInode('dir', '/', 0o755, 'root');
  var self = this;
  ['bin', 'etc', 'home', 'tmp', 'var', 'usr', 'dev', 'proc'].forEach(function (name) {
    self.root.children[name] = self.newInode('dir', name, 0o755, 'root');
  });
  this.checkpoint = null;
  this.takeCheckpoint();
}
VFS.prototype.newInode = function (type, name, mode, owner) {
  return { inode: this.nextInode++, type: type, name: name, mode: mode,
    owner: owner || 'whisky', size: 0, content: '', children: type === 'dir' ? {} : null,
    target: null, links: 1, created: this.clock, modified: this.clock, accessed: this.clock };
};
VFS.prototype.normalize = function (path, cwd) {
  if (!path) path = '.';
  var abs = path.charAt(0) === '/' ? path : ((cwd || '/') + '/' + path);
  var parts = [];
  abs.split('/').forEach(function (part) {
    if (!part || part === '.') return;
    if (part === '..') parts.pop();
    else parts.push(part);
  });
  return '/' + parts.join('/');
};
VFS.prototype.resolve = function (path, cwd, followFinal) {
  var abs = this.normalize(path, cwd);
  if (abs === '/') return { node: this.root, path: '/', parent: null, name: '/' };
  var parts = abs.split('/').filter(Boolean), node = this.root, parent = null, hops = 0;
  for (var i = 0; i < parts.length; i++) {
    if (node.type !== 'dir') throw fsError('ENOTDIR', abs);
    parent = node;
    node = node.children[parts[i]];
    if (!node) throw fsError('ENOENT', abs);
    var isFinal = i === parts.length - 1;
    if (node.type === 'symlink' && (!isFinal || followFinal !== false)) {
      if (++hops > 16) throw fsError('ELOOP', abs);
      var rest = parts.slice(i + 1).join('/');
      var targetPath = node.target.charAt(0) === '/' ? node.target
        : '/' + parts.slice(0, i).concat([node.target]).join('/');
      return this.resolve(targetPath + (rest ? '/' + rest : ''), '/', followFinal);
    }
  }
  return { node: node, path: abs, parent: parent, name: parts[parts.length - 1] };
};
VFS.prototype.parentOf = function (path, cwd) {
  var abs = this.normalize(path, cwd);
  var idx = abs.lastIndexOf('/');
  var dir = idx <= 0 ? '/' : abs.slice(0, idx);
  var name = abs.slice(idx + 1);
  if (!name) throw fsError('EINVAL', path);
  if (name.length > 255) throw fsError('ENAMETOOLONG', path);
  var resolved = this.resolve(dir, '/');
  if (resolved.node.type !== 'dir') throw fsError('ENOTDIR', dir);
  return { dir: resolved.node, dirPath: dir, name: name, path: abs };
};
VFS.prototype.log = function (op, data) {
  var rec = { lsn: ++this.lsn, tick: ++this.clock, op: op, data: data, committed: true };
  this.journal.push(rec); return rec;
};
VFS.prototype.usedBytes = function () {
  var total = 0;
  (function walk(node) {
    total += node.type === 'file' ? node.size : 64;
    if (node.children) Object.keys(node.children).forEach(function (k) { walk(node.children[k]); });
  })(this.root);
  return total;
};
VFS.prototype.mkdir = function (path, opts) {
  opts = opts || {};
  var abs = this.normalize(path, opts.cwd);
  if (opts.parents) {
    var parts = abs.split('/').filter(Boolean), cur = '';
    for (var i = 0; i < parts.length; i++) {
      cur += '/' + parts[i];
      try { this.resolve(cur, '/'); }
      catch (e) { if (e.code !== 'ENOENT') throw e; this.mkdir(cur, Object.assign({}, opts, { parents: false })); }
    }
    return this.stat(abs);
  }
  var p = this.parentOf(abs);
  if (p.dir.children[p.name]) throw fsError('EEXIST', abs);
  var node = this.newInode('dir', p.name, opts.mode || 0o755, opts.owner);
  p.dir.children[p.name] = node; p.dir.modified = ++this.clock;
  this.log('mkdir', { path: abs, mode: node.mode, owner: node.owner });
  return this.stat(abs);
};
VFS.prototype.writeFile = function (path, content, opts) {
  opts = opts || {}; content = String(content == null ? '' : content);
  var abs = this.normalize(path, opts.cwd);
  var node;
  try { node = this.resolve(abs).node; }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    var p = this.parentOf(abs);
    node = this.newInode('file', p.name, opts.mode || 0o644, opts.owner);
    p.dir.children[p.name] = node;
  }
  if (node.type === 'dir') throw fsError('EISDIR', abs);
  var newContent = opts.append ? node.content + content : content;
  if (this.usedBytes() - node.size + newContent.length > this.capacityBytes) throw fsError('ENOSPC', abs);
  node.content = newContent; node.size = newContent.length; node.modified = ++this.clock;
  this.log(opts.append ? 'append' : 'write', { path: abs, content: content, mode: node.mode, owner: node.owner });
  return node.size;
};
VFS.prototype.readFile = function (path, cwd) {
  var r = this.resolve(path, cwd);
  if (r.node.type === 'dir') throw fsError('EISDIR', path);
  r.node.accessed = ++this.clock;
  return r.node.content;
};
VFS.prototype.exists = function (path, cwd) {
  try { this.resolve(path, cwd); return true; } catch (e) { return false; }
};
VFS.prototype.stat = function (path, cwd) {
  var r = this.resolve(path, cwd, false), n = r.node;
  return { path: r.path, name: n.name, type: n.type, inode: n.inode, size: n.size,
    mode: n.mode, modeString: modeString(n), owner: n.owner, links: n.links,
    target: n.target, created: n.created, modified: n.modified,
    children: n.children ? Object.keys(n.children).length : 0 };
};
function modeString(n) {
  var s = n.type === 'dir' ? 'd' : (n.type === 'symlink' ? 'l' : '-');
  var bits = ['r', 'w', 'x'];
  for (var i = 8; i >= 0; i--) s += (n.mode >> i) & 1 ? bits[(8 - i) % 3] : '-';
  return s;
}
VFS.prototype.ls = function (path, cwd) {
  var r = this.resolve(path || '.', cwd);
  if (r.node.type !== 'dir') return [this.stat(r.path)];
  var self = this;
  return Object.keys(r.node.children).sort().map(function (name) {
    var child = r.node.children[name];
    return { path: (r.path === '/' ? '' : r.path) + '/' + name, name: name,
      type: child.type, inode: child.inode, size: child.size, mode: child.mode,
      modeString: modeString(child), owner: child.owner, links: child.links,
      target: child.target, modified: child.modified,
      children: child.children ? Object.keys(child.children).length : 0 };
  });
};
VFS.prototype.unlink = function (path, opts) {
  opts = opts || {};
  var r = this.resolve(path, opts.cwd, false);
  if (r.path === '/') throw fsError('EPERM', path);
  if (r.node.type === 'dir') {
    if (!opts.recursive && Object.keys(r.node.children).length) throw fsError('ENOTEMPTY', path);
    if (!opts.recursive && !opts.dir) throw fsError('EISDIR', path);
  }
  delete r.parent.children[r.name];
  r.parent.modified = ++this.clock;
  this.log('unlink', { path: r.path });
  return true;
};
VFS.prototype.rename = function (from, to, cwd) {
  var r = this.resolve(from, cwd, false);
  if (r.path === '/') throw fsError('EPERM', from);
  var dest = this.parentOf(to, cwd);
  if (dest.path.indexOf(r.path + '/') === 0) throw fsError('EINVAL', to);
  delete r.parent.children[r.name];
  r.node.name = dest.name; r.node.modified = ++this.clock;
  dest.dir.children[dest.name] = r.node;
  this.log('rename', { from: r.path, to: dest.path });
  return this.stat(dest.path);
};
VFS.prototype.copy = function (from, to, cwd) {
  var content = this.readFile(from, cwd);
  var st = this.stat(from, cwd);
  this.writeFile(to, content, { cwd: cwd, mode: st.mode, owner: st.owner });
  return this.stat(to, cwd);
};
VFS.prototype.symlink = function (target, path, cwd) {
  var p = this.parentOf(path, cwd);
  if (p.dir.children[p.name]) throw fsError('EEXIST', path);
  var node = this.newInode('symlink', p.name, 0o777);
  node.target = target; node.size = target.length;
  p.dir.children[p.name] = node;
  this.log('symlink', { path: p.path, target: target });
  return this.stat(p.path);
};
VFS.prototype.link = function (from, to, cwd) {
  var r = this.resolve(from, cwd);
  if (r.node.type === 'dir') throw fsError('EPERM', from);
  var p = this.parentOf(to, cwd);
  if (p.dir.children[p.name]) throw fsError('EEXIST', to);
  r.node.links++;
  p.dir.children[p.name] = r.node;
  this.log('link', { from: r.path, to: p.path });
  return this.stat(p.path);
};
VFS.prototype.chmod = function (path, mode, cwd) {
  var r = this.resolve(path, cwd);
  r.node.mode = mode & 0o777; r.node.modified = ++this.clock;
  this.log('chmod', { path: r.path, mode: r.node.mode });
  return this.stat(r.path);
};
VFS.prototype.find = function (pattern, rootPath) {
  var out = [], needle = String(pattern || '').toLowerCase();
  var start = this.resolve(rootPath || '/').node;
  var self = this;
  (function walk(node, path) {
    if (path !== '/' && path.toLowerCase().indexOf(needle) >= 0) out.push(self.stat(path));
    if (node.children) Object.keys(node.children).sort().forEach(function (name) {
      walk(node.children[name], (path === '/' ? '' : path) + '/' + name);
    });
  })(start, this.normalize(rootPath || '/'));
  return out;
};
VFS.prototype.tree = function (path, maxDepth) {
  var lines = [], start = this.normalize(path || '/');
  var self = this;
  (function walk(nodePath, prefix, depth) {
    var entries;
    try { entries = self.ls(nodePath); } catch (e) { return; }
    entries.forEach(function (entry, i) {
      var last = i === entries.length - 1;
      lines.push(prefix + (last ? '└── ' : '├── ') + entry.name +
        (entry.type === 'dir' ? '/' : entry.type === 'symlink' ? ' -> ' + entry.target : ''));
      if (entry.type === 'dir' && depth < (maxDepth || 6))
        walk(entry.path, prefix + (last ? '    ' : '│   '), depth + 1);
    });
  })(start, '', 0);
  return [start].concat(lines).join('\n');
};
VFS.prototype.du = function (path) {
  var node = this.resolve(path || '/').node, total = 0, files = 0, dirs = 0;
  (function walk(n) {
    if (n.type === 'dir') { dirs++; total += 64; Object.keys(n.children).forEach(function (k) { walk(n.children[k]); }); }
    else { files++; total += n.size; }
  })(node);
  return { path: this.normalize(path || '/'), bytes: total, files: files, dirs: dirs };
};
VFS.prototype.takeCheckpoint = function () {
  this.checkpoint = { root: clone(this.root), nextInode: this.nextInode, clock: this.clock };
  this.checkpointLsn = this.lsn;
  return this.checkpointLsn;
};
VFS.prototype.crash = function () {
  // Volatile state is lost; only checkpoint + journal survive.
  this.crashed = true;
  this.root = null;
  return { crashed: true, journalRecords: this.journal.length, checkpointLsn: this.checkpointLsn };
};
VFS.prototype.recover = function () {
  if (!this.checkpoint) throw fsError('EIO', 'no checkpoint');
  this.root = clone(this.checkpoint.root);
  this.nextInode = this.checkpoint.nextInode;
  var replayed = 0, skipped = 0, savedJournal = this.journal;
  this.journal = [];
  var self = this;
  savedJournal.forEach(function (rec) {
    if (rec.lsn <= self.checkpointLsn || !rec.committed) { skipped++; return; }
    try { self.applyJournal(rec); replayed++; } catch (e) { skipped++; }
  });
  this.journal = savedJournal;
  this.crashed = false;
  this.takeCheckpoint();
  return { replayed: replayed, skipped: skipped, lsn: this.lsn };
};
VFS.prototype.applyJournal = function (rec) {
  var d = rec.data, journal = this.journal;
  this.journal = []; // replay must not re-journal
  try {
    if (rec.op === 'mkdir') { var dir = d.path.slice(0, d.path.lastIndexOf('/')) || '/'; this.mkdir(dir, { parents: true }); if (!this.exists(d.path)) this.mkdir(d.path, { mode: d.mode, owner: d.owner }); }
    else if (rec.op === 'write') { this.ensureParent(d.path); this.writeFile(d.path, d.content, { mode: d.mode, owner: d.owner }); }
    else if (rec.op === 'append') { this.ensureParent(d.path); this.writeFile(d.path, d.content, { append: true }); }
    else if (rec.op === 'unlink') { if (this.exists(d.path)) this.unlink(d.path, { recursive: true, dir: true }); }
    else if (rec.op === 'rename') { if (this.exists(d.from)) { this.ensureParent(d.to); this.rename(d.from, d.to); } }
    else if (rec.op === 'symlink') { this.ensureParent(d.path); if (!this.exists(d.path)) this.symlink(d.target, d.path); }
    else if (rec.op === 'link') { this.ensureParent(d.to); if (this.exists(d.from) && !this.exists(d.to)) this.link(d.from, d.to); }
    else if (rec.op === 'chmod') { if (this.exists(d.path)) this.chmod(d.path, d.mode); }
  } finally { this.journal = journal; }
};
VFS.prototype.ensureParent = function (path) {
  var idx = path.lastIndexOf('/');
  if (idx > 0) this.mkdir(path.slice(0, idx), { parents: true });
};
VFS.prototype.seedFromCatalog = function (files, limit) {
  var count = 0, self = this;
  (files || []).slice(0, limit || files.length).forEach(function (f) {
    try {
      if (f.type === 'dir') self.mkdir(f.path, { parents: true, mode: f.mode, owner: f.owner });
      else {
        self.ensureParent(f.path);
        self.writeFile(f.path, f.content || '', { mode: f.mode, owner: f.owner });
      }
      count++;
    } catch (e) { /* duplicate path in catalog: keep first */ }
  });
  this.takeCheckpoint();
  this.journal = [];
  return count;
};

/* ============================ Kernel ============================
   Integrates processes/threads, an address space per process (VM asids),
   the VFS, file descriptors, pipes, signals and a syscall dispatcher.
   tick() advances simulated time: the running process consumes CPU,
   issues the syscalls its program declares, faults pages in, and exits;
   the next ready process is chosen by the configured policy. */
var SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGILL: 4, SIGTRAP: 5, SIGABRT: 6,
  SIGBUS: 7, SIGFPE: 8, SIGKILL: 9, SIGUSR1: 10, SIGSEGV: 11, SIGUSR2: 12,
  SIGPIPE: 13, SIGALRM: 14, SIGTERM: 15, SIGCHLD: 17, SIGCONT: 18, SIGSTOP: 19 };
function Kernel(opts) {
  opts = opts || {};
  this.policy = opts.policy || 'mlfq';
  this.quantum = opts.quantum || 4;
  this.vfs = new VFS(opts.vfs || {});
  this.vm = new VirtualMemory({ numFrames: opts.numFrames || 64, policy: opts.pagePolicy || 'lru',
    pageSize: 4096, tlbSize: opts.tlbSize || 32 });
  this.processes = {}; this.nextPid = 1; this.nextTid = 1; this.nextFdGlobal = 1000;
  this.clock = 0; this.currentPid = 0; this.quantumUsed = 0;
  this.dmesgLog = []; this.syscallCounts = {}; this.pipes = {}; this.nextPipe = 1;
  this.contextSwitches = 0; this.crashed = false; this.bootedAt = 0;
  this.journal = []; this.checkpoint = null;
  this.initSystem();
}
Kernel.prototype.log = function (msg) {
  this.dmesgLog.push({ tick: this.clock, msg: msg });
  if (this.dmesgLog.length > 500) this.dmesgLog.shift();
};
Kernel.prototype.initSystem = function () {
  var self = this;
  ['/bin', '/etc', '/home/whisky', '/var/log', '/tmp', '/dev', '/proc', '/usr/share/doc']
    .forEach(function (d) { self.vfs.mkdir(d, { parents: true }); });
  this.vfs.writeFile('/etc/hostname', 'singularity\n');
  this.vfs.writeFile('/etc/os-release', 'NAME="WhiskyBoss Singularity"\nVERSION="1005 (simulated)"\n');
  this.vfs.writeFile('/home/whisky/welcome.txt',
    'Welcome to WhiskyBoss Singularity kernel （模擬）.\nType "help" in the shell.\n');
  this.vfs.writeFile('/var/log/boot.log', 'kernel: boot ok\nkernel: vfs mounted\nkernel: scheduler online\n');
  this.spawn({ name: 'init', burst: 100000, priority: 0, memPages: 4, syscalls: ['wait', 'fork'] }, 0);
  this.spawn({ name: 'kthreadd', burst: 100000, priority: 0, memPages: 2, syscalls: ['sched_yield'] }, 1);
  this.spawn({ name: 'shell', burst: 100000, priority: 5, memPages: 6, syscalls: ['read', 'write', 'fork', 'execve'] }, 1);
  this.log('WhiskyBoss Singularity kernel 1005 booted (simulated)');
  this.log('scheduler=' + this.policy + ' frames=' + this.vm.numFrames + ' page=4096');
  this.vfs.takeCheckpoint(); this.vfs.journal = [];
};
Kernel.prototype.spawn = function (program, ppid) {
  program = program || {};
  var pid = this.nextPid++;
  var proc = {
    pid: pid, ppid: ppid == null ? 1 : ppid,
    name: program.name || ('proc-' + pid),
    programId: program.id || null, category: program.category || 'user',
    state: 'ready', priority: program.priority != null ? program.priority : 5,
    level: 0, burst: program.burst || 20, remaining: program.burst || 20,
    cpuUsed: 0, memPages: program.memPages || 4,
    syscalls: (program.syscalls || ['read', 'write']).slice(),
    files: (program.files || []).slice(),
    cwd: program.cwd || '/home/whisky', uid: program.uid != null ? program.uid : 1000,
    startedAt: this.clock, exitCode: null, signal: null,
    threads: [], fds: {}, nextFd: 3, children: [], waitQueue: [],
    pageFaults: 0, syscallCount: 0, ioWaitUntil: -1, description: program.description || ''
  };
  proc.fds[0] = { type: 'stdin' }; proc.fds[1] = { type: 'stdout' }; proc.fds[2] = { type: 'stderr' };
  proc.threads.push({ tid: this.nextTid++, pid: pid, state: 'ready', stackPages: 2, cpuUsed: 0 });
  this.processes[pid] = proc;
  if (this.processes[proc.ppid]) this.processes[proc.ppid].children.push(pid);
  for (var i = 0; i < proc.memPages; i++) this.vm.mapPage(pid, i, i === 0 ? 'r-x' : 'rw-');
  this.journal.push({ tick: this.clock, op: 'spawn', pid: pid, name: proc.name });
  return proc;
};
Kernel.prototype.spawnProgram = function (programId) {
  var programs = catalog().programs;
  for (var i = 0; i < programs.length; i++)
    if (programs[i].id === programId || programs[i].name === programId)
      return this.spawn(programs[i], 1);
  throw fsError('ENOENT', 'program ' + programId);
};
Kernel.prototype.get = function (pid) { return this.processes[pid] || null; };
Kernel.prototype.listProcesses = function () {
  var self = this;
  return Object.keys(this.processes).map(function (pid) { return self.processes[pid]; })
    .sort(function (a, b) { return a.pid - b.pid; });
};
Kernel.prototype.fork = function (pid) {
  var parent = this.get(pid);
  if (!parent) throw fsError('ENOENT', 'pid ' + pid);
  var child = this.spawn({ name: parent.name, burst: parent.remaining, priority: parent.priority,
    memPages: parent.memPages, syscalls: parent.syscalls, cwd: parent.cwd,
    category: parent.category, programId: parent.programId }, pid);
  child.fds = clone(parent.fds); child.nextFd = parent.nextFd;
  // Copy-on-write: share resident pages until written (modelled by mapping).
  this.vm.residentSet(pid).forEach(function (vpn) { /* pages fault in on demand */ });
  this.log('fork: pid ' + pid + ' -> ' + child.pid);
  return child;
};
Kernel.prototype.exec = function (pid, program) {
  var proc = this.get(pid);
  if (!proc) throw fsError('ENOENT', 'pid ' + pid);
  proc.name = program.name || proc.name;
  proc.programId = program.id || null;
  proc.burst = program.burst || proc.burst; proc.remaining = proc.burst;
  proc.memPages = program.memPages || proc.memPages;
  proc.syscalls = (program.syscalls || proc.syscalls).slice();
  proc.state = 'ready'; proc.level = 0;
  this.vm.tlb.flush(pid);
  for (var i = 0; i < proc.memPages; i++) this.vm.mapPage(pid, i, i === 0 ? 'r-x' : 'rw-');
  this.log('exec: pid ' + pid + ' now ' + proc.name);
  return proc;
};
Kernel.prototype.exit = function (pid, code) {
  var proc = this.get(pid);
  if (!proc || proc.state === 'zombie' || proc.state === 'dead') return null;
  proc.state = 'zombie'; proc.exitCode = code | 0; proc.finishedAt = this.clock;
  proc.threads.forEach(function (t) { t.state = 'dead'; });
  // Orphans are re-parented to init.
  var self = this;
  proc.children.forEach(function (childPid) {
    var child = self.get(childPid);
    if (child && child.state !== 'dead') child.ppid = 1;
  });
  var parent = this.get(proc.ppid);
  if (parent) parent.waitQueue.push(pid);
  if (this.currentPid === pid) this.currentPid = 0;
  this.vm.tlb.flush(pid);
  this.journal.push({ tick: this.clock, op: 'exit', pid: pid, code: proc.exitCode });
  this.log('exit: pid ' + pid + ' (' + proc.name + ') code ' + proc.exitCode);
  return proc;
};
Kernel.prototype.wait = function (pid) {
  var proc = this.get(pid);
  if (!proc) throw fsError('ENOENT', 'pid ' + pid);
  while (proc.waitQueue.length) {
    var childPid = proc.waitQueue.shift(), child = this.get(childPid);
    if (child && child.state === 'zombie') {
      child.state = 'dead';
      return { pid: childPid, exitCode: child.exitCode, signal: child.signal };
    }
  }
  // Also reap any zombie child not yet queued.
  for (var i = 0; i < proc.children.length; i++) {
    var c = this.get(proc.children[i]);
    if (c && c.state === 'zombie') { c.state = 'dead'; return { pid: c.pid, exitCode: c.exitCode, signal: c.signal }; }
  }
  return null;
};
Kernel.prototype.kill = function (pid, signal) {
  var proc = this.get(pid);
  if (!proc) throw fsError('ENOENT', 'pid ' + pid);
  var num = typeof signal === 'number' ? signal : (SIGNALS[signal] || 15);
  if (pid === 1 && num !== 9) return { delivered: false, reason: 'init is protected' };
  if (num === 19) { proc.state = 'stopped'; return { delivered: true, signal: num }; }
  if (num === 18) { if (proc.state === 'stopped') proc.state = 'ready'; return { delivered: true, signal: num }; }
  if (num === 9 || num === 15 || num === 2) {
    proc.signal = num; this.exit(pid, 128 + num);
    return { delivered: true, signal: num, terminated: true };
  }
  proc.pendingSignal = num;
  return { delivered: true, signal: num };
};
Kernel.prototype.createThread = function (pid) {
  var proc = this.get(pid);
  if (!proc) throw fsError('ENOENT', 'pid ' + pid);
  var thread = { tid: this.nextTid++, pid: pid, state: 'ready', stackPages: 2, cpuUsed: 0 };
  proc.threads.push(thread);
  return thread;
};
Kernel.prototype.readyQueue = function () {
  return this.listProcesses().filter(function (p) { return p.state === 'ready'; });
};
Kernel.prototype.pickNext = function () {
  var ready = this.readyQueue();
  if (!ready.length) return null;
  if (this.policy === 'fcfs') return ready[0];
  if (this.policy === 'sjf' || this.policy === 'srtf')
    return ready.slice().sort(function (a, b) { return a.remaining - b.remaining || a.pid - b.pid; })[0];
  if (this.policy === 'priority')
    return ready.slice().sort(function (a, b) { return a.priority - b.priority || a.pid - b.pid; })[0];
  if (this.policy === 'mlfq')
    return ready.slice().sort(function (a, b) { return a.level - b.level || a.pid - b.pid; })[0];
  return ready[0]; // rr: pid order rotation handled by quantum expiry requeue stamp
};
Kernel.prototype.tick = function () {
  if (this.crashed) throw fsError('EIO', 'kernel crashed; recover() first');
  this.clock++;
  var self = this;
  this.listProcesses().forEach(function (p) {
    if (p.state === 'blocked' && p.ioWaitUntil <= self.clock) p.state = 'ready';
  });
  var current = this.get(this.currentPid);
  if (!current || current.state !== 'running') {
    current = this.pickNext();
    if (current) {
      if (this.currentPid && this.currentPid !== current.pid) this.contextSwitches++;
      current.state = 'running'; this.currentPid = current.pid; this.quantumUsed = 0;
    }
  }
  if (!current) return { tick: this.clock, running: 0, idle: true };
  current.cpuUsed++; current.remaining--; this.quantumUsed++;
  if (current.threads[0]) current.threads[0].cpuUsed++;
  // Touch a page from the working set (locality: mostly low pages).
  var vpn = Math.floor(Math.pow(((this.clock * 2654435761) >>> 0) / 4294967296, 2) * current.memPages);
  var access = this.vm.access(current.pid, vpn * 4096 + (this.clock % 512), this.clock % 3 === 0 && vpn > 0);
  if (access.pageFault) current.pageFaults++;
  // Issue one of the program's declared syscalls periodically.
  var syscall = null;
  if (this.clock % 5 === 0 && current.syscalls.length) {
    syscall = current.syscalls[(this.clock / 5 | 0) % current.syscalls.length];
    this.syscallCounts[syscall] = (this.syscallCounts[syscall] || 0) + 1;
    current.syscallCount++;
  }
  var finished = false;
  if (current.remaining <= 0 && current.pid > 3) {
    this.exit(current.pid, 0); finished = true;
  } else if (this.quantumUsed >= this.quantum * Math.pow(2, this.policy === 'mlfq' ? current.level : 0)) {
    if (this.policy === 'mlfq' && current.level < 3) current.level++;
    current.state = 'ready'; this.currentPid = 0; this.quantumUsed = 0;
  }
  return { tick: this.clock, running: current.pid, name: current.name,
    pageFault: !!access.pageFault, syscall: syscall, finished: finished };
};
Kernel.prototype.run = function (ticks) {
  var out = { ticks: 0, faults: 0, finished: [], syscalls: {} };
  for (var i = 0; i < (ticks | 0); i++) {
    var r = this.tick(); out.ticks++;
    if (r.pageFault) out.faults++;
    if (r.finished) out.finished.push(r.running);
    if (r.syscall) out.syscalls[r.syscall] = (out.syscalls[r.syscall] || 0) + 1;
  }
  return out;
};
Kernel.prototype.openFile = function (pid, path, mode) {
  var proc = this.get(pid);
  if (!proc) throw fsError('ENOENT', 'pid ' + pid);
  var abs = this.vfs.normalize(path, proc.cwd);
  if (mode && mode.indexOf('w') >= 0 && !this.vfs.exists(abs)) this.vfs.writeFile(abs, '');
  var st = this.vfs.stat(abs);
  if (st.type === 'dir') throw fsError('EISDIR', abs);
  var fd = proc.nextFd++;
  proc.fds[fd] = { type: 'file', path: abs, offset: 0, mode: mode || 'r' };
  return fd;
};
Kernel.prototype.readFd = function (pid, fd, count) {
  var proc = this.get(pid), entry = proc && proc.fds[fd];
  if (!entry) throw fsError('EINVAL', 'fd ' + fd);
  if (entry.type === 'pipe-read') {
    var pipe = this.pipes[entry.pipe];
    var data = pipe.buffer.slice(0, count || pipe.buffer.length);
    pipe.buffer = pipe.buffer.slice(data.length);
    return data;
  }
  if (entry.type !== 'file') return '';
  var content = this.vfs.readFile(entry.path);
  var chunk = content.slice(entry.offset, entry.offset + (count || content.length));
  entry.offset += chunk.length;
  return chunk;
};
Kernel.prototype.writeFd = function (pid, fd, data) {
  var proc = this.get(pid), entry = proc && proc.fds[fd];
  if (!entry) throw fsError('EINVAL', 'fd ' + fd);
  data = String(data);
  if (entry.type === 'pipe-write') { this.pipes[entry.pipe].buffer += data; return data.length; }
  if (entry.type === 'stdout' || entry.type === 'stderr') {
    this.log('pid ' + pid + ' fd' + fd + ': ' + data.slice(0, 80));
    return data.length;
  }
  if (entry.type !== 'file') throw fsError('EPERM', 'fd ' + fd);
  var content = this.vfs.readFile(entry.path);
  var next = content.slice(0, entry.offset) + data + content.slice(entry.offset + data.length);
  this.vfs.writeFile(entry.path, next);
  entry.offset += data.length;
  return data.length;
};
Kernel.prototype.closeFd = function (pid, fd) {
  var proc = this.get(pid);
  if (!proc || !proc.fds[fd]) throw fsError('EINVAL', 'fd ' + fd);
  delete proc.fds[fd]; return true;
};
Kernel.prototype.pipe = function (pid) {
  var proc = this.get(pid);
  if (!proc) throw fsError('ENOENT', 'pid ' + pid);
  var id = this.nextPipe++;
  this.pipes[id] = { id: id, buffer: '', capacity: 65536 };
  var readFd = proc.nextFd++, writeFd = proc.nextFd++;
  proc.fds[readFd] = { type: 'pipe-read', pipe: id };
  proc.fds[writeFd] = { type: 'pipe-write', pipe: id };
  return { readFd: readFd, writeFd: writeFd, pipe: id };
};
Kernel.prototype.stats = function () {
  var procs = this.listProcesses();
  var byState = {};
  procs.forEach(function (p) { byState[p.state] = (byState[p.state] || 0) + 1; });
  return {
    clock: this.clock, policy: this.policy, processes: procs.length, byState: byState,
    threads: sum(procs.map(function (p) { return p.threads.length; })),
    contextSwitches: this.contextSwitches,
    frames: this.vm.numFrames, freeFrames: this.vm.freeFrames(),
    pageFaults: this.vm.stats.faults, faultRate: this.vm.faultRate(),
    tlbHitRate: this.vm.tlb.hitRate(), evictions: this.vm.stats.evictions,
    writebacks: this.vm.stats.writebacks,
    files: this.vfs.du('/').files, dirs: this.vfs.du('/').dirs,
    diskUsed: this.vfs.usedBytes(), diskCapacity: this.vfs.capacityBytes,
    journalRecords: this.vfs.journal.length, crashed: this.crashed,
    topSyscalls: Object.keys(this.syscallCounts).map(function (k) {
      return { name: k, count: this.syscallCounts[k] };
    }, this).sort(function (a, b) { return b.count - a.count; }).slice(0, 10)
  };
};
Kernel.prototype.takeCheckpoint = function () {
  this.checkpoint = {
    clock: this.clock, nextPid: this.nextPid,
    processes: clone(this.listProcesses().map(function (p) {
      return { pid: p.pid, ppid: p.ppid, name: p.name, programId: p.programId,
        state: p.state === 'running' ? 'ready' : p.state, priority: p.priority,
        burst: p.burst, remaining: p.remaining, memPages: p.memPages,
        syscalls: p.syscalls, cwd: p.cwd, category: p.category };
    }))
  };
  this.vfs.takeCheckpoint();
  return { clock: this.clock, processes: this.checkpoint.processes.length, vfsLsn: this.vfs.checkpointLsn };
};
Kernel.prototype.crash = function () {
  this.crashed = true;
  var vfsResult = this.vfs.crash();
  this.processes = {}; this.currentPid = 0;
  this.log('PANIC: simulated crash （模擬）');
  return { crashed: true, vfs: vfsResult, journal: this.journal.length };
};
Kernel.prototype.recover = function () {
  var vfsResult = this.vfs.recover();
  if (this.checkpoint) {
    var self = this;
    this.processes = {}; this.nextPid = this.checkpoint.nextPid;
    this.checkpoint.processes.forEach(function (saved) {
      var proc = self.spawn({ name: saved.name, burst: saved.burst, priority: saved.priority,
        memPages: saved.memPages, syscalls: saved.syscalls, cwd: saved.cwd,
        category: saved.category, id: saved.programId }, saved.ppid);
      proc.pid = saved.pid; proc.remaining = saved.remaining; proc.state = saved.state;
      delete self.processes[self.nextPid - 1];
      self.processes[saved.pid] = proc;
    });
    this.nextPid = this.checkpoint.nextPid;
  } else {
    this.nextPid = 1; this.initSystem();
  }
  this.crashed = false; this.currentPid = 0;
  this.log('recovery complete: journal replayed');
  return { recovered: true, vfs: vfsResult, processes: this.listProcesses().length };
};

/* ============================ Syscalls ============================ */
var SYSCALL_HANDLERS = {
  getpid: function (k, pid) { return pid; },
  getppid: function (k, pid) { var p = k.get(pid); return p ? p.ppid : -1; },
  fork: function (k, pid) { return k.fork(pid).pid; },
  execve: function (k, pid, args) { return k.exec(pid, args[0] || {}).pid; },
  exit: function (k, pid, args) { k.exit(pid, args[0] | 0); return 0; },
  wait4: function (k, pid) { var r = k.wait(pid); return r ? r.pid : -1; },
  kill: function (k, pid, args) { return k.kill(args[0], args[1] == null ? 15 : args[1]).delivered ? 0 : -1; },
  open: function (k, pid, args) { return k.openFile(pid, args[0], args[1] || 'r'); },
  read: function (k, pid, args) { return k.readFd(pid, args[0], args[1]); },
  write: function (k, pid, args) { return k.writeFd(pid, args[0], args[1]); },
  close: function (k, pid, args) { k.closeFd(pid, args[0]); return 0; },
  pipe: function (k, pid) { var p = k.pipe(pid); return [p.readFd, p.writeFd]; },
  dup: function (k, pid, args) {
    var proc = k.get(pid);
    if (!proc || !proc.fds[args[0]]) throw fsError('EINVAL', 'fd');
    var fd = proc.nextFd++; proc.fds[fd] = clone(proc.fds[args[0]]); return fd;
  },
  lseek: function (k, pid, args) {
    var proc = k.get(pid), entry = proc && proc.fds[args[0]];
    if (!entry || entry.type !== 'file') throw fsError('EINVAL', 'fd');
    entry.offset = args[2] === 2 ? k.vfs.stat(entry.path).size + args[1]
      : args[2] === 1 ? entry.offset + args[1] : args[1];
    if (entry.offset < 0) entry.offset = 0;
    return entry.offset;
  },
  stat: function (k, pid, args) { return k.vfs.stat(args[0], k.get(pid).cwd); },
  mkdir: function (k, pid, args) { k.vfs.mkdir(args[0], { cwd: k.get(pid).cwd }); return 0; },
  unlink: function (k, pid, args) { k.vfs.unlink(args[0], { cwd: k.get(pid).cwd }); return 0; },
  rename: function (k, pid, args) { k.vfs.rename(args[0], args[1], k.get(pid).cwd); return 0; },
  chdir: function (k, pid, args) {
    var proc = k.get(pid), abs = k.vfs.normalize(args[0], proc.cwd);
    if (k.vfs.stat(abs).type !== 'dir') throw fsError('ENOTDIR', abs);
    proc.cwd = abs; return 0;
  },
  getcwd: function (k, pid) { return k.get(pid).cwd; },
  mmap: function (k, pid, args) {
    var proc = k.get(pid), pages = Math.max(1, Math.ceil((args[0] || 4096) / 4096));
    var base = proc.memPages;
    for (var i = 0; i < pages; i++) k.vm.mapPage(pid, base + i, 'rw-');
    proc.memPages += pages;
    return base * 4096;
  },
  munmap: function (k, pid, args) {
    var pages = Math.max(1, Math.ceil((args[1] || 4096) / 4096));
    for (var i = 0; i < pages; i++) k.vm.unmapPage(pid, Math.floor(args[0] / 4096) + i);
    return 0;
  },
  brk: function (k, pid, args) {
    var proc = k.get(pid);
    if (args[0] != null) proc.memPages = Math.max(1, Math.ceil(args[0] / 4096));
    return proc.memPages * 4096;
  },
  nanosleep: function (k, pid, args) {
    var proc = k.get(pid);
    proc.state = 'blocked'; proc.ioWaitUntil = k.clock + Math.max(1, args[0] | 0);
    return 0;
  },
  sched_yield: function (k, pid) {
    var proc = k.get(pid);
    if (proc.state === 'running') proc.state = 'ready';
    if (k.currentPid === pid) k.currentPid = 0;
    return 0;
  },
  getuid: function (k, pid) { return k.get(pid).uid; },
  uname: function () { return { sysname: 'Singularity', release: '1005-sim', machine: 'wasm-ish' }; },
  clock_gettime: function (k) { return k.clock; }
};
Kernel.prototype.syscall = function (pid, name, args) {
  args = args || [];
  this.syscallCounts[name] = (this.syscallCounts[name] || 0) + 1;
  var proc = this.get(pid);
  if (proc) proc.syscallCount++;
  var handler = SYSCALL_HANDLERS[name];
  if (!handler) return { ok: false, errno: 38, error: 'ENOSYS', name: name };
  if (!proc) return { ok: false, errno: 3, error: 'ESRCH', name: name };
  try {
    return { ok: true, name: name, value: handler(this, pid, args) };
  } catch (e) {
    return { ok: false, name: name, errno: e.errno || 1, error: e.code || 'EIO', message: e.message };
  }
};
function syscallCatalog() { return catalog().syscalls; }
function searchCatalog(kind, query, limit) {
  var items = catalog()[kind] || [];
  var q = String(query || '').toLowerCase();
  var out = [];
  for (var i = 0; i < items.length && out.length < (limit || 50); i++) {
    var item = items[i];
    if (!q || JSON.stringify(item).toLowerCase().indexOf(q) >= 0) out.push(item);
  }
  return out;
}
function catalogStats() {
  var c = catalog();
  var byCategory = {};
  (c.programs || []).forEach(function (p) { byCategory[p.category] = (byCategory[p.category] || 0) + 1; });
  return { programs: (c.programs || []).length, files: (c.files || []).length,
    syscalls: (c.syscalls || []).length, workloads: (c.workloads || []).length,
    devices: (c.devices || []).length, signals: (c.signals || []).length, byCategory: byCategory };
}

/* ============================ Shell ============================
   Tokenizer (quotes, escapes), pipelines (|), redirection (>, >>, <),
   sequencing (; and &&), and ~30 builtins operating on Kernel+VFS. */
function tokenizeShell(line) {
  var tokens = [], cur = '', quote = null, has = false;
  for (var i = 0; i < line.length; i++) {
    var ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < line.length) cur += line[++i];
      else cur += ch;
      has = true;
    } else if (ch === '"' || ch === "'") { quote = ch; has = true; }
    else if (ch === '\\' && i + 1 < line.length) { cur += line[++i]; has = true; }
    else if (ch === ' ' || ch === '\t') {
      if (has || cur) { tokens.push(cur); cur = ''; has = false; }
    } else if (ch === '|' || ch === ';') {
      if (has || cur) { tokens.push(cur); cur = ''; has = false; }
      tokens.push(ch);
    } else if (ch === '&' && line[i + 1] === '&') {
      if (has || cur) { tokens.push(cur); cur = ''; has = false; }
      tokens.push('&&'); i++;
    } else if (ch === '>' || ch === '<') {
      if (has || cur) { tokens.push(cur); cur = ''; has = false; }
      if (ch === '>' && line[i + 1] === '>') { tokens.push('>>'); i++; }
      else tokens.push(ch);
    } else { cur += ch; has = true; }
  }
  if (has || cur) tokens.push(cur);
  return tokens;
}
function Shell(kernel, pid) {
  this.kernel = kernel;
  this.pid = pid || 3;
  this.history = [];
  this.env = { HOME: '/home/whisky', USER: 'whisky', SHELL: '/bin/sing-sh', PATH: '/bin:/usr/bin' };
}
Shell.prototype.cwd = function () {
  var proc = this.kernel.get(this.pid);
  return proc ? proc.cwd : '/home/whisky';
};
Shell.prototype.expand = function (token) {
  var env = this.env, self = this;
  return token.replace(/\$(\w+|\?)/g, function (m, name) {
    if (name === '?') return String(self.lastStatus || 0);
    return env[name] || '';
  }).replace(/^~(?=\/|$)/, env.HOME);
};
Shell.prototype.run = function (line) {
  line = String(line || '').trim();
  if (!line) return { output: '', status: 0 };
  this.history.push(line);
  var tokens = tokenizeShell(line);
  // Split into && / ; sequences of pipelines.
  var sequences = [[]], connectors = [];
  tokens.forEach(function (t) {
    if (t === ';' || t === '&&') { connectors.push(t); sequences.push([]); }
    else sequences[sequences.length - 1].push(t);
  });
  var outputs = [], status = 0;
  for (var i = 0; i < sequences.length; i++) {
    if (i > 0 && connectors[i - 1] === '&&' && status !== 0) continue;
    if (!sequences[i].length) continue;
    var r = this.runPipeline(sequences[i]);
    status = r.status;
    if (r.output) outputs.push(r.output);
    if (r.clear) return { output: '', status: status, clear: true };
  }
  this.lastStatus = status;
  return { output: outputs.join('\n'), status: status };
};
Shell.prototype.runPipeline = function (tokens) {
  var stages = [[]];
  tokens.forEach(function (t) {
    if (t === '|') stages.push([]);
    else stages[stages.length - 1].push(t);
  });
  var input = '', status = 0, clear = false;
  for (var i = 0; i < stages.length; i++) {
    var r = this.runSimple(stages[i], input);
    input = r.output; status = r.status; clear = clear || r.clear;
    if (status !== 0 && i < stages.length - 1) break;
  }
  return { output: input, status: status, clear: clear };
};
Shell.prototype.runSimple = function (tokens, input) {
  var args = [], redirectOut = null, append = false, redirectIn = null;
  for (var i = 0; i < tokens.length; i++) {
    if (tokens[i] === '>' || tokens[i] === '>>') { append = tokens[i] === '>>'; redirectOut = tokens[++i]; }
    else if (tokens[i] === '<') redirectIn = tokens[++i];
    else args.push(this.expand(tokens[i]));
  }
  if (!args.length) return { output: '', status: 0 };
  var cmd = args[0], rest = args.slice(1);
  var k = this.kernel, vfs = k.vfs, cwd = this.cwd();
  try {
    if (redirectIn) input = vfs.readFile(redirectIn, cwd);
    var out = this.builtin(cmd, rest, input, cwd);
    if (out == null) {
      // Try to run a catalog program by name.
      var programs = catalog().programs;
      var found = null;
      for (var j = 0; j < programs.length; j++)
        if (programs[j].name === cmd) { found = programs[j]; break; }
      if (found) {
        var proc = k.spawn(found, this.pid);
        var runResult = k.run(Math.min(found.burst, 200));
        k.wait(this.pid);
        out = { output: '[' + proc.pid + '] ' + found.name + ' ran ' + runResult.ticks +
          ' ticks, ' + runResult.faults + ' page faults （模擬）', status: 0 };
      } else {
        return { output: 'sing-sh: command not found: ' + cmd, status: 127 };
      }
    }
    if (redirectOut) {
      vfs.writeFile(redirectOut, out.output ? out.output + '\n' : '', { cwd: cwd, append: append });
      return { output: '', status: out.status };
    }
    return out;
  } catch (e) {
    return { output: cmd + ': ' + (e.code || 'error') + (e.message ? ' ' + e.message : ''), status: 1 };
  }
};
Shell.prototype.builtin = function (cmd, args, input, cwd) {
  var k = this.kernel, vfs = k.vfs, self = this;
  function ok(output) { return { output: output == null ? '' : String(output), status: 0 }; }
  function fail(output) { return { output: String(output), status: 1 }; }
  switch (cmd) {
    case 'help': return ok([
      'builtins: ls cd pwd cat echo mkdir touch rm cp mv ln chmod stat tree find du df free',
      'ps top kill run sched vmstat dmesg history env export whoami hostname date uname',
      'grep wc head tail sort uniq clear help exit crash recover checkpoint programs syscalls',
      'pipelines |, redirection > >> <, sequencing ; && are supported. Catalog programs run by name.'
    ].join('\n'));
    case 'pwd': return ok(cwd);
    case 'cd': {
      var target = args[0] ? vfs.normalize(args[0], cwd) : this.env.HOME;
      if (vfs.stat(target).type !== 'dir') return fail('cd: not a directory: ' + target);
      k.get(this.pid).cwd = target; return ok('');
    }
    case 'ls': {
      var long = args.indexOf('-l') >= 0;
      var paths = args.filter(function (a) { return a.charAt(0) !== '-'; });
      var entries = vfs.ls(paths[0] || '.', cwd);
      if (!long) return ok(entries.map(function (e) {
        return e.name + (e.type === 'dir' ? '/' : e.type === 'symlink' ? '@' : '');
      }).join('  '));
      return ok(entries.map(function (e) {
        return e.modeString + ' ' + e.links + ' ' + e.owner + ' ' + e.size + ' ' + e.name +
          (e.type === 'symlink' ? ' -> ' + e.target : '');
      }).join('\n'));
    }
    case 'cat': {
      if (!args.length) return ok(input || '');
      return ok(args.map(function (p) { return vfs.readFile(p, cwd).replace(/\n$/, ''); }).join('\n'));
    }
    case 'echo': return ok(args.join(' '));
    case 'mkdir': {
      var parents = args.indexOf('-p') >= 0;
      args.filter(function (a) { return a.charAt(0) !== '-'; })
        .forEach(function (p) { vfs.mkdir(p, { cwd: cwd, parents: parents }); });
      return ok('');
    }
    case 'touch':
      args.forEach(function (p) { if (!vfs.exists(p, cwd)) vfs.writeFile(p, '', { cwd: cwd }); });
      return ok('');
    case 'rm': {
      var recursive = args.some(function (a) { return a.indexOf('r') >= 0 && a.charAt(0) === '-'; });
      args.filter(function (a) { return a.charAt(0) !== '-'; })
        .forEach(function (p) { vfs.unlink(p, { cwd: cwd, recursive: recursive, dir: recursive }); });
      return ok('');
    }
    case 'cp': vfs.copy(args[0], args[1], cwd); return ok('');
    case 'mv': vfs.rename(args[0], args[1], cwd); return ok('');
    case 'ln': {
      if (args[0] === '-s') vfs.symlink(args[1], args[2], cwd);
      else vfs.link(args[0], args[1], cwd);
      return ok('');
    }
    case 'chmod': vfs.chmod(args[1], parseInt(args[0], 8), cwd); return ok('');
    case 'stat': {
      var st = vfs.stat(args[0] || '.', cwd);
      return ok('path=' + st.path + ' type=' + st.type + ' inode=' + st.inode +
        ' size=' + st.size + ' mode=' + st.modeString + ' owner=' + st.owner + ' links=' + st.links);
    }
    case 'tree': return ok(vfs.tree(args[0] ? vfs.normalize(args[0], cwd) : cwd, 4));
    case 'find': return ok(vfs.find(args[0] || '', '/').slice(0, 50)
      .map(function (e) { return e.path; }).join('\n'));
    case 'du': {
      var d = vfs.du(args[0] ? vfs.normalize(args[0], cwd) : cwd);
      return ok(d.bytes + ' bytes, ' + d.files + ' files, ' + d.dirs + ' dirs  ' + d.path);
    }
    case 'df': {
      var used = vfs.usedBytes();
      return ok('Filesystem  Size  Used  Avail  Use%\nsingvfs  ' + vfs.capacityBytes + '  ' +
        used + '  ' + (vfs.capacityBytes - used) + '  ' +
        Math.round(used / vfs.capacityBytes * 100) + '%');
    }
    case 'free': {
      var s = k.stats();
      return ok('frames total=' + s.frames + ' free=' + s.freeFrames +
        ' faults=' + s.pageFaults + ' tlbHitRate=' + s.tlbHitRate.toFixed(3));
    }
    case 'ps': case 'top': {
      var lines = ['PID PPID STATE    PRI LVL CPU  FAULTS NAME'];
      k.listProcesses().forEach(function (p) {
        lines.push([p.pid, p.ppid, p.state, p.priority, p.level, p.cpuUsed, p.pageFaults, p.name].join(' '));
      });
      return ok(lines.join('\n'));
    }
    case 'kill': {
      var sig = 15, target = args[args.length - 1];
      if (args[0] && args[0].charAt(0) === '-') sig = parseInt(args[0].slice(1), 10) || 15;
      var r = k.kill(parseInt(target, 10), sig);
      return r.delivered ? ok('signal ' + sig + ' -> pid ' + target) : fail('kill: ' + r.reason);
    }
    case 'run': {
      var proc2 = k.spawnProgram(args[0]);
      var rr = k.run(Math.min(proc2.burst + 50, 500));
      return ok('spawned pid ' + proc2.pid + ' (' + proc2.name + '), ran ' + rr.ticks + ' ticks');
    }
    case 'sched': {
      var workloads = catalog().workloads;
      var w = workloads[parseInt(args[0], 10) || 0] || workloads[0];
      if (!w) return fail('no workloads in catalog');
      var cmp = comparePolicies(w.processes, { quantum: 4 });
      return ok(['workload: ' + w.name].concat(cmp.map(function (c) {
        return c.policy + ' avgWait=' + c.avgWaiting.toFixed(2) +
          ' avgTurn=' + c.avgTurnaround.toFixed(2) + ' switches=' + c.contextSwitches;
      })).join('\n'));
    }
    case 'vmstat': {
      var vs = k.stats();
      return ok('clock=' + vs.clock + ' policy=' + vs.policy + ' procs=' + vs.processes +
        ' switches=' + vs.contextSwitches + ' faults=' + vs.pageFaults +
        ' evictions=' + vs.evictions + ' writebacks=' + vs.writebacks);
    }
    case 'dmesg': return ok(k.dmesgLog.slice(-30).map(function (e) {
      return '[' + e.tick + '] ' + e.msg;
    }).join('\n'));
    case 'history': return ok(this.history.map(function (h, i) { return (i + 1) + '  ' + h; }).join('\n'));
    case 'env': return ok(Object.keys(this.env).map(function (key) { return key + '=' + self.env[key]; }).join('\n'));
    case 'export': {
      var eq = (args[0] || '').indexOf('=');
      if (eq > 0) this.env[args[0].slice(0, eq)] = args[0].slice(eq + 1);
      return ok('');
    }
    case 'whoami': return ok(this.env.USER);
    case 'hostname': return ok(vfs.readFile('/etc/hostname').trim());
    case 'date': return ok('tick ' + k.clock + ' (simulated clock)');
    case 'uname': return ok('Singularity 1005-sim simulated-kernel');
    case 'grep': {
      var text = args[1] ? vfs.readFile(args[1], cwd) : (input || '');
      return ok(text.split('\n').filter(function (l) { return l.indexOf(args[0]) >= 0; }).join('\n'));
    }
    case 'wc': {
      var t2 = args[0] ? vfs.readFile(args[0], cwd) : (input || '');
      return ok(t2.split('\n').length + ' lines ' + t2.split(/\s+/).filter(Boolean).length +
        ' words ' + t2.length + ' bytes');
    }
    case 'head': {
      var n = args[0] === '-n' ? parseInt(args[1], 10) : 10;
      var file = args[0] === '-n' ? args[2] : args[0];
      var t3 = file ? vfs.readFile(file, cwd) : (input || '');
      return ok(t3.split('\n').slice(0, n).join('\n'));
    }
    case 'tail': {
      var n2 = args[0] === '-n' ? parseInt(args[1], 10) : 10;
      var file2 = args[0] === '-n' ? args[2] : args[0];
      var t4 = file2 ? vfs.readFile(file2, cwd) : (input || '');
      return ok(t4.split('\n').slice(-n2).join('\n'));
    }
    case 'sort': {
      var t5 = args[0] ? vfs.readFile(args[0], cwd) : (input || '');
      return ok(t5.split('\n').sort().join('\n'));
    }
    case 'uniq': {
      var seen = {};
      return ok((input || '').split('\n').filter(function (l) {
        if (seen[l]) return false; seen[l] = 1; return true;
      }).join('\n'));
    }
    case 'clear': return { output: '', status: 0, clear: true };
    case 'programs': return ok(searchCatalog('programs', args[0] || '', 20)
      .map(function (p) { return p.id + ' ' + p.name + ' [' + p.category + '] burst=' + p.burst; }).join('\n'));
    case 'syscalls': return ok(searchCatalog('syscalls', args[0] || '', 20)
      .map(function (s) { return s.number + ' ' + s.name + ' (' + s.category + ')'; }).join('\n'));
    case 'checkpoint': return ok(JSON.stringify(k.takeCheckpoint()));
    case 'crash': return ok('PANIC （模擬）: ' + JSON.stringify(k.crash()));
    case 'recover': return ok(JSON.stringify(k.recover()));
    case 'exit': return ok('logout (shell keeps running in simulation)');
    default: return null;
  }
};

var KernelCore = {
  POLICIES: POLICIES, SIGNALS: SIGNALS, ERRNO: ERRNO,
  simulateScheduler: simulateScheduler, comparePolicies: comparePolicies,
  ganttSegments: ganttSegments, normalizeWorkload: normalizeWorkload,
  bankersAlgorithm: bankersAlgorithm, detectDeadlockGraph: detectDeadlockGraph,
  Mutex: Mutex, Semaphore: Semaphore, simulateProducerConsumer: simulateProducerConsumer,
  TLB: TLB, VirtualMemory: VirtualMemory, simulatePaging: simulatePaging,
  comparePaging: comparePaging, workingSet: workingSet, detectThrashing: detectThrashing,
  generateRefs: generateRefs, VFS: VFS, modeString: modeString,
  Kernel: Kernel, Shell: Shell, tokenizeShell: tokenizeShell,
  SYSCALL_HANDLERS: SYSCALL_HANDLERS, syscallCatalog: syscallCatalog,
  searchCatalog: searchCatalog, catalogStats: catalogStats, catalog: catalog, rng: rng
};
if (typeof window !== 'undefined' && window.SING) {
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.kernelCore = KernelCore;
}
if (typeof module !== 'undefined' && module.exports) module.exports = KernelCore;
})();
