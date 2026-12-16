/* WhiskyBoss Singularity #1005 — Database engine UI.
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005 */
(function () {
'use strict';
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmt(n) {
  return typeof n === 'number' ? n.toLocaleString('en-US') : esc(n);
}
function open(el, ctx) {
  var Core = window.SING.engines.databaseCore;
  var db = new Core.Database();
  var loaded = db.loadCatalog({ schemas: 12, rows: 4000 });
  var catStats = Core.catalogStats();
  var tree = new Core.BPlusTree(4);
  var destroyed = false;

  el.innerHTML =
    '<div class="sing-engine db-engine">' +
    '<h2>🗄️ Database — B+tree · SQL · transactions · WAL <small>（模擬 simulated）</small></h2>' +
    '<p class="sing-note">A working relational engine: SQL lexer/parser, cost-based optimizer ' +
    '(seq vs B+tree index scan, hash vs nested-loop join), ACID transactions and WAL crash ' +
    'recovery. Catalog: ' + fmt(catStats.schemas) + ' schemas, ' + fmt(catStats.rows) +
    ' seed rows, ' + fmt(catStats.queries) + ' example queries. Loaded ' +
    loaded.tablesCreated + ' tables / ' + fmt(loaded.rowsInserted) + ' rows.</p>' +
    '<div class="sing-stats" id="db-stats"></div>' +

    '<section class="sing-panel"><h3>SQL console</h3>' +
    '<label>Example <select id="db-example"></select></label> ' +
    '<button id="db-load-example">Load</button>' +
    '<textarea id="db-sql" rows="4" style="width:100%;font-family:monospace">' +
    'SELECT category, COUNT(*) AS n, ROUND(AVG(price), 2) AS avg_price FROM products GROUP BY category ORDER BY n DESC LIMIT 10;' +
    '</textarea>' +
    '<div><button id="db-run">▶ Run</button> <button id="db-explain">Explain</button> ' +
    '<button id="db-begin">BEGIN</button> <button id="db-commit">COMMIT</button> ' +
    '<button id="db-rollback">ROLLBACK</button> <span id="db-tx-state"></span></div>' +
    '<div id="db-out"></div></section>' +

    '<section class="sing-panel"><h3>Schema browser</h3>' +
    '<label>Search catalog <input id="db-schema-search" placeholder="e.g. orders, whisky, sensor"></label>' +
    '<div id="db-schema-out"></div>' +
    '<div id="db-tables"></div></section>' +

    '<section class="sing-panel"><h3>B+tree playground</h3>' +
    '<label>Key <input id="db-tree-key" type="number" value="42" style="width:6em"></label> ' +
    '<button id="db-tree-insert">Insert</button> <button id="db-tree-delete">Delete</button> ' +
    '<button id="db-tree-search">Search</button> <button id="db-tree-bulk">Insert 1..60 shuffled</button> ' +
    '<button id="db-tree-clear">Clear</button>' +
    '<div id="db-tree-out"></div>' +
    '<pre id="db-tree-view" style="overflow:auto"></pre></section>' +

    '<section class="sing-panel"><h3>WAL &amp; crash recovery</h3>' +
    '<button id="db-checkpoint">Checkpoint</button> <button id="db-crash">💥 Crash database</button> ' +
    '<button id="db-recover">Recover (replay WAL)</button> <span id="db-crash-out"></span>' +
    '<div id="db-wal"></div></section>' +
    '</div>';

  function $(id) { return el.querySelector('#' + id); }
  function statCard(label, value) {
    return '<div class="sing-stat"><div class="sing-stat-label">' + esc(label) + '</div>' +
      '<div class="sing-stat-value">' + esc(value) + '</div></div>';
  }
  function renderStats() {
    var s = db.stats();
    $('db-stats').innerHTML =
      statCard('Tables', fmt(s.tables)) + statCard('Rows', fmt(s.rows)) +
      statCard('Indexes (B+tree)', fmt(s.indexes)) +
      statCard('WAL records', fmt(s.walRecords)) + statCard('LSN', fmt(s.lsn)) +
      statCard('Checkpoint LSN', fmt(s.checkpointLsn)) +
      statCard('Queries run', fmt(s.queries)) +
      statCard('Rows scanned', fmt(s.rowsScanned)) +
      statCard('Transaction', s.inTransaction ? 'ACTIVE' : 'autocommit') +
      statCard('State', s.crashed ? 'CRASHED' : 'online');
    $('db-tx-state').textContent = s.inTransaction ? '● transaction active' : '';
    renderTables(); renderWal();
  }
  function renderTables() {
    var s = db.stats();
    $('db-tables').innerHTML = '<table class="sing-table"><thead><tr><th>Table</th><th>Rows</th>' +
      '<th>Columns</th><th>Indexes</th></tr></thead><tbody>' +
      s.tableStats.map(function (t) {
        return '<tr><td><b>' + esc(t.name) + '</b></td><td>' + fmt(t.rows) + '</td><td>' +
          esc(t.columns.join(', ')) + '</td><td>' +
          t.indexes.map(function (i) {
            return esc(i.name) + '(' + esc(i.column) + ', h=' + i.height + ')';
          }).join('<br>') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function renderWal() {
    var tail = db.wal.slice(-15).reverse();
    $('db-wal').innerHTML = '<table class="sing-table"><thead><tr><th>LSN</th><th>Tx</th>' +
      '<th>Op</th><th>Table</th></tr></thead><tbody>' +
      tail.map(function (r) {
        return '<tr><td>' + r.lsn + '</td><td>' + r.txid + '</td><td>' + esc(r.op) +
          '</td><td>' + esc(r.table || '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function renderResult(result) {
    if (Array.isArray(result)) {
      $('db-out').innerHTML = result.map(function (r) { return resultHtml(r); }).join('');
      return;
    }
    $('db-out').innerHTML = resultHtml(result);
  }
  function resultHtml(result) {
    if (result.type === 'select') {
      var plan = result.plan
        ? '<p>plan: <b>' + esc(result.plan.method) + ' scan</b>' +
          (result.plan.index ? ' via ' + esc(result.plan.index) : '') +
          ' · cost ' + result.plan.cost.toFixed(2) +
          ' · est. rows ' + result.plan.estimatedRows + '</p>' : '';
      if (!result.rows.length) return plan + '<p>(0 rows)</p>';
      return plan + '<div style="overflow:auto"><table class="sing-table"><thead><tr>' +
        result.columns.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') +
        '</tr></thead><tbody>' +
        result.rows.slice(0, 100).map(function (row) {
          return '<tr>' + result.columns.map(function (c) {
            return '<td>' + esc(row[c] == null ? 'NULL' : row[c]) + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div><p>(' + result.rowCount + ' rows' +
        (result.totalBeforeLimit > result.rowCount
          ? ', ' + result.totalBeforeLimit + ' before LIMIT' : '') + ')</p>';
    }
    if (result.type === 'explain') {
      return '<table class="sing-table"><thead><tr><th>Node</th><th>Cost</th><th>Est. rows</th></tr></thead><tbody>' +
        result.plan.map(function (p) {
          return '<tr><td>' + esc(p.node) + '</td><td>' + esc(p.cost) + '</td><td>' +
            esc(p.estimatedRows == null ? '—' : p.estimatedRows) + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
    return '<p>' + esc(JSON.stringify(result)) + '</p>';
  }
  function runSQL(sql) {
    try {
      var result = db.execute(sql);
      renderResult(result);
      if (ctx && ctx.xp) ctx.xp(2);
    } catch (e) {
      $('db-out').innerHTML = '<p class="sing-error">⚠️ ' + esc(e.message) + '</p>';
    }
    renderStats();
  }
  $('db-run').addEventListener('click', function () { runSQL($('db-sql').value); });
  $('db-explain').addEventListener('click', function () {
    runSQL('EXPLAIN ' + $('db-sql').value.replace(/;\s*$/, ''));
  });
  $('db-begin').addEventListener('click', function () { runSQL('BEGIN'); });
  $('db-commit').addEventListener('click', function () { runSQL('COMMIT'); });
  $('db-rollback').addEventListener('click', function () { runSQL('ROLLBACK'); });

  var queries = Core.catalog().queries;
  $('db-example').innerHTML = queries.slice(0, 300).map(function (q, i) {
    return '<option value="' + i + '">' + esc(q.title) + '</option>';
  }).join('');
  $('db-load-example').addEventListener('click', function () {
    var q = queries[+$('db-example').value];
    if (q) $('db-sql').value = q.sql;
  });

  function renderSchemaSearch() {
    var found = Core.searchCatalog('schemas', $('db-schema-search').value, 12);
    $('db-schema-out').innerHTML = found.length
      ? '<ul>' + found.map(function (s) {
          return '<li><b>' + esc(s.table) + '</b> (' + esc(s.domain) + ') — ' +
            s.columns.map(function (c) {
              return esc(c.name) + ' ' + esc(c.type) + (c.primaryKey ? ' PK' : '');
            }).join(', ') + '</li>';
        }).join('') + '</ul>'
      : '<p>No matching schemas.</p>';
  }
  $('db-schema-search').addEventListener('input', renderSchemaSearch);
  renderSchemaSearch();

  function renderTree(msg) {
    var s = tree.stats(), v = tree.validate();
    $('db-tree-out').innerHTML = '<p>' + esc(msg || '') + ' size=' + s.size + ' height=' + s.height +
      ' leaves=' + s.leaves + ' splits=' + s.splits + ' merges=' + s.merges + ' borrows=' + s.borrows +
      ' valid=' + v.valid + '</p>';
    $('db-tree-view').textContent = tree.size ? tree.toString() : '(empty tree)';
  }
  $('db-tree-insert').addEventListener('click', function () {
    var key = +$('db-tree-key').value;
    tree.insert(key, 'v' + key);
    renderTree('inserted ' + key + ';');
  });
  $('db-tree-delete').addEventListener('click', function () {
    var key = +$('db-tree-key').value;
    renderTree(tree.delete(key) ? 'deleted ' + key + ';' : key + ' not present;');
  });
  $('db-tree-search').addEventListener('click', function () {
    var key = +$('db-tree-key').value;
    var value = tree.search(key);
    renderTree('search ' + key + ' → ' + (value === undefined ? 'not found' : value) + ';');
  });
  $('db-tree-bulk').addEventListener('click', function () {
    var keys = [];
    for (var i = 1; i <= 60; i++) keys.push(i);
    var seed = 1005;
    keys.sort(function () { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed % 3) - 1; });
    keys.forEach(function (k) { tree.insert(k, 'v' + k); });
    renderTree('bulk inserted;');
  });
  $('db-tree-clear').addEventListener('click', function () {
    tree = new Core.BPlusTree(4);
    renderTree('cleared;');
  });
  renderTree('');

  $('db-checkpoint').addEventListener('click', function () {
    $('db-crash-out').textContent = 'checkpoint at LSN ' + db.takeCheckpoint();
    renderStats();
  });
  $('db-crash').addEventListener('click', function () {
    $('db-crash-out').textContent = '💥 ' + JSON.stringify(db.crash());
    $('db-out').innerHTML = '<p>Database crashed （模擬）. Tables are gone from memory; ' +
      'the WAL survives. Recover to replay committed work.</p>';
    renderStats();
  });
  $('db-recover').addEventListener('click', function () {
    var r = db.recover();
    $('db-crash-out').textContent = 'recovered: ' + JSON.stringify(r);
    renderStats();
  });

  renderStats();
  runSQL($('db-sql').value);
  return function destroy() { destroyed = true; };
}
if (typeof window !== 'undefined' && window.SING && window.SING.registerEngine) {
  window.SING.registerEngine({
    id: 'database', name: 'Database', icon: '🗄️',
    tagline: 'B+tree, SQL parser/optimizer/executor, ACID transactions, WAL recovery （模擬）',
    open: open
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { open: open };
})();
