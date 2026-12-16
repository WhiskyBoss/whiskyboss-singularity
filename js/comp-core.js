/* WhiskyBoss Singularity #1005 — Compiler + JIT engine (prefix comp)
   Copyright (c) WhiskyBoss, All Rights Reserved.
   Fingerprint: WHISKYBOSS-SINGULARITY-1005-COMP
   A complete little language ("Sing"): lexer, Pratt parser, AST,
   tree-walking interpreter, bytecode compiler + stack VM, optimizer
   passes, AST->JS JIT transpiler with profiling tiers, mark-sweep GC
   simulator, step debugger, WAT emitter + WAT parser + WASM binary
   encoder instantiated through WebAssembly, type inference, linter,
   formatter. Pure logic: runs headless in Node. Data catalogs live in
   comp-data-pN.js and are read lazily (script order: core, data, ui). */
(function () {
'use strict';

/* ============================== utilities ============================== */
function isNum(v) { return typeof v === 'number'; }
function isStr(v) { return typeof v === 'string'; }
function isArr(v) { return Array.isArray(v); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function truthy(v) { return !!v; }
function typeName(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'object' && v.__fn) return 'function';
  return typeof v; // number | string | boolean | object
}
function fmtVal(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return String(v);
    return String(Math.round(v * 1e10) / 1e10);
  }
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return '[' + v.map(function (x) {
    return typeof x === 'string' ? JSON.stringify(x) : fmtVal(x);
  }).join(', ') + ']';
  if (typeof v === 'object' && v.__fn) return '<fn ' + (v.name || 'anonymous') + '/' + (v.params ? v.params.length : 0) + '>';
  if (typeof v === 'object') {
    return '{' + Object.keys(v).map(function (k) {
      var x = v[k];
      return k + ': ' + (typeof x === 'string' ? JSON.stringify(x) : fmtVal(x));
    }).join(', ') + '}';
  }
  return String(v);
}
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var j = 0; j < ka.length; j++) if (!deepEqual(a[ka[j]], b[ka[j]])) return false;
    return true;
  }
  return false;
}
function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
// Deterministic PRNG (mulberry32) so rand() in programs is reproducible.
function makeRng(seed) {
  var s = (seed >>> 0) || 1;
  return function () {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    var t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) {
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

/* ============================== error catalog ============================== */
/* Every diagnostic the toolchain can raise, with a stable code, phase,
   explanation and a fix hint. The data catalog expands each code with
   many concrete trigger snippets (consumed by the UI + tests). */
var ERROR_CATALOG = [
  ['E001','lex','Unterminated string literal','A string opened with a quote never closes before end of line/input.','Add the closing quote; escape inner quotes with \\".'],
  ['E002','lex','Invalid character','A character that cannot start any token was found.','Remove it or wrap text in quotes / a comment.'],
  ['E003','lex','Invalid number literal','A numeric literal is malformed (e.g. two decimal points).','Write numbers like 42, 3.14, 1e6 or 0xFF.'],
  ['E004','lex','Unterminated block comment','A /* comment never reaches */.','Close the comment with */.'],
  ['E005','lex','Invalid escape sequence','An unknown \\x escape inside a string.','Use \\n \\t \\r \\\\ \\" or \\uXXXX.'],
  ['E101','parse','Expected expression','An operator or keyword needs a value after it.','Supply a literal, name or ( expression ).'],
  ['E102','parse','Expected )','A parenthesised expression or call is missing its closing paren.','Balance the parentheses.'],
  ['E103','parse','Expected }','A block or object literal is missing its closing brace.','Balance the braces.'],
  ['E104','parse','Expected ]','An array literal or index is missing its closing bracket.','Balance the brackets.'],
  ['E105','parse','Expected identifier','A declaration needs a name here.','Use a name like total, i, userName.'],
  ['E106','parse','Unexpected token','This token cannot appear here.','Check for a missing operator, comma or semicolon before it.'],
  ['E107','parse','Expected = in declaration','let/const declarations with an initializer need =.','Write let x = value;'],
  ['E108','parse','Invalid assignment target','Only names, indexes and members can be assigned to.','Assign to a variable, a[i] or obj.key.'],
  ['E109','parse','return outside function','return is only allowed inside a fn body.','Move it into a function or use print.'],
  ['E110','parse','break/continue outside loop','break and continue need an enclosing loop.','Wrap the code in while/for, or remove it.'],
  ['E111','parse','Expected : in ternary/object','A ? needs its :, an object key needs its :.','Write cond ? a : b or {key: value}.'],
  ['E112','parse','Duplicate parameter','A function lists the same parameter twice.','Rename one of the parameters.'],
  ['E113','parse','Expected ( after keyword','if/while/for/fn need a parenthesised header.','Write if (cond) { ... }.'],
  ['E114','parse','Missing function body','A fn declaration needs a { ... } body.','Add the body block.'],
  ['E201','runtime','Undefined variable','A name was read before any declaration assigned it.','Declare it with let first; check spelling.'],
  ['E202','runtime','Assignment to const','const bindings cannot be reassigned.','Use let if the value must change.'],
  ['E203','runtime','Not callable','A value that is not a function was called.','Check the value is a fn before calling it.'],
  ['E204','runtime','Arity mismatch','A function was called with the wrong number of arguments.','Match the parameter count in the declaration.'],
  ['E205','runtime','Division by zero','/ or % with a zero divisor.','Guard the divisor: if (d != 0) { ... }.'],
  ['E206','runtime','Index out of range','An array/string index is outside the valid range.','Check len(a) before indexing.'],
  ['E207','runtime','Type error in operation','An operator received a value of the wrong type.','Convert with num()/str() or fix the value.'],
  ['E208','runtime','Step limit exceeded','The program ran too many steps (probable infinite loop).','Check loop conditions make progress.'],
  ['E209','runtime','Call depth exceeded','Recursion went too deep (missing base case?).','Add/verify the recursion base case.'],
  ['E210','runtime','Missing object key','An object has no such key (strict member access).','Check keys(obj) or use has(obj, key).'],
  ['E211','runtime','Cannot iterate value','for-in needs an array, string or object.','Wrap the value or convert it first.'],
  ['E212','runtime','Negative size','range/repeat received a negative count.','Clamp the count to >= 0.'],
  ['E301','compile','Unknown opcode','Bytecode contains an opcode the VM does not know.','Recompile from source; do not hand-edit bytecode.'],
  ['E302','compile','Stack underflow','Bytecode popped more values than it pushed.','This indicates a compiler bug; simplify the expression.'],
  ['E303','compile','Bad jump target','A jump lands outside the instruction stream.','Recompile; check loop structure.'],
  ['E401','wat','Not WAT-compilable','Only integer arithmetic functions compile to WAT.','Use numbers, + - * / %, comparisons, if/while, calls.'],
  ['E402','wat','WAT parse error','The WAT text could not be parsed back.','Use the emitter output unmodified.'],
  ['E403','wat','WebAssembly unavailable','This host has no WebAssembly engine.','Run in a modern browser or Node >= 8.'],
  ['E501','gc','Dangling reference','A heap object references a freed object id.','Keep a root reference alive.'],
  ['E502','gc','Heap exhausted','Allocation exceeded the simulated heap size.','Raise heap size or free unreachable objects.'],
  ['W001','lint','Unused variable','Declared but never read.','Remove it or prefix the name with _.'],
  ['W002','lint','Shadowed variable','An inner declaration hides an outer one.','Rename the inner variable.'],
  ['W003','lint','Unreachable code','Statements after return/break in the same block.','Delete the dead statements.'],
  ['W004','lint','Constant condition','An if/while condition is a literal.','Use the value directly or fix the condition.'],
  ['W005','lint','Possible infinite loop','while(true) with no break/return inside.','Add an exit condition.'],
  ['W006','lint','Magic number','A bare numeric literal in logic.','Name it with const for readability.'],
  ['W007','lint','Deep nesting','Blocks nested more than 4 levels.','Extract a helper function.'],
  ['W008','lint','Long function','Function body over 40 statements.','Split it into smaller functions.'],
  ['W009','lint','Type mismatch (inferred)','Inferred types suggest an operation will fail.','Convert explicitly with num()/str().'],
  ['W010','lint','Redeclaration','Same name declared twice in one scope.','Rename or reuse the first declaration.']
].map(function (r) {
  return { code: r[0], phase: r[1], title: r[2], explanation: r[3], fix: r[4] };
});
var ERROR_BY_CODE = {};
ERROR_CATALOG.forEach(function (e) { ERROR_BY_CODE[e.code] = e; });

function SingError(code, message, line, col) {
  var meta = ERROR_BY_CODE[code] || { title: 'Error', phase: 'runtime', fix: '' };
  var err = new Error(message || meta.title);
  err.name = 'SingError'; err.code = code; err.phase = meta.phase;
  err.line = line || 0; err.col = col || 0; err.fix = meta.fix; err.title = meta.title;
  err.isSingError = true;
  return err;
}
function describeError(err, source) {
  var lines = ['[' + (err.code || 'E???') + '] ' + (err.title || 'Error') + ': ' + err.message];
  if (err.line) lines.push('  at line ' + err.line + (err.col ? ', column ' + err.col : ''));
  if (source && err.line) {
    var src = source.split('\n')[err.line - 1];
    if (src !== undefined) {
      lines.push('  ' + src);
      if (err.col) lines.push('  ' + new Array(err.col).join(' ') + '^');
    }
  }
  if (err.fix) lines.push('  fix: ' + err.fix);
  return lines.join('\n');
}

/* ============================== lexer ============================== */
var KEYWORDS = {
  let: 1, const: 1, fn: 1, if: 1, else: 1, while: 1, for: 1, in: 1,
  return: 1, break: 1, continue: 1, true: 1, false: 1, null: 1,
  and: 1, or: 1, not: 1, print: 1
};
var TOKEN_KINDS = [
  ['number', 'Numeric literal (decimal, float, exponent, 0x hex, 0b binary)'],
  ['string', 'String literal with \\n \\t \\\\ \\" \\uXXXX escapes'],
  ['ident', 'Identifier: letters, digits, _ and $, not starting with a digit'],
  ['keyword', 'Reserved word: let const fn if else while for in return break continue true false null and or not print'],
  ['op', 'Operator: + - * / % ** == != < <= > >= && || ! = += -= *= /= %= ++ -- ? :'],
  ['punct', 'Punctuation: ( ) { } [ ] ; , .'],
  ['eof', 'End of input sentinel']
];

function lex(source) {
  if (typeof source !== 'string') throw SingError('E207', 'source must be a string');
  var tokens = [], i = 0, line = 1, col = 1, n = source.length;
  function err(code, msg) { throw SingError(code, msg, line, col); }
  function adv(k) {
    for (var j = 0; j < (k || 1); j++) {
      if (source[i] === '\n') { line++; col = 1; } else col++;
      i++;
    }
  }
  function push(kind, value, sl, sc, start) {
    tokens.push({ kind: kind, value: value, line: sl, col: sc, start: start, end: i });
  }
  while (i < n) {
    var c = source[i], sl = line, sc = col, start = i;
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { adv(); continue; }
    if (c === '/' && source[i + 1] === '/') { while (i < n && source[i] !== '\n') adv(); continue; }
    if (c === '/' && source[i + 1] === '*') {
      adv(2); var closed = false;
      while (i < n) {
        if (source[i] === '*' && source[i + 1] === '/') { adv(2); closed = true; break; }
        adv();
      }
      if (!closed) err('E004', 'unterminated block comment');
      continue;
    }
    if (c === '#' && (i === 0 || source[i - 1] === '\n')) { // shebang / hash comment line
      while (i < n && source[i] !== '\n') adv(); continue;
    }
    // numbers
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] || ''))) {
      var text = '';
      if (c === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
        text += source[i] + source[i + 1]; adv(2);
        if (!/[0-9a-fA-F]/.test(source[i] || '')) err('E003', 'hex literal needs digits after 0x');
        while (i < n && /[0-9a-fA-F_]/.test(source[i])) { text += source[i]; adv(); }
        push('number', parseInt(text.replace(/_/g, ''), 16), sl, sc, start); continue;
      }
      if (c === '0' && (source[i + 1] === 'b' || source[i + 1] === 'B')) {
        adv(2); var bin = '';
        if (!/[01]/.test(source[i] || '')) err('E003', 'binary literal needs digits after 0b');
        while (i < n && /[01_]/.test(source[i])) { bin += source[i]; adv(); }
        push('number', parseInt(bin.replace(/_/g, ''), 2), sl, sc, start); continue;
      }
      var dots = 0;
      while (i < n && /[0-9._]/.test(source[i])) {
        if (source[i] === '.') { dots++; if (dots > 1) err('E003', 'number literal has more than one decimal point'); }
        text += source[i]; adv();
      }
      if (i < n && (source[i] === 'e' || source[i] === 'E')) {
        text += source[i]; adv();
        if (source[i] === '+' || source[i] === '-') { text += source[i]; adv(); }
        if (!/[0-9]/.test(source[i] || '')) err('E003', 'exponent needs digits');
        while (i < n && /[0-9]/.test(source[i])) { text += source[i]; adv(); }
      }
      if (i < n && /[A-Za-z_$]/.test(source[i])) err('E003', 'number directly followed by a letter');
      var val = parseFloat(text.replace(/_/g, ''));
      if (isNaN(val)) err('E003', 'invalid number literal "' + text + '"');
      push('number', val, sl, sc, start); continue;
    }
    // strings
    if (c === '"' || c === "'" || c === '`') {
      var quote = c; adv(); var out = '', done = false;
      while (i < n) {
        var ch = source[i];
        if (ch === quote) { adv(); done = true; break; }
        if (ch === '\n' && quote !== '`') err('E001', 'unterminated string literal');
        if (ch === '\\') {
          var e = source[i + 1];
          if (e === undefined) err('E001', 'unterminated string literal');
          var map = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'", '`': '`', '0': '\0' };
          if (e === 'u') {
            var hex = source.substr(i + 2, 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) err('E005', 'invalid \\u escape');
            out += String.fromCharCode(parseInt(hex, 16)); adv(6); continue;
          }
          if (!(e in map)) err('E005', 'invalid escape sequence \\' + e);
          out += map[e]; adv(2); continue;
        }
        out += ch; adv();
      }
      if (!done) err('E001', 'unterminated string literal');
      push('string', out, sl, sc, start); continue;
    }
    // identifiers / keywords (Unicode letters allowed)
    if (/[A-Za-z_$]/.test(c) || c.charCodeAt(0) > 127) {
      var name = '';
      while (i < n && (/[A-Za-z0-9_$]/.test(source[i]) || source[i].charCodeAt(0) > 127)) {
        name += source[i]; adv();
      }
      push(KEYWORDS[name] ? 'keyword' : 'ident', name, sl, sc, start); continue;
    }
    // operators, longest first
    var three = source.substr(i, 3), two = source.substr(i, 2);
    if (three === '**=') { adv(3); push('op', '**=', sl, sc, start); continue; }
    if (['**', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '++', '--', '=>'].indexOf(two) >= 0) {
      adv(2); push('op', two, sl, sc, start); continue;
    }
    if ('+-*/%<>=!?:'.indexOf(c) >= 0) { adv(); push('op', c, sl, sc, start); continue; }
    if ('(){}[];,.' .indexOf(c) >= 0) { adv(); push('punct', c, sl, sc, start); continue; }
    err('E002', 'invalid character ' + JSON.stringify(c));
  }
  tokens.push({ kind: 'eof', value: '<eof>', line: line, col: col, start: n, end: n });
  return tokens;
}
function tokenTable(source) {
  return lex(source).map(function (t) {
    return { kind: t.kind, value: t.value, line: t.line, col: t.col };
  });
}

/* ============================== parser (Pratt) ============================== */
var PRECEDENCE = {
  '||': 2, 'or': 2, '&&': 3, 'and': 3,
  '==': 4, '!=': 4,
  '<': 5, '<=': 5, '>': 5, '>=': 5,
  '+': 6, '-': 6,
  '*': 7, '/': 7, '%': 7,
  '**': 8
};
function parse(source) {
  var tokens = lex(source), pos = 0, fnDepth = 0, loopDepth = 0;
  function peek(k) { return tokens[Math.min(pos + (k || 0), tokens.length - 1)]; }
  function next() { return tokens[pos++]; }
  function at(v) { var t = peek(); return t.value === v && (t.kind === 'op' || t.kind === 'punct' || t.kind === 'keyword'); }
  function atKind(k) { return peek().kind === k; }
  function eat(v) { if (at(v)) { pos++; return true; } return false; }
  function err(code, msg, tok) {
    var t = tok || peek();
    throw SingError(code, msg, t.line, t.col);
  }
  function expect(v, code) {
    if (!at(v)) err(code || 'E106', 'expected "' + v + '" but found "' + peek().value + '"');
    return next();
  }
  function expectIdent(what) {
    if (!atKind('ident')) err('E105', 'expected identifier' + (what ? ' for ' + what : '') + ' but found "' + peek().value + '"');
    return next();
  }
  function semi() { while (eat(';')) {} }

  function parseProgram() {
    var body = [];
    semi();
    while (!atKind('eof')) { body.push(parseStatement()); semi(); }
    return { type: 'Program', body: body, line: 1 };
  }
  function parseBlock() {
    var open = expect('{', 'E106'), body = [];
    semi();
    while (!at('}') && !atKind('eof')) { body.push(parseStatement()); semi(); }
    expect('}', 'E103');
    return { type: 'Block', body: body, line: open.line };
  }
  function parseParams() {
    expect('(', 'E113');
    var params = [], seen = {};
    if (!at(')')) {
      for (;;) {
        var p = expectIdent('parameter');
        if (seen[p.value]) err('E112', 'duplicate parameter "' + p.value + '"', p);
        seen[p.value] = 1; params.push(p.value);
        if (!eat(',')) break;
      }
    }
    expect(')', 'E102');
    return params;
  }
  function parseFnBody() {
    if (!at('{')) err('E114', 'function needs a { ... } body');
    fnDepth++; var savedLoop = loopDepth; loopDepth = 0;
    var body = parseBlock();
    loopDepth = savedLoop; fnDepth--;
    return body.body;
  }
  function parseStatement() {
    var t = peek();
    if (at('{')) return parseBlock();
    if (at('let') || at('const')) {
      var kind = next().value, nameTok = expectIdent(kind + ' declaration'), init = null;
      if (eat('=')) init = parseExpression();
      else if (kind === 'const') err('E107', 'const declaration needs = value', nameTok);
      else if (!at(';') && !at('}') && !atKind('eof') && peek().line === nameTok.line && !at(')'))
        err('E107', 'expected = after ' + kind + ' ' + nameTok.value);
      return { type: 'Let', kind: kind, name: nameTok.value, init: init, line: t.line };
    }
    if (at('fn') && peek(1).kind === 'ident') {
      next(); var nm = expectIdent('function name');
      var params = parseParams(), body = parseFnBody();
      return { type: 'FnDecl', name: nm.value, params: params, body: body, line: t.line };
    }
    if (at('if')) {
      next(); expect('(', 'E113'); var test = parseExpression(); expect(')', 'E102');
      var cons = parseStatement(), alt = null;
      if (eat('else')) alt = parseStatement();
      return { type: 'If', test: test, cons: cons, alt: alt, line: t.line };
    }
    if (at('while')) {
      next(); expect('(', 'E113'); var wt = parseExpression(); expect(')', 'E102');
      loopDepth++; var wb = parseStatement(); loopDepth--;
      return { type: 'While', test: wt, body: wb, line: t.line };
    }
    if (at('for')) {
      next(); expect('(', 'E113');
      // for (let x in expr) / for (x in expr)
      var save = pos, isIn = false, inName = null, inKind = 'let';
      if (at('let') || at('const')) { inKind = next().value; if (atKind('ident')) { inName = next().value; isIn = at('in'); } }
      else if (atKind('ident') && peek(1).value === 'in') { inName = next().value; isIn = true; }
      if (isIn) {
        expect('in'); var iter = parseExpression(); expect(')', 'E102');
        loopDepth++; var fb = parseStatement(); loopDepth--;
        return { type: 'ForIn', kind: inKind, name: inName, iter: iter, body: fb, line: t.line };
      }
      pos = save;
      var init = null;
      if (!at(';')) init = (at('let') || at('const')) ? parseStatement() : { type: 'ExprStmt', expr: parseExpression(), line: t.line };
      expect(';', 'E106');
      var ftest = at(';') ? null : parseExpression();
      expect(';', 'E106');
      var update = at(')') ? null : parseExpression();
      expect(')', 'E102');
      loopDepth++; var body2 = parseStatement(); loopDepth--;
      return { type: 'For', init: init, test: ftest, update: update, body: body2, line: t.line };
    }
    if (at('return')) {
      next();
      if (fnDepth === 0) err('E109', 'return outside function', t);
      var rv = (at(';') || at('}') || atKind('eof')) ? null : parseExpression();
      return { type: 'Return', value: rv, line: t.line };
    }
    if (at('break') || at('continue')) {
      var kw = next().value;
      if (loopDepth === 0) err('E110', kw + ' outside loop', t);
      return { type: kw === 'break' ? 'Break' : 'Continue', line: t.line };
    }
    if (at('print') && peek(1).value === '(') {
      // print(...) as a statement is just a call to the builtin
      var call = parseExpression();
      return { type: 'ExprStmt', expr: call, line: t.line };
    }
    var expr = parseExpression();
    return { type: 'ExprStmt', expr: expr, line: t.line };
  }

  function parseExpression() { return parseAssign(); }
  function parseAssign() {
    var left = parseTernary(), t = peek();
    if (['=', '+=', '-=', '*=', '/=', '%=', '**='].indexOf(t.value) >= 0 && t.kind === 'op') {
      next();
      if (['Ident', 'Index', 'Member'].indexOf(left.type) < 0)
        err('E108', 'invalid assignment target', t);
      var value = parseAssign();
      return { type: 'Assign', op: t.value, target: left, value: value, line: t.line };
    }
    return left;
  }
  function parseTernary() {
    var cond = parseBinary(2);
    if (eat('?')) {
      var then = parseAssign();
      expect(':', 'E111');
      var els = parseAssign();
      return { type: 'Cond', test: cond, then: then, els: els, line: cond.line };
    }
    return cond;
  }
  function parseBinary(minPrec) {
    var left = parseUnary();
    for (;;) {
      var t = peek(), op = t.value;
      if (op === 'and') op = '&&'; if (op === 'or') op = '||';
      var prec = PRECEDENCE[op];
      if (!prec || prec < minPrec) break;
      if (t.kind !== 'op' && t.kind !== 'keyword') break;
      next();
      var right = parseBinary(op === '**' ? prec : prec + 1); // ** right-assoc
      var nodeType = (op === '&&' || op === '||') ? 'Logical' : 'Binary';
      left = { type: nodeType, op: op, left: left, right: right, line: t.line };
    }
    return left;
  }
  function parseUnary() {
    var t = peek();
    if (at('-') || at('+') || at('!') || at('not')) {
      next();
      return { type: 'Unary', op: t.value === 'not' ? '!' : t.value, arg: parseUnary(), line: t.line };
    }
    if (at('++') || at('--')) {
      next(); var arg = parseUnary();
      if (arg.type !== 'Ident') err('E108', '++/-- need a variable', t);
      return { type: 'Prefix', op: t.value, arg: arg, line: t.line };
    }
    return parsePostfix();
  }
  function parsePostfix() {
    var expr = parsePrimary();
    for (;;) {
      var t = peek();
      if (eat('(')) {
        var args = [];
        if (!at(')')) {
          for (;;) { args.push(parseAssign()); if (!eat(',')) break; }
        }
        expect(')', 'E102');
        expr = { type: 'Call', callee: expr, args: args, line: t.line };
      } else if (eat('[')) {
        var idx = parseExpression(); expect(']', 'E104');
        expr = { type: 'Index', object: expr, index: idx, line: t.line };
      } else if (eat('.')) {
        var prop = peek();
        if (prop.kind !== 'ident' && prop.kind !== 'keyword') err('E105', 'expected property name after .');
        next();
        expr = { type: 'Member', object: expr, prop: prop.value, line: t.line };
      } else if (at('++') || at('--')) {
        next();
        if (expr.type !== 'Ident') err('E108', '++/-- need a variable', t);
        expr = { type: 'Postfix', op: t.value, arg: expr, line: t.line };
      } else break;
    }
    return expr;
  }
  function parsePrimary() {
    var t = peek();
    if (t.kind === 'number') { next(); return { type: 'Num', value: t.value, line: t.line }; }
    if (t.kind === 'string') { next(); return { type: 'Str', value: t.value, line: t.line }; }
    if (at('true') || at('false')) { next(); return { type: 'Bool', value: t.value === 'true', line: t.line }; }
    if (at('null')) { next(); return { type: 'Null', value: null, line: t.line }; }
    if (at('fn')) {
      next();
      var nm = atKind('ident') ? next().value : null;
      var params = parseParams(), body = parseFnBody();
      return { type: 'FnExpr', name: nm, params: params, body: body, line: t.line };
    }
    if (at('print') || atKind('ident')) { next(); return { type: 'Ident', name: t.value, line: t.line }; }
    if (eat('(')) {
      // arrow function? (a, b) => expr  — lookahead already consumed '(';
      // try simple param list reparse
      var save = pos, params2 = [], isArrow = false;
      if (at(')')) { /* could be () => */ }
      var ok = true;
      if (!at(')')) {
        for (;;) {
          if (!atKind('ident')) { ok = false; break; }
          params2.push(next().value);
          if (!eat(',')) break;
        }
      }
      if (ok && at(')') && peek(1).value === '=>') {
        next(); next(); isArrow = true;
        fnDepth++;
        var abody;
        if (at('{')) abody = parseFnBodyRest();
        else abody = [{ type: 'Return', value: parseAssign(), line: t.line }];
        fnDepth--;
        return { type: 'FnExpr', name: null, params: params2, body: abody, line: t.line };
      }
      pos = save;
      var inner = parseExpression();
      expect(')', 'E102');
      return inner;
    }
    if (eat('[')) {
      var elems = [];
      if (!at(']')) {
        for (;;) { elems.push(parseAssign()); if (!eat(',')) break; if (at(']')) break; }
      }
      expect(']', 'E104');
      return { type: 'ArrayLit', elems: elems, line: t.line };
    }
    if (eat('{')) {
      var props = [];
      if (!at('}')) {
        for (;;) {
          var k = peek();
          if (k.kind !== 'ident' && k.kind !== 'string' && k.kind !== 'keyword')
            err('E105', 'expected object key');
          next();
          expect(':', 'E111');
          props.push({ key: String(k.value), value: parseAssign() });
          if (!eat(',')) break;
          if (at('}')) break;
        }
      }
      expect('}', 'E103');
      return { type: 'ObjLit', props: props, line: t.line };
    }
    err('E101', 'expected expression but found "' + t.value + '"', t);
  }
  function parseFnBodyRest() { // current token is '{', fnDepth already bumped
    var savedLoop = loopDepth; loopDepth = 0;
    var b = parseBlock(); loopDepth = savedLoop;
    return b.body;
  }
  return parseProgram();
}

/* AST utilities: walk, count, tree-print, source pretty-print */
function walk(node, fn, parent) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach(function (x) { walk(x, fn, parent); }); return; }
  if (node.type) fn(node, parent);
  Object.keys(node).forEach(function (k) {
    if (k === 'line') return;
    var v = node[k];
    if (v && typeof v === 'object') walk(v, fn, node);
  });
}
function astStats(ast) {
  var counts = {}, total = 0, maxDepth = 0;
  (function rec(node, depth) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(function (x) { rec(x, depth); }); return; }
    if (node.type) {
      counts[node.type] = (counts[node.type] || 0) + 1; total++;
      if (depth > maxDepth) maxDepth = depth;
      depth++;
    }
    Object.keys(node).forEach(function (k) { if (k !== 'line') rec(node[k], depth); });
  })(ast, 0);
  return { nodes: total, maxDepth: maxDepth, byType: counts };
}
function astTree(node, indent) {
  indent = indent || '';
  if (!node || typeof node !== 'object') return '';
  var label = node.type;
  if (node.type === 'Num' || node.type === 'Str' || node.type === 'Bool') label += ' ' + JSON.stringify(node.value);
  if (node.name) label += ' ' + node.name;
  if (node.op) label += ' ' + node.op;
  if (node.prop) label += ' .' + node.prop;
  if (node.params) label += ' (' + node.params.join(', ') + ')';
  var out = [indent + label + (node.line ? '  @' + node.line : '')];
  var kids = [];
  ['init','test','cons','alt','body','iter','update','value','expr','left','right',
   'arg','callee','object','index','target','then','els'].forEach(function (k) {
    if (node[k] && typeof node[k] === 'object') kids.push([k, node[k]]);
  });
  if (node.args) node.args.forEach(function (a, i) { kids.push(['arg' + i, a]); });
  if (node.elems) node.elems.forEach(function (a, i) { kids.push(['[' + i + ']', a]); });
  if (node.props) node.props.forEach(function (p) { kids.push([p.key, p.value]); });
  kids.forEach(function (pair) {
    var child = pair[1];
    if (Array.isArray(child)) {
      out.push(indent + '  ' + pair[0] + ':');
      child.forEach(function (c) { out.push(astTree(c, indent + '    ')); });
    } else {
      var sub = astTree(child, indent + '  ');
      out.push(sub.replace(indent + '  ', indent + '  ' + pair[0] + ': '));
    }
  });
  return out.join('\n');
}
var BIN_PREC = { '||': 2, '&&': 3, '==': 4, '!=': 4, '<': 5, '<=': 5, '>': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7, '**': 8 };
function printExpr(e, parentPrec) {
  parentPrec = parentPrec || 0;
  switch (e.type) {
    case 'Num': return String(e.value);
    case 'Str': return JSON.stringify(e.value);
    case 'Bool': return e.value ? 'true' : 'false';
    case 'Null': return 'null';
    case 'Ident': return e.name;
    case 'ArrayLit': return '[' + e.elems.map(function (x) { return printExpr(x); }).join(', ') + ']';
    case 'ObjLit': return '{' + e.props.map(function (p) { return p.key + ': ' + printExpr(p.value); }).join(', ') + '}';
    case 'Unary': return e.op + printExpr(e.arg, 9);
    case 'Prefix': return e.op + e.arg.name;
    case 'Postfix': return e.arg.name + e.op;
    case 'Binary': case 'Logical': {
      var p = BIN_PREC[e.op];
      var s = printExpr(e.left, p) + ' ' + e.op + ' ' + printExpr(e.right, e.op === '**' ? p - 1 : p + 1);
      return p < parentPrec ? '(' + s + ')' : s;
    }
    case 'Cond': {
      var cs = printExpr(e.test, 2) + ' ? ' + printExpr(e.then) + ' : ' + printExpr(e.els);
      return parentPrec > 1 ? '(' + cs + ')' : cs;
    }
    case 'Call': return printExpr(e.callee, 10) + '(' + e.args.map(function (a) { return printExpr(a); }).join(', ') + ')';
    case 'Index': return printExpr(e.object, 10) + '[' + printExpr(e.index) + ']';
    case 'Member': return printExpr(e.object, 10) + '.' + e.prop;
    case 'Assign': return printExpr(e.target) + ' ' + e.op + ' ' + printExpr(e.value);
    case 'FnExpr': return 'fn(' + e.params.join(', ') + ') { ' + e.body.map(function (s) { return printStmt(s, ''); }).join(' ') + ' }';
    default: return '<' + e.type + '>';
  }
}
function printStmt(s, ind) {
  ind = ind || '';
  switch (s.type) {
    case 'Program': return s.body.map(function (x) { return printStmt(x, ind); }).join('\n');
    case 'Block': return ind + '{\n' + s.body.map(function (x) { return printStmt(x, ind + '  '); }).join('\n') + '\n' + ind + '}';
    case 'Let': return ind + s.kind + ' ' + s.name + (s.init ? ' = ' + printExpr(s.init) : '') + ';';
    case 'FnDecl': return ind + 'fn ' + s.name + '(' + s.params.join(', ') + ') {\n' +
      s.body.map(function (x) { return printStmt(x, ind + '  '); }).join('\n') + '\n' + ind + '}';
    case 'If': {
      var out = ind + 'if (' + printExpr(s.test) + ') ' + blockOrStmt(s.cons, ind);
      if (s.alt) out += '\n' + ind + 'else ' + blockOrStmt(s.alt, ind);
      return out;
    }
    case 'While': return ind + 'while (' + printExpr(s.test) + ') ' + blockOrStmt(s.body, ind);
    case 'For': return ind + 'for (' + (s.init ? printStmt(s.init, '').replace(/;$/, '') : '') + '; ' +
      (s.test ? printExpr(s.test) : '') + '; ' + (s.update ? printExpr(s.update) : '') + ') ' + blockOrStmt(s.body, ind);
    case 'ForIn': return ind + 'for (' + s.kind + ' ' + s.name + ' in ' + printExpr(s.iter) + ') ' + blockOrStmt(s.body, ind);
    case 'Return': return ind + 'return' + (s.value ? ' ' + printExpr(s.value) : '') + ';';
    case 'Break': return ind + 'break;';
    case 'Continue': return ind + 'continue;';
    case 'ExprStmt': return ind + printExpr(s.expr) + ';';
    default: return ind + '<' + s.type + '>';
  }
}
function blockOrStmt(s, ind) {
  if (s.type === 'Block')
    return '{\n' + s.body.map(function (x) { return printStmt(x, ind + '  '); }).join('\n') + '\n' + ind + '}';
  return '\n' + printStmt(s, ind + '  ');
}
function format(source) { return printStmt(parse(source), '') + '\n'; }

/* ============================== environments ============================== */
function Env(parent) { this.vars = Object.create(null); this.consts = Object.create(null); this.parent = parent || null; }
Env.prototype.declare = function (name, value, isConst, line) {
  this.vars[name] = value;
  if (!this.ownDeclared) this.ownDeclared = Object.create(null);
  this.ownDeclared[name] = 1;
  if (isConst) this.consts[name] = 1; else delete this.consts[name];
};
Env.prototype.lookupEnv = function (name) {
  for (var e = this; e; e = e.parent) if (name in e.vars) return e;
  return null;
};
Env.prototype.get = function (name, line) {
  var e = this.lookupEnv(name);
  if (!e) throw SingError('E201', 'undefined variable "' + name + '"', line);
  return e.vars[name];
};
Env.prototype.set = function (name, value, line) {
  var e = this.lookupEnv(name);
  if (!e) throw SingError('E201', 'assignment to undefined variable "' + name + '" (declare with let first)', line);
  if (e.consts[name]) throw SingError('E202', 'cannot assign to const "' + name + '"', line);
  e.vars[name] = value; return value;
};
Env.prototype.snapshot = function () {
  var out = {}, chain = [];
  for (var e = this; e; e = e.parent) chain.unshift(e);
  chain.forEach(function (env) {
    Object.keys(env.vars).forEach(function (k) { out[k] = env.vars[k]; });
  });
  return out;
};

/* ============================== stdlib ============================== */
/* Each entry: fn(ctx, args, line), arity [min,max], category, desc, example.
   ctx = {output:[], rng, heap} so print/rand stay deterministic. */
function needNum(v, fname, line) {
  if (typeof v !== 'number') throw SingError('E207', fname + ' expects a number, got ' + typeName(v), line);
  return v;
}
function needStr(v, fname, line) {
  if (typeof v !== 'string') throw SingError('E207', fname + ' expects a string, got ' + typeName(v), line);
  return v;
}
function needArr(v, fname, line) {
  if (!Array.isArray(v)) throw SingError('E207', fname + ' expects an array, got ' + typeName(v), line);
  return v;
}
var STDLIB = {};
function defStd(name, cat, arity, desc, example, fn) {
  STDLIB[name] = { name: name, category: cat, arity: arity, desc: desc, example: example, fn: fn };
}
defStd('print','io',[0,99],'Print values space-separated, one line.','print("hi", 42)',function(ctx,args){
  ctx.output.push(args.map(fmtVal).join(' ')); return null; });
defStd('len','core',[1,1],'Length of string/array, key count of object.','len([1,2,3])',function(ctx,args,line){
  var v=args[0]; if(typeof v==='string'||Array.isArray(v))return v.length;
  if(v&&typeof v==='object')return Object.keys(v).length;
  throw SingError('E207','len() needs string/array/object, got '+typeName(v),line); });
defStd('type','core',[1,1],'Type name of a value.','type(3.5)',function(ctx,args){ return typeName(args[0]); });
defStd('str','core',[1,1],'Convert any value to its display string.','str(42)',function(ctx,args){ return fmtVal(args[0]); });
defStd('num','core',[1,1],'Convert string/bool to number.','num("3.5")',function(ctx,args,line){
  var v=args[0]; if(typeof v==='number')return v; if(typeof v==='boolean')return v?1:0;
  var n=parseFloat(v); if(isNaN(n))throw SingError('E207','num() cannot parse '+JSON.stringify(v),line); return n; });
defStd('int','core',[1,1],'Truncate toward zero to an integer.','int(3.9)',function(ctx,args,line){ return Math.trunc(needNum(args[0],'int',line)); });
defStd('bool','core',[1,1],'Truthiness conversion.','bool(0)',function(ctx,args){ return !!args[0]; });
defStd('abs','math',[1,1],'Absolute value.','abs(-7)',function(ctx,a,l){ return Math.abs(needNum(a[0],'abs',l)); });
defStd('sqrt','math',[1,1],'Square root.','sqrt(144)',function(ctx,a,l){ var v=needNum(a[0],'sqrt',l);
  if(v<0)throw SingError('E207','sqrt of negative number',l); return Math.sqrt(v); });
defStd('floor','math',[1,1],'Round down.','floor(3.9)',function(ctx,a,l){ return Math.floor(needNum(a[0],'floor',l)); });
defStd('ceil','math',[1,1],'Round up.','ceil(3.1)',function(ctx,a,l){ return Math.ceil(needNum(a[0],'ceil',l)); });
defStd('round','math',[1,2],'Round to nearest (optional decimal places).','round(3.14159, 2)',function(ctx,a,l){
  var p=a.length>1?needNum(a[1],'round',l):0, f=Math.pow(10,p);
  return Math.round(needNum(a[0],'round',l)*f)/f; });
defStd('min','math',[1,99],'Smallest argument (or of one array).','min(3,1,4)',function(ctx,a,l){
  var xs=(a.length===1&&Array.isArray(a[0]))?a[0]:a;
  if(!xs.length)throw SingError('E207','min() of empty array',l);
  return Math.min.apply(null,xs.map(function(x){return needNum(x,'min',l);})); });
defStd('max','math',[1,99],'Largest argument (or of one array).','max(3,1,4)',function(ctx,a,l){
  var xs=(a.length===1&&Array.isArray(a[0]))?a[0]:a;
  if(!xs.length)throw SingError('E207','max() of empty array',l);
  return Math.max.apply(null,xs.map(function(x){return needNum(x,'max',l);})); });
defStd('pow','math',[2,2],'a raised to power b.','pow(2,10)',function(ctx,a,l){ return Math.pow(needNum(a[0],'pow',l),needNum(a[1],'pow',l)); });
defStd('sin','math',[1,1],'Sine (radians).','sin(0)',function(ctx,a,l){ return Math.sin(needNum(a[0],'sin',l)); });
defStd('cos','math',[1,1],'Cosine (radians).','cos(0)',function(ctx,a,l){ return Math.cos(needNum(a[0],'cos',l)); });
defStd('tan','math',[1,1],'Tangent (radians).','tan(0)',function(ctx,a,l){ return Math.tan(needNum(a[0],'tan',l)); });
defStd('log','math',[1,2],'Natural log, or log base b.','log(100, 10)',function(ctx,a,l){
  var v=needNum(a[0],'log',l); if(v<=0)throw SingError('E207','log of non-positive',l);
  return a.length>1?Math.log(v)/Math.log(needNum(a[1],'log',l)):Math.log(v); });
defStd('exp','math',[1,1],'e raised to x.','exp(1)',function(ctx,a,l){ return Math.exp(needNum(a[0],'exp',l)); });
defStd('gcd','math',[2,2],'Greatest common divisor.','gcd(48,36)',function(ctx,a,l){
  var x=Math.abs(Math.trunc(needNum(a[0],'gcd',l))),y=Math.abs(Math.trunc(needNum(a[1],'gcd',l)));
  while(y){var t=x%y;x=y;y=t;} return x; });
defStd('lcm','math',[2,2],'Least common multiple.','lcm(4,6)',function(ctx,a,l){
  var x=Math.abs(Math.trunc(needNum(a[0],'lcm',l))),y=Math.abs(Math.trunc(needNum(a[1],'lcm',l)));
  if(!x||!y)return 0; var g=x,h=y; while(h){var t=g%h;g=h;h=t;} return x/g*y; });
defStd('clamp','math',[3,3],'Clamp x into [lo,hi].','clamp(15,0,10)',function(ctx,a,l){
  return clamp(needNum(a[0],'clamp',l),needNum(a[1],'clamp',l),needNum(a[2],'clamp',l)); });
defStd('sign','math',[1,1],'-1, 0 or 1.','sign(-9)',function(ctx,a,l){ return Math.sign(needNum(a[0],'sign',l)); });
defStd('hypot','math',[2,2],'sqrt(a^2+b^2).','hypot(3,4)',function(ctx,a,l){
  return Math.hypot(needNum(a[0],'hypot',l),needNum(a[1],'hypot',l)); });
defStd('rand','math',[0,2],'Deterministic seeded random: rand(), rand(n), rand(lo,hi) integers.','rand(1,6)',function(ctx,a,l){
  if(!ctx.rng)ctx.rng=makeRng(ctx.seed||12345);
  if(a.length===0)return ctx.rng();
  if(a.length===1)return Math.floor(ctx.rng()*needNum(a[0],'rand',l));
  var lo=needNum(a[0],'rand',l),hi=needNum(a[1],'rand',l);
  return lo+Math.floor(ctx.rng()*(hi-lo+1)); });
defStd('seed','math',[1,1],'Reseed the deterministic RNG.','seed(42)',function(ctx,a,l){
  ctx.rng=makeRng(needNum(a[0],'seed',l)); return null; });
defStd('push','array',[2,2],'Append to array (mutates), returns new length.','push(a, 4)',function(ctx,a,l){
  var arr=needArr(a[0],'push',l); arr.push(a[1]); return arr.length; });
defStd('pop','array',[1,1],'Remove and return last element.','pop(a)',function(ctx,a,l){
  var arr=needArr(a[0],'pop',l); if(!arr.length)throw SingError('E206','pop from empty array',l); return arr.pop(); });
defStd('shift','array',[1,1],'Remove and return first element.','shift(a)',function(ctx,a,l){
  var arr=needArr(a[0],'shift',l); if(!arr.length)throw SingError('E206','shift from empty array',l); return arr.shift(); });
defStd('unshift','array',[2,2],'Prepend to array, returns new length.','unshift(a, 0)',function(ctx,a,l){
  var arr=needArr(a[0],'unshift',l); arr.unshift(a[1]); return arr.length; });
defStd('slice','array',[2,3],'Sub-array/substring [start,end).','slice([1,2,3,4],1,3)',function(ctx,a,l){
  var v=a[0]; if(typeof v!=='string'&&!Array.isArray(v))throw SingError('E207','slice needs array/string',l);
  return v.slice(needNum(a[1],'slice',l), a.length>2?needNum(a[2],'slice',l):undefined); });
defStd('concat','array',[2,2],'Concatenate two arrays (new array) or strings.','concat([1],[2])',function(ctx,a,l){
  if(Array.isArray(a[0])&&Array.isArray(a[1]))return a[0].concat(a[1]);
  if(typeof a[0]==='string'&&typeof a[1]==='string')return a[0]+a[1];
  throw SingError('E207','concat needs two arrays or two strings',l); });
defStd('reverse','array',[1,1],'Reversed copy of array/string.','reverse([1,2,3])',function(ctx,a,l){
  if(Array.isArray(a[0]))return a[0].slice().reverse();
  if(typeof a[0]==='string')return a[0].split('').reverse().join('');
  throw SingError('E207','reverse needs array/string',l); });
defStd('sort','array',[1,2],'Sorted copy; optional comparator fn(a,b).','sort([3,1,2])',function(ctx,a,l){
  var arr=needArr(a[0],'sort',l).slice();
  if(a.length>1){ var cmp=a[1]; arr.sort(function(x,y){ return ctx.callValue(cmp,[x,y],l); }); }
  else arr.sort(function(x,y){ return (typeof x==='number'&&typeof y==='number')?x-y:String(x)<String(y)?-1:String(x)>String(y)?1:0; });
  return arr; });
defStd('range','array',[1,3],'range(n), range(lo,hi), range(lo,hi,step).','range(1,6)',function(ctx,a,l){
  var lo=0,hi,step=1;
  if(a.length===1)hi=needNum(a[0],'range',l);
  else{lo=needNum(a[0],'range',l);hi=needNum(a[1],'range',l);if(a.length>2)step=needNum(a[2],'range',l);}
  if(step===0)throw SingError('E207','range step cannot be 0',l);
  var out=[],guard=0;
  for(var x=lo; step>0?x<hi:x>hi; x+=step){ out.push(x); if(++guard>1000000)throw SingError('E208','range too large',l); }
  return out; });
defStd('map','functional',[2,2],'Apply fn to each element.','map([1,2], fn(x){return x*2;})',function(ctx,a,l){
  return needArr(a[0],'map',l).map(function(x,i){ return ctx.callValue(a[1],[x,i],l); }); });
defStd('filter','functional',[2,2],'Keep elements where fn is truthy.','filter([1,2,3], fn(x){return x>1;})',function(ctx,a,l){
  return needArr(a[0],'filter',l).filter(function(x,i){ return truthy(ctx.callValue(a[1],[x,i],l)); }); });
defStd('reduce','functional',[3,3],'Fold array with fn(acc,x) from init.','reduce([1,2,3], fn(s,x){return s+x;}, 0)',function(ctx,a,l){
  return needArr(a[0],'reduce',l).reduce(function(acc,x,i){ return ctx.callValue(a[1],[acc,x,i],l); }, a[2]); });
defStd('each','functional',[2,2],'Call fn(x,i) for each element.','each([1,2], fn(x){print(x);})',function(ctx,a,l){
  needArr(a[0],'each',l).forEach(function(x,i){ ctx.callValue(a[1],[x,i],l); }); return null; });
defStd('sum','array',[1,1],'Sum of numeric array.','sum([1,2,3])',function(ctx,a,l){
  return needArr(a[0],'sum',l).reduce(function(s,x){ return s+needNum(x,'sum',l); },0); });
defStd('avg','array',[1,1],'Mean of numeric array.','avg([2,4,6])',function(ctx,a,l){
  var arr=needArr(a[0],'avg',l); if(!arr.length)throw SingError('E206','avg of empty array',l);
  return arr.reduce(function(s,x){ return s+needNum(x,'avg',l); },0)/arr.length; });
defStd('contains','array',[2,2],'Array contains value / string contains substring.','contains([1,2],2)',function(ctx,a,l){
  if(Array.isArray(a[0]))return a[0].some(function(x){return deepEqual(x,a[1]);});
  if(typeof a[0]==='string')return a[0].indexOf(needStr(a[1],'contains',l))>=0;
  throw SingError('E207','contains needs array/string',l); });
defStd('indexOf','array',[2,2],'First index of value or -1.','indexOf([5,6],6)',function(ctx,a,l){
  if(Array.isArray(a[0])){ for(var i=0;i<a[0].length;i++)if(deepEqual(a[0][i],a[1]))return i; return -1; }
  if(typeof a[0]==='string')return a[0].indexOf(needStr(a[1],'indexOf',l));
  throw SingError('E207','indexOf needs array/string',l); });
defStd('join','string',[2,2],'Join array with separator.','join(["a","b"],"-")',function(ctx,a,l){
  return needArr(a[0],'join',l).map(fmtVal).join(needStr(a[1],'join',l)); });
defStd('split','string',[2,2],'Split string by separator.','split("a,b",",")',function(ctx,a,l){
  return needStr(a[0],'split',l).split(needStr(a[1],'split',l)); });
defStd('upper','string',[1,1],'Uppercase.','upper("abc")',function(ctx,a,l){ return needStr(a[0],'upper',l).toUpperCase(); });
defStd('lower','string',[1,1],'Lowercase.','lower("ABC")',function(ctx,a,l){ return needStr(a[0],'lower',l).toLowerCase(); });
defStd('trim','string',[1,1],'Strip surrounding whitespace.','trim(" x ")',function(ctx,a,l){ return needStr(a[0],'trim',l).trim(); });
defStd('repeat','string',[2,2],'Repeat string n times.','repeat("ab",3)',function(ctx,a,l){
  var cnt=needNum(a[1],'repeat',l); if(cnt<0)throw SingError('E212','repeat count negative',l);
  return needStr(a[0],'repeat',l).repeat(Math.min(cnt,100000)); });
defStd('replace','string',[3,3],'Replace all occurrences.','replace("a-b","-","+")',function(ctx,a,l){
  return needStr(a[0],'replace',l).split(needStr(a[1],'replace',l)).join(needStr(a[2],'replace',l)); });
defStd('startsWith','string',[2,2],'String prefix test.','startsWith("abc","a")',function(ctx,a,l){
  return needStr(a[0],'startsWith',l).indexOf(needStr(a[1],'startsWith',l))===0; });
defStd('endsWith','string',[2,2],'String suffix test.','endsWith("abc","c")',function(ctx,a,l){
  var s=needStr(a[0],'endsWith',l),p=needStr(a[1],'endsWith',l);
  return s.slice(s.length-p.length)===p; });
defStd('charAt','string',[2,2],'Character at index (negative from end).','charAt("abc",1)',function(ctx,a,l){
  var s=needStr(a[0],'charAt',l),i=needNum(a[1],'charAt',l); if(i<0)i+=s.length;
  if(i<0||i>=s.length)throw SingError('E206','charAt index out of range',l); return s[i]; });
defStd('charCode','string',[1,1],'Code point of first character.','charCode("A")',function(ctx,a,l){
  var s=needStr(a[0],'charCode',l); if(!s.length)throw SingError('E206','charCode of empty string',l);
  return s.charCodeAt(0); });
defStd('fromChar','string',[1,1],'Character from code point.','fromChar(65)',function(ctx,a,l){
  return String.fromCharCode(needNum(a[0],'fromChar',l)); });
defStd('pad','string',[3,3],'Pad string to width with fill char (left).','pad("7",3,"0")',function(ctx,a,l){
  var s=needStr(a[0],'pad',l),w=needNum(a[1],'pad',l),f=needStr(a[2],'pad',l)||' ';
  while(s.length<w)s=f+s; return s; });
defStd('format','string',[2,99],'format("{0}+{1}={2}", a,b,c) placeholder fill.','format("{0}!", "hi")',function(ctx,a,l){
  var tpl=needStr(a[0],'format',l), rest=a.slice(1);
  return tpl.replace(/\{(\d+)\}/g,function(m,i){ return fmtVal(rest[+i]); }); });
defStd('keys','object',[1,1],'Object keys as array.','keys({a:1})',function(ctx,a,l){
  if(!a[0]||typeof a[0]!=='object'||Array.isArray(a[0]))throw SingError('E207','keys needs object',l);
  return Object.keys(a[0]); });
defStd('values','object',[1,1],'Object values as array.','values({a:1})',function(ctx,a,l){
  if(!a[0]||typeof a[0]!=='object'||Array.isArray(a[0]))throw SingError('E207','values needs object',l);
  return Object.keys(a[0]).map(function(k){return a[0][k];}); });
defStd('has','object',[2,2],'Object has key?','has({a:1},"a")',function(ctx,a,l){
  if(!a[0]||typeof a[0]!=='object')throw SingError('E207','has needs object',l);
  return needStr(a[1],'has',l) in a[0]; });
defStd('get','object',[2,3],'obj[key] or default.','get({a:1},"b",0)',function(ctx,a,l){
  if(!a[0]||typeof a[0]!=='object')throw SingError('E207','get needs object',l);
  var k=needStr(a[1],'get',l); return k in a[0]?a[0][k]:(a.length>2?a[2]:null); });
defStd('merge','object',[2,2],'Shallow-merge two objects (new object).','merge({a:1},{b:2})',function(ctx,a,l){
  var out={},i; [a[0],a[1]].forEach(function(o){
    if(!o||typeof o!=='object'||Array.isArray(o))throw SingError('E207','merge needs objects',l);
    Object.keys(o).forEach(function(k){out[k]=o[k];}); }); return out; });
defStd('assert','core',[1,2],'Throw if condition is falsy.','assert(1<2)',function(ctx,a,l){
  if(!truthy(a[0]))throw SingError('E207','assertion failed'+(a[1]?': '+fmtVal(a[1]):''),l); return true; });
defStd('clock','core',[0,0],'Milliseconds since run start (simulated step clock).','clock()',function(ctx){ return ctx.steps||0; });
defStd('input','io',[1,1],'Read a queued input line (UI supplies; default empty).','input("name?")',function(ctx,a){
  ctx.output.push(fmtVal(a[0])); return (ctx.inputs&&ctx.inputs.length)?ctx.inputs.shift():''; });

function makeBuiltinEnv(ctx) {
  var env = new Env(null);
  Object.keys(STDLIB).forEach(function (name) {
    var spec = STDLIB[name];
    env.vars[name] = { __fn: true, builtin: true, name: name, params: new Array(spec.arity[0]),
      arity: spec.arity, spec: spec,
      call: function (args, line) {
        if (args.length < spec.arity[0] || args.length > spec.arity[1])
          throw SingError('E204', name + '() expects ' + spec.arity[0] +
            (spec.arity[1] !== spec.arity[0] ? '..' + (spec.arity[1] > 90 ? 'many' : spec.arity[1]) : '') +
            ' arguments, got ' + args.length, line);
        return spec.fn(ctx, args, line);
      } };
  });
  env.vars.PI = Math.PI; env.consts.PI = 1;
  env.vars.E = Math.E; env.consts.E = 1;
  env.vars.TAU = Math.PI * 2; env.consts.TAU = 1;
  return env;
}

/* ============================== interpreter ============================== */
function ReturnSignal(value) { this.value = value; }
function BreakSignal() {}
function ContinueSignal() {}

function applyBinary(op, l, r, line) {
  switch (op) {
    case '+':
      if (typeof l === 'string' || typeof r === 'string') return fmtVal(l) + fmtVal(r);
      if (Array.isArray(l) && Array.isArray(r)) return l.concat(r);
      if (typeof l === 'number' && typeof r === 'number') return l + r;
      throw SingError('E207', 'cannot add ' + typeName(l) + ' and ' + typeName(r), line);
    case '-': case '*': case '/': case '%': case '**': {
      if (typeof l !== 'number' || typeof r !== 'number')
        throw SingError('E207', 'operator ' + op + ' needs numbers, got ' + typeName(l) + ' and ' + typeName(r), line);
      if ((op === '/' || op === '%') && r === 0) throw SingError('E205', 'division by zero', line);
      if (op === '-') return l - r;
      if (op === '*') return l * r;
      if (op === '/') return l / r;
      if (op === '%') return l % r;
      return Math.pow(l, r);
    }
    case '==': return deepEqual(l, r);
    case '!=': return !deepEqual(l, r);
    case '<': case '<=': case '>': case '>=': {
      if (!((typeof l === 'number' && typeof r === 'number') || (typeof l === 'string' && typeof r === 'string')))
        throw SingError('E207', 'cannot compare ' + typeName(l) + ' and ' + typeName(r) + ' with ' + op, line);
      if (op === '<') return l < r;
      if (op === '<=') return l <= r;
      if (op === '>') return l > r;
      return l >= r;
    }
  }
  throw SingError('E207', 'unknown operator ' + op, line);
}
function indexValue(obj, idx, line) {
  if (Array.isArray(obj) || typeof obj === 'string') {
    if (typeof idx !== 'number') throw SingError('E207', 'index must be a number', line);
    var i = Math.trunc(idx); if (i < 0) i += obj.length;
    if (i < 0 || i >= obj.length) throw SingError('E206', 'index ' + idx + ' out of range (length ' + obj.length + ')', line);
    return obj[i];
  }
  if (obj && typeof obj === 'object') {
    var k = String(idx);
    if (!(k in obj)) throw SingError('E210', 'object has no key "' + k + '"', line);
    return obj[k];
  }
  throw SingError('E207', 'cannot index ' + typeName(obj), line);
}
function memberValue(obj, prop, ctx, line) {
  if (obj === null || obj === undefined) throw SingError('E207', 'cannot read .' + prop + ' of null', line);
  if ((Array.isArray(obj) || typeof obj === 'string') && prop === 'length') return obj.length;
  if (obj && typeof obj === 'object' && !Array.isArray(obj) && prop in obj) return obj[prop];
  // method sugar: arr.push(x), str.upper(), obj.keys() ... bound stdlib call
  if (STDLIB[prop]) {
    var spec = STDLIB[prop];
    return { __fn: true, builtin: true, name: prop, params: [], arity: [0, 99],
      call: function (args, l2) { return spec.fn(ctx, [obj].concat(args), l2 || line); } };
  }
  if (obj && typeof obj === 'object') throw SingError('E210', 'object has no key "' + prop + '"', line);
  throw SingError('E207', 'cannot read .' + prop + ' of ' + typeName(obj), line);
}

function Interpreter(opts) {
  opts = opts || {};
  this.output = [];
  this.ctx = { output: this.output, seed: opts.seed || 12345, rng: makeRng(opts.seed || 12345),
    inputs: (opts.inputs || []).slice(), steps: 0, callValue: null };
  this.maxSteps = opts.maxSteps || 2000000;
  this.maxDepth = opts.maxDepth || 500;
  this.depth = 0; this.steps = 0; this.trace = opts.trace ? [] : null;
  this.globals = makeBuiltinEnv(this.ctx);
  this.heap = opts.trackHeap ? new GCHeap(opts.heapSize || 100000) : null;
  var self = this;
  this.ctx.callValue = function (fn, args, line) { return self.callValue(fn, args, line, true); };
}
Interpreter.prototype.tick = function (node) {
  this.steps++; this.ctx.steps = this.steps;
  if (this.steps > this.maxSteps)
    throw SingError('E208', 'step limit exceeded (' + this.maxSteps + ') — probable infinite loop', node && node.line);
  if (this.trace && node && node.type) this.trace.push({ type: node.type, line: node.line || 0 });
};
Interpreter.prototype.registerHeap = function (v) {
  if (this.heap && v && typeof v === 'object') this.heap.trackValue(v);
  return v;
};
Interpreter.prototype.callValue = function (fn, args, line, trimArgs) {
  if (!fn || typeof fn !== 'object' || !fn.__fn)
    throw SingError('E203', 'attempted to call ' + typeName(fn) + ' as a function', line);
  if (fn.builtin) return fn.call(args, line);
  if (trimArgs && args.length > fn.params.length) args = args.slice(0, fn.params.length);
  if (args.length !== fn.params.length)
    throw SingError('E204', (fn.name || 'function') + '() expects ' + fn.params.length + ' arguments, got ' + args.length, line);
  if (++this.depth > this.maxDepth) { this.depth--; throw SingError('E209', 'call depth exceeded (' + this.maxDepth + ')', line); }
  try {
    var env = new Env(fn.env);
    for (var i = 0; i < fn.params.length; i++) env.declare(fn.params[i], args[i], false, line);
    if (fn.name) env.vars[fn.name] = fn;
    this.execBlock(fn.body, env);
    return null;
  } catch (e) {
    if (e instanceof ReturnSignal) return e.value;
    throw e;
  } finally { this.depth--; }
};
Interpreter.prototype.execBlock = function (stmts, env) {
  var result = null;
  for (var i = 0; i < stmts.length; i++) result = this.execStmt(stmts[i], env);
  return result;
};
Interpreter.prototype.execStmt = function (s, env) {
  this.tick(s);
  switch (s.type) {
    case 'Program': return this.execBlock(s.body, env);
    case 'Block': return this.execBlock(s.body, new Env(env));
    case 'Let': {
      var v = s.init ? this.evalExpr(s.init, env) : null;
      env.declare(s.name, v, s.kind === 'const', s.line);
      return v;
    }
    case 'FnDecl': {
      var fn = { __fn: true, name: s.name, params: s.params, body: s.body, env: env };
      env.declare(s.name, fn, false, s.line);
      return fn;
    }
    case 'If':
      if (truthy(this.evalExpr(s.test, env))) return this.execStmt(s.cons, env);
      if (s.alt) return this.execStmt(s.alt, env);
      return null;
    case 'While': {
      var r = null;
      while (truthy(this.evalExpr(s.test, env))) {
        this.tick(s);
        try { r = this.execStmt(s.body, env); }
        catch (e) { if (e instanceof BreakSignal) break; if (e instanceof ContinueSignal) continue; throw e; }
      }
      return r;
    }
    case 'For': {
      var fenv = new Env(env);
      if (s.init) this.execStmt(s.init, fenv);
      var fr = null;
      while (!s.test || truthy(this.evalExpr(s.test, fenv))) {
        this.tick(s);
        try { fr = this.execStmt(s.body, fenv); }
        catch (e) { if (e instanceof BreakSignal) break; if (!(e instanceof ContinueSignal)) throw e; }
        if (s.update) this.evalExpr(s.update, fenv);
      }
      return fr;
    }
    case 'ForIn': {
      var iter = this.evalExpr(s.iter, env), items;
      if (Array.isArray(iter)) items = iter.slice();
      else if (typeof iter === 'string') items = iter.split('');
      else if (iter && typeof iter === 'object') items = Object.keys(iter);
      else throw SingError('E211', 'cannot iterate ' + typeName(iter), s.line);
      var ir = null;
      for (var i = 0; i < items.length; i++) {
        this.tick(s);
        var ienv = new Env(env);
        ienv.declare(s.name, items[i], s.kind === 'const', s.line);
        try { ir = this.execStmt(s.body, ienv); }
        catch (e) { if (e instanceof BreakSignal) break; if (e instanceof ContinueSignal) continue; throw e; }
      }
      return ir;
    }
    case 'Return': throw new ReturnSignal(s.value ? this.evalExpr(s.value, env) : null);
    case 'Break': throw new BreakSignal();
    case 'Continue': throw new ContinueSignal();
    case 'ExprStmt': return this.evalExpr(s.expr, env);
    default: throw SingError('E207', 'unknown statement ' + s.type, s.line);
  }
};
Interpreter.prototype.evalExpr = function (e, env) {
  this.tick(e);
  switch (e.type) {
    case 'Num': case 'Str': case 'Bool': return e.value;
    case 'Null': return null;
    case 'Ident': return env.get(e.name, e.line);
    case 'ArrayLit': return this.registerHeap(e.elems.map(function (x) { return this.evalExpr(x, env); }, this));
    case 'ObjLit': {
      var obj = {};
      for (var i = 0; i < e.props.length; i++) obj[e.props[i].key] = this.evalExpr(e.props[i].value, env);
      return this.registerHeap(obj);
    }
    case 'FnExpr': return this.registerHeap({ __fn: true, name: e.name, params: e.params, body: e.body, env: env });
    case 'Unary': {
      var v = this.evalExpr(e.arg, env);
      if (e.op === '!') return !truthy(v);
      if (typeof v !== 'number') throw SingError('E207', 'unary ' + e.op + ' needs a number', e.line);
      return e.op === '-' ? -v : v;
    }
    case 'Prefix': case 'Postfix': {
      var cur = env.get(e.arg.name, e.line);
      if (typeof cur !== 'number') throw SingError('E207', e.op + ' needs a number variable', e.line);
      var nv = cur + (e.op === '++' ? 1 : -1);
      env.set(e.arg.name, nv, e.line);
      return e.type === 'Prefix' ? nv : cur;
    }
    case 'Logical': {
      var l = this.evalExpr(e.left, env);
      if (e.op === '&&') return truthy(l) ? this.evalExpr(e.right, env) : l;
      return truthy(l) ? l : this.evalExpr(e.right, env);
    }
    case 'Binary': return applyBinary(e.op, this.evalExpr(e.left, env), this.evalExpr(e.right, env), e.line);
    case 'Cond': return truthy(this.evalExpr(e.test, env)) ? this.evalExpr(e.then, env) : this.evalExpr(e.els, env);
    case 'Call': {
      var callee = this.evalExpr(e.callee, env);
      var args = e.args.map(function (a) { return this.evalExpr(a, env); }, this);
      return this.callValue(callee, args, e.line);
    }
    case 'Index': return indexValue(this.evalExpr(e.object, env), this.evalExpr(e.index, env), e.line);
    case 'Member': return memberValue(this.evalExpr(e.object, env), e.prop, this.ctx, e.line);
    case 'Assign': {
      var val;
      if (e.op === '=') val = this.evalExpr(e.value, env);
      else {
        var curV = this.evalExpr(e.target, env);
        val = applyBinary(e.op.slice(0, -1), curV, this.evalExpr(e.value, env), e.line);
      }
      return this.assignTarget(e.target, val, env, e.line);
    }
    default: throw SingError('E207', 'unknown expression ' + e.type, e.line);
  }
};
Interpreter.prototype.assignTarget = function (target, val, env, line) {
  if (target.type === 'Ident') return env.set(target.name, val, line);
  if (target.type === 'Index') {
    var obj = this.evalExpr(target.object, env), idx = this.evalExpr(target.index, env);
    if (Array.isArray(obj)) {
      if (typeof idx !== 'number') throw SingError('E207', 'array index must be a number', line);
      var i = Math.trunc(idx); if (i < 0) i += obj.length;
      if (i < 0 || i > obj.length) throw SingError('E206', 'index ' + idx + ' out of range for assignment', line);
      obj[i] = val; return val;
    }
    if (obj && typeof obj === 'object') { obj[String(idx)] = val; return val; }
    throw SingError('E207', 'cannot index-assign ' + typeName(obj), line);
  }
  if (target.type === 'Member') {
    var o = this.evalExpr(target.object, env);
    if (!o || typeof o !== 'object' || Array.isArray(o))
      throw SingError('E207', 'cannot set .' + target.prop + ' on ' + typeName(o), line);
    o[target.prop] = val; return val;
  }
  throw SingError('E108', 'invalid assignment target', line);
};
Interpreter.prototype.run = function (ast) {
  var value = this.execBlock(ast.body, this.globals);
  return { value: value, output: this.output, steps: this.steps,
    globals: this.globals.snapshot() };
};
function interpret(source, opts) {
  var ast = typeof source === 'string' ? parse(source) : source;
  var interp = new Interpreter(opts);
  var t0 = Date.now();
  var res = interp.run(ast);
  res.ms = Date.now() - t0; res.ast = ast; res.interpreter = interp;
  return res;
}
function evalExprSource(src, opts) {
  var ast = parse('let __result = (' + src + ');');
  var interp = new Interpreter(opts);
  interp.run(ast);
  return interp.globals.get('__result');
}

/* ============================== bytecode compiler ============================== */
var OPCODES = {
  CONST:      { args: 1, stack: '+1', desc: 'Push constant pool entry' },
  LOAD:       { args: 1, stack: '+1', desc: 'Push variable value by name' },
  STORE:      { args: 1, stack: '0',  desc: 'Assign top of stack to variable (keeps value)' },
  DECLARE:    { args: 1, stack: '-1', desc: 'Declare variable from top of stack' },
  POP:        { args: 0, stack: '-1', desc: 'Discard top of stack' },
  DUP:        { args: 0, stack: '+1', desc: 'Duplicate top of stack' },
  DUP2:       { args: 0, stack: '+2', desc: 'Duplicate top two values' },
  ADD: { args: 0, stack: '-1', desc: 'Binary +' }, SUB: { args: 0, stack: '-1', desc: 'Binary -' },
  MUL: { args: 0, stack: '-1', desc: 'Binary *' }, DIV: { args: 0, stack: '-1', desc: 'Binary /' },
  MOD: { args: 0, stack: '-1', desc: 'Binary %' }, POW: { args: 0, stack: '-1', desc: 'Binary **' },
  EQ: { args: 0, stack: '-1', desc: 'Equality (deep)' }, NE: { args: 0, stack: '-1', desc: 'Inequality' },
  LT: { args: 0, stack: '-1', desc: 'Less than' }, LE: { args: 0, stack: '-1', desc: 'Less or equal' },
  GT: { args: 0, stack: '-1', desc: 'Greater than' }, GE: { args: 0, stack: '-1', desc: 'Greater or equal' },
  NEG: { args: 0, stack: '0', desc: 'Numeric negation' },
  POS: { args: 0, stack: '0', desc: 'Unary plus (numeric check)' },
  NOT: { args: 0, stack: '0', desc: 'Logical not' },
  JUMP: { args: 1, stack: '0', desc: 'Unconditional jump to instruction index' },
  JUMP_IF_FALSE: { args: 1, stack: '-1', desc: 'Pop; jump if falsy' },
  JUMP_IF_TRUE:  { args: 1, stack: '-1', desc: 'Pop; jump if truthy' },
  CALL: { args: 1, stack: 'var', desc: 'Call function below N args on stack' },
  RETURN: { args: 0, stack: 'var', desc: 'Return top of stack from current frame' },
  BUILD_ARRAY:  { args: 1, stack: 'var', desc: 'Collect N values into an array' },
  BUILD_OBJECT: { args: 1, stack: 'var', desc: 'Collect N key/value pairs into an object' },
  INDEX: { args: 0, stack: '-1', desc: 'obj[idx]' },
  MEMBER: { args: 1, stack: '0', desc: 'obj.prop (arg is property name)' },
  STORE_INDEX:  { args: 0, stack: '-2', desc: '[obj,idx,value] -> [value]' },
  STORE_MEMBER: { args: 1, stack: '-1', desc: '[obj,value] -> [value], obj.prop=value' },
  MAKE_FN: { args: 1, stack: '+1', desc: 'Create closure from code-object constant, capturing env' },
  ENTER_SCOPE: { args: 0, stack: '0', desc: 'Push a child lexical scope' },
  EXIT_SCOPE:  { args: 0, stack: '0', desc: 'Pop lexical scope' },
  ITER_INIT: { args: 0, stack: '0', desc: 'Convert iterable to item list + cursor' },
  ITER_NEXT: { args: 1, stack: '+1', desc: 'Push next item or jump to arg when exhausted' },
  POP_ITER:  { args: 0, stack: '0', desc: 'Discard for-in iterator state (break path)' },
  HALT: { args: 0, stack: '0', desc: 'End of program' }
};
var BIN_OPCODE = { '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '%': 'MOD', '**': 'POW',
  '==': 'EQ', '!=': 'NE', '<': 'LT', '<=': 'LE', '>': 'GT', '>=': 'GE' };
var OPCODE_BIN = {}; Object.keys(BIN_OPCODE).forEach(function (k) { OPCODE_BIN[BIN_OPCODE[k]] = k; });
function padNum(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
function padStr(s, w) { s = String(s); while (s.length < w) s += ' '; return s; }

function CodeObject(name, params) {
  this.name = name || '<main>'; this.params = params || [];
  this.code = []; this.constants = []; this.constIndex = Object.create(null);
  this.__code = true;
}
CodeObject.prototype.addConst = function (v) {
  var key = (v && typeof v === 'object') ? null : typeof v + ':' + String(v);
  if (key !== null && key in this.constIndex) return this.constIndex[key];
  var idx = this.constants.length; this.constants.push(v);
  if (key !== null) this.constIndex[key] = idx;
  return idx;
};
CodeObject.prototype.emit = function (op, arg, line) {
  this.code.push({ op: op, arg: arg === undefined ? null : arg, line: line || 0 });
  return this.code.length - 1;
};
CodeObject.prototype.disassemble = function () {
  var self = this, out = ['; fn ' + this.name + '(' + this.params.join(', ') + ')  constants=' + this.constants.length];
  this.code.forEach(function (ins, i) {
    var argStr = '';
    if (ins.op === 'CONST' || ins.op === 'MAKE_FN') {
      var c = self.constants[ins.arg];
      argStr = ' ' + ins.arg + ' ; ' + (c && c.__code ? '<fn ' + c.name + '>' : fmtVal(c));
    } else if (ins.arg !== null && ins.arg !== undefined) {
      argStr = ' ' + (typeof ins.arg === 'object' ? JSON.stringify(ins.arg) : ins.arg);
    }
    out.push(padNum(i, 4) + '  ' + padStr(ins.op, 14) + argStr + (ins.line ? '   @line ' + ins.line : ''));
  });
  // nested function code objects
  this.constants.forEach(function (c) {
    if (c && c.__code) out.push('', c.disassemble());
  });
  return out.join('\n');
};
function compileToBytecode(ast) {
  var main = new CodeObject('<main>', []);
  compileBlock(ast.body, main, { loops: [], scopeDepth: 0 });
  main.emit('CONST', main.addConst(null), 0);
  main.emit('HALT', null, 0);
  return main;
}
function compileBlock(stmts, code, ctx) {
  stmts.forEach(function (s) { compileStmt(s, code, ctx); });
}
function compileFunction(name, params, body) {
  var code = new CodeObject(name || 'anonymous', params);
  compileBlock(body, code, { loops: [], scopeDepth: 0 });
  code.emit('CONST', code.addConst(null), 0);
  code.emit('RETURN', null, 0);
  return code;
}
function compileStmt(s, code, ctx) {
  switch (s.type) {
    case 'Program': compileBlock(s.body, code, ctx); break;
    case 'Block':
      code.emit('ENTER_SCOPE', null, s.line); ctx.scopeDepth++;
      compileBlock(s.body, code, ctx);
      ctx.scopeDepth--; code.emit('EXIT_SCOPE', null, s.line);
      break;
    case 'Let':
      if (s.init) compileExpr(s.init, code, ctx);
      else code.emit('CONST', code.addConst(null), s.line);
      code.emit('DECLARE', { name: s.name, isConst: s.kind === 'const' }, s.line);
      break;
    case 'FnDecl': {
      var fnCode = compileFunction(s.name, s.params, s.body);
      code.emit('MAKE_FN', code.addConst(fnCode), s.line);
      code.emit('DECLARE', { name: s.name, isConst: false }, s.line);
      break;
    }
    case 'ExprStmt':
      compileExpr(s.expr, code, ctx); code.emit('POP', null, s.line); break;
    case 'If': {
      compileExpr(s.test, code, ctx);
      var jf = code.emit('JUMP_IF_FALSE', 0, s.line);
      compileStmt(s.cons, code, ctx);
      if (s.alt) {
        var j = code.emit('JUMP', 0, s.line);
        code.code[jf].arg = code.code.length;
        compileStmt(s.alt, code, ctx);
        code.code[j].arg = code.code.length;
      } else code.code[jf].arg = code.code.length;
      break;
    }
    case 'While': {
      var start = code.code.length;
      compileExpr(s.test, code, ctx);
      var jf2 = code.emit('JUMP_IF_FALSE', 0, s.line);
      var loop = { breaks: [], continues: [], breakDepth: ctx.scopeDepth, continueDepth: ctx.scopeDepth };
      ctx.loops.push(loop); compileStmt(s.body, code, ctx); ctx.loops.pop();
      code.emit('JUMP', start, s.line);
      var end = code.code.length;
      code.code[jf2].arg = end;
      loop.breaks.forEach(function (b) { code.code[b].arg = end; });
      loop.continues.forEach(function (c) { code.code[c].arg = start; });
      break;
    }
    case 'For': {
      code.emit('ENTER_SCOPE', null, s.line); ctx.scopeDepth++;
      if (s.init) compileStmt(s.init, code, ctx);
      var fstart = code.code.length, fjf = null;
      if (s.test) { compileExpr(s.test, code, ctx); fjf = code.emit('JUMP_IF_FALSE', 0, s.line); }
      var floop = { breaks: [], continues: [], breakDepth: ctx.scopeDepth - 1, continueDepth: ctx.scopeDepth };
      ctx.loops.push(floop); compileStmt(s.body, code, ctx); ctx.loops.pop();
      var updStart = code.code.length;
      if (s.update) { compileExpr(s.update, code, ctx); code.emit('POP', null, s.line); }
      code.emit('JUMP', fstart, s.line);
      var fexit = code.code.length;
      if (fjf !== null) code.code[fjf].arg = fexit;
      floop.breaks.forEach(function (b) { code.code[b].arg = fexit + 1; });
      floop.continues.forEach(function (c) { code.code[c].arg = updStart; });
      ctx.scopeDepth--; code.emit('EXIT_SCOPE', null, s.line);
      break;
    }
    case 'ForIn': {
      compileExpr(s.iter, code, ctx);
      code.emit('ITER_INIT', null, s.line);
      var istart = code.code.length;
      var inext = code.emit('ITER_NEXT', 0, s.line);
      var outerDepth = ctx.scopeDepth;
      code.emit('ENTER_SCOPE', null, s.line); ctx.scopeDepth = outerDepth + 1;
      code.emit('DECLARE', { name: s.name, isConst: s.kind === 'const' }, s.line);
      var iloop = { breaks: [], continues: [], breakDepth: outerDepth, continueDepth: outerDepth, popIterOnBreak: true };
      ctx.loops.push(iloop); compileStmt(s.body, code, ctx); ctx.loops.pop();
      ctx.scopeDepth = outerDepth;
      code.emit('EXIT_SCOPE', null, s.line);
      code.emit('JUMP', istart, s.line);
      var iend = code.code.length;
      code.code[inext].arg = iend;
      iloop.breaks.forEach(function (b) { code.code[b].arg = iend; });
      iloop.continues.forEach(function (c) { code.code[c].arg = istart; });
      break;
    }
    case 'Return':
      if (s.value) compileExpr(s.value, code, ctx);
      else code.emit('CONST', code.addConst(null), s.line);
      code.emit('RETURN', null, s.line);
      break;
    case 'Break': {
      var bl = ctx.loops[ctx.loops.length - 1];
      if (!bl) throw SingError('E110', 'break outside loop', s.line);
      for (var bi = ctx.scopeDepth; bi > bl.breakDepth; bi--) code.emit('EXIT_SCOPE', null, s.line);
      if (bl.popIterOnBreak) code.emit('POP_ITER', null, s.line);
      bl.breaks.push(code.emit('JUMP', 0, s.line));
      break;
    }
    case 'Continue': {
      var cl = ctx.loops[ctx.loops.length - 1];
      if (!cl) throw SingError('E110', 'continue outside loop', s.line);
      for (var ci = ctx.scopeDepth; ci > cl.continueDepth; ci--) code.emit('EXIT_SCOPE', null, s.line);
      cl.continues.push(code.emit('JUMP', 0, s.line));
      break;
    }
    default: throw SingError('E301', 'cannot compile statement ' + s.type, s.line);
  }
}
function compileExpr(e, code, ctx) {
  switch (e.type) {
    case 'Num': case 'Str': case 'Bool':
      code.emit('CONST', code.addConst(e.value), e.line); break;
    case 'Null': code.emit('CONST', code.addConst(null), e.line); break;
    case 'Ident': code.emit('LOAD', e.name, e.line); break;
    case 'ArrayLit':
      e.elems.forEach(function (x) { compileExpr(x, code, ctx); });
      code.emit('BUILD_ARRAY', e.elems.length, e.line); break;
    case 'ObjLit':
      e.props.forEach(function (p) {
        code.emit('CONST', code.addConst(p.key), e.line);
        compileExpr(p.value, code, ctx);
      });
      code.emit('BUILD_OBJECT', e.props.length, e.line); break;
    case 'FnExpr': {
      var fc = compileFunction(e.name, e.params, e.body);
      code.emit('MAKE_FN', code.addConst(fc), e.line); break;
    }
    case 'Unary':
      compileExpr(e.arg, code, ctx);
      code.emit(e.op === '!' ? 'NOT' : (e.op === '-' ? 'NEG' : 'POS'), null, e.line);
      break;
    case 'Prefix': case 'Postfix':
      if (e.type === 'Postfix') code.emit('LOAD', e.arg.name, e.line);
      code.emit('LOAD', e.arg.name, e.line);
      code.emit('CONST', code.addConst(1), e.line);
      code.emit(e.op === '++' ? 'ADD' : 'SUB', null, e.line);
      code.emit('STORE', e.arg.name, e.line);
      if (e.type === 'Postfix') code.emit('POP', null, e.line);
      break;
    case 'Logical': {
      compileExpr(e.left, code, ctx);
      code.emit('DUP', null, e.line);
      var j = code.emit(e.op === '&&' ? 'JUMP_IF_FALSE' : 'JUMP_IF_TRUE', 0, e.line);
      code.emit('POP', null, e.line);
      compileExpr(e.right, code, ctx);
      code.code[j].arg = code.code.length;
      break;
    }
    case 'Binary':
      compileExpr(e.left, code, ctx); compileExpr(e.right, code, ctx);
      code.emit(BIN_OPCODE[e.op], null, e.line);
      break;
    case 'Cond': {
      compileExpr(e.test, code, ctx);
      var jf = code.emit('JUMP_IF_FALSE', 0, e.line);
      compileExpr(e.then, code, ctx);
      var jj = code.emit('JUMP', 0, e.line);
      code.code[jf].arg = code.code.length;
      compileExpr(e.els, code, ctx);
      code.code[jj].arg = code.code.length;
      break;
    }
    case 'Call':
      compileExpr(e.callee, code, ctx);
      e.args.forEach(function (a) { compileExpr(a, code, ctx); });
      code.emit('CALL', e.args.length, e.line);
      break;
    case 'Index':
      compileExpr(e.object, code, ctx); compileExpr(e.index, code, ctx);
      code.emit('INDEX', null, e.line);
      break;
    case 'Member':
      compileExpr(e.object, code, ctx);
      code.emit('MEMBER', e.prop, e.line);
      break;
    case 'Assign': {
      if (e.target.type === 'Ident') {
        if (e.op !== '=') {
          code.emit('LOAD', e.target.name, e.line);
          compileExpr(e.value, code, ctx);
          code.emit(BIN_OPCODE[e.op.slice(0, -1)], null, e.line);
        } else compileExpr(e.value, code, ctx);
        code.emit('STORE', e.target.name, e.line);
      } else if (e.target.type === 'Index') {
        compileExpr(e.target.object, code, ctx);
        compileExpr(e.target.index, code, ctx);
        if (e.op !== '=') {
          code.emit('DUP2', null, e.line); code.emit('INDEX', null, e.line);
          compileExpr(e.value, code, ctx);
          code.emit(BIN_OPCODE[e.op.slice(0, -1)], null, e.line);
        } else compileExpr(e.value, code, ctx);
        code.emit('STORE_INDEX', null, e.line);
      } else if (e.target.type === 'Member') {
        compileExpr(e.target.object, code, ctx);
        if (e.op !== '=') {
          code.emit('DUP', null, e.line);
          code.emit('MEMBER', e.target.prop, e.line);
          compileExpr(e.value, code, ctx);
          code.emit(BIN_OPCODE[e.op.slice(0, -1)], null, e.line);
        } else compileExpr(e.value, code, ctx);
        code.emit('STORE_MEMBER', e.target.prop, e.line);
      }
      break;
    }
    default: throw SingError('E301', 'cannot compile expression ' + e.type, e.line);
  }
}

/* ============================== stack VM + debugger ============================== */
function VM(opts) {
  opts = opts || {};
  this.output = [];
  this.ctx = { output: this.output, seed: opts.seed || 12345, rng: makeRng(opts.seed || 12345),
    inputs: (opts.inputs || []).slice(), steps: 0, callValue: null };
  this.maxSteps = opts.maxSteps || 5000000;
  this.maxDepth = opts.maxDepth || 1000;
  this.steps = 0; this.frames = []; this.done = false; this.result = null;
  this.globals = makeBuiltinEnv(this.ctx);
  this.profile = { opcodes: {}, calls: {}, maxStack: 0 };
  this.trace = opts.trace ? [] : null;
  var self = this;
  this.ctx.callValue = function (fn, args, line) { return self.callValue(fn, args, line, true); };
}
VM.prototype.load = function (codeObject) {
  this.frames = [{ code: codeObject, ip: 0, env: this.globals, stack: [], iterators: [], name: '<main>' }];
  this.done = false; this.result = null;
  return this;
};
VM.prototype.frame = function () { return this.frames[this.frames.length - 1]; };
VM.prototype.callValue = function (fn, args, line, trimArgs) {
  if (!fn || typeof fn !== 'object' || !fn.__fn)
    throw SingError('E203', 'attempted to call ' + typeName(fn) + ' as a function', line);
  if (fn.builtin) return fn.call(args, line);
  if (fn.code) { // VM closure invoked from stdlib callback: run to completion
    if (trimArgs && args.length > fn.params.length) args = args.slice(0, fn.params.length);
    var target = this.frames.length;
    this.pushFrame(fn, args, line);
    while (this.frames.length > target && !this.done) this.step();
    // RETURN pushed the value onto the caller frame; the builtin that
    // invoked this callback expects it as a JS return value instead.
    if (this.frames.length === target && target > 0) this.frame().stack.pop();
    return this._callbackResult;
  }
  throw SingError('E203', 'function value is not a VM closure', line);
};
VM.prototype.pushFrame = function (fn, args, line) {
  if (args.length !== fn.params.length)
    throw SingError('E204', (fn.name || 'function') + '() expects ' + fn.params.length + ' arguments, got ' + args.length, line);
  if (this.frames.length >= this.maxDepth)
    throw SingError('E209', 'call depth exceeded (' + this.maxDepth + ')', line);
  var env = new Env(fn.env);
  for (var i = 0; i < fn.params.length; i++) env.declare(fn.params[i], args[i], false, line);
  if (fn.name) env.vars[fn.name] = fn;
  this.frames.push({ code: fn.code, ip: 0, env: env, stack: [], iterators: [], name: fn.name || 'anonymous' });
  this.profile.calls[fn.name || 'anonymous'] = (this.profile.calls[fn.name || 'anonymous'] || 0) + 1;
};
VM.prototype.popVal = function (frame, ins) {
  if (!frame.stack.length) throw SingError('E302', 'stack underflow at ' + ins.op, ins.line);
  return frame.stack.pop();
};
VM.prototype.step = function () {
  if (this.done) return false;
  var frame = this.frame();
  if (!frame) { this.done = true; return false; }
  if (frame.ip < 0 || frame.ip >= frame.code.code.length)
    throw SingError('E303', 'instruction pointer out of range: ' + frame.ip);
  var ins = frame.code.code[frame.ip++];
  if (!OPCODES[ins.op]) throw SingError('E301', 'unknown opcode ' + ins.op, ins.line);
  this.steps++; this.ctx.steps = this.steps;
  if (this.steps > this.maxSteps)
    throw SingError('E208', 'VM step limit exceeded (' + this.maxSteps + ') — probable infinite loop', ins.line);
  this.profile.opcodes[ins.op] = (this.profile.opcodes[ins.op] || 0) + 1;
  if (frame.stack.length > this.profile.maxStack) this.profile.maxStack = frame.stack.length;
  if (this.trace) this.trace.push({ fn: frame.name, ip: frame.ip - 1, op: ins.op, arg: ins.arg, line: ins.line, stack: frame.stack.map(fmtVal) });
  var st = frame.stack, a, b, v;
  switch (ins.op) {
    case 'CONST': st.push(frame.code.constants[ins.arg]); break;
    case 'LOAD': st.push(frame.env.get(ins.arg, ins.line)); break;
    case 'STORE': frame.env.set(ins.arg, st[st.length - 1], ins.line); break;
    case 'DECLARE': frame.env.declare(ins.arg.name, this.popVal(frame, ins), ins.arg.isConst, ins.line); break;
    case 'POP': this.popVal(frame, ins); break;
    case 'DUP': st.push(st[st.length - 1]); break;
    case 'DUP2': a = st[st.length - 2]; b = st[st.length - 1]; st.push(a, b); break;
    case 'ADD': case 'SUB': case 'MUL': case 'DIV': case 'MOD': case 'POW':
    case 'EQ': case 'NE': case 'LT': case 'LE': case 'GT': case 'GE':
      b = this.popVal(frame, ins); a = this.popVal(frame, ins);
      st.push(applyBinary(OPCODE_BIN[ins.op], a, b, ins.line)); break;
    case 'NEG': v = this.popVal(frame, ins);
      if (typeof v !== 'number') throw SingError('E207', 'unary - needs a number', ins.line);
      st.push(-v); break;
    case 'POS': v = this.popVal(frame, ins);
      if (typeof v !== 'number') throw SingError('E207', 'unary + needs a number', ins.line);
      st.push(v); break;
    case 'NOT': st.push(!truthy(this.popVal(frame, ins))); break;
    case 'JUMP': this.checkJump(frame, ins); frame.ip = ins.arg; break;
    case 'JUMP_IF_FALSE': if (!truthy(this.popVal(frame, ins))) { this.checkJump(frame, ins); frame.ip = ins.arg; } break;
    case 'JUMP_IF_TRUE': if (truthy(this.popVal(frame, ins))) { this.checkJump(frame, ins); frame.ip = ins.arg; } break;
    case 'CALL': {
      var args = st.splice(st.length - ins.arg, ins.arg);
      var callee = this.popVal(frame, ins);
      if (!callee || typeof callee !== 'object' || !callee.__fn)
        throw SingError('E203', 'attempted to call ' + typeName(callee) + ' as a function', ins.line);
      if (callee.builtin) st.push(callee.call(args, ins.line));
      else this.pushFrame(callee, args, ins.line);
      break;
    }
    case 'RETURN': {
      v = st.length ? st.pop() : null;
      this.frames.pop();
      this._callbackResult = v;
      if (!this.frames.length) { this.done = true; this.result = v; }
      else this.frame().stack.push(v);
      break;
    }
    case 'BUILD_ARRAY': st.push(st.splice(st.length - ins.arg, ins.arg)); break;
    case 'BUILD_OBJECT': {
      var flat = st.splice(st.length - ins.arg * 2, ins.arg * 2), obj = {};
      for (var i = 0; i < flat.length; i += 2) obj[String(flat[i])] = flat[i + 1];
      st.push(obj); break;
    }
    case 'INDEX': b = this.popVal(frame, ins); a = this.popVal(frame, ins);
      st.push(indexValue(a, b, ins.line)); break;
    case 'MEMBER': a = this.popVal(frame, ins);
      st.push(memberValue(a, ins.arg, this.ctx, ins.line)); break;
    case 'STORE_INDEX': {
      v = this.popVal(frame, ins); b = this.popVal(frame, ins); a = this.popVal(frame, ins);
      if (Array.isArray(a)) {
        if (typeof b !== 'number') throw SingError('E207', 'array index must be a number', ins.line);
        var ix = Math.trunc(b); if (ix < 0) ix += a.length;
        if (ix < 0 || ix > a.length) throw SingError('E206', 'index ' + b + ' out of range for assignment', ins.line);
        a[ix] = v;
      } else if (a && typeof a === 'object') a[String(b)] = v;
      else throw SingError('E207', 'cannot index-assign ' + typeName(a), ins.line);
      st.push(v); break;
    }
    case 'STORE_MEMBER':
      v = this.popVal(frame, ins); a = this.popVal(frame, ins);
      if (!a || typeof a !== 'object' || Array.isArray(a))
        throw SingError('E207', 'cannot set .' + ins.arg + ' on ' + typeName(a), ins.line);
      a[ins.arg] = v; st.push(v); break;
    case 'MAKE_FN': {
      var codeObj = frame.code.constants[ins.arg];
      st.push({ __fn: true, name: codeObj.name, params: codeObj.params, code: codeObj, env: frame.env });
      break;
    }
    case 'ENTER_SCOPE': frame.env = new Env(frame.env); break;
    case 'EXIT_SCOPE': if (frame.env.parent) frame.env = frame.env.parent; break;
    case 'ITER_INIT': {
      v = this.popVal(frame, ins); var items;
      if (Array.isArray(v)) items = v.slice();
      else if (typeof v === 'string') items = v.split('');
      else if (v && typeof v === 'object') items = Object.keys(v);
      else throw SingError('E211', 'cannot iterate ' + typeName(v), ins.line);
      frame.iterators.push({ items: items, index: 0 });
      break;
    }
    case 'ITER_NEXT': {
      var it = frame.iterators[frame.iterators.length - 1];
      if (!it) throw SingError('E302', 'ITER_NEXT with no iterator', ins.line);
      if (it.index >= it.items.length) { frame.iterators.pop(); this.checkJump(frame, ins); frame.ip = ins.arg; }
      else st.push(it.items[it.index++]);
      break;
    }
    case 'POP_ITER': frame.iterators.pop(); break;
    case 'HALT':
      this.result = st.length ? st.pop() : null;
      this.frames = []; this.done = true;
      break;
    default: throw SingError('E301', 'unimplemented opcode ' + ins.op, ins.line);
  }
  return !this.done;
};
VM.prototype.checkJump = function (frame, ins) {
  if (typeof ins.arg !== 'number' || ins.arg < 0 || ins.arg > frame.code.code.length)
    throw SingError('E303', 'bad jump target ' + ins.arg, ins.line);
};
VM.prototype.run = function () {
  var t0 = Date.now();
  while (!this.done) this.step();
  return { value: this.result, output: this.output, steps: this.steps,
    ms: Date.now() - t0, profile: this.profile, globals: this.globals.snapshot() };
};
function runVM(source, opts) {
  opts = opts || {};
  var ast = typeof source === 'string' ? parse(source) : source;
  if (opts.optimize) ast = optimize(ast).ast;
  var code = compileToBytecode(ast);
  if (opts.peephole) peephole(code);
  var vm = new VM(opts); vm.load(code);
  var res = vm.run();
  res.ast = ast; res.code = code; res.vm = vm;
  res.disassembly = code.disassemble();
  return res;
}

/* Debugger: breakpoints by source line, step in/over/out, inspection. */
function Debugger(source, opts) {
  opts = opts || {};
  this.source = typeof source === 'string' ? source : printStmt(source, '');
  this.ast = typeof source === 'string' ? parse(source) : source;
  this.code = compileToBytecode(this.ast);
  this.vm = new VM(opts); this.vm.load(this.code);
  this.breakpoints = new Set(opts.breakpoints || []);
  this.hits = 0; this.lastHit = null;
}
Debugger.prototype.setBreakpoint = function (line, on) {
  if (on === false) this.breakpoints.delete(line); else this.breakpoints.add(line);
  return Array.from(this.breakpoints).sort(function (a, b) { return a - b; });
};
Debugger.prototype.current = function () {
  var f = this.vm.frame();
  if (!f || this.vm.done) return null;
  var ins = f.code.code[f.ip];
  return ins ? { fn: f.name, ip: f.ip, op: ins.op, arg: ins.arg, line: ins.line, depth: this.vm.frames.length } : null;
};
Debugger.prototype.inspect = function () {
  var f = this.vm.frame(), locals = {};
  if (f) {
    var snap = f.env.snapshot();
    Object.keys(snap).forEach(function (k) {
      var v = snap[k];
      if (v && typeof v === 'object' && v.__fn && v.builtin) return;
      if (k === 'PI' || k === 'E' || k === 'TAU') return;
      locals[k] = v;
    });
  }
  return {
    done: this.vm.done, current: this.current(),
    stack: f ? f.stack.slice() : [],
    locals: locals,
    callStack: this.vm.frames.map(function (fr) {
      var ins = fr.code.code[Math.max(0, fr.ip - 1)];
      return { fn: fr.name, ip: fr.ip, line: ins ? ins.line : 0 };
    }),
    output: this.vm.output.slice(), steps: this.vm.steps,
    breakpoints: Array.from(this.breakpoints), hits: this.hits
  };
};
Debugger.prototype.stepInstruction = function () {
  if (!this.vm.done) this.vm.step();
  return this.inspect();
};
Debugger.prototype.stepLine = function () { // step into, stop at next source line
  var start = this.current(); if (!start) return this.inspect();
  var guard = 0;
  do { this.vm.step(); } while (!this.vm.done && this.current() &&
    this.current().line === start.line && ++guard < 1000000);
  return this.inspect();
};
Debugger.prototype.stepOver = function () {
  var start = this.current(); if (!start) return this.inspect();
  var depth = this.vm.frames.length, guard = 0;
  do { this.vm.step(); } while (!this.vm.done && this.current() &&
    (this.vm.frames.length > depth || this.current().line === start.line) && ++guard < 5000000);
  return this.inspect();
};
Debugger.prototype.stepOut = function () {
  var depth = this.vm.frames.length, guard = 0;
  if (depth <= 1) return this.continueRun();
  do { this.vm.step(); } while (!this.vm.done && this.vm.frames.length >= depth && ++guard < 5000000);
  return this.inspect();
};
Debugger.prototype.continueRun = function () {
  // advance past the current source line so we don't re-hit the same
  // breakpoint on the next instruction of the same statement
  var startLine = this.current() ? this.current().line : -1;
  var guard0 = 0;
  while (!this.vm.done && this.current() && this.current().line === startLine && ++guard0 < 1000000)
    this.vm.step();
  var guard = 0;
  while (!this.vm.done && ++guard < 5000000) {
    var cur = this.current();
    if (cur && cur.line && this.breakpoints.has(cur.line)) {
      this.hits++; this.lastHit = cur;
      return this.inspect();
    }
    this.vm.step();
  }
  return this.inspect();
};

/* ============================== optimizer ============================== */
function isLiteral(e) { return e && ['Num','Str','Bool','Null'].indexOf(e.type) >= 0; }
function literalValue(e) { return e.type === 'Null' ? null : e.value; }
function makeLiteral(v, line) {
  if (v === null || v === undefined) return { type: 'Null', value: null, line: line || 0 };
  if (typeof v === 'number') return { type: 'Num', value: v, line: line || 0 };
  if (typeof v === 'string') return { type: 'Str', value: v, line: line || 0 };
  if (typeof v === 'boolean') return { type: 'Bool', value: v, line: line || 0 };
  return null;
}
function isPure(e) {
  if (!e || typeof e !== 'object') return true;
  if (['Call','Assign','Prefix','Postfix'].indexOf(e.type) >= 0) return false;
  return Object.keys(e).every(function (k) {
    var v = e[k];
    if (Array.isArray(v)) return v.every(isPure);
    if (v && typeof v === 'object' && v.type) return isPure(v);
    return true;
  });
}
function exprEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function optimize(inputAst, opts) {
  opts = opts || {};
  var ast = clone(inputAst);
  var stats = { constantFold: 0, algebraic: 0, deadBranch: 0, deadLet: 0,
    strength: 0, constProp: 0, passes: 0 };
  // constant propagation candidates: singly-declared literal const/let, never assigned
  function collectConstProp() {
    var decls = {}, assigned = {}, declCount = {};
    walk(ast, function (n) {
      if (n.type === 'Let') { declCount[n.name] = (declCount[n.name] || 0) + 1; if (isLiteral(n.init)) decls[n.name] = n.init; }
      if (n.type === 'FnDecl') declCount[n.name] = (declCount[n.name] || 0) + 1;
      if (n.type === 'FnExpr' || n.type === 'FnDecl') (n.params || []).forEach(function (p) { declCount[p] = (declCount[p] || 0) + 1; });
      if (n.type === 'Assign' && n.target.type === 'Ident') assigned[n.target.name] = 1;
      if ((n.type === 'Prefix' || n.type === 'Postfix')) assigned[n.arg.name] = 1;
      if (n.type === 'ForIn') declCount[n.name] = (declCount[n.name] || 0) + 1;
    });
    var out = {};
    Object.keys(decls).forEach(function (k) {
      if (!assigned[k] && declCount[k] === 1) out[k] = decls[k];
    });
    return out;
  }
  function optExpr(e, consts) {
    if (!e || typeof e !== 'object') return e;
    // recurse first
    ['left','right','arg','test','then','els','callee','object','index','value'].forEach(function (k) {
      if (e[k] && e[k].type) e[k] = optExpr(e[k], consts);
    });
    if (e.args) e.args = e.args.map(function (a) { return optExpr(a, consts); });
    if (e.elems) e.elems = e.elems.map(function (a) { return optExpr(a, consts); });
    if (e.props) e.props.forEach(function (p) { p.value = optExpr(p.value, consts); });
    if (e.type === 'FnExpr') e.body = optBlock(e.body, consts);
    if (e.type === 'Assign' && e.target.type !== 'Ident') {
      if (e.target.object) e.target.object = optExpr(e.target.object, consts);
      if (e.target.index) e.target.index = optExpr(e.target.index, consts);
    }
    // constant propagation (not for assignment targets / declaration names)
    if (e.type === 'Ident' && consts[e.name]) { stats.constProp++; return clone(consts[e.name]); }
    // constant folding
    if (e.type === 'Binary' && isLiteral(e.left) && isLiteral(e.right)) {
      try {
        var v = applyBinary(e.op, literalValue(e.left), literalValue(e.right), e.line);
        var lit = makeLiteral(v, e.line);
        if (lit) { stats.constantFold++; return lit; }
      } catch (err) { /* leave for runtime to report (e.g. div by zero) */ }
    }
    if (e.type === 'Unary' && isLiteral(e.arg)) {
      var uv = literalValue(e.arg);
      if (e.op === '!' ) { stats.constantFold++; return makeLiteral(!truthy(uv), e.line); }
      if (typeof uv === 'number') { stats.constantFold++; return makeLiteral(e.op === '-' ? -uv : uv, e.line); }
    }
    if (e.type === 'Logical' && isLiteral(e.left)) {
      stats.constantFold++;
      if (e.op === '&&') return truthy(literalValue(e.left)) ? e.right : e.left;
      return truthy(literalValue(e.left)) ? e.left : e.right;
    }
    if (e.type === 'Cond' && isLiteral(e.test)) {
      stats.deadBranch++;
      return truthy(literalValue(e.test)) ? e.then : e.els;
    }
    // algebraic identities
    if (e.type === 'Binary') {
      var L = e.left, R = e.right;
      var isNumLit = function (x, v) { return x.type === 'Num' && x.value === v; };
      if (e.op === '+' && isNumLit(R, 0)) { stats.algebraic++; return L; }
      if (e.op === '+' && isNumLit(L, 0)) { stats.algebraic++; return R; }
      if (e.op === '-' && isNumLit(R, 0)) { stats.algebraic++; return L; }
      if (e.op === '*' && isNumLit(R, 1)) { stats.algebraic++; return L; }
      if (e.op === '*' && isNumLit(L, 1)) { stats.algebraic++; return R; }
      if (e.op === '*' && isNumLit(R, 0) && isPure(L)) { stats.algebraic++; return makeLiteral(0, e.line); }
      if (e.op === '*' && isNumLit(L, 0) && isPure(R)) { stats.algebraic++; return makeLiteral(0, e.line); }
      if (e.op === '/' && isNumLit(R, 1)) { stats.algebraic++; return L; }
      if (e.op === '**' && isNumLit(R, 1)) { stats.algebraic++; return L; }
      if (e.op === '**' && isNumLit(R, 0) && isPure(L)) { stats.algebraic++; return makeLiteral(1, e.line); }
      if (e.op === '==' && exprEqual(L, R) && isPure(L)) { stats.algebraic++; return makeLiteral(true, e.line); }
      if (e.op === '!=' && exprEqual(L, R) && isPure(L)) { stats.algebraic++; return makeLiteral(false, e.line); }
      // strength reduction
      if (e.op === '*' && isNumLit(R, 2) && isPure(L)) {
        stats.strength++;
        return { type: 'Binary', op: '+', left: L, right: clone(L), line: e.line };
      }
      if (e.op === '**' && isNumLit(R, 2) && isPure(L)) {
        stats.strength++;
        return { type: 'Binary', op: '*', left: L, right: clone(L), line: e.line };
      }
    }
    if (e.type === 'Unary' && e.arg.type === 'Unary' && e.arg.op === e.op && (e.op === '-' || e.op === '!')) {
      stats.algebraic++;
      return e.op === '!' ? { type: 'Call', callee: { type: 'Ident', name: 'bool', line: e.line }, args: [e.arg.arg], line: e.line } : e.arg.arg;
    }
    if (e.type === 'Call' && e.callee.type === 'Ident' && e.callee.name === 'pow' &&
        e.args.length === 2 && e.args[1].type === 'Num' && e.args[1].value === 2 && isPure(e.args[0])) {
      stats.strength++;
      return { type: 'Binary', op: '*', left: e.args[0], right: clone(e.args[0]), line: e.line };
    }
    if (e.type === 'Call' && e.callee.type === 'Ident' && e.callee.name === 'len' &&
        (e.args[0].type === 'Str' || e.args[0].type === 'ArrayLit')) {
      stats.constantFold++;
      return makeLiteral(e.args[0].type === 'Str' ? e.args[0].value.length : e.args[0].elems.length, e.line);
    }
    return e;
  }
  function optStmt(s, consts) {
    switch (s.type) {
      case 'Block': s.body = optBlock(s.body, consts); return s;
      case 'Let': if (s.init) s.init = optExpr(s.init, consts); return s;
      case 'FnDecl': s.body = optBlock(s.body, consts); return s;
      case 'ExprStmt': s.expr = optExpr(s.expr, consts); return s;
      case 'If':
        s.test = optExpr(s.test, consts);
        s.cons = optStmt(s.cons, consts);
        if (s.alt) s.alt = optStmt(s.alt, consts);
        if (isLiteral(s.test)) {
          stats.deadBranch++;
          return truthy(literalValue(s.test)) ? s.cons : (s.alt || { type: 'Block', body: [], line: s.line });
        }
        return s;
      case 'While':
        s.test = optExpr(s.test, consts);
        s.body = optStmt(s.body, consts);
        if (isLiteral(s.test) && !truthy(literalValue(s.test))) {
          stats.deadBranch++;
          return { type: 'Block', body: [], line: s.line };
        }
        return s;
      case 'For':
        if (s.init) s.init = optStmt(s.init, consts);
        if (s.test) s.test = optExpr(s.test, consts);
        if (s.update) s.update = optExpr(s.update, consts);
        s.body = optStmt(s.body, consts);
        return s;
      case 'ForIn':
        s.iter = optExpr(s.iter, consts);
        s.body = optStmt(s.body, consts);
        return s;
      case 'Return': if (s.value) s.value = optExpr(s.value, consts); return s;
      default: return s;
    }
  }
  function optBlock(stmts, consts) {
    var out = stmts.map(function (s) { return optStmt(s, consts); });
    // dead let elimination: name never read anywhere in whole program
    var reads = {};
    walk(ast, function (n) { if (n.type === 'Ident') reads[n.name] = (reads[n.name] || 0) + 1; });
    out = out.filter(function (s) {
      if (s.type === 'Let' && !reads[s.name] && (!s.init || isPure(s.init))) { stats.deadLet++; return false; }
      return true;
    });
    // unreachable after return/break/continue
    var cut = out.length;
    for (var i = 0; i < out.length; i++) {
      if (['Return','Break','Continue'].indexOf(out[i].type) >= 0) { cut = i + 1; break; }
    }
    if (cut < out.length) { stats.deadBranch += out.length - cut; out = out.slice(0, cut); }
    return out;
  }
  var before = astStats(ast).nodes;
  for (var pass = 0; pass < 4; pass++) {
    stats.passes++;
    var consts = opts.noConstProp ? {} : collectConstProp();
    var snapshot = JSON.stringify(ast);
    ast.body = optBlock(ast.body, consts);
    if (JSON.stringify(ast) === snapshot) break;
  }
  return { ast: ast, stats: stats, nodesBefore: before, nodesAfter: astStats(ast).nodes,
    source: printStmt(ast, '') + '\n' };
}

/* Peephole pass over bytecode (with jump-target remapping). */
function peephole(codeObject) {
  var totalRemoved = 0;
  function process(code) {
    for (var iter = 0; iter < 5; iter++) {
      var remove = {}, changed = false;
      var jumpTargets = {};
      code.code.forEach(function (ins) {
        if (ins.op.indexOf('JUMP') === 0 || ins.op === 'ITER_NEXT') jumpTargets[ins.arg] = 1;
      });
      for (var i = 0; i < code.code.length; i++) {
        var ins = code.code[i], nx = code.code[i + 1];
        if (!nx || jumpTargets[i + 1]) continue;
        if ((ins.op === 'CONST' || ins.op === 'DUP') && nx.op === 'POP') { remove[i] = 1; remove[i + 1] = 1; changed = true; i++; continue; }
        if (ins.op === 'JUMP' && ins.arg === i + 1) { remove[i] = 1; changed = true; continue; }
        if ((ins.op === 'NEG' || ins.op === 'NOT') && nx.op === ins.op && ins.op === 'NEG') {
          remove[i] = 1; remove[i + 1] = 1; changed = true; i++; continue;
        }
        if (ins.op === 'CONST' && nx.op === 'JUMP_IF_FALSE' || ins.op === 'CONST' && nx.op === 'JUMP_IF_TRUE') {
          var v = code.constants[ins.arg];
          var take = nx.op === 'JUMP_IF_FALSE' ? !truthy(v) : truthy(v);
          if (take) { code.code[i] = { op: 'JUMP', arg: nx.arg, line: nx.line }; remove[i + 1] = 1; }
          else { remove[i] = 1; remove[i + 1] = 1; }
          changed = true; i++; continue;
        }
        var nn = code.code[i + 2];
        if (ins.op === 'CONST' && nx.op === 'CONST' && nn && OPCODE_BIN[nn.op] && !jumpTargets[i + 2]) {
          try {
            var folded = applyBinary(OPCODE_BIN[nn.op], code.constants[ins.arg], code.constants[nx.arg], nn.line);
            if (folded === null || ['number','string','boolean'].indexOf(typeof folded) >= 0) {
              code.code[i] = { op: 'CONST', arg: code.addConst(folded), line: nn.line };
              remove[i + 1] = 1; remove[i + 2] = 1; changed = true; i += 2; continue;
            }
          } catch (e) { /* keep runtime error */ }
        }
      }
      if (!changed) break;
      var map = {}, newCode = [];
      code.code.forEach(function (ins2, idx) {
        map[idx] = newCode.length;
        if (!remove[idx]) newCode.push(ins2);
      });
      map[code.code.length] = newCode.length;
      newCode.forEach(function (ins2) {
        if (ins2.op.indexOf('JUMP') === 0 || ins2.op === 'ITER_NEXT') ins2.arg = map[ins2.arg];
      });
      totalRemoved += code.code.length - newCode.length;
      code.code = newCode;
    }
    code.constants.forEach(function (c) { if (c && c.__code) process(c); });
  }
  process(codeObject);
  return { removed: totalRemoved };
}

/* ============================== type inference + lint ============================== */
function inferTypes(ast) {
  var warnings = [], types = {};
  function inferExpr(e, env) {
    if (!e) return 'null';
    switch (e.type) {
      case 'Num': return 'number';
      case 'Str': return 'string';
      case 'Bool': return 'boolean';
      case 'Null': return 'null';
      case 'ArrayLit': return 'array';
      case 'ObjLit': return 'object';
      case 'FnExpr': return 'function';
      case 'Ident': return env[e.name] || types[e.name] || 'unknown';
      case 'Unary': return e.op === '!' ? 'boolean' : 'number';
      case 'Prefix': case 'Postfix': return 'number';
      case 'Logical': {
        var lt = inferExpr(e.left, env), rt = inferExpr(e.right, env);
        return lt === rt ? lt : 'unknown';
      }
      case 'Binary': {
        var a = inferExpr(e.left, env), b = inferExpr(e.right, env);
        if (['==','!=','<','<=','>','>='].indexOf(e.op) >= 0) {
          if (a !== 'unknown' && b !== 'unknown' && a !== b && e.op !== '==' && e.op !== '!=')
            warnings.push({ code: 'W009', line: e.line, message: 'comparing ' + a + ' with ' + b });
          return 'boolean';
        }
        if (e.op === '+') {
          if (a === 'string' || b === 'string') return 'string';
          if (a === 'array' && b === 'array') return 'array';
          if ((a !== 'unknown' && a !== 'number') || (b !== 'unknown' && b !== 'number'))
            warnings.push({ code: 'W009', line: e.line, message: 'adding ' + a + ' and ' + b });
          return 'number';
        }
        if ((a !== 'unknown' && a !== 'number') || (b !== 'unknown' && b !== 'number'))
          warnings.push({ code: 'W009', line: e.line, message: 'operator ' + e.op + ' on ' + a + ' and ' + b });
        return 'number';
      }
      case 'Cond': {
        inferExpr(e.test, env);
        var t1 = inferExpr(e.then, env), t2 = inferExpr(e.els, env);
        return t1 === t2 ? t1 : 'unknown';
      }
      case 'Call': {
        e.args.forEach(function (x) { inferExpr(x, env); });
        if (e.callee.type === 'Ident') {
          var ret = { len:'number', type:'string', str:'string', num:'number', int:'number',
            bool:'boolean', abs:'number', sqrt:'number', floor:'number', ceil:'number',
            round:'number', min:'number', max:'number', pow:'number', upper:'string',
            lower:'string', trim:'string', join:'string', split:'array', range:'array',
            keys:'array', values:'array', sort:'array', reverse:'array', map:'array',
            filter:'array', contains:'boolean', has:'boolean', print:'null' };
          return ret[e.callee.name] || 'unknown';
        }
        inferExpr(e.callee, env);
        return 'unknown';
      }
      case 'Index': inferExpr(e.object, env); inferExpr(e.index, env); return 'unknown';
      case 'Member': inferExpr(e.object, env); return e.prop === 'length' ? 'number' : 'unknown';
      case 'Assign': {
        var vt = inferExpr(e.value, env);
        if (e.target.type === 'Ident') env[e.target.name] = vt;
        return vt;
      }
      default: return 'unknown';
    }
  }
  function visitBlock(stmts, env) {
    stmts.forEach(function (s) { visitStmt(s, env); });
  }
  function visitStmt(s, env) {
    switch (s.type) {
      case 'Block': visitBlock(s.body, Object.assign({}, env)); break;
      case 'Let': {
        var t = s.init ? inferExpr(s.init, env) : 'null';
        env[s.name] = t; types[s.name] = t; break;
      }
      case 'FnDecl': {
        env[s.name] = 'function'; types[s.name] = 'function';
        var fenv = Object.assign({}, env);
        s.params.forEach(function (p) { fenv[p] = 'unknown'; });
        visitBlock(s.body, fenv);
        break;
      }
      case 'If': inferExpr(s.test, env); visitStmt(s.cons, env); if (s.alt) visitStmt(s.alt, env); break;
      case 'While': inferExpr(s.test, env); visitStmt(s.body, env); break;
      case 'For':
        if (s.init) visitStmt(s.init, env);
        if (s.test) inferExpr(s.test, env);
        if (s.update) inferExpr(s.update, env);
        visitStmt(s.body, env); break;
      case 'ForIn': {
        var it = inferExpr(s.iter, env);
        var ienv = Object.assign({}, env);
        ienv[s.name] = it === 'string' ? 'string' : 'unknown';
        visitStmt(s.body, ienv); break;
      }
      case 'Return': if (s.value) inferExpr(s.value, env); break;
      case 'ExprStmt': inferExpr(s.expr, env); break;
    }
  }
  visitBlock(ast.body, {});
  return { types: types, warnings: warnings };
}

function lint(source) {
  var ast = typeof source === 'string' ? parse(source) : source;
  var issues = [];
  var reads = {};
  walk(ast, function (n) { if (n.type === 'Ident') reads[n.name] = (reads[n.name] || 0) + 1; });
  function hasBreakOrReturn(stmts) {
    var found = false;
    walk(stmts, function (n) { if (n.type === 'Break' || n.type === 'Return') found = true; });
    return found;
  }
  function visitBlock(stmts, scopes, depth) {
    var scope = {};
    scopes.push(scope);
    // predeclare functions for shadow checks
    stmts.forEach(function (s, idx) {
      if (idx > 0 && ['Return','Break','Continue'].indexOf(stmts[idx - 1].type) >= 0 && idx === cutIndex(stmts))
        issues.push({ code: 'W003', line: s.line, message: 'unreachable code after ' + stmts[idx - 1].type.toLowerCase() });
      visitStmt(s, scopes, depth, scope);
    });
    scopes.pop();
  }
  function cutIndex(stmts) {
    for (var i = 0; i < stmts.length; i++)
      if (['Return','Break','Continue'].indexOf(stmts[i].type) >= 0) return i + 1;
    return -1;
  }
  function declare(name, line, scopes, scope) {
    if (scope[name]) issues.push({ code: 'W010', line: line, message: '"' + name + '" redeclared in same scope' });
    for (var i = 0; i < scopes.length - 1; i++)
      if (scopes[i][name]) { issues.push({ code: 'W002', line: line, message: '"' + name + '" shadows an outer variable' }); break; }
    scope[name] = line;
  }
  function visitStmt(s, scopes, depth, scope) {
    if (depth > 4) issues.push({ code: 'W007', line: s.line, message: 'nesting depth ' + depth });
    switch (s.type) {
      case 'Block': visitBlock(s.body, scopes, depth + 1); break;
      case 'Let':
        declare(s.name, s.line, scopes, scope);
        if (!reads[s.name] && s.name[0] !== '_')
          issues.push({ code: 'W001', line: s.line, message: 'unused variable "' + s.name + '"' });
        if (s.init) visitExpr(s.init, scopes, depth);
        break;
      case 'FnDecl': {
        declare(s.name, s.line, scopes, scope);
        var count = 0; walk(s.body, function (n) { if (['Let','ExprStmt','If','While','For','Return'].indexOf(n.type) >= 0) count++; });
        if (count > 40) issues.push({ code: 'W008', line: s.line, message: 'function "' + s.name + '" has ' + count + ' statements' });
        var fscope = {}; s.params.forEach(function (p) { fscope[p] = s.line; });
        scopes.push(fscope); visitBlockInner(s.body, scopes, depth + 1); scopes.pop();
        break;
      }
      case 'If':
        if (isLiteral(s.test)) issues.push({ code: 'W004', line: s.line, message: 'constant if condition' });
        visitExpr(s.test, scopes, depth);
        visitStmt(s.cons, scopes, depth + 1, scope);
        if (s.alt) visitStmt(s.alt, scopes, depth + 1, scope);
        break;
      case 'While':
        if (isLiteral(s.test)) {
          issues.push({ code: 'W004', line: s.line, message: 'constant while condition' });
          if (truthy(literalValue(s.test)) && !hasBreakOrReturn(s.body))
            issues.push({ code: 'W005', line: s.line, message: 'while(true) with no break/return' });
        }
        visitExpr(s.test, scopes, depth);
        visitStmt(s.body, scopes, depth + 1, scope);
        break;
      case 'For':
        if (s.init) visitStmt(s.init, scopes, depth, scope);
        if (s.test) visitExpr(s.test, scopes, depth);
        if (s.update) visitExpr(s.update, scopes, depth);
        visitStmt(s.body, scopes, depth + 1, scope);
        break;
      case 'ForIn':
        visitExpr(s.iter, scopes, depth);
        visitStmt(s.body, scopes, depth + 1, scope);
        break;
      case 'Return': if (s.value) visitExpr(s.value, scopes, depth); break;
      case 'ExprStmt': visitExpr(s.expr, scopes, depth); break;
    }
  }
  function visitBlockInner(stmts, scopes, depth) {
    var scope = {}; scopes.push(scope);
    stmts.forEach(function (s) { visitStmt(s, scopes, depth, scope); });
    scopes.pop();
  }
  function visitExpr(e, scopes, depth) {
    if (!e || typeof e !== 'object') return;
    if (e.type === 'Binary') {
      [e.left, e.right].forEach(function (side) {
        if (side.type === 'Num' && Math.abs(side.value) > 100 && !Number.isInteger(side.value) === false)
          issues.push({ code: 'W006', line: side.line, message: 'magic number ' + side.value });
      });
    }
    if (e.type === 'FnExpr') {
      var fscope = {}; e.params.forEach(function (p) { fscope[p] = e.line; });
      scopes.push(fscope); visitBlockInner(e.body, scopes, depth + 1); scopes.pop();
      return;
    }
    Object.keys(e).forEach(function (k) {
      var v = e[k];
      if (Array.isArray(v)) v.forEach(function (x) { if (x && x.type) visitExpr(x, scopes, depth); else if (x && x.value && x.value.type) visitExpr(x.value, scopes, depth); });
      else if (v && typeof v === 'object' && v.type) visitExpr(v, scopes, depth);
    });
  }
  visitBlock(ast.body, [], 0);
  inferTypes(ast).warnings.forEach(function (w) { issues.push(w); });
  issues.sort(function (a, b) { return a.line - b.line; });
  return issues;
}

/* ============================== JIT: AST -> JS transpiler ============================== */
/* Tier-2 compilation: the same AST is transpiled to native JS and built
   with the Function constructor, so V8/JSC JIT-compiles it. Variables are
   alpha-renamed per scope; Sing semantics that differ from JS (string
   concat formatting, deep equality, bounds checks, division by zero,
   method sugar) route through __rt helpers. */
function transpileToJS(ast) {
  var counter = 0, scopes = [Object.create(null)];
  function fresh(name) { return '__v' + (counter++) + '_' + name.replace(/[^A-Za-z0-9_$]/g, '_'); }
  function declare(name) {
    var js = fresh(name);
    scopes[scopes.length - 1][name] = js;
    return js;
  }
  function resolve(name) {
    for (var i = scopes.length - 1; i >= 0; i--)
      if (name in scopes[i]) return scopes[i][name];
    return '__rt.env.' + name; // stdlib / PI / E / TAU (throws at runtime if absent via helper below)
  }
  function resolveRead(name, line) {
    for (var i = scopes.length - 1; i >= 0; i--)
      if (name in scopes[i]) return scopes[i][name];
    return '__rt.lookup(' + JSON.stringify(name) + ',' + (line || 0) + ')';
  }
  function ind(n) { return new Array(n + 1).join('  '); }
  function expr(e) {
    switch (e.type) {
      case 'Num': return '(' + e.value + ')';
      case 'Str': return JSON.stringify(e.value);
      case 'Bool': return e.value ? 'true' : 'false';
      case 'Null': return 'null';
      case 'Ident': return resolveRead(e.name, e.line);
      case 'ArrayLit': return '[' + e.elems.map(expr).join(', ') + ']';
      case 'ObjLit': return '({' + e.props.map(function (p) {
        return JSON.stringify(p.key) + ': ' + expr(p.value); }).join(', ') + '})';
      case 'FnExpr': return fnExpr(e.name, e.params, e.body);
      case 'Unary': return e.op === '!' ? '(!' + expr(e.arg) + ')' :
        '__rt.unary(' + JSON.stringify(e.op) + ', ' + expr(e.arg) + ', ' + e.line + ')';
      case 'Prefix': return '(' + (e.op === '++' ? '++' : '--') + resolve(e.arg.name) + ')';
      case 'Postfix': return '(' + resolve(e.arg.name) + (e.op === '++' ? '++' : '--') + ')';
      case 'Logical': return '(' + expr(e.left) + ' ' + e.op + ' ' + expr(e.right) + ')';
      case 'Binary': {
        var l = expr(e.left), r = expr(e.right);
        if (e.op === '+') return '__rt.add(' + l + ', ' + r + ', ' + e.line + ')';
        if (e.op === '==') return '__rt.eq(' + l + ', ' + r + ')';
        if (e.op === '!=') return '(!__rt.eq(' + l + ', ' + r + '))';
        if (e.op === '/' || e.op === '%') return '__rt.divmod(' + JSON.stringify(e.op) + ', ' + l + ', ' + r + ', ' + e.line + ')';
        if (e.op === '**') return 'Math.pow(' + l + ', ' + r + ')';
        return '__rt.cmp(' + JSON.stringify(e.op) + ', ' + l + ', ' + r + ', ' + e.line + ')';
      }
      case 'Cond': return '(' + expr(e.test) + ' ? ' + expr(e.then) + ' : ' + expr(e.els) + ')';
      case 'Call': return '__rt.call(' + expr(e.callee) + ', [' +
        e.args.map(expr).join(', ') + '], ' + e.line + ')';
      case 'Index': return '__rt.index(' + expr(e.object) + ', ' + expr(e.index) + ', ' + e.line + ')';
      case 'Member': return '__rt.member(' + expr(e.object) + ', ' + JSON.stringify(e.prop) + ', ' + e.line + ')';
      case 'Assign': {
        if (e.target.type === 'Ident') {
          var target = resolve(e.target.name);
          if (e.op === '=') return '(' + target + ' = ' + expr(e.value) + ')';
          var cur = resolveRead(e.target.name, e.line);
          return '(' + target + ' = ' + expr({ type: 'Binary', op: e.op.slice(0, -1),
            left: { type: 'Ident', name: e.target.name, line: e.line }, right: e.value, line: e.line }) + ')';
        }
        if (e.target.type === 'Index') {
          var val = e.op === '=' ? expr(e.value) :
            expr({ type: 'Binary', op: e.op.slice(0, -1), left: e.target, right: e.value, line: e.line });
          return '__rt.setIndex(' + expr(e.target.object) + ', ' + expr(e.target.index) + ', ' + val + ', ' + e.line + ')';
        }
        var mval = e.op === '=' ? expr(e.value) :
          expr({ type: 'Binary', op: e.op.slice(0, -1), left: e.target, right: e.value, line: e.line });
        return '__rt.setMember(' + expr(e.target.object) + ', ' + JSON.stringify(e.target.prop) + ', ' + mval + ', ' + e.line + ')';
      }
      default: throw SingError('E301', 'JIT cannot transpile ' + e.type, e.line);
    }
  }
  function fnExpr(name, params, body) {
    scopes.push(Object.create(null));
    var jsParams = params.map(function (p) { return declare(p); });
    var selfName = name ? declare(name) : null;
    var bodyJs = block(body, 1);
    scopes.pop();
    return '(function ' + (selfName || '') + '(' + jsParams.join(', ') + ') {\n' + bodyJs + '\n})';
  }
  function block(stmts, depth) {
    scopes.push(Object.create(null));
    // hoist function declarations (mutual recursion)
    stmts.forEach(function (s) { if (s.type === 'FnDecl') declare(s.name); });
    var lines = stmts.map(function (s) { return stmt(s, depth); });
    scopes.pop();
    return lines.join('\n');
  }
  function stmt(s, depth) {
    var p = ind(depth);
    switch (s.type) {
      case 'Block': return p + '{\n' + block(s.body, depth + 1) + '\n' + p + '}';
      case 'Let': {
        var js = declare(s.name);
        return p + (s.kind === 'const' ? 'const ' : 'let ') + js + ' = ' +
          (s.init ? expr(s.init) : 'null') + ';';
      }
      case 'FnDecl': {
        var jsName = resolve(s.name);
        scopes.push(Object.create(null));
        var jsParams = s.params.map(function (x) { return declare(x); });
        var bodyJs = block(s.body, depth + 1);
        scopes.pop();
        return p + 'function ' + jsName + '(' + jsParams.join(', ') + ') {\n' + bodyJs + '\n' + p + '}';
      }
      case 'ExprStmt': return p + expr(s.expr) + ';';
      case 'If': return p + 'if (' + expr(s.test) + ') ' + stmtOrBlock(s.cons, depth) +
        (s.alt ? '\n' + p + 'else ' + stmtOrBlock(s.alt, depth) : '');
      case 'While': return p + 'while (' + expr(s.test) + ') { __rt.tick(' + s.line + '); ' +
        '\n' + stmtInner(s.body, depth + 1) + '\n' + p + '}';
      case 'For': {
        scopes.push(Object.create(null));
        var init = s.init ? stmt(s.init, 0).trim().replace(/;$/, '') : '';
        var test = s.test ? expr(s.test) : 'true';
        var update = s.update ? expr(s.update) : '';
        var bodyJs2 = stmtInner(s.body, depth + 1);
        scopes.pop();
        return p + 'for (' + init + '; ' + test + '; ' + update + ') { __rt.tick(' + s.line + ');\n' +
          bodyJs2 + '\n' + p + '}';
      }
      case 'ForIn': {
        var iterJs = expr(s.iter);
        scopes.push(Object.create(null));
        var varJs = declare(s.name);
        var bodyJs3 = stmtInner(s.body, depth + 1);
        scopes.pop();
        return p + 'for (const ' + varJs + ' of __rt.items(' + iterJs + ', ' + s.line + ')) { __rt.tick(' + s.line + ');\n' +
          bodyJs3 + '\n' + p + '}';
      }
      case 'Return': return p + 'return ' + (s.value ? expr(s.value) : 'null') + ';';
      case 'Break': return p + 'break;';
      case 'Continue': return p + 'continue;';
      default: throw SingError('E301', 'JIT cannot transpile statement ' + s.type, s.line);
    }
  }
  function stmtOrBlock(s, depth) {
    if (s.type === 'Block') return '{\n' + block(s.body, depth + 1) + '\n' + ind(depth) + '}';
    return '{\n' + stmt(s, depth + 1) + '\n' + ind(depth) + '}';
  }
  function stmtInner(s, depth) {
    if (s.type === 'Block') return block(s.body, depth);
    return stmt(s, depth);
  }
  // top level: capture exported names
  var exportNames = [];
  ast.body.forEach(function (s) {
    if (s.type === 'Let' || s.type === 'FnDecl') exportNames.push(s.name);
  });
  var bodyJs = block(ast.body, 0);
  // resolve export js-names: they were declared in block scope; re-derive by
  // scanning generated code is fragile — instead block() scope is gone.
  // Workaround: transpile again is wasteful; export via __rt.exports filled
  // by appended assignments referencing... see compileJIT note.
  return { js: bodyJs, exports: exportNames };
}
function makeJitRuntime(opts) {
  opts = opts || {};
  var output = [];
  var ctx = { output: output, seed: opts.seed || 12345, rng: makeRng(opts.seed || 12345),
    inputs: (opts.inputs || []).slice(), steps: 0, callValue: null };
  var env = {};
  Object.keys(STDLIB).forEach(function (name) {
    var spec = STDLIB[name];
    env[name] = function () {
      var args = Array.prototype.slice.call(arguments);
      if (args.length < spec.arity[0] || args.length > spec.arity[1])
        throw SingError('E204', name + '() arity mismatch');
      return spec.fn(ctx, args, 0);
    };
    env[name].__singName = name;
  });
  env.PI = Math.PI; env.E = Math.E; env.TAU = Math.PI * 2;
  var maxSteps = opts.maxSteps || 200000000, steps = 0;
  var rt = {
    env: env, output: output, ctx: ctx,
    lookup: function (name, line) {
      if (name in env) return env[name];
      throw SingError('E201', 'undefined variable "' + name + '"', line);
    },
    tick: function (line) {
      if (++steps > maxSteps) throw SingError('E208', 'JIT step limit exceeded', line);
    },
    add: function (l, r, line) { return applyBinary('+', l, r, line); },
    eq: function (l, r) { return deepEqual(l, r); },
    divmod: function (op, l, r, line) { return applyBinary(op, l, r, line); },
    cmp: function (op, l, r, line) {
      if (op === '-' || op === '*') return applyBinary(op, l, r, line);
      return applyBinary(op, l, r, line);
    },
    unary: function (op, v, line) {
      if (typeof v !== 'number') throw SingError('E207', 'unary ' + op + ' needs a number', line);
      return op === '-' ? -v : v;
    },
    call: function (callee, args, line, trimArgs) {
      if (typeof callee === 'function') {
        // arity check for transpiled/builtin JS functions
        if (callee.__singName) return callee.apply(null, args);
        if (trimArgs && args.length > callee.length) args = args.slice(0, callee.length);
        if (args.length !== callee.length)
          throw SingError('E204', 'function expects ' + callee.length + ' arguments, got ' + args.length, line);
        return callee.apply(null, args);
      }
      if (callee && callee.__fn && callee.builtin) return callee.call(args, line);
      throw SingError('E203', 'attempted to call ' + typeName(callee) + ' as a function', line);
    },
    index: function (o, i, line) { return indexValue(o, i, line); },
    member: function (o, prop, line) {
      var v = memberValue(o, prop, ctx, line);
      if (v && v.__fn && v.builtin) {
        var f = function () { return v.call(Array.prototype.slice.call(arguments), line); };
        f.__singName = prop; return f;
      }
      return v;
    },
    setIndex: function (o, i, v, line) {
      if (Array.isArray(o)) {
        var ix = Math.trunc(i); if (ix < 0) ix += o.length;
        if (ix < 0 || ix > o.length) throw SingError('E206', 'index out of range for assignment', line);
        o[ix] = v; return v;
      }
      if (o && typeof o === 'object') { o[String(i)] = v; return v; }
      throw SingError('E207', 'cannot index-assign ' + typeName(o), line);
    },
    setMember: function (o, prop, v, line) {
      if (!o || typeof o !== 'object' || Array.isArray(o))
        throw SingError('E207', 'cannot set .' + prop + ' on ' + typeName(o), line);
      o[prop] = v; return v;
    },
    items: function (iter, line) {
      if (Array.isArray(iter)) return iter.slice();
      if (typeof iter === 'string') return iter.split('');
      if (iter && typeof iter === 'object') return Object.keys(iter);
      throw SingError('E211', 'cannot iterate ' + typeName(iter), line);
    }
  };
  ctx.callValue = function (fn, args, line) { return rt.call(fn, args, line, true); };
  rt.getSteps = function () { return steps; };
  return rt;
}
function compileJIT(source, opts) {
  var ast = typeof source === 'string' ? parse(source) : source;
  if (opts && opts.optimize) ast = optimize(ast).ast;
  var t = transpileToJS(ast);
  var fn = new Function('__rt', '"use strict";\n' + t.js + '\n');
  return {
    js: t.js, ast: ast,
    run: function (runOpts) {
      var rt = makeJitRuntime(Object.assign({}, opts, runOpts));
      var t0 = Date.now();
      fn(rt);
      return { output: rt.output, ms: Date.now() - t0, steps: rt.getSteps(), runtime: rt };
    }
  };
}
/* Tiered execution: profile on the VM, then JIT-compile hot programs. */
function tieredRun(source, opts) {
  opts = opts || {};
  var threshold = opts.hotThreshold || 50;
  var vmRes = runVM(source, opts);
  var hot = Object.keys(vmRes.profile.calls).filter(function (k) {
    return vmRes.profile.calls[k] >= threshold;
  });
  var report = { tier: 1, vm: vmRes, hotFunctions: hot, profile: vmRes.profile, jit: null };
  if (hot.length || opts.forceJIT) {
    var jit = compileJIT(source, opts);
    var jitRes = jit.run(opts);
    report.tier = 2; report.jit = jitRes; report.jitJS = jit.js;
    report.outputsMatch = JSON.stringify(jitRes.output) === JSON.stringify(vmRes.output);
  }
  return report;
}
function benchmark(source, opts) {
  opts = opts || {};
  var reps = opts.reps || 3, modes = {};
  [['interpreter', function () { return interpret(source, opts); }],
   ['vm', function () { return runVM(source, opts); }],
   ['vm+opt', function () { return runVM(source, Object.assign({}, opts, { optimize: true, peephole: true })); }],
   ['jit', function () { return compileJIT(source, opts).run(opts); }]].forEach(function (pair) {
    var best = Infinity, out = null, err = null;
    for (var i = 0; i < reps; i++) {
      var t0 = Date.now();
      try { out = pair[1]().output; } catch (e) { err = e; break; }
      var ms = Date.now() - t0;
      if (ms < best) best = ms;
    }
    modes[pair[0]] = { ms: err ? null : best, output: out, error: err ? err.message : null };
  });
  var base = modes.interpreter.ms || 1;
  Object.keys(modes).forEach(function (k) {
    modes[k].speedupVsInterpreter = modes[k].ms === null ? null :
      Math.round((base / Math.max(modes[k].ms, 0.01)) * 100) / 100;
  });
  return modes;
}

/* ============================== mark-sweep GC simulator ============================== */
function GCHeap(capacity) {
  this.capacity = capacity || 100000;
  this.objects = new Map(); this.roots = new Set();
  this.nextId = 1; this.usedBytes = 0;
  this.stats = { allocations: 0, collections: 0, freedObjects: 0, freedBytes: 0,
    promoted: 0, minorCollections: 0, majorCollections: 0, peakBytes: 0 };
  this.gray = []; this.marking = false;
  this._valueIds = new WeakMap(); this._values = new Map();
}
GCHeap.prototype.alloc = function (kind, size, refs, id) {
  size = size || 16;
  if (this.usedBytes + size > this.capacity)
    throw SingError('E502', 'heap exhausted: ' + (this.usedBytes + size) + ' > ' + this.capacity + ' bytes');
  var oid = id !== undefined ? id : this.nextId++;
  if (typeof oid === 'number' && oid >= this.nextId) this.nextId = oid + 1;
  var obj = { id: oid, kind: kind || 'object', size: size,
    refs: new Set(refs || []), marked: false, gen: 0, age: 0, color: 'white' };
  this.objects.set(oid, obj);
  this.usedBytes += size; this.stats.allocations++;
  if (this.usedBytes > this.stats.peakBytes) this.stats.peakBytes = this.usedBytes;
  if (this.marking) { obj.color = 'gray'; this.gray.push(oid); } // allocation during marking
  return oid;
};
GCHeap.prototype.trackValue = function (value) {
  if (!value || typeof value !== 'object') return null;
  if (this._valueIds.has(value)) return this._valueIds.get(value);
  var kind = Array.isArray(value) ? 'array' : (value.__fn ? 'function' : 'object');
  var size = 24 + (Array.isArray(value) ? value.length * 8 : Object.keys(value).length * 16);
  var id;
  try { id = this.alloc(kind, size, []); } catch (e) { return null; }
  this._valueIds.set(value, id); this._values.set(id, value);
  return id;
};
GCHeap.prototype.addRoot = function (id) { this.roots.add(id); };
GCHeap.prototype.removeRoot = function (id) { this.roots.delete(id); };
GCHeap.prototype.setRef = function (fromId, toId) {
  var o = this.objects.get(fromId);
  if (!o) throw SingError('E501', 'setRef from missing object ' + fromId);
  o.refs.add(toId);
  // Dijkstra write barrier: shade white target gray during marking
  if (this.marking) {
    var t = this.objects.get(toId);
    if (t && t.color === 'white') { t.color = 'gray'; this.gray.push(toId); }
  }
};
GCHeap.prototype.removeRef = function (fromId, toId) {
  var o = this.objects.get(fromId); if (o) o.refs.delete(toId);
};
GCHeap.prototype.markFromRoots = function () {
  var self = this, marked = 0;
  var stack = Array.from(this.roots);
  this.objects.forEach(function (o) { o.marked = false; o.color = 'white'; });
  while (stack.length) {
    var id = stack.pop(), obj = this.objects.get(id);
    if (!obj || obj.marked) continue;
    obj.marked = true; obj.color = 'black'; marked++;
    obj.refs.forEach(function (r) { stack.push(r); });
  }
  return marked;
};
GCHeap.prototype.collect = function (opts) {
  opts = opts || {};
  var before = this.objects.size, beforeBytes = this.usedBytes;
  var marked = this.markFromRoots();
  var freed = [], survivors = [];
  var self = this;
  Array.from(this.objects.values()).forEach(function (o) {
    if (!o.marked) {
      freed.push(o.id); self.usedBytes -= o.size;
      self.stats.freedObjects++; self.stats.freedBytes += o.size;
      self.objects.delete(o.id); self._values.delete(o.id);
    } else {
      o.age++;
      if (o.gen === 0 && o.age >= 2) { o.gen = 1; self.stats.promoted++; }
      survivors.push(o.id);
    }
  });
  this.stats.collections++;
  if (opts.major) this.stats.majorCollections++; else this.stats.minorCollections++;
  return { before: before, marked: marked, freed: freed, survivors: survivors,
    bytesBefore: beforeBytes, bytesAfter: this.usedBytes,
    freedBytes: beforeBytes - this.usedBytes, stats: Object.assign({}, this.stats) };
};
/* Tri-color incremental marking: bounded work per step. */
GCHeap.prototype.startMarking = function () {
  var self = this;
  this.marking = true; this.gray = [];
  this.objects.forEach(function (o) { o.color = 'white'; o.marked = false; });
  this.roots.forEach(function (id) {
    var o = self.objects.get(id);
    if (o && o.color === 'white') { o.color = 'gray'; self.gray.push(id); }
  });
  return this.gray.length;
};
GCHeap.prototype.markStep = function (budget) {
  budget = budget || 10;
  var processed = 0, self = this;
  while (this.gray.length && processed < budget) {
    var id = this.gray.pop(), obj = this.objects.get(id);
    if (!obj || obj.color === 'black') continue;
    obj.color = 'black'; obj.marked = true; processed++;
    obj.refs.forEach(function (r) {
      var t = self.objects.get(r);
      if (t && t.color === 'white') { t.color = 'gray'; self.gray.push(r); }
    });
  }
  var done = this.gray.length === 0;
  if (done) this.marking = false;
  return { processed: processed, grayRemaining: this.gray.length, done: done };
};
GCHeap.prototype.sweep = function () {
  var freed = [], self = this;
  Array.from(this.objects.values()).forEach(function (o) {
    if (o.color === 'white') {
      freed.push(o.id); self.usedBytes -= o.size;
      self.objects.delete(o.id); self.stats.freedObjects++; self.stats.freedBytes += o.size;
    } else { o.age++; if (o.gen === 0 && o.age >= 2) { o.gen = 1; self.stats.promoted++; } }
  });
  this.stats.collections++;
  return { freed: freed, survivors: Array.from(this.objects.keys()), bytesAfter: this.usedBytes };
};
GCHeap.prototype.layout = function () {
  // Linear heap layout with free gaps after sweep (fragmentation view).
  var addr = 0, blocks = [];
  Array.from(this.objects.values()).sort(function (a, b) {
    return String(a.id) < String(b.id) ? -1 : 1;
  }).forEach(function (o) {
    blocks.push({ id: o.id, kind: o.kind, addr: addr, size: o.size, gen: o.gen, age: o.age });
    addr += o.size;
  });
  return { blocks: blocks, usedBytes: this.usedBytes, capacity: this.capacity,
    utilization: this.capacity ? this.usedBytes / this.capacity : 0 };
};
GCHeap.prototype.compact = function () {
  var before = this.layout();
  var addr = 0;
  var moved = before.blocks.map(function (b) {
    var rec = { id: b.id, from: b.addr, to: addr, size: b.size };
    addr += b.size; return rec;
  });
  return { moved: moved.filter(function (m) { return m.from !== m.to; }),
    liveBytes: addr, fragmentationBefore: before.blocks.length ?
      1 - (this.usedBytes / Math.max(1, before.blocks[before.blocks.length - 1].addr +
        before.blocks[before.blocks.length - 1].size)) : 0 };
};
function runGCScenario(scenario) {
  var heap = new GCHeap(scenario.capacity || 1000000);
  (scenario.objects || []).forEach(function (o) {
    heap.alloc(o.kind || 'object', o.size || 16, o.refs || [], o.id);
  });
  (scenario.roots || []).forEach(function (r) { heap.addRoot(r); });
  (scenario.mutations || []).forEach(function (m) {
    if (m.op === 'addRoot') heap.addRoot(m.id);
    else if (m.op === 'removeRoot') heap.removeRoot(m.id);
    else if (m.op === 'setRef') heap.setRef(m.from, m.to);
    else if (m.op === 'removeRef') heap.removeRef(m.from, m.to);
    else if (m.op === 'alloc') heap.alloc(m.kind || 'object', m.size || 16, m.refs || [], m.id);
  });
  var result = heap.collect({ major: !!scenario.major });
  result.heap = heap;
  result.live = result.survivors.slice().sort(function (a, b) { return String(a) < String(b) ? -1 : 1; });
  result.dead = result.freed.slice().sort(function (a, b) { return String(a) < String(b) ? -1 : 1; });
  return result;
}
function gcStress(opts) {
  opts = opts || {};
  var heap = new GCHeap(opts.capacity || 10000000);
  var rng = makeRng(opts.seed || 7);
  var live = [], cycles = opts.cycles || 20, perCycle = opts.perCycle || 200;
  var history = [];
  for (var c = 0; c < cycles; c++) {
    for (var i = 0; i < perCycle; i++) {
      var refs = live.length && rng() < 0.3 ? [live[Math.floor(rng() * live.length)]] : [];
      var id = heap.alloc(rng() < 0.5 ? 'array' : 'object', 16 + Math.floor(rng() * 64), refs);
      if (rng() < 0.2) { heap.addRoot(id); live.push(id); }
      if (live.length > 50 && rng() < 0.3) heap.removeRoot(live.shift());
    }
    var res = heap.collect();
    live = live.filter(function (id) { return heap.objects.has(id); });
    history.push({ cycle: c, objects: heap.objects.size, bytes: heap.usedBytes,
      freed: res.freed.length, promoted: heap.stats.promoted });
  }
  return { heap: heap, history: history, stats: heap.stats };
}

/* ============================== WAT emitter ============================== */
var WAT_INSTRUCTIONS = [
  ['i32.const','Push i32 constant','(i32.const 42)'],['local.get','Push local','(local.get $x)'],
  ['local.set','Pop into local','(local.set $x)'],['local.tee','Set local, keep value','(local.tee $x)'],
  ['i32.add','Integer add','i32.add'],['i32.sub','Integer subtract','i32.sub'],
  ['i32.mul','Integer multiply','i32.mul'],['i32.div_s','Signed divide (traps on 0)','i32.div_s'],
  ['i32.rem_s','Signed remainder','i32.rem_s'],['i32.eq','Equality -> 0/1','i32.eq'],
  ['i32.ne','Inequality -> 0/1','i32.ne'],['i32.lt_s','Signed less-than','i32.lt_s'],
  ['i32.le_s','Signed less-or-equal','i32.le_s'],['i32.gt_s','Signed greater-than','i32.gt_s'],
  ['i32.ge_s','Signed greater-or-equal','i32.ge_s'],['i32.eqz','Equals zero -> 0/1','i32.eqz'],
  ['i32.and','Bitwise and','i32.and'],['i32.or','Bitwise or','i32.or'],
  ['i32.xor','Bitwise xor','i32.xor'],['i32.shl','Shift left','i32.shl'],
  ['i32.shr_s','Arithmetic shift right','i32.shr_s'],['call','Call function','(call $f)'],
  ['return','Return from function','return'],['drop','Discard top of stack','drop'],
  ['block','Structured block (br target)','(block $b ...)'],['loop','Structured loop (br = continue)','(loop $l ...)'],
  ['if','Conditional (then/else)','(if (then ...) (else ...))'],['br','Branch to label','(br $b)'],
  ['br_if','Conditional branch','(br_if $b)'],['unreachable','Trap','unreachable'],['nop','No operation','nop']
].map(function (r) { return { name: r[0], desc: r[1], example: r[2] }; });

function emitWAT(source) {
  var ast = typeof source === 'string' ? parse(source) : source;
  var fns = [], globals = [];
  ast.body.forEach(function (s) {
    if (s.type === 'FnDecl') fns.push(s);
    else if (s.type === 'Let' && s.init && s.init.type === 'Num')
      globals.push({ name: s.name, value: Math.trunc(s.init.value), mutable: s.kind === 'let' });
    else throw SingError('E401', 'WAT backend: top level may only contain fn declarations and numeric globals, found ' + s.type, s.line);
  });
  if (!fns.length) throw SingError('E401', 'WAT backend: no functions to compile');
  var fnNames = {};
  fns.forEach(function (f) { fnNames[f.name] = 1; });
  var out = ['(module'];
  globals.forEach(function (g) {
    out.push('  (global $' + g.name + ' (' + (g.mutable ? 'mut ' : '') + 'i32) (i32.const ' + g.value + '))');
  });
  fns.forEach(function (f) { out.push(emitWATFn(f, fnNames, globals)); });
  out.push(')');
  return out.join('\n') + '\n';
}
function emitWATFn(f, fnNames, globals) {
  var locals = {}, localOrder = [];
  f.params.forEach(function (p) { locals[p] = 1; });
  walk(f.body, function (n) {
    if (n.type === 'Let' && !locals[n.name]) { locals[n.name] = 1; localOrder.push(n.name); }
    if (n.type === 'ForIn') throw SingError('E401', 'WAT backend: for-in is not supported', n.line);
    if (n.type === 'FnExpr' || n.type === 'ArrayLit' || n.type === 'ObjLit' ||
        n.type === 'Str' || n.type === 'Member' || n.type === 'Index')
      throw SingError('E401', 'WAT backend: ' + n.type + ' is not integer-compilable', n.line);
  });
  var labelCounter = 0, lines = [];
  var globalNames = {}; globals.forEach(function (g) { globalNames[g.name] = 1; });
  function emit(s, depth) { lines.push(new Array(depth + 1).join('  ') + s); }
  function isLocal(name) { return !!locals[name]; }
  function loadVar(name, line) {
    if (isLocal(name)) return '(local.get $' + name + ')';
    if (globalNames[name]) return '(global.get $' + name + ')';
    throw SingError('E401', 'WAT backend: unknown variable "' + name + '"', line);
  }
  function storeVar(name, valueJs, line) {
    if (isLocal(name)) return '(local.set $' + name + ' ' + valueJs + ')';
    if (globalNames[name]) return '(global.set $' + name + ' ' + valueJs + ')';
    throw SingError('E401', 'WAT backend: unknown variable "' + name + '"', line);
  }
  var BIN_WAT = { '+': 'i32.add', '-': 'i32.sub', '*': 'i32.mul', '/': 'i32.div_s',
    '%': 'i32.rem_s', '==': 'i32.eq', '!=': 'i32.ne', '<': 'i32.lt_s', '<=': 'i32.le_s',
    '>': 'i32.gt_s', '>=': 'i32.ge_s' };
  function expr(e) {
    switch (e.type) {
      case 'Num': return '(i32.const ' + Math.trunc(e.value) + ')';
      case 'Bool': return '(i32.const ' + (e.value ? 1 : 0) + ')';
      case 'Ident': return loadVar(e.name, e.line);
      case 'Unary':
        if (e.op === '!') return '(i32.eqz ' + expr(e.arg) + ')';
        if (e.op === '-') return '(i32.sub (i32.const 0) ' + expr(e.arg) + ')';
        return expr(e.arg);
      case 'Binary': {
        if (e.op === '**') {
          // power via repeated multiplication helper pattern: only literal small exponents unrolled
          if (e.right.type === 'Num' && e.right.value >= 0 && e.right.value <= 8 && Number.isInteger(e.right.value)) {
            if (e.right.value === 0) return '(i32.const 1)';
            var parts = [];
            for (var i = 0; i < e.right.value; i++) parts.push(expr(e.left));
            var acc = parts[0];
            for (var j = 1; j < parts.length; j++) acc = '(i32.mul ' + acc + ' ' + parts[j] + ')';
            return acc;
          }
          throw SingError('E401', 'WAT backend: ** needs a small literal exponent', e.line);
        }
        return '(' + BIN_WAT[e.op] + ' ' + expr(e.left) + ' ' + expr(e.right) + ')';
      }
      case 'Logical': {
        var op = e.op === '&&' ? 'i32.and' : 'i32.or';
        return '(' + op + ' (i32.ne ' + expr(e.left) + ' (i32.const 0)) (i32.ne ' + expr(e.right) + ' (i32.const 0)))';
      }
      case 'Cond':
        return '(if (result i32) ' + expr(e.test) + ' (then ' + expr(e.then) + ') (else ' + expr(e.els) + '))';
      case 'Call': {
        if (e.callee.type !== 'Ident' || !fnNames[e.callee.name])
          throw SingError('E401', 'WAT backend: only calls to declared functions are supported', e.line);
        return '(call $' + e.callee.name + (e.args.length ? ' ' + e.args.map(expr).join(' ') : '') + ')';
      }
      case 'Assign': {
        if (e.target.type !== 'Ident') throw SingError('E401', 'WAT backend: assignment target must be a variable', e.line);
        var val = e.op === '=' ? expr(e.value) :
          expr({ type: 'Binary', op: e.op.slice(0, -1), left: e.target, right: e.value, line: e.line });
        // set then get, as a block producing i32
        return '(block (result i32) ' + storeVar(e.target.name, val, e.line) + ' ' + loadVar(e.target.name, e.line) + ')';
      }
      case 'Prefix': case 'Postfix': {
        var delta = e.op === '++' ? 'i32.add' : 'i32.sub';
        var upd = '(' + delta + ' ' + loadVar(e.arg.name, e.line) + ' (i32.const 1))';
        if (e.type === 'Prefix')
          return '(block (result i32) ' + storeVar(e.arg.name, upd, e.line) + ' ' + loadVar(e.arg.name, e.line) + ')';
        // postfix needs a temp: reuse a dedicated local
        if (!locals.__tmp) { locals.__tmp = 1; localOrder.push('__tmp'); }
        return '(block (result i32) (local.set $__tmp ' + loadVar(e.arg.name, e.line) + ') ' +
          storeVar(e.arg.name, upd, e.line) + ' (local.get $__tmp))';
      }
      default: throw SingError('E401', 'WAT backend: cannot compile ' + e.type, e.line);
    }
  }
  function stmt(s, depth, loops) {
    switch (s.type) {
      case 'Block': s.body.forEach(function (x) { stmt(x, depth, loops); }); break;
      case 'Let':
        emit(storeVar(s.name, s.init ? expr(s.init) : '(i32.const 0)', s.line), depth); break;
      case 'ExprStmt': emit('(drop ' + expr(s.expr) + ')', depth); break;
      case 'Return': emit(s.value ? '(return ' + expr(s.value) + ')' : '(return (i32.const 0))', depth); break;
      case 'If':
        emit('(if ' + expr(s.test), depth);
        emit('(then', depth + 1); stmt(s.cons, depth + 2, loops); emit(')', depth + 1);
        if (s.alt) { emit('(else', depth + 1); stmt(s.alt, depth + 2, loops); emit(')', depth + 1); }
        emit(')', depth);
        break;
      case 'While': {
        var id = labelCounter++;
        emit('(block $brk' + id, depth);
        emit('(loop $cont' + id, depth + 1);
        emit('(br_if $brk' + id + ' (i32.eqz ' + expr(s.test) + '))', depth + 2);
        stmt(s.body, depth + 2, loops.concat([{ brk: '$brk' + id, cont: '$cont' + id, onContinue: null }]));
        emit('(br $cont' + id + ')', depth + 2);
        emit(')', depth + 1); emit(')', depth);
        break;
      }
      case 'For': {
        if (s.init) stmt(s.init, depth, loops);
        var fid = labelCounter++;
        emit('(block $brk' + fid, depth);
        emit('(loop $cont' + fid, depth + 1);
        if (s.test) emit('(br_if $brk' + fid + ' (i32.eqz ' + expr(s.test) + '))', depth + 2);
        var onCont = s.update ? '(drop ' + expr(s.update) + ')' : null;
        stmt(s.body, depth + 2, loops.concat([{ brk: '$brk' + fid, cont: '$cont' + fid, onContinue: onCont }]));
        if (onCont) emit(onCont, depth + 2);
        emit('(br $cont' + fid + ')', depth + 2);
        emit(')', depth + 1); emit(')', depth);
        break;
      }
      case 'Break': {
        var bl = loops[loops.length - 1];
        if (!bl) throw SingError('E401', 'WAT backend: break outside loop', s.line);
        emit('(br ' + bl.brk + ')', depth); break;
      }
      case 'Continue': {
        var cl = loops[loops.length - 1];
        if (!cl) throw SingError('E401', 'WAT backend: continue outside loop', s.line);
        if (cl.onContinue) emit(cl.onContinue, depth);
        emit('(br ' + cl.cont + ')', depth); break;
      }
      case 'FnDecl': throw SingError('E401', 'WAT backend: nested functions unsupported', s.line);
      default: throw SingError('E401', 'WAT backend: cannot compile statement ' + s.type, s.line);
    }
  }
  f.body.forEach(function (s) { stmt(s, 2, []); });
  var header = '  (func $' + f.name + ' (export ' + JSON.stringify(f.name) + ')' +
    f.params.map(function (p) { return ' (param $' + p + ' i32)'; }).join('') +
    ' (result i32)' +
    (localOrder.length ? ' ' + localOrder.map(function (l) { return '(local $' + l + ' i32)'; }).join(' ') : '');
  return header + '\n' + lines.join('\n') + '\n    (i32.const 0)\n  )';
}

/* ============================== WAT parser + WASM binary encoder ============================== */
function watTokenize(text) {
  var tokens = [], i = 0;
  while (i < text.length) {
    var c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === ';' && text[i + 1] === ';') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '(' || c === ')') { tokens.push(c); i++; continue; }
    if (c === '"') {
      var j = i + 1, s = '';
      while (j < text.length && text[j] !== '"') { if (text[j] === '\\') { s += text[j + 1]; j += 2; } else s += text[j++]; }
      tokens.push({ str: s }); i = j + 1; continue;
    }
    var k = i;
    while (k < text.length && !/[\s()]/.test(text[k])) k++;
    tokens.push(text.slice(i, k)); i = k;
  }
  return tokens;
}
function watParseSexpr(tokens) {
  var pos = 0;
  function parseOne() {
    var t = tokens[pos++];
    if (t === '(') {
      var list = [];
      while (pos < tokens.length && tokens[pos] !== ')') list.push(parseOne());
      if (tokens[pos] !== ')') throw SingError('E402', 'WAT: missing )');
      pos++;
      return list;
    }
    if (t === ')') throw SingError('E402', 'WAT: unexpected )');
    if (t === undefined) throw SingError('E402', 'WAT: unexpected end of input');
    return t;
  }
  var result = parseOne();
  if (pos < tokens.length) throw SingError('E402', 'WAT: trailing tokens after module');
  return result;
}
var WAT_IMMEDIATES = { 'local.get': 1, 'local.set': 1, 'local.tee': 1, 'global.get': 1,
  'global.set': 1, 'i32.const': 1, 'i64.const': 1, 'call': 1, 'br': 1, 'br_if': 1 };
function watInstrSeq(items) {
  var out = [], i = 0;
  while (i < items.length) {
    var item = items[i];
    if (typeof item === 'string') {
      var imm = WAT_IMMEDIATES[item] || 0;
      var arg = imm ? items[i + 1] : null;
      if (imm && (arg === undefined || Array.isArray(arg)))
        throw SingError('E402', 'WAT: ' + item + ' needs an immediate');
      out.push({ op: item, arg: arg });
      i += 1 + imm;
    } else if (Array.isArray(item)) {
      out.push.apply(out, watFolded(item));
      i++;
    } else throw SingError('E402', 'WAT: unexpected token in instruction sequence');
  }
  return out;
}
function watFolded(node) {
  var head = node[0];
  if (typeof head !== 'string') throw SingError('E402', 'WAT: instruction must start with an opcode');
  if (head === 'block' || head === 'loop') {
    var idx = 1, label = null, result = null;
    if (typeof node[idx] === 'string' && node[idx][0] === '$') label = node[idx++];
    if (Array.isArray(node[idx]) && node[idx][0] === 'result') result = node[idx++][1];
    return [{ op: head, label: label, result: result, body: watInstrSeq(node.slice(idx)) }];
  }
  if (head === 'if') {
    var j = 1, ilabel = null, iresult = null;
    if (typeof node[j] === 'string' && node[j][0] === '$') ilabel = node[j++];
    if (Array.isArray(node[j]) && node[j][0] === 'result') iresult = node[j++][1];
    var cond = [];
    if (j < node.length && !(Array.isArray(node[j]) && (node[j][0] === 'then' || node[j][0] === 'else'))) {
      cond = Array.isArray(node[j]) ? watFolded(node[j]) : watInstrSeq([node[j]]);
      j++;
    }
    var thenBody = [], elseBody = [];
    for (; j < node.length; j++) {
      var part = node[j];
      if (Array.isArray(part) && part[0] === 'then') thenBody = watInstrSeq(part.slice(1));
      else if (Array.isArray(part) && part[0] === 'else') elseBody = watInstrSeq(part.slice(1));
      else throw SingError('E402', 'WAT: if needs (then ...) / (else ...)');
    }
    return cond.concat([{ op: 'if', label: ilabel, result: iresult, then: thenBody, else: elseBody }]);
  }
  // generic folded instruction: operands first, then the op
  var immCount = WAT_IMMEDIATES[head] || 0;
  var rest = node.slice(1), arg = null, operandItems = rest;
  if (immCount) {
    arg = rest[0];
    if (typeof arg !== 'string') throw SingError('E402', 'WAT: ' + head + ' needs an immediate');
    operandItems = rest.slice(1);
  }
  var seq = [];
  operandItems.forEach(function (item) {
    if (Array.isArray(item)) seq.push.apply(seq, watFolded(item));
    else throw SingError('E402', 'WAT: operand of ' + head + ' must be a folded expression');
  });
  seq.push({ op: head, arg: arg });
  return seq;
}
function parseWAT(text) {
  var sexpr = watParseSexpr(watTokenize(text));
  if (!Array.isArray(sexpr) || sexpr[0] !== 'module')
    throw SingError('E402', 'WAT: top level must be (module ...)');
  var mod = { funcs: [], globals: [], exports: [] };
  sexpr.slice(1).forEach(function (item) {
    if (!Array.isArray(item)) throw SingError('E402', 'WAT: module field must be a list');
    if (item[0] === 'func') mod.funcs.push(parseWATFunc(item));
    else if (item[0] === 'global') {
      var gi = 1, gname = null;
      if (typeof item[gi] === 'string' && item[gi][0] === '$') gname = item[gi++];
      var typeNode = item[gi++];
      var mutable = Array.isArray(typeNode) && typeNode[0] === 'mut';
      var initNode = item[gi];
      var initVal = 0;
      if (Array.isArray(initNode) && initNode[0] === 'i32.const') initVal = parseInt(initNode[1], 10);
      mod.globals.push({ name: gname, mutable: mutable, init: initVal });
    } else if (item[0] === 'export') {
      var ename = item[1] && item[1].str;
      var target = item[2];
      if (Array.isArray(target) && target[0] === 'func')
        mod.exports.push({ name: ename, kind: 'func', ref: target[1] });
    } else throw SingError('E402', 'WAT: unsupported module field ' + item[0]);
  });
  mod.funcs.forEach(function (f, idx) {
    if (f.exportName) mod.exports.push({ name: f.exportName, kind: 'func', ref: f.name || idx });
  });
  return mod;
}
function parseWATFunc(item) {
  var i = 1, name = null, exportName = null, params = [], results = [], locals = [];
  if (typeof item[i] === 'string' && item[i][0] === '$') name = item[i++];
  while (i < item.length && Array.isArray(item[i]) &&
      ['export','param','result','local'].indexOf(item[i][0]) >= 0) {
    var decl = item[i++];
    if (decl[0] === 'export') exportName = decl[1] && decl[1].str;
    else if (decl[0] === 'param') {
      if (typeof decl[1] === 'string' && decl[1][0] === '$') params.push({ name: decl[1], type: decl[2] });
      else decl.slice(1).forEach(function (t) { params.push({ name: null, type: t }); });
    } else if (decl[0] === 'result') results = decl.slice(1);
    else if (decl[0] === 'local') {
      if (typeof decl[1] === 'string' && decl[1][0] === '$') locals.push({ name: decl[1], type: decl[2] });
      else decl.slice(1).forEach(function (t) { locals.push({ name: null, type: t }); });
    }
  }
  return { name: name, exportName: exportName, params: params, results: results,
    locals: locals, body: watInstrSeq(item.slice(i)) };
}
function lebU(n) {
  var out = [];
  do { var b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n);
  return out;
}
function lebS(n) {
  var out = [], more = true;
  while (more) {
    var b = n & 0x7f; n >>= 7;
    if ((n === 0 && !(b & 0x40)) || (n === -1 && (b & 0x40))) more = false;
    else b |= 0x80;
    out.push(b & 0xff);
  }
  return out;
}
function wasmSection(id, payload) { return [id].concat(lebU(payload.length), payload); }
function wasmVec(items) { // items: array of byte arrays
  var out = lebU(items.length);
  items.forEach(function (x) { out = out.concat(x); });
  return out;
}
function wasmName(s) {
  var bytes = [];
  for (var i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0x7f);
  return lebU(bytes.length).concat(bytes);
}
var WASM_OPCODES = {
  'unreachable': [0x00], 'nop': [0x01], 'return': [0x0f], 'drop': [0x1a],
  'i32.eqz': [0x45], 'i32.eq': [0x46], 'i32.ne': [0x47], 'i32.lt_s': [0x48],
  'i32.lt_u': [0x49], 'i32.gt_s': [0x4a], 'i32.gt_u': [0x4b], 'i32.le_s': [0x4c],
  'i32.le_u': [0x4d], 'i32.ge_s': [0x4e], 'i32.ge_u': [0x4f],
  'i32.clz': [0x67], 'i32.ctz': [0x68], 'i32.popcnt': [0x69],
  'i32.add': [0x6a], 'i32.sub': [0x6b], 'i32.mul': [0x6c], 'i32.div_s': [0x6d],
  'i32.div_u': [0x6e], 'i32.rem_s': [0x6f], 'i32.rem_u': [0x70],
  'i32.and': [0x71], 'i32.or': [0x72], 'i32.xor': [0x73], 'i32.shl': [0x74],
  'i32.shr_s': [0x75], 'i32.shr_u': [0x76], 'i32.rotl': [0x77], 'i32.rotr': [0x78]
};
var WASM_TYPES = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c };
function watToWasm(text) {
  var mod = typeof text === 'string' ? parseWAT(text) : text;
  var funcIndex = {}, globalIndex = {};
  mod.funcs.forEach(function (f, i) { if (f.name) funcIndex[f.name] = i; });
  mod.globals.forEach(function (g, i) { if (g.name) globalIndex[g.name] = i; });
  // type section: dedupe signatures
  var sigs = [], sigIndex = {};
  mod.funcs.forEach(function (f) {
    var key = f.params.map(function (p) { return p.type; }).join(',') + '->' + f.results.join(',');
    if (!(key in sigIndex)) { sigIndex[key] = sigs.length; sigs.push(f); }
    f._sig = sigIndex[key];
  });
  var typeSection = wasmSection(1, wasmVec(sigs.map(function (f) {
    return [0x60]
      .concat(lebU(f.params.length), f.params.map(function (p) { return WASM_TYPES[p.type] || 0x7f; }))
      .concat(lebU(f.results.length), f.results.map(function (t) { return WASM_TYPES[t] || 0x7f; }));
  })));
  var funcSection = wasmSection(3, wasmVec(mod.funcs.map(function (f) { return lebU(f._sig); })));
  var globalSection = mod.globals.length ? wasmSection(6, wasmVec(mod.globals.map(function (g) {
    return [0x7f, g.mutable ? 1 : 0, 0x41].concat(lebS(g.init | 0), [0x0b]);
  }))) : [];
  var exportSection = wasmSection(7, wasmVec(mod.exports.map(function (e) {
    var idx = typeof e.ref === 'number' ? e.ref : funcIndex[e.ref];
    if (idx === undefined) throw SingError('E402', 'WAT: export of unknown func ' + e.ref);
    return wasmName(e.name).concat([0x00], lebU(idx));
  })));
  function encodeBody(f) {
    var localIndex = {};
    f.params.concat(f.locals).forEach(function (l, i) { if (l.name) localIndex[l.name] = i; });
    var labels = [];
    function resolveLocal(arg) {
      if (typeof arg === 'string' && arg[0] === '$') {
        if (!(arg in localIndex)) throw SingError('E402', 'WAT: unknown local ' + arg);
        return localIndex[arg];
      }
      return parseInt(arg, 10);
    }
    function resolveLabel(arg) {
      if (typeof arg === 'string' && arg[0] === '$') {
        for (var i = labels.length - 1; i >= 0; i--)
          if (labels[i] === arg) return labels.length - 1 - i;
        throw SingError('E402', 'WAT: unknown label ' + arg);
      }
      return parseInt(arg, 10);
    }
    function encodeSeq(seq) {
      var out = [];
      seq.forEach(function (ins) { out = out.concat(encodeIns(ins)); });
      return out;
    }
    function encodeIns(ins) {
      switch (ins.op) {
        case 'block': case 'loop': case 'if': {
          var opcode = ins.op === 'block' ? 0x02 : ins.op === 'loop' ? 0x03 : 0x04;
          var blockType = ins.result ? (WASM_TYPES[ins.result] || 0x7f) : 0x40;
          labels.push(ins.label);
          var out = [opcode, blockType];
          if (ins.op === 'if') {
            out = out.concat(encodeSeq(ins.then));
            if (ins.else && ins.else.length) out = out.concat([0x05], encodeSeq(ins.else));
          } else out = out.concat(encodeSeq(ins.body));
          labels.pop();
          return out.concat([0x0b]);
        }
        case 'br': return [0x0c].concat(lebU(resolveLabel(ins.arg)));
        case 'br_if': return [0x0d].concat(lebU(resolveLabel(ins.arg)));
        case 'call': {
          var idx = typeof ins.arg === 'string' && ins.arg[0] === '$' ? funcIndex[ins.arg] : parseInt(ins.arg, 10);
          if (idx === undefined) throw SingError('E402', 'WAT: call to unknown func ' + ins.arg);
          return [0x10].concat(lebU(idx));
        }
        case 'local.get': return [0x20].concat(lebU(resolveLocal(ins.arg)));
        case 'local.set': return [0x21].concat(lebU(resolveLocal(ins.arg)));
        case 'local.tee': return [0x22].concat(lebU(resolveLocal(ins.arg)));
        case 'global.get': return [0x23].concat(lebU(globalIndex[ins.arg] || 0));
        case 'global.set': return [0x24].concat(lebU(globalIndex[ins.arg] || 0));
        case 'i32.const': return [0x41].concat(lebS(parseInt(ins.arg, 10) | 0));
        default:
          if (WASM_OPCODES[ins.op]) return WASM_OPCODES[ins.op].slice();
          throw SingError('E402', 'WAT: unsupported instruction ' + ins.op);
      }
    }
    // locals declaration: compress consecutive same-type
    var localDecls = [];
    f.locals.forEach(function (l) {
      var t = WASM_TYPES[l.type] || 0x7f;
      if (localDecls.length && localDecls[localDecls.length - 1][1] === t) localDecls[localDecls.length - 1][0]++;
      else localDecls.push([1, t]);
    });
    var localsBytes = lebU(localDecls.length);
    localDecls.forEach(function (d) { localsBytes = localsBytes.concat(lebU(d[0]), [d[1]]); });
    var body = localsBytes.concat(encodeSeq(f.body), [0x0b]);
    return lebU(body.length).concat(body);
  }
  var codeSection = wasmSection(10, wasmVec(mod.funcs.map(encodeBody)));
  var bytes = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]
    .concat(typeSection, funcSection, globalSection, exportSection, codeSection);
  return new Uint8Array(bytes);
}
function instantiateWAT(wat) {
  if (typeof WebAssembly === 'undefined') throw SingError('E403', 'WebAssembly unavailable in this host');
  var bytes = watToWasm(wat);
  var module = new WebAssembly.Module(bytes);
  var instance = new WebAssembly.Instance(module, {});
  return { bytes: bytes, module: module, instance: instance, exports: instance.exports };
}
function compileToWASM(source) {
  var wat = emitWAT(source);
  var inst = instantiateWAT(wat);
  return { wat: wat, bytes: inst.bytes, exports: inst.exports, instance: inst.instance,
    call: function (name) {
      var args = Array.prototype.slice.call(arguments, 1);
      if (typeof inst.exports[name] !== 'function')
        throw SingError('E401', 'no exported WASM function "' + name + '"');
      return inst.exports[name].apply(null, args);
    } };
}

/* ============================== data catalog access ============================== */
/* comp-data-pN.js parts append to globalThis.__SING_DATA_COMP__ with
   {examples, vectors, stdlib, errors, scenarios}. Read lazily because
   script order loads core before data parts. */
function dataRegistry() {
  var g = typeof window !== 'undefined' ? window : globalThis;
  if (!g.__SING_DATA_COMP__)
    g.__SING_DATA_COMP__ = { examples: [], vectors: [], stdlib: [], errors: [], scenarios: [] };
  return g.__SING_DATA_COMP__;
}
function catalogStats() {
  var d = dataRegistry();
  var cats = {};
  d.examples.forEach(function (e) { cats[e.category] = (cats[e.category] || 0) + 1; });
  return { examples: d.examples.length, vectors: d.vectors.length,
    stdlib: d.stdlib.length, errors: d.errors.length, scenarios: d.scenarios.length,
    exampleCategories: cats,
    total: d.examples.length + d.vectors.length + d.stdlib.length + d.errors.length + d.scenarios.length };
}
function searchExamples(query, category, limit) {
  var d = dataRegistry(), q = (query || '').toLowerCase();
  var out = [];
  for (var i = 0; i < d.examples.length; i++) {
    var e = d.examples[i];
    if (category && e.category !== category) continue;
    if (q) {
      var hay = (e.title + ' ' + e.category + ' ' + (e.concepts || []).join(' ') + ' ' +
        (e.tags || []).join(' ') + ' ' + e.id).toLowerCase();
      if (hay.indexOf(q) < 0) continue;
    }
    out.push(e);
    if (limit && out.length >= limit) break;
  }
  return out;
}
function getExample(id) {
  var d = dataRegistry();
  for (var i = 0; i < d.examples.length; i++) if (d.examples[i].id === id) return d.examples[i];
  return null;
}
function exampleSource(e) { return Array.isArray(e.source) ? e.source.join('\n') : e.source; }
function runExample(exampleOrId, mode, opts) {
  var e = typeof exampleOrId === 'string' ? getExample(exampleOrId) : exampleOrId;
  if (!e) throw SingError('E201', 'unknown example ' + exampleOrId);
  var src = exampleSource(e);
  mode = mode || 'vm';
  var res;
  if (mode === 'interpreter') res = interpret(src, opts);
  else if (mode === 'jit') res = compileJIT(src, opts).run(opts);
  else if (mode === 'vm+opt') res = runVM(src, Object.assign({}, opts, { optimize: true, peephole: true }));
  else res = runVM(src, opts);
  var expected = e.expected || [];
  return { example: e, output: res.output, expected: expected,
    pass: JSON.stringify(res.output) === JSON.stringify(expected), ms: res.ms };
}
function runVectors(filter, limit) {
  var d = dataRegistry(), pass = 0, fail = 0, failures = [], checked = 0;
  for (var i = 0; i < d.vectors.length; i++) {
    var v = d.vectors[i];
    if (filter && v.category !== filter && v.id !== filter) continue;
    if (limit && checked >= limit) break;
    checked++;
    try {
      var got = evalExprSource(v.expr);
      if (deepEqual(got, v.expected)) pass++;
      else { fail++; if (failures.length < 20) failures.push({ id: v.id, expr: v.expr, expected: v.expected, got: got }); }
    } catch (err) {
      fail++;
      if (failures.length < 20) failures.push({ id: v.id, expr: v.expr, expected: v.expected, error: err.message, code: err.code });
    }
  }
  return { checked: checked, pass: pass, fail: fail, failures: failures };
}
function stdlibCatalog() {
  return Object.keys(STDLIB).sort().map(function (name) {
    var s = STDLIB[name];
    return { name: name, category: s.category, arity: s.arity, desc: s.desc, example: s.example };
  });
}
function runStdlibEntry(entry) {
  var got = evalExprSource(entry.expr);
  return { entry: entry, got: got, pass: deepEqual(got, entry.expected) };
}
function runErrorEntry(entry) {
  try {
    if (entry.via === 'wat') compileToWASM(entry.source);
    else interpret(entry.source);
    return { entry: entry, pass: false, got: 'no error' };
  } catch (err) {
    return { entry: entry, pass: err.code === entry.code, got: err.code, message: err.message };
  }
}
function runScenario(entry) {
  // scenario kinds: gc | opcode | wat | debug | bench
  if (entry.kind === 'gc') {
    var res = runGCScenario(entry.spec);
    return { entry: entry, pass: deepEqual(res.live, entry.expectedLive) &&
      deepEqual(res.dead, entry.expectedDead), live: res.live, dead: res.dead };
  }
  if (entry.kind === 'opcode') {
    var code = compileToBytecode(parse(entry.source));
    var ops = {};
    (function collect(c) {
      c.code.forEach(function (ins) { ops[ins.op] = 1; });
      c.constants.forEach(function (x) { if (x && x.__code) collect(x); });
    })(code);
    return { entry: entry, pass: !!ops[entry.opcode], opcodes: Object.keys(ops) };
  }
  if (entry.kind === 'wat') {
    var wasm = compileToWASM(entry.source);
    var got = wasm.call.apply(null, [entry.fn].concat(entry.args || []));
    return { entry: entry, pass: got === entry.expected, got: got, wat: wasm.wat };
  }
  if (entry.kind === 'debug') {
    var dbg = new Debugger(entry.source, { breakpoints: [entry.breakpoint] });
    var state = dbg.continueRun();
    var val = state.locals[entry.watch];
    return { entry: entry, pass: !state.done && deepEqual(val, entry.expected),
      got: val, state: state };
  }
  if (entry.kind === 'bench') {
    var r = runVM(entry.source);
    return { entry: entry, pass: JSON.stringify(r.output) === JSON.stringify(entry.expected),
      output: r.output, steps: r.steps };
  }
  return { entry: entry, pass: false, got: 'unknown scenario kind ' + entry.kind };
}
function runAllCatalog(opts) {
  opts = opts || {};
  var d = dataRegistry(), report = {};
  var vec = runVectors(null, opts.vectorLimit);
  report.vectors = vec;
  var exPass = 0, exFail = 0, exFailures = [];
  var exLimit = opts.exampleLimit || d.examples.length;
  for (var i = 0; i < Math.min(exLimit, d.examples.length); i++) {
    try {
      var r = runExample(d.examples[i], 'vm');
      if (r.pass) exPass++; else { exFail++; if (exFailures.length < 10) exFailures.push(d.examples[i].id); }
    } catch (err) { exFail++; if (exFailures.length < 10) exFailures.push(d.examples[i].id + ':' + err.code); }
  }
  report.examples = { checked: Math.min(exLimit, d.examples.length), pass: exPass, fail: exFail, failures: exFailures };
  return report;
}

/* ============================== public API ============================== */
var Core = {
  version: '1.0.0', language: 'Sing',
  fingerprint: 'WHISKYBOSS-SINGULARITY-1005-COMP',
  lex: lex, tokenTable: tokenTable, TOKEN_KINDS: TOKEN_KINDS, KEYWORDS: KEYWORDS,
  parse: parse, walk: walk, astStats: astStats, astTree: astTree,
  format: format, printExpr: printExpr, printStmt: printStmt,
  interpret: interpret, Interpreter: Interpreter, evalExpr: evalExprSource,
  compileToBytecode: compileToBytecode, CodeObject: CodeObject, OPCODES: OPCODES,
  VM: VM, runVM: runVM, Debugger: Debugger,
  optimize: optimize, peephole: peephole,
  transpileToJS: transpileToJS, compileJIT: compileJIT, tieredRun: tieredRun,
  benchmark: benchmark,
  GCHeap: GCHeap, runGCScenario: runGCScenario, gcStress: gcStress,
  emitWAT: emitWAT, parseWAT: parseWAT, watToWasm: watToWasm,
  instantiateWAT: instantiateWAT, compileToWASM: compileToWASM,
  WAT_INSTRUCTIONS: WAT_INSTRUCTIONS,
  inferTypes: inferTypes, lint: lint,
  STDLIB: STDLIB, stdlibCatalog: stdlibCatalog,
  ERROR_CATALOG: ERROR_CATALOG, ERROR_BY_CODE: ERROR_BY_CODE,
  SingError: SingError, describeError: describeError,
  fmtVal: fmtVal, deepEqual: deepEqual, typeName: typeName, makeRng: makeRng, hashStr: hashStr,
  dataRegistry: dataRegistry, catalogStats: catalogStats,
  searchExamples: searchExamples, getExample: getExample, exampleSource: exampleSource,
  runExample: runExample, runVectors: runVectors, runStdlibEntry: runStdlibEntry,
  runErrorEntry: runErrorEntry, runScenario: runScenario, runAllCatalog: runAllCatalog,
  Env: Env, applyBinary: applyBinary
};
if (typeof window !== 'undefined' && window.SING) {
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.compilerCore = Core;
}
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})();
