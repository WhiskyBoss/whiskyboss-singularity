/* WhiskyBoss Singularity #1005 — SAT/SMT/prover UI.
   Copyright © WhiskyBoss, All Rights Reserved. WHISKYBOSS-SINGULARITY-1005 */
(function(){'use strict';
function cores(){
  var e=(typeof window!=='undefined'&&window.SING&&window.SING.engines)||{};
  return{core:e.satCore,smt:e.satSmtCore,prover:e.satProverCore};}
function esc(s){return String(s).replace(/[&<>"']/g,function(c){
  return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function fmt(n){return typeof n==='number'?n.toLocaleString('en-US'):String(n);}
var STYLE='font-family:system-ui,sans-serif;color:inherit;max-width:1180px;margin:0 auto;padding:12px;';
var CARD='border:1px solid rgba(128,128,128,.35);border-radius:12px;padding:14px;margin:10px 0;';
var BTN='padding:7px 14px;border-radius:8px;border:1px solid rgba(128,128,128,.5);cursor:pointer;background:rgba(128,128,128,.12);color:inherit;margin:2px;';
var INP='width:100%;box-sizing:border-box;border-radius:8px;padding:9px;font-family:ui-monospace,monospace;background:rgba(128,128,128,.08);color:inherit;border:1px solid rgba(128,128,128,.4);';
function stat(label,value){
  return '<div style="flex:1 1 120px;'+CARD+'margin:4px;text-align:center">'+
    '<div class="sing-stat-value" style="font-weight:700">'+esc(value)+'</div>'+
    '<div style="opacity:.7;font-size:12px">'+esc(label)+'</div></div>';}
function table(head,rows){
  return '<div style="overflow:auto"><table style="border-collapse:collapse;width:100%;font-size:13px">'+
    '<tr>'+head.map(function(h){return '<th style="text-align:left;padding:5px;border-bottom:1px solid rgba(128,128,128,.4)">'+esc(h)+'</th>';}).join('')+'</tr>'+
    rows.map(function(r){return '<tr>'+r.map(function(c){
      return '<td style="padding:5px;border-bottom:1px solid rgba(128,128,128,.2);overflow-wrap:anywhere">'+esc(c)+'</td>';}).join('')+'</tr>';}).join('')+
    '</table></div>';}

function open(el,ctx){
  var C=cores(),Core=C.core,Smt=C.smt,P=C.prover;
  var stats=Core?Core.catalogStats():{instances:0,theorems:0,smt:0,families:{},totalClauses:0};
  el.innerHTML='<div style="'+STYLE+'">'+
    '<h2 style="margin:4px 0">🧩 SAT · SMT · Theorem Prover</h2>'+
    '<p style="opacity:.8;margin:4px 0">CDCL solver (watched literals, 1-UIP learning, VSIDS, Luby restarts) + DPLL, '+
    'SMT (equality/congruence, difference logic, linear arithmetic, DPLL(T)), resolution &amp; natural-deduction prover. '+
    'Catalog instances are generated problems (示意/模擬), each genuinely solved on demand.</p>'+
    '<div style="display:flex;flex-wrap:wrap">'+
      stat('catalog instances',fmt(stats.instances))+
      stat('catalog clauses',fmt(stats.totalClauses))+
      stat('theorems',fmt(stats.theorems))+
      stat('SMT problems',fmt(stats.smt))+
      stat('families',fmt(Object.keys(stats.families).length))+
    '</div>'+
    '<div id="sat-tabs"></div><div id="sat-body"></div>'+
    '<p style="opacity:.55;font-size:12px">Copyright © WhiskyBoss, All Rights Reserved. WHISKYBOSS-SINGULARITY-1005</p></div>';
  var tabsEl=el.querySelector('#sat-tabs'),body=el.querySelector('#sat-body');
  var TABS=[['solver','Solver'],['catalog','Problem catalog'],['encode','Encodings'],
    ['smt','SMT'],['prover','Theorem prover'],['bench','Benchmarks']];
  var current={clauses:[[1,2],[-1,3],[-3,2]],nVars:3,name:'demo'};
  function showTab(id){
    tabsEl.innerHTML=TABS.map(function(t){
      return '<button data-tab="'+t[0]+'" style="'+BTN+(t[0]===id?'font-weight:700;text-decoration:underline':'')+'">'+t[1]+'</button>';}).join('');
    tabsEl.querySelectorAll('[data-tab]').forEach(function(b){
      b.onclick=function(){showTab(b.getAttribute('data-tab'));};});
    ({solver:tabSolver,catalog:tabCatalog,encode:tabEncode,smt:tabSMT,
      prover:tabProver,bench:tabBench}[id])();}
  function resultHTML(r,clauses,nVars){
    var color=r.status==='SAT'?'#2e9e5b':(r.status==='UNSAT'?'#c0392b':'#b8860b');
    var h='<div style="'+CARD+'"><span class="sing-stat-value" style="font-weight:800;color:'+color+'">'+r.status+'</span>';
    if(r.stats)h+='<div style="display:flex;flex-wrap:wrap">'+
      stat('decisions',fmt(r.stats.decisions||0))+stat('conflicts',fmt(r.stats.conflicts||0))+
      stat('propagations',fmt(r.stats.propagations||0))+stat('restarts',fmt(r.stats.restarts||0))+
      stat('learnt clauses',fmt(r.stats.learntClauses||0))+
      stat('avg learnt len',(r.stats.avgLearnedLen||0).toFixed(2))+'</div>';
    if(r.model){
      var trues=[],falses=[];
      for(var v=1;v<=nVars;v++)(r.model[v]?trues:falses).push('x'+v);
      h+='<p><b>True:</b> '+esc(trues.join(', ')||'—')+'<br><b>False:</b> '+esc(falses.join(', ')||'—')+'</p>'+
        '<p>Model check: '+(Core.checkModel(clauses,r.model)?'✅ all '+clauses.length+' clauses satisfied':'❌ FAILED')+'</p>';}
    if(r.trace)h+='<details><summary>DPLL trace ('+r.trace.length+' steps)</summary><pre style="overflow:auto;max-height:240px">'+
      esc(r.trace.slice(0,300).map(function(t){return t.type+' '+(t.lit>0?'x'+t.lit:'¬x'+(-t.lit))+' @depth '+t.depth;}).join('\n'))+'</pre></details>';
    return h+'</div>';}

  function tabSolver(){
    body.innerHTML='<div style="'+CARD+'"><h3>CNF input</h3>'+
      '<p style="opacity:.75">DIMACS, or loose CNF: one clause per line, <code>1 -2 3</code>, or <code>(1 v -2) &amp; (3)</code>.</p>'+
      '<textarea id="sat-cnf" rows="9" style="'+INP+'">'+esc(Core.toDIMACS(current.clauses,current.nVars,current.name))+'</textarea>'+
      '<div><button id="sat-cdcl" style="'+BTN+'">▶ Solve (CDCL)</button>'+
      '<button id="sat-dpll" style="'+BTN+'">Solve (DPLL + trace)</button>'+
      '<button id="sat-both" style="'+BTN+'">Compare both</button>'+
      '<button id="sat-pre" style="'+BTN+'">Preprocess</button>'+
      '<button id="sat-enum" style="'+BTN+'">Enumerate models (≤20)</button>'+
      '<button id="sat-count" style="'+BTN+'">#SAT count</button>'+
      '<button id="sat-backbone" style="'+BTN+'">Backbone</button></div>'+
      '<label>Assumptions (e.g. <code>1 -3</code>): <input id="sat-assum" style="'+INP+'width:220px;display:inline-block"></label> '+
      '<button id="sat-core" style="'+BTN+'">Unsat core of assumptions</button>'+
      '<div id="sat-out"></div></div>';
    var out=body.querySelector('#sat-out');
    function read(){
      var parsed=Core.parseCNFText(body.querySelector('#sat-cnf').value);
      current={clauses:parsed.clauses,nVars:parsed.nVars,name:'input'};
      return parsed;}
    function guard(fn){return function(){try{fn();}catch(e){
      out.innerHTML='<div style="'+CARD+'color:#c0392b">'+esc(e.message)+'</div>';}};}
    body.querySelector('#sat-cdcl').onclick=guard(function(){
      var p=read(),assum=body.querySelector('#sat-assum').value.trim()
        .split(/\s+/).filter(Boolean).map(Number);
      var t0=performance.now();
      var r=Core.solveCDCL(p.clauses,{nVars:p.nVars,assumptions:assum,timeLimitMs:10000});
      out.innerHTML='<p>'+p.nVars+' vars, '+p.clauses.length+' clauses, '+
        (performance.now()-t0).toFixed(1)+' ms</p>'+resultHTML(r,p.clauses,p.nVars);});
    body.querySelector('#sat-dpll').onclick=guard(function(){
      var p=read();var r=Core.dpll(p.clauses,{nVars:p.nVars,trace:true});
      out.innerHTML=resultHTML(r,p.clauses,p.nVars);});
    body.querySelector('#sat-both').onclick=guard(function(){
      var p=read(),rows=[];
      ['cdcl','dpll'].forEach(function(engine){
        var t0=performance.now();
        var r=engine==='cdcl'?Core.solveCDCL(p.clauses,{nVars:p.nVars})
                             :Core.dpll(p.clauses,{nVars:p.nVars});
        rows.push([engine.toUpperCase(),r.status,(performance.now()-t0).toFixed(1)+' ms',
          fmt(r.stats.decisions),fmt(r.stats.conflicts||r.stats.backtracks||0)]);});
      out.innerHTML=table(['engine','status','time','decisions','conflicts/backtracks'],rows);});
    body.querySelector('#sat-pre').onclick=guard(function(){
      var p=read(),pre=Core.preprocess(p.clauses,{eliminate:true});
      out.innerHTML='<div style="'+CARD+'"><b>Preprocessing</b><pre>'+esc(pre.log.join('\n')||'(nothing)')+
        '</pre><p>'+p.clauses.length+' → '+pre.clauses.length+' clauses, '+
        Object.keys(pre.assign).length+' assigned, '+pre.eliminated.length+' eliminated vars</p></div>';});
    body.querySelector('#sat-enum').onclick=guard(function(){
      var p=read(),e=Core.enumerateModels(p.clauses,{cap:20,nVars:p.nVars});
      out.innerHTML='<div style="'+CARD+'"><b>'+e.models.length+' model(s)</b>'+
        (e.exhausted?' (all)':' (capped)')+'<pre style="overflow:auto">'+esc(e.models.map(function(m){
          var s='';for(var v=1;v<=p.nVars;v++)s+=m[v]?'1':'0';return s;}).join('\n'))+'</pre></div>';});
    body.querySelector('#sat-count').onclick=guard(function(){
      var p=read();
      out.innerHTML='<div style="'+CARD+'">Exact model count: <b class="sing-stat-value">'+
        fmt(Core.countModels(p.clauses,p.nVars))+'</b> / '+fmt(Math.pow(2,p.nVars))+'</div>';});
    body.querySelector('#sat-backbone').onclick=guard(function(){
      var p=read(),b=Core.backbone(p.clauses,{nVars:p.nVars});
      out.innerHTML='<div style="'+CARD+'">Backbone literals (true in every model): <b>'+
        esc(b.backbone.map(function(l){return l>0?'x'+l:'¬x'+(-l);}).join(', ')||'—')+'</b></div>';});
    body.querySelector('#sat-core').onclick=guard(function(){
      var p=read(),assum=body.querySelector('#sat-assum').value.trim()
        .split(/\s+/).filter(Boolean).map(Number);
      var r=Core.unsatCore(p.clauses,assum,{nVars:p.nVars});
      out.innerHTML='<div style="'+CARD+'">'+(r.core?
        'Minimal unsat core: <b>'+esc(r.core.join(' '))+'</b>':'Assumptions are satisfiable together.')+'</div>';});}

  function tabCatalog(){
    var fams=['all'].concat(Object.keys(stats.families).sort());
    body.innerHTML='<div style="'+CARD+'"><h3>Problem catalog ('+fmt(stats.instances)+' generated instances, 示意)</h3>'+
      '<input id="cat-q" placeholder="search id / name / tags…" style="'+INP+'">'+
      '<select id="cat-fam" style="'+BTN+'">'+fams.map(function(f){
        return '<option value="'+esc(f)+'">'+esc(f)+(stats.families[f]?' ('+stats.families[f]+')':'')+'</option>';}).join('')+'</select>'+
      '<select id="cat-exp" style="'+BTN+'"><option value="all">any expected</option>'+
      '<option>SAT</option><option>UNSAT</option><option>UNKNOWN</option></select>'+
      '<div id="cat-list"></div><div id="cat-out"></div></div>';
    var list=body.querySelector('#cat-list'),out=body.querySelector('#cat-out');
    function render(){
      var hits=Core.catalogSearch(body.querySelector('#cat-q').value,
        body.querySelector('#cat-fam').value,body.querySelector('#cat-exp').value);
      list.innerHTML='<p>'+fmt(hits.length)+' match(es), showing first 60</p>'+
        table(['id','family','vars','clauses','expected','difficulty',''],
          hits.slice(0,60).map(function(i){return[i.id,i.family,i.nVars,i.clauses.length,
            i.expected,'★'.repeat(i.difficulty||1),''];}))+
        hits.slice(0,60).map(function(i,idx){
          return '<button data-load="'+idx+'" style="'+BTN+'">Load &amp; solve '+esc(i.id)+'</button>';}).join('');
      list.querySelectorAll('[data-load]').forEach(function(b){
        b.onclick=function(){var inst=hits[+b.getAttribute('data-load')];
          current={clauses:inst.clauses,nVars:inst.nVars,name:inst.id};
          var t0=performance.now();
          var r=Core.solveCDCL(inst.clauses,{nVars:inst.nVars,timeLimitMs:10000});
          out.innerHTML='<h4>'+esc(inst.name)+'</h4><p>'+esc(inst.desc)+'</p><p>expected '+
            inst.expected+' · '+(performance.now()-t0).toFixed(1)+' ms</p>'+
            resultHTML(r,inst.clauses,inst.nVars)+
            '<button id="cat-tosolver" style="'+BTN+'">Open in Solver tab</button>';
          out.querySelector('#cat-tosolver').onclick=function(){showTab('solver');};};});}
    ['cat-q','cat-fam','cat-exp'].forEach(function(id){
      body.querySelector('#'+id).oninput=render;body.querySelector('#'+id).onchange=render;});
    render();}

  function tabEncode(){
    body.innerHTML='<div style="'+CARD+'"><h3>Encodings → SAT</h3>'+
      '<div id="enc-btns"></div><div id="enc-out"></div></div>';
    var out=body.querySelector('#enc-out'),btns=body.querySelector('#enc-btns');
    var demos=[
      ['Pigeonhole 6→5 (UNSAT)',function(){var e=Core.encodePigeonhole(6,5);
        return{enc:e,show:function(){return'6 pigeons, 5 holes — no placement exists.';}};}],
      ['Graph coloring: Petersen graph, 3 colors',function(){
        var edges=[];for(var i=0;i<5;i++){edges.push([i,(i+1)%5]);edges.push([i,i+5]);edges.push([5+i,5+(i+2)%5]);}
        var e=Core.encodeGraphColoring(10,edges,3);
        return{enc:e,show:function(m){return'colors: '+e.decode(m).join(' ');}};}],
      ['8-Queens',function(){var e=Core.encodeNQueens(8);
        return{enc:e,show:function(m){var q=e.decode(m),rows=[];
          for(var r=0;r<8;r++){var row='';for(var c=0;c<8;c++)row+=q[r]===c?'♛':'·';rows.push(row);}
          return rows.join('\n');}};}],
      ['Sudoku 9×9 (generated, 示意)',function(){
        var g=Core.generateSudoku(9,45,42),e=Core.encodeSudoku(g.puzzle);
        return{enc:e,show:function(m){var s=e.decode(m),rows=[];
          for(var r=0;r<9;r++)rows.push(s.slice(r*9,r*9+9).join(' '));
          return rows.join('\n');}};}],
      ['Ramsey R(3,3): K5 edge 2-coloring, no mono triangle',function(){
        var e=Core.encodeRamsey(5);return{enc:e,show:function(){return'K5 works; K6 would be UNSAT.';}};}],
      ['Factor 143 = a×b (circuit SAT)',function(){var e=Core.encodeFactoring(143,5,5);
        return{enc:e,show:function(m){var d=e.decode(m);return d.a+' × '+d.b+' = '+(d.a*d.b);}};}],
      ['Hamiltonian path: 4×4 grid',function(){
        var g=Core.gridGraph(4,4),e=Core.encodeHamiltonianPath(g.nNodes,g.edges);
        return{enc:e,show:function(m){return'path: '+e.decode(m).join(' → ');}};}],
      ['Random 3-SAT phase transition (n=60, ratio 4.26)',function(){
        var g=Core.randomKSAT(60,4.26,3,7,false);
        return{enc:{clauses:g.clauses,nVars:g.nVars},show:function(){return'near the SAT/UNSAT threshold.';}};}]
    ];
    btns.innerHTML=demos.map(function(d,i){
      return '<button data-enc="'+i+'" style="'+BTN+'">'+esc(d[0])+'</button>';}).join('');
    btns.querySelectorAll('[data-enc]').forEach(function(b){
      b.onclick=function(){var d=demos[+b.getAttribute('data-enc')],built=d[1]();
        current={clauses:built.enc.clauses,nVars:built.enc.nVars,name:d[0]};
        var t0=performance.now();
        var r=Core.solveCDCL(built.enc.clauses,{nVars:built.enc.nVars,timeLimitMs:10000});
        out.innerHTML='<h4>'+esc(d[0])+'</h4><p>'+built.enc.nVars+' vars, '+
          built.enc.clauses.length+' clauses, '+(performance.now()-t0).toFixed(1)+' ms</p>'+
          resultHTML(r,built.enc.clauses,built.enc.nVars)+
          (r.model?'<pre style="font-size:16px;overflow:auto">'+esc(built.show(r.model))+'</pre>':
                   '<p>'+esc(built.show(null))+'</p>');};});}

  function tabSMT(){
    var smtCat=Core.catalog().smt||[];
    body.innerHTML='<div style="'+CARD+'"><h3>SMT theories</h3>'+
      '<h4>Linear arithmetic (Fourier–Motzkin)</h4>'+
      '<textarea id="smt-lin" rows="4" style="'+INP+'">2x + 3y &lt;= 12\nx - y &gt;= 1\nx &gt;= 0\ny &gt;= 0</textarea>'+
      '<label><input type="checkbox" id="smt-int"> integers</label> '+
      '<button id="smt-lin-go" style="'+BTN+'">Solve linear</button>'+
      '<h4>Difference logic (x − y ≤ c)</h4>'+
      '<textarea id="smt-diff" rows="4" style="'+INP+'">a - b &lt;= 3\nb - c &lt;= 2\nc - a &lt;= -6</textarea>'+
      '<button id="smt-diff-go" style="'+BTN+'">Solve difference</button>'+
      '<h4>Equality + uninterpreted functions</h4>'+
      '<textarea id="smt-euf" rows="4" style="'+INP+'">a = b\nf(a) = c\nf(b) != c</textarea>'+
      '<button id="smt-euf-go" style="'+BTN+'">Solve EUF</button>'+
      '<h4>DPLL(T): boolean structure over theory atoms</h4>'+
      '<p style="opacity:.75">Formula <code>A or B</code> where A := x≤0, B := x≥5 — plus ¬A∧¬B is theory-UNSAT.</p>'+
      '<input id="smt-dpllt-f" value="(A or B) and not A" style="'+INP+'">'+
      '<button id="smt-dpllt-go" style="'+BTN+'">Solve DPLL(T)</button>'+
      '<h4>Catalog SMT problems ('+smtCat.length+')</h4>'+
      '<select id="smt-cat" style="'+BTN+'">'+smtCat.slice(0,200).map(function(s,i){
        return '<option value="'+i+'">'+esc(s.id+' · '+s.kind+' · expected '+s.expected)+'</option>';}).join('')+'</select>'+
      '<button id="smt-cat-go" style="'+BTN+'">Solve catalog entry</button>'+
      '<div id="smt-out"></div></div>';
    var out=body.querySelector('#smt-out');
    function show(title,obj){out.innerHTML='<div style="'+CARD+'"><b>'+esc(title)+'</b>'+
      '<pre style="overflow:auto">'+esc(JSON.stringify(obj,function(k,v){
        return typeof v==='function'?undefined:v;},2))+'</pre></div>';}
    function guard(fn){return function(){try{fn();}catch(e){show('error',{message:e.message});}};}
    body.querySelector('#smt-lin-go').onclick=guard(function(){
      var cs=Smt.parseLinear(body.querySelector('#smt-lin').value);
      var r=Smt.solveLinear(cs,{integers:body.querySelector('#smt-int').checked});
      show('linear: '+r.status,{model:r.model,verified:r.model?Smt.evalLinear(cs,r.model):null,reason:r.reason});});
    body.querySelector('#smt-diff-go').onclick=guard(function(){
      var cs=Smt.parseDifference(body.querySelector('#smt-diff').value);
      var r=Smt.solveDifference(cs);
      show('difference: '+r.status,{model:r.model,negativeCycle:r.negativeCycle,
        verified:r.check?r.check():null});});
    body.querySelector('#smt-euf-go').onclick=guard(function(){
      var assertions=body.querySelector('#smt-euf').value.split(/\n+/).filter(Boolean).map(function(line){
        var m=line.match(/^(.+?)\s*(!=|=)\s*(.+)$/);if(!m)throw new Error('bad assertion '+line);
        return m[2]==='='?{eq:[m[1].trim(),m[3].trim()]}:{neq:[m[1].trim(),m[3].trim()]};});
      var r=Smt.solveEUF(assertions);
      show('EUF: '+r.status,{classes:r.classes,merges:r.merges});});
    body.querySelector('#smt-dpllt-go').onclick=guard(function(){
      var atoms={A:{kind:'linear',constraint:Smt.parseLinear('x <= 0')[0]},
                 B:{kind:'linear',constraint:Smt.parseLinear('x >= 5')[0]}};
      var r=Smt.dpllT(body.querySelector('#smt-dpllt-f').value,atoms);
      show('DPLL(T): '+r.status,r);});
    body.querySelector('#smt-cat-go').onclick=guard(function(){
      var entry=smtCat[+body.querySelector('#smt-cat').value];
      var r=Smt.solveCatalogEntry(entry);
      show(entry.id+' expected '+entry.expected+' → '+r.status,
        {text:entry.text,assertions:entry.assertions,model:r.model,classes:r.classes,
         negativeCycle:r.negativeCycle});});}

  function tabProver(){
    var theorems=Core.catalog().theorems||[];
    body.innerHTML='<div style="'+CARD+'"><h3>Theorem prover</h3>'+
      '<p style="opacity:.75">Operators: <code>not and or xor -&gt; &lt;-&gt;</code> or ¬ ∧ ∨ → ↔.</p>'+
      '<input id="pr-f" value="((A -> B) and (B -> C)) -> (A -> C)" style="'+INP+'">'+
      '<div><button id="pr-classify" style="'+BTN+'">Classify + truth table</button>'+
      '<button id="pr-cnf" style="'+BTN+'">CNF / DNF / NNF</button>'+
      '<button id="pr-sequent" style="'+BTN+'">Sequent proof ⊢ F</button>'+
      '<button id="pr-bdd" style="'+BTN+'">ROBDD</button></div>'+
      '<h4>Entailment by resolution</h4>'+
      '<textarea id="pr-prem" rows="3" style="'+INP+'">A -> B\nB -> C</textarea>'+
      '<input id="pr-conc" value="A -> C" style="'+INP+'">'+
      '<button id="pr-res" style="'+BTN+'">Prove by resolution</button>'+
      '<button id="pr-nd" style="'+BTN+'">Check sample natural-deduction proof</button>'+
      '<h4>Theorem catalog ('+theorems.length+')</h4>'+
      '<button id="pr-thm" style="'+BTN+'">Verify first 40 catalog theorems</button>'+
      '<div id="pr-out"></div></div>';
    var out=body.querySelector('#pr-out');
    function guard(fn){return function(){try{fn();}catch(e){
      out.innerHTML='<div style="'+CARD+'color:#c0392b">'+esc(e.message)+'</div>';}};}
    function formula(){return P.parse(body.querySelector('#pr-f').value);}
    body.querySelector('#pr-classify').onclick=guard(function(){
      var ast=formula(),c=P.classify(ast),tt=P.truthTable(ast);
      out.innerHTML='<div style="'+CARD+'"><b>'+esc(P.toString(ast))+'</b> — '+c.kind+
        (c.countermodel?'<br>countermodel: '+esc(JSON.stringify(c.countermodel)):'')+'</div>'+
        (tt.rows.length<=32?table(tt.vars.concat(['F']),tt.rows.map(function(r){
          return tt.vars.map(function(v){return r.env[v]?'T':'F';}).concat([r.value?'T':'F']);})):'');});
    body.querySelector('#pr-cnf').onclick=guard(function(){
      var ast=formula();
      out.innerHTML='<div style="'+CARD+'"><pre style="overflow:auto">'+esc(
        'NNF: '+P.toString(P.toNNF(ast))+'\n'+
        'CNF clauses: '+JSON.stringify(P.toCNFDistributive(ast))+'\n'+
        'DNF terms: '+JSON.stringify(P.toDNF(ast))+'\n'+
        'Tseitin: '+JSON.stringify(P.toCNF(ast).clauses))+'</pre></div>';});
    body.querySelector('#pr-sequent').onclick=guard(function(){
      var r=P.sequentProve([],[formula()]);
      out.innerHTML='<div style="'+CARD+'"><b>'+(r.valid?'Provable ✅':'Not provable ❌')+'</b> ('+
        r.steps+' search steps)<pre style="overflow:auto">'+esc(
        P.flattenProof(r.proof).map(function(s){
          return '  '.repeat(s.depth)+'['+s.rule+'] '+s.sequent;}).join('\n'))+'</pre></div>';});
    body.querySelector('#pr-bdd').onclick=guard(function(){
      var b=P.buildBDD(formula());
      out.innerHTML='<div style="'+CARD+'">ROBDD: '+b.nodeCount+' nodes, sat-count '+
        b.satCount+' / '+Math.pow(2,b.vars.length)+', tautology='+b.isTautology+'</div>';});
    body.querySelector('#pr-res').onclick=guard(function(){
      var prem=body.querySelector('#pr-prem').value.split(/\n+/).filter(Boolean);
      var r=P.proveByResolution(prem,body.querySelector('#pr-conc').value);
      var names={};for(var n in r.varId)names[r.varId[n]]=n;
      out.innerHTML='<div style="'+CARD+'"><b>'+(r.valid?'Valid ✅ (empty clause derived)':'Not valid ❌')+
        '</b><pre style="overflow:auto">'+esc((r.proof||[]).map(function(s,i){
          return (i+1)+'. '+(s.clause.length?Core.clauseToString(s.clause,names):'⊥ □')+
            (s.from?'   [resolve '+s.from.join(',')+' on '+(names[s.pivot]||s.pivot)+']':'   [input]');}).join('\n'))+
        '</pre></div>';});
    body.querySelector('#pr-nd').onclick=guard(function(){
      var proof=[
        {formula:'A -> B',rule:'premise'},
        {formula:'B -> C',rule:'premise'},
        {formula:'A',rule:'assumption'},
        {formula:'B',rule:'impE',refs:[0,2]},
        {formula:'C',rule:'impE',refs:[1,3]},
        {formula:'A -> C',rule:'impI',refs:[2,4]}];
      var r=P.checkNaturalDeduction(proof);
      out.innerHTML='<div style="'+CARD+'"><pre>'+esc(proof.map(function(l,i){
        return (i+1)+'. '+l.formula+'   ['+l.rule+(l.refs?' '+l.refs.map(function(x){return x+1;}).join(','):'')+']';}).join('\n'))+
        '</pre><b>'+(r.valid?'Proof checks ✅':'Errors: '+esc(r.errors.join('; ')))+'</b></div>';});
    body.querySelector('#pr-thm').onclick=guard(function(){
      var checked=P.checkTheorems(theorems.slice(0,40));
      out.innerHTML=table(['theorem','formula','tautology'],
        checked.map(function(t){return[t.name,t.formula,t.tautology?'✅':'❌'];}));});}

  function tabBench(){
    body.innerHTML='<div style="'+CARD+'"><h3>Benchmarks</h3>'+
      '<p style="opacity:.75">Runs CDCL over a catalog sample (示意 generated instances) and checks expected status.</p>'+
      '<button id="bn-30" style="'+BTN+'">Benchmark 30 catalog instances</button>'+
      '<button id="bn-phase" style="'+BTN+'">Phase-transition sweep (random 3-SAT)</button>'+
      '<button id="bn-php" style="'+BTN+'">Pigeonhole scaling</button>'+
      '<div id="bn-out"></div></div>';
    var out=body.querySelector('#bn-out');
    body.querySelector('#bn-30').onclick=function(){
      var insts=Core.catalog().instances.filter(function(i){return i.clauses.length<=400;});
      var sample=[];for(var i=0;i<insts.length&&sample.length<30;i+=Math.max(1,Math.floor(insts.length/30)))sample.push(insts[i]);
      var b=Core.benchmark(sample,{timeLimitMs:5000});
      out.innerHTML='<p>Solved '+b.solved+'/'+b.total+' in '+b.totalMs+' ms · all expected match: '+b.allOk+'</p>'+
        table(['id','family','vars','clauses','status','expected','ms','conflicts'],
          b.rows.map(function(r){return[r.id,r.family,r.nVars,r.nClauses,r.status,r.expected,r.ms,r.conflicts];}));};
    body.querySelector('#bn-phase').onclick=function(){
      var rows=[];
      [3.0,3.5,4.0,4.26,4.5,5.0].forEach(function(ratio){
        var sat=0,conf=0,t0=performance.now();
        for(var seed=1;seed<=8;seed++){
          var g=Core.randomKSAT(50,ratio,3,seed*97+Math.round(ratio*100),false);
          var r=Core.solveCDCL(g.clauses,{timeLimitMs:5000});
          if(r.status==='SAT')sat++;conf+=r.stats.conflicts;}
        rows.push([ratio,sat+'/8 SAT',Math.round(conf/8)+' avg conflicts',
          Math.round(performance.now()-t0)+' ms']);});
      out.innerHTML='<p>Random 3-SAT, n=50: hardness peaks near ratio ≈ 4.26.</p>'+
        table(['clause/var ratio','SAT fraction','conflicts','time'],rows);};
    body.querySelector('#bn-php').onclick=function(){
      var rows=[];
      [4,5,6,7].forEach(function(p){
        var e=Core.encodePigeonhole(p,p-1),t0=performance.now();
        var r=Core.solveCDCL(e.clauses,{nVars:e.nVars,timeLimitMs:10000});
        rows.push([p+' pigeons → '+(p-1)+' holes',e.nVars,e.clauses.length,r.status,
          Math.round(performance.now()-t0)+' ms',r.stats.conflicts]);});
      out.innerHTML=table(['instance','vars','clauses','status','time','conflicts'],rows);};}

  showTab('solver');
  if(ctx&&ctx.log)ctx.log('sat engine opened');
  return function destroy(){el.innerHTML='';};
}
var api={id:'sat',name:'SAT · SMT · Prover',icon:'🧩',
  tagline:'CDCL SAT solver, SMT theories, theorem prover, problem catalog',open:open};
if(typeof window!=='undefined'&&window.SING&&window.SING.registerEngine)window.SING.registerEngine(api);
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})();
