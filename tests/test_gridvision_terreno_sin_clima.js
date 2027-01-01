'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const src=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
async function test(file,apiName,selector,feature,panelId){
 let terreno=false,enabled=true,calls=0,pending=[];
 const fields=new Map();
 const element=id=>{if(!fields.has(id))fields.set(id,{hidden:true,value:'24',textContent:'',addEventListener(){}});return fields.get(id)};
 const window={GridVisionTerreno:{active:()=>terreno},GridVisionModoClima:{enabled:()=>enabled,
   fetch(){calls++;return new Promise((resolve,reject)=>pending.push({resolve,reject}));}}};
 const group={addTo(){return this},clearLayers(){}};
 const context={window,document:{body:{classList:{contains:()=>terreno}},getElementById:element},
  navigator:{onLine:true},L:{layerGroup:()=>group},AbortController,URLSearchParams,CustomEvent:function(){},console:{error(){}}};
 vm.runInNewContext(src(file),context);
 const api=window[apiName];api.inicializar({});
 // Click while in Terreno even when an older mode module claims enabled.
 terreno=true;await api[selector](feature);assert.equal(calls,0);assert(element(panelId).hidden);
 // Normal mode remains fully usable.
 terreno=false;const old=api[selector](feature);assert.equal(calls,1);assert(!element(panelId).hidden);
 // Enter Terreno while request runs. Delayed non-abort error cannot reopen.
 terreno=true;api.ocultar();pending.shift().reject(Error('late network error'));await old;
 assert(element(panelId).hidden);
 // Returning to normal mode restores climate; a new request is permitted.
 terreno=false;const fresh=api[selector](feature);assert.equal(calls,2);pending.shift().reject(Error('test normal error'));await fresh;
 assert(!element(panelId).hidden);
 enabled=false;await api[selector](feature);assert.equal(calls,2);assert(element(panelId).hidden);
}
(async()=>{
 await test('clima.js','GridVisionClima','seleccionarActivo',{properties:{nombre:'Prueba'},geometry:{type:'Point',coordinates:[-73,-40]}},'panel-clima');
 await test('clima-lineas.js','GridVisionClimaLineas','seleccionarLinea',{properties:{nombre:'Prueba'},geometry:{type:'LineString',coordinates:[[-73,-40],[-73.01,-40.01]]}},'panel-clima-linea');
 const t=src('components/gridvision-nav/gridvision-terreno-v1.js');
 const b=t.slice(t.indexOf("full=btn('Ficha eléctrica'"),t.indexOf('sheet.append'));
 assert(!b.includes('leave()'));assert(b.includes('openPopup'));assert(t.includes('setSuspended?.(false)'));
 console.log('OK: cero consultas meteorológicas en Terreno, error tardío no reabre panel, ficha eléctrica no sale de Terreno y clima se restaura al salir.');
})().catch(e=>{console.error(e);process.exitCode=1;});
