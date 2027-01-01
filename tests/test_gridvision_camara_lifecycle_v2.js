'use strict';
// Regression: actual browser module under synthetic DOM, GPS and delayed JPEG.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'../components/gridvision-nav/gridvision-camara-v1.js'),'utf8');
const wait=()=>new Promise(resolve=>setImmediate(resolve));
async function harness(){
  let gpsCallback, jpeg, stopped=0, clock=Date.now(), approve=false;
  const records=[], timers=new Map(); let nextTimer=1;
  class FakeDate extends Date{constructor(...a){super(...(a.length?a:[clock]));}static now(){return clock;}}
  class Tag {
    constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.events={};this.attributes={};this.hidden=false;this.disabled=false;this.checked=false;this.value='';this.textContent='';this.classList={toggle:()=>{}};this.videoWidth=640;this.videoHeight=480;}
    append(...a){this.children.push(...a)} replaceChildren(...a){this.children=a}
    addEventListener(k,fn){(this.events[k]??=[]).push(fn)}
    fire(k,extra={}){for(const fn of this.events[k]||[])fn({target:this,...extra})}
    setAttribute(k,v){this.attributes[k]=v} removeAttribute(k){delete this.attributes[k];if(k==='src')this.src=''}
    showModal(){this.open=true} close(){this.open=false;this.fire('close')}
    play(){return Promise.resolve()} click(){if(!this.disabled)this.fire('click')}
    getContext(){return {drawImage:()=>{}}}
    toBlob(cb){jpeg=cb}
  }
  const document=new Tag('document');document.body=new Tag('body');document.createElement=t=>new Tag(t);
  class FakeImage{set src(v){this.naturalWidth=640;this.naturalHeight=480;queueMicrotask(()=>this.onload?.());}}
  const db={transaction(_name,mode){
    const tx={objectStore(){return{
      add(record){const req={result:record.id};records.push(record);queueMicrotask(()=>tx.oncomplete?.());return req;},
      getAll(){const req={result:records.slice()};queueMicrotask(()=>tx.oncomplete?.());return req;}
    }}};return tx;
  }};
  const geo={watchPosition(cb){gpsCallback=cb;return 1;},clearWatch(){}};
  const win={document,GridVisionTerreno:{active:()=>true},addEventListener(){},removeEventListener(){},
    indexedDB:{open(){const req={result:db};queueMicrotask(()=>req.onsuccess?.());return req;}},confirm(){return approve;}};
  const navigator={geolocation:geo,mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){stopped++;}}]})},storage:{persist:async()=>true}};
  const feature={type:'Feature',properties:{id:'A',nombre:'Línea prueba 66 kV',categoria:'Línea de transmisión',subcategoria:'66 kV'},geometry:{type:'LineString',coordinates:[[-73.02,-39.995],[-72.98,-39.995]]}};
  const ctx={window:win,document,navigator,indiceBusqueda:[{feature}],URL,Blob,Image:FakeImage,Date:FakeDate,console,
    setTimeout(fn,ms){const id=nextTimer++;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}};
  vm.runInNewContext(script,ctx);win.GridVisionCamara.open();
  function all(n=document.body){return [n,...n.children.flatMap(ch=>all(ch))]}
  const byText=t=>{const n=all().find(x=>x.textContent===t);assert(n,'No existe control: '+t);return n;};
  const byId=id=>{const n=all().find(x=>x.id===id);assert(n,'No existe ID: '+id);return n;};
  const byClass=cls=>{const n=all().find(x=>(x.className||'').split(' ').includes(cls));assert(n,'No existe clase: '+cls);return n;};
  function render(){for(const [id,t] of [...timers])if(t.ms<2000){timers.delete(id);t.fn();}}
  async function start(){byText('Activar cámara + GPS').click();await wait();gpsCallback({coords:{latitude:-40,longitude:-73,accuracy:8},timestamp:clock});render();await wait();}
  function hide(){document.hidden=true;document.fire('visibilitychange');document.hidden=false;document.fire('visibilitychange');}
  function finish(){assert(jpeg,'JPEG callback pending');const cb=jpeg;jpeg=null;cb(new Blob(['test photo'],{type:'image/jpeg'}));}
  function pickLine(){byClass('gv-cam-candidate').click();}
  function confirmLine(){const c=byId('gv-cam-confirm');c.checked=true;c.fire('change');}
  const save=()=>byText('Guardar observación privada'),hint=()=>byId('gv-cam-save-hint').textContent;
  return {document,win,all,byText,byId,byClass,start,hide,finish,pickLine,confirmLine,save,hint,records,stopped:()=>stopped,approval:x=>approve=x,advance:ms=>clock+=ms};
}
(async()=>{
  let h=await harness();await h.start();h.pickLine();h.byText('Tomar foto').click();
  assert.match(h.hint(),/Preparando foto/);assert(h.save().disabled);
  assert(h.stopped()>0,'stream stopped immediately after drawing');
  h.hide();h.finish();await wait();assert.equal(h.byText('Foto capturada en este dispositivo.').hidden,false);
  assert.match(h.hint(),/marcar la confirmación/);h.confirmLine();assert(!h.save().disabled);
  h.hide();assert(!h.save().disabled);h.byText('×').click();h.win.GridVisionCamara.open();assert(!h.save().disabled);
  h.byText('Nueva foto').click();assert(!h.save().disabled,'declined retake preserves draft');
  h.save().click();await wait();await wait();assert.equal(h.records.length,1);assert.equal(h.records[0].line.id,'A');assert.equal(h.records[0].observation.lat,-40);assert(h.records[0].photo.size);
  assert(h.all().some(n=>n.textContent.startsWith('Guardado: Línea prueba')));h.byText('×').click();h.win.GridVisionCamara.open();h.byText('Mis registros').click();await wait();assert(h.all().some(n=>n.textContent==='1 observación guardada en este dispositivo.'));
  h=await harness();await h.start();h.pickLine();const file=h.byId('gv-cam-file');file.click();h.hide();h.advance(120000);file.files=[new Blob(['native photo'],{type:'image/jpeg'})];file.fire('change');await wait();h.hide();h.finish();await wait();h.confirmLine();assert(!h.save().disabled);h.save().click();await wait();await wait();assert.equal(h.records.length,1);assert.match(h.records[0].photoSource,/apertura del selector/);assert.equal(h.records[0].observation.lat,-40);
  h=await harness();await h.start();h.byText('Tomar foto').click();h.finish();await wait();h.pickLine();h.confirmLine();h.approval(true);h.byText('Nueva foto').click();assert(h.save().disabled);assert.match(h.hint(),/tomar o elegir una foto/);assert.match(h.byClass('gv-cam-chosen').textContent,/Línea prueba/);
  console.log('OK: JPEG pendiente sobrevive pausa; aviso junto a Guardar; foto terminada sobrevive pausa y cierre; retake confirma; selector nativo conserva GPS de apertura etiquetado y permite guardar; registro reaparece.');
})().catch(e=>{console.error(e);process.exitCode=1;});
