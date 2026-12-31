'use strict';
// Exercise the actual service worker in a browser-like CacheStorage harness.
// A cold offline open must not depend on previously visiting a viewer.
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const root='https://example.test/gridvision-piloto-publico/';
const repo=path.join(__dirname,'..');
const files=new Map(), listeners={}, calls=[], failures=new Set();
let online=true, active=false;
const cache={
 async match(key){const r=files.get(typeof key==='string'?key:key.url);return r?.clone();},
 async put(key,r){files.set(typeof key==='string'?key:key.url,r.clone());}
};
const scope={
 URL,Response,console:{warn(){},info(){}},caches:{open:async()=>cache},
 self:{registration:{scope:root},addEventListener:(name,fn)=>listeners[name]=fn,
 skipWaiting:async()=>{active=true;},clients:{claim:async()=>{}}},
 fetch:async req=>{
   const url=typeof req==='string'?req:req.url;
   const rel=new URL(url).pathname.slice(new URL(root).pathname.length);
   calls.push(rel);
   if(!online||failures.has(rel))throw Error('sin conexión');
   const f=path.join(repo,rel);
   if(!fs.existsSync(f))return new Response('404',{status:404});
   return new Response(fs.readFileSync(f),{status:200});
 }
};
vm.runInNewContext(fs.readFileSync(path.join(repo,'gridvision-sw.js'),'utf8'),scope);
function request(relative){
 let result;const pending=[];
 listeners.fetch({request:{url:new URL(relative,root).href,method:'GET'},
  respondWith:p=>result=p,waitUntil:p=>pending.push(p)});
 return {result,pending};
}
async function trigger(name,data){
 const pending=[];listeners[name]({data,waitUntil:p=>pending.push(p)});
 await Promise.all(pending);
}
const pages=['index.html','gridvision-fire.html','gridvision-vulcano.html'];
const dependencies=new Set(pages);
for(const p of pages){
 const html=fs.readFileSync(path.join(repo,p),'utf8');
 for(const m of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi)){
   const url=new URL(m[1],root);
   if(url.origin===new URL(root).origin&&url.pathname.startsWith(new URL(root).pathname))dependencies.add(url.pathname.slice(new URL(root).pathname.length));
 }
}
for(const p of ['data/offline/base-chile-v2.geojson','data/processed/activos_puntuales_validados.geojson','data/processed/lineas_validadas.geojson','data/vulcano/catalogo_vulcano_v06.json','data/vulcano/volcanes_v068.json','data/offline/localidades-v374.json','data/offline/sectores-v382/manifest-v382.json','data/vulcano/manifest-offline-v388d.json'])dependencies.add(p);
(async()=>{
 // Model an interrupted install and retained, user-prepared volcano geometry.
 files.set(root+'data/vulcano/peligro_previamente_guardado.geojson',new Response('guardado'));
 failures.add('gridvision-fire-mobile.css');
 await trigger('install');assert(active);
 assert(!files.has(root+'gridvision-fire-mobile.css'));
 failures.clear();
 await trigger('message',{type:'GV_REPAIR_VIEWER_CORE'});
 assert(files.has(root+'gridvision-fire-mobile.css'));
 assert.equal(await (await cache.match(root+'data/vulcano/peligro_previamente_guardado.geojson')).text(),'guardado');
 assert(!files.has(root+'data/vulcano/estados_oficiales.json'));
 assert(!calls.includes('data/offline/base-chile-vulcano-v388.geojson'));
 assert(!calls.some(p=>/data\/offline\/sectores-v382\/celdas\//.test(p)));
 online=false;
 for(const dep of dependencies){
  assert(fs.existsSync(path.join(repo,dep)),dep+' no existe');
  assert(files.has(root+dep),dep+' no precargado');
  const r=request(dep+'?v=actual');
  assert(r.result,dep+' no interceptado');
  const res=await r.result;
  assert(res.ok,dep+' no disponible offline');
  await Promise.all(r.pending);
 }
 for(const live of ['api/test','data/dmc/indice.json','data/alertas_senapred.json','data/vulcano/estados_oficiales.json','data/sitr_monitor/estado.json','https://tiles.example.com/1/2/3.png']){
  assert.equal(request(live).result,undefined,'No simular dato en vivo: '+live);
 }
 console.log('OK: arranque offline frío de los 3 HTML y '+dependencies.size+' dependencias, recuperación de descarga interrumpida, preservación de geometría, sin alertas falsas.');
})().catch(e=>{console.error(e);process.exitCode=1});

// Execute the real sectorized base module with a missing manifest/large base.
// Keep the full-resolution geometry untouched and show a clearly labeled
// compact base rather than a blank map, as on the reported mobile device.
async function testCompactFallback(){
 const file='components/gridvision-nav/gridvision-base-sector-v388.js';
 const base=JSON.parse(fs.readFileSync(path.join(repo,'data/offline/base-chile-v2.geojson'),'utf8'));
 const bounds={pad(){return this;},getWest:()=>-74,getEast:()=>-72,getSouth:()=>-41,getNorth:()=>-39,contains:()=>false};
 const layers=new Set(), container={classList:{add(){},remove(){}}};
 const group=()=>({addTo(m){m.addLayer(this);return this;},addLayer(x){layers.add(x);return this;},clearLayers(){}});
 const map={setView(){},getContainer:()=>container,getPane:()=>({style:{}}),createPane:()=>({style:{}}),
  addLayer(x){layers.add(x);return this;},removeLayer(x){layers.delete(x);return this;},eachLayer(fn){layers.forEach(fn);},
  getBounds:()=>bounds,getZoom:()=>9,on(){},attributionControl:{addAttribution(){},removeAttribution(){}}};
 const win={GridVisionBaseOfflineInstall(){},GridVisionVulcanoMap:map,addEventListener(){}};
 const button={dataset:{},setAttribute(){},addEventListener(){}};
 let reportMessage='';
 const sandbox={URL,URLSearchParams,Blob,performance,window:win,location:{href:root+'gridvision-vulcano.html',search:''},
  navigator:{onLine:false},document:{currentScript:{src:root+file},createElement:()=>({})},
  caches:{match:async u=>u.endsWith('base-chile-v2.geojson')?new Response(JSON.stringify(base)):undefined},
  fetch:async()=>{throw Error('offline');},console:{info(){},error:console.error},setTimeout,clearTimeout,
  L:{TileLayer:class{},layerGroup:group,canvas:()=>({}),geoJSON:()=>({addTo(g){g.addLayer(this);return this;}}),latLng:()=>({})}};
 win.caches=sandbox.caches;
 vm.runInNewContext(fs.readFileSync(path.join(repo,file),'utf8'),sandbox);
 win.GridVisionBaseOfflineInstall(map,button,(msg)=>{reportMessage=msg;});
 // Initial show() is asynchronous; await a second explicit show to ensure it finished.
 await win.GridVisionBaseOfflineV2.show();
 assert(win.GridVisionBaseOfflineV2.active());
 assert.equal(win.GV386.tipo,'mapa general (detalle pendiente)');
 assert.match(reportMessage,/detalle sectorizado pendiente/);
 assert(win.GV386.entidadesUnicas>0);
 console.log('OK: Vulcano mantiene mapa nacional si faltan sectores y respaldo detallado; informa el detalle pendiente.');
}
testCompactFallback().catch(e=>{console.error(e);process.exitCode=1;});
