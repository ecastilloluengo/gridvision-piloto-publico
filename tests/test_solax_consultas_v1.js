const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {crear}=require('../portal-solax-consultas-v1.js');
const solax=require('../portal-solax-alarmas-v1.js').GVSolaxAlarmas;
const now=Date.now();
const telemetria={inversores:[60,40,50].map(p=>({nivel:'ok',ultimo_dato:new Date(now).toISOString(),potencia_nominal_kw:p,potencia_ac:p*800}))};
const pending={...telemetria,alarmas:{verificadas:false}};
const good={...telemetria,alarmas:{verificadas:true,cantidad:0,muestra:[],muestra_completa:true,consulta_ms:now}};
function entorno(fetcher) {
 let reloj=0,seq=0,connected=true,consultas=0;
 const timers=new Map(),api=crear({fetcher:(url,o)=>{assert.match(url,/\/api\/solax\/lo-aguirre$/);consultas++;return fetcher(url,o);},
  base:'https://mock.invalid',online:()=>connected,validar:(_,d)=>solax.leer(d,now),reloj:()=>reloj,
  programar:(fn,ms)=>{const k=++seq;timers.set(k,{fn,t:reloj+ms});return k;},cancelar:k=>timers.delete(k),avisar:()=>{}});
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 async function advance(ms) {
   const end=reloj+ms;
   while(true){const next=[...timers.entries()].sort((a,b)=>a[1].t-b[1].t)[0];if(!next||next[1].t>end)break;
     reloj=next[1].t;timers.delete(next[0]);next[1].fn();await flush();}
   reloj=end;await flush();
 }
 return {api,advance,flush,consultas:()=>consultas,offline:()=>{connected=false;api.suspender();},online:()=>{connected=true;}};
}
const response=d=>({ok:true,json:async()=>d});
const id='lo-aguirre';
(async()=>{
 {
   let n=0;const e=entorno(async()=>response(++n===1?pending:good)),cards=[],alerts=[];
   e.api.suscribir(id,d=>cards.push(d));e.api.suscribir(id,d=>alerts.push(d));
   const a=e.api.solicitar(id),b=e.api.solicitar(id,{retorno:true});assert.strictEqual(a,b);
   assert.equal((await a).verificando,true);assert.equal(e.consultas(),1);assert.strictEqual(cards[0],alerts[0]);
   await e.advance(3000);await e.api.solicitar(id,{retorno:true});assert.equal(e.consultas(),1);
   await e.advance(2000);assert.equal(e.consultas(),2);assert.equal(cards[1].verificando,false);assert.equal(alerts[1].datos.alarmas.cantidad,0);
   await e.advance(59999);assert.equal(e.consultas(),2);await e.advance(1);assert.equal(e.consultas(),3);
   const ajena=await e.api.solicitar('techo');assert(ajena.error);assert.equal(e.consultas(),3);
 }
 {
   const e=entorno(async()=>response(pending)),v=[];e.api.suscribir(id,d=>v.push(d.verificando));
   await e.api.solicitar(id);await e.advance(50000);
   assert.deepEqual(v,[true,true,true,true,false]);assert.equal(e.consultas(),5);
   await e.advance(60000);assert.equal(e.consultas(),6);assert.equal(v.at(-1),false);
 }
 {
   let n=0;const e=entorno(async()=>++n===1?{ok:false,status:503}:response(good));
   const a=await e.api.solicitar(id);assert(a.error);assert.equal(a.verificando,false);
   await e.advance(5000);assert.equal(e.consultas(),2);
 }
 {
   let terminar;const e=entorno(()=>new Promise(resolve=>{terminar=resolve;})),v=[];
   e.api.suscribir(id,d=>v.push(d));const a=e.api.solicitar(id);await e.flush();e.offline();terminar(response(good));await a;
   assert.equal(v.length,0);await e.advance(60000);assert.equal(e.consultas(),1);
   e.online();const b=e.api.solicitar(id);await e.flush();terminar(response(pending));await b;assert.equal(v[0].verificando,true);
 }
 console.log('OK: consulta única de Lo Aguirre, reintento limitado, error, reconexión y rechazo de consulta a otras PFV');
})().catch(error=>{console.error(error);process.exitCode=1;});
// Ejecutar la lógica real de la banda Lo Aguirre sin notificaciones reales.
const strip={dataset:{},texto:{},boton:{},querySelector(k){return k==='.pfv-aviso-texto'?this.texto:this.boton;}};
const notificaciones=[];
const sandbox={URL,location:{hostname:'localhost',origin:'http://localhost',href:'http://localhost/portal.html'},
 window:{GVSolaxAlarmas:solax,addEventListener(){}},navigator:{onLine:true},
 document:{getElementById(){return strip;}},localStorage:{getItem(){return null;},setItem(){},removeItem(){}},console:{warn(){}},notificaciones};
const fuente=fs.readFileSync(path.join(__dirname,'../portal-alertas-pfv-v50-solax.js'),'utf8');
const real="  const css = document.createElement('style');\n  css.textContent =";
assert.equal(fuente.split(real).length,2);
vm.runInNewContext(fuente.replace(real,
 "  avisoPFV.recibir=(id,estado)=>notificaciones.push({id,estado});globalThis.t={procesarLoAguirre,estados};return;\n"+real),sandbox);
const proc=sandbox.t.procesarLoAguirre;
proc({datos:pending,verificando:true,error:null});assert.match(strip.texto.textContent,/Verificando estado de alarmas/);assert.equal(notificaciones.length,0);
proc({datos:good,verificando:false,error:null});assert.equal(strip.texto.textContent,'Sin avisos detectados');assert.equal(notificaciones.at(-1).estado.tipo,'normal');
const alarma={nombre:'Alarma de prueba',codigo:'TEST',equipo:'INV prueba',inicio:'2026-12-24T12:00:00'};
proc({datos:{...good,alarmas:{...good.alarmas,cantidad:1,muestra:[alarma]}},verificando:false,error:null});assert.match(strip.texto.textContent,/Alarma de prueba/);
proc({datos:pending,verificando:true,error:null});assert.match(strip.texto.textContent,/Última alerta NO verificada/);
proc({datos:pending,verificando:false,error:null});assert.match(strip.texto.textContent,/Estado de alarmas o telemetría sin verificar/);assert.equal(sandbox.t.estados[id].vigenteHasta,0);
console.log('OK: VERIFICANDO, confirmación normal, alarma real y SIN VERIFICAR sin falso cierre.');
