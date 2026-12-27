const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../portal-alertas-pfv-v50-solax.js'),'utf8');
const anchor = "  const css = document.createElement('style');\n  css.textContent =";
assert.equal(source.split(anchor).length,2);
const isolated = source.replace(anchor,"  globalThis.api={instalarActivacionAudio,intentarHabilitarAudio,emitirTresPitidos,estados};return;\n"+anchor);

function setup(coarse=true, automatico=false) {
  let gesture=false, calls=0, ctx, beeps=0;
  const events={}, windowEvents={}, classes=new Set();
  const boton={textContent:'',classList:{toggle(k,v){v?classes.add(k):classes.delete(k);}},setAttribute(){}};
  class Audio {
    constructor(){this.state='suspended';this.currentTime=0;this.destination={};ctx=this;}
    addEventListener(name,fn){this.changed=fn;}
    resume(){calls++; if(gesture||automatico){this.state='running';this.changed();return Promise.resolve();} return new Promise(()=>{});}
    suspendTest(){this.state='suspended';this.changed();}
    createOscillator(){return {frequency:{},connect(){},start(){beeps++;},stop(){}};}
    createGain(){return {gain:{exponentialRampToValueAtTime(){}},connect(){}};}
  }
  const sandbox={URL,location:{hostname:'localhost',origin:'http://localhost',href:'http://localhost/portal.html'},
    window:{AudioContext:Audio,matchMedia:()=>({matches:coarse}),addEventListener:(k,f)=>windowEvents[k]=f},
    document:{getElementById:k=>k==='pfv-activar-audio'?boton:null,addEventListener:(k,f)=>events[k]=f,hidden:false},
    navigator:{onLine:true},localStorage:{getItem(){return null}},console};
  vm.runInNewContext(isolated,sandbox);
  sandbox.api.instalarActivacionAudio();
  function dispatch(type,options={}) {
    gesture=options.isTrusted!==false;
    try {events[type]({type,isTrusted:gesture,pointerType:'touch',target:{closest:()=>false},...options});}
    finally {gesture=false;}
  }
  return {dispatch,events,windowEvents,classes,boton,get calls(){return calls},get beeps(){return beeps},
    suspend:()=>ctx.suspendTest(),testTone:()=>sandbox.api.emitirTresPitidos()};
}
let s=setup();
assert.match(s.boton.textContent,/Sonido pendiente/);
assert.equal(s.calls,1);
s.dispatch('pointerup',{isTrusted:false});
assert.equal(s.calls,1,'No desbloquear con eventos artificiales');
s.dispatch('pointerup');
assert.ok(s.classes.has('activado'),'Pointer táctil desbloquea audio');
s.testTone();assert.equal(s.beeps,3);
s.dispatch('touchend');assert.equal(s.calls,2,'No reintentar si ya está habilitado');
s.suspend();assert.ok(s.classes.has('pendiente'));
s.dispatch('touchend');assert.ok(s.classes.has('activado'),'Touchend recupera audio suspendido');
s.suspend();const prev=s.calls;s.windowEvents.focus();assert.equal(s.calls,prev+1,'El primer intento bloqueado no impide volver a solicitar audio automáticamente al regresar');
s=setup();s.dispatch('touchend');assert.ok(s.classes.has('activado'),'Touchend como primer gesto');
s=setup(false);assert.match(s.boton.textContent,/Sonido pendiente/);
s.dispatch('pointerup',{pointerType:'mouse'});assert.equal(s.calls,1);
s.dispatch('click');assert.ok(s.classes.has('activado'),'Clic de escritorio intacto');
s=setup(false);s.dispatch('keydown');assert.ok(s.classes.has('activado'),'Teclado intacto');
s=setup(true,true);assert.ok(s.classes.has('activado'),'Navegador que permite autoplay: habilitado al entrar, sin gesto');
s.suspend();s.windowEvents.focus();assert.ok(s.classes.has('activado'),'Recuperación automática si navegador permite audio');
assert.ok(source.includes('font-size:10px;padding:5px 7px'),'Recuperar tamaño compacto original');
console.log('Audio: autoplay permitido, bloqueo realista, toque, recuperación, 3 pitidos, teclado y clic; OK.');
