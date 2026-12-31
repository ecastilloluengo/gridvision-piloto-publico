'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const src=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8').replace(/\r\n/g,'\n');
const app=src('app.js');
const nav=src('components/gridvision-nav/gridvision-nav.js');
const html=src('index.html');
const between=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert(i>=0&&j>i);return s.slice(i,j);};

function testStart(){
  const start=between(app,'function abrirUbicacionCompartidaDesdeURL()', '// ABRIR SENAPRED DESDE PORTAL');
  for(const [search,fit,set,pop] of [
    ['',1,0,0],['?lat=-40.5&lng=-73.1&zoom=15',0,1,1],
    ['?lat=100&lng=-73.1',1,0,0],['?falla=1&lat=-40.5&lng=-73.1',1,0,0],
    ['?lat=-40.5&lng=-73.1&exp=1',1,0,0]
  ]){
    const calls={fit:0,set:0,pop:0};
    const ctx={URLSearchParams,window:{location:{search}},alert(){},
      mapa:{fitBounds(){calls.fit++;},setView(){calls.set++;}},
      L:{circleMarker(){return {addTo(){return this;},bindPopup(){return this;},openPopup(){calls.pop++;}};}}};
    vm.runInNewContext(start,ctx);
    assert.deepEqual(calls,{fit,set,pop});
  }
  assert(app.indexOf('mapa.fitBounds([[-56.5')<app.indexOf('mapaSatelital.addTo(mapa)'));
  assert(!between(app,'async function iniciarGridVision()', 'function normalizarBusqueda').includes('mapa.fitBounds'));
  assert.equal((between(app,'function crearMapaSatelitalEsri()', 'const GOOGLE_BACKEND_BASE').match(/updateWhenIdle: true/g)||[]).length,2);
  assert(html.includes('app.js?v=gv-rendimiento-v1-20261223'));
  assert(html.includes('gridvision-nav.js?v=gv-nav-offline-incremental-v2-20261231'));
  console.log('OK: encuadre inicial único, enlaces y carga de mosaicos.');
}
function testLegacy(){
  const code=between(app,'function instalarUbicacionLegadaSiNecesaria()', 'L.control.zoom');
  for(const unified of [false,true]){
    let event, timer, adds=0;
    const window={setTimeout(fn){timer=fn;}};
    const document={readyState:'loading',addEventListener(name,fn,opts){assert.equal(name,'DOMContentLoaded');assert(opts.once);event=fn;}};
    vm.runInNewContext(code,{window,document,mapa:{addControl(){adds++;}},controlUbicacion:{}});
    assert.equal(adds,0);event();
    if(unified)window.GridVisionNavigationV1={};
    timer();assert.equal(adds,unified?0:1);
  }
  console.log('OK: un solo control GPS, con respaldo si no se instala el unificado.');
}

async function testLazy(){
  const features=Array.from({length:2857},(_,i)=>({properties:{nombre:'Activo '+i,categoria:'test'},geometry:{coordinates:[-73,-40]}}));
  let popups=0,registered=0,added=0; const layers=[];
  const ctx={fetch:async()=>({ok:true,json:async()=>({features})}),
    window:{GridVisionElectricHover:{register(){registered++;}}},mapa:{},
    L:{geoJSON(data,opts){for(const f of data.features){const layer={bindPopup(cb){this.cb=cb;},on(){}};layers.push(layer);opts.onEachFeature(f,layer);}}},
    capaParaCategoria(){return {addLayer(){added++;}};},
    crearPopup(props,coords){popups++;return {props,coords};},indiceBusqueda:[]};
  const fn=vm.runInNewContext(between(app,'async function cargarPuntos()', 'async function cargarLineas()')+'\ncargarPuntos',ctx);
  assert.equal(await fn(),2857);
  assert.equal(popups,0);assert.equal(registered,2857);assert.equal(added,2857);assert.equal(ctx.indiceBusqueda.length,2857);
  assert.equal(layers[150].cb().props.nombre,'Activo 150');assert.equal(popups,1);
  console.log('OK: 2.857 activos simulados; popups construidos solo al abrir.');
}
function element(counts){
  let text='',attrs={};
  return {get textContent(){return text;},set textContent(x){counts.dom++;text=x;},getAttribute(n){return attrs[n]??null;},setAttribute(n,v){counts.dom++;attrs[n]=v;}};
}
function testGPS(){
  const counts={markers:0,circles:0,moves:0,radius:0,popup:0,bind:0,pan:0,zoom:0,removed:0,watch:0,clear:0,dom:0};
  let center={lat:0,lon:0}, followCb, onceCb, lastWatch;
  const map={getMaxZoom:()=>19,getSize:()=>({x:100,y:100}),
    latLngToContainerPoint:p=>({x:50+(p.lon-center.lon)*1000,y:50+(p.lat-center.lat)*1000}),
    panTo(p){counts.pan++;center=p;},setView(p,z){counts.zoom++;assert.equal(z,17);center=p;},removeLayer(){counts.removed++;}};
  function layer(){return {addTo(){return this;},setLatLng(){counts.moves++;},setRadius(){counts.radius++;},bindPopup(){counts.bind++;},setPopupContent(){counts.popup++;}};}
  const L={latLng:(lat,lon)=>({lat,lon}),circleMarker(){counts.markers++;return layer();},circle(){counts.circles++;return layer();}};
  const navigator={onLine:true,geolocation:{watchPosition(cb,err,opts){assert.equal(opts.enableHighAccuracy,true);followCb=cb;lastWatch=++counts.watch;return lastWatch;},
    clearWatch(id){assert.equal(id,lastWatch);counts.clear++;},getCurrentPosition(cb){onceCb=cb;}}};
  const ctx={map,L,navigator,document:{},window:{},elements:Array.from({length:4},()=>element(counts))};
  const declarations=between(nav,'  const GPS_OPTS', '  const absolute');
  const methods=between(nav,'  function status(', '  function offlineStyle()');
  const gps=vm.runInNewContext(declarations+methods+'\n[statusEl,followBtn,locateBtn,offlineMenuBtn]=elements; ({toggleFollow,locateOnce,stopFollow})',ctx);
  const fix=(lat,longitude,accuracy)=>({coords:{latitude:lat,longitude,accuracy},timestamp:1});
  gps.toggleFollow();followCb(fix(-40,-73,10));const initial={...counts};
  for(let n=0;n<25;n++)followCb(fix(-40,-73,10));
  assert.deepEqual(counts,initial);
  followCb(fix(-40,-73,11));assert.equal(counts.radius,1);assert.equal(counts.pan,1);assert.equal(counts.popup,1);
  followCb(fix(-40,-72.999,11));assert.equal(counts.pan,1);
  followCb(fix(-40,-72.995,11));assert.equal(counts.pan,2);
  assert.equal(counts.markers,1);assert.equal(counts.circles,1);assert.equal(counts.bind,1);assert.equal(counts.zoom,0);
  const stale=followCb;gps.locateOnce();assert.equal(counts.clear,1);const before={...counts};stale(fix(-50,-70,5));assert.deepEqual(counts,before);
  navigator.onLine=false;onceCb(fix(-40,-73,6));assert.equal(counts.zoom,1);assert.match(ctx.elements[0].textContent,/sin internet/);
  gps.stopFollow();assert.equal(counts.removed,4);assert.equal(counts.watch,1);
  console.log('OK: GPS estacionario sin redibujos, movimiento, precisión, posición puntual, offline y cancelación.');
}
async function testOfflineCheck(){
  let pending=[],scans=0;
  const ctx={readyState:()=>new Promise(resolve=>{scans++;pending.push(resolve);}),
    navigator:{storage:{persisted:async()=>true}},window:{},storageEl:null,offlineMenuBtn:null,downloadBtn:null,
    setText(){},setAttr(){}};
  const check=vm.runInNewContext(
    'let preparing=false,stateSequence=0,stateCheck=null;'+between(nav,'  function refreshOfflineState()', '  async function gatherFiles')+
    '\n({refreshOfflineState,begin(){preparing=true;++stateSequence;},finish(){preparing=false;}})',ctx);
  const a=check.refreshOfflineState(),b=check.refreshOfflineState();assert.equal(a,b);assert.equal(scans,1);
  check.begin();await check.refreshOfflineState();assert.equal(scans,1);
  check.finish();const c=check.refreshOfflineState();assert.equal(scans,2);
  pending[1]({listo:true,missing:[],archivos:10});await c;
  pending[0]({listo:false,missing:['x'],archivos:10});await a;
  assert.equal(ctx.window.GVOfflineStorageState.listo,true);
  assert(nav.includes('if(event.persisted)'));
  console.log('OK: una sola verificación de caché por vez; no sustituye resultado nuevo por antiguo.');
}
(async()=>{testStart();testLegacy();await testLazy();testGPS();await testOfflineCheck();})().catch(e=>{console.error(e);process.exitCode=1;});
