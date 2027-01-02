'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const {crear} = require('../portal-solax-estado-v1.js');
const now=Date.parse('2026-12-28T17:28:22Z'), iso=t=>new Date(t).toISOString();
const equipos=(time=now)=>[60,40,50].map((n,i)=>({
  nombre:'Inversor '+n+' kW',potencia_nominal_kw:n,nivel:i===2?'falla':'ok',
  estado:i===2?'FALLA RECUPERABLE':'OK',potencia_ac:[46430,41960,0][i],
  ultimo_dato:iso(time),energia_hoy:[355.4,348.3,0][i]
}));
test('dos operativos, una falla y tres telemetrías: el cero aporta cobertura, no generación',()=>{
  const m=crear(equipos(),now);
  assert.deepEqual([m.operativos,m.fallasVigentes,m.conTelemetria,m.sinVerificar,m.enEspera],[2,1,3,0,0]);
  assert.equal(m.estado,'FALLA');assert.equal(m.potenciaTexto,'88,39 kW');
  assert.equal(m.filas[2].potenciaKw,0);assert.equal(m.ultimaFuente,iso(now));
  assert.equal(m.venceEn,now+600001);
  assert.ok(Object.isFrozen(m)&&Object.isFrozen(m.filas)&&Object.isFrozen(m.filas[0]));
});
test('lectura nueva reemplaza potencia y fecha de todas las vistas; la falla no desaparece por tener kW',()=>{
  const a=equipos(now-300000);
  a[0].potencia_ac=46265;a[1].potencia_ac=41955;
  assert.equal(crear(a,now).potenciaTexto,'88,22 kW');
  const b=crear(equipos(),now);
  assert.equal(b.potenciaTexto,'88,39 kW');assert.match(b.textoLectura,/17:28:22/);
  assert.equal(b.fallasVigentes,1);
});
test('normalización operacional y espera son independientes de comunicar cero kW',()=>{
  const a=equipos();a[2].nivel='ok';a[2].estado='OK';
  const normal=crear(a,now);assert.equal(normal.estado,'OK');assert.equal(normal.operativos,3);
  a[2].nivel='espera';a[2].estado='ESPERA';
  const espera=crear(a,now);assert.equal(espera.estado,'ESPERA');assert.equal(espera.enEspera,1);
  assert.equal(espera.conTelemetria,3);assert.equal(espera.operativos,2);
});
test('espera nocturna normal cuenta 3/3 sin confundir falla, mantenimiento ni dato antiguo',()=>{
  const n=Date.parse('2027-01-02T02:07:00Z');
  const a=equipos(n-4*60000).map(e=>({...e,nivel:'espera',estado:'ESPERA',potencia_ac:0}));
  const noche={esNoche:()=>true};
  let m=crear(a,n,noche);
  assert.equal(m.operativos,0);assert.equal(m.enEsperaNocturna,3);assert.equal(m.okOEsperaNocturna,3);
  assert.equal(m.estado,'ESPERA');assert.equal(m.potenciaTotalKw,0);
  assert.equal(crear(a,n).okOEsperaNocturna,0); // no es noche
  assert.equal(crear(a,n,{...noche,alarmaActiva:true}).okOEsperaNocturna,0);
  const falla=a.map(e=>({...e}));falla[2].nivel='falla';falla[2].estado='FALLA RECUPERABLE';
  m=crear(falla,n,noche);assert.equal(m.okOEsperaNocturna,2);assert.equal(m.estado,'FALLA');
  const estados=a.map((e,i)=>({...e,estado:['STANDBY','ACTUALIZANDO','ESTADO 999'][i]}));
  assert.equal(crear(estados,n,noche).okOEsperaNocturna,1);
  const autotest=a.map((e,i)=>({...e,estado:i===2?'AUTOTEST':'SLEEP'}));
  assert.equal(crear(autotest,n,noche).okOEsperaNocturna,2);
  const sinDatos=a.map(e=>({...e}));sinDatos[0].ultimo_dato=iso(n-600001);sinDatos[1].potencia_ac=null;
  assert.equal(crear(sinDatos,n,noche).okOEsperaNocturna,1);
  assert.equal(crear(a,n,{esNoche:t=>t===n}).okOEsperaNocturna,0); // lectura diurna
});
test('vencimiento exacto y escalonado: no sumar potencia antigua ni certificar una falla antigua',()=>{
  const a=equipos();a[0].ultimo_dato=iso(now-600000);a[2].ultimo_dato=iso(now-600000);
  assert.equal(crear(a,now).conTelemetria,3);
  const m=crear(a,now+1);
  assert.deepEqual([m.operativos,m.fallasVigentes,m.fallasConocidas,m.sinVerificar,m.conTelemetria],[1,0,1,2,1]);
  assert.equal(m.potenciaTexto,'41,96 kW');
  const vacio=crear(a,now+600001);
  assert.equal(vacio.potenciaTotalKw,null);assert.equal(vacio.potenciaTexto,'No verificable');
  assert.equal(vacio.estado,'SIN DATOS VIGENTES');assert.equal(vacio.venceEn,null);
});
test('faltantes, inventario duplicado, potencia ausente y fechas futuras no generan potencia falsa',()=>{
  const a=equipos();a[0].potencia_ac=null;a[1].ultimo_dato=iso(now+120001);
  const m=crear(a,now);
  assert.equal(m.operativos,1);assert.equal(m.conTelemetria,1);assert.equal(m.potenciaTotalKw,0);
  assert.equal(m.filas[0].potenciaKw,null);assert.equal(m.filas[1].vigente,false);
  const dup=crear([a[2],a[2],null],now);
  assert.equal(dup.conTelemetria,0);assert.equal(dup.sinVerificar,3);
  assert.equal(dup.filas.length,3);
  assert.equal(crear([],now).potenciaTotalKw,null);
});
test('consolidado real usa registro compartido y no el contador operacional ni un texto de potencia antiguo',()=>{
  const elements=new Map();
  function el(id){if(!elements.has(id))elements.set(id,{textContent:'',dataset:{},style:{},classList:{contains:()=>false}});return elements.get(id);}
  el('solar-inverters-lo-aguirre').textContent='2 / 3';
  el('solar-power-lo-aguirre').textContent='88,22 kW'; // no debe usarse esta cifra antigua
  el('solar-status-lo-aguirre').textContent='FALLA';
  const handlers={};
  const window={__gvSolaxLoAguirreEstado:crear(equipos(),now),addEventListener:(name,fn)=>{handlers[name]=fn}};
  const sandbox={window,navigator:{onLine:true},document:{getElementById:el,readyState:'complete'},
    MutationObserver:class{observe(){}},setInterval(){},setTimeout(){}};
  const source=fs.readFileSync(path.join(__dirname,'../portal-resumen-pfv-v43.js'),'utf8');
  vm.runInNewContext(source,sandbox);
  assert.equal(el('gv-res-p-lo-aguirre').textContent,'88,39 kW');
  assert.equal(el('gv-res-inv').textContent,'3 / 14');
  const a=equipos();a[0].ultimo_dato=iso(now-600001);
  window.__gvSolaxLoAguirreEstado=crear(a,now);
  handlers['gv:solax:lo-aguirre-actualizado']();
  assert.equal(el('gv-res-p-lo-aguirre').textContent,'41,96 kW*');
  assert.equal(el('gv-res-inv').textContent,'2 / 14');
  window.__gvSolaxLoAguirreEstado=null;
  handlers['gv:solax:lo-aguirre-actualizado']();
  assert.equal(el('gv-res-p-lo-aguirre').textContent,'-- kW');
  assert.equal(el('gv-res-inv').textContent,'-- / 14');
});
test('scripts y caché offline incluyen el modelo antes de los consumidores',()=>{
  const root=path.join(__dirname,'..');
  const html=fs.readFileSync(path.join(root,'portal.html'),'utf8');
  assert.ok(html.indexOf('src="portal-solax-estado-v1.js')>=0);
  assert.ok(html.indexOf('src="portal-solax-estado-v1.js')<html.indexOf('src="portal-meteo-v46-solax.js'));
  for(const f of ['gridvision-sw.js','portal-offline.js'])
    assert.match(fs.readFileSync(path.join(root,f),'utf8'),/portal-solax-estado-v1\.js/);
});

test('tarjeta y modal reales conservan potencia, estados y hora al recibir actualizaciones y perder vigencia',()=>{
  // DOM mínimo: no se consulta SolaX ni se modifica ninguna instalación.
  let clock=now, serial=0;
  const scheduled=new Map(), events={}, docEvents={}, storage=new Map();
  const add=(map,n,fn)=>{(map[n]??=[]).push(fn);};
  class El {
    constructor(tag='div'){this.tagName=tag;this.children=[];this.dataset={};this.style={};this.className='';this._text='';this.listeners={};this.open=false;
      this.classList={contains:c=>this.className.split(' ').includes(c),remove:(...cs)=>{this.className=this.className.split(' ').filter(c=>!cs.includes(c)).join(' ');},add:(...cs)=>{this.className=[...new Set([...this.className.split(' '),...cs])].join(' ');}};}
    set textContent(v){this._text=String(v);this.children=[];}
    get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
    set innerHTML(v){this.children=[];for(const [tag,id,cl] of [['button','','gv-solax-v5-cerrar'],['p','','gv-solax-v5-nota'],['div','gv-solax-v5-indicadores',''],['div','gv-solax-v5-filas','']]){const e=new El(tag);e.id=id;e.className=cl;this.append(e);}}
    get previousElementSibling(){const i=this.parentElement?.children.indexOf(this);return i>0?this.parentElement.children[i-1]:null;}
    append(...es){for(const e of es)this.appendChild(e);}
    appendChild(e){e.parentElement=this;this.children.push(e);return e;}
    replaceChildren(...es){this.children=[];this._text='';this.append(...es);}
    insertAdjacentElement(_,e){const p=this.parentElement;e.parentElement=p;p.children.splice(p.children.indexOf(this)+1,0,e);}
    addEventListener(n,fn){add(this.listeners,n,fn);}
    setAttribute(k,v){this[k]=v;}
    removeAttribute(k){delete this[k];}
    showModal(){this.open=true;}
    close(){this.open=false;}
    matches(s){return s[0]==='#'?this.id===s.slice(1):s[0]==='.'?this.classList.contains(s.slice(1)):this.tagName===s;}
    querySelectorAll(s){const [a,...rest]=s.split(' ');let found=[];for(const e of this.children){if(e.matches(a))found.push(e);found.push(...e.querySelectorAll(a));}return rest.length?found.flatMap(e=>e.querySelectorAll(rest.join(' '))):found;}
    querySelector(s){return this.querySelectorAll(s)[0]??null;}
  }
  const root=new El('html'), body=new El('body'), head=new El('head');root.append(head,body);
  const make=(id,tag='div',parent=body)=>{const e=new El(tag);e.id=id;parent.append(e);return e;};
  for(const field of ['power','energy','inverters','status','update']){
    const parent=new El();body.append(parent);parent.append(new El('span'));make('solar-'+field+'-lo-aguirre','strong',parent);
  }
  make('solar-inverters-detail-lo-aguirre');
  // Las demás tarjetas no son parte de la prueba, pero el consolidado conserva su estructura.
  for(const id of ['solar-resumen-pfv','gv-res-pot','gv-res-energia','gv-res-inv','gv-res-estado','gv-res-cobertura','gv-res-aviso'])make(id);
  for(const id of ['lo-aguirre','techo','paidahuen','santa-leonides','santa-berta']){make('gv-res-p-'+id);make('gv-res-bar-'+id);}
  const doc={body,head,hidden:false,readyState:'complete',getElementById:id=>root.querySelector('#'+id),
    querySelector:s=>root.querySelector(s),querySelectorAll:s=>root.querySelectorAll(s),
    createElement:tag=>new El(tag),addEventListener:(n,f)=>add(docEvents,n,f)};
  const window={GVSolaxEstado:{crear,formato:require('../portal-solax-estado-v1.js').formato},
    GVSolaxAlarmas:{leer:()=>({cantidad:0})},addEventListener:(n,f)=>add(events,n,f),
    dispatchEvent:e=>{for(const f of events[e.type]??[])f(e);}};
  const nav={onLine:true};
  class DateMock extends Date{constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}}
  const sandbox={window,document:doc,navigator:nav,Date:DateMock,CustomEvent:class{constructor(type,x){this.type=type;this.detail=x.detail;}},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
    setInterval(){},setTimeout:(f,ms)=>{const id=++serial;scheduled.set(id,{f,t:clock+ms});return id;},clearTimeout:id=>scheduled.delete(id),
    queueMicrotask:f=>f(),MutationObserver:class{observe(){}},console:{warn(){}}};
  const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  const src=read('portal-meteo-v46-solax.js');
  const slice=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert.ok(i>=0&&j>i);return src.slice(i,j);};
  // Extraer solo funciones reales, sin arrancar clima, SITR ni consultas HTTP.
  // Delimitar el bloque por su exportación pública, no por espacios del fuente.
  const start=src.indexOf('  const solarOffline = (() => {'), end=src.indexOf('  window.GVPortalSolarOffline = {',start);
  assert.ok(start>=0&&end>start);
  const api=src.slice(start,end);
  const funcs=slice('  function numeroPortal(','  function horaConsultaPortal(')+
    slice('  function actualizarEstadoSolar(','  async function cargarSolarFusion(')+
    slice('  function actualizarInversoresSolar(','  async function resolverCoordenadasPFVPortal(');
  vm.runInNewContext('const $=s=>document.querySelector(s);'+api+funcs+
    'window.pintarSolarLoAguirre=pintarSolarLoAguirre;',sandbox);
  vm.runInNewContext(read('portal-solax-diagnostico-potencias.js'),sandbox);
  vm.runInNewContext(read('portal-resumen-pfv-v43.js'),sandbox);
  const get=id=>doc.getElementById(id), txt=id=>get(id).textContent;
  const send=a=>window.pintarSolarLoAguirre({datos:{inversores:a},error:null,verificando:false});
  const modalPower=()=>get('gv-solax-v7-potencias').querySelector('strong').textContent;
  const counts=()=>get('gv-solax-v5-indicadores').querySelectorAll('strong').map(e=>e.textContent);
  const check=(p,i,countsExpected)=>{
    assert.equal(txt('solar-power-lo-aguirre'),p);
    assert.equal(modalPower(),p);
    assert.equal(txt('solar-inverters-lo-aguirre'),i);
    assert.deepEqual(counts(),countsExpected);
  };
  const old=equipos(now-300000);old[0].potencia_ac=46265;old[1].potencia_ac=41955;send(old);
  check('88,22 kW','2 / 3',['2/3','1/3','0/3']);
  const boton=get('solar-inverters-detail-lo-aguirre').querySelector('button');
  boton.listeners.click[0]({preventDefault(){},stopPropagation(){}});
  assert.equal(get('gv-solax-v5-dialogo').open,true);
  send(equipos());
  check('88,39 kW','2 / 3',['2/3','1/3','0/3']);
  assert.equal(txt('gv-res-p-lo-aguirre'),'88,39 kW');
  assert.equal(get('solar-inverters-lo-aguirre').previousElementSibling.textContent,'OK / espera nocturna');
  assert.ok(get('gv-solax-v7-potencias').textContent.includes(txt('solar-update-lo-aguirre')));
  const partial=equipos();partial[0].ultimo_dato=iso(now-599500);
  send(partial);check('88,39 kW','2 / 3',['2/3','1/3','0/3']);
  clock=now+501;
  // Avanzar el reloj local sin entregar otra respuesta HTTP.
  for(const [id,t] of [...scheduled])if(t.t<=clock){scheduled.delete(id);t.f();}
  check('41,96 kW','1 / 3',['1/3','1/3','1/3']);
  assert.equal(txt('gv-res-p-lo-aguirre'),'41,96 kW*');
  assert.equal(get('gv-solax-v5-dialogo').open,true);
  // Reproducir la captura del 1 de enero 23:07 Chile, sin llamar al fabricante.
  clock=Date.parse('2027-01-02T02:07:00Z');
  const nocturnos=equipos(clock-4*60000).map(e=>({...e,estado:'ESPERA',nivel:'espera',potencia_ac:0}));
  send(nocturnos);check('0 kW','3 / 3',['3/3','0/3','0/3']);
  assert.equal(txt('solar-status-lo-aguirre'),'ESPERA');
  assert.match(txt('solar-inverters-detail-lo-aguirre'),/3 en espera nocturna normal/);
  assert.equal(window.__gvSolaxLoAguirreEstado.operativos,0);
  assert.equal(window.__gvSolaxLoAguirreEstado.conTelemetria,3);
  assert.equal(txt('gv-res-inv'),'3 / 14');
  const conFalla=nocturnos.map((e,i)=>i===2?{...e,nivel:'falla',estado:'FALLA RECUPERABLE'}:e);
  send(conFalla);check('0 kW','2 / 3',['2/3','1/3','0/3']);
  assert.equal(txt('solar-status-lo-aguirre'),'FALLA');
  const antiguos=nocturnos.map((e,i)=>i===2?{...e,ultimo_dato:iso(clock-600001)}:e);
  send(antiguos);check('0 kW','2 / 3',['2/3','0/3','1/3']);
  nav.onLine=false;
  window.pintarSolarLoAguirre({datos:null,error:new Error('offline'),verificando:false});
  assert.equal(txt('solar-inverters-lo-aguirre'),'-- / 3');
  assert.equal(modalPower(),'No verificable');assert.equal(txt('gv-res-p-lo-aguirre'),'-- kW');
  assert.equal(get('gv-solax-v5-dialogo').open,false);
});
