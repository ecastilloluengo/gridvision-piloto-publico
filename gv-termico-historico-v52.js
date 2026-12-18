/* V5.2 R7I: public portal and local opt-in; no credentials embedded. */
(()=>{
const local=location.hostname==='127.0.0.1'&&new URLSearchParams(location.search).get('termico')==='v52';
const published=location.origin==='https://ecastilloluengo.github.io'&&location.pathname==='/gridvision-piloto-publico/portal.html';
if(!local&&!published)return;
const backend=published?'https://gridvision-piloto-publico.onrender.com':'';
/* V5.2 vista previa: termometria independiente de SolaX Developer. */
(()=>{
'use strict';
const ids=[60,40,50], key='gv-v52-termico-r7f2', api=backend+'/api/solax/lo-aguirre/temperaturas';
let rows={}, onlineOK=false, busy=false, lastAttempt=0;
const now=()=>Date.now();
const valid=x=>x&&typeof x.c==='number'&&Number.isFinite(x.c)&&Number.isFinite(x.ms)&&x.ms<=now()+120000;
const fresh=x=>valid(x)&&now()-x.ms<=600000;
try{const d=JSON.parse(localStorage.getItem(key)||'{}');for(const n of ids)if(valid(d[n]))rows[n]=d[n];}catch(_){}
const fmt=n=>n.toLocaleString('es-CL',{maximumFractionDigits:1,minimumFractionDigits:1});
const date=t=>new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'medium',hour12:false}).format(new Date(t));
function node(tag,txt,cls){const e=document.createElement(tag);e.textContent=txt;if(cls)e.className=cls;return e;}
function paint(){
  const dlg=document.getElementById('gv-solax-v5-dialogo');if(!dlg)return;
  let box=document.getElementById('gv-termico-prueba-v52');
  if(!box){box=node('section','','gv-termico-v52');box.id='gv-termico-prueba-v52';const power=dlg.querySelector('#gv-solax-v7-potencias')||dlg.querySelector('#gv-solax-v5-indicadores');if(!power)return;power.insertAdjacentElement('afterend',box);}
  box.replaceChildren();
  const live=ids.filter(n=>navigator.onLine&&onlineOK&&rows[n]?.current===true&&fresh(rows[n]));
  const head=node('div','','gv-termico-head');head.append(node('strong','MONITOREO TÉRMICO · SOLAX DEVELOPER R7I'),node('span',live.length===3?'3/3 VIGENTES':live.length?live.length+'/3 VIGENTES':'SIN LECTURAS VIGENTES'));box.append(head);
  const data=live.map(n=>rows[n].c);const max=data.length?Math.max(...data):null;
  box.append(node('div',max===null?'Temperatura máxima vigente: --':'Temperatura máxima '+(live.length<3?'parcial: ':': ')+fmt(max)+' °C','gv-termico-max'));
  const grid=node('div','','gv-termico-grid');
  for(const n of ids){const r=rows[n], l=live.includes(n), c=node('div','','gv-termico-card');c.append(node('span','Inversor '+n+' kW'),node('strong',valid(r)?fmt(r.c)+' °C':'-- °C'),node('small',l?'Dato vigente':valid(r)?'HISTÓRICO · no vigente':'Sin dato disponible'),node('small',valid(r)?date(r.ms):'Sin fecha'));grid.append(c);}
  box.append(grid,node('small','Temperatura reportada por el inversor. Umbrales térmicos aún no validados. No modifica las alarmas ni la potencia.'));
}
async function update(){
  if(!navigator.onLine||busy||now()-lastAttempt<300000){paint();return;}
  busy=true;lastAttempt=now();
  try{const r=await fetch(api,{cache:'no-store',headers:{'X-GV-History':'R7C'}});if(!r.ok)throw Error('HTTP');const d=await r.json();if(!navigator.onLine||!Array.isArray(d.equipos))throw Error('datos');
    for(const n of ids){if(rows[n])rows[n].current=false;const v=d.equipos.filter(x=>x.equipo===`INV ${n} kW`);if(v.length!==1)continue;const raw=v[0],x={c:raw.temperatura_c,ms:raw.fecha_ms,current:raw.vigente===true};if(!valid(x))continue;if(!rows[n]||x.ms>=rows[n].ms)rows[n]={c:x.c,ms:x.ms,current:x.current};}
    onlineOK=true;try{localStorage.setItem(key,JSON.stringify(rows));}catch(_){}
  }catch(_){onlineOK=false;}finally{busy=false;paint();}
}
function prepare(){paint();if(document.getElementById('gv-solax-v5-dialogo')?.open)update();}
window.addEventListener('gv:solax:lo-aguirre-actualizado',()=>queueMicrotask(prepare));
document.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest('.gv-solax-v5-abrir'))queueMicrotask(prepare);},true);
window.addEventListener('offline',()=>{onlineOK=false;paint();});
window.addEventListener('online',()=>{onlineOK=false;prepare();});
setInterval(prepare,15000);
const st=document.createElement('style');st.textContent=`
.gv-termico-v52{margin:0 24px 18px;padding:14px;border:1px solid #2d516b;border-radius:12px;background:#092439;color:#ecfaff;display:grid;gap:10px}
.gv-termico-head{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;color:#98c1d8;font-size:11px}.gv-termico-max{font-size:19px;font-weight:700;color:#d4e9f5}.gv-termico-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.gv-termico-card{display:grid;gap:5px;background:#102e40;border:1px solid #345268;padding:9px;border-radius:8px}.gv-termico-card span,.gv-termico-v52 small{font-size:10px;color:#b4cbd9;overflow-wrap:anywhere}.gv-termico-card strong{font-size:20px;color:#d4e9f5}@media(max-width:550px){.gv-termico-v52{margin:0 14px 15px}.gv-termico-grid{grid-template-columns:1fr}}
`;document.head.append(st);
})();
(()=>{
'use strict';
const id='gv-historico-r4';
const node=(tag,txt)=>{const el=document.createElement(tag);el.textContent=txt;return el;};
function paint(){
 const dlg=document.getElementById('gv-solax-v5-dialogo');if(!dlg)return;
 const anchor=dlg.querySelector('#gv-solax-v5-filas');if(!anchor)return;
 const existing=document.getElementById(id);if(existing){if(anchor.nextElementSibling!==existing)anchor.after(existing);return;}
 const box=node('section','');box.id=id;
 const mode=node('small','Verificando modo de conexión…');box.append(node('strong','HISTÓRICO TÉRMICO Y ELÉCTRICO · V5.2 R7I'),mode);
 const controls=node('div','');controls.className='gv-r4-links';
 const sel=document.createElement('select');for(const [v,t] of [[1,'24 horas · 5 min'],[7,'7 días · 15 min'],[30,'30 días · 60 min']]){const o=node('option',t);o.value=v;sel.append(o)}
 const run=node('button','Verificando…');run.type='button';run.disabled=true;const status=node('small','Leyendo SQLite…');const out=node('div','');
 controls.append(sel,run);box.append(controls,status,out);let seq=0,live=false,available=false,known=false;
 const date=t=>new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'medium',hour12:false}).format(new Date(t));
 async function check(start=false){
  const n=++seq,days=sel.value,base=backend+'/api/lo-aguirre/historico/'+days+'/';out.replaceChildren();run.disabled=true;known=false;available=false;status.textContent='Leyendo estado del histórico…';
  const headers={'X-GV-History':'R7C'};
  const get=async(path,method='GET')=>{const res=await fetch(base+path,{headers,method,cache:'no-store'});if(!res.ok)throw Error('HTTP '+res.status);return res.json();};
  let notice='';
  try{
   let data=await get('estado');if(n!==seq)return;
   live=data.query_enabled===true;known=true;mode.textContent=live?'Consulta bajo demanda de SolaX. Se conserva el último respaldo exitoso.':'Modo respaldo SQLite. No solicita datos nuevos a SolaX.';run.textContent=live?'Consultar histórico':'Abrir respaldo guardado';
   if(start&&live){const init=await get('iniciar','POST');if(n!==seq)return;notice=init.state==='busy'?'Otra consulta está en curso. ':init.state==='cached'?'Consulta reciente reutilizada. ':init.state==='error'||init.state==='disabled'?'No se inició la consulta. '+(init.message||'')+' ':'';data=await get('estado');if(n!==seq)return;}
   while(data.state==='running'){
    status.textContent=`Consultando ${days} día(s) · bloques ${data.blocks||0}/${data.total_blocks||Number(days)*2}`;
    await new Promise(resolve=>setTimeout(resolve,4000));if(n!==seq||!box.isConnected)return;data=await get('estado');if(n!==seq)return;
   }
   if(data.state==='error')notice='Consulta fallida. '+(data.message||'')+' ';
   available=data.available===true;if(!available){status.textContent=notice+'Sin respaldo SQLite para este período.';return;}
   status.textContent=notice+`Respaldo histórico · ${data.rows} registros · fin: ${date(data.end_ms)} · no es telemetría en vivo.`;
   const group=node('div','');group.className='gv-r4-links';
   const a=node('a','Abrir dashboard interactivo');a.href=backend+'/r7e-respaldo/'+days+'-dashboard.html';a.target='_blank';a.rel='noopener noreferrer';
   const classic=node('a','Informe clásico');classic.href=backend+'/r7e-respaldo/'+days+'.html';classic.target='_blank';classic.rel='noopener noreferrer';
   const d=node('a','Descargar CSV');d.href=backend+'/r7e-respaldo/'+days+'.csv';d.download='historico_'+days+'d.csv';const x=node('a','Descargar Excel');x.href=backend+'/r7e-respaldo/'+days+'.xlsx';x.download='historico_'+days+'d.xlsx';group.append(a,classic,d,x);out.append(group);
   const detail=node('details','');detail.append(node('summary','Ver gráficos dentro del portal'));detail.addEventListener('toggle',()=>{if(detail.open&&!detail.querySelector('iframe')){const f=document.createElement('iframe');f.src=classic.href;f.title='Histórico SQLite';f.setAttribute('sandbox','');detail.append(f)}});out.append(detail);
  }catch(_){if(n===seq){known=false;status.textContent='Servidor no disponible. No se confirma una actualización.';}}finally{if(n===seq)run.disabled=!known||(!live&&!available);}
 }
 run.addEventListener('click',()=>{if(!known)return;if(live)check(true);else if(available)window.open(backend+'/r7e-respaldo/'+sel.value+'-dashboard.html','_blank','noopener,noreferrer');});sel.addEventListener('change',()=>check());anchor.after(box);check();
}
window.addEventListener('gv:solax:lo-aguirre-actualizado',()=>queueMicrotask(paint));
document.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest('.gv-solax-v5-abrir'))queueMicrotask(paint);},true);
setInterval(paint,1500);paint();
const st=node('style',`#gv-historico-r4{margin:0 24px 18px;padding:14px;border:1px solid #35566c;border-radius:12px;background:#092439;color:#ecfaff;display:grid;gap:10px}#gv-historico-r4 strong{color:#98c1d8;font-size:11px;letter-spacing:.04em}#gv-historico-r4 small{color:#b4cbd9;font-size:11px;line-height:1.4}.gv-r4-links{display:flex;gap:8px;flex-wrap:wrap}.gv-r4-links a,#gv-historico-r4 summary{color:#a1e5ff;font-weight:700;font-size:12px;cursor:pointer}.gv-r4-links a{border:1px solid #3a7595;border-radius:8px;padding:9px;text-decoration:none}#gv-historico-r4 select,#gv-historico-r4 button{background:#15364a;color:#ecfaff;border:1px solid #3a7595;border-radius:8px;padding:9px;font:inherit;font-size:12px}#gv-historico-r4 button{cursor:pointer}#gv-historico-r4 button:disabled{opacity:.5}#gv-historico-r4 iframe{border:0;border-radius:6px;width:100%;height:min(55vh,620px);margin-top:10px;background:white}@media(max-width:550px){#gv-historico-r4{margin:0 14px 15px}}`);document.head.append(st);
})();
})();
