/* WhiskyBoss Singularity #1005 — Compiler + JIT engine UI (prefix comp)
   Copyright (c) WhiskyBoss, All Rights Reserved.
   Fingerprint: WHISKYBOSS-SINGULARITY-1005-COMP */
(function () {
'use strict';
var Core = (typeof window !== 'undefined' && window.SING && window.SING.engines &&
  window.SING.engines.compilerCore) || null;

var DEFAULT_PROGRAM = [
  '// Sing — the Singularity language. Edit me, then Run.',
  'fn fib(n) {',
  '  if (n < 2) { return n; }',
  '  return fib(n - 1) + fib(n - 2);',
  '}',
  'let total = 0;',
  'for (let i = 0; i <= 12; i++) {',
  '  total += fib(i);',
  '}',
  'print("fib sum 0..12 =", total);',
  'let xs = map(range(1, 9), fn(x) { return x * x; });',
  'print("squares:", xs);',
  'print("evens:", filter(xs, fn(x) { return x % 2 == 0; }));'
].join('\n');

var WAT_PROGRAM = [
  'fn fib(n) {',
  '  if (n < 2) { return n; }',
  '  return fib(n - 1) + fib(n - 2);',
  '}',
  'fn main() { return fib(15); }'
].join('\n');

function esc(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function fmt(n) {
  return typeof n === 'number' ? n.toLocaleString('en-US') : String(n);
}

function open(el, ctx) {
  if (!Core && typeof window !== 'undefined' && window.SING && window.SING.engines)
    Core = window.SING.engines.compilerCore;
  if (!Core) { el.innerHTML = '<p>Compiler core failed to load.</p>'; return function () {}; }
  var stats = Core.catalogStats();
  var state = { dbg: null, breakpoints: new Set([3]), mode: 'vm' };

  el.innerHTML =
  '<style>' +
  '.sing-comp{font-family:system-ui,sans-serif;color:inherit}' +
  '.sing-comp h2{margin:.2em 0}.sing-comp .sub{opacity:.75;margin:.2em 0 1em}' +
  '.sing-comp .stats{display:flex;flex-wrap:wrap;gap:.6em;margin:1em 0}' +
  '.sing-comp .stat{border:1px solid rgba(128,128,128,.4);border-radius:10px;padding:.6em .9em;min-width:110px;flex:1}' +
  '.sing-comp .stat .lab{font-size:.75em;text-transform:uppercase;letter-spacing:.06em;opacity:.7}' +
  '.sing-comp textarea{width:100%;min-height:260px;font-family:ui-monospace,Menlo,Consolas,monospace;' +
  'font-size:14px;line-height:1.45;padding:.8em;border-radius:10px;box-sizing:border-box;' +
  'background:rgba(20,20,30,.92);color:#e8f0e8;border:1px solid rgba(128,128,128,.5)}' +
  '.sing-comp .row{display:flex;flex-wrap:wrap;gap:.5em;align-items:center;margin:.6em 0}' +
  '.sing-comp button,.sing-comp select,.sing-comp input{padding:.45em .8em;border-radius:8px;' +
  'border:1px solid rgba(128,128,128,.5);background:rgba(128,128,128,.12);color:inherit;cursor:pointer}' +
  '.sing-comp button:hover{background:rgba(128,128,128,.25)}' +
  '.sing-comp button.primary{background:#7a4a12;color:#fff;border-color:#7a4a12}' +
  '.sing-comp pre{background:rgba(20,20,30,.92);color:#d8e8d8;padding:.8em;border-radius:10px;' +
  'overflow:auto;max-height:420px;font-size:13px;line-height:1.45;white-space:pre-wrap;word-break:break-word}' +
  '.sing-comp .grid{display:grid;grid-template-columns:1fr 1fr;gap:1em}' +
  '@media(max-width:820px){.sing-comp .grid{grid-template-columns:1fr}}' +
  '.sing-comp .panel{border:1px solid rgba(128,128,128,.35);border-radius:12px;padding:.8em;margin:.6em 0}' +
  '.sing-comp .panel h3{margin:.1em 0 .5em}' +
  '.sing-comp .list{max-height:300px;overflow:auto}' +
  '.sing-comp .item{padding:.35em .5em;border-radius:6px;cursor:pointer}' +
  '.sing-comp .item:hover{background:rgba(128,128,128,.18)}' +
  '.sing-comp .tag{font-size:.72em;border:1px solid rgba(128,128,128,.5);border-radius:99px;padding:.05em .5em;margin-left:.4em;opacity:.8}' +
  '.sing-comp .err{color:#ff9a8a}.sing-comp .ok{color:#9ae6a0}' +
  '.sing-comp .srcline{font-family:ui-monospace,monospace;font-size:13px;white-space:pre;cursor:pointer;padding:.05em .4em}' +
  '.sing-comp .srcline.bp{background:rgba(255,80,80,.25)}' +
  '.sing-comp .srcline.cur{background:rgba(255,200,60,.35)}' +
  '.sing-comp .bar{height:14px;background:#7a4a12;border-radius:4px;margin:.15em 0}' +
  '</style>' +
  '<div class="sing-comp">' +
  '<h2>⚙️ Compiler + JIT — the Sing language</h2>' +
  '<p class="sub">Lexer → Pratt parser → AST → interpreter / bytecode VM / optimizer / ' +
  'AST→JS JIT / WAT→WebAssembly, with a step debugger and a mark-sweep GC simulator. ' +
  'Catalog programs and data below are 示意/模擬 teaching examples, all runnable.</p>' +
  '<div class="stats">' +
    statCard('Example programs', stats.examples) +
    statCard('Test vectors', stats.vectors) +
    statCard('Stdlib functions', Object.keys(Core.STDLIB).length) +
    statCard('Opcodes', Object.keys(Core.OPCODES).length) +
    statCard('Error codes', Core.ERROR_CATALOG.length) +
    statCard('Scenarios', stats.scenarios) +
  '</div>' +
  '<div class="row">' +
    '<label>Engine <select data-r="mode">' +
      '<option value="interpreter">Tree-walking interpreter</option>' +
      '<option value="vm" selected>Bytecode VM</option>' +
      '<option value="vm+opt">VM + optimizer + peephole</option>' +
      '<option value="jit">JIT (AST → native JS)</option>' +
      '<option value="tiered">Tiered (profile → JIT hot)</option>' +
    '</select></label>' +
    '<button class="primary" data-r="run">▶ Run</button>' +
    '<button data-r="format">Format</button>' +
    '<button data-r="bench">Benchmark all engines</button>' +
    '<button data-r="watload">Load WAT/WASM example</button>' +
    '<button data-r="watrun">Compile to WASM &amp; call main()</button>' +
  '</div>' +
  '<textarea data-r="editor" spellcheck="false">' + esc(DEFAULT_PROGRAM) + '</textarea>' +
  '<div class="grid">' +
    '<div class="panel"><h3>Output</h3><pre data-r="output">Press Run.</pre></div>' +
    '<div class="panel"><h3>Diagnostics (lint + inferred types)</h3><pre data-r="diag">—</pre></div>' +
  '</div>' +
  '<div class="row" data-r="tabs">' +
    ['tokens','ast','bytecode','optimized','wat','jitjs'].map(function (t) {
      return '<button data-tab="' + t + '">' + t + '</button>';
    }).join('') +
  '</div>' +
  '<pre data-r="inspect">Pick a view: tokens / ast / bytecode / optimized / wat / jitjs.</pre>' +
  '<div class="panel"><h3>🐞 Debugger</h3>' +
    '<p class="sub">Click a source line to toggle a breakpoint, then Start. Step into / over / out, or Continue to the next breakpoint.</p>' +
    '<div class="row">' +
      '<button data-r="dbg-start">Start</button>' +
      '<button data-r="dbg-step">Step into</button>' +
      '<button data-r="dbg-over">Step over</button>' +
      '<button data-r="dbg-out">Step out</button>' +
      '<button data-r="dbg-cont">Continue ▶</button>' +
      '<span data-r="dbg-status"></span>' +
    '</div>' +
    '<div class="grid"><div data-r="dbg-src"></div>' +
    '<pre data-r="dbg-state">Debugger not started.</pre></div>' +
  '</div>' +
  '<div class="grid">' +
    '<div class="panel"><h3>📚 Example catalog (' + fmt(stats.examples) + ')</h3>' +
      '<div class="row"><input data-r="ex-q" placeholder="search title / concept / tag" style="flex:1">' +
      '<select data-r="ex-cat"><option value="">all categories</option>' +
      Object.keys(stats.exampleCategories).sort().map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c) + ' (' + stats.exampleCategories[c] + ')</option>';
      }).join('') + '</select></div>' +
      '<div class="list" data-r="ex-list"></div></div>' +
    '<div class="panel"><h3>🧰 Standard library (' + Object.keys(Core.STDLIB).length + ' functions)</h3>' +
      '<div class="row"><input data-r="std-q" placeholder="search stdlib" style="flex:1"></div>' +
      '<div class="list" data-r="std-list"></div></div>' +
  '</div>' +
  '<div class="grid">' +
    '<div class="panel"><h3>♻️ Mark-sweep GC simulator</h3>' +
      '<div class="row"><button data-r="gc-run">Run GC stress simulation</button>' +
      '<button data-r="gc-scenario">Run a catalog scenario</button></div>' +
      '<pre data-r="gc-out">Allocates object graphs, marks from roots, sweeps the rest, promotes survivors.</pre>' +
      '<div data-r="gc-bars"></div></div>' +
    '<div class="panel"><h3>✅ Catalog verification</h3>' +
      '<div class="row"><button data-r="vec-run">Run 500 test vectors</button>' +
      '<button data-r="ex-run">Run 200 examples (VM)</button></div>' +
      '<pre data-r="vec-out">Test vectors and examples ship with expected results; run them live.</pre></div>' +
  '</div>' +
  '<div class="panel"><h3>🚨 Error catalog (' + Core.ERROR_CATALOG.length + ' codes, ' +
    fmt(stats.errors) + ' trigger snippets)</h3>' +
    '<div class="list" data-r="err-list">' +
    Core.ERROR_CATALOG.map(function (e) {
      return '<div class="item"><b>' + esc(e.code) + '</b> ' + esc(e.title) +
        '<span class="tag">' + esc(e.phase) + '</span><br><small>' + esc(e.explanation) +
        ' Fix: ' + esc(e.fix) + '</small></div>';
    }).join('') +
    '</div></div>' +
  '<p class="sub">Sing syntax: let/const, fn + closures + arrows, if/else, while, for, for-in, ' +
  'arrays/objects, ternary, ** power, string interpolation via format("{0}", x), ' +
  'method sugar (xs.push(1), "hi".upper()). WAT backend compiles integer functions to real WebAssembly.</p>' +
  '</div>';

  function statCard(label, value) {
    return '<div class="stat"><div class="lab">' + esc(label) + '</div>' +
      '<div class="sing-stat-value">' + esc(fmt(value)) + '</div></div>';
  }
  function q(name) { return el.querySelector('[data-r="' + name + '"]'); }
  function source() { return q('editor').value; }
  function showError(pre, err, src) {
    pre.innerHTML = '<span class="err">' + esc(Core.describeError(err, src || source())) + '</span>';
  }
  function diagnostics() {
    try {
      var ast = Core.parse(source());
      var issues = Core.lint(ast);
      var inferred = Core.inferTypes(ast);
      var lines = [];
      if (!issues.length) lines.push('✓ no lint issues');
      issues.forEach(function (i) { lines.push('[' + i.code + '] line ' + i.line + ': ' + i.message); });
      var typeNames = Object.keys(inferred.types);
      if (typeNames.length) {
        lines.push('', 'Inferred types:');
        typeNames.slice(0, 40).forEach(function (k) { lines.push('  ' + k + ': ' + inferred.types[k]); });
      }
      q('diag').textContent = lines.join('\n');
    } catch (err) { showError(q('diag'), err); }
  }
  function run() {
    var mode = q('mode').value, out = q('output'), src = source();
    try {
      var res, extra = '';
      if (mode === 'interpreter') res = Core.interpret(src);
      else if (mode === 'vm') res = Core.runVM(src);
      else if (mode === 'vm+opt') res = Core.runVM(src, { optimize: true, peephole: true });
      else if (mode === 'jit') res = Core.compileJIT(src).run();
      else {
        var rep = Core.tieredRun(src, { forceJIT: true });
        res = rep.jit || rep.vm;
        extra = '\n[tier ' + rep.tier + ', hot: ' + (rep.hotFunctions.join(', ') || 'none') +
          ', VM/JIT outputs match: ' + rep.outputsMatch + ']';
      }
      out.textContent = (res.output.length ? res.output.join('\n') : '(no output)') +
        '\n— ' + mode + ', ' + res.ms + ' ms' +
        (res.steps !== undefined ? ', ' + fmt(res.steps) + ' steps' : '') + extra;
      if (typeof window !== 'undefined' && window.SING && window.SING.state)
        window.SING.state.xp = (window.SING.state.xp || 0) + 1;
    } catch (err) { showError(out, err, src); }
    diagnostics();
  }
  q('run').addEventListener('click', run);
  q('format').addEventListener('click', function () {
    try { q('editor').value = Core.format(source()); }
    catch (err) { showError(q('output'), err); }
    diagnostics();
  });
  q('bench').addEventListener('click', function () {
    var out = q('output');
    out.textContent = 'Benchmarking…';
    setTimeout(function () {
      try {
        var modes = Core.benchmark(source(), { reps: 3 });
        out.textContent = Object.keys(modes).map(function (k) {
          var m = modes[k];
          return k + ': ' + (m.error ? 'ERROR ' + m.error :
            m.ms + ' ms (×' + m.speedupVsInterpreter + ' vs interpreter)');
        }).join('\n');
      } catch (err) { showError(out, err); }
    }, 10);
  });
  q('watload').addEventListener('click', function () {
    q('editor').value = WAT_PROGRAM; diagnostics();
    q('output').textContent = 'Loaded integer program. Now “Compile to WASM & call main()”.';
  });
  q('watrun').addEventListener('click', function () {
    var out = q('output');
    try {
      var wasm = Core.compileToWASM(source());
      var result = wasm.call('main');
      out.textContent = 'WebAssembly instantiated (' + wasm.bytes.length + ' bytes).\nmain() = ' + result;
      q('inspect').textContent = wasm.wat;
    } catch (err) { showError(out, err); }
  });

  // inspector tabs
  q('tabs').addEventListener('click', function (ev) {
    var tab = ev.target && ev.target.getAttribute && ev.target.getAttribute('data-tab');
    if (!tab) return;
    var pre = q('inspect'), src = source();
    try {
      var ast = Core.parse(src);
      if (tab === 'tokens') {
        pre.textContent = Core.tokenTable(src).map(function (t) {
          return t.line + ':' + t.col + '  ' + t.kind + '  ' + JSON.stringify(t.value);
        }).join('\n');
      } else if (tab === 'ast') {
        var st = Core.astStats(ast);
        pre.textContent = 'nodes=' + st.nodes + ' maxDepth=' + st.maxDepth + '\n\n' + Core.astTree(ast);
      } else if (tab === 'bytecode') {
        var code = Core.compileToBytecode(ast);
        var removed = Core.peephole(code).removed;
        pre.textContent = code.disassemble() + '\n\n; peephole removed ' + removed + ' instruction(s)';
      } else if (tab === 'optimized') {
        var opt = Core.optimize(ast);
        pre.textContent = '// nodes ' + opt.nodesBefore + ' -> ' + opt.nodesAfter +
          '  stats ' + JSON.stringify(opt.stats) + '\n' + opt.source;
      } else if (tab === 'wat') {
        pre.textContent = Core.emitWAT(ast);
      } else if (tab === 'jitjs') {
        pre.textContent = Core.compileJIT(src).js;
      }
    } catch (err) { showError(pre, err, src); }
  });

  /* ---------------- debugger ---------------- */
  function renderDbgSource(currentLine) {
    var lines = source().split('\n');
    q('dbg-src').innerHTML = lines.map(function (line, i) {
      var n = i + 1, cls = 'srcline' +
        (state.breakpoints.has(n) ? ' bp' : '') + (n === currentLine ? ' cur' : '');
      return '<div class="' + cls + '" data-line="' + n + '">' +
        (state.breakpoints.has(n) ? '● ' : '  ') + n + '  ' + esc(line) + '</div>';
    }).join('');
  }
  function renderDbgState(st) {
    var cur = st.current;
    renderDbgSource(cur ? cur.line : -1);
    q('dbg-status').textContent = st.done ? 'finished' :
      'paused at line ' + (cur ? cur.line : '?') + ' (' + (cur ? cur.op : '') + ' in ' + (cur ? cur.fn : '') + ')';
    var locals = Object.keys(st.locals).map(function (k) {
      return '  ' + k + ' = ' + Core.fmtVal(st.locals[k]);
    }).join('\n');
    q('dbg-state').textContent =
      'steps: ' + st.steps + '  breakpoint hits: ' + st.hits + '\n' +
      'call stack: ' + st.callStack.map(function (f) { return f.fn + '@' + f.line; }).join(' → ') + '\n' +
      'operand stack: [' + st.stack.map(Core.fmtVal).join(', ') + ']\n' +
      'locals:\n' + (locals || '  (none)') + '\n' +
      'output:\n' + (st.output.join('\n') || '  (none yet)');
  }
  q('dbg-src').addEventListener('click', function (ev) {
    var line = ev.target && ev.target.getAttribute && +ev.target.getAttribute('data-line');
    if (!line) return;
    if (state.breakpoints.has(line)) state.breakpoints.delete(line);
    else state.breakpoints.add(line);
    if (state.dbg) state.dbg.setBreakpoint(line, state.breakpoints.has(line));
    renderDbgSource(state.dbg && state.dbg.current() ? state.dbg.current().line : -1);
  });
  function dbgAction(fn) {
    return function () {
      try {
        if (!state.dbg) {
          state.dbg = new Core.Debugger(source(), { breakpoints: Array.from(state.breakpoints) });
          renderDbgState(state.dbg.inspect());
          if (fn === 'start') return;
        }
        if (fn === 'start') {
          state.dbg = new Core.Debugger(source(), { breakpoints: Array.from(state.breakpoints) });
          renderDbgState(state.dbg.inspect());
        } else if (fn === 'step') renderDbgState(state.dbg.stepLine());
        else if (fn === 'over') renderDbgState(state.dbg.stepOver());
        else if (fn === 'out') renderDbgState(state.dbg.stepOut());
        else if (fn === 'cont') renderDbgState(state.dbg.continueRun());
      } catch (err) { showError(q('dbg-state'), err); }
    };
  }
  q('dbg-start').addEventListener('click', dbgAction('start'));
  q('dbg-step').addEventListener('click', dbgAction('step'));
  q('dbg-over').addEventListener('click', dbgAction('over'));
  q('dbg-out').addEventListener('click', dbgAction('out'));
  q('dbg-cont').addEventListener('click', dbgAction('cont'));
  renderDbgSource(-1);

  /* ---------------- example catalog ---------------- */
  function renderExamples() {
    var query = q('ex-q').value, cat = q('ex-cat').value;
    var found = Core.searchExamples(query, cat || null, 60);
    q('ex-list').innerHTML = found.length ? found.map(function (e) {
      return '<div class="item" data-ex="' + esc(e.id) + '"><b>' + esc(e.title) + '</b>' +
        '<span class="tag">' + esc(e.category) + '</span>' +
        '<span class="tag">difficulty ' + e.difficulty + '</span><br><small>' +
        esc((e.concepts || []).join(', ')) + '</small></div>';
    }).join('') : '<div class="item">No examples match.</div>';
  }
  q('ex-q').addEventListener('input', renderExamples);
  q('ex-cat').addEventListener('change', renderExamples);
  q('ex-list').addEventListener('click', function (ev) {
    var node = ev.target;
    while (node && !(node.getAttribute && node.getAttribute('data-ex'))) node = node.parentNode;
    if (!node) return;
    var example = Core.getExample(node.getAttribute('data-ex'));
    if (!example) return;
    q('editor').value = Core.exampleSource(example);
    q('output').textContent = example.title + ' — expected output:\n' +
      (example.expected || []).join('\n') + '\n\nPress Run to verify.';
    state.dbg = null; renderDbgSource(-1); diagnostics();
  });
  renderExamples();

  /* ---------------- stdlib explorer ---------------- */
  function renderStdlib() {
    var query = q('std-q').value.toLowerCase();
    var rows = Core.stdlibCatalog().filter(function (s) {
      return !query || (s.name + ' ' + s.category + ' ' + s.desc).toLowerCase().indexOf(query) >= 0;
    });
    q('std-list').innerHTML = rows.map(function (s) {
      return '<div class="item" data-std="' + esc(s.name) + '"><b>' + esc(s.name) + '</b>' +
        '<span class="tag">' + esc(s.category) + '</span> <small>' + esc(s.desc) +
        '</small><br><code>' + esc(s.example) + '</code></div>';
    }).join('') || '<div class="item">No stdlib functions match.</div>';
  }
  q('std-q').addEventListener('input', renderStdlib);
  q('std-list').addEventListener('click', function (ev) {
    var node = ev.target;
    while (node && !(node.getAttribute && node.getAttribute('data-std'))) node = node.parentNode;
    if (!node) return;
    var spec = Core.STDLIB[node.getAttribute('data-std')];
    if (spec) {
      q('editor').value = 'print(' + spec.example + ');';
      diagnostics();
    }
  });
  renderStdlib();

  /* ---------------- GC panel ---------------- */
  q('gc-run').addEventListener('click', function () {
    try {
      var res = Core.gcStress({ cycles: 24, perCycle: 220, seed: 7 });
      var last = res.history[res.history.length - 1];
      q('gc-out').textContent =
        'allocations: ' + fmt(res.stats.allocations) + '\n' +
        'collections: ' + res.stats.collections + '\n' +
        'freed objects: ' + fmt(res.stats.freedObjects) + '\n' +
        'promoted to old gen: ' + fmt(res.stats.promoted) + '\n' +
        'live after final cycle: ' + fmt(last.objects) + ' objects, ' + fmt(last.bytes) + ' bytes\n' +
        'peak heap: ' + fmt(res.stats.peakBytes) + ' bytes';
      var max = Math.max.apply(null, res.history.map(function (h) { return h.bytes; })) || 1;
      q('gc-bars').innerHTML = res.history.map(function (h) {
        return '<div class="bar" title="cycle ' + h.cycle + ': ' + h.bytes + ' bytes" style="width:' +
          Math.max(2, Math.round(h.bytes / max * 100)) + '%"></div>';
      }).join('');
    } catch (err) { showError(q('gc-out'), err); }
  });
  q('gc-scenario').addEventListener('click', function () {
    try {
      var scenarios = Core.dataRegistry().scenarios.filter(function (s) { return s.kind === 'gc'; });
      if (!scenarios.length) { q('gc-out').textContent = 'No GC scenarios in catalog.'; return; }
      var entry = scenarios[Math.floor(Math.random() * scenarios.length)];
      var res = Core.runScenario(entry);
      q('gc-out').textContent = entry.id + ' — ' + (entry.title || 'GC scenario') + '\n' +
        'live: ' + res.live.join(', ') + '\ndead: ' + res.dead.join(', ') + '\n' +
        'matches catalog expectation: ' + res.pass;
    } catch (err) { showError(q('gc-out'), err); }
  });

  /* ---------------- catalog verification ---------------- */
  q('vec-run').addEventListener('click', function () {
    var out = q('vec-out');
    out.textContent = 'Running vectors…';
    setTimeout(function () {
      var res = Core.runVectors(null, 500);
      out.innerHTML = '<span class="' + (res.fail ? 'err' : 'ok') + '">' +
        res.pass + '/' + res.checked + ' vectors passed</span>' +
        (res.failures.length ? '\n' + esc(JSON.stringify(res.failures, null, 1)) : '');
    }, 10);
  });
  q('ex-run').addEventListener('click', function () {
    var out = q('vec-out');
    out.textContent = 'Running examples on the VM…';
    setTimeout(function () {
      var report = Core.runAllCatalog({ exampleLimit: 200, vectorLimit: 0 });
      out.innerHTML = '<span class="' + (report.examples.fail ? 'err' : 'ok') + '">' +
        report.examples.pass + '/' + report.examples.checked + ' examples passed</span>' +
        (report.examples.failures.length ? '\nfailures: ' + esc(report.examples.failures.join(', ')) : '');
    }, 10);
  });

  diagnostics();
  return function destroy() { el.innerHTML = ''; };
}

if (typeof window !== 'undefined' && window.SING && window.SING.registerEngine) {
  window.SING.registerEngine({
    id: 'compiler',
    name: 'Compiler + JIT',
    icon: '⚙️',
    tagline: 'Sing language: lexer, parser, VM, optimizer, JIT, WASM, debugger, GC',
    open: open
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { open: open };
})();
