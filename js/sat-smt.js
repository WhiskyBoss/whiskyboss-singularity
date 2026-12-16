/* WhiskyBoss Singularity #1005 — SMT basics: equality + uninterpreted
   functions (congruence closure), difference logic (Bellman-Ford),
   linear arithmetic over rationals (Fourier-Motzkin) & integers (branching),
   DPLL(T) combination, bit-vectors by blasting/brute force.
   Copyright © WhiskyBoss, All Rights Reserved. WHISKYBOSS-SINGULARITY-1005 */
(function(){'use strict';
var Core=(typeof module!=='undefined'&&typeof require!=='undefined')
  ?require('./sat-core.js')
  :((typeof window!=='undefined'&&window.SING&&window.SING.engines&&window.SING.engines.satCore)||null);
var S={};

/* ---------- union-find ---------- */
S.UnionFind=function(){this.parent={};this.rank={};};
S.UnionFind.prototype.find=function(x){
  if(this.parent[x]===undefined){this.parent[x]=x;this.rank[x]=0;}
  var root=x;while(this.parent[root]!==root)root=this.parent[root];
  while(this.parent[x]!==root){var nxt=this.parent[x];this.parent[x]=root;x=nxt;}
  return root;};
S.UnionFind.prototype.union=function(a,b){
  var ra=this.find(a),rb=this.find(b);if(ra===rb)return false;
  if(this.rank[ra]<this.rank[rb]){var t=ra;ra=rb;rb=t;}
  this.parent[rb]=ra;if(this.rank[ra]===this.rank[rb])this.rank[ra]++;
  return true;};
S.UnionFind.prototype.connected=function(a,b){return this.find(a)===this.find(b);};
S.UnionFind.prototype.classes=function(){
  var out={};for(var x in this.parent){var r=this.find(x);
    if(!out[r])out[r]=[];out[r].push(x);}
  return Object.keys(out).map(function(k){return out[k];});};

/* ---------- terms & congruence closure (EUF) ---------- */
/* term: string constant, or {f:'f',args:[term..]} ; text form f(a,g(b)) */
S.parseTerm=function(text){
  var s=String(text).trim(),pos=0;
  function parse(){
    var m=s.slice(pos).match(/^[A-Za-z0-9_]+/);
    if(!m)throw new Error('term: bad at "'+s.slice(pos)+'"');
    var name=m[0];pos+=name.length;
    if(s[pos]==='('){pos++;var args=[];
      if(s[pos]!==')'){args.push(parse());
        while(s[pos]===','){pos++;args.push(parse());}}
      if(s[pos]!==')')throw new Error('term: expected )');
      pos++;return{f:name,args:args};}
    return name;}
  var t=parse();
  if(pos<s.length)throw new Error('term: trailing characters');
  return t;};
S.termToString=function(t){
  if(typeof t==='string')return t;
  return t.f+'('+t.args.map(S.termToString).join(',')+')';};
S.subterms=function(t,out){
  out=out||[];var key=S.termToString(t);
  if(out.indexOf(key)<0)out.push(key);
  if(typeof t!=='string')t.args.forEach(function(a){S.subterms(a,out);});
  return out;};
/* assertions: [{eq:[t1,t2]} | {neq:[t1,t2]}] terms as strings/objects */
S.solveEUF=function(assertions){
  var uf=new S.UnionFind(),terms={},parsed=[];
  function reg(t){var key=S.termToString(t);terms[key]=t;
    if(typeof t!=='string')t.args.forEach(reg);
    uf.find(key);return key;}
  assertions.forEach(function(a){
    var pair=a.eq||a.neq;
    var t1=typeof pair[0]==='string'?S.parseTerm(pair[0]):pair[0];
    var t2=typeof pair[1]==='string'?S.parseTerm(pair[1]):pair[1];
    parsed.push({eq:!!a.eq,a:reg(t1),b:reg(t2)});});
  /* congruence closure: merge eqs, then repeatedly merge f(args) with
     componentwise-equal args until fixpoint */
  var merges=0;
  parsed.forEach(function(p){if(p.eq&&uf.union(p.a,p.b))merges++;});
  var changed=true,rounds=0;
  while(changed){changed=false;rounds++;
    var keys=Object.keys(terms);
    for(var i=0;i<keys.length;i++)for(var j=i+1;j<keys.length;j++){
      var t1=terms[keys[i]],t2=terms[keys[j]];
      if(typeof t1==='string'||typeof t2==='string')continue;
      if(t1.f!==t2.f||t1.args.length!==t2.args.length)continue;
      if(uf.connected(keys[i],keys[j]))continue;
      var allEq=t1.args.every(function(arg,k){
        return uf.connected(S.termToString(arg),S.termToString(t2.args[k]));});
      if(allEq){uf.union(keys[i],keys[j]);merges++;changed=true;}}}
  for(var q=0;q<parsed.length;q++)
    if(!parsed[q].eq&&uf.connected(parsed[q].a,parsed[q].b))
      return{status:'UNSAT',conflict:parsed[q],classes:uf.classes(),merges:merges,rounds:rounds};
  return{status:'SAT',classes:uf.classes(),merges:merges,rounds:rounds,
    equal:function(a,b){
      var ka=S.termToString(typeof a==='string'?S.parseTerm(a):a);
      var kb=S.termToString(typeof b==='string'?S.parseTerm(b):b);
      if(terms[ka]&&terms[kb]&&uf.connected(ka,kb))return true;
      /* unregistered terms: a=b iff assertions + a!=b is UNSAT */
      return S.solveEUF(assertions.concat([{neq:[a,b]}])).status==='UNSAT';}};};

/* ---------- difference logic: x - y <= c ---------- */
/* constraints [{x:'a',y:'b',c:3}] meaning a-b<=3; also {x,c} x<=c, {y,c} -y<=c */
S.solveDifference=function(constraints){
  var vars={},idx={},names=[];
  function id(v){if(idx[v]===undefined){idx[v]=names.length;names.push(v);}return idx[v];}
  constraints.forEach(function(c){if(c.x)id(c.x);if(c.y)id(c.y);});
  var ZERO=names.length;names.push('0');
  var edges=[];
  constraints.forEach(function(c){
    var from=c.y?id(c.y):ZERO,to=c.x?id(c.x):ZERO;
    edges.push({from:from,to:to,w:c.c,
      label:(c.x||'0')+' - '+(c.y||'0')+' <= '+c.c});});
  /* virtual source with 0 edges to all; Bellman-Ford shortest paths */
  var N=names.length,dist=new Array(N).fill(0),pred=new Array(N).fill(-1),predEdge=new Array(N).fill(null);
  var updated=-1;
  for(var i=0;i<N;i++){updated=-1;
    for(var e=0;e<edges.length;e++){var ed=edges[e];
      if(dist[ed.from]+ed.w<dist[ed.to]-1e-12){
        dist[ed.to]=dist[ed.from]+ed.w;pred[ed.to]=ed.from;predEdge[ed.to]=ed;updated=ed.to;}}
    if(updated===-1)break;}
  if(updated!==-1){
    /* extract negative cycle */
    var x=updated;for(var k=0;k<N;k++)x=pred[x];
    var cycle=[],cur=x;
    do{cycle.push(predEdge[cur]?predEdge[cur].label:'?');cur=pred[cur];}while(cur!==x&&cur!==-1);
    return{status:'UNSAT',negativeCycle:cycle.reverse()};}
  var model={};names.forEach(function(n,i){if(n!=='0')model[n]=dist[i]-dist[ZERO];});
  return{status:'SAT',model:model,
    check:function(){return constraints.every(function(c){
      var xv=c.x?model[c.x]:0,yv=c.y?model[c.y]:0;return xv-yv<=c.c+1e-9;});}};};
/* parse "x - y <= 3", "x <= 5", "x >= 2", "x - y < 3" (ints), "x = y + 2" */
S.parseDifference=function(text){
  var out=[];
  String(text).split(/[;\n]+/).forEach(function(line){
    line=line.trim();if(!line)return;
    var m;
    if(m=line.match(/^([A-Za-z]\w*)\s*-\s*([A-Za-z]\w*)\s*(<=|<|>=|>|=)\s*(-?\d+(?:\.\d+)?)$/)){
      var c=+m[4];
      if(m[3]==='<=')out.push({x:m[1],y:m[2],c:c});
      else if(m[3]==='<')out.push({x:m[1],y:m[2],c:c-1});
      else if(m[3]==='>=')out.push({x:m[2],y:m[1],c:-c});
      else if(m[3]==='>')out.push({x:m[2],y:m[1],c:-c-1});
      else{out.push({x:m[1],y:m[2],c:c});out.push({x:m[2],y:m[1],c:-c});}
    }else if(m=line.match(/^([A-Za-z]\w*)\s*(<=|<|>=|>|=)\s*(-?\d+(?:\.\d+)?)$/)){
      var c2=+m[3];
      if(m[2]==='<=')out.push({x:m[1],c:c2});
      else if(m[2]==='<')out.push({x:m[1],c:c2-1});
      else if(m[2]==='>=')out.push({y:m[1],c:-c2});
      else if(m[2]==='>')out.push({y:m[1],c:-c2-1});
      else{out.push({x:m[1],c:c2});out.push({y:m[1],c:-c2});}
    }else throw new Error('difference: cannot parse "'+line+'"');});
  return out;};

/* ---------- linear arithmetic (Fourier-Motzkin over rationals) ---------- */
/* constraint: {coeffs:{x:2,y:-1}, op:'<='|'<'|'>='|'>'|'='|'!=', rhs:5}
   meaning sum coeffs*v  op  rhs. Strict handled with epsilon symbolically:
   track strict flag through elimination (exact for rationals). */
function normConstraint(c){
  var coeffs={},k;
  for(k in c.coeffs)if(c.coeffs[k])coeffs[k]=c.coeffs[k];
  if(c.op==='<='||c.op==='<')return[{coeffs:coeffs,rhs:c.rhs,strict:c.op==='<'}];
  if(c.op==='>='||c.op==='>'){
    var nc={};for(k in coeffs)nc[k]=-coeffs[k];
    return[{coeffs:nc,rhs:-c.rhs,strict:c.op==='>'}];}
  if(c.op==='='){
    var nc2={};for(k in coeffs)nc2[k]=-coeffs[k];
    return[{coeffs:coeffs,rhs:c.rhs,strict:false},{coeffs:nc2,rhs:-c.rhs,strict:false}];}
  throw new Error('linear: op '+c.op+' handled by branching, not FM');}
S.solveLinear=function(constraints,opts){
  opts=opts||{};
  /* disequalities / integers by branching */
  var diseq=constraints.filter(function(c){return c.op==='!=';});
  var rest=constraints.filter(function(c){return c.op!=='!=';});
  if(diseq.length){
    var d=diseq[0],others=diseq.slice(1);
    var lt=Object.assign({},d,{op:'<'}),gt=Object.assign({},d,{op:'>'});
    var r1=S.solveLinear(rest.concat(others,[lt]),opts);
    if(r1.status==='SAT')return r1;
    return S.solveLinear(rest.concat(others,[gt]),opts);}
  var ineqs=[];
  rest.forEach(function(c){ineqs=ineqs.concat(normConstraint(c));});
  var vars={};
  ineqs.forEach(function(c){for(var k in c.coeffs)vars[k]=1;});
  var varList=Object.keys(vars);
  /* eliminate vars one by one, remembering bounds for model extraction */
  var history=[];
  var current=ineqs;
  var order=varList.slice();
  /* eliminate fewest-combinations first (heuristic) */
  function elimCost(cs,v){
    var p=0,n=0;cs.forEach(function(c){if(c.coeffs[v]>0)p++;else if(c.coeffs[v]<0)n++;});
    return p*n;}
  while(order.length){
    order.sort(function(a,b){return elimCost(current,a)-elimCost(current,b);});
    var v=order.shift();
    var pos=[],neg=[],zero=[];
    current.forEach(function(c){
      if(c.coeffs[v]>0)pos.push(c);else if(c.coeffs[v]<0)neg.push(c);else zero.push(c);});
    history.push({v:v,pos:pos,neg:neg});
    var next=zero.slice();
    pos.forEach(function(p){neg.forEach(function(n){
      var coeffs={},all={};
      for(var k in p.coeffs)all[k]=1;for(var k2 in n.coeffs)all[k2]=1;
      for(var k3 in all){if(k3===v)continue;
        var val=(p.coeffs[k3]||0)*(-n.coeffs[v])+(n.coeffs[k3]||0)*(p.coeffs[v]);
        if(Math.abs(val)>1e-12)coeffs[k3]=val;}
      next.push({coeffs:coeffs,
        rhs:p.rhs*(-n.coeffs[v])+n.rhs*(p.coeffs[v]),
        strict:p.strict||n.strict});});});
    /* prune trivially true / detect false, dedupe scaled duplicates loosely */
    current=[];
    for(var i=0;i<next.length;i++){var c=next[i];
      if(Object.keys(c.coeffs).length===0){
        if(c.strict?!(0<c.rhs):!(0<=c.rhs+1e-12))
          return{status:'UNSAT',reason:'derived 0 '+(c.strict?'<':'<=')+' '+c.rhs};
        continue;}
      current.push(c);}
    if(current.length>4000)return{status:'UNKNOWN',reason:'FM blowup (示意 limit)'};}
  for(var j=0;j<current.length;j++){var cc=current[j];
    if(Object.keys(cc.coeffs).length===0&&(cc.strict?!(0<cc.rhs):!(0<=cc.rhs+1e-12)))
      return{status:'UNSAT'};}
  /* back-substitution: choose values within derived bounds */
  var model={};
  for(var h=history.length-1;h>=0;h--){
    var step=history[h],lo=-Infinity,hi=Infinity,loStrict=false,hiStrict=false;
    function bound(c){
      var restSum=0;
      for(var k in c.coeffs)if(k!==step.v)restSum+=c.coeffs[k]*(model[k]||0);
      var a=c.coeffs[step.v],lim=(c.rhs-restSum)/a;
      if(a>0){if(lim<hi){hi=lim;hiStrict=c.strict;}}
      else{if(lim>lo){lo=lim;loStrict=c.strict;}}}
    step.pos.forEach(bound);step.neg.forEach(bound);
    var val;
    if(lo===-Infinity&&hi===Infinity)val=0;
    else if(lo===-Infinity)val=hiStrict?hi-1:hi;
    else if(hi===Infinity)val=loStrict?lo+1:lo;
    else if(Math.abs(hi-lo)<1e-9)val=lo;
    else val=(lo+hi)/2;
    model[step.v]=val;}
  var result={status:'SAT',model:model};
  if(opts.integers){
    var frac=varList.filter(function(v){return Math.abs(model[v]-Math.round(model[v]))>1e-9;});
    if(frac.length){
      var v2=frac[0],fl=Math.floor(model[v2]);
      var depth=opts._depth||0;
      if(depth>60)return{status:'UNKNOWN',reason:'integer branching limit'};
      var opts2=Object.assign({},opts,{_depth:depth+1});
      var rA=S.solveLinear(constraints.concat([{coeffs:mkCoeff(v2),op:'<=',rhs:fl}]),opts2);
      if(rA.status==='SAT')return rA;
      return S.solveLinear(constraints.concat([{coeffs:mkCoeff(v2),op:'>=',rhs:fl+1}]),opts2);}
    var im={};for(var k4 in model)im[k4]=Math.round(model[k4]);
    result.model=im;}
  return result;
  function mkCoeff(v){var o={};o[v]=1;return o;}};
/* parse "2x + 3y <= 10; x - y >= 1" */
S.parseLinear=function(text){
  var out=[];
  String(text).split(/[;\n]+/).forEach(function(line){
    line=line.trim();if(!line)return;
    var m=line.match(/^(.+?)(<=|>=|!=|<|>|=)(.+)$/);
    if(!m)throw new Error('linear: cannot parse "'+line+'"');
    function parseSide(s){
      var coeffs={},constant=0;
      s=s.replace(/-/g,'+-');
      s.split('+').forEach(function(term){
        term=term.trim();if(!term)return;
        var tm=term.match(/^(-?\d+(?:\.\d+)?|-)?\s*\*?\s*([A-Za-z]\w*)?$/);
        if(!tm||(!tm[1]&&!tm[2]))throw new Error('linear: bad term "'+term+'"');
        if(tm[2])coeffs[tm[2]]=(coeffs[tm[2]]||0)+(tm[1]===undefined?1:(tm[1]==='-'?-1:+tm[1]));
        else constant+=+tm[1];});
      return{coeffs:coeffs,constant:constant};}
    var L=parseSide(m[1]),R=parseSide(m[3]),coeffs={};
    for(var k in L.coeffs)coeffs[k]=(coeffs[k]||0)+L.coeffs[k];
    for(var k2 in R.coeffs)coeffs[k2]=(coeffs[k2]||0)-R.coeffs[k2];
    out.push({coeffs:coeffs,op:m[2],rhs:R.constant-L.constant});});
  return out;};
S.evalLinear=function(constraints,model){
  return constraints.every(function(c){
    var sum=0;for(var k in c.coeffs)sum+=c.coeffs[k]*(model[k]||0);
    switch(c.op){
      case'<=':return sum<=c.rhs+1e-9;case'<':return sum<c.rhs-1e-12;
      case'>=':return sum>=c.rhs-1e-9;case'>':return sum>c.rhs+1e-12;
      case'=':return Math.abs(sum-c.rhs)<1e-9;
      case'!=':return Math.abs(sum-c.rhs)>1e-9;}
    return false;});};

/* ---------- DPLL(T): boolean structure over theory atoms ---------- */
/* formula over atom names; atomTheory: {name:{kind:'linear',constraint:{..}} |
   {kind:'diff',constraint:{..}} | {kind:'euf',assertion:{eq:[..]}}} with
   negation handled by flipping the atom constraint. */
function negateAtom(atom){
  if(atom.kind==='linear'){var flip={'<=':'>','<':'>=','>=':'<','>':'<=','=':'!=','!=':'='};
    return{kind:'linear',constraint:Object.assign({},atom.constraint,{op:flip[atom.constraint.op]})};}
  if(atom.kind==='diff'){var c=atom.constraint;
    /* not(x-y<=c)  <=>  y-x <= -c-1 over integers */
    return{kind:'diff',constraint:{x:c.y,y:c.x,c:-c.c-1}};}
  if(atom.kind==='euf'){var a=atom.assertion;
    return{kind:'euf',assertion:a.eq?{neq:a.eq}:{eq:a.neq}};}
  throw new Error('atom kind '+atom.kind);}
function theoryCheck(atoms){
  var lin=[],diff=[],euf=[];
  atoms.forEach(function(a){
    if(a.kind==='linear')lin.push(a.constraint);
    else if(a.kind==='diff')diff.push(a.constraint);
    else if(a.kind==='euf')euf.push(a.assertion);});
  var models={};
  if(lin.length){var r=S.solveLinear(lin);if(r.status!=='SAT')return{status:r.status,theory:'linear'};
    models.linear=r.model;}
  if(diff.length){var r2=S.solveDifference(diff);if(r2.status!=='SAT')return{status:'UNSAT',theory:'diff',detail:r2};
    models.diff=r2.model;}
  if(euf.length){var r3=S.solveEUF(euf);if(r3.status!=='SAT')return{status:'UNSAT',theory:'euf',detail:r3};
    models.euf=r3.classes;}
  return{status:'SAT',models:models};}
S.dpllT=function(formulaText,atomTheory,opts){
  opts=opts||{};
  var names=Object.keys(atomTheory);
  var id={};names.forEach(function(n,i){id[n]=i+1;});
  /* boolean abstraction: replace atom names by x<id> via prover if available,
     else formula must already be CNF clauses over atom indices */
  var clauses;
  if(Array.isArray(formulaText))clauses=formulaText;
  else{
    var P=(typeof module!=='undefined'&&typeof require!=='undefined')
      ?require('./sat-prover.js')
      :(window.SING.engines.satProverCore);
    var ast=P.parse(formulaText);
    var enc=P.toCNF(ast);
    clauses=enc.clauses.map(function(c){return c.map(function(l){
      var name=enc.names[Math.abs(l)];
      return name&&id[name]?(l>0?id[name]:-id[name]):l;});});
    /* Tseitin aux vars collide with atom ids: shift aux above names */
    var auxShift=names.length+100;
    clauses=enc.clauses.map(function(c){return c.map(function(l){
      var name=enc.names[Math.abs(l)];
      if(name&&id[name])return l>0?id[name]:-id[name];
      return l>0?Math.abs(l)+auxShift:-(Math.abs(l)+auxShift);});});
  }
  var work=clauses.map(function(c){return c.slice();}),rounds=0;
  while(rounds++<1000){
    var r=Core.solveCDCL(work);
    if(r.status!=='SAT')return{status:r.status,rounds:rounds};
    var atoms=[],assignment={};
    names.forEach(function(n){var v=!!r.model[id[n]];assignment[n]=v;
      atoms.push(v?atomTheory[n]:negateAtom(atomTheory[n]));});
    var tc=theoryCheck(atoms);
    if(tc.status==='SAT')return{status:'SAT',assignment:assignment,models:tc.models,rounds:rounds};
    /* block this atom assignment (theory lemma, coarse) */
    var block=names.map(function(n){return assignment[n]?-id[n]:id[n];});
    work.push(block);}
  return{status:'UNKNOWN',rounds:rounds};};

/* ---------- bit-vectors (small widths, brute force + eval) ---------- */
S.bvEval=function(op,a,b,width){
  var mask=(1<<width)-1;a&=mask;if(b!==undefined)b&=mask;
  switch(op){
    case'add':return(a+b)&mask;case'sub':return(a-b)&mask;
    case'mul':return(a*b)&mask;case'and':return a&b;case'or':return a|b;
    case'xor':return a^b;case'not':return(~a)&mask;
    case'shl':return(a<<b)&mask;case'shr':return a>>>b;
    case'ult':return a<b?1:0;case'ule':return a<=b?1:0;
    case'eq':return a===b?1:0;case'neq':return a!==b?1:0;}
  throw new Error('bv op '+op);};
S.bvToSigned=function(v,width){return v&(1<<(width-1))?v-(1<<width):v;};
/* solve f(vars)=target style constraints by enumeration (width*vars small) */
S.solveBV=function(varWidths,predicate){
  var names=Object.keys(varWidths);
  var total=names.reduce(function(acc,n){return acc*(1<<varWidths[n]);},1);
  if(total>1<<22)return{status:'UNKNOWN',reason:'enumeration limit (示意)'};
  var env={};
  function rec(i){
    if(i>=names.length)return predicate(Object.assign({},env));
    var n=names[i];
    for(var v=0;v<(1<<varWidths[n]);v++){env[n]=v;if(rec(i+1))return true;}
    return false;}
  return rec(0)?{status:'SAT',model:env}:{status:'UNSAT',model:null};};

/* ---------- catalog access / dispatch ---------- */
S.catalog=function(){
  var g=(typeof window!=='undefined')?window:globalThis;
  return g.__SING_DATA_SAT__||{instances:[],theorems:[],smt:[]};};
S.solveCatalogEntry=function(entry){
  if(entry.kind==='linear')return S.solveLinear(S.parseLinear(entry.text),{integers:!!entry.integers});
  if(entry.kind==='diff')return S.solveDifference(S.parseDifference(entry.text));
  if(entry.kind==='euf')return S.solveEUF(entry.assertions);
  throw new Error('smt kind '+entry.kind);};

if(typeof window!=='undefined'&&window.SING){window.SING.engines=window.SING.engines||{};window.SING.engines.satSmtCore=S;}
if(typeof module!=='undefined'&&module.exports)module.exports=S;
})();
