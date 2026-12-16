/* Singularity Codex: searchable quest/glossary catalog. Copyright (c) WhiskyBoss. */
(function(root){'use strict';
function search(q,limit){var D=root.__SING_CODEX__||[];q=String(q||'').toLowerCase();
  var out=[];for(var i=0;i<D.length&&out.length<(limit||50);i++){
    if(!q||D[i][1].indexOf(q)>=0||D[i][4].toLowerCase().indexOf(q)>=0)out.push(D[i]);}
  return out;}
var Core={search:search,count:function(){return (root.__SING_CODEX__||[]).length;}};
if(root.SING){root.SING.codex=Core;
  root.SING.registerEngine({id:'codex',name:'Singularity Codex',icon:'📚',
    tagline:'Searchable quest & concept catalog across all 15 engines.',
    open:function(el,ctx){var esc=ctx.util.esc;
      el.innerHTML='<div class="sing-row"><input id="cx-q" placeholder="Search concepts…" size="32">'+
        '<span class="sing-chip">'+ctx.util.fmt(Core.count())+' entries</span></div><div id="cx-r"></div>';
      var q=el.querySelector('#cx-q'),r=el.querySelector('#cx-r');
      function draw(){var rows=search(q.value,60);
        r.innerHTML='<table><tr><th>#</th><th>Topic</th><th>Quest</th><th>Level</th><th>XP</th></tr>'+
        rows.map(function(e){return '<tr><td>'+e[0]+'</td><td>'+esc(e[1])+'</td><td>'+esc(e[4])+
          '</td><td>'+esc(e[3])+'</td><td>'+e[5]+'</td></tr>';}).join('')+'</table>';}
      q.addEventListener('input',draw);draw();}});}
if(typeof module!=='undefined'&&module.exports)module.exports=Core;
})(typeof window!=='undefined'?window:globalThis);
