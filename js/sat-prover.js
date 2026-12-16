/* WhiskyBoss Singularity #1005 — theorem prover: propositional parser,
   truth tables, NNF/CNF/DNF/Tseitin, resolution refutation, natural
   deduction checker, sequent calculus, ROBDD, theorem schemas.
   Copyright © WhiskyBoss, All Rights Reserved. WHISKYBOSS-SINGULARITY-1005 */
(function(){'use strict';
var Core=(typeof module!=='undefined'&&typeof require!=='undefined')
  ?require('./sat-core.js')
  :((typeof window!=='undefined'&&window.SING&&window.SING.engines&&window.SING.engines.satCore)||null);
var P={};
/* AST: {t:'var',name} {t:'not',a} {t:'and'|'or'|'imp'|'iff'|'xor',a,b} {t:'true'|'false'} */
function V(n){return{t:'var',name:n};}
function NOT(a){return{t:'not',a:a};}
function BIN(t,a,b){return{t:t,a:a,b:b};}
P.V=V;P.NOT=NOT;P.AND=function(a,b){return BIN('and',a,b);};
P.OR=function(a,b){return BIN('or',a,b);};P.IMP=function(a,b){return BIN('imp',a,b);};
P.IFF=function(a,b){return BIN('iff',a,b);};P.XOR=function(a,b){return BIN('xor',a,b);};
P.TRUE={t:'true'};P.FALSE={t:'false'};

/* ---------- lexer / parser (precedence: iff < imp(right) < or < and < not) ---------- */
P.tokenize=function(text){
  var toks=[],i=0,s=String(text);
  while(i<s.length){var ch=s[i];
    if(/\s/.test(ch)){i++;continue;}
    if(s.startsWith('<->',i)||s.startsWith('<=>',i)){toks.push({t:'iff'});i+=3;continue;}
    if(s.startsWith('->',i)||s.startsWith('=>',i)){toks.push({t:'imp'});i+=2;continue;}
    if(s.startsWith('/\\',i)){toks.push({t:'and'});i+=2;continue;}
    if(s.startsWith('\\/',i)){toks.push({t:'or'});i+=2;continue;}
    var map={'¬':'not','~':'not','!':'not','∧':'and','&':'and','∨':'or','|':'or',
      '→':'imp','↔':'iff','⊕':'xor','^':'xor','(':'lp',')':'rp','⊤':'true','⊥':'false'};
    if(map[ch]){toks.push({t:map[ch]});i++;continue;}
    var m=s.slice(i).match(/^[A-Za-z][A-Za-z0-9_]*/);
    if(m){var w=m[0],lw=w.toLowerCase();
      if(lw==='and')toks.push({t:'and'});
      else if(lw==='or')toks.push({t:'or'});
      else if(lw==='not')toks.push({t:'not'});
      else if(lw==='true')toks.push({t:'true'});
      else if(lw==='false')toks.push({t:'false'});
      else if(lw==='xor')toks.push({t:'xor'});
      else toks.push({t:'var',name:w});
      i+=w.length;continue;}
    throw new Error('prover: unexpected character "'+ch+'"');}
  return toks;};
P.parse=function(text){
  var toks=P.tokenize(text),pos=0;
  function peek(){return toks[pos];}
  function eat(t){if(!peek()||peek().t!==t)throw new Error('prover: expected '+t);pos++;}
  function parseIff(){var a=parseImp();
    while(peek()&&peek().t==='iff'){pos++;a=BIN('iff',a,parseImp());}return a;}
  function parseImp(){var a=parseOr();
    if(peek()&&peek().t==='imp'){pos++;return BIN('imp',a,parseImp());}return a;}
  function parseOr(){var a=parseAnd();
    while(peek()&&(peek().t==='or'||peek().t==='xor')){var t=toks[pos++].t;a=BIN(t,a,parseAnd());}return a;}
  function parseAnd(){var a=parseUnary();
    while(peek()&&peek().t==='and'){pos++;a=BIN('and',a,parseUnary());}return a;}
  function parseUnary(){
    if(peek()&&peek().t==='not'){pos++;return NOT(parseUnary());}
    return parseAtom();}
  function parseAtom(){var tk=peek();if(!tk)throw new Error('prover: unexpected end');
    if(tk.t==='var'){pos++;return V(tk.name);}
    if(tk.t==='true'){pos++;return{t:'true'};}
    if(tk.t==='false'){pos++;return{t:'false'};}
    if(tk.t==='lp'){pos++;var e=parseIff();eat('rp');return e;}
    throw new Error('prover: unexpected token '+tk.t);}
  var ast=parseIff();
  if(pos<toks.length)throw new Error('prover: trailing tokens');
  return ast;};
P.toString=function(ast){
  var prec={iff:1,imp:2,or:3,xor:3,and:4,not:5};
  var sym={and:'∧',or:'∨',imp:'→',iff:'↔',xor:'⊕'};
  function go(a,ctx){
    if(a.t==='var')return a.name;
    if(a.t==='true')return'⊤';if(a.t==='false')return'⊥';
    if(a.t==='not'){var s='¬'+go(a.a,5);return ctx>5?'('+s+')':s;}
    var p=prec[a.t];
    var s2=go(a.a,a.t==='imp'?p+1:p)+' '+sym[a.t]+' '+go(a.b,a.t==='imp'?p:p+1);
    return ctx>p?'('+s2+')':s2;}
  return go(ast,0);};
P.variables=function(ast){var seen={},out=[];
  (function walk(a){if(a.t==='var'){if(!seen[a.name]){seen[a.name]=1;out.push(a.name);}}
    else if(a.a)walk(a.a);if(a.b)walk(a.b);})(ast);
  return out.sort();};
P.eval=function(ast,env){
  switch(ast.t){
    case'var':return !!env[ast.name];
    case'true':return true;case'false':return false;
    case'not':return!P.eval(ast.a,env);
    case'and':return P.eval(ast.a,env)&&P.eval(ast.b,env);
    case'or':return P.eval(ast.a,env)||P.eval(ast.b,env);
    case'imp':return!P.eval(ast.a,env)||P.eval(ast.b,env);
    case'iff':return P.eval(ast.a,env)===P.eval(ast.b,env);
    case'xor':return P.eval(ast.a,env)!==P.eval(ast.b,env);}
  throw new Error('bad AST '+ast.t);};
P.substitute=function(ast,map){
  if(ast.t==='var')return map[ast.name]||ast;
  if(ast.t==='not')return NOT(P.substitute(ast.a,map));
  if(ast.b)return BIN(ast.t,P.substitute(ast.a,map),P.substitute(ast.b,map));
  return ast;};
P.size=function(ast){if(!ast.a)return 1;return 1+P.size(ast.a)+(ast.b?P.size(ast.b):0);};
P.depth=function(ast){if(!ast.a)return 0;return 1+Math.max(P.depth(ast.a),ast.b?P.depth(ast.b):0);};

/* ---------- truth table / classification ---------- */
P.truthTable=function(ast){
  var vars=P.variables(ast),rows=[];
  for(var mask=0;mask<(1<<vars.length);mask++){var env={};
    vars.forEach(function(v,i){env[v]=!!(mask&(1<<(vars.length-1-i)));});
    rows.push({env:env,value:P.eval(ast,env)});}
  return{vars:vars,rows:rows};};
P.classify=function(ast){
  if(typeof ast==='string')ast=P.parse(ast);
  var vars=P.variables(ast);
  if(vars.length<=22){var tt=P.truthTable(ast);
    var sat=tt.rows.some(function(r){return r.value;});
    var taut=tt.rows.every(function(r){return r.value;});
    var model=null,counter=null;
    tt.rows.forEach(function(r){if(r.value&&!model)model=r.env;
      if(!r.value&&!counter)counter=r.env;});
    return{kind:taut?'tautology':(sat?'contingent':'contradiction'),
      satisfiable:sat,tautology:taut,model:model,countermodel:counter,vars:vars};}
  var enc=P.toCNF(ast),r=Core.solveCDCL(enc.clauses,{nVars:enc.nVars});
  return{kind:r.status==='SAT'?'contingent-or-tautology':'contradiction',
    satisfiable:r.status==='SAT',vars:vars};};
P.equivalent=function(a,b){
  if(typeof a==='string')a=P.parse(a);if(typeof b==='string')b=P.parse(b);
  var c=P.classify(BIN('iff',a,b));
  return{equivalent:c.tautology===true,countermodel:c.countermodel||null};};
P.entails=function(premises,conclusion){
  var ps=premises.map(function(p){return typeof p==='string'?P.parse(p):p;});
  var c=typeof conclusion==='string'?P.parse(conclusion):conclusion;
  var conj=ps.reduce(function(acc,p){return acc?BIN('and',acc,p):p;},null);
  var test=conj?BIN('imp',conj,c):c;
  var cl=P.classify(test);
  return{valid:cl.tautology===true,countermodel:cl.countermodel||null};};

/* ---------- normal forms ---------- */
P.eliminate=function(ast){ /* remove imp/iff/xor */
  switch(ast.t){
    case'var':case'true':case'false':return ast;
    case'not':return NOT(P.eliminate(ast.a));
    case'and':return BIN('and',P.eliminate(ast.a),P.eliminate(ast.b));
    case'or':return BIN('or',P.eliminate(ast.a),P.eliminate(ast.b));
    case'imp':return BIN('or',NOT(P.eliminate(ast.a)),P.eliminate(ast.b));
    case'iff':{var a=P.eliminate(ast.a),b=P.eliminate(ast.b);
      return BIN('and',BIN('or',NOT(a),b),BIN('or',NOT(b),a));}
    case'xor':{var a2=P.eliminate(ast.a),b2=P.eliminate(ast.b);
      return BIN('or',BIN('and',a2,NOT(b2)),BIN('and',NOT(a2),b2));}}
  return ast;};
P.toNNF=function(ast,neg){
  var e=P.eliminate(ast);
  function go(a,ng){
    if(a.t==='var')return ng?NOT(a):a;
    if(a.t==='true')return ng?{t:'false'}:a;
    if(a.t==='false')return ng?{t:'true'}:a;
    if(a.t==='not')return go(a.a,!ng);
    var t=ng?(a.t==='and'?'or':'and'):a.t;
    return BIN(t,go(a.a,ng),go(a.b,ng));}
  return go(e,!!neg);};
/* distributive CNF (small formulas) */
P.toCNFDistributive=function(ast){
  var nnf=P.toNNF(ast);
  function clauses(a){
    if(a.t==='and')return clauses(a.a).concat(clauses(a.b));
    if(a.t==='or'){var L=clauses(a.a),R=clauses(a.b),out=[];
      L.forEach(function(l){R.forEach(function(r){out.push(l.concat(r));});});
      return out;}
    if(a.t==='var')return[[a.name]];
    if(a.t==='not')return[['¬'+a.a.name]];
    if(a.t==='true')return[];if(a.t==='false')return[[]];
    throw new Error('CNF: '+a.t);}
  return clauses(nnf);};
/* Tseitin CNF: linear size, equisatisfiable; returns numeric clauses */
P.toCNF=function(ast){
  if(typeof ast==='string')ast=P.parse(ast);
  var varId={},next=1,clauses=[];
  function idOf(name){if(!varId[name])varId[name]=next++;return varId[name];}
  P.variables(ast).forEach(idOf);
  function enc(a){
    if(a.t==='var')return idOf(a.name);
    if(a.t==='true'){var t=next++;clauses.push([t]);return t;}
    if(a.t==='false'){var f=next++;clauses.push([-f]);return f;}
    var out=next++;
    if(a.t==='not'){var x=enc(a.a);clauses.push([out,x],[-out,-x]);return out;}
    var x2=enc(a.a),y=enc(a.b);
    if(a.t==='and')clauses.push([-out,x2],[-out,y],[out,-x2,-y]);
    else if(a.t==='or')clauses.push([out,-x2],[out,-y],[-out,x2,y]);
    else if(a.t==='imp')clauses.push([out,x2],[out,-y],[-out,-x2,y]);
    else if(a.t==='iff')clauses.push([-out,-x2,y],[-out,x2,-y],[out,-x2,-y],[out,x2,y]);
    else if(a.t==='xor')clauses.push([-out,-x2,-y],[-out,x2,y],[out,-x2,y],[out,x2,-y]);
    return out;}
  var root=enc(ast);clauses.push([root]);
  var names={};for(var n in varId)names[varId[n]]=n;
  return{clauses:clauses,nVars:next-1,varId:varId,names:names,root:root};};
P.toDNF=function(ast){
  var nnf=P.toNNF(ast);
  function terms(a){
    if(a.t==='or')return terms(a.a).concat(terms(a.b));
    if(a.t==='and'){var L=terms(a.a),R=terms(a.b),out=[];
      L.forEach(function(l){R.forEach(function(r){out.push(l.concat(r));});});return out;}
    if(a.t==='var')return[[a.name]];
    if(a.t==='not')return[['¬'+a.a.name]];
    if(a.t==='true')return[[]];if(a.t==='false')return[];
    throw new Error('DNF: '+a.t);}
  return terms(nnf);};
P.solveFormula=function(ast){
  var enc=P.toCNF(ast),r=Core.solveCDCL(enc.clauses,{nVars:enc.nVars});
  var env=null;
  if(r.model){env={};for(var name in enc.varId)env[name]=!!r.model[enc.varId[name]];}
  return{status:r.status,env:env,stats:r.stats,encoding:enc};};

/* ---------- resolution refutation ---------- */
/* clauses: numeric literal arrays. Set-of-support resolution with proof trace. */
P.resolvePair=function(a,b){
  var out=[];
  for(var i=0;i<a.length;i++)for(var j=0;j<b.length;j++)
    if(a[i]===-b[j]){
      var seen={},r=[],taut=false;
      a.concat(b).forEach(function(l){if(Math.abs(l)===Math.abs(a[i]))return;
        if(seen[-l])taut=true;if(!seen[l]){seen[l]=1;r.push(l);}});
      if(!taut)out.push({clause:r,pivot:Math.abs(a[i])});}
  return out;};
P.resolutionRefute=function(clauses,opts){
  opts=opts||{};var maxSteps=opts.maxSteps||20000;
  var pool=Core.normalize(clauses).map(function(c,i){
    return{clause:c,from:null,pivot:null,id:i};});
  var seen={};pool.forEach(function(p){seen[p.clause.slice().sort(function(a,b){return a-b;}).join(',')]=p;});
  if(pool.some(function(p){return p.clause.length===0;}))
    return{status:'UNSAT',proof:[{clause:[],from:'input'}],steps:0};
  var steps=0;
  for(var round=0;round<60;round++){
    var added=[];
    for(var i=0;i<pool.length;i++)for(var j=i+1;j<pool.length;j++){
      if(steps++>maxSteps)return{status:'UNKNOWN',proof:null,steps:steps,
        reason:'step limit (示意: resolution can explode)'};
      var res=P.resolvePair(pool[i].clause,pool[j].clause);
      for(var k=0;k<res.length;k++){
        var key=res[k].clause.slice().sort(function(a,b){return a-b;}).join(',');
        if(seen[key])continue;
        var entry={clause:res[k].clause,from:[pool[i].id,pool[j].id],
          pivot:res[k].pivot,id:pool.length+added.length};
        seen[key]=entry;added.push(entry);
        if(res[k].clause.length===0){
          var all=pool.concat(added),proof=[],used={};
          (function collect(e){if(used[e.id])return;used[e.id]=1;
            if(e.from){collect(all[e.from[0]]);collect(all[e.from[1]]);}
            proof.push({clause:e.clause,from:e.from,pivot:e.pivot,id:e.id});})(entry);
          return{status:'UNSAT',proof:proof,steps:steps};}}}
    if(!added.length)return{status:'SAT',proof:null,steps:steps,
      reason:'resolution saturated without empty clause'};
    /* keep pool bounded: prefer short clauses */
    pool=pool.concat(added);
    if(pool.length>4000){pool.sort(function(a,b){return a.clause.length-b.clause.length;});
      pool=pool.slice(0,2000);
      pool.forEach(function(p,i){p.id=i;});
      seen={};pool.forEach(function(p){seen[p.clause.slice().sort(function(a,b){return a-b;}).join(',')]=p;});}
  }
  return{status:'UNKNOWN',proof:null,steps:steps};};
P.proveByResolution=function(premises,conclusion){
  var ps=premises.map(function(p){return typeof p==='string'?P.parse(p):p;});
  var c=typeof conclusion==='string'?P.parse(conclusion):conclusion;
  var conj=ps.reduce(function(acc,p){return acc?BIN('and',acc,p):p;},null);
  var goal=conj?BIN('and',conj,NOT(c)):NOT(c);
  /* distributive CNF keeps clauses over original vars only */
  var named=P.toCNFDistributive(goal),id={},next=1;
  var clauses=named.map(function(cl){return cl.map(function(lit){
    var neg=lit[0]==='¬',name=neg?lit.slice(1):lit;
    if(!id[name])id[name]=next++;
    return neg?-id[name]:id[name];});});
  var r=P.resolutionRefute(clauses);
  r.varId=id;r.clauses=clauses;
  return{valid:r.status==='UNSAT',status:r.status,proof:r.proof,steps:r.steps,varId:id};};

/* ---------- natural deduction checker ---------- */
/* lines: [{formula:'A -> B', rule:'assumption'|'impE', refs:[lineIdx...]}]
   Scopes: assumption opens a subproof; impI/notI/RAA discharge refs [start,end]. */
P.checkNaturalDeduction=function(lines){
  var parsed=[],errors=[];
  lines.forEach(function(ln,i){
    try{parsed.push(P.parse(ln.formula));}
    catch(e){parsed.push(null);errors.push('line '+(i+1)+': '+e.message);}});
  function eq(a,b){return a&&b&&P.toString(a)===P.toString(b);}
  function isNot(a){return a&&a.t==='not';}
  lines.forEach(function(ln,i){
    var f=parsed[i];if(!f)return;
    var refs=(ln.refs||[]).map(function(r){return parsed[r];});
    function err(msg){errors.push('line '+(i+1)+' ('+ln.rule+'): '+msg);}
    switch(ln.rule){
      case'assumption':case'premise':break;
      case'reiteration':if(!eq(f,refs[0]))err('must repeat referenced formula');break;
      case'andI':if(f.t!=='and'||!eq(f.a,refs[0])||!eq(f.b,refs[1]))err('needs A and B to conclude A∧B');break;
      case'andE1':if(!refs[0]||refs[0].t!=='and'||!eq(f,refs[0].a))err('needs A∧B to conclude A');break;
      case'andE2':if(!refs[0]||refs[0].t!=='and'||!eq(f,refs[0].b))err('needs A∧B to conclude B');break;
      case'orI1':if(f.t!=='or'||!eq(f.a,refs[0]))err('needs A to conclude A∨B');break;
      case'orI2':if(f.t!=='or'||!eq(f.b,refs[0]))err('needs B to conclude A∨B');break;
      case'impE':case'MP':
        if(!refs[0]||refs[0].t!=='imp'||!eq(refs[0].a,refs[1])||!eq(f,refs[0].b))
          err('modus ponens needs A→B and A');break;
      case'MT':
        if(!refs[0]||refs[0].t!=='imp'||!isNot(refs[1])||!eq(refs[1].a,refs[0].b)||
           !isNot(f)||!eq(f.a,refs[0].a))err('modus tollens needs A→B and ¬B');break;
      case'notE':case'contradiction':
        if(f.t!=='false'||!refs[0]||!isNot(refs[1])||!eq(refs[1].a,refs[0]))
          err('needs A and ¬A to conclude ⊥');break;
      case'falseE':if(!refs[0]||refs[0].t!=='false')err('ex falso needs ⊥');break;
      case'notNotE':if(!refs[0]||!isNot(refs[0])||!isNot(refs[0].a)||!eq(f,refs[0].a.a))
        err('needs ¬¬A');break;
      case'impI':{var start=ln.refs[0],end=ln.refs[1];
        if(f.t!=='imp'||!eq(f.a,parsed[start])||!eq(f.b,parsed[end]))
          err('discharge: assume A ... B, conclude A→B');break;}
      case'notI':{var s2=ln.refs[0],e2=ln.refs[1];
        if(!isNot(f)||!eq(f.a,parsed[s2])||!parsed[e2]||parsed[e2].t!=='false')
          err('discharge: assume A ... ⊥, conclude ¬A');break;}
      case'RAA':{var s3=ln.refs[0],e3=ln.refs[1];
        if(!isNot(parsed[s3])||!eq(parsed[s3].a,f)||!parsed[e3]||parsed[e3].t!=='false')
          err('discharge: assume ¬A ... ⊥, conclude A');break;}
      case'orE':{/* refs: disjunction, [assumeA..C], [assumeB..C] flattened pairs */
        var dis=refs[0];
        if(!dis||dis.t!=='or')err('needs A∨B');
        else if(!eq(parsed[ln.refs[1]],dis.a)||!eq(parsed[ln.refs[3]],dis.b)||
                !eq(parsed[ln.refs[2]],f)||!eq(parsed[ln.refs[4]],f))
          err('both cases must derive the conclusion');break;}
      default:err('unknown rule "'+ln.rule+'"');}});
  return{valid:errors.length===0,errors:errors,
    conclusion:lines.length?lines[lines.length-1].formula:null};};
P.ND_RULES=['assumption','premise','reiteration','andI','andE1','andE2','orI1','orI2',
  'orE','impI','impE','MP','MT','notI','notE','falseE','notNotE','RAA'];

/* ---------- sequent calculus (LK, propositional, proof search) ---------- */
/* sequent {left:[ast],right:[ast]}; returns proof tree or countermodel-ish failure */
P.sequentProve=function(left,right){
  var steps=0;
  function key(l,r){return l.map(P.toString).sort().join('|')+'=>'+r.map(P.toString).sort().join('|');}
  function prove(l,r,seen){
    steps++;if(steps>20000)return null;
    var ls=l.map(P.toString),rs=r.map(P.toString);
    for(var i=0;i<ls.length;i++)if(rs.indexOf(ls[i])>=0)
      return{rule:'axiom',left:ls,right:rs,children:[]};
    if(l.some(function(a){return a.t==='false';})||r.some(function(a){return a.t==='true';}))
      return{rule:'axiom-const',left:ls,right:rs,children:[]};
    var k=key(l,r);if(seen[k])return null;seen[k]=1;
    /* invertible rules first */
    function tryRule(rule,branches){
      var children=[];
      for(var b=0;b<branches.length;b++){
        var sub=prove(branches[b][0],branches[b][1],Object.assign({},seen));
        if(!sub)return null;children.push(sub);}
      return{rule:rule,left:ls,right:rs,children:children};}
    for(var li=0;li<l.length;li++){var a=l[li],rest=l.slice(0,li).concat(l.slice(li+1));
      if(a.t==='and')return tryRule('∧L',[ [rest.concat([a.a,a.b]),r] ]);
      if(a.t==='not')return tryRule('¬L',[ [rest,r.concat([a.a])] ]);
      if(a.t==='or')return tryRule('∨L',[ [rest.concat([a.a]),r],[rest.concat([a.b]),r] ]);}
    for(var ri=0;ri<r.length;ri++){var b2=r[ri],rr=r.slice(0,ri).concat(r.slice(ri+1));
      if(b2.t==='or')return tryRule('∨R',[ [l,rr.concat([b2.a,b2.b])] ]);
      if(b2.t==='not')return tryRule('¬R',[ [l.concat([b2.a]),rr] ]);
      if(b2.t==='and')return tryRule('∧R',[ [l,rr.concat([b2.a])],[l,rr.concat([b2.b])] ]);
      if(b2.t==='imp')return tryRule('→R',[ [l.concat([b2.a]),rr.concat([b2.b])] ]);
      if(b2.t==='iff')return tryRule('↔R',[
        [l.concat([b2.a]),rr.concat([b2.b])],[l.concat([b2.b]),rr.concat([b2.a])] ]);}
    for(var li2=0;li2<l.length;li2++){var a2=l[li2],rest2=l.slice(0,li2).concat(l.slice(li2+1));
      if(a2.t==='imp')return tryRule('→L',[ [rest2,r.concat([a2.a])],[rest2.concat([a2.b]),r] ]);
      if(a2.t==='iff')return tryRule('↔L',[
        [rest2.concat([a2.a,a2.b]),r],[rest2,r.concat([a2.a,a2.b])] ]);
      if(a2.t==='xor')return tryRule('⊕L',[
        [rest2.concat([a2.a]),r.concat([a2.b])],[rest2.concat([a2.b]),r.concat([a2.a])] ]);}
    for(var ri2=0;ri2<r.length;ri2++){var b3=r[ri2],rr2=r.slice(0,ri2).concat(r.slice(ri2+1));
      if(b3.t==='xor')return tryRule('⊕R',[
        [l.concat([b3.a]),rr2.concat([b3.b])],[l.concat([b3.b]),rr2.concat([b3.a])] ]);}
    return null;}
  var L=left.map(function(x){return typeof x==='string'?P.parse(x):x;});
  var R=right.map(function(x){return typeof x==='string'?P.parse(x):x;});
  var tree=prove(L,R,{});
  return{valid:!!tree,proof:tree,steps:steps};};
P.flattenProof=function(tree,depth,out){
  depth=depth||0;out=out||[];
  if(!tree)return out;
  out.push({depth:depth,rule:tree.rule,
    sequent:(tree.left.join(', ')||'·')+' ⊢ '+(tree.right.join(', ')||'·')});
  tree.children.forEach(function(c){P.flattenProof(c,depth+1,out);});
  return out;};

/* ---------- ROBDD ---------- */
P.buildBDD=function(ast,varOrder){
  var vars=varOrder||P.variables(ast);
  var nodes=[{v:Infinity,lo:0,hi:0},{v:Infinity,lo:1,hi:1}]; /* 0=false 1=true */
  var unique={};
  function mk(v,lo,hi){if(lo===hi)return lo;
    var k=v+','+lo+','+hi;
    if(unique[k]!==undefined)return unique[k];
    nodes.push({v:v,lo:lo,hi:hi});unique[k]=nodes.length-1;return nodes.length-1;}
  function build(a,env,idx){
    if(idx>=vars.length)return P.eval(a,env)?1:0;
    var name=vars[idx];
    env[name]=false;var lo=build(a,env,idx+1);
    env[name]=true;var hi=build(a,env,idx+1);
    delete env[name];
    return mk(idx,lo,hi);}
  var root=build(ast,{},0);
  function count(id,idx){
    if(id===0)return 0;if(id===1)return Math.pow(2,vars.length-idx);
    var node=nodes[id],skip=node.v-idx;
    return Math.pow(2,skip)*(count(node.lo,node.v+1)+count(node.hi,node.v+1));}
  return{vars:vars,nodes:nodes,root:root,nodeCount:nodes.length,
    satCount:count(root,0),
    isTautology:root===1,isContradiction:root===0};};

/* ---------- theorem schemas (consumed by UI/tests; catalog adds more) ---------- */
P.THEOREMS=[
  {name:'Law of excluded middle',formula:'A or not A'},
  {name:'Non-contradiction',formula:'not (A and not A)'},
  {name:'Modus ponens',formula:'(A -> B) -> (A -> B)'},
  {name:'Hypothetical syllogism',formula:'((A -> B) and (B -> C)) -> (A -> C)'},
  {name:'Contraposition',formula:'(A -> B) <-> (not B -> not A)'},
  {name:'De Morgan 1',formula:'not (A and B) <-> (not A or not B)'},
  {name:'De Morgan 2',formula:'not (A or B) <-> (not A and not B)'},
  {name:'Distributivity',formula:'(A and (B or C)) <-> ((A and B) or (A and C))'},
  {name:'Peirce law',formula:'((A -> B) -> A) -> A'},
  {name:'Exportation',formula:'((A and B) -> C) <-> (A -> (B -> C))'},
  {name:'Absorption',formula:'(A and (A or B)) <-> A'},
  {name:'Double negation',formula:'not not A <-> A'},
  {name:'Material implication',formula:'(A -> B) <-> (not A or B)'},
  {name:'Disjunctive syllogism',formula:'((A or B) and not A) -> B'},
  {name:'Constructive dilemma',formula:'(((A -> B) and (C -> D)) and (A or C)) -> (B or D)'},
  {name:'Clavius law',formula:'(not A -> A) -> A'},
  {name:'Self-distribution',formula:'(A -> (B -> C)) -> ((A -> B) -> (A -> C))'},
  {name:'Weakening',formula:'A -> (B -> A)'},
  {name:'Explosion',formula:'(A and not A) -> B'},
  {name:'Biconditional intro',formula:'((A -> B) and (B -> A)) -> (A <-> B)'}
];
P.checkTheorems=function(list){
  return (list||P.THEOREMS).map(function(t){
    var c=P.classify(t.formula);
    return{name:t.name,formula:t.formula,tautology:c.tautology===true,kind:c.kind};});};
/* Hilbert-style: check a proof is sequence of axiom instances / MP */
P.HILBERT_AXIOMS=[
  'A -> (B -> A)',
  '(A -> (B -> C)) -> ((A -> B) -> (A -> C))',
  '(not B -> not A) -> (A -> B)'];
P.isAxiomInstance=function(ast){
  return P.HILBERT_AXIOMS.some(function(schema){
    var s=P.parse(schema),map={};
    function match(pat,target){
      if(pat.t==='var'){
        if(map[pat.name])return P.toString(map[pat.name])===P.toString(target);
        map[pat.name]=target;return true;}
      if(pat.t!==target.t)return false;
      if(pat.t==='not')return match(pat.a,target.a);
      return match(pat.a,target.a)&&match(pat.b,target.b);}
    return match(s,ast);});};
P.checkHilbert=function(lines){
  var parsed=lines.map(function(l){return P.parse(l);}),errors=[],just=[];
  parsed.forEach(function(f,i){
    if(P.isAxiomInstance(f)){just.push('axiom');return;}
    var found=false;
    for(var j=0;j<i&&!found;j++)for(var k=0;k<i;k++)
      if(parsed[j].t==='imp'&&P.toString(parsed[j].a)===P.toString(parsed[k])&&
         P.toString(parsed[j].b)===P.toString(f)){found=true;just.push('MP '+j+','+k);break;}
    if(!found){errors.push('line '+(i+1)+' is neither axiom instance nor MP');just.push('?');}});
  return{valid:errors.length===0,errors:errors,justifications:just};};

if(typeof window!=='undefined'&&window.SING){window.SING.engines=window.SING.engines||{};window.SING.engines.satProverCore=P;}
if(typeof module!=='undefined'&&module.exports)module.exports=P;
})();
