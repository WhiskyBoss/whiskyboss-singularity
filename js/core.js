/* WhiskyBoss Singularity core. Copyright (c) WhiskyBoss. All Rights Reserved.
   Fingerprint: WHISKYBOSS-SINGULARITY-1005-D14D9227D38A1CE0 */
(function(root){'use strict';
var SING=root.SING||(root.SING={});
SING.COPYRIGHT='© 2026 WhiskyBoss. All Rights Reserved.';
SING.FINGERPRINT='WHISKYBOSS-SINGULARITY-1005-D14D9227D38A1CE0';
SING.BUILD_LINES=1527260; /* set at integration */
SING.engines={};SING.engineList=[];
SING.registerEngine=function(def){if(!def||!def.id)return;if(SING.engines[def.id])return;
  SING.engines[def.id]=def;SING.engineList.push(def);};
SING.bus={_m:{},on:function(e,f){(this._m[e]=this._m[e]||[]).push(f);},
  emit:function(e,d){(this._m[e]||[]).forEach(function(f){try{f(d);}catch(_){}});}};
SING.store={get:function(k,d){try{var v=root.localStorage&&root.localStorage.getItem('sing:'+k);
    return v===null||v===undefined?d:JSON.parse(v);}catch(_){return d;}},
  set:function(k,v){try{if(root.localStorage)root.localStorage.setItem('sing:'+k,JSON.stringify(v));}catch(_){}}};
SING.state=SING.store.get('state',null)||{visits:0,opened:{},xp:0,log:[],firstSeen:new Date().toISOString().slice(0,10)};
SING.state.visits=(SING.state.visits||0)+1;
SING.save=function(){SING.store.set('state',SING.state);};
SING.award=function(xp,why){SING.state.xp+=xp;SING.state.log.push({t:Date.now(),xp:xp,why:why});
  if(SING.state.log.length>500)SING.state.log=SING.state.log.slice(-500);SING.save();};
SING.util={
  esc:function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});},
  fmt:function(n){return Number(n).toLocaleString('en-US');},
  clamp:function(v,a,b){return Math.max(a,Math.min(b,v));},
  rng:function(seed){var s=seed>>>0||1;return function(){s^=s<<13;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296;};},
  el:function(html){var d=document.createElement('div');d.innerHTML=html;return d.firstElementChild;},
  stat:function(value,label){return '<div class="sing-stat"><div class="sing-stat-value">'+
    SING.util.esc(value)+'</div><div class="sing-stat-label">'+SING.util.esc(label)+'</div></div>';}
};
var current=null,currentDestroy=null;
SING.openEngine=function(id){
  var stage=document.getElementById('sing-stage');if(!stage)return;
  if(currentDestroy){try{currentDestroy();}catch(_){}currentDestroy=null;}
  var def=SING.engines[id];
  if(!def){stage.innerHTML='<h2>Engine not loaded</h2><p>'+SING.util.esc(id)+'</p>';return;}
  current=id;SING.state.opened[id]=(SING.state.opened[id]||0)+1;SING.award(5,'open '+id);
  stage.innerHTML='';var head=document.createElement('div');
  head.innerHTML='<h2>'+SING.util.esc(def.icon||'⚙️')+' '+SING.util.esc(def.name)+'</h2><p style="color:var(--muted)">'+
    SING.util.esc(def.tagline||'')+'</p>';
  stage.appendChild(head);var body=document.createElement('div');stage.appendChild(body);
  try{var r=def.open(body,{SING:SING,util:SING.util,state:SING.state});
    if(typeof r==='function')currentDestroy=r;
  }catch(e){body.innerHTML='<p>Engine error: '+SING.util.esc(e&&e.message)+'</p>';}
  if(root.location)root.location.hash=id;
  SING.renderStats();
};
SING.renderStats=function(){
  var g=document.getElementById('sing-stats');if(!g)return;
  var opened=Object.keys(SING.state.opened).length;
  g.innerHTML=[SING.util.stat(SING.state.visits,'Visits'),
    SING.util.stat(SING.state.firstSeen||'-','First seen'),
    SING.util.stat(opened+' / 15','Engines opened'),
    SING.util.stat(SING.util.fmt(SING.state.xp),'XP'),
    SING.util.stat(SING.BUILD_LINES?SING.util.fmt(SING.BUILD_LINES):'1.5M','Lines of code'),
    SING.util.stat(SING.engineList.length,'Engines loaded')].join('');
};
SING.renderHub=function(){
  var grid=document.getElementById('sing-grid');if(!grid)return;
  grid.innerHTML=SING.engineList.map(function(d){
    return '<div class="sing-card"><div class="sing-icon">'+SING.util.esc(d.icon||'⚙️')+'</div><h3>'+
      SING.util.esc(d.name)+'</h3><p>'+SING.util.esc(d.tagline||'')+'</p>'+
      '<button class="sing-btn sing-btn-primary" data-open="'+SING.util.esc(d.id)+'">Open</button></div>';
  }).join('');
  Array.prototype.forEach.call(grid.querySelectorAll('[data-open]'),function(b){
    b.addEventListener('click',function(){SING.openEngine(b.getAttribute('data-open'));
      document.getElementById('sing-stage').scrollIntoView({behavior:'smooth'});});});
  SING.renderStats();
};
SING.boot=function(){
  SING.save();SING.renderHub();
  var h=(root.location&&root.location.hash||'').replace('#','');
  if(h&&SING.engines[h])SING.openEngine(h);
};
root.__app=SING;
if(typeof module!=='undefined'&&module.exports)module.exports=SING;
})(typeof window!=='undefined'?window:globalThis);
