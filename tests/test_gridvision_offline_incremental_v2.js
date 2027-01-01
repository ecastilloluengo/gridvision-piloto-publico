'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const repo=path.join(__dirname,'..'), script='components/gridvision-nav/gridvision-nav.js';
const source=fs.readFileSync(path.join(repo,script),'utf8');
const ROOT=new URL('https://example.test/gridvision-piloto-publico/');
const absolute=p=>new URL(p,ROOT).href;
const cacheEntries=new Map(), calls=[], writes=[], statuses=[], failures=new Set();
let registrations=0;
const cache={
  async match(key){return cacheEntries.get(key)?.clone();},
  async put(key,value){cacheEntries.set(key,value.clone());writes.push(key);}
};
const navigator={onLine:true,serviceWorker:{async register(){registrations++;},ready:Promise.resolve()},storage:{persisted:async()=>true,persist:async()=>true}};
const ctx={
  URL,Response,ROOT,VERSION:'test',CACHE:'gridvision-nav-offline-v1',METADATA:'__gv-nav-offline-ready-v1.json',
  absolute,clean:href=>absolute(new URL(href).pathname),inScope:url=>url.origin===ROOT.origin&&url.pathname.startsWith(ROOT.pathname),
  navigator,window:{caches:true},caches:{open:async()=>cache},
  console:{warn(){},error:console.error},downloadBtn:{disabled:false},storageEl:null,offlineMenuBtn:null,
  setText:(el,v)=>{if(el)el.textContent=v;},setAttr(){},
  status:(message,kind)=>statuses.push({message,kind}),
  DOMParser:class{parseFromString(html){return {querySelectorAll(){return Array.from(html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi),m=>({getAttribute:k=>k==='src'?m[1]:null}));}}}},
  fetch:async href=>{
    const rel=new URL(href).pathname.slice(ROOT.pathname.length); calls.push(rel);
    if(!navigator.onLine||failures.has(rel))throw Error('Sin red');
    return new Response(fs.readFileSync(path.join(repo,rel)));
  }
};
const api=vm.runInNewContext('let preparing=false,stateSequence=0,stateCheck=null;\n'+
  source.slice(source.indexOf('  async function readyState()'),source.indexOf('  // V2.0.2:'))+
  '\n({prepareOffline,readyState,gatherFiles})',ctx);
(async()=>{
  // Both Chile and Fire use the same button handler and cache.
  for(const page of ['index.html','gridvision-fire.html']){
    assert(fs.readFileSync(path.join(repo,page),'utf8').includes(script.split('/').pop()+'?v='+(page==='index.html'?'gv-nav-terreno-v1-20270101':'gv-nav-offline-incremental-v2-20261231')));
  }
  // Initial inventory: check real page dependencies and full package.
  for(const page of ['index.html','gridvision-fire.html','gridvision-vulcano.html']){
    cacheEntries.set(absolute(page),new Response(fs.readFileSync(path.join(repo,page))));
  }
  const files=await api.gatherFiles(cache,true);
  for(const file of files)cacheEntries.set(absolute(file),new Response(fs.readFileSync(path.join(repo,file))));
  const ready=await api.readyState();assert(ready.listo);
  const oldMeta='{"fecha":"2026-12-31T18:00:00Z"}';cacheEntries.set(absolute(ctx.METADATA),new Response(oldMeta));
  for(let i=0;i<3;i++){
    await api.prepareOffline();
    assert.equal(ctx.window.GVOfflineLastPreparation.downloaded,0);
    assert.match(statuses.at(-1).message,/0 archivos por descargar/);
  }
  assert.equal(registrations,0); assert.equal(calls.length,0); assert.equal(writes.length,0);
  assert.equal(await (await cache.match(absolute(ctx.METADATA))).text(),oldMeta);
  // Missing CSS, electrical collection and the HTML itself: only these are fetched.
  const missing=['gridvision-fire.css','data/processed/pfv_netbilling.geojson','gridvision-fire.html'];
  for(const file of missing)cacheEntries.delete(absolute(file));
  await api.prepareOffline();
  assert.deepEqual([...calls].sort(),missing.sort());
  assert.equal(ctx.window.GVOfflineLastPreparation.downloaded,3);
  assert.equal(ctx.window.GVOfflineStorageState.listo,true);
  const before=calls.length;await api.prepareOffline();assert.equal(calls.length,before);
  // Invalid base is repaired; a failed request must not falsely report readiness.
  const base='data/offline/base-chile-v2.geojson';cacheEntries.set(absolute(base),new Response('{}'));failures.add(base);
  await api.prepareOffline();assert.equal(ctx.window.GVOfflineStorageState.listo,false);
  failures.clear();await api.prepareOffline();assert.equal(ctx.window.GVOfflineStorageState.listo,true);
  navigator.onLine=false;
  const count=calls.length;await api.prepareOffline();assert.equal(calls.length,count);
  assert.match(statuses.at(-1).message,/0 archivos por descargar/);
  cacheEntries.delete(absolute('gridvision-fire.css'));
  await api.prepareOffline();assert.equal(calls.length,count);
  assert.equal(ctx.window.GVOfflineStorageState.listo,false);
  assert.match(statuses.at(-1).message,/archivos pendientes/);
  console.log('OK: Chile/Fire, 0 peticiones y escrituras con paquete completo; solo archivos faltantes; error recuperable, base inválida y verificación sin Internet.');
})().catch(e=>{console.error(e);process.exitCode=1;});
