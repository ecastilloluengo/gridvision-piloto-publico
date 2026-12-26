'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {interpretarManifiesto,estadoFuente,interpretarPFV,estadoPFV,estadoSITR,resumen}=require('../portal-salud-v1.js');
const now=Date.parse('2026-12-26T22:30:00Z'), M=60000;
const iso=t=>new Date(t).toISOString();
function manifest() {
  const f=(archivo,umbralMinutos,age)=>({archivo,umbralMinutos,consultaExitosa:iso(now-age*M),sha256:'a'.repeat(64)});
  return {schema:1,revision:'b'.repeat(40),preparadoEn:iso(now-M),fuentes:{
    DMC:f('data/dmc/indice.json',60,10),
    SENAPRED:f('data/alertas_senapred.json',45,50),
    VULCANO:f('data/vulcano/estados_oficiales.json',270,150)}};
}
function solax(edad=1, count=3) {
  return {inversores:Array.from({length:count},(_,i)=>({nombre:'INV-'+i,nivel:'normal',ultimo_dato:iso(now-edad*M),potencia_ac:i?2:0})),alarmas:{consulta_ms:now-M}};
}
function fusion(count=4) {
  return {actualizado_en:iso(now-M),edad_dato_segundos:60,estado_codigo:3,estado:'OK',inversores:Array.from({length:count},(_,i)=>({devId:i+1,telemetria:true,potencia_kw:0})),alarmas:{consulta_ms:now-M}};
}
test('manifiesto verificable, vigencia real y no sólo el estado al publicar',()=>{
  const m=interpretarManifiesto(manifest(),now);assert.ok(m);
  assert.equal(estadoFuente(m.fuentes.DMC,true,true,now).state,'ok');
  assert.equal(estadoFuente(m.fuentes.SENAPRED,true,true,now).state,'stale');
  assert.equal(estadoFuente(m.fuentes.VULCANO,true,true,now).state,'ok');
  assert.equal(estadoFuente(m.fuentes.DMC,true,true,now+61*M).state,'stale');
  assert.equal(estadoFuente(m.fuentes.DMC,false,true,now).state,'unknown');
  assert.equal(estadoFuente(m.fuentes.DMC,true,false,now).state,'offline');
});
test('manifiesto malformado, fuente futura o archivo incorrecto se rechazan',()=>{
  for(const mod of [x=>delete x.fuentes.DMC,x=>x.fuentes.DMC.consultaExitosa=iso(now+3*M),x=>x.fuentes.DMC.archivo='otro.json',x=>x.fuentes.DMC.umbralMinutos=0,x=>x.revision='fake',x=>x.fuentes.DMC.sha256='bad']) {
    const m=manifest();mod(m);assert.equal(interpretarManifiesto(m,now),null);
  }
});
test('SolaX con cero real y alarmas verificadas tiene datos completos',()=>{
  const p=interpretarPFV('lo-aguirre',solax(),now+2*M,now);
  assert.equal(estadoPFV('lo-aguirre',p,true,now).state,'ok');
  assert.match(estadoPFV('lo-aguirre',p,true,now).detail,/3\/3/);
  assert.equal(estadoPFV('lo-aguirre',p,true,now+3*M).state,'partial');
  assert.equal(estadoPFV('lo-aguirre',p,true,now+11*M).state,'unknown');
});
test('SolaX parcial, alarmas faltantes, fallo de transporte y sin conexión',()=>{
  assert.equal(estadoPFV('lo-aguirre',interpretarPFV('lo-aguirre',solax(1,2),now+2*M,now),true,now).state,'partial');
  assert.equal(estadoPFV('lo-aguirre',interpretarPFV('lo-aguirre',solax(),0,now),true,now).state,'partial');
  assert.equal(estadoPFV('lo-aguirre',null,true,now).state,'unknown');
  assert.equal(estadoPFV('lo-aguirre',undefined,true,now).state,'waiting');
  assert.equal(estadoPFV('lo-aguirre',interpretarPFV('lo-aguirre',solax(),now+2*M,now),false,now).state,'offline');
});
test('FusionSolar: fabricante puede responder alarmas válidas sin telemetría',()=>{
  const x=fusion();x.estado='SIN COMUNICACIÓN';
  const p=interpretarPFV('paidahuen',x,now+30*M,now);
  const s=estadoPFV('paidahuen',p,true,now);assert.equal(s.state,'partial');assert.match(s.detail,/0\/4/);assert.match(s.detail,/pérdida de comunicación/);
  const completas=interpretarPFV('techo',fusion(),now+30*M,now);
  assert.equal(estadoPFV('techo',completas,true,now).state,'ok');
  assert.equal(estadoPFV('techo',completas,true,now+12*M).state,'partial');
});
test('FusionSolar stale, inventario duplicado, Santa sin inventario y fallo real con datos vigentes',()=>{
  const stale=fusion();stale.datos_desactualizados=true;
  assert.equal(estadoPFV('techo',interpretarPFV('techo',stale,0,now),true,now).state,'unknown');
  const dup=fusion();dup.inversores[1].devId=dup.inversores[0].devId;
  assert.equal(estadoPFV('techo',interpretarPFV('techo',dup,0,now),true,now).state,'unknown');
  const santa=fusion(1);santa.estado='FALLA';santa.estado_codigo=2;
  assert.equal(estadoPFV('santa-leonides',interpretarPFV('santa-leonides',santa,now+3*M,now),true,now).state,'partial');
  santa.inventario_configurado=true;
  // Estado técnico de los datos no debe ocultar ni confundir alarma física.
  assert.equal(estadoPFV('santa-leonides',interpretarPFV('santa-leonides',santa,now+3*M,now),true,now).state,'ok');
});
test('SITR: vigencia, dato anterior, consulta incompleta y global no normal',()=>{
  assert.equal(estadoSITR(now-M,now-M,true,now).state,'ok');
  assert.equal(estadoSITR(now-M,now-M,true,now+31*M).state,'stale');
  assert.equal(estadoSITR(null,now-M,true,now).state,'unknown');
  assert.equal(estadoSITR(now-M,now-M,false,now).state,'offline');
  assert.equal(resumen([{state:'ok'},{state:'waiting'}]).state,'waiting');
  assert.equal(resumen([{state:'ok'},{state:'partial'}]).state,'partial');
  assert.equal(resumen([{state:'ok'},{state:'ok'}]).state,'ok');
});

test('integración DOM simulada: inicialización, observaciones pasivas, resumen y desconexión',async ()=>{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
  class El {
    constructor(){this.children=[];this.dataset={};this.textContent='';this.listeners={};this.classList={contains:k=>k==='activado'&&this.audio===true};}
    append(...items){this.children.push(...items)}
    appendChild(e){this.children.push(e);return e}
    addEventListener(n,f){this.listeners[n]=f}
    setAttribute(n,v){this[n]=v}
    removeAttribute(n){delete this[n]}
    closest(){return this;}
  }
  const ids=['gv-salud-portal','gv-salud-lista','gv-salud-nav','gv-salud-refrescar','gv-salud-resumen','gv-salud-indicador','gv-salud-sidebar-estado','gv-salud-badge','gv-salud-actualizado','pfv-activar-audio'];
  const dom=Object.fromEntries(ids.map(id=>[id,new El()]));
  dom['pfv-activar-audio'].audio=true;
  const document={getElementById:id=>dom[id]||null,createElement:()=>new El(),addEventListener(){},hidden:false};
  const listeners={};const window={addEventListener:(n,f)=>listeners[n]=f};
  const navigator={onLine:true};
  const current=Date.now(), shift=current-now;
  const m=manifest();m.preparadoEn=iso(Date.parse(m.preparadoEn)+shift);
  Object.values(m.fuentes).forEach(x=>x.consultaExitosa=iso(Date.parse(x.consultaExitosa)+shift));
  let consultas=[];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../portal-salud-v1.js'),'utf8'),{
    window,document,navigator,Date,Intl,AbortController,setTimeout,clearTimeout,setInterval:()=>{},
    fetch:async url=>{consultas.push(url);return {ok:true,json:async()=>m};}
  });
  await new Promise(r=>setTimeout(r,150));
  assert.equal(dom['gv-salud-lista'].children.length,12);
  assert.deepEqual(consultas,['data/estado_publicacion_pages.json']);
  const renovar = x=>({...x,actualizado_en:iso(current-M),alarmas:{consulta_ms:current-M}});
  const sol=solax();sol.inversores.forEach(x=>x.ultimo_dato=iso(current-M));sol.alarmas.consulta_ms=current-M;
  window.GVSaludPortal.registrarPFV('lo-aguirre',sol,current+2*M);
  window.GVSaludPortal.registrarPFV('techo',renovar(fusion()),current+30*M);
  window.GVSaludPortal.registrarPFV('paidahuen',{...renovar(fusion()),estado:'SIN COMUNICACIÓN'},current+30*M);
  window.GVSaludPortal.registrarPFV('santa-leonides',{...renovar(fusion(1)),inventario_configurado:true},current+3*M);
  window.GVSaludPortal.registrarPFV('santa-berta',{...renovar(fusion(2)),inventario_configurado:true},current+3*M);
  listeners['gv:sitr:lectura-v4']({detail:{ok:true,fuente:current-M}});
  await new Promise(r=>setTimeout(r,150));
  assert.equal(dom['gv-salud-resumen'].textContent,'10 / 12 verificaciones correctas');
  assert.equal(dom['gv-salud-indicador'].textContent,'Revisar');
  assert.equal(consultas.length,1,'Las observaciones no hacen consultas adicionales a fabricantes');
  dom['gv-salud-nav'].listeners.click();assert.equal(dom['gv-salud-portal'].open,true);
  navigator.onLine=false;listeners.offline();
  assert.equal(dom['gv-salud-indicador'].textContent,'Sin conexión');
  assert.equal(dom['gv-salud-resumen'].textContent,'1 / 12 verificaciones correctas');
});
