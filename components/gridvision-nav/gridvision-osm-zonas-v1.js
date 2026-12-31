/* GridVision OSM detail, from licensed downloadable Geofabrik data (ODbL).
 * Only explicit zone downloads; never prefetch the OSM public tile server.
 * The national reference map, GPS and all operational overlays stay untouched.
 */
(() => {
'use strict';
const ROOT=new URL('../../',document.currentScript.src);
const DIR=new URL('data/offline/osm-zonas-v1/',ROOT);
const MANIFEST=new URL('manifest.json',DIR).href;
const CACHE='gv-osm-detail-zones-v1';
const SCHEMA='gv-osm-zonas-v1';
const pointer=k=>new URL('__guardado_'+k+'.json',DIR).href;
const fileURL=r=>new URL(r.file,DIR).href;
const validRecord=r=>r&&/^celda_-?\d+_-?\d+_[a-f0-9]{16}\.bin$/.test(r.file)&&/^[a-f0-9]{64}$/.test(r.sha256)&&r.file.endsWith(r.sha256.slice(0,16)+'.bin')&&Number.isSafeInteger(r.bytes)&&r.bytes>0&&Array.isArray(r.bbox)&&r.bbox.length===4&&r.bbox.every(Number.isFinite);
const validManifest=m=>m?.schema===SCHEMA&&m.cells&&Array.isArray(m.zones)&&Object.keys(m.cells).every(k=>/^-?\d+_-?\d+$/.test(k)&&validRecord(m.cells[k]))&&m.zones.every(z=>typeof z.nombre==='string'&&Array.isArray(z.cells)&&z.cells.every(k=>Object.hasOwn(m.cells,k)));
const mb=n=>(n/1e6).toFixed(n<1e7?1:0)+' MB';
const overlap=(a,b)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
let manifest=null, loading=null, installed=null;
async function openCache(){return caches.open(CACHE);}
async function loadManifest(force=false){
  if(manifest&&!force)return manifest;
  if(loading)return loading;
  loading=(async()=>{
    const cache=await openCache();
    if(navigator.onLine)try{
      const r=await fetch(MANIFEST,{cache:'no-cache'});
      if(r.ok){const m=await r.clone().json();if(validManifest(m)){await cache.put(MANIFEST,r);return manifest=m;}}
    }catch(_){}
    const r=await cache.match(MANIFEST);
    if(r?.ok){const m=await r.json();if(validManifest(m))return manifest=m;}
    throw Error('Catálogo aún no disponible. Conecta internet cuando esté publicado.');
  })().finally(()=>{loading=null;});
  return loading;
}
async function getPointer(cache,key){
  try{
    const r=await cache.match(pointer(key));if(!r?.ok)return null;
    const p=await r.json();if(!validRecord(p))return null;
    const bin=await cache.match(fileURL(p));
    return bin?.ok&&bin.headers.get('x-gv-sha256')===p.sha256?p:null;
  }catch(_){return null;}
}
async function saveCell(cache,key,record,snapshot){
  const before=await getPointer(cache,key);
  if(before?.sha256===record.sha256)return false;
  let fetched=false;
  let stored=await cache.match(fileURL(record));
  if(!stored?.ok||stored.headers.get('x-gv-sha256')!==record.sha256){
    const response=await fetch(fileURL(record),{cache:'no-store'});
    if(!response.ok)throw Error('HTTP '+response.status);
    const bytes=await response.arrayBuffer();
    if(bytes.byteLength!==record.bytes)throw Error('Mapa incompleto');
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    if(sha!==record.sha256)throw Error('Integridad del mapa no coincide');
    await cache.put(fileURL(record),new Response(bytes,{headers:{'Content-Type':'application/octet-stream','X-GV-SHA256':sha}}));
    fetched=true;
  }
  await cache.put(pointer(key),new Response(JSON.stringify({...record,snapshot}),{headers:{'Content-Type':'application/json'}}));
  // Retain old version until the new file and pointer are both verified.
  if(before&&before.file!==record.file)await cache.delete(fileURL(before)).catch(()=>{});
  return fetched;
}
function el(tag,text,cls){
  const node=document.createElement(tag);if(text!=null)node.textContent=text;if(cls)node.className=cls;return node;
}
function button(text,fn,cls){
  const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;
}
function install(map,baseBtn,report){
  if(installed||!map)return;
  let dialog=null,detailStatus=null,rows=null,cancel=null,busy=false,stopped=false,timer=null,seq=0,renderGroup=null;
  const loaded=new Map(),pane='gv-osm-detail',labelPane='gv-osm-label';
  for(const [name,z] of [[pane,247],[labelPane,268]]){
    const p=map.getPane(name)||map.createPane(name);p.style.zIndex=z;p.style.pointerEvents='none';
  }
  const renderer=L.canvas({pane,padding:.2});
  const credit='© OpenStreetMap contributors (ODbL)';
  let credited=false;
  const reportDialog=(s,k='normal')=>{if(detailStatus){detailStatus.textContent=s;detailStatus.dataset.kind=k;}};
  function statusRow(z,count,available){
    const node=el('div',null,'gv-osm-zone');
    const title=el('strong',z.nombre);const summary=el('div',mb(z.bytes||0)+' · '+count+'/'+z.cells.length+' archivos guardados');
    const action=button(count===z.cells.length?'✓ Verificar':'Descargar / completar',()=>void download(z),'gv-osm-zone-button');
    if(available>count)summary.textContent+=' · versión anterior disponible';
    if(!navigator.onLine&&count!==z.cells.length)action.disabled=true;
    if(busy)action.disabled=true;
    node.append(title,summary,action);
    return node;
  }
  async function showRows(force=true){
    const m=await loadManifest(force);
    if(!rows)return;
    const cache=await openCache(), keys=new Set((await cache.keys()).map(r=>r.url));
    rows.replaceChildren();
    if(!m.zones.length){reportDialog('Cartografía detallada en preparación. El mapa general sigue disponible.','warning');return;}
    const current=new Set(),previous=new Set();
    // The cached file path identifies its exact revision; the pointer ensures availability.
    for(const [k,r] of Object.entries(m.cells)){
      if(keys.has(pointer(k)))previous.add(k);
      if(keys.has(pointer(k))&&keys.has(fileURL(r)))current.add(k);
    }
    for(const group of ['Pecket','Ciudades']){
      rows.append(el('h3',group==='Pecket'?'Zonas de operación Pecket':'Ciudades principales'));
      for(const z of m.zones.filter(x=>x.grupo===group)){
        rows.append(statusRow(z,z.cells.filter(k=>current.has(k)).length,z.cells.filter(k=>previous.has(k)).length));
      }
    }
    rows.append(el('p','Cartografía OSM de referencia · datos '+(m.snapshot||'sin fecha declarada')+' · no incluye datos en vivo.'));
  }
  async function download(z){
    if(busy)return;
    busy=true;stopped=false;if(cancel)cancel.hidden=false;
    try{
      const m=await loadManifest(), cache=await openCache();
      let needed=0,done=0,saved=0;
      for(const k of z.cells){const p=await getPointer(cache,k);if(p?.sha256!==m.cells[k].sha256)needed+=m.cells[k].bytes;}
      if(!needed){reportDialog('Zona completa y verificada · 0 archivos por descargar.','ok');return;}
      if(!navigator.onLine)throw Error('Conecta internet para completar esta zona.');
      const estimate=await navigator.storage?.estimate?.();
      if(estimate?.quota&&estimate.usage!=null&&estimate.quota-estimate.usage<needed*1.15)throw Error('No hay espacio suficiente. Se conservan los mapas anteriores.');
      if(!window.confirm('Descargar '+mb(needed)+' de '+z.nombre+'? Solo se guardarán los archivos nuevos o pendientes.')){reportDialog('Descarga no iniciada.');return;}
      for(const k of z.cells){
        if(stopped)break;
        const changed=await (navigator.locks?.request ? navigator.locks.request('gv-osm-cell:'+k,()=>saveCell(cache,k,m.cells[k],m.snapshot)) : saveCell(cache,k,m.cells[k],m.snapshot));
        if(changed)saved++;
        done++;reportDialog(z.nombre+' · '+done+'/'+z.cells.length+' · '+saved+' descargados');
      }
      if(stopped)reportDialog('Preparación detenida. Los archivos guardados se conservan.','warning');
      else{
        reportDialog(z.nombre+' · lista sin internet · '+saved+' archivos descargados.','ok');
        try{await navigator.storage?.persist?.();}catch(_){}
      }
    }catch(e){reportDialog('No se completó: '+String(e.message||e)+' · lo guardado se conserva.','warning');}
    finally{busy=false;if(cancel)cancel.hidden=true;void showRows(false).catch(()=>{});queueRender();}
  }
  async function open(){
    if(!dialog){
      dialog=el('dialog',null,'gv-nav-dialog gv-osm-dialog');
      const head=el('div',null,'gv-nav-dialog-head');head.append(el('h2','Mapas detallados offline'),button('×',()=>dialog.close(),'gv-nav-dialog-close'));
      detailStatus=el('div','Comprobando zonas guardadas…','gv-nav-status');detailStatus.setAttribute('role','status');
      cancel=button('Detener descarga',()=>{stopped=true;});cancel.hidden=true;
      const preview=button('Mostrar mapa offline en esta vista',async()=>{
        await window.GridVisionBaseOfflineV2?.show?.();queueRender();dialog.close();
      });
      rows=el('div',null,'gv-osm-zones');
      const info=el('p','Selecciona las zonas de interés. El mapa general de Chile y los activos siguen disponibles fuera de las áreas detalladas.');
      const link=el('a','© OpenStreetMap contributors');link.href='https://www.openstreetmap.org/copyright';link.target='_blank';link.rel='noopener';link.style.color='#b6e5f7';
      dialog.append(head,info,detailStatus,cancel,preview,rows,link);document.body.append(dialog);
    }
    if(!dialog.open)dialog.showModal();
    reportDialog('Comprobando zonas guardadas…');
    try{await showRows();if(manifest?.zones?.length)reportDialog('Selecciona una zona. Los archivos existentes no se vuelven a descargar.','ok');}
    catch(e){reportDialog(String(e.message||e),'warning');}
  }
  function clear(){
    if(renderGroup){map.removeLayer(renderGroup);renderGroup=null;}
    if(credited){map.attributionControl?.removeAttribution(credit);credited=false;}
  }
  function featureBBox(row){
    if(row._bounds)return row._bounds;
    let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;
    const walk=x=>{if(typeof x[0]==='number'){a=Math.min(a,x[0]);b=Math.min(b,x[1]);c=Math.max(c,x[0]);d=Math.max(d,x[1]);}else for(const child of x)walk(child);};
    walk(row[4]);return row._bounds=[a,b,c,d];
  }
  const style=(k,z,sub)=>{
    if(k==='urban')return {color:'#dbdad5',weight:0,fillColor:'#e0dfdc',fillOpacity:.70};
    if(k==='green')return {color:'#b6d59d',weight:.5,fillColor:'#cce4b5',fillOpacity:.90};
    if(k==='water')return {color:'#8cb9d0',weight:.5,fillColor:'#a9d3e4',fillOpacity:1};
    if(k==='civic')return {color:'#cbbda4',weight:.6,fillColor:'#ece5cc',fillOpacity:.85};
    if(k==='building')return {color:'#c1b4ab',weight:.6,fillColor:'#d8cdc6',fillOpacity:.92};
    if(k==='river')return {color:'#80bad5',weight:z>=16?2:1.1,opacity:1};
    if(k==='rail')return {color:'#888',weight:1,dashArray:'5 4',opacity:.8};
    const major=k==='major',high=/^(motorway|trunk|primary)/.test(sub);
    return {color:major?(high?'#f2cf86':'#fff0b8'):'#fff',weight:major?(z>=16?5:3.2):(z>=16?2.6:1.4),opacity:1};
  };
  async function readCell(cache,key){
    const p=await getPointer(cache,key);if(!p)return [];
    if(loaded.has(p.file)){const v=loaded.get(p.file);loaded.delete(p.file);loaded.set(p.file,v);return v;}
    const r=await cache.match(fileURL(p));if(!r)return [];
    const data=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
    if(data.schema!==SCHEMA||!Array.isArray(data.features))throw Error('Mapa local inválido');
    loaded.set(p.file,data.features);
    while(loaded.size>8)loaded.delete(loaded.keys().next().value);
    return data.features;
  }
  async function render(){
    const gen=++seq;
    if((navigator.onLine&&!map.getContainer().classList.contains('gv-base-v2-active'))||map.getZoom()<13){clear();return;}
    try{
      const m=await loadManifest();const b=map.getBounds().pad(.06),v=[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()],z=map.getZoom();
      const keys=Object.keys(m.cells).filter(k=>overlap(m.cells[k].bbox,v));
      if(!keys.length||keys.length>32){clear();return;}
      const cache=await openCache(),features=[];
      for(const key of keys){
        if(gen!==seq)return;
        const rows=await readCell(cache,key);
        if(gen!==seq)return;
        for(const r of rows){
          if((r[0]==='building'&&z<16)||(r[0]==='road'&&z<14)||!overlap(featureBBox(r),v))continue;
          features.push(r);
        }
      }
      if(gen!==seq)return;
      clear();if(!features.length)return;
      const group=L.layerGroup(), labels=L.layerGroup();
      const order=['urban','green','water','civic','building','river','rail','road','major'];
      const limit=18000;
      // Prevent excessive vertex rendering at low zoom on mobile. Roads/water
      // get priority over buildings; the latter appear when zooming closer.
      const selected=features.length>limit?features.filter(r=>r[0]!=='building').concat(features.filter(r=>r[0]==='building').slice(0,Math.max(0,limit-features.filter(r=>r[0]!=='building').length))):features;
      for(const kind of order){
        const fs=selected.filter(r=>r[0]===kind).map(r=>({type:'Feature',properties:{sub:r[2]},geometry:{type:r[3],coordinates:r[4]}}));
        if(!fs.length)continue;
        if(kind==='road'||kind==='major')L.geoJSON({type:'FeatureCollection',features:fs},{pane,renderer,interactive:false,style:f=>({...style(kind,z,f.properties.sub),color:'#c0bbb2',weight:style(kind,z,f.properties.sub).weight+1.2})}).addTo(group);
        L.geoJSON({type:'FeatureCollection',features:fs},{pane,renderer,interactive:false,style:f=>style(kind,z,f.properties.sub)}).addTo(group);
      }
      const used=new Set(),names=new Set();let n=0;
      const sorted=selected.filter(r=>r[1]&&(r[0]==='place'||r[0]==='major'||(z>=16&&r[0]==='road'))).sort((a,b)=>({'place':0,'major':1,'road':2}[a[0]]-{'place':0,'major':1,'road':2}[b[0]]));
      for(const r of sorted){
        const bbox=featureBBox(r),ll=L.latLng((bbox[1]+bbox[3])/2,(bbox[0]+bbox[2])/2);
        if(!b.contains(ll)||names.has(r[1]))continue;
        const xy=map.latLngToContainerPoint(ll),cell=Math.floor(xy.x/95)+':'+Math.floor(xy.y/34);
        if(used.has(cell))continue;used.add(cell);names.add(r[1]);
        const span=el('span',r[1],'gv-osm-label-text'+(r[0]==='place'?' place':''));
        L.marker(ll,{pane:labelPane,interactive:false,keyboard:false,icon:L.divIcon({className:'gv-osm-label',html:span,iconSize:[0,0],iconAnchor:[0,0]})}).addTo(labels);
        if(++n>=85)break;
      }
      group.addLayer(labels);group.addTo(map);renderGroup=group;
      map.attributionControl?.addAttribution(credit);credited=true;
    }catch(e){if(gen===seq){clear();console.warn('GridVision cartografía OSM offline:',e);}}
  }
  function queueRender(){clearTimeout(timer);timer=setTimeout(()=>void render(),160);}
  map.on('moveend zoomend',queueRender);
  window.addEventListener('offline',queueRender);
  window.addEventListener('online',queueRender);
  baseBtn?.addEventListener('click',queueRender);
  new MutationObserver(queueRender).observe(map.getContainer(),{attributes:true,attributeFilter:['class']});
  installed={open,render:queueRender};
  window.GVOSMDetail.open=open;
  if(!navigator.onLine)queueRender();
}
window.GVOSMDetail={install,open:()=>installed?.open(),_test:{validManifest,validRecord,overlap,saveCell,getPointer,loadManifest}};
})();
