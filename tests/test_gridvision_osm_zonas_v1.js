'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{webcrypto,createHash}=require('node:crypto'),{gzipSync}=require('node:zlib');
const root='https://example.test/gridvision/', dir=root+'data/offline/osm-zonas-v1/', key='-1450_-810';
const source=fs.readFileSync(path.join(__dirname,'../components/gridvision-nav/gridvision-osm-zonas-v1.js'),'utf8');
function sample(name){
 const rows=[['major',name,'primary','LineString',[[-72.49,-40.49],[-72.46,-40.46]]],['building','', '', 'Polygon',[[[-72.48,-40.48],[-72.47,-40.48],[-72.47,-40.47],[-72.48,-40.48]]]],['place','Ciudad','town','Point',[-72.47,-40.47]]];
 const bytes=gzipSync(Buffer.from(JSON.stringify({schema:'gv-osm-zonas-v1',features:rows})));
 const sha256=createHash('sha256').update(bytes).digest('hex');
 return {bytes,record:{file:'celda_'+key+'_'+sha256.slice(0,16)+'.bin',bytes:bytes.length,sha256,bbox:[-72.5,-40.5,-72.45,-40.45],features:rows.length}};
}
const v1=sample('Calle original'),v2=sample('Calle actualizada');
const entries=new Map(),stats={fetch:0,geo:0,labels:0},events={},remote=new Map();
const cache={match:async k=>entries.get(k)?.clone(),put:async(k,r)=>entries.set(k,r.clone()),delete:async k=>entries.delete(k),keys:async()=>Array.from(entries.keys(),url=>({url}))};
let online=true,fail=false;
const navigator={get onLine(){return online;},storage:{}};
function makeManifest(record){return {schema:'gv-osm-zonas-v1',snapshot:'2026-12-30',cells:{[key]:record},zones:[{nombre:'Osorno',grupo:'Ciudades',cells:[key],bytes:record.bytes}]};}
remote.set(dir+'manifest.json',JSON.stringify(makeManifest(v1.record)));remote.set(dir+v1.record.file,v1.bytes);remote.set(dir+v2.record.file,v2.bytes);
const win={addEventListener:(name,fn)=>events[name]=fn};
const bounds={pad(){return this;},getWest:()=>-72.51,getEast:()=>-72.44,getSouth:()=>-40.51,getNorth:()=>-40.44,contains:()=>true};
const map={getPane:()=>({style:{}}),getContainer:()=>({classList:{contains:()=>false}}),getZoom:()=>17,getBounds:()=>bounds,on(){},removeLayer(){},latLngToContainerPoint:()=>({x:1,y:1}),attributionControl:{addAttribution(){},removeAttribution(){}}};
const layer=()=>({addTo(){return this;},addLayer(){},clearLayers(){}});
const L={canvas:()=>({}),geoJSON:(data)=>{stats.geo+=data.features.length;return layer();},layerGroup:layer,latLng:(lat,lng)=>({lat,lng}),marker:()=>{stats.labels++;return layer();},divIcon:()=>({})};
const context={window:win,document:{currentScript:{src:root+'components/gridvision-nav/gridvision-osm-zonas-v1.js'},createElement:()=>({})},URL,Response,crypto:webcrypto,navigator,caches:{open:async()=>cache},
 fetch:async u=>{stats.fetch++;if(!online||fail)throw Error('sin red');return remote.has(u)?new Response(remote.get(u)):new Response('',{status:404});},L,DecompressionStream,console,MutationObserver:class{observe(){}},setTimeout,clearTimeout};
vm.runInNewContext(source,context);
const api=win.GVOSMDetail._test;
(async()=>{
 const m=await api.loadManifest();assert(api.validManifest(m));
 assert(await api.saveCell(cache,key,v1.record,'2026-12-30'));
 const calls=stats.fetch;
 assert(!(await api.saveCell(cache,key,v1.record,'2026-12-30')));assert.equal(stats.fetch,calls);
 fail=true;
 await assert.rejects(api.saveCell(cache,key,v2.record,'nuevo'));
 assert.equal((await api.getPointer(cache,key)).sha256,v1.record.sha256);
 fail=false;assert(await api.saveCell(cache,key,v2.record,'nuevo'));
 assert.equal((await api.getPointer(cache,key)).sha256,v2.record.sha256);
 assert(!entries.has(dir+v1.record.file));
 // A manifest may be newer than a retained usable file; render from saved pointer.
 online=false;
 const oldCalls=stats.fetch;
 win.GVOSMDetail.install(map,null,()=>{});
 await new Promise(r=>setTimeout(r,500));
 assert(stats.geo>0,'render de cartografía guardada');assert(stats.labels>0);
 assert.equal(stats.fetch,oldCalls);
 for(const page of ['index.html','gridvision-fire.html','gridvision-vulcano.html']){
  const html=fs.readFileSync(path.join(__dirname,'..',page),'utf8');
  assert(html.includes('gridvision-osm-zonas-v1.js'));assert(html.includes('gridvision-osm-zonas-v1.css'));
 }
 console.log('OK: descarga válida, 0 descargas repetidas, actualización atómica, respaldo previo conservado y render offline real de módulo común.');
})().catch(e=>{console.error(e);process.exitCode=1;});
