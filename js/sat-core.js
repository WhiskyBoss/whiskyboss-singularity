/* WhiskyBoss Singularity #1005 — SAT core: DPLL + CDCL (watched literals,
   1-UIP clause learning, VSIDS, phase saving, Luby restarts), DIMACS,
   preprocessing, MaxSAT/#SAT, 2-SAT/XOR/Horn, encodings.
   Copyright © WhiskyBoss, All Rights Reserved. WHISKYBOSS-SINGULARITY-1005 */
(function(){'use strict';
var Core={};
function abs(x){return x<0?-x:x;}
function litVal(lit,assign){var v=assign[abs(lit)];if(v===undefined||v===null)return null;return lit>0?v:!v;}
function cloneClauses(cs){return cs.map(function(c){return c.slice();});}
function maxVar(cs){var m=0;for(var i=0;i<cs.length;i++)for(var j=0;j<cs[i].length;j++)if(abs(cs[i][j])>m)m=abs(cs[i][j]);return m;}
function rng(seed){var s=(seed>>>0)||1;return function(){s^=s<<13;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296;};}
function shuffle(a,r){for(var i=a.length-1;i>0;i--){var j=Math.floor(r()*(i+1));var t=a[i];a[i]=a[j];a[j]=t;}return a;}
Core.abs=abs;Core.maxVar=maxVar;Core.rng=rng;Core.cloneClauses=cloneClauses;

/* ---------- formula utilities ---------- */
Core.normalize=function(clauses){
  var out=[],seenClause={};
  for(var i=0;i<clauses.length;i++){var c=clauses[i],seen={},nc=[],taut=false;
    for(var j=0;j<c.length;j++){var l=c[j];if(l===0)continue;if(seen[-l])taut=true;if(!seen[l]){seen[l]=1;nc.push(l);}}
    if(taut)continue;nc.sort(function(a,b){return abs(a)-abs(b)||a-b;});
    var key=nc.join(',');if(seenClause[key])continue;seenClause[key]=1;out.push(nc);}
  return out;};
Core.evalClause=function(c,assign){var un=false;
  for(var i=0;i<c.length;i++){var v=litVal(c[i],assign);if(v===true)return true;if(v===null)un=true;}
  return un?null:false;};
Core.checkModel=function(clauses,assign){
  for(var i=0;i<clauses.length;i++)if(Core.evalClause(clauses[i],assign)!==true)return false;return true;};
Core.satisfiedCount=function(clauses,assign){var n=0;
  for(var i=0;i<clauses.length;i++)if(Core.evalClause(clauses[i],assign)===true)n++;return n;};
Core.formulaStats=function(clauses){
  var n=maxVar(clauses),lens={},lits=0,pos=0,units=0,binary=0,occ=new Array(n+1).fill(0);
  clauses.forEach(function(c){lens[c.length]=(lens[c.length]||0)+1;lits+=c.length;
    if(c.length===1)units++;if(c.length===2)binary++;
    c.forEach(function(l){occ[abs(l)]++;if(l>0)pos++;});});
  var maxOcc=0,minOcc=Infinity;for(var v=1;v<=n;v++){if(occ[v]>maxOcc)maxOcc=occ[v];if(occ[v]<minOcc)minOcc=occ[v];}
  return{nVars:n,nClauses:clauses.length,nLiterals:lits,avgClauseLen:clauses.length?lits/clauses.length:0,
    ratio:n?clauses.length/n:0,lengthHistogram:lens,positiveLiterals:pos,negativeLiterals:lits-pos,
    unitClauses:units,binaryClauses:binary,maxOccurrence:maxOcc,minOccurrence:n?minOcc:0,occurrences:occ};};
Core.variablesOf=function(clauses){var s={},out=[];
  clauses.forEach(function(c){c.forEach(function(l){if(!s[abs(l)]){s[abs(l)]=1;out.push(abs(l));}});});
  return out.sort(function(a,b){return a-b;});};

/* ---------- DIMACS ---------- */
Core.parseDIMACS=function(text){
  var clauses=[],cur=[],nVars=0,declared=null,comments=[];
  String(text).split(/\r?\n/).forEach(function(line){
    line=line.trim();if(!line)return;
    if(line[0]==='c'){comments.push(line.slice(1).trim());return;}
    if(line[0]==='p'){var p=line.split(/\s+/);declared={format:p[1],nVars:+p[2],nClauses:+p[3]};return;}
    if(line[0]==='%')return;
    line.split(/\s+/).forEach(function(tok){if(tok==='')return;var v=parseInt(tok,10);
      if(isNaN(v))throw new Error('DIMACS: bad token "'+tok+'"');
      if(v===0){clauses.push(cur);cur=[];}else{cur.push(v);if(abs(v)>nVars)nVars=abs(v);}});});
  if(cur.length)clauses.push(cur);
  if(declared&&declared.nVars>nVars)nVars=declared.nVars;
  return{clauses:clauses,nVars:nVars,declared:declared,comments:comments};};
Core.toDIMACS=function(clauses,nVars,name){
  var n=nVars||maxVar(clauses),out=[];
  if(name)out.push('c '+name);
  out.push('p cnf '+n+' '+clauses.length);
  clauses.forEach(function(c){out.push(c.join(' ')+(c.length?' ':'')+'0');});
  return out.join('\n')+'\n';};
/* Loose CNF text: "(1 v -2) & (3)", "1 -2; 3", one clause per line, DIMACS. */
Core.parseCNFText=function(text){
  text=String(text).trim();if(!text)return{clauses:[],nVars:0};
  if(/^\s*(c\s|p\s+cnf)/m.test(text))return Core.parseDIMACS(text);
  var clauses=[];
  text.split(/[;\n]+/).forEach(function(part){
    part.split(/&|\band\b/i).forEach(function(chunk){
      chunk=chunk.replace(/[()]/g,' ').trim();if(!chunk)return;
      var lits=[];
      chunk.split(/\s*(?:v|\||or|,|\s)\s*/i).forEach(function(tok){
        tok=tok.trim();if(!tok)return;
        var m=tok.match(/^(¬|~|-|!)?\s*x?(\d+)$/i);
        if(!m)throw new Error('CNF: bad literal "'+tok+'" (use integers, -n for negation)');
        lits.push((m[1]?-1:1)*(+m[2]));});
      if(lits.length)clauses.push(lits);});});
  return{clauses:clauses,nVars:maxVar(clauses)};};
Core.clauseToString=function(c,names){
  if(!c.length)return'⊥';
  return '('+c.map(function(l){var n=names&&names[abs(l)]?names[abs(l)]:'x'+abs(l);return l<0?'¬'+n:n;}).join(' ∨ ')+')';};
Core.formulaToString=function(clauses,names){
  if(!clauses.length)return'⊤';
  return clauses.map(function(c){return Core.clauseToString(c,names);}).join(' ∧ ');};

/* ---------- brute force (reference) ---------- */
Core.bruteForce=function(clauses,nVars){
  var n=nVars||maxVar(clauses);
  for(var mask=0;mask<(1<<n);mask++){var a=[null];
    for(var v=1;v<=n;v++)a[v]=!!(mask&(1<<(v-1)));
    if(Core.checkModel(clauses,a))return{status:'SAT',model:a};}
  return{status:'UNSAT',model:null};};
Core.countBrute=function(clauses,nVars){var n=nVars||maxVar(clauses),cnt=0;
  for(var mask=0;mask<(1<<n);mask++){var a=[null];
    for(var v=1;v<=n;v++)a[v]=!!(mask&(1<<(v-1)));
    if(Core.checkModel(clauses,a))cnt++;}
  return cnt;};

/* ---------- DPLL ---------- */
Core.dpll=function(clauses,opts){
  opts=opts||{};var n=opts.nVars||maxVar(clauses);
  var stats={decisions:0,propagations:0,backtracks:0,pureLiterals:0,unitProps:0,maxDepth:0};
  var trace=opts.trace?[]:null;
  var heuristic=opts.heuristic||'jw';
  function simplify(cs,lit){var out=[];
    for(var i=0;i<cs.length;i++){var c=cs[i];
      if(c.indexOf(lit)>=0)continue;
      if(c.indexOf(-lit)>=0){var nc=c.filter(function(l){return l!==-lit;});out.push(nc);}
      else out.push(c);}
    return out;}
  function pickVar(cs){
    var score={};
    cs.forEach(function(c){var w=Math.pow(2,-c.length);
      c.forEach(function(l){var v=abs(l);
        if(heuristic==='mom')score[v]=(score[v]||0)+(c.length<=2?1:0.01);
        else if(heuristic==='occurrence')score[v]=(score[v]||0)+1;
        else score[v]=(score[v]||0)+w;});});
    var best=0,bs=-1;for(var v in score)if(score[v]>bs){bs=score[v];best=+v;}
    return best;}
  function polarity(cs,v){var p=0,ng=0;
    cs.forEach(function(c){c.forEach(function(l){if(l===v)p++;if(l===-v)ng++;});});
    return p>=ng?v:-v;}
  function solve(cs,assign,depth){
    if(depth>stats.maxDepth)stats.maxDepth=depth;
    while(true){
      if(cs.length===0)return assign;
      var empty=false,unit=0;
      for(var i=0;i<cs.length;i++){if(cs[i].length===0)empty=true;if(cs[i].length===1)unit=cs[i][0];}
      if(empty){stats.backtracks++;return null;}
      if(unit){stats.unitProps++;stats.propagations++;
        assign=assign.slice();assign[abs(unit)]=unit>0;
        if(trace)trace.push({type:'unit',lit:unit,depth:depth});
        cs=simplify(cs,unit);continue;}
      if(opts.pureLiteral!==false){
        var seen={};cs.forEach(function(c){c.forEach(function(l){seen[l]=1;});});
        var pure=0;for(var l in seen)if(!seen[-l]){pure=+l;break;}
        if(pure){stats.pureLiterals++;assign=assign.slice();assign[abs(pure)]=pure>0;
          if(trace)trace.push({type:'pure',lit:pure,depth:depth});
          cs=simplify(cs,pure);continue;}}
      break;}
    var v=pickVar(cs);if(!v)return assign;
    var first=polarity(cs,v);stats.decisions++;
    if(trace)trace.push({type:'decision',lit:first,depth:depth});
    var a1=assign.slice();a1[v]=first>0;
    var r=solve(simplify(cs,first),a1,depth+1);
    if(r)return r;
    if(trace)trace.push({type:'backtrack',lit:first,depth:depth});
    var a2=assign.slice();a2[v]=first<0;
    return solve(simplify(cs,-first),a2,depth+1);}
  var init=[null];for(var i=1;i<=n;i++)init[i]=null;
  var res=solve(Core.normalize(clauses),init,0);
  if(!res)return{status:'UNSAT',model:null,stats:stats,trace:trace};
  for(var v=1;v<=n;v++)if(res[v]===null||res[v]===undefined)res[v]=false;
  return{status:'SAT',model:res,stats:stats,trace:trace};};

/* ---------- CDCL with watched literals ---------- */
function luby(i){var k=1;while((1<<k)-1<i)k++;
  if(i===(1<<k)-1)return 1<<(k-1);
  return luby(i-(1<<(k-1))+1);}
Core.luby=luby;
Core.CDCL=function(clauses,opts){
  opts=opts||{};
  this.nVars=opts.nVars||maxVar(clauses);
  this.clauses=[];this.learnt=[];this.clauseAct=[];
  this.watches={};this.assign=new Array(this.nVars+1).fill(null);
  this.level=new Array(this.nVars+1).fill(0);
  this.reason=new Array(this.nVars+1).fill(-1);
  this.polarity=new Array(this.nVars+1).fill(true);
  this.activity=new Array(this.nVars+1).fill(0);
  this.trail=[];this.trailLim=[];this.qhead=0;
  this.varInc=1;this.clauseInc=1;this.ok=true;
  this.stats={decisions:0,conflicts:0,propagations:0,restarts:0,learntClauses:0,
    removedClauses:0,maxTrail:0,backjumps:0,avgLearnedLen:0};
  this.learnedLenSum=0;
  this.restartBase=opts.restartBase||100;
  this.randomSeed=opts.seed||12345;this._r=rng(this.randomSeed);
  this.randomFreq=opts.randomFreq||0;
  var self=this;
  Core.normalize(clauses).forEach(function(c){self.addClause(c,false);});
  clauses.forEach(function(c){c.forEach(function(l){self.activity[abs(l)]+=1;});});
};
Core.CDCL.prototype.watchList=function(lit){
  if(!this.watches[lit])this.watches[lit]=[];return this.watches[lit];};
Core.CDCL.prototype.addClause=function(c,learnt){
  if(c.length===0){this.ok=false;return -1;}
  if(c.length===1){if(!this.enqueue(c[0],-1))this.ok=false;
    var idx=this.clauses.length;this.clauses.push(c.slice());this.learnt.push(!!learnt);
    this.clauseAct.push(0);return idx;}
  var id=this.clauses.length;
  this.clauses.push(c.slice());this.learnt.push(!!learnt);this.clauseAct.push(0);
  this.watchList(c[0]).push(id);this.watchList(c[1]).push(id);
  return id;};
Core.CDCL.prototype.valueLit=function(lit){return litVal(lit,this.assign);};
Core.CDCL.prototype.decisionLevel=function(){return this.trailLim.length;};
Core.CDCL.prototype.enqueue=function(lit,reason){
  var v=this.valueLit(lit);
  if(v!==null)return v;
  var vr=abs(lit);
  this.assign[vr]=lit>0;this.level[vr]=this.decisionLevel();this.reason[vr]=reason;
  this.trail.push(lit);return true;};
Core.CDCL.prototype.propagate=function(){
  var confl=-1;
  while(this.qhead<this.trail.length){
    var p=this.trail[this.qhead++];this.stats.propagations++;
    var falseLit=-p; /* literal that just became false */
    var ws=this.watchList(falseLit),i=0,j=0;
    while(i<ws.length){
      var cid=ws[i],c=this.clauses[cid];
      if(!c){i++;continue;} /* removed clause */
      /* ensure c[1] is the watched false literal */
      if(c[0]===falseLit){c[0]=c[1];c[1]=falseLit;}
      if(c[1]!==falseLit){ws[j++]=cid;i++;continue;}
      /* if other watch is true, clause satisfied */
      if(this.valueLit(c[0])===true){ws[j++]=cid;i++;continue;}
      var found=false;
      for(var k=2;k<c.length;k++){
        if(this.valueLit(c[k])!==false){
          c[1]=c[k];c[k]=falseLit;
          this.watchList(c[1]).push(cid);found=true;break;}}
      if(found){i++;continue;} /* moved watch: drop from this list */
      ws[j++]=cid;i++;
      var v0=this.valueLit(c[0]);
      if(v0===false){confl=cid;
        while(i<ws.length)ws[j++]=ws[i++];
        break;}
      else if(!this.enqueue(c[0],cid)){confl=cid;
        while(i<ws.length)ws[j++]=ws[i++];
        break;}
    }
    ws.length=j;
    if(confl!==-1){this.qhead=this.trail.length;return confl;}
  }
  if(this.trail.length>this.stats.maxTrail)this.stats.maxTrail=this.trail.length;
  return -1;};
Core.CDCL.prototype.cancelUntil=function(level){
  if(this.decisionLevel()<=level)return;
  var target=this.trailLim[level];
  for(var i=this.trail.length-1;i>=target;i--){
    var v=abs(this.trail[i]);
    this.polarity[v]=this.assign[v];
    this.assign[v]=null;this.reason[v]=-1;this.level[v]=0;}
  this.trail.length=target;this.qhead=Math.min(this.qhead,target);
  this.trailLim.length=level;this.stats.backjumps++;};
Core.CDCL.prototype.bumpVar=function(v){
  this.activity[v]+=this.varInc;
  if(this.activity[v]>1e100){for(var i=1;i<=this.nVars;i++)this.activity[i]*=1e-100;this.varInc*=1e-100;}};
Core.CDCL.prototype.bumpClause=function(cid){
  this.clauseAct[cid]+=this.clauseInc;
  if(this.clauseAct[cid]>1e20){for(var i=0;i<this.clauseAct.length;i++)this.clauseAct[i]*=1e-20;this.clauseInc*=1e-20;}};
/* 1-UIP conflict analysis */
Core.CDCL.prototype.analyze=function(confl){
  var learnt=[0],seen=new Array(this.nVars+1).fill(false);
  var pathC=0,p=0,idx=this.trail.length-1,btLevel=0;
  var dl=this.decisionLevel();
  do{
    var c=this.clauses[confl];
    if(this.learnt[confl])this.bumpClause(confl);
    for(var j=(p===0?0:1);j<c.length;j++){
      var q=c[j],v=abs(q);
      if(!seen[v]&&this.level[v]>0){
        this.bumpVar(v);seen[v]=true;
        if(this.level[v]>=dl)pathC++;
        else{learnt.push(q);if(this.level[v]>btLevel)btLevel=this.level[v];}}}
    while(idx>=0&&!seen[abs(this.trail[idx])])idx--;
    p=this.trail[idx--];seen[abs(p)]=false;pathC--;
    confl=this.reason[abs(p)];
  }while(pathC>0&&confl!==-1);
  learnt[0]=-p;
  /* put literal with max level (btLevel) at position 1 for watching */
  if(learnt.length>1){var mi=1;
    for(var i=2;i<learnt.length;i++)if(this.level[abs(learnt[i])]>this.level[abs(learnt[mi])])mi=i;
    var t=learnt[1];learnt[1]=learnt[mi];learnt[mi]=t;}
  return{clause:learnt,backtrackLevel:btLevel};};
Core.CDCL.prototype.pickBranching=function(){
  if(this.randomFreq>0&&this._r()<this.randomFreq){
    var free=[];for(var v=1;v<=this.nVars;v++)if(this.assign[v]===null)free.push(v);
    if(!free.length)return 0;
    var rv=free[Math.floor(this._r()*free.length)];
    return this.polarity[rv]?rv:-rv;}
  var best=0,bs=-1;
  for(var i=1;i<=this.nVars;i++)
    if(this.assign[i]===null&&this.activity[i]>bs){bs=this.activity[i];best=i;}
  if(!best)return 0;
  return this.polarity[best]?best:-best;};
Core.CDCL.prototype.reduceDB=function(){
  var learntIds=[];
  for(var i=0;i<this.clauses.length;i++)
    if(this.clauses[i]&&this.learnt[i]&&this.clauses[i].length>2)learntIds.push(i);
  var self=this;
  learntIds.sort(function(a,b){return self.clauseAct[a]-self.clauseAct[b];});
  var removeN=Math.floor(learntIds.length/2);
  for(var k=0;k<removeN;k++){var cid=learntIds[k];
    /* never remove a clause that is a current reason */
    var isReason=false;
    for(var v=1;v<=this.nVars;v++)if(this.reason[v]===cid){isReason=true;break;}
    if(!isReason){this.clauses[cid]=null;this.stats.removedClauses++;}}};
Core.CDCL.prototype.solve=function(assumptions,opts){
  opts=opts||{};var maxConflicts=opts.maxConflicts||Infinity;
  var deadline=opts.timeLimitMs?Date.now()+opts.timeLimitMs:Infinity;
  assumptions=assumptions||[];
  this.cancelUntil(0);
  if(!this.ok)return{status:'UNSAT',model:null,stats:this.stats};
  var confl0=this.propagate();
  if(confl0!==-1)return{status:'UNSAT',model:null,stats:this.stats};
  var restarts=0,conflictBudget=this.restartBase,conflictsAtRestart=0;
  var learntLimit=Math.max(100,this.clauses.length/3);
  while(true){
    var confl=this.propagate();
    if(confl!==-1){
      this.stats.conflicts++;
      if(this.decisionLevel()===0)return{status:'UNSAT',model:null,stats:this.stats};
      if(this.stats.conflicts>maxConflicts||Date.now()>deadline)
        return{status:'UNKNOWN',model:null,stats:this.stats};
      var an=this.analyze(confl);
      this.cancelUntil(an.backtrackLevel);
      var cid=this.addClause(an.clause,true);
      this.stats.learntClauses++;this.learnedLenSum+=an.clause.length;
      this.stats.avgLearnedLen=this.learnedLenSum/this.stats.learntClauses;
      if(an.clause.length===1){/* enqueued by addClause at level 0 */}
      else this.enqueue(an.clause[0],cid);
      this.varInc*=1/0.95;this.clauseInc*=1/0.999;
      if(this.stats.conflicts-conflictsAtRestart>=conflictBudget){
        this.cancelUntil(0);restarts++;this.stats.restarts++;
        conflictsAtRestart=this.stats.conflicts;
        conflictBudget=this.restartBase*luby(restarts);
        if(this.stats.learntClauses>learntLimit){this.reduceDB();learntLimit*=1.1;}}
    }else{
      var next=0;
      if(this.decisionLevel()<assumptions.length){
        var a=assumptions[this.decisionLevel()],av=this.valueLit(a);
        if(av===false)return{status:'UNSAT',model:null,stats:this.stats,failedAssumption:a};
        if(av===true){this.trailLim.push(this.trail.length);continue;}
        next=a;
      }else next=this.pickBranching();
      if(next===0){
        var model=[null];
        for(var v=1;v<=this.nVars;v++)model[v]=this.assign[v]===null?false:this.assign[v];
        return{status:'SAT',model:model,stats:this.stats};}
      this.trailLim.push(this.trail.length);
      this.stats.decisions++;
      this.enqueue(next,-1);
    }
  }};
Core.solveCDCL=function(clauses,opts){
  opts=opts||{};var s=new Core.CDCL(clauses,opts);
  var r=s.solve(opts.assumptions||[],opts);r.solver=s;return r;};
Core.solve=function(clauses,opts){
  opts=opts||{};
  if(opts.engine==='dpll')return Core.dpll(clauses,opts);
  return Core.solveCDCL(clauses,opts);};
/* deletion-based minimal unsat core over assumptions */
Core.unsatCore=function(clauses,assumptions,opts){
  var core=assumptions.slice();
  var test=function(c){return Core.solveCDCL(clauses,Object.assign({},opts,{assumptions:c})).status;};
  if(test(core)!=='UNSAT')return{status:'SAT-or-UNKNOWN',core:null};
  for(var i=0;i<core.length;i++){
    var trial=core.slice(0,i).concat(core.slice(i+1));
    if(test(trial)==='UNSAT'){core=trial;i--;}}
  return{status:'UNSAT',core:core};};
/* enumerate models (blocking clauses), cap n */
Core.enumerateModels=function(clauses,opts){
  opts=opts||{};var cap=opts.cap||100,n=opts.nVars||maxVar(clauses);
  var work=cloneClauses(clauses),models=[];
  while(models.length<cap){
    var r=Core.solveCDCL(work,{nVars:n});
    if(r.status!=='SAT')break;
    models.push(r.model);
    var block=[];for(var v=1;v<=n;v++)block.push(r.model[v]?-v:v);
    work.push(block);}
  return{models:models,exhausted:models.length<cap};};
/* projected enumeration over subset of vars */
Core.enumerateProjected=function(clauses,projVars,opts){
  opts=opts||{};var cap=opts.cap||100,work=cloneClauses(clauses),out=[];
  while(out.length<cap){
    var r=Core.solveCDCL(work,opts);if(r.status!=='SAT')break;
    var proj={};projVars.forEach(function(v){proj[v]=r.model[v];});
    out.push(proj);
    work.push(projVars.map(function(v){return r.model[v]?-v:v;}));}
  return{projections:out,exhausted:out.length<cap};};

/* ---------- preprocessing ---------- */
Core.unitPropagateSimplify=function(clauses){
  var cs=Core.normalize(clauses),assign={},changed=true;
  while(changed){changed=false;
    for(var i=0;i<cs.length;i++)if(cs[i].length===0)return{clauses:cs,assign:assign,unsat:true};
    var unit=0;for(var j=0;j<cs.length;j++)if(cs[j].length===1){unit=cs[j][0];break;}
    if(unit){assign[abs(unit)]=unit>0;changed=true;
      cs=cs.filter(function(c){return c.indexOf(unit)<0;})
           .map(function(c){return c.filter(function(l){return l!==-unit;});});}}
  return{clauses:cs,assign:assign,unsat:false};};
Core.pureLiterals=function(clauses){
  var pos={},neg={};
  clauses.forEach(function(c){c.forEach(function(l){if(l>0)pos[l]=1;else neg[-l]=1;});});
  var out=[];for(var v in pos)if(!neg[v])out.push(+v);
  for(var w in neg)if(!pos[w])out.push(-(+w));
  return out;};
Core.subsume=function(clauses){
  var cs=Core.normalize(clauses),removed=0,keep=[];
  var sets=cs.map(function(c){var s={};c.forEach(function(l){s[l]=1;});return s;});
  for(var i=0;i<cs.length;i++){var sub=false;
    for(var j=0;j<cs.length;j++){if(i===j||cs[j].length>cs[i].length)continue;
      if(cs[j].length===cs[i].length&&j>i)continue;
      var all=true;for(var k=0;k<cs[j].length;k++)if(!sets[i][cs[j][k]]){all=false;break;}
      if(all){sub=true;break;}}
    if(sub)removed++;else keep.push(cs[i]);}
  return{clauses:keep,removed:removed};};
/* bounded variable elimination by resolution; returns reconstruction info */
Core.eliminateVariable=function(clauses,v){
  var pos=[],neg=[],rest=[];
  clauses.forEach(function(c){
    if(c.indexOf(v)>=0)pos.push(c);else if(c.indexOf(-v)>=0)neg.push(c);else rest.push(c);});
  var resolvents=[];
  pos.forEach(function(a){neg.forEach(function(b){
    var seen={},r=[],taut=false;
    a.concat(b).forEach(function(l){if(abs(l)===v)return;
      if(seen[-l])taut=true;if(!seen[l]){seen[l]=1;r.push(l);}});
    if(!taut)resolvents.push(r);});});
  return{clauses:Core.normalize(rest.concat(resolvents)),pos:pos,neg:neg,resolvents:resolvents,
    gain:pos.length+neg.length-resolvents.length};};
Core.preprocess=function(clauses,opts){
  opts=opts||{};var cs=Core.normalize(clauses),log=[];
  var up=Core.unitPropagateSimplify(cs);cs=up.clauses;
  log.push('unit propagation: '+Object.keys(up.assign).length+' assigned');
  if(up.unsat)return{clauses:cs,assign:up.assign,unsat:true,log:log,eliminated:[]};
  var pure=Core.pureLiterals(cs);
  pure.forEach(function(l){up.assign[abs(l)]=l>0;});
  if(pure.length){cs=cs.filter(function(c){return !c.some(function(l){return pure.indexOf(l)>=0;});});
    log.push('pure literals: '+pure.join(','));}
  var sub=Core.subsume(cs);cs=sub.clauses;
  if(sub.removed)log.push('subsumption removed '+sub.removed);
  var eliminated=[];
  if(opts.eliminate){
    var improved=true,guard=0;
    while(improved&&guard++<200){improved=false;
      var vars=Core.variablesOf(cs);
      for(var i=0;i<vars.length;i++){var v=vars[i];
        var occ=0;cs.forEach(function(c){if(c.indexOf(v)>=0||c.indexOf(-v)>=0)occ++;});
        if(occ>8)continue;
        var e=Core.eliminateVariable(cs,v);
        if(e.gain>0){eliminated.push({v:v,pos:e.pos,neg:e.neg});cs=e.clauses;improved=true;
          log.push('eliminated x'+v+' (gain '+e.gain+')');break;}}}}
  return{clauses:cs,assign:up.assign,unsat:cs.some(function(c){return c.length===0;}),
    log:log,eliminated:eliminated};};
/* extend a model of preprocessed formula back to original variables */
Core.reconstructModel=function(pre,model,nVars){
  var a=[null];for(var v=1;v<=nVars;v++)a[v]=model&&model[v]!==undefined?model[v]:false;
  for(var k in pre.assign)a[+k]=pre.assign[k];
  for(var i=pre.eliminated.length-1;i>=0;i--){var e=pre.eliminated[i];
    var posSat=e.pos.every(function(c){return Core.evalClause(c,a)===true;});
    var negSat=e.neg.every(function(c){return Core.evalClause(c,a)===true;});
    a[e.v]=posSat?true:(negSat?false:true);}
  return a;};

/* ---------- special-case solvers ---------- */
/* 2-SAT via implication graph + Kosaraju SCC */
Core.solve2SAT=function(clauses,nVars){
  var n=nVars||maxVar(clauses);
  for(var i=0;i<clauses.length;i++)if(clauses[i].length>2)
    throw new Error('2-SAT: clause longer than 2');
  var N=2*n+2,g=[],gr=[];
  for(var x=0;x<N;x++){g.push([]);gr.push([]);}
  function node(l){return l>0?2*l:2*(-l)+1;}
  function edge(a,b){g[node(a)].push(node(b));gr[node(b)].push(node(a));}
  clauses.forEach(function(c){
    if(c.length===1)edge(-c[0],c[0]);
    else if(c.length===2){edge(-c[0],c[1]);edge(-c[1],c[0]);}
    else edge(1,-1),edge(-1,1);});
  var used=new Array(N).fill(false),order=[];
  function dfs(v){used[v]=true;g[v].forEach(function(to){if(!used[to])dfs(to);});order.push(v);}
  for(var s=2;s<N;s++)if(!used[s])dfs(s);
  var comp=new Array(N).fill(-1),cid=0;
  function rdfs(v){comp[v]=cid;gr[v].forEach(function(to){if(comp[to]<0)rdfs(to);});}
  for(var oi=order.length-1;oi>=0;oi--){var vv=order[oi];if(comp[vv]<0){rdfs(vv);cid++;}}
  var model=[null];
  for(var v2=1;v2<=n;v2++){
    if(comp[node(v2)]===comp[node(-v2)])return{status:'UNSAT',model:null,components:cid};
    model[v2]=comp[node(v2)]>comp[node(-v2)];}
  return{status:'SAT',model:model,components:cid};};
/* XOR-SAT: equations are arrays of vars + rhs: xor(vars)=rhs. Gaussian elimination over GF(2). */
Core.solveXOR=function(equations,nVars){
  var n=nVars||0;equations.forEach(function(e){e.vars.forEach(function(v){if(v>n)n=v;});});
  var rows=equations.map(function(e){var r=new Array(n+2).fill(0);
    e.vars.forEach(function(v){r[v]^=1;});r[n+1]=e.rhs?1:0;return r;});
  var where=new Array(n+1).fill(-1),row=0;
  for(var col=1;col<=n&&row<rows.length;col++){
    var sel=-1;for(var i=row;i<rows.length;i++)if(rows[i][col]){sel=i;break;}
    if(sel<0)continue;
    var t=rows[sel];rows[sel]=rows[row];rows[row]=t;where[col]=row;
    for(var i2=0;i2<rows.length;i2++)if(i2!==row&&rows[i2][col])
      for(var j=col;j<=n+1;j++)rows[i2][j]^=rows[row][j];
    row++;}
  var model=[null];for(var v=1;v<=n;v++)model[v]=false;
  for(var v2=1;v2<=n;v2++)if(where[v2]>=0)model[v2]=!!rows[where[v2]][n+1];
  for(var i3=0;i3<rows.length;i3++){var allZero=true;
    for(var j2=1;j2<=n;j2++)if(rows[i3][j2])allZero=false;
    if(allZero&&rows[i3][n+1])return{status:'UNSAT',model:null,rank:row};}
  var free=0;for(var v3=1;v3<=n;v3++)if(where[v3]<0)free++;
  return{status:'SAT',model:model,rank:row,freeVars:free,solutionCount:Math.pow(2,free)};};
/* Horn SAT: each clause at most one positive literal; least model by forward chaining */
Core.solveHorn=function(clauses,nVars){
  var n=nVars||maxVar(clauses),model=[null];
  for(var v=1;v<=n;v++)model[v]=false;
  clauses.forEach(function(c){var p=c.filter(function(l){return l>0;});
    if(p.length>1)throw new Error('Horn: clause with >1 positive literal');});
  var changed=true;
  while(changed){changed=false;
    clauses.forEach(function(c){
      var head=c.filter(function(l){return l>0;})[0];
      var body=c.filter(function(l){return l<0;}).map(function(l){return -l;});
      if(body.every(function(b){return model[b];})){
        if(head===undefined)throw {unsat:true};
        if(!model[head]){model[head]=true;changed=true;}}});}
  return model;
};
Core.solveHornSafe=function(clauses,nVars){
  try{var m=Core.solveHorn(clauses,nVars);
    return{status:Core.checkModel(clauses,m)?'SAT':'UNSAT',model:m};}
  catch(e){if(e&&e.unsat)return{status:'UNSAT',model:null};throw e;}};
/* QBF brute force: quantifiers [{type:'forall'|'exists',vars:[..]}], matrix clauses */
Core.solveQBF=function(quantifiers,clauses){
  var vars=[];quantifiers.forEach(function(q){q.vars.forEach(function(v){vars.push(v);});});
  function rec(qi,assign){
    if(qi>=quantifiers.length)return Core.checkModel(clauses,assign);
    var q=quantifiers[qi];
    function recVar(vi){
      if(vi>=q.vars.length)return rec(qi+1,assign);
      var v=q.vars[vi];
      assign[v]=true;var r1=recVar(vi+1);
      if(q.type==='exists'&&r1)return true;
      if(q.type==='forall'&&!r1)return false;
      assign[v]=false;var r2=recVar(vi+1);
      return q.type==='exists'?r2:r2;}
    return recVar(0);}
  var a=[null];vars.forEach(function(v){a[v]=false;});
  return{status:rec(0,a)?'SAT':'UNSAT'};};

/* ---------- MaxSAT / counting / optimization ---------- */
/* Weighted partial MaxSAT by branch-and-bound over soft clauses (small) +
   iterative selector/assumption approach for larger hard+soft sets. */
Core.maxSAT=function(hard,soft,opts){
  opts=opts||{}; /* soft: [{clause:[..],weight:w}] */
  var n=opts.nVars||Math.max(maxVar(hard),maxVar(soft.map(function(s){return s.clause;})));
  /* selector variables */
  var selBase=n,work=cloneClauses(hard);
  soft.forEach(function(s,i){var sel=selBase+1+i;
    work.push(s.clause.concat([sel]));});
  var totalW=soft.reduce(function(a,s){return a+(s.weight||1);},0);
  /* try budgets of violated weight ascending via cardinality over selectors
     encoded with sequential counter for unweighted; weighted: branch on subsets by weight */
  var weights=soft.map(function(s){return s.weight||1;});
  var allEqual=weights.every(function(w){return w===weights[0];});
  function solveWithViolated(violatedIdx){
    var assum=soft.map(function(s,i){return violatedIdx.indexOf(i)>=0?(selBase+1+i):-(selBase+1+i);});
    return Core.solveCDCL(work,{nVars:selBase+soft.length,assumptions:assum});}
  if(allEqual){
    for(var k=0;k<=soft.length;k++){
      /* choose k violated: search via cardinality encoding instead of subsets */
      var enc=Core.atMostK(soft.map(function(s,i){return selBase+1+i;}),k,selBase+soft.length);
      var r=Core.solveCDCL(work.concat(enc.clauses),{nVars:enc.nextVar-1});
      if(r.status==='SAT'){
        var violated=[];soft.forEach(function(s,i){if(r.model[selBase+1+i])violated.push(i);});
        return{status:'OPTIMAL',cost:violated.length*weights[0],violated:violated,
          model:r.model.slice(0,n+1),totalWeight:totalW};}}
    return{status:'UNSAT',cost:Infinity,violated:null,model:null};}
  /* weighted: enumerate subsets in increasing cost (small soft sets) */
  var subsets=[];
  for(var mask=0;mask<(1<<soft.length);mask++){var idx=[],cost=0;
    for(var i=0;i<soft.length;i++)if(mask&(1<<i)){idx.push(i);cost+=weights[i];}
    subsets.push({idx:idx,cost:cost});}
  subsets.sort(function(a,b){return a.cost-b.cost;});
  for(var si=0;si<subsets.length;si++){
    var rr=solveWithViolated(subsets[si].idx);
    if(rr.status==='SAT')return{status:'OPTIMAL',cost:subsets[si].cost,
      violated:subsets[si].idx,model:rr.model.slice(0,n+1),totalWeight:totalW};}
  return{status:'UNSAT',cost:Infinity,violated:null,model:null};};
/* exact model counting by DPLL with unit propagation + free-var factor */
Core.countModels=function(clauses,nVars){
  var n=nVars||maxVar(clauses);
  function simplify(cs,lit){var out=[];
    for(var i=0;i<cs.length;i++){var c=cs[i];
      if(c.indexOf(lit)>=0)continue;
      out.push(c.indexOf(-lit)>=0?c.filter(function(l){return l!==-lit;}):c);}
    return out;}
  function rec(cs,assigned){
    while(true){
      if(cs.length===0)return Math.pow(2,n-assigned);
      if(cs.some(function(c){return c.length===0;}))return 0;
      var unit=0;for(var i=0;i<cs.length;i++)if(cs[i].length===1)unit=cs[i][0];
      if(unit){cs=simplify(cs,unit);assigned++;continue;}
      break;}
    var v=abs(cs[0][0]);
    return rec(simplify(cs,v),assigned+1)+rec(simplify(cs,-v),assigned+1);}
  return rec(Core.normalize(clauses),0);};
/* backbone: literals true in every model */
Core.backbone=function(clauses,opts){
  opts=opts||{};var first=Core.solveCDCL(clauses,opts);
  if(first.status!=='SAT')return{status:first.status,backbone:[]};
  var n=opts.nVars||maxVar(clauses),bb=[];
  for(var v=1;v<=n;v++){var lit=first.model[v]?v:-v;
    var r=Core.solveCDCL(clauses,Object.assign({},opts,{assumptions:[-lit]}));
    if(r.status==='UNSAT')bb.push(lit);}
  return{status:'SAT',backbone:bb,model:first.model};};
/* minimal correction subset / maximal satisfiable subset (greedy deletion) */
Core.maxSatisfiableSubset=function(clauses){
  var keep=clauses.map(function(c,i){return i;});
  for(var i=0;i<keep.length;i++){
    var trial=keep.slice(0,i).concat(keep.slice(i+1));
    var r=Core.solveCDCL(trial.map(function(j){return clauses[j];}));
    if(r.status==='SAT')keep=trial,i--;}
  /* keep is now minimal-unsat if original unsat; MSS = complement approach below */
  return{unsatCoreIndices:keep};};
Core.minimalUnsatSubset=function(clauses){
  var keep=clauses.map(function(c,i){return i;});
  if(Core.solveCDCL(clauses).status!=='UNSAT')return{status:'SAT',indices:null};
  for(var i=0;i<keep.length;i++){
    var trial=keep.slice(0,i).concat(keep.slice(i+1));
    if(Core.solveCDCL(trial.map(function(j){return clauses[j];})).status==='UNSAT'){keep=trial;i--;}}
  return{status:'UNSAT',indices:keep,clauses:keep.map(function(j){return clauses[j];})};};

/* ---------- cardinality / circuit encodings ---------- */
Core.atMostOnePairwise=function(lits){var out=[];
  for(var i=0;i<lits.length;i++)for(var j=i+1;j<lits.length;j++)out.push([-lits[i],-lits[j]]);
  return out;};
Core.exactlyOne=function(lits){return [lits.slice()].concat(Core.atMostOnePairwise(lits));};
/* sequential counter at-most-k; aux vars start at nextVar */
Core.atMostK=function(lits,k,nextVar){
  if(k>=lits.length)return{clauses:[],nextVar:nextVar};
  if(k<0)return{clauses:[[]],nextVar:nextVar};
  if(k===0)return{clauses:lits.map(function(l){return[-l];}),nextVar:nextVar};
  var n=lits.length,s=[],clauses=[],nv=nextVar;
  for(var i=0;i<n-1;i++){s.push([]);for(var j=0;j<k;j++)s[i].push(nv++);}
  clauses.push([-lits[0],s[0][0]]);
  for(var j2=1;j2<k;j2++)clauses.push([-s[0][j2]]);
  for(var i2=1;i2<n-1;i2++){
    clauses.push([-lits[i2],s[i2][0]]);
    clauses.push([-s[i2-1][0],s[i2][0]]);
    for(var j3=1;j3<k;j3++){
      clauses.push([-lits[i2],-s[i2-1][j3-1],s[i2][j3]]);
      clauses.push([-s[i2-1][j3],s[i2][j3]]);}
    clauses.push([-lits[i2],-s[i2-1][k-1]]);}
  clauses.push([-lits[n-1],-s[n-2][k-1]]);
  return{clauses:clauses,nextVar:nv};};
Core.atLeastK=function(lits,k,nextVar){
  return Core.atMostK(lits.map(function(l){return -l;}),lits.length-k,nextVar);};
Core.exactlyK=function(lits,k,nextVar){
  var a=Core.atMostK(lits,k,nextVar),b=Core.atLeastK(lits,k,a.nextVar);
  return{clauses:a.clauses.concat(b.clauses),nextVar:b.nextVar};};
/* Tseitin gate encodings; returns clauses defining out <-> op(ins) */
Core.gateAND=function(out,ins){var cs=ins.map(function(i){return[-out,i];});
  cs.push([out].concat(ins.map(function(i){return -i;})));return cs;};
Core.gateOR=function(out,ins){var cs=ins.map(function(i){return[out,-i];});
  cs.push([-out].concat(ins));return cs;};
Core.gateXOR=function(out,a,b){return[[-out,-a,-b],[-out,a,b],[out,-a,b],[out,a,-b]];};
Core.gateNOT=function(out,a){return[[out,a],[-out,-a]];};
Core.gateITE=function(out,c,a,b){
  return[[-c,-a,out],[-c,a,-out],[c,-b,out],[c,b,-out]];};
/* ripple-carry adder: aBits+bBits=sumBits (LSB first), aux from nextVar */
Core.adder=function(aBits,bBits,sumBits,nextVar){
  var clauses=[],carry=null,nv=nextVar;
  for(var i=0;i<aBits.length;i++){
    var x=aBits[i],y=bBits[i],s=sumBits[i];
    var cout=nv++;
    if(carry===null){
      clauses=clauses.concat(Core.gateXOR(s,x,y));
      clauses=clauses.concat(Core.gateAND(cout,[x,y]));
    }else{
      var t=nv++;
      clauses=clauses.concat(Core.gateXOR(t,x,y));
      clauses=clauses.concat(Core.gateXOR(s,t,carry));
      var c1=nv++,c2=nv++;
      clauses=clauses.concat(Core.gateAND(c1,[x,y]));
      clauses=clauses.concat(Core.gateAND(c2,[t,carry]));
      clauses=clauses.concat(Core.gateOR(cout,[c1,c2]));}
    carry=cout;}
  return{clauses:clauses,carryOut:carry,nextVar:nv};};
/* multiplier: aBits*bBits=pBits (schoolbook partial products + adders) */
Core.multiplier=function(aBits,bBits,pBits,nextVar){
  var clauses=[],nv=nextVar,rows=[];
  for(var j=0;j<bBits.length;j++){var row=[];
    for(var i=0;i<aBits.length;i++){var pp=nv++;
      clauses=clauses.concat(Core.gateAND(pp,[aBits[i],bBits[j]]));row.push(pp);}
    rows.push({shift:j,bits:row});}
  /* accumulate into pBits via repeated addition with fresh sum vars */
  var acc=pBits.slice();
  /* first row directly into low bits via equality gates */
  var zero=nv++;clauses.push([-zero]);
  var cur=new Array(pBits.length).fill(zero);
  rows.forEach(function(r,ri){
    var addend=new Array(pBits.length).fill(zero);
    r.bits.forEach(function(b,i){if(r.shift+i<pBits.length)addend[r.shift+i]=b;});
    var isLast=ri===rows.length-1;
    var sum=isLast?pBits:Array.from({length:pBits.length},function(){return nv++;});
    var ad=Core.adder(cur,addend,sum,nv);nv=ad.nextVar;
    clauses=clauses.concat(ad.clauses);cur=sum;});
  return{clauses:clauses,nextVar:nv};};

/* ---------- problem encodings ---------- */
Core.encodePigeonhole=function(pigeons,holes){
  function v(p,h){return p*holes+h+1;}
  var clauses=[];
  for(var p=0;p<pigeons;p++){var c=[];for(var h=0;h<holes;h++)c.push(v(p,h));clauses.push(c);}
  for(var h2=0;h2<holes;h2++)for(var p1=0;p1<pigeons;p1++)for(var p2=p1+1;p2<pigeons;p2++)
    clauses.push([-v(p1,h2),-v(p2,h2)]);
  return{clauses:clauses,nVars:pigeons*holes,varOf:v,
    decode:function(model){var out=[];for(var p=0;p<pigeons;p++){out[p]=-1;
      for(var h=0;h<holes;h++)if(model[v(p,h)])out[p]=h;}return out;}};};
Core.encodeGraphColoring=function(nNodes,edges,k){
  function v(node,c){return node*k+c+1;}
  var clauses=[];
  for(var i=0;i<nNodes;i++){
    var lits=[];for(var c=0;c<k;c++)lits.push(v(i,c));
    clauses=clauses.concat(Core.exactlyOne(lits));}
  edges.forEach(function(e){for(var c=0;c<k;c++)clauses.push([-v(e[0],c),-v(e[1],c)]);});
  return{clauses:clauses,nVars:nNodes*k,varOf:v,
    decode:function(model){var out=[];for(var i=0;i<nNodes;i++){out[i]=-1;
      for(var c=0;c<k;c++)if(model[v(i,c)])out[i]=c;}return out;}};};
Core.encodeNQueens=function(n){
  function v(r,c){return r*n+c+1;}
  var clauses=[];
  for(var r=0;r<n;r++){var row=[];for(var c=0;c<n;c++)row.push(v(r,c));
    clauses=clauses.concat(Core.exactlyOne(row));}
  for(var c2=0;c2<n;c2++){var col=[];for(var r2=0;r2<n;r2++)col.push(v(r2,c2));
    clauses=clauses.concat(Core.exactlyOne(col));}
  for(var r3=0;r3<n;r3++)for(var c3=0;c3<n;c3++)
    for(var d=1;r3+d<n;d++){
      if(c3+d<n)clauses.push([-v(r3,c3),-v(r3+d,c3+d)]);
      if(c3-d>=0)clauses.push([-v(r3,c3),-v(r3+d,c3-d)]);}
  return{clauses:clauses,nVars:n*n,varOf:v,
    decode:function(model){var out=[];for(var r=0;r<n;r++){out[r]=-1;
      for(var c=0;c<n;c++)if(model[v(r,c)])out[r]=c;}return out;}};};
/* Sudoku: grid string/array length N*N (N=4,6,9), 0/'.' empty. Box dims inferred. */
Core.encodeSudoku=function(grid){
  var cells=typeof grid==='string'?grid.split('').map(function(ch){return ch==='.'?0:+ch;}):grid.slice();
  var N=Math.round(Math.sqrt(cells.length));
  var boxR=N===6?2:Math.sqrt(N),boxC=N/boxR;
  function v(r,c,d){return (r*N+c)*N+d+1;}
  var clauses=[];
  for(var r=0;r<N;r++)for(var c=0;c<N;c++){
    var lits=[];for(var d=0;d<N;d++)lits.push(v(r,c,d));
    clauses=clauses.concat(Core.exactlyOne(lits));
    if(cells[r*N+c])clauses.push([v(r,c,cells[r*N+c]-1)]);}
  function unitExactlyOne(cellList){
    for(var d=0;d<N;d++)
      clauses.push.apply(clauses,Core.exactlyOne(cellList.map(function(rc){return v(rc[0],rc[1],d);})));
  }
  for(var r2=0;r2<N;r2++){var row=[];for(var c2=0;c2<N;c2++)row.push([r2,c2]);unitExactlyOne(row);}
  for(var c3=0;c3<N;c3++){var col=[];for(var r3=0;r3<N;r3++)col.push([r3,c3]);unitExactlyOne(col);}
  for(var br=0;br<N;br+=boxR)for(var bc=0;bc<N;bc+=boxC){var box=[];
    for(var dr=0;dr<boxR;dr++)for(var dc=0;dc<boxC;dc++)box.push([br+dr,bc+dc]);
    unitExactlyOne(box);}
  return{clauses:Core.normalize(clauses),nVars:N*N*N,N:N,varOf:v,
    decode:function(model){var out=[];for(var r=0;r<N;r++)for(var c=0;c<N;c++){var val=0;
      for(var d=0;d<N;d++)if(model[v(r,c,d)])val=d+1;out.push(val);}return out;}};};
Core.solveSudoku=function(grid){
  var enc=Core.encodeSudoku(grid),r=Core.solveCDCL(enc.clauses,{nVars:enc.nVars});
  return{status:r.status,solution:r.model?enc.decode(r.model):null,stats:r.stats,N:enc.N};};
Core.encodeLatinSquare=function(n,givens){
  function v(r,c,d){return (r*n+c)*n+d+1;}
  var clauses=[];
  for(var r=0;r<n;r++)for(var c=0;c<n;c++){
    var lits=[];for(var d=0;d<n;d++)lits.push(v(r,c,d));
    clauses=clauses.concat(Core.exactlyOne(lits));
    if(givens&&givens[r*n+c])clauses.push([v(r,c,givens[r*n+c]-1)]);}
  for(var r2=0;r2<n;r2++)for(var d2=0;d2<n;d2++){
    var row=[];for(var c2=0;c2<n;c2++)row.push(v(r2,c2,d2));
    clauses=clauses.concat(Core.exactlyOne(row));}
  for(var c3=0;c3<n;c3++)for(var d3=0;d3<n;d3++){
    var col=[];for(var r3=0;r3<n;r3++)col.push(v(r3,c3,d3));
    clauses=clauses.concat(Core.exactlyOne(col));}
  return{clauses:Core.normalize(clauses),nVars:n*n*n,varOf:v,
    decode:function(model){var out=[];for(var r=0;r<n;r++)for(var c=0;c<n;c++){var val=0;
      for(var d=0;d<n;d++)if(model[v(r,c,d)])val=d+1;out.push(val);}return out;}};};
Core.encodeRamsey=function(n){
  /* edge 2-coloring of K_n with no monochromatic triangle; var = red */
  var id={},nv=1;
  function v(a,b){if(a>b){var t=a;a=b;b=t;}var k=a+','+b;
    if(!id[k])id[k]=nv++;return id[k];}
  var clauses=[];
  for(var a=0;a<n;a++)for(var b=a+1;b<n;b++)for(var c=b+1;c<n;c++){
    clauses.push([v(a,b),v(b,c),v(a,c)]);
    clauses.push([-v(a,b),-v(b,c),-v(a,c)]);}
  return{clauses:clauses,nVars:nv-1,varOf:v};};
Core.encodeClique=function(nNodes,edges,k){
  var adj={};edges.forEach(function(e){adj[e[0]+','+e[1]]=1;adj[e[1]+','+e[0]]=1;});
  var clauses=[];
  for(var i=0;i<nNodes;i++)for(var j=i+1;j<nNodes;j++)
    if(!adj[i+','+j])clauses.push([-(i+1),-(j+1)]);
  var enc=Core.atLeastK(Array.from({length:nNodes},function(_,i){return i+1;}),k,nNodes+1);
  return{clauses:clauses.concat(enc.clauses),nVars:enc.nextVar-1};};
Core.encodeVertexCover=function(nNodes,edges,k){
  var clauses=edges.map(function(e){return[e[0]+1,e[1]+1];});
  var enc=Core.atMostK(Array.from({length:nNodes},function(_,i){return i+1;}),k,nNodes+1);
  return{clauses:clauses.concat(enc.clauses),nVars:enc.nextVar-1};};
Core.encodeIndependentSet=function(nNodes,edges,k){
  var clauses=edges.map(function(e){return[-(e[0]+1),-(e[1]+1)];});
  var enc=Core.atLeastK(Array.from({length:nNodes},function(_,i){return i+1;}),k,nNodes+1);
  return{clauses:clauses.concat(enc.clauses),nVars:enc.nextVar-1};};
/* Hamiltonian path on undirected graph: position encoding */
Core.encodeHamiltonianPath=function(nNodes,edges){
  function v(node,pos){return pos*nNodes+node+1;}
  var adj={};for(var i=0;i<nNodes;i++)adj[i]={};
  edges.forEach(function(e){adj[e[0]][e[1]]=1;adj[e[1]][e[0]]=1;});
  var clauses=[];
  for(var pos=0;pos<nNodes;pos++){
    var lits=[];for(var nd=0;nd<nNodes;nd++)lits.push(v(nd,pos));
    clauses=clauses.concat(Core.exactlyOne(lits));}
  for(var nd2=0;nd2<nNodes;nd2++){
    var lits2=[];for(var p2=0;p2<nNodes;p2++)lits2.push(v(nd2,p2));
    clauses=clauses.concat(Core.exactlyOne(lits2));}
  for(var p3=0;p3<nNodes-1;p3++)for(var a=0;a<nNodes;a++)for(var b=0;b<nNodes;b++)
    if(a!==b&&!adj[a][b])clauses.push([-v(a,p3),-v(b,p3+1)]);
  return{clauses:clauses,nVars:nNodes*nNodes,varOf:v,
    decode:function(model){var out=[];for(var pos=0;pos<nNodes;pos++)
      for(var nd=0;nd<nNodes;nd++)if(model[v(nd,pos)])out[pos]=nd;return out;}};};
/* factor n = a*b with bit widths; a,b > 1 enforced */
Core.encodeFactoring=function(n,aBits,bBits){
  var a=[],b=[],p=[],nv=1;
  for(var i=0;i<aBits;i++)a.push(nv++);
  for(var j=0;j<bBits;j++)b.push(nv++);
  for(var k=0;k<aBits+bBits;k++)p.push(nv++);
  var m=Core.multiplier(a,b,p,nv);nv=m.nextVar;
  var clauses=m.clauses.slice();
  for(var t=0;t<p.length;t++)clauses.push([((n>>t)&1)?p[t]:-p[t]]);
  clauses.push(a.slice(1));clauses.push(b.slice(1)); /* a,b >= 2-ish: some high bit */
  clauses.push([a[0],a[1]||a[0]]);
  return{clauses:clauses,nVars:nv-1,aBits:a,bBits:b,
    decode:function(model){function val(bits){var s=0;bits.forEach(function(bit,i){if(model[bit])s+=1<<i;});return s;}
      return{a:val(a),b:val(b)};}};};
/* timetable: lessons -> slots, conflicts cannot share slot, each lesson one slot */
Core.encodeTimetabling=function(nLessons,nSlots,conflicts,unavailable){
  function v(l,s){return l*nSlots+s+1;}
  var clauses=[];
  for(var l=0;l<nLessons;l++){var lits=[];
    for(var s=0;s<nSlots;s++)lits.push(v(l,s));
    clauses=clauses.concat(Core.exactlyOne(lits));}
  (conflicts||[]).forEach(function(e){for(var s=0;s<nSlots;s++)clauses.push([-v(e[0],s),-v(e[1],s)]);});
  (unavailable||[]).forEach(function(u){clauses.push([-v(u[0],u[1])]);});
  return{clauses:clauses,nVars:nLessons*nSlots,varOf:v,
    decode:function(model){var out=[];for(var l=0;l<nLessons;l++){out[l]=-1;
      for(var s=0;s<nSlots;s++)if(model[v(l,s)])out[l]=s;}return out;}};};

/* ---------- random / structured generators ---------- */
Core.randomKSAT=function(nVars,ratio,k,seed,planted){
  var r=rng(seed||1),m=Math.round(nVars*ratio),clauses=[];
  var plant=null;
  if(planted){plant=[null];for(var v=1;v<=nVars;v++)plant[v]=r()<0.5;}
  for(var i=0;i<m;i++){var vars={},c=[];
    while(c.length<k){var vv=1+Math.floor(r()*nVars);if(vars[vv])continue;vars[vv]=1;
      c.push(r()<0.5?vv:-vv);}
    if(planted&&!Core.evalClause(c,plant))c[0]=-c[0];
    clauses.push(c);}
  return{clauses:clauses,nVars:nVars,plantedModel:plant};};
Core.randomGraph=function(n,p,seed){
  var r=rng(seed||1),edges=[];
  for(var i=0;i<n;i++)for(var j=i+1;j<n;j++)if(r()<p)edges.push([i,j]);
  return{nNodes:n,edges:edges};};
Core.plantedColoring=function(n,k,p,seed){
  var r=rng(seed||1),colors=[],edges=[];
  for(var i=0;i<n;i++)colors.push(Math.floor(r()*k));
  for(var a=0;a<n;a++)for(var b=a+1;b<n;b++)
    if(colors[a]!==colors[b]&&r()<p)edges.push([a,b]);
  return{nNodes:n,edges:edges,colors:colors,k:k};};
Core.gridGraph=function(rows,cols){
  var edges=[];function id(r,c){return r*cols+c;}
  for(var r=0;r<rows;r++)for(var c=0;c<cols;c++){
    if(c+1<cols)edges.push([id(r,c),id(r,c+1)]);
    if(r+1<rows)edges.push([id(r,c),id(r+1,c)]);}
  return{nNodes:rows*cols,edges:edges};};
/* generate a Sudoku puzzle with a known solution (pattern + shuffles), holes dug */
Core.generateSudoku=function(N,holes,seed){
  var r=rng(seed||1),boxR=N===6?2:Math.sqrt(N),boxC=N/boxR;
  function shuffled(a){return shuffle(a.slice(),r);}
  var rows=[],cols=[];
  var bands=shuffled(Array.from({length:N/boxR},function(_,i){return i;}));
  bands.forEach(function(b){shuffled(Array.from({length:boxR},function(_,i){return i;}))
    .forEach(function(x){rows.push(b*boxR+x);});});
  var stacks=shuffled(Array.from({length:N/boxC},function(_,i){return i;}));
  stacks.forEach(function(b){shuffled(Array.from({length:boxC},function(_,i){return i;}))
    .forEach(function(x){cols.push(b*boxC+x);});});
  var digits=shuffled(Array.from({length:N},function(_,i){return i+1;}));
  var sol=[];
  for(var i=0;i<N;i++)for(var j=0;j<N;j++){
    var base=(boxC*(rows[i]%boxR)+Math.floor(rows[i]/boxR)+cols[j])%N;
    sol.push(digits[base]);}
  var puzzle=sol.slice(),order=shuffle(Array.from({length:N*N},function(_,i){return i;}),r);
  for(var h=0;h<Math.min(holes,N*N);h++)puzzle[order[h]]=0;
  return{puzzle:puzzle,solution:sol,N:N};};

/* ---------- benchmarks & catalog access ---------- */
Core.benchmark=function(instances,opts){
  opts=opts||{};var rows=[];
  instances.forEach(function(inst){
    var t0=Date.now();
    var r=Core.solveCDCL(inst.clauses,{nVars:inst.nVars,timeLimitMs:opts.timeLimitMs||2000});
    var ms=Date.now()-t0;
    var row={id:inst.id,family:inst.family,nVars:inst.nVars,nClauses:inst.clauses.length,
      status:r.status,expected:inst.expected,ms:ms,conflicts:r.stats.conflicts,
      decisions:r.stats.decisions,restarts:r.stats.restarts,
      ok:inst.expected==='UNKNOWN'||inst.expected===r.status||r.status==='UNKNOWN'};
    if(opts.compareDPLL&&inst.nVars<=60){
      var t1=Date.now(),d=Core.dpll(inst.clauses,{nVars:inst.nVars});
      row.dpllStatus=d.status;row.dpllMs=Date.now()-t1;row.dpllDecisions=d.stats.decisions;}
    rows.push(row);});
  var solved=rows.filter(function(x){return x.status!=='UNKNOWN';}).length;
  return{rows:rows,total:rows.length,solved:solved,
    totalMs:rows.reduce(function(a,x){return a+x.ms;},0),
    allOk:rows.every(function(x){return x.ok;})};};
Core.catalog=function(){
  var g=(typeof window!=='undefined')?window:globalThis;
  return g.__SING_DATA_SAT__||{instances:[],theorems:[],smt:[]};};
Core.catalogSearch=function(query,family,expected){
  var q=String(query||'').toLowerCase();
  return Core.catalog().instances.filter(function(inst){
    if(family&&family!=='all'&&inst.family!==family)return false;
    if(expected&&expected!=='all'&&inst.expected!==expected)return false;
    if(!q)return true;
    return (inst.id+' '+inst.name+' '+inst.family+' '+(inst.tags||[]).join(' ')+' '+inst.desc)
      .toLowerCase().indexOf(q)>=0;});};
Core.catalogStats=function(){
  var cat=Core.catalog(),fam={},sat=0,unsat=0,unk=0,clauses=0;
  cat.instances.forEach(function(i){fam[i.family]=(fam[i.family]||0)+1;
    clauses+=i.clauses.length;
    if(i.expected==='SAT')sat++;else if(i.expected==='UNSAT')unsat++;else unk++;});
  return{instances:cat.instances.length,theorems:(cat.theorems||[]).length,
    smt:(cat.smt||[]).length,families:fam,sat:sat,unsat:unsat,unknown:unk,totalClauses:clauses};};
Core.FAMILIES=['random3-planted','random3','pigeonhole','graph-coloring','sudoku-mini',
  'n-queens','latin','ramsey','clique','vertex-cover','hamiltonian','timetabling',
  'xor-parity','adder-circuit','random2','random4','horn','set-cover'];

if(typeof window!=='undefined'&&window.SING){window.SING.engines=window.SING.engines||{};window.SING.engines.satCore=Core;}
if(typeof module!=='undefined'&&module.exports)module.exports=Core;
})();
