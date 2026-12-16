/* WhiskyBoss Singularity #1005 — Database engine core.
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Simulated database （模擬）: B+tree indexes, SQL lexer/parser/optimizer/
   executor, ACID transactions with locking, WAL crash recovery. Headless. */
(function () {
'use strict';
var ROOT = (typeof window !== 'undefined') ? window : globalThis;
function catalog() {
  return ROOT.__SING_DATA_DB__ || { schemas: [], rows: [], queries: [], indexes: [] };
}
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function compareValues(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : 1;
  var sa = String(a), sb = String(b);
  return sa < sb ? -1 : 1;
}

/* ============================ B+ tree ============================
   Keys sorted in every node; values only in leaves; leaves linked for
   range scans. Insert splits full nodes (promoting the middle key);
   delete borrows from siblings or merges, shrinking height at the root. */
function BPlusNode(leaf) {
  this.leaf = !!leaf; this.keys = []; this.values = []; this.children = []; this.next = null;
}
function BPlusTree(order) {
  this.order = Math.max(3, order | 0 || 8); // max keys per node
  this.root = new BPlusNode(true);
  this.size = 0; this.splits = 0; this.merges = 0; this.borrows = 0;
}
BPlusTree.prototype.height = function () {
  var h = 1, node = this.root;
  while (!node.leaf) { node = node.children[0]; h++; }
  return h;
};
BPlusTree.prototype.findLeaf = function (key) {
  var node = this.root, path = [];
  while (!node.leaf) {
    var i = 0;
    while (i < node.keys.length && compareValues(key, node.keys[i]) >= 0) i++;
    path.push({ node: node, index: i });
    node = node.children[i];
  }
  return { leaf: node, path: path };
};
BPlusTree.prototype.search = function (key) {
  var leaf = this.findLeaf(key).leaf;
  var i = leaf.keys.indexOf(key);
  // indexOf uses ===; fall back to comparator for equal-but-not-identical
  if (i < 0) for (var j = 0; j < leaf.keys.length; j++)
    if (compareValues(leaf.keys[j], key) === 0) { i = j; break; }
  return i >= 0 ? leaf.values[i] : undefined;
};
BPlusTree.prototype.has = function (key) { return this.search(key) !== undefined; };
BPlusTree.prototype.insert = function (key, value) {
  var found = this.findLeaf(key), leaf = found.leaf;
  var pos = 0;
  while (pos < leaf.keys.length && compareValues(leaf.keys[pos], key) < 0) pos++;
  if (pos < leaf.keys.length && compareValues(leaf.keys[pos], key) === 0) {
    leaf.values[pos] = value; return false; // update in place
  }
  leaf.keys.splice(pos, 0, key);
  leaf.values.splice(pos, 0, value);
  this.size++;
  if (leaf.keys.length <= this.order) return true;
  // Split leaf: right half moves to a new leaf, first right key promotes.
  this.splits++;
  var mid = Math.ceil(leaf.keys.length / 2);
  var right = new BPlusNode(true);
  right.keys = leaf.keys.splice(mid); right.values = leaf.values.splice(mid);
  right.next = leaf.next; leaf.next = right;
  this.insertIntoParent(found.path, leaf, right.keys[0], right);
  return true;
};
BPlusTree.prototype.insertIntoParent = function (path, left, key, right) {
  if (!path.length) {
    var root = new BPlusNode(false);
    root.keys = [key]; root.children = [left, right];
    this.root = root; return;
  }
  var frame = path.pop(), parent = frame.node;
  parent.keys.splice(frame.index, 0, key);
  parent.children.splice(frame.index + 1, 0, right);
  if (parent.keys.length <= this.order) return;
  this.splits++;
  var mid = Math.floor(parent.keys.length / 2);
  var promote = parent.keys[mid];
  var newRight = new BPlusNode(false);
  newRight.keys = parent.keys.splice(mid + 1);
  parent.keys.splice(mid, 1);
  newRight.children = parent.children.splice(mid + 1);
  this.insertIntoParent(path, parent, promote, newRight);
};
BPlusTree.prototype.delete = function (key) {
  var found = this.findLeaf(key), leaf = found.leaf;
  var pos = -1;
  for (var i = 0; i < leaf.keys.length; i++)
    if (compareValues(leaf.keys[i], key) === 0) { pos = i; break; }
  if (pos < 0) return false;
  leaf.keys.splice(pos, 1); leaf.values.splice(pos, 1);
  this.size--;
  var minKeys = Math.ceil(this.order / 2); // leaf minimum
  if (leaf === this.root || leaf.keys.length >= minKeys) {
    this.fixSeparators(found.path, leaf);
    return true;
  }
  this.rebalanceLeaf(found.path, leaf);
  return true;
};
BPlusTree.prototype.fixSeparators = function (path, leaf) {
  // If the leaf's first key changed, update the separator pointing at it.
  if (!leaf.keys.length) return;
  for (var i = path.length - 1; i >= 0; i--) {
    var frame = path[i];
    if (frame.index > 0) { frame.node.keys[frame.index - 1] = leaf.keys[0]; return; }
  }
};
BPlusTree.prototype.rebalanceLeaf = function (path, leaf) {
  var minKeys = Math.ceil(this.order / 2);
  var frame = path[path.length - 1], parent = frame.node, idx = frame.index;
  var leftSib = idx > 0 ? parent.children[idx - 1] : null;
  var rightSib = idx < parent.children.length - 1 ? parent.children[idx + 1] : null;
  if (leftSib && leftSib.keys.length > minKeys) {
    leaf.keys.unshift(leftSib.keys.pop());
    leaf.values.unshift(leftSib.values.pop());
    parent.keys[idx - 1] = leaf.keys[0];
    this.borrows++; return;
  }
  if (rightSib && rightSib.keys.length > minKeys) {
    leaf.keys.push(rightSib.keys.shift());
    leaf.values.push(rightSib.values.shift());
    parent.keys[idx] = rightSib.keys[0];
    this.fixSeparators(path, leaf);
    this.borrows++; return;
  }
  // Merge with a sibling and remove the separator from the parent.
  this.merges++;
  if (leftSib) {
    leftSib.keys = leftSib.keys.concat(leaf.keys);
    leftSib.values = leftSib.values.concat(leaf.values);
    leftSib.next = leaf.next;
    parent.keys.splice(idx - 1, 1);
    parent.children.splice(idx, 1);
  } else if (rightSib) {
    leaf.keys = leaf.keys.concat(rightSib.keys);
    leaf.values = leaf.values.concat(rightSib.values);
    leaf.next = rightSib.next;
    parent.keys.splice(idx, 1);
    parent.children.splice(idx + 1, 1);
    this.fixSeparators(path, leaf);
  }
  this.rebalanceInternal(path.slice(0, -1), parent);
};
BPlusTree.prototype.rebalanceInternal = function (path, node) {
  var minKeys = Math.ceil((this.order + 1) / 2) - 1; // internal minimum
  if (node === this.root) {
    if (!node.leaf && node.keys.length === 0 && node.children.length === 1)
      this.root = node.children[0]; // height shrinks
    return;
  }
  if (node.keys.length >= minKeys) return;
  var frame = path[path.length - 1], parent = frame.node, idx = frame.index;
  var leftSib = idx > 0 ? parent.children[idx - 1] : null;
  var rightSib = idx < parent.children.length - 1 ? parent.children[idx + 1] : null;
  if (leftSib && leftSib.keys.length > minKeys) {
    node.keys.unshift(parent.keys[idx - 1]);
    parent.keys[idx - 1] = leftSib.keys.pop();
    node.children.unshift(leftSib.children.pop());
    this.borrows++; return;
  }
  if (rightSib && rightSib.keys.length > minKeys) {
    node.keys.push(parent.keys[idx]);
    parent.keys[idx] = rightSib.keys.shift();
    node.children.push(rightSib.children.shift());
    this.borrows++; return;
  }
  this.merges++;
  if (leftSib) {
    leftSib.keys.push(parent.keys[idx - 1]);
    leftSib.keys = leftSib.keys.concat(node.keys);
    leftSib.children = leftSib.children.concat(node.children);
    parent.keys.splice(idx - 1, 1);
    parent.children.splice(idx, 1);
  } else if (rightSib) {
    node.keys.push(parent.keys[idx]);
    node.keys = node.keys.concat(rightSib.keys);
    node.children = node.children.concat(rightSib.children);
    parent.keys.splice(idx, 1);
    parent.children.splice(idx + 1, 1);
  }
  this.rebalanceInternal(path.slice(0, -1), parent);
};
BPlusTree.prototype.range = function (lo, hi, includeLo, includeHi) {
  var out = [];
  var node = lo == null ? this.leftmost() : this.findLeaf(lo).leaf;
  while (node) {
    for (var i = 0; i < node.keys.length; i++) {
      var k = node.keys[i];
      if (lo != null && (compareValues(k, lo) < 0 ||
          (compareValues(k, lo) === 0 && includeLo === false))) continue;
      if (hi != null && (compareValues(k, hi) > 0 ||
          (compareValues(k, hi) === 0 && includeHi === false))) return out;
      out.push({ key: k, value: node.values[i] });
    }
    node = node.next;
  }
  return out;
};
BPlusTree.prototype.leftmost = function () {
  var node = this.root;
  while (!node.leaf) node = node.children[0];
  return node;
};
BPlusTree.prototype.entries = function () { return this.range(null, null); };
BPlusTree.prototype.keys = function () {
  return this.entries().map(function (e) { return e.key; });
};
BPlusTree.prototype.validate = function () {
  var errors = [], leafDepth = -1, order = this.order;
  function walk(node, depth, isRoot) {
    for (var i = 1; i < node.keys.length; i++)
      if (compareValues(node.keys[i - 1], node.keys[i]) >= 0)
        errors.push('keys out of order at depth ' + depth);
    var minKeys = node.leaf ? Math.ceil(order / 2) : Math.ceil((order + 1) / 2) - 1;
    if (!isRoot && node.keys.length < minKeys && !(node.leaf && node.keys.length === 0))
      errors.push('underfull node: ' + node.keys.length + ' keys at depth ' + depth);
    if (node.keys.length > order) errors.push('overfull node at depth ' + depth);
    if (node.leaf) {
      if (leafDepth < 0) leafDepth = depth;
      else if (leafDepth !== depth) errors.push('leaves at differing depths');
      if (node.keys.length !== node.values.length) errors.push('leaf key/value mismatch');
    } else {
      if (node.children.length !== node.keys.length + 1)
        errors.push('internal child count mismatch');
      node.children.forEach(function (c) { walk(c, depth + 1, false); });
    }
  }
  walk(this.root, 0, true);
  var entries = this.entries();
  if (entries.length !== this.size)
    errors.push('size mismatch: counted ' + entries.length + ' vs ' + this.size);
  for (var i = 1; i < entries.length; i++)
    if (compareValues(entries[i - 1].key, entries[i].key) >= 0)
      errors.push('leaf chain out of order');
  return { valid: errors.length === 0, errors: errors, height: this.height(), size: this.size };
};
BPlusTree.prototype.stats = function () {
  var leaves = 0, internal = 0, node = this.leftmost();
  while (node) { leaves++; node = node.next; }
  (function count(n) { if (!n.leaf) { internal++; n.children.forEach(count); } })(this.root);
  return { size: this.size, height: this.height(), leaves: leaves, internal: internal,
    order: this.order, splits: this.splits, merges: this.merges, borrows: this.borrows,
    fanout: this.order + 1 };
};
BPlusTree.prototype.toString = function () {
  var lines = [];
  (function walk(node, depth) {
    lines.push(new Array(depth + 1).join('  ') + (node.leaf ? 'leaf ' : 'node ') +
      '[' + node.keys.join(', ') + ']');
    if (!node.leaf) node.children.forEach(function (c) { walk(c, depth + 1); });
  })(this.root, 0);
  return lines.join('\n');
};
function bulkLoadBPlus(entries, order) {
  var sorted = entries.slice().sort(function (a, b) { return compareValues(a.key, b.key); });
  var tree = new BPlusTree(order);
  sorted.forEach(function (e) { tree.insert(e.key, e.value); });
  return tree;
}

/* ============================ SQL lexer ============================ */
var KEYWORDS = {};
('SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE DROP INDEX ON ' +
 'JOIN LEFT RIGHT INNER OUTER CROSS GROUP BY HAVING ORDER ASC DESC LIMIT OFFSET AS AND OR NOT ' +
 'NULL IS IN LIKE BETWEEN DISTINCT COUNT SUM AVG MIN MAX PRIMARY KEY UNIQUE CHECK DEFAULT ' +
 'BEGIN COMMIT ROLLBACK TRANSACTION EXPLAIN TRUE FALSE').split(' ')
 .forEach(function (k) { KEYWORDS[k] = true; });
function sqlError(msg, pos) {
  var e = new Error(msg + (pos != null ? ' at position ' + pos : ''));
  e.code = 'SQL'; e.pos = pos; return e;
}
function tokenizeSQL(sql) {
  var tokens = [], i = 0, n = sql.length;
  while (i < n) {
    var ch = sql[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    if (ch === '-' && sql[i + 1] === '-') { while (i < n && sql[i] !== '\n') i++; continue; }
    if (ch === '/' && sql[i + 1] === '*') {
      var end = sql.indexOf('*/', i + 2);
      if (end < 0) throw sqlError('unterminated comment', i);
      i = end + 2; continue;
    }
    if (ch === "'") {
      var str = ''; i++;
      while (i < n) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { str += "'"; i += 2; }
          else { i++; break; }
        } else str += sql[i++];
      }
      tokens.push({ type: 'string', value: str, pos: i });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] || ''))) {
      var num = '';
      while (i < n && /[0-9.]/.test(sql[i])) num += sql[i++];
      tokens.push({ type: 'number', value: parseFloat(num), pos: i });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      var word = '';
      while (i < n && /[A-Za-z0-9_]/.test(sql[i])) word += sql[i++];
      var upper = word.toUpperCase();
      tokens.push(KEYWORDS[upper]
        ? { type: 'keyword', value: upper, pos: i }
        : { type: 'ident', value: word, pos: i });
      continue;
    }
    var two = sql.substr(i, 2);
    if (['<=', '>=', '<>', '!='].indexOf(two) >= 0) {
      tokens.push({ type: 'op', value: two === '!=' ? '<>' : two, pos: i }); i += 2; continue;
    }
    if ('=<>+-*/%(),.;'.indexOf(ch) >= 0) {
      tokens.push({ type: 'op', value: ch, pos: i }); i++; continue;
    }
    throw sqlError('unexpected character ' + JSON.stringify(ch), i);
  }
  tokens.push({ type: 'eof', value: null, pos: n });
  return tokens;
}

/* ============================ SQL parser ============================
   Recursive descent. Precedence: OR < AND < NOT < comparison
   (IN/LIKE/BETWEEN/IS NULL) < additive < multiplicative < unary. */
function Parser(tokens) { this.tokens = tokens; this.i = 0; }
Parser.prototype.peek = function () { return this.tokens[this.i]; };
Parser.prototype.next = function () { return this.tokens[this.i++]; };
Parser.prototype.isKw = function (kw) {
  var t = this.peek(); return t.type === 'keyword' && t.value === kw;
};
Parser.prototype.eatKw = function (kw) { if (this.isKw(kw)) { this.i++; return true; } return false; };
Parser.prototype.expectKw = function (kw) {
  if (!this.eatKw(kw)) throw sqlError('expected ' + kw + ', found ' + this.describe(), this.peek().pos);
};
Parser.prototype.isOp = function (op) {
  var t = this.peek(); return t.type === 'op' && t.value === op;
};
Parser.prototype.eatOp = function (op) { if (this.isOp(op)) { this.i++; return true; } return false; };
Parser.prototype.expectOp = function (op) {
  if (!this.eatOp(op)) throw sqlError('expected ' + op + ', found ' + this.describe(), this.peek().pos);
};
Parser.prototype.describe = function () {
  var t = this.peek();
  return t.type === 'eof' ? 'end of input' : JSON.stringify(t.value);
};
Parser.prototype.ident = function () {
  var t = this.next();
  if (t.type === 'ident') return t.value;
  if (t.type === 'keyword' && ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].indexOf(t.value) >= 0)
    return t.value.toLowerCase();
  throw sqlError('expected identifier, found ' + JSON.stringify(t.value), t.pos);
};
Parser.prototype.parseStatement = function () {
  var stmt;
  if (this.isKw('SELECT')) stmt = this.parseSelect();
  else if (this.isKw('INSERT')) stmt = this.parseInsert();
  else if (this.isKw('UPDATE')) stmt = this.parseUpdate();
  else if (this.isKw('DELETE')) stmt = this.parseDelete();
  else if (this.isKw('CREATE')) stmt = this.parseCreate();
  else if (this.isKw('DROP')) stmt = this.parseDrop();
  else if (this.isKw('BEGIN')) { this.next(); this.eatKw('TRANSACTION'); stmt = { type: 'begin' }; }
  else if (this.isKw('COMMIT')) { this.next(); stmt = { type: 'commit' }; }
  else if (this.isKw('ROLLBACK')) { this.next(); stmt = { type: 'rollback' }; }
  else if (this.isKw('EXPLAIN')) { this.next(); stmt = { type: 'explain', statement: this.parseStatement() }; }
  else throw sqlError('unsupported statement starting with ' + this.describe(), this.peek().pos);
  this.eatOp(';');
  return stmt;
};
Parser.prototype.parseSelect = function () {
  this.expectKw('SELECT');
  var distinct = this.eatKw('DISTINCT');
  var columns = this.parseSelectList();
  this.expectKw('FROM');
  var from = this.parseTableRef();
  var joins = [];
  while (this.isKw('JOIN') || this.isKw('LEFT') || this.isKw('INNER') || this.isKw('CROSS')) {
    var joinType = 'inner';
    if (this.eatKw('LEFT')) { joinType = 'left'; this.eatKw('OUTER'); }
    else if (this.eatKw('INNER')) joinType = 'inner';
    else if (this.eatKw('CROSS')) joinType = 'cross';
    this.expectKw('JOIN');
    var table = this.parseTableRef();
    var on = null;
    if (joinType !== 'cross') { this.expectKw('ON'); on = this.parseExpr(); }
    joins.push({ joinType: joinType, table: table, on: on });
  }
  var where = null, groupBy = null, having = null, orderBy = null, limit = null, offset = 0;
  if (this.eatKw('WHERE')) where = this.parseExpr();
  if (this.eatKw('GROUP')) {
    this.expectKw('BY');
    groupBy = this.parseExprList();
    if (this.eatKw('HAVING')) having = this.parseExpr();
  }
  if (this.eatKw('ORDER')) {
    this.expectKw('BY');
    orderBy = [];
    do {
      var expr = this.parseExpr();
      var dir = 'asc';
      if (this.eatKw('DESC')) dir = 'desc'; else this.eatKw('ASC');
      orderBy.push({ expr: expr, dir: dir });
    } while (this.eatOp(','));
  }
  if (this.eatKw('LIMIT')) {
    var t = this.next();
    if (t.type !== 'number') throw sqlError('LIMIT needs a number', t.pos);
    limit = t.value | 0;
    if (this.eatKw('OFFSET')) offset = this.next().value | 0;
  }
  return { type: 'select', distinct: distinct, columns: columns, from: from, joins: joins,
    where: where, groupBy: groupBy, having: having, orderBy: orderBy, limit: limit, offset: offset };
};
Parser.prototype.parseTableRef = function () {
  var name = this.ident(), alias = null;
  if (this.eatKw('AS')) alias = this.ident();
  else if (this.peek().type === 'ident') alias = this.next().value;
  return { table: name, alias: alias || name };
};
Parser.prototype.parseSelectList = function () {
  var cols = [];
  do {
    if (this.eatOp('*')) { cols.push({ star: true }); continue; }
    // table.* form
    var save = this.i;
    if (this.peek().type === 'ident') {
      var name = this.next().value;
      if (this.eatOp('.') && this.eatOp('*')) { cols.push({ star: true, table: name }); continue; }
      this.i = save;
    }
    var expr = this.parseExpr(), alias = null;
    if (this.eatKw('AS')) alias = this.ident();
    else if (this.peek().type === 'ident') alias = this.next().value;
    cols.push({ expr: expr, alias: alias });
  } while (this.eatOp(','));
  return cols;
};
Parser.prototype.parseExprList = function () {
  var list = [this.parseExpr()];
  while (this.eatOp(',')) list.push(this.parseExpr());
  return list;
};
Parser.prototype.parseInsert = function () {
  this.expectKw('INSERT'); this.expectKw('INTO');
  var table = this.ident(), columns = null;
  if (this.eatOp('(')) {
    columns = [this.ident()];
    while (this.eatOp(',')) columns.push(this.ident());
    this.expectOp(')');
  }
  this.expectKw('VALUES');
  var rows = [];
  do {
    this.expectOp('(');
    var values = this.parseExprList();
    this.expectOp(')');
    rows.push(values);
  } while (this.eatOp(','));
  return { type: 'insert', table: table, columns: columns, rows: rows };
};
Parser.prototype.parseUpdate = function () {
  this.expectKw('UPDATE');
  var table = this.ident();
  this.expectKw('SET');
  var assignments = [];
  do {
    var column = this.ident();
    this.expectOp('=');
    assignments.push({ column: column, expr: this.parseExpr() });
  } while (this.eatOp(','));
  var where = null;
  if (this.eatKw('WHERE')) where = this.parseExpr();
  return { type: 'update', table: table, assignments: assignments, where: where };
};
Parser.prototype.parseDelete = function () {
  this.expectKw('DELETE'); this.expectKw('FROM');
  var table = this.ident(), where = null;
  if (this.eatKw('WHERE')) where = this.parseExpr();
  return { type: 'delete', table: table, where: where };
};
Parser.prototype.parseCreate = function () {
  this.expectKw('CREATE');
  if (this.eatKw('INDEX')) {
    var indexName = this.ident();
    this.expectKw('ON');
    var table = this.ident();
    this.expectOp('(');
    var column = this.ident();
    this.expectOp(')');
    return { type: 'createIndex', index: indexName, table: table, column: column };
  }
  this.expectKw('TABLE');
  var name = this.ident();
  this.expectOp('(');
  var columns = [];
  do {
    var colName = this.ident();
    var colType = this.ident().toUpperCase();
    var col = { name: colName, type: colType, primaryKey: false, unique: false, notNull: false, default: null };
    var guard = 0;
    while (guard++ < 8) {
      if (this.eatKw('PRIMARY')) { this.expectKw('KEY'); col.primaryKey = true; }
      else if (this.eatKw('UNIQUE')) col.unique = true;
      else if (this.eatKw('NOT')) { this.expectKw('NULL'); col.notNull = true; }
      else if (this.eatKw('DEFAULT')) col.default = this.parsePrimary();
      else break;
    }
    columns.push(col);
  } while (this.eatOp(','));
  this.expectOp(')');
  return { type: 'createTable', table: name, columns: columns };
};
Parser.prototype.parseDrop = function () {
  this.expectKw('DROP'); this.expectKw('TABLE');
  return { type: 'dropTable', table: this.ident() };
};
Parser.prototype.parseExpr = function () { return this.parseOr(); };
Parser.prototype.parseOr = function () {
  var left = this.parseAnd();
  while (this.eatKw('OR')) left = { kind: 'or', left: left, right: this.parseAnd() };
  return left;
};
Parser.prototype.parseAnd = function () {
  var left = this.parseNot();
  while (this.eatKw('AND')) left = { kind: 'and', left: left, right: this.parseNot() };
  return left;
};
Parser.prototype.parseNot = function () {
  if (this.eatKw('NOT')) return { kind: 'not', expr: this.parseNot() };
  return this.parseComparison();
};
Parser.prototype.parseComparison = function () {
  var left = this.parseAdditive();
  if (this.eatKw('IS')) {
    var negated = this.eatKw('NOT');
    this.expectKw('NULL');
    return { kind: 'isnull', expr: left, negated: negated };
  }
  var neg = false;
  var save = this.i;
  if (this.eatKw('NOT')) {
    if (this.isKw('IN') || this.isKw('LIKE') || this.isKw('BETWEEN')) neg = true;
    else this.i = save;
  }
  if (this.eatKw('IN')) {
    this.expectOp('(');
    var values = this.parseExprList();
    this.expectOp(')');
    return { kind: 'in', expr: left, values: values, negated: neg };
  }
  if (this.eatKw('LIKE')) return { kind: 'like', expr: left, pattern: this.parseAdditive(), negated: neg };
  if (this.eatKw('BETWEEN')) {
    var lo = this.parseAdditive();
    this.expectKw('AND');
    var hi = this.parseAdditive();
    return { kind: 'between', expr: left, lo: lo, hi: hi, negated: neg };
  }
  var t = this.peek();
  if (t.type === 'op' && ['=', '<>', '<', '>', '<=', '>='].indexOf(t.value) >= 0) {
    this.next();
    return { kind: 'cmp', op: t.value, left: left, right: this.parseAdditive() };
  }
  return left;
};
Parser.prototype.parseAdditive = function () {
  var left = this.parseMultiplicative();
  while (this.isOp('+') || this.isOp('-')) {
    var op = this.next().value;
    left = { kind: 'arith', op: op, left: left, right: this.parseMultiplicative() };
  }
  return left;
};
Parser.prototype.parseMultiplicative = function () {
  var left = this.parseUnary();
  while (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
    var op = this.next().value;
    left = { kind: 'arith', op: op, left: left, right: this.parseUnary() };
  }
  return left;
};
Parser.prototype.parseUnary = function () {
  if (this.eatOp('-')) return { kind: 'neg', expr: this.parseUnary() };
  if (this.eatOp('+')) return this.parseUnary();
  return this.parsePrimary();
};
var AGGREGATES = { COUNT: 1, SUM: 1, AVG: 1, MIN: 1, MAX: 1 };
Parser.prototype.parsePrimary = function () {
  var t = this.peek();
  if (t.type === 'number') { this.next(); return { kind: 'literal', value: t.value }; }
  if (t.type === 'string') { this.next(); return { kind: 'literal', value: t.value }; }
  if (this.eatKw('NULL')) return { kind: 'literal', value: null };
  if (this.eatKw('TRUE')) return { kind: 'literal', value: true };
  if (this.eatKw('FALSE')) return { kind: 'literal', value: false };
  if (this.eatOp('(')) {
    var inner = this.parseExpr();
    this.expectOp(')');
    return inner;
  }
  if (t.type === 'keyword' && AGGREGATES[t.value]) {
    var fn = this.next().value;
    this.expectOp('(');
    var arg = null, distinct = false;
    if (this.eatOp('*')) arg = { kind: 'star' };
    else { distinct = this.eatKw('DISTINCT'); arg = this.parseExpr(); }
    this.expectOp(')');
    return { kind: 'aggregate', fn: fn, arg: arg, distinct: distinct };
  }
  if (t.type === 'ident') {
    var name = this.next().value;
    if (this.eatOp('(')) {
      var args = [];
      if (!this.isOp(')')) args = this.parseExprList();
      this.expectOp(')');
      return { kind: 'func', name: name.toUpperCase(), args: args };
    }
    if (this.eatOp('.')) {
      var column = this.ident();
      return { kind: 'column', table: name, column: column };
    }
    return { kind: 'column', table: null, column: name };
  }
  throw sqlError('unexpected ' + this.describe(), t.pos);
};
function parseSQL(sql) {
  var parser = new Parser(tokenizeSQL(sql));
  var statements = [];
  while (parser.peek().type !== 'eof') {
    statements.push(parser.parseStatement());
    parser.eatOp(';');
  }
  return statements;
}
function exprToString(expr) {
  if (!expr) return '';
  switch (expr.kind) {
    case 'literal': return expr.value === null ? 'NULL'
      : typeof expr.value === 'string' ? "'" + expr.value + "'" : String(expr.value);
    case 'column': return (expr.table ? expr.table + '.' : '') + expr.column;
    case 'star': return '*';
    case 'cmp': return exprToString(expr.left) + ' ' + expr.op + ' ' + exprToString(expr.right);
    case 'and': return '(' + exprToString(expr.left) + ' AND ' + exprToString(expr.right) + ')';
    case 'or': return '(' + exprToString(expr.left) + ' OR ' + exprToString(expr.right) + ')';
    case 'not': return '(NOT ' + exprToString(expr.expr) + ')';
    case 'arith': return '(' + exprToString(expr.left) + ' ' + expr.op + ' ' + exprToString(expr.right) + ')';
    case 'neg': return '-' + exprToString(expr.expr);
    case 'func': return expr.name + '(' + expr.args.map(exprToString).join(', ') + ')';
    case 'aggregate': return expr.fn + '(' + exprToString(expr.arg) + ')';
    case 'isnull': return exprToString(expr.expr) + ' IS ' + (expr.negated ? 'NOT ' : '') + 'NULL';
    case 'in': return exprToString(expr.expr) + ' IN (' + expr.values.map(exprToString).join(', ') + ')';
    case 'like': return exprToString(expr.expr) + ' LIKE ' + exprToString(expr.pattern);
    case 'between': return exprToString(expr.expr) + ' BETWEEN ' + exprToString(expr.lo) +
      ' AND ' + exprToString(expr.hi);
    default: return expr.kind;
  }
}
function containsAggregate(expr) {
  if (!expr || typeof expr !== 'object') return false;
  if (expr.kind === 'aggregate') return true;
  return Object.keys(expr).some(function (k) {
    var v = expr[k];
    return Array.isArray(v) ? v.some(containsAggregate) : containsAggregate(v);
  });
}

/* ============================ Executor ============================
   Row context: {alias: rowObject}. Expression evaluation follows SQL
   three-valued logic: comparisons with NULL yield NULL (not true). */
function truthy(v) { return v === true || (typeof v === 'number' && v !== 0); }
function likeToRegExp(pattern) {
  var re = '^';
  for (var i = 0; i < pattern.length; i++) {
    var ch = pattern[i];
    if (ch === '%') re += '.*';
    else if (ch === '_') re += '.';
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(re + '$', 'i');
}
var SCALAR_FUNCS = {
  UPPER: function (a) { return a == null ? null : String(a).toUpperCase(); },
  LOWER: function (a) { return a == null ? null : String(a).toLowerCase(); },
  LENGTH: function (a) { return a == null ? null : String(a).length; },
  ABS: function (a) { return a == null ? null : Math.abs(a); },
  ROUND: function (a, d) { var f = Math.pow(10, d | 0); return a == null ? null : Math.round(a * f) / f; },
  COALESCE: function () {
    for (var i = 0; i < arguments.length; i++) if (arguments[i] != null) return arguments[i];
    return null;
  },
  CONCAT: function () {
    return Array.prototype.map.call(arguments, function (a) { return a == null ? '' : String(a); }).join('');
  },
  SUBSTR: function (a, start, len) {
    if (a == null) return null;
    var s = String(a), from = Math.max(0, (start | 0) - 1);
    return len == null ? s.slice(from) : s.slice(from, from + (len | 0));
  },
  TRIM: function (a) { return a == null ? null : String(a).trim(); }
};
function evalExpr(expr, ctx, group) {
  switch (expr.kind) {
    case 'literal': return expr.value;
    case 'star': return null;
    case 'column': {
      if (expr.table) {
        var row = ctx[expr.table];
        if (!row) throw sqlError('unknown table alias ' + expr.table);
        if (!(expr.column in row)) throw sqlError('unknown column ' + expr.table + '.' + expr.column);
        return row[expr.column];
      }
      var aliases = Object.keys(ctx);
      for (var i = 0; i < aliases.length; i++)
        if (ctx[aliases[i]] && expr.column in ctx[aliases[i]]) return ctx[aliases[i]][expr.column];
      // Output-alias reference (HAVING/ORDER BY): group context may carry it.
      if (group && group.output && expr.column in group.output) return group.output[expr.column];
      throw sqlError('unknown column ' + expr.column);
    }
    case 'neg': { var v = evalExpr(expr.expr, ctx, group); return v == null ? null : -v; }
    case 'not': { var nv = evalExpr(expr.expr, ctx, group); return nv == null ? null : !truthy(nv); }
    case 'and': {
      var a = evalExpr(expr.left, ctx, group), b = evalExpr(expr.right, ctx, group);
      if ((a != null && !truthy(a)) || (b != null && !truthy(b))) return false;
      if (a == null || b == null) return null;
      return true;
    }
    case 'or': {
      var a2 = evalExpr(expr.left, ctx, group), b2 = evalExpr(expr.right, ctx, group);
      if (truthy(a2) || truthy(b2)) return true;
      if (a2 == null || b2 == null) return null;
      return false;
    }
    case 'arith': {
      var l = evalExpr(expr.left, ctx, group), r = evalExpr(expr.right, ctx, group);
      if (l == null || r == null) return null;
      if (expr.op === '+') return l + r;
      if (expr.op === '-') return l - r;
      if (expr.op === '*') return l * r;
      if (expr.op === '/') return r === 0 ? null : l / r;
      if (expr.op === '%') return r === 0 ? null : l % r;
      return null;
    }
    case 'cmp': {
      var cl = evalExpr(expr.left, ctx, group), cr = evalExpr(expr.right, ctx, group);
      if (cl == null || cr == null) return null;
      var cmp = compareValues(cl, cr);
      switch (expr.op) {
        case '=': return cmp === 0;
        case '<>': return cmp !== 0;
        case '<': return cmp < 0;
        case '>': return cmp > 0;
        case '<=': return cmp <= 0;
        case '>=': return cmp >= 0;
      }
      return null;
    }
    case 'isnull': {
      var iv = evalExpr(expr.expr, ctx, group);
      return expr.negated ? iv != null : iv == null;
    }
    case 'in': {
      var target = evalExpr(expr.expr, ctx, group);
      if (target == null) return null;
      var found = expr.values.some(function (v) {
        return compareValues(evalExpr(v, ctx, group), target) === 0;
      });
      return expr.negated ? !found : found;
    }
    case 'like': {
      var lv = evalExpr(expr.expr, ctx, group), pat = evalExpr(expr.pattern, ctx, group);
      if (lv == null || pat == null) return null;
      var matched = likeToRegExp(String(pat)).test(String(lv));
      return expr.negated ? !matched : matched;
    }
    case 'between': {
      var bv = evalExpr(expr.expr, ctx, group);
      var lo = evalExpr(expr.lo, ctx, group), hi = evalExpr(expr.hi, ctx, group);
      if (bv == null || lo == null || hi == null) return null;
      var inside = compareValues(bv, lo) >= 0 && compareValues(bv, hi) <= 0;
      return expr.negated ? !inside : inside;
    }
    case 'func': {
      var fn = SCALAR_FUNCS[expr.name];
      if (!fn) throw sqlError('unknown function ' + expr.name);
      return fn.apply(null, expr.args.map(function (a) { return evalExpr(a, ctx, group); }));
    }
    case 'aggregate': {
      if (!group) throw sqlError('aggregate ' + expr.fn + ' outside aggregation context');
      return computeAggregate(expr, group.rows);
    }
    default: throw sqlError('cannot evaluate ' + expr.kind);
  }
}
function computeAggregate(expr, contexts) {
  var values = [];
  contexts.forEach(function (ctx) {
    if (expr.arg.kind === 'star') { values.push(1); return; }
    var v = evalExpr(expr.arg, ctx, null);
    if (v != null) values.push(v);
  });
  if (expr.distinct) {
    var seen = {};
    values = values.filter(function (v) {
      var k = typeof v + ':' + v;
      if (seen[k]) return false; seen[k] = 1; return true;
    });
  }
  switch (expr.fn) {
    case 'COUNT': return expr.arg.kind === 'star' ? contexts.length : values.length;
    case 'SUM': return values.length ? values.reduce(function (a, b) { return a + b; }, 0) : null;
    case 'AVG': return values.length
      ? values.reduce(function (a, b) { return a + b; }, 0) / values.length : null;
    case 'MIN': return values.length ? values.reduce(function (a, b) {
      return compareValues(a, b) <= 0 ? a : b; }) : null;
    case 'MAX': return values.length ? values.reduce(function (a, b) {
      return compareValues(a, b) >= 0 ? a : b; }) : null;
    default: throw sqlError('unknown aggregate ' + expr.fn);
  }
}

/* Table storage: rows array + optional B+tree indexes (key -> row ids).
   Each row carries a hidden _rid. */
function Table(name, columns) {
  this.name = name; this.columns = columns; this.rows = [];
  this.indexes = {}; this.nextRid = 1;
  var self = this;
  columns.forEach(function (c) {
    if (c.primaryKey || c.unique) self.createIndex('pk_' + name + '_' + c.name, c.name, true);
  });
}
Table.prototype.columnNames = function () {
  return this.columns.map(function (c) { return c.name; });
};
Table.prototype.createIndex = function (indexName, column, unique) {
  var tree = new BPlusTree(16);
  var self = this;
  this.rows.forEach(function (row) { self.indexAdd(tree, row[column], row._rid); });
  this.indexes[indexName] = { name: indexName, column: column, tree: tree, unique: !!unique };
  return this.indexes[indexName];
};
Table.prototype.indexAdd = function (tree, key, rid) {
  if (key == null) return;
  var existing = tree.search(key);
  if (existing === undefined) tree.insert(key, [rid]);
  else if (existing.indexOf(rid) < 0) existing.push(rid);
};
Table.prototype.indexRemove = function (tree, key, rid) {
  if (key == null) return;
  var existing = tree.search(key);
  if (!existing) return;
  var at = existing.indexOf(rid);
  if (at >= 0) existing.splice(at, 1);
  if (!existing.length) tree.delete(key);
};
Table.prototype.indexForColumn = function (column) {
  var names = Object.keys(this.indexes);
  for (var i = 0; i < names.length; i++)
    if (this.indexes[names[i]].column === column) return this.indexes[names[i]];
  return null;
};
Table.prototype.insertRow = function (values) {
  var row = { _rid: this.nextRid++ }, self = this;
  this.columns.forEach(function (c) {
    var v = values[c.name];
    if (v === undefined) v = c.default ? evalExpr(c.default, {}, null) : null;
    if (v === null && c.notNull) throw sqlError('NOT NULL violation: ' + self.name + '.' + c.name);
    row[c.name] = v;
  });
  Object.keys(this.indexes).forEach(function (name) {
    var idx = self.indexes[name];
    if (idx.unique && row[idx.column] != null && idx.tree.has(row[idx.column]))
      throw sqlError('UNIQUE violation: ' + self.name + '.' + idx.column + ' = ' + row[idx.column]);
  });
  this.rows.push(row);
  Object.keys(this.indexes).forEach(function (name) {
    var idx = self.indexes[name];
    self.indexAdd(idx.tree, row[idx.column], row._rid);
  });
  return row;
};
Table.prototype.deleteRow = function (row) {
  var self = this;
  Object.keys(this.indexes).forEach(function (name) {
    var idx = self.indexes[name];
    self.indexRemove(idx.tree, row[idx.column], row._rid);
  });
  this.rows.splice(this.rows.indexOf(row), 1);
};
Table.prototype.updateRow = function (row, changes) {
  var self = this;
  Object.keys(this.indexes).forEach(function (name) {
    var idx = self.indexes[name];
    if (idx.column in changes) self.indexRemove(idx.tree, row[idx.column], row._rid);
  });
  Object.keys(changes).forEach(function (k) { row[k] = changes[k]; });
  Object.keys(this.indexes).forEach(function (name) {
    var idx = self.indexes[name];
    if (idx.column in changes) self.indexAdd(idx.tree, row[idx.column], row._rid);
  });
  return row;
};
Table.prototype.rowByRid = function (rid) {
  for (var i = 0; i < this.rows.length; i++) if (this.rows[i]._rid === rid) return this.rows[i];
  return null;
};
Table.prototype.stats = function () {
  var self = this;
  return { name: this.name, rows: this.rows.length,
    columns: this.columnNames(),
    indexes: Object.keys(this.indexes).map(function (name) {
      var idx = self.indexes[name];
      return { name: name, column: idx.column, unique: idx.unique,
        keys: idx.tree.size, height: idx.tree.height() };
    }) };
};

/* ================= Optimizer + Database + WAL ============================
   Cost model: seq scan = rows; index equality = log2(rows)+matches;
   index range = log2(rows)+range fraction*rows. The planner picks an
   index when a top-level AND conjunct constrains an indexed column.
   Joins: hash join when the ON clause is an equality between two tables,
   nested loop otherwise; left join pads NULLs.
   WAL: every mutation inside or outside a transaction appends a record
   {lsn,txid,op,table,before,after}. COMMIT appends a commit record.
   crash() drops in-memory tables; recover() replays from the last
   checkpoint applying only committed transactions (redo), discarding
   uncommitted ones (undo by omission) — idempotent. */
function conjuncts(expr) {
  if (!expr) return [];
  if (expr.kind === 'and') return conjuncts(expr.left).concat(conjuncts(expr.right));
  return [expr];
}
function Database(opts) {
  opts = opts || {};
  this.tables = {};
  this.wal = []; this.lsn = 0; this.nextTxid = 1;
  this.activeTx = null; this.checkpoint = null; this.checkpointLsn = 0;
  this.crashed = false; this.queryCount = 0; this.rowsScanned = 0;
  this.locks = {}; // table -> {txid, mode}
  this.takeCheckpoint();
}
Database.prototype.getTable = function (name) {
  var table = this.tables[name];
  if (!table) throw sqlError('no such table: ' + name);
  return table;
};
Database.prototype.createTable = function (name, columns, ifNotExists) {
  if (this.tables[name]) {
    if (ifNotExists) return this.tables[name];
    throw sqlError('table already exists: ' + name);
  }
  var table = new Table(name, columns);
  this.tables[name] = table;
  this.logWal('createTable', name, null, { columns: clone(columns) });
  return table;
};
Database.prototype.dropTable = function (name) {
  this.getTable(name);
  delete this.tables[name];
  this.logWal('dropTable', name, null, null);
};
Database.prototype.logWal = function (op, table, before, after) {
  var rec = { lsn: ++this.lsn, txid: this.activeTx ? this.activeTx.id : 0,
    op: op, table: table, before: before ? clone(before) : null,
    after: after ? clone(after) : null };
  this.wal.push(rec);
  if (this.activeTx) this.activeTx.records.push(rec);
  return rec;
};
Database.prototype.begin = function () {
  if (this.activeTx) throw sqlError('transaction already active');
  this.activeTx = { id: this.nextTxid++, records: [], undo: [], startedLsn: this.lsn };
  this.logWal('begin', null, null, null);
  return this.activeTx.id;
};
Database.prototype.commit = function () {
  if (!this.activeTx) throw sqlError('no active transaction');
  var id = this.activeTx.id;
  this.logWal('commit', null, null, null);
  this.activeTx = null;
  this.releaseLocks(id);
  return id;
};
Database.prototype.rollback = function () {
  if (!this.activeTx) throw sqlError('no active transaction');
  var tx = this.activeTx;
  // Undo in reverse order using before-images.
  for (var i = tx.undo.length - 1; i >= 0; i--) {
    var u = tx.undo[i], table = this.tables[u.table];
    if (!table) continue;
    if (u.kind === 'insert') {
      var row = table.rowByRid(u.rid);
      if (row) table.deleteRow(row);
    } else if (u.kind === 'delete') {
      var restored = clone(u.before);
      table.rows.push(restored);
      Object.keys(table.indexes).forEach(function (name) {
        var idx = table.indexes[name];
        table.indexAdd(idx.tree, restored[idx.column], restored._rid);
      });
    } else if (u.kind === 'update') {
      var target = table.rowByRid(u.rid);
      if (target) table.updateRow(target, clone(u.before));
    }
  }
  this.logWal('rollback', null, null, null);
  this.activeTx = null;
  this.releaseLocks(tx.id);
  return tx.id;
};
Database.prototype.acquireLock = function (table, mode) {
  if (!this.activeTx) return true; // autocommit: no lock held
  var txid = this.activeTx.id, held = this.locks[table];
  if (!held || held.txid === txid) {
    this.locks[table] = { txid: txid, mode: mode === 'X' || (held && held.mode === 'X') ? 'X' : 'S' };
    return true;
  }
  throw sqlError('lock conflict on ' + table + ' (held by tx ' + held.txid + ')');
};
Database.prototype.releaseLocks = function (txid) {
  var self = this;
  Object.keys(this.locks).forEach(function (t) {
    if (self.locks[t].txid === txid) delete self.locks[t];
  });
};
Database.prototype.takeCheckpoint = function () {
  var snapshot = {};
  var self = this;
  Object.keys(this.tables).forEach(function (name) {
    var t = self.tables[name];
    snapshot[name] = { columns: clone(t.columns), rows: clone(t.rows),
      nextRid: t.nextRid,
      indexes: Object.keys(t.indexes).map(function (n) {
        return { name: n, column: t.indexes[n].column, unique: t.indexes[n].unique };
      }) };
  });
  this.checkpoint = snapshot;
  this.checkpointLsn = this.lsn;
  return this.checkpointLsn;
};
Database.prototype.crash = function () {
  this.crashed = true;
  this.tables = {}; this.activeTx = null; this.locks = {};
  return { crashed: true, walRecords: this.wal.length, checkpointLsn: this.checkpointLsn };
};
Database.prototype.recover = function () {
  // Restore checkpoint, then redo committed transactions after it.
  this.tables = {};
  var self = this;
  Object.keys(this.checkpoint || {}).forEach(function (name) {
    var saved = self.checkpoint[name];
    var table = new Table(name, clone(saved.columns));
    table.rows = clone(saved.rows); table.nextRid = saved.nextRid;
    saved.indexes.forEach(function (idx) {
      if (!table.indexes[idx.name]) table.createIndex(idx.name, idx.column, idx.unique);
    });
    // Rebuild all indexes from rows to be safe.
    Object.keys(table.indexes).forEach(function (n) {
      var idx = table.indexes[n];
      idx.tree = new BPlusTree(16);
      table.rows.forEach(function (row) { table.indexAdd(idx.tree, row[idx.column], row._rid); });
    });
    self.tables[name] = table;
  });
  var committed = { 0: true }; // autocommit records always redo
  this.wal.forEach(function (rec) {
    if (rec.op === 'commit') committed[rec.txid] = true;
    if (rec.op === 'rollback') committed[rec.txid] = false;
  });
  var replayed = 0, discarded = 0;
  this.wal.forEach(function (rec) {
    if (rec.lsn <= self.checkpointLsn) return;
    if (['begin', 'commit', 'rollback'].indexOf(rec.op) >= 0) return;
    if (!committed[rec.txid]) { discarded++; return; }
    self.applyWal(rec); replayed++;
  });
  this.crashed = false;
  this.takeCheckpoint();
  return { replayed: replayed, discarded: discarded, lsn: this.lsn,
    tables: Object.keys(this.tables).length };
};
Database.prototype.applyWal = function (rec) {
  if (rec.op === 'createTable') {
    if (!this.tables[rec.table]) this.tables[rec.table] = new Table(rec.table, clone(rec.after.columns));
    return;
  }
  if (rec.op === 'dropTable') { delete this.tables[rec.table]; return; }
  if (rec.op === 'createIndex') {
    var t0 = this.tables[rec.table];
    if (t0 && !t0.indexes[rec.after.index]) t0.createIndex(rec.after.index, rec.after.column, false);
    return;
  }
  var table = this.tables[rec.table];
  if (!table) return;
  if (rec.op === 'insert') {
    if (!table.rowByRid(rec.after._rid)) {
      var row = clone(rec.after);
      table.rows.push(row);
      table.nextRid = Math.max(table.nextRid, row._rid + 1);
      Object.keys(table.indexes).forEach(function (n) {
        var idx = table.indexes[n];
        table.indexAdd(idx.tree, row[idx.column], row._rid);
      });
    }
  } else if (rec.op === 'delete') {
    var victim = table.rowByRid(rec.before._rid);
    if (victim) table.deleteRow(victim);
  } else if (rec.op === 'update') {
    var target = table.rowByRid(rec.after._rid);
    if (target) {
      var changes = clone(rec.after); delete changes._rid;
      table.updateRow(target, changes);
    }
  }
};
Database.prototype.planAccess = function (table, alias, where) {
  // Returns {method:'seq'|'index', index, column, lo, hi, eq, cost, predicate}
  var rows = Math.max(1, table.rows.length);
  var best = { method: 'seq', table: table.name, alias: alias, cost: rows,
    estimatedRows: rows };
  conjuncts(where).forEach(function (c) {
    var column = null, value = null, op = null;
    if (c.kind === 'cmp') {
      if (c.left.kind === 'column' && c.right.kind === 'literal' &&
          (!c.left.table || c.left.table === alias)) {
        column = c.left.column; value = c.right.value; op = c.op;
      } else if (c.right.kind === 'column' && c.left.kind === 'literal' &&
          (!c.right.table || c.right.table === alias)) {
        column = c.right.column; value = c.left.value;
        op = { '<': '>', '>': '<', '<=': '>=', '>=': '<=', '=': '=', '<>': '<>' }[c.op];
      }
    } else if (c.kind === 'between' && c.expr.kind === 'column' &&
        (!c.expr.table || c.expr.table === alias) &&
        c.lo.kind === 'literal' && c.hi.kind === 'literal') {
      column = c.expr.column;
      var idxB = table.indexForColumn(column);
      if (idxB) {
        var matches = idxB.tree.range(c.lo.value, c.hi.value).length;
        var costB = Math.log2(rows + 1) + matches;
        if (costB < best.cost) best = { method: 'index', table: table.name, alias: alias,
          index: idxB.name, column: column, lo: c.lo.value, hi: c.hi.value,
          cost: costB, estimatedRows: matches };
      }
      return;
    }
    if (!column || op === '<>') return;
    var idx = table.indexForColumn(column);
    if (!idx) return;
    var lo = null, hi = null, eq = null, matches;
    if (op === '=') { eq = value; var hit = idx.tree.search(value); matches = hit ? hit.length : 0; }
    else if (op === '>') { lo = value; matches = idx.tree.range(value, null, false).length; }
    else if (op === '>=') { lo = value; matches = idx.tree.range(value, null, true).length; }
    else if (op === '<') { hi = value; matches = idx.tree.range(null, value, true, false).length; }
    else if (op === '<=') { hi = value; matches = idx.tree.range(null, value, true, true).length; }
    else return;
    // Exact match counts come from the B+tree itself (index-only estimate).
    var cost = Math.log2(rows + 1) + matches;
    if (cost < best.cost) best = { method: 'index', table: table.name, alias: alias,
      index: idx.name, column: column, lo: lo, hi: hi, eq: eq,
      includeLo: op !== '>', includeHi: op !== '<',
      cost: cost, estimatedRows: matches };
  });
  return best;
};
Database.prototype.scanTable = function (table, alias, where) {
  var plan = this.planAccess(table, alias, where);
  var rows;
  if (plan.method === 'index') {
    var idx = table.indexes[plan.index], rids = [];
    if (plan.eq !== null && plan.eq !== undefined) {
      rids = (idx.tree.search(plan.eq) || []).slice();
    } else {
      idx.tree.range(plan.lo, plan.hi, plan.includeLo, plan.includeHi)
        .forEach(function (e) { rids = rids.concat(e.value); });
    }
    rows = rids.map(function (rid) { return table.rowByRid(rid); })
      .filter(function (r) { return !!r; });
    this.rowsScanned += rows.length;
  } else {
    rows = table.rows.slice();
    this.rowsScanned += rows.length;
  }
  return { rows: rows, plan: plan };
};
Database.prototype.explain = function (stmt) {
  if (stmt.type !== 'select') return [{ node: stmt.type.toUpperCase(), cost: 1 }];
  var lines = [];
  var table = this.getTable(stmt.from.table);
  var plan = this.planAccess(table, stmt.from.alias, stmt.where);
  lines.push({ node: plan.method === 'index'
      ? 'Index Scan using ' + plan.index + ' on ' + plan.table
      : 'Seq Scan on ' + plan.table,
    cost: Math.round(plan.cost * 100) / 100, estimatedRows: plan.estimatedRows });
  stmt.joins.forEach(function (join) {
    var jt = this.getTable(join.table.table);
    var hashable = join.on && join.on.kind === 'cmp' && join.on.op === '=' &&
      join.on.left.kind === 'column' && join.on.right.kind === 'column';
    lines.push({ node: (hashable ? 'Hash Join' : 'Nested Loop') + ' (' + join.joinType +
        ') with ' + join.table.table,
      cost: hashable ? table.rows.length + jt.rows.length : table.rows.length * jt.rows.length,
      estimatedRows: jt.rows.length });
  }, this);
  if (stmt.where) lines.push({ node: 'Filter: ' + exprToString(stmt.where), cost: 0 });
  if (stmt.groupBy) lines.push({ node: 'GroupAggregate by ' +
    stmt.groupBy.map(exprToString).join(', '), cost: 0 });
  if (stmt.orderBy) lines.push({ node: 'Sort by ' + stmt.orderBy.map(function (o) {
    return exprToString(o.expr) + ' ' + o.dir.toUpperCase(); }).join(', '), cost: 0 });
  if (stmt.limit != null) lines.push({ node: 'Limit ' + stmt.limit, cost: 0 });
  return lines;
};

Database.prototype.executeSelect = function (stmt) {
  var table = this.getTable(stmt.from.table);
  var scan = this.scanTable(table, stmt.from.alias, stmt.where);
  var contexts = scan.rows.map(function (row) {
    var ctx = {}; ctx[stmt.from.alias] = row; return ctx;
  });
  var self = this;
  stmt.joins.forEach(function (join) {
    var joinTable = self.getTable(join.table.table);
    var hashable = join.on && join.on.kind === 'cmp' && join.on.op === '=' &&
      join.on.left.kind === 'column' && join.on.right.kind === 'column' &&
      join.on.left.table && join.on.right.table &&
      (join.on.left.table === join.table.alias) !== (join.on.right.table === join.table.alias);
    var out = [];
    if (hashable) {
      var newSide = join.on.left.table === join.table.alias ? join.on.left : join.on.right;
      var oldSide = join.on.left.table === join.table.alias ? join.on.right : join.on.left;
      var hash = {};
      joinTable.rows.forEach(function (row) {
        var key = row[newSide.column];
        if (key == null) return;
        var k = typeof key + ':' + key;
        (hash[k] = hash[k] || []).push(row);
      });
      self.rowsScanned += joinTable.rows.length;
      contexts.forEach(function (ctx) {
        var key = evalExpr(oldSide, ctx, null);
        var matches = key == null ? [] : (hash[typeof key + ':' + key] || []);
        if (matches.length) matches.forEach(function (row) {
          var next = cloneCtx(ctx); next[join.table.alias] = row; out.push(next);
        });
        else if (join.joinType === 'left') {
          var padded = cloneCtx(ctx);
          padded[join.table.alias] = nullRow(joinTable);
          out.push(padded);
        }
      });
    } else {
      contexts.forEach(function (ctx) {
        var matched = false;
        joinTable.rows.forEach(function (row) {
          var next = cloneCtx(ctx); next[join.table.alias] = row;
          if (join.joinType === 'cross' || truthy(evalExpr(join.on, next, null))) {
            out.push(next); matched = true;
          }
        });
        self.rowsScanned += joinTable.rows.length;
        if (!matched && join.joinType === 'left') {
          var padded = cloneCtx(ctx);
          padded[join.table.alias] = nullRow(joinTable);
          out.push(padded);
        }
      });
    }
    contexts = out;
  });
  if (stmt.where) contexts = contexts.filter(function (ctx) {
    return truthy(evalExpr(stmt.where, ctx, null));
  });
  var hasAggregate = stmt.columns.some(function (c) { return c.expr && containsAggregate(c.expr); }) ||
    containsAggregate(stmt.having);
  var projected = []; // {output, ctx, group}
  if (stmt.groupBy || hasAggregate) {
    var groups = {}, order = [];
    if (stmt.groupBy) {
      contexts.forEach(function (ctx) {
        var key = stmt.groupBy.map(function (e) {
          var v = evalExpr(e, ctx, null);
          return typeof v + ':' + v;
        }).join('|');
        if (!groups[key]) { groups[key] = []; order.push(key); }
        groups[key].push(ctx);
      });
    } else {
      groups.all = contexts; order = ['all'];
    }
    order.forEach(function (key) {
      var rows = groups[key];
      var rep = rows[0] || emptyCtx(stmt, self);
      var group = { rows: rows, output: null };
      var output = projectColumns(stmt.columns, rep, group, self, stmt);
      group.output = output;
      if (stmt.having && !truthy(evalExpr(stmt.having, rep, group))) return;
      projected.push({ output: output, ctx: rep, group: group });
    });
  } else {
    contexts.forEach(function (ctx) {
      projected.push({ output: projectColumns(stmt.columns, ctx, null, self, stmt),
        ctx: ctx, group: null });
    });
  }
  if (stmt.distinct) {
    var seen = {};
    projected = projected.filter(function (p) {
      var key = JSON.stringify(p.output);
      if (seen[key]) return false; seen[key] = 1; return true;
    });
  }
  if (stmt.orderBy) {
    projected.sort(function (a, b) {
      for (var i = 0; i < stmt.orderBy.length; i++) {
        var o = stmt.orderBy[i];
        var va, vb;
        try { va = evalExpr(o.expr, a.ctx, a.group); } catch (e) {
          va = a.output[o.expr.column];
        }
        try { vb = evalExpr(o.expr, b.ctx, b.group); } catch (e) {
          vb = b.output[o.expr.column];
        }
        if (va === undefined && o.expr.kind === 'column') va = a.output[o.expr.column];
        if (vb === undefined && o.expr.kind === 'column') vb = b.output[o.expr.column];
        var cmp = compareValues(va, vb);
        if (cmp !== 0) return o.dir === 'desc' ? -cmp : cmp;
      }
      return 0;
    });
  }
  var total = projected.length;
  if (stmt.offset) projected = projected.slice(stmt.offset);
  if (stmt.limit != null) projected = projected.slice(0, stmt.limit);
  var columns = projected.length ? Object.keys(projected[0].output)
    : outputColumnNames(stmt, this);
  return { columns: columns,
    rows: projected.map(function (p) { return p.output; }),
    rowCount: projected.length, totalBeforeLimit: total,
    plan: scan.plan };
};
function cloneCtx(ctx) {
  var out = {};
  Object.keys(ctx).forEach(function (k) { out[k] = ctx[k]; });
  return out;
}
function nullRow(table) {
  var row = { _rid: -1 };
  table.columns.forEach(function (c) { row[c.name] = null; });
  return row;
}
function emptyCtx(stmt, db) {
  var ctx = {};
  ctx[stmt.from.alias] = nullRow(db.getTable(stmt.from.table));
  stmt.joins.forEach(function (j) { ctx[j.table.alias] = nullRow(db.getTable(j.table.table)); });
  return ctx;
}
function projectColumns(columns, ctx, group, db, stmt) {
  var output = {};
  columns.forEach(function (col) {
    if (col.star) {
      var aliases = col.table ? [col.table] : Object.keys(ctx);
      aliases.forEach(function (alias) {
        var row = ctx[alias];
        if (!row) return;
        Object.keys(row).forEach(function (name) {
          if (name === '_rid') return;
          output[aliases.length > 1 && name in output ? alias + '.' + name : name] = row[name];
        });
      });
      return;
    }
    var name = col.alias || (col.expr.kind === 'column' ? col.expr.column : exprToString(col.expr));
    output[name] = evalExpr(col.expr, ctx, group);
  });
  return output;
}
function outputColumnNames(stmt, db) {
  var names = [];
  stmt.columns.forEach(function (col) {
    if (col.star) {
      var table = db.getTable(stmt.from.table);
      names = names.concat(table.columnNames());
    } else names.push(col.alias || (col.expr.kind === 'column' ? col.expr.column : exprToString(col.expr)));
  });
  return names;
}
Database.prototype.execute = function (sql) {
  if (this.crashed) throw sqlError('database crashed; recover() first');
  var statements = parseSQL(sql);
  var results = statements.map(function (stmt) { return this.executeStatement(stmt); }, this);
  return results.length === 1 ? results[0] : results;
};
Database.prototype.executeStatement = function (stmt) {
  this.queryCount++;
  switch (stmt.type) {
    case 'select': {
      this.acquireLock(stmt.from.table, 'S');
      var r = this.executeSelect(stmt);
      return { type: 'select', columns: r.columns, rows: r.rows,
        rowCount: r.rowCount, totalBeforeLimit: r.totalBeforeLimit, plan: r.plan };
    }
    case 'insert': {
      var table = this.getTable(stmt.table);
      this.acquireLock(stmt.table, 'X');
      var columns = stmt.columns || table.columnNames();
      var inserted = 0, self = this;
      stmt.rows.forEach(function (exprs) {
        var values = {};
        columns.forEach(function (col, i) { values[col] = evalExpr(exprs[i], {}, null); });
        var row = table.insertRow(values);
        self.logWal('insert', stmt.table, null, row);
        if (self.activeTx) self.activeTx.undo.push({ kind: 'insert', table: stmt.table, rid: row._rid });
        inserted++;
      });
      return { type: 'insert', inserted: inserted, rowCount: inserted };
    }
    case 'update': {
      var ut = this.getTable(stmt.table);
      this.acquireLock(stmt.table, 'X');
      var updated = 0, self2 = this;
      ut.rows.slice().forEach(function (row) {
        var ctx = {}; ctx[stmt.table] = row;
        if (stmt.where && !truthy(evalExpr(stmt.where, ctx, null))) return;
        var before = clone(row), changes = {};
        stmt.assignments.forEach(function (a) { changes[a.column] = evalExpr(a.expr, ctx, null); });
        ut.updateRow(row, changes);
        self2.logWal('update', stmt.table, before, row);
        if (self2.activeTx) self2.activeTx.undo.push({ kind: 'update', table: stmt.table,
          rid: row._rid, before: before });
        updated++;
      });
      return { type: 'update', updated: updated, rowCount: updated };
    }
    case 'delete': {
      var dt = this.getTable(stmt.table);
      this.acquireLock(stmt.table, 'X');
      var deleted = 0, self3 = this;
      dt.rows.slice().forEach(function (row) {
        var ctx = {}; ctx[stmt.table] = row;
        if (stmt.where && !truthy(evalExpr(stmt.where, ctx, null))) return;
        self3.logWal('delete', stmt.table, row, null);
        if (self3.activeTx) self3.activeTx.undo.push({ kind: 'delete', table: stmt.table, before: clone(row) });
        dt.deleteRow(row);
        deleted++;
      });
      return { type: 'delete', deleted: deleted, rowCount: deleted };
    }
    case 'createTable':
      this.createTable(stmt.table, stmt.columns);
      return { type: 'createTable', table: stmt.table, rowCount: 0 };
    case 'dropTable':
      this.dropTable(stmt.table);
      return { type: 'dropTable', table: stmt.table, rowCount: 0 };
    case 'createIndex': {
      var it = this.getTable(stmt.table);
      it.createIndex(stmt.index, stmt.column, false);
      this.logWal('createIndex', stmt.table, null, { index: stmt.index, column: stmt.column });
      return { type: 'createIndex', index: stmt.index, rowCount: 0 };
    }
    case 'begin': return { type: 'begin', txid: this.begin(), rowCount: 0 };
    case 'commit': return { type: 'commit', txid: this.commit(), rowCount: 0 };
    case 'rollback': return { type: 'rollback', txid: this.rollback(), rowCount: 0 };
    case 'explain': return { type: 'explain', plan: this.explain(stmt.statement), rowCount: 0 };
    default: throw sqlError('cannot execute ' + stmt.type);
  }
};
Database.prototype.stats = function () {
  var self = this, totalRows = 0, totalIndexes = 0;
  var tables = Object.keys(this.tables).map(function (name) {
    var s = self.tables[name].stats();
    totalRows += s.rows; totalIndexes += s.indexes.length;
    return s;
  });
  return { tables: tables.length, rows: totalRows, indexes: totalIndexes,
    walRecords: this.wal.length, lsn: this.lsn, checkpointLsn: this.checkpointLsn,
    queries: this.queryCount, rowsScanned: this.rowsScanned,
    inTransaction: !!this.activeTx, crashed: this.crashed, tableStats: tables };
};
Database.prototype.loadCatalog = function (opts) {
  opts = opts || {};
  var c = catalog();
  var schemaLimit = opts.schemas != null ? opts.schemas : 12;
  var rowLimit = opts.rows != null ? opts.rows : 4000;
  var created = 0, inserted = 0;
  var self = this;
  (c.schemas || []).slice(0, schemaLimit).forEach(function (schema) {
    if (self.tables[schema.table]) return;
    self.createTable(schema.table, schema.columns.map(function (col) {
      return { name: col.name, type: col.type, primaryKey: !!col.primaryKey,
        unique: !!col.unique, notNull: !!col.notNull, default: null };
    }), true);
    (schema.indexes || []).forEach(function (idx) {
      try { self.tables[schema.table].createIndex(idx.name, idx.column, !!idx.unique); }
      catch (e) { /* duplicate index name */ }
    });
    created++;
  });
  var perTable = {};
  (c.rows || []).forEach(function (entry) {
    if (inserted >= rowLimit) return;
    var table = self.tables[entry.table];
    if (!table) return;
    try {
      var row = table.insertRow(clone(entry.row));
      self.logWal('insert', entry.table, null, row);
      inserted++; perTable[entry.table] = (perTable[entry.table] || 0) + 1;
    } catch (e) { /* unique violation in seed data: skip */ }
  });
  this.takeCheckpoint();
  return { tablesCreated: created, rowsInserted: inserted, perTable: perTable };
};
function searchCatalog(kind, query, limit) {
  var items = catalog()[kind] || [];
  var q = String(query || '').toLowerCase(), out = [];
  for (var i = 0; i < items.length && out.length < (limit || 50); i++) {
    if (!q || JSON.stringify(items[i]).toLowerCase().indexOf(q) >= 0) out.push(items[i]);
  }
  return out;
}
function catalogStats() {
  var c = catalog();
  var rowsByTable = {};
  (c.rows || []).forEach(function (r) { rowsByTable[r.table] = (rowsByTable[r.table] || 0) + 1; });
  return { schemas: (c.schemas || []).length, rows: (c.rows || []).length,
    queries: (c.queries || []).length, indexes: (c.indexes || []).length, rowsByTable: rowsByTable };
}
function formatResult(result) {
  if (!result || result.type !== 'select') return JSON.stringify(result);
  var widths = result.columns.map(function (c) { return c.length; });
  result.rows.forEach(function (row) {
    result.columns.forEach(function (c, i) {
      widths[i] = Math.max(widths[i], String(row[c] == null ? 'NULL' : row[c]).length);
    });
  });
  function line(cells) {
    return cells.map(function (cell, i) {
      var s = String(cell == null ? 'NULL' : cell);
      while (s.length < widths[i]) s += ' ';
      return s;
    }).join(' | ');
  }
  var out = [line(result.columns),
    widths.map(function (w) { return new Array(w + 1).join('-'); }).join('-+-')];
  result.rows.forEach(function (row) {
    out.push(line(result.columns.map(function (c) { return row[c]; })));
  });
  out.push('(' + result.rowCount + ' rows)');
  return out.join('\n');
}

var DatabaseCore = {
  BPlusTree: BPlusTree, BPlusNode: BPlusNode, bulkLoadBPlus: bulkLoadBPlus,
  tokenizeSQL: tokenizeSQL, parseSQL: parseSQL, exprToString: exprToString,
  evalExpr: evalExpr, computeAggregate: computeAggregate, likeToRegExp: likeToRegExp,
  Table: Table, Database: Database, formatResult: formatResult,
  searchCatalog: searchCatalog, catalogStats: catalogStats, catalog: catalog,
  compareValues: compareValues
};
if (typeof window !== 'undefined' && window.SING) {
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.databaseCore = DatabaseCore;
}
if (typeof module !== 'undefined' && module.exports) module.exports = DatabaseCore;
})();
