'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const crypto=require('node:crypto');
const s=fs.readFileSync(path.join(__dirname,'../components/dmc/dmc.js'),'utf8').replace(/\r\n/g,'\n');
const between=(a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert(i>=0&&j>i);return s.slice(i,j);};
const doc=(codigo,tipo='Aviso',titulo='Aviso de prueba')=>{
  const stem='data/dmc/'+codigo.replace('/','_');
  return {codigo,tipo,titulo,fechaEmision:'2026-12-23T09:00:00-03:00',fechaFinDia:'2099-01-01',
    archivoGeojson:stem+'.geojson',archivoCobertura:stem+'_cobertura.geojson',
    archivoImpactos:stem+'_impactos.json',archivoDocumento:stem+'_documento.json'};
};
const indice=(fecha,docs)=>({fuente:'DMC',alcanceCatalogo:'DECLARADO_COMPLETO',catalogoActualizadoEn:fecha,
  ultimaConsultaExitosa:new Date().toISOString(),avisos:docs});
const paquete=(i)=>{
  const documentos={};
  for(const a of i.avisos){
    const geo={type:'FeatureCollection',features:[{geometry:{type:'Polygon'},properties:{codigoMeteo:a.codigo}}]};
    documentos[a.codigo]={zonas:geo,cobertura:geo,ficha:{codigo:a.codigo},impactos:{codigo:a.codigo}};
  }
  return {schema:1,fuente:'DMC',catalogoActualizadoEn:i.catalogoActualizadoEn,avisos:i.avisos,documentos};
};
const helpers=between('    function codigoBase(', '    function rutaPublicada(');
const changes=between('    function cambiosCatalogo(', '    function registrarNovedades(');
const ctx={console,Date};
const api=vm.runInNewContext(helpers+changes+'\n({validarIndice,validarPaquete,cambiosCatalogo,firmaDocumento})',ctx);
const i=indice('2026-12-23 09:17',[doc('A710/2026'),doc('AA20/2026','Alerta')]);
assert.equal(api.validarIndice(i),i);
const p=paquete(i);assert.equal(api.validarPaquete(i,p),p.documentos);
assert.throws(()=>api.validarIndice({...i,avisos:[]}));
assert.throws(()=>api.validarIndice({...i,avisos:[doc('A710/2026'),doc('A710/2026')]}));
assert.throws(()=>api.validarIndice({...i,avisos:[{...i.avisos[0],archivoDocumento:'otro.json'}]}));
assert.throws(()=>api.validarPaquete(i,{...p,catalogoActualizadoEn:'2026-12-23 09:18'}));
assert.throws(()=>api.validarPaquete(i,{...p,documentos:{}}));
p.documentos['A710/2026'].ficha.codigo='A999/2026';
assert.throws(()=>api.validarPaquete(i,p));
const resumen=(fecha,docs)=>({fecha,docs:docs.map(a=>({codigo:a.codigo,tipo:a.tipo,fin:a.fechaFinDia,firma:api.firmaDocumento(a)}))});
const viejo=resumen('2026-12-23 09:17',i.avisos);
const nuevo=resumen('2026-12-23 10:30',[doc('A710-1/2026'),doc('AA20/2026','Alerta'),doc('AA21/2026','Alarma'),{...doc('A1/2026'),fechaFinDia:'2026-12-20'}]);
assert.equal(api.cambiosCatalogo(null,nuevo,'2026-12-23').length,0);
assert.equal(api.cambiosCatalogo(viejo,viejo,'2026-12-23').length,0);
assert.equal(api.cambiosCatalogo(nuevo,viejo,'2026-12-23').length,0);
assert.equal(JSON.stringify(api.cambiosCatalogo(viejo,nuevo,'2026-12-23').map(x=>[x.codigo,x.cambio])),
  JSON.stringify([['A710-1/2026','Revisado'],['AA21/2026','Nuevo']]));
console.log('OK: catálogo, geometrías, fichas, revisiones, avisos históricos y primera carga silenciosa.');
async function digestTest(){
  const b=Buffer.from(JSON.stringify(paquete(i)), 'utf8');
  const meta={archivo:'data/dmc/snapshot_v14.json',bytes:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')};
  const context={crypto:crypto.webcrypto,TextDecoder,MAX_BYTES:25*1024*1024,RUTA_SNAPSHOT:meta.archivo,
    respuestaDmc:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),validarPaquete:api.validarPaquete,
    jsonDmc:raw=>JSON.parse(new TextDecoder().decode(raw))};
  const get=vm.runInNewContext(between('    async function obtenerPaquete(', '    // Compatibilidad de arranque')+'\nobtenerPaquete',context);
  assert.equal(Object.keys(await get({...i,snapshotV14:meta},true)).length,2);
  await assert.rejects(get({...i,snapshotV14:{...meta,sha256:'0'.repeat(64)}},true),/Integridad/);
  await assert.rejects(get({...i,snapshotV14:{...meta,bytes:meta.bytes+1}},true),/Tamaño/);
  console.log('OK: integridad SHA-256, tamaño y revisión del paquete.');
}
async function refreshTest(){
  const old={...i,snapshotV14:{sha256:'hash1'}},fresh={...indice('2026-12-23 10:30',[doc('A710-1/2026')]),snapshotV14:{sha256:'hash2'}};
  let next=old,fail=false,downloads=0,installs=0,registrations=0,updating=0,hold=null;
  const context={console:{warn(){}},Date,navigator:{onLine:true},porId:()=>null,
    obtenerIndice:async()=>{if(hold)await hold;return next;},
    obtenerPaquete:async()=>{downloads++;if(fail)throw Error('paquete fallido');return {};},
    fallback:()=>{},registrarNovedades:()=>{registrations++;},actualizarEstadoConsulta:()=>{updating++;}};
  const test=vm.runInNewContext('let indiceActual=null,refresco=null,problemaFuente="",respaldoLocal=false,ultimaConsultaDmc,fechaCopiaDmc;'+
    'function instalarCatalogo(n,d){indiceActual=n; installsHook();}'+
    between('    async function comprobarDmc(', '    async function iniciar()')+
    '\n({refrescarDmc,estado:()=>({indiceActual,problemaFuente,respaldoLocal})})',
    Object.assign(context,{installsHook:()=>{installs++;}}));
  await test.refrescarDmc();assert.equal(installs,1);
  await test.refrescarDmc();assert.equal(downloads,1);assert.equal(installs,1);
  next=fresh;fail=true;await test.refrescarDmc();assert.equal(test.estado().indiceActual,old);assert.match(test.estado().problemaFuente,/fallido/);
  fail=false;await test.refrescarDmc();assert.equal(installs,2);assert.equal(test.estado().indiceActual,fresh);
  next=old;await test.refrescarDmc();assert.equal(installs,2);assert.match(test.estado().problemaFuente,/anterior/);
  context.navigator.onLine=false;const before=downloads;await test.refrescarDmc();assert.equal(downloads,before);
  context.navigator.onLine=true;next=fresh;
  let resolve;hold=new Promise(r=>resolve=r);const a=test.refrescarDmc(),b=test.refrescarDmc();assert.equal(a,b);resolve();await a;
  assert.equal(installs,2);assert(updating>0);assert(registrations>0);
  console.log('OK: refresco único, heartbeat sin descargar mapa, respaldo intacto ante error, rechazo de retroceso y offline.');
}
function notificationTest(){
  let stored=null,seen=[];
  const context={Date,UMBRAL_MS:3600000,diaChile:()=>"2026-12-23",
    localStorage:{getItem:()=>stored,setItem:(k,v)=>{stored=v;}},
    mostrarNovedades:n=>seen.push(n)};
  const register=vm.runInNewContext("let memoriaAvisos=null;"+helpers+changes+
    between('    function registrarNovedades(', '    function mostrarNovedades(')+"\nregistrarNovedades",context);
  register(i);assert.equal(seen.length,0);
  const n=indice('2026-12-23 11:00',[doc('A710-1/2026'),doc('AA21/2026','Alarma')]);
  register(n);register(n);register(i);assert.equal(seen.length,1);assert.equal(seen[0].length,2);
  register({...n,catalogoActualizadoEn:'2026-12-23 11:30',ultimaConsultaExitosa:new Date(Date.now()-7200000).toISOString()});
  assert.equal(seen.length,1);
  const el={textContent:"",dataset:{},setAttribute(){}};const state=vm.runInNewContext(
    "let ultimaConsultaDmc=null,respaldoLocal=false,problemaFuente='',indiceActual=null;"+
    between('    function actualizarEstadoConsulta()', '    let fechaCopiaDmc')+
    "\n({set(t){ultimaConsultaDmc=t;actualizarEstadoConsulta();}})",{
      Date,UMBRAL_MS:3600000,navigator:{onLine:true},porId:()=>el,formatoFecha:x=>x});
  state.set(new Date().toISOString());assert.equal(el.dataset.estado,"vigente");
  state.set(new Date(Date.now()-3660000).toISOString());assert.equal(el.dataset.estado,"atrasada");
  console.log('OK: alerta persistente sin duplicados y umbral de 60 minutos.');
}
async function run(){await digestTest();await refreshTest();notificationTest();assert.equal((s.match(/mapa\.on\("click"/g)||[]).length,1);console.log('OK: un único controlador clic DMC.');}
run().catch(e=>{console.error(e);process.exitCode=1;});
