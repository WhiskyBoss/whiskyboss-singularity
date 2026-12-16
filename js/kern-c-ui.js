/* WhiskyBoss Singularity #1005 — Kernel engine UI.
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005 */
(function () {
'use strict';
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmt(n) {
  if (typeof n !== 'number') return esc(n);
  return Math.abs(n) >= 1000 ? n.toLocaleString('en-US') : String(Math.round(n * 1000) / 1000);
}
var COLORS = ['#f5b942', '#4fc3f7', '#aed581', '#f06292', '#ba68c8', '#4db6ac',
  '#ffb74d', '#90a4ae', '#dce775', '#64b5f6', '#e57373', '#81c784'];
function open(el, ctx) {
  var Core = window.SING.engines.kernelCore;
  var kernel = new Core.Kernel({ policy: 'mlfq', numFrames: 32 });
  var shell = new Core.Shell(kernel, 3);
  var catStats = Core.catalogStats();
  // Seed a slice of the catalog file tree so the shell has real content.
  try { kernel.vfs.seedFromCatalog(Core.catalog().files, 400); } catch (e) { /* keep boot tree */ }
  kernel.takeCheckpoint();
  var timer = null, destroyed = false;

  el.innerHTML =
    '<div class="sing-engine kern-engine">' +
    '<h2>🖥️ Kernel — scheduler · VM/TLB · VFS · shell <small>（模擬 simulated）</small></h2>' +
    '<p class="sing-note">A working toy OS kernel: MLFQ/RR/priority scheduling, demand paging ' +
    'with a TLB, a journaling VFS, syscalls, signals, and crash recovery. Catalog: ' +
    fmt(catStats.programs) + ' programs, ' + fmt(catStats.files) + ' files, ' +
    fmt(catStats.syscalls) + ' syscalls, ' + fmt(catStats.workloads) + ' workloads.</p>' +
    '<div class="sing-stats" id="kern-stats"></div>' +

    '<section class="sing-panel"><h3>Scheduler lab</h3>' +
    '<label>Workload <select id="kern-workload"></select></label> ' +
    '<label>Policy <select id="kern-policy">' +
    Core.POLICIES.map(function (p) { return '<option' + (p === 'mlfq' ? ' selected' : '') + '>' + p + '</option>'; }).join('') +
    '</select></label> ' +
    '<label>Quantum <input id="kern-quantum" type="number" value="4" min="1" max="32" style="width:4em"></label> ' +
    '<button id="kern-sched-run">Run</button> <button id="kern-sched-compare">Compare all policies</button>' +
    '<canvas id="kern-gantt" width="920" height="150" style="width:100%;max-width:920px;display:block;margin:.5em 0"></canvas>' +
    '<div id="kern-sched-out"></div></section>' +

    '<section class="sing-panel"><h3>Paging / VM lab</h3>' +
    '<label>Frames <input id="kern-frames" type="number" value="4" min="1" max="32" style="width:4em"></label> ' +
    '<label>Policy <select id="kern-page-policy"><option>fifo</option><option selected>lru</option>' +
    '<option>clock</option><option>opt</option></select></label> ' +
    '<button id="kern-page-run">Run reference string</button> ' +
    '<button id="kern-page-compare">Compare FIFO/LRU/Clock/OPT</button>' +
    '<div id="kern-page-out"></div></section>' +

    '<section class="sing-panel"><h3>Live kernel + shell</h3>' +
    '<div class="kern-controls">' +
    '<button id="kern-tick">Tick ×10</button> <button id="kern-run">Run ×200</button> ' +
    '<button id="kern-auto">▶ Auto-run</button> ' +
    '<label>Spawn program <input id="kern-prog-search" placeholder="search catalog…"></label> ' +
    '<select id="kern-prog-list"></select> <button id="kern-spawn">Spawn</button></div>' +
    '<div id="kern-procs"></div>' +
    '<div class="kern-terminal" id="kern-term" style="background:#0b0f14;color:#c8e6c9;' +
    'font-family:monospace;padding:.7em;height:260px;overflow:auto;white-space:pre-wrap"></div>' +
    '<form id="kern-shell-form"><span style="font-family:monospace">whisky@singularity:~$ </span>' +
    '<input id="kern-shell-input" autocomplete="off" style="width:70%;font-family:monospace" ' +
    'placeholder="help · ls -l / · ps · sched 0 · cat /etc/os-release"></form>' +
    '<div class="kern-controls" style="margin-top:.5em">' +
    '<button id="kern-checkpoint">Checkpoint</button> <button id="kern-crash">💥 Crash kernel</button> ' +
    '<button id="kern-recover">Recover from journal</button> ' +
    '<span id="kern-crash-out"></span></div></section>' +

    '<section class="sing-panel"><h3>Catalog browser</h3>' +
    '<label>Kind <select id="kern-cat-kind"><option>programs</option><option>files</option>' +
    '<option>syscalls</option><option>workloads</option><option>devices</option></select></label> ' +
    '<label>Search <input id="kern-cat-search" placeholder="e.g. network, read, /etc"></label> ' +
    '<div id="kern-cat-out"></div></section>' +
    '</div>';

  function $(id) { return el.querySelector('#' + id); }
  function statCard(label, value) {
    return '<div class="sing-stat"><div class="sing-stat-label">' + esc(label) + '</div>' +
      '<div class="sing-stat-value">' + esc(value) + '</div></div>';
  }
  function renderStats() {
    var s = kernel.stats();
    $('kern-stats').innerHTML =
      statCard('Clock tick', fmt(s.clock)) + statCard('Policy', s.policy) +
      statCard('Processes', fmt(s.processes)) + statCard('Threads', fmt(s.threads)) +
      statCard('Context switches', fmt(s.contextSwitches)) +
      statCard('Page faults', fmt(s.pageFaults)) +
      statCard('TLB hit rate', (s.tlbHitRate * 100).toFixed(1) + '%') +
      statCard('Free frames', s.freeFrames + ' / ' + s.frames) +
      statCard('VFS files', fmt(s.files)) + statCard('Disk used', fmt(s.diskUsed) + ' B') +
      statCard('Journal records', fmt(s.journalRecords)) +
      statCard('State', s.crashed ? 'CRASHED' : 'running');
  }
  function renderProcs() {
    var rows = kernel.listProcesses().slice(0, 40).map(function (p) {
      return '<tr><td>' + p.pid + '</td><td>' + p.ppid + '</td><td>' + esc(p.name) + '</td><td>' +
        esc(p.state) + '</td><td>' + p.priority + '</td><td>' + p.level + '</td><td>' + p.cpuUsed +
        '</td><td>' + p.remaining + '</td><td>' + p.pageFaults + '</td><td>' + p.syscallCount +
        '</td><td>' + p.threads.length + '</td></tr>';
    }).join('');
    $('kern-procs').innerHTML = '<table class="sing-table"><thead><tr><th>PID</th><th>PPID</th>' +
      '<th>Name</th><th>State</th><th>Pri</th><th>MLFQ</th><th>CPU</th><th>Left</th><th>Faults</th>' +
      '<th>Syscalls</th><th>Threads</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }
  function refresh() { renderStats(); renderProcs(); }

  // Workload picker from catalog.
  var workloads = Core.catalog().workloads;
  $('kern-workload').innerHTML = workloads.slice(0, 200).map(function (w, i) {
    return '<option value="' + i + '">' + esc(w.name) + ' (' + w.processes.length + ' procs)</option>';
  }).join('') || '<option value="-1">built-in demo</option>';
  function currentWorkload() {
    var w = workloads[+$('kern-workload').value];
    if (w) return w.processes;
    return [{ pid: 1, name: 'alpha', arrival: 0, burst: 12, priority: 2 },
      { pid: 2, name: 'beta', arrival: 1, burst: 5, priority: 1 },
      { pid: 3, name: 'gamma', arrival: 2, burst: 9, priority: 3, ioEvery: 3, ioTime: 4 }];
  }
  function drawGantt(result) {
    var canvas = $('kern-gantt'), g = canvas.getContext('2d');
    var segs = Core.ganttSegments(result.timeline);
    var pids = result.processes.map(function (p) { return p.pid; });
    var makespan = Math.max(1, result.stats.makespan);
    g.clearRect(0, 0, canvas.width, canvas.height);
    var rowH = Math.min(22, (canvas.height - 24) / Math.max(1, pids.length));
    g.font = '11px monospace';
    pids.forEach(function (pid, row) {
      var y = 8 + row * rowH;
      g.fillStyle = '#888'; g.fillText('P' + pid, 2, y + rowH - 6);
      segs.forEach(function (seg) {
        if (seg.pid !== pid) return;
        var x = 44 + (seg.start / makespan) * (canvas.width - 54);
        var w = Math.max(1.5, ((seg.end - seg.start) / makespan) * (canvas.width - 54));
        g.fillStyle = COLORS[(pid - 1) % COLORS.length];
        g.fillRect(x, y + 2, w, rowH - 5);
      });
    });
    g.fillStyle = '#888';
    g.fillText('0', 44, canvas.height - 4);
    g.fillText(String(makespan) + ' ticks', canvas.width - 70, canvas.height - 4);
  }
  function runScheduler() {
    var result = Core.simulateScheduler(currentWorkload(), $('kern-policy').value,
      { quantum: +$('kern-quantum').value || 4 });
    drawGantt(result);
    var s = result.stats;
    $('kern-sched-out').innerHTML =
      '<p>avg waiting <b>' + s.avgWaiting.toFixed(2) + '</b> · avg turnaround <b>' +
      s.avgTurnaround.toFixed(2) + '</b> · avg response <b>' + s.avgResponse.toFixed(2) +
      '</b> · switches ' + s.contextSwitches + ' · CPU ' + (s.cpuUtilization * 100).toFixed(1) +
      '% · boosts ' + s.boosts + ' · demotions ' + s.demotions + '</p>' +
      '<table class="sing-table"><thead><tr><th>PID</th><th>Name</th><th>Arrival</th><th>Burst</th>' +
      '<th>Finish</th><th>Turnaround</th><th>Waiting</th><th>Response</th><th>Preempt</th></tr></thead><tbody>' +
      result.processes.map(function (p) {
        return '<tr><td>' + p.pid + '</td><td>' + esc(p.name) + '</td><td>' + p.arrival + '</td><td>' +
          p.burst + '</td><td>' + p.finish + '</td><td>' + p.turnaround + '</td><td>' + p.waiting +
          '</td><td>' + p.response + '</td><td>' + p.preemptions + '</td></tr>';
      }).join('') + '</tbody></table>';
    if (ctx && ctx.xp) ctx.xp(2);
  }
  $('kern-sched-run').addEventListener('click', runScheduler);
  $('kern-sched-compare').addEventListener('click', function () {
    var rows = Core.comparePolicies(currentWorkload(), { quantum: +$('kern-quantum').value || 4 });
    $('kern-sched-out').innerHTML = '<table class="sing-table"><thead><tr><th>Policy</th>' +
      '<th>Avg waiting</th><th>Avg turnaround</th><th>Avg response</th><th>Switches</th><th>CPU</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + r.policy + '</td><td>' + r.avgWaiting.toFixed(2) + '</td><td>' +
          r.avgTurnaround.toFixed(2) + '</td><td>' + r.avgResponse.toFixed(2) + '</td><td>' +
          r.contextSwitches + '</td><td>' + (r.cpuUtilization * 100).toFixed(1) + '%</td></tr>';
      }).join('') + '</tbody></table>';
  });

  function runPaging() {
    var refs = Core.generateRefs(1005, 60, 12, 0.8);
    var frames = +$('kern-frames').value || 4;
    var r = Core.simulatePaging(refs, frames, $('kern-page-policy').value);
    var thrash = Core.detectThrashing(refs, frames, 20);
    $('kern-page-out').innerHTML = '<p>' + esc(r.policy) + ': <b>' + r.faults + ' faults</b> / ' +
      r.refs + ' refs (' + (r.faultRate * 100).toFixed(1) + '%), evictions ' + r.evictions +
      ', writebacks ' + r.writebacks + ', avg working set ' + thrash.avgWorkingSet.toFixed(1) +
      (thrash.thrashing ? ' — ⚠️ thrashing' : '') + '</p>' +
      '<p style="font-family:monospace;word-break:break-all">refs: ' +
      refs.map(function (x) { return x.vpn + (x.write ? 'w' : ''); }).join(' ') + '</p>' +
      '<table class="sing-table"><thead><tr><th>#</th><th>VPN</th><th>Fault</th><th>Evicted</th><th>Frames</th></tr></thead><tbody>' +
      r.trace.slice(0, 30).map(function (t) {
        return '<tr><td>' + t.index + '</td><td>' + t.vpn + '</td><td>' + (t.fault ? 'FAULT' : 'hit') +
          '</td><td>' + (t.evicted == null ? '—' : t.evicted) + '</td><td>' +
          t.frames.map(function (f) { return f == null ? '·' : f; }).join(' ') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  $('kern-page-run').addEventListener('click', runPaging);
  $('kern-page-compare').addEventListener('click', function () {
    var refs = Core.generateRefs(1005, 200, 16, 0.8);
    var rows = Core.comparePaging(refs, +$('kern-frames').value || 4);
    $('kern-page-out').innerHTML = '<table class="sing-table"><thead><tr><th>Policy</th><th>Faults</th>' +
      '<th>Fault rate</th><th>Writebacks</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + r.policy + '</td><td>' + r.faults + '</td><td>' +
          (r.faultRate * 100).toFixed(1) + '%</td><td>' + r.writebacks + '</td></tr>';
      }).join('') + '</tbody></table>';
  });

  var term = $('kern-term');
  function print(text) {
    term.textContent += text + '\n';
    term.scrollTop = term.scrollHeight;
  }
  print('WhiskyBoss Singularity kernel 1005 （模擬） — type "help"');
  print(shell.run('cat /home/whisky/welcome.txt').output);
  $('kern-shell-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var input = $('kern-shell-input'), line = input.value;
    input.value = '';
    print('whisky@singularity:' + shell.cwd() + '$ ' + line);
    var r = shell.run(line);
    if (r.clear) term.textContent = '';
    else if (r.output) print(r.output);
    refresh();
  });
  $('kern-tick').addEventListener('click', function () { kernel.run(10); refresh(); });
  $('kern-run').addEventListener('click', function () {
    var r = kernel.run(200);
    print('[kernel] ran ' + r.ticks + ' ticks, ' + r.faults + ' faults, finished pids: ' +
      (r.finished.join(',') || 'none'));
    refresh();
  });
  $('kern-auto').addEventListener('click', function () {
    if (timer) { clearInterval(timer); timer = null; this.textContent = '▶ Auto-run'; return; }
    var btn = this; btn.textContent = '⏸ Pause';
    timer = setInterval(function () {
      if (destroyed) { clearInterval(timer); return; }
      try { kernel.run(5); refresh(); } catch (e) { clearInterval(timer); timer = null; btn.textContent = '▶ Auto-run'; }
    }, 120);
  });
  function refreshProgramList() {
    var found = Core.searchCatalog('programs', $('kern-prog-search').value, 60);
    $('kern-prog-list').innerHTML = found.map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + ' [' + esc(p.category) + ']</option>';
    }).join('');
  }
  $('kern-prog-search').addEventListener('input', refreshProgramList);
  refreshProgramList();
  $('kern-spawn').addEventListener('click', function () {
    var id = $('kern-prog-list').value;
    if (!id) return;
    var proc = kernel.spawnProgram(id);
    print('[kernel] spawned pid ' + proc.pid + ' ' + proc.name + ' burst=' + proc.burst +
      ' memPages=' + proc.memPages);
    refresh();
  });
  $('kern-checkpoint').addEventListener('click', function () {
    $('kern-crash-out').textContent = 'checkpoint: ' + JSON.stringify(kernel.takeCheckpoint());
    refresh();
  });
  $('kern-crash').addEventListener('click', function () {
    if (timer) { clearInterval(timer); timer = null; }
    $('kern-crash-out').textContent = '💥 ' + JSON.stringify(kernel.crash());
    print('[kernel] PANIC — simulated crash. Recover to replay the journal.');
    refresh();
  });
  $('kern-recover').addEventListener('click', function () {
    var r = kernel.recover();
    shell = new Core.Shell(kernel, 3);
    $('kern-crash-out').textContent = 'recovered: ' + JSON.stringify(r);
    print('[kernel] recovery complete, ' + r.processes + ' processes restored');
    refresh();
  });

  function renderCatalog() {
    var kind = $('kern-cat-kind').value;
    var found = Core.searchCatalog(kind, $('kern-cat-search').value, 25);
    $('kern-cat-out').innerHTML = found.length
      ? '<ul>' + found.map(function (item) {
          var label = item.name || item.path || item.id;
          var detail = item.description || item.category || item.type || '';
          return '<li><b>' + esc(label) + '</b> ' + esc(detail) + '</li>';
        }).join('') + '</ul>'
      : '<p>No matches.</p>';
  }
  $('kern-cat-kind').addEventListener('change', renderCatalog);
  $('kern-cat-search').addEventListener('input', renderCatalog);
  renderCatalog();
  runScheduler();
  runPaging();
  refresh();
  return function destroy() {
    destroyed = true;
    if (timer) clearInterval(timer);
  };
}
if (typeof window !== 'undefined' && window.SING && window.SING.registerEngine) {
  window.SING.registerEngine({
    id: 'kernel', name: 'Kernel', icon: '🖥️',
    tagline: 'Scheduler, paging/VM+TLB, VFS, syscalls, shell, crash recovery （模擬）',
    open: open
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { open: open };
})();
