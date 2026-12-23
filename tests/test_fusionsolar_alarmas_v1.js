const assert = require('assert');
const fusion = require('../portal-fusion-alarmas-v1.js');
const ahora = Date.now();
const base = {estado:'SIN COMUNICACION', actualizado_en:new Date(ahora-2000).toISOString(), edad_dato_segundos:2};
const alarma = {firma:'test',nombre:'Network Connection Error', equipo:'Dongle-prueba', nivel:'2', severidad:'Mayor'};
const consulta = {verificadas:true, cantidad:1, activas:[alarma], consulta_ms:ahora-1000, edad_segundos:1, ventana_dias:30, vigencia_segundos:2100};
let c = fusion.condicion({...base,alarmas:consulta}, ahora);
assert(c.texto.includes('Sin comunicación'));
assert(c.texto.includes('Error de conexión de red'));
assert(c.texto.includes('Mayor'));
assert(c.texto.includes('Dongle-prueba'));
assert(!c.texto.includes('falla de inversor'));
assert.equal(fusion.leer({...base,alarmas:{...consulta,verificadas:false}}, ahora),null);
assert.equal(fusion.leer({...base,alarmas:{...consulta,cantidad:0}}, ahora),null);
assert.equal(fusion.leer({...base,alarmas:{...consulta,consulta_ms:ahora-2100000}}, ahora),null);
assert.equal(fusion.condicion({...base,alarmas:{...consulta,verificadas:false}}, ahora).firma,'fusion-comunicacion');
assert.equal(fusion.condicion({...base,datos_desactualizados:true,alarmas:consulta}, ahora).firma,'fusion-real:["test"]');
assert.equal(fusion.condicion({...base,datos_desactualizados:true}, ahora),null);
assert.equal(fusion.condicion({...base,estado:'OK',alarmas:{...consulta,cantidad:0,activas:[]}}, ahora),null);
assert(!fusion.aplica('lo-aguirre') && !fusion.aplica('santa-berta'));
console.log('OK: alarmas FusionSolar, independencia de telemetría y vigencia.');

// Ejecutar funciones reales del controlador sin arrancar consultas ni audio.
const fs = require('fs'), vm = require('vm'), path = require('path');
const fuente = filename => fs.readFileSync(path.join(__dirname,'..',filename),'utf8').replace(/\r\n/g, '\n');
const anchor = "  const css = document.createElement('style');\n  css.textContent =";
const source = fuente('portal-alertas-pfv-v49.js');
assert.equal(source.split(anchor).length,2);
class FakeDate extends Date { static now(){return ahora;} }
const strip={dataset:{},texto:{},boton:{},querySelector(k){return k==='.pfv-aviso-texto'?this.texto:this.boton;}};
const sandbox={URL,location:{hostname:'localhost',origin:'http://localhost',href:'http://localhost/portal.html'},
  window:{addEventListener(){},GVFusionAlarmas:fusion},Date:FakeDate,navigator:{onLine:true},
  document:{getElementById(){return strip;}},localStorage:{getItem(){return null;},removeItem(){},setItem(){}},console};
vm.runInNewContext(source.replace(anchor,"  globalThis.testAPI={evaluar,vigenciaAlarma,clasificar:avisoPFV.clasificar,actualizarCondicion,estados,pintar};return;\n"+anchor),sandbox);
const t=sandbox.testAPI;
const datos = {...base,alarmas:consulta,inversores:[]};
assert.equal(t.clasificar('paidahuen',datos,ahora).tipo,'aviso');
assert(t.evaluar('paidahuen',datos).texto.includes('Dongle-prueba'));
const e=t.estados.paidahuen;
e.datoRecibido=true;e.vigenteHasta=t.vigenciaAlarma('paidahuen',datos,ahora);e.alarmaFusionHasta=e.vigenteHasta;
t.actualizarCondicion('paidahuen',t.evaluar('paidahuen',datos));
assert.equal(strip.dataset.nivel,'aviso');
assert(strip.texto.textContent.includes('Error de conexión de red'));
e.alarmaFusionHasta=0;t.pintar('paidahuen');
assert(strip.texto.textContent.includes('NO verificada'));

// El camino de restauración real no reinyecta los 139,14 kW ni en el temporizador nocturno.
const meteo = fuente('portal-meteo-v45.js');
function extraer(nombre) {
  const start=meteo.indexOf('    function '+nombre+'(');
  assert(start>=0);
  const end=meteo.indexOf('\n    }',start);
  assert(end>=0);
  return meteo.slice(start,end+6);
}
const campos={};
for(const k of ['power','energy','inverters','status','update']){
  const label={};
  campos[k]={textContent:'',dataset:{},classList:{remove(){},add(){}},parentElement:{querySelector(){return label;}}};
}
const respaldo={fuente:new Date(ahora-86400000).toISOString(),guardadoEn:new Date(ahora-86400000).toISOString(),valores:{power:'139,14 kW',energy:'370,8 kWh',inverters:'4 / 4',status:'OK',update:'ayer'}};
const caja={el:(id,k)=>campos[k],leer:()=>respaldo,fecha:x=>x,esNochePFV:()=>true,pintarEnergiaSolax:()=>{},Date:FakeDate,document:{getElementById:()=>null}};
vm.runInNewContext(['etiquetas','actualizarPotenciaHistorica','restaurar','parcial'].map(extraer).join('\n')+'\nthis.fn={restaurar,parcial,actualizarPotenciaHistorica}',caja);
caja.fn.restaurar('paidahuen');
assert.equal(campos.power.textContent,'No verificable');
assert.equal(campos.energy.textContent,'-- kWh');
campos.inverters.textContent='0 / 4';
caja.fn.parcial('paidahuen','SIN COMUNICACION',true,true);
assert.equal(campos.status.textContent,'SIN COMUNICACIÓN');
assert.equal(campos.inverters.textContent,'0 / 4');
caja.fn.actualizarPotenciaHistorica('paidahuen');
assert.equal(campos.power.textContent,'No verificable');
assert.equal(campos.energy.textContent,'-- kWh');
console.log('OK: controlador real de avisos y restauración real de tarjeta desconectada.');
