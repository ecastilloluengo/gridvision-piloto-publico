/* Historial de avisos SENAPRED observados. No usa datos privados del servidor. */
'use strict';
const HS_ASSETS=['PECN','PEVP','Capullo','Pulelfu'];
const HS_LEVEL={ATP:1,AMARILLA:2,ROJA:3};
const HS_LEVEL_NAME={ATP:'ATP / Verde',AMARILLA:'Amarilla',ROJA:'Roja'};
const HS_IMPACT={'':'No evaluado','sin':'Sin impacto','con':'Con impacto'};
const HS_DT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
function hsToday(){const p=Object.fromEntries(HS_DT.formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day}
function hsDate(s){return new Date(s+'T00:00:00Z')}
function hsIso(d){return d.toISOString().slice(0,10)}
function hsAdd(s,n){let d=hsDate(s);d.setUTCDate(d.getUTCDate()+n);return hsIso(d)}
function hsRange(mode,anchor){
 const d=hsDate(anchor),y=d.getUTCFullYear(),m=d.getUTCMonth();
 if(mode==='week'){const from=hsAdd(anchor,-((d.getUTCDay()+6)%7));return [from,hsAdd(from,6)]}
 if(mode==='month'){return [hsIso(new Date(Date.UTC(y,m,1))),hsIso(new Date(Date.UTC(y,m+1,0)))]}
 if(mode==='year'){return [y+'-01-01',y+'-12-31']}
 return [anchor,anchor];
}
function hsMove(mode,start,dir){const d=hsDate(start);return mode==='month'?hsIso(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+dir,1))):mode==='year'?hsIso(new Date(Date.UTC(d.getUTCFullYear()+dir,0,1))):hsAdd(start,7*dir)}
function hsWeek(s){let d=hsDate(s);d.setUTCDate(d.getUTCDate()+3-((d.getUTCDay()+6)%7));let y=d.getUTCFullYear();let week=1+Math.floor((d-Date.UTC(y,0,1))/604800000);return [week,y]}
function hsFmt(s){return s&&/^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10).split('-').reverse().join('/'):'—'}
function hsMax(a,b){return (HS_LEVEL[b]||0)>(HS_LEVEL[a]||0)?b:a}
function hsReport(data,from,to,asset=''){
 const selected=asset?[asset]:HS_ASSETS;
 const byAsset=Object.fromEntries(selected.map(a=>[a,{total:0,ATP:0,AMARILLA:0,ROJA:0}]));
 const total={total:0,ATP:0,AMARILLA:0,ROJA:0};
 const events=[];
 for(const [id,e] of Object.entries(data.eventos||{})){
   const levels={},dates=[],assetDates={};
   for(const [day,perAsset] of Object.entries(e.dias||{})){
     if(day<from||day>to)continue;
     let matched=false;
     for(const a of selected){const l=perAsset[a];if(HS_LEVEL[l]){matched=true;levels[a]=hsMax(levels[a],l);(assetDates[a]??=[]).push(day)}}
     if(matched)dates.push(day)
   }
   if(!dates.length)continue;
   dates.sort();Object.values(assetDates).forEach(v=>v.sort());let max=null;
   for(const [a,l] of Object.entries(levels)){byAsset[a].total++;byAsset[a][l]++;max=hsMax(max,l)}
   total.total++;total[max]++;
   const publications=Object.values(e.publicaciones||{}).sort((a,b)=>(a.fecha||'').localeCompare(b.fecha||''));
   const within=publications.filter(p=>p.fecha&&p.fecha.slice(0,10)>=from&&p.fecha.slice(0,10)<=to);
   const available=publications.filter(p=>(p.primeraObservacion||p.fecha||'').slice(0,10)<=to && (!p.fecha||p.fecha.slice(0,10)<=to));
   const latest=available.at(-1)||publications[0]||{};
   events.push({id,inicio:e.inicio,region:e.region,levels,max,dates,assetDates,within,latest});
 }
 events.sort((a,b)=>b.dates[0].localeCompare(a.dates[0])||a.id.localeCompare(b.id));
 const obs=Object.entries(data.cobertura||{}).filter(([d])=>d>=from&&d<=to).sort((a,b)=>a[0].localeCompare(b[0]));
 const today=hsToday(),end=to<today?to:today;
 const expected=end<from?0:Math.round((hsDate(end)-hsDate(from))/86400000)+1;
 return {events,byAsset,total,obs,expected,consultas:obs.reduce((n,[,c])=>n+c.consultas,0),
   nuevas:events.filter(e=>e.inicio&&e.inicio>=from&&e.inicio<=to).length,
   arrastre:events.filter(e=>e.inicio&&e.inicio<from).length,
   sinInicio:events.filter(e=>!e.inicio||e.inicio>to).length,
   publications:events.reduce((n,e)=>n+e.within.length,0),
   modifications:events.reduce((n,e)=>n+e.within.filter(p=>p.estado==='VIGENTE_ACTUALIZADA').length,0),
   cancellations:events.reduce((n,e)=>n+e.within.filter(p=>p.estado==='CANCELADA').length,0)};
}
function hsEscape(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function hsXml(s){return hsEscape(String(s??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,''))}
function hsOfficial(slug){return typeof slug==='string'&&/^[a-zA-Z0-9-]+$/.test(slug)?'https://senapred.cl/alerta/'+slug:''}
// Minimal standards-compliant XLSX (inline strings, actual ZIP records, no CDN).
function hsZip(files){
 const enc=new TextEncoder(),chunks=[],central=[];let offset=0,centralSize=0;
 const crc32=(bytes)=>{let crc=-1;for(const v of bytes){crc^=v;for(let k=0;k<8;k++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}return (crc^-1)>>>0};
 function header(n){const b=new Uint8Array(n),v=new DataView(b.buffer);return {b,u16:(o,x)=>v.setUint16(o,x,true),u32:(o,x)=>v.setUint32(o,x,true)}}
 for(const [name,contents] of Object.entries(files)){const n=enc.encode(name),b=enc.encode(contents),crc=crc32(b),h=header(30);
  h.u32(0,0x04034b50);h.u16(4,20);h.u16(6,0x800);h.u16(12,0x21);h.u32(14,crc);h.u32(18,b.length);h.u32(22,b.length);h.u16(26,n.length);
  chunks.push(h.b,n,b);
  const c=header(46);c.u32(0,0x02014b50);c.u16(4,20);c.u16(6,20);c.u16(8,0x800);c.u16(14,0x21);c.u32(16,crc);c.u32(20,b.length);c.u32(24,b.length);c.u16(28,n.length);c.u32(42,offset);central.push(c.b,n);centralSize+=46+n.length;offset+=30+n.length+b.length;
 }
 const e=header(22);e.u32(0,0x06054b50);e.u16(8,Object.keys(files).length);e.u16(10,Object.keys(files).length);e.u32(12,centralSize);e.u32(16,offset);
 const all=new Uint8Array(offset+centralSize+22);let at=0;for(const b of [...chunks,...central,e.b]){all.set(b,at);at+=b.length}return all;
}
function hsXlsx(sheets){
 const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',pkg='http://schemas.openxmlformats.org/package/2006/relationships',xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const files={
  '[Content_Types].xml':xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+sheets.map((s,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>',
  '_rels/.rels':xml+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':xml+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+hsXml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>',
  'xl/_rels/workbook.xml.rels':xml+'<Relationships xmlns="'+pkg+'">'+sheets.map((s,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'</Relationships>'};
 function col(i){let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s}
 sheets.forEach((s,i)=>{const n=s.rows.reduce((m,r)=>Math.max(m,r.length),1);
  files['xl/worksheets/sheet'+(i+1)+'.xml']=xml+'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"/></sheetViews><cols>'+Array.from({length:n},(_,j)=>'<col min="'+(j+1)+'" max="'+(j+1)+'" width="'+(s.widths?.[j]||22)+'" customWidth="1"/>').join('')+'</cols><sheetData>'+s.rows.map((r,k)=>'<row r="'+(k+1)+'">'+r.map((v,j)=>typeof v==='number'&&Number.isFinite(v)?'<c r="'+col(j)+(k+1)+'"><v>'+v+'</v></c>':'<c r="'+col(j)+(k+1)+'" t="inlineStr"><is><t xml:space="preserve">'+hsXml(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>';
 });return hsZip(files);
}
function hsSheets(r,from,to,notes,data,asset=''){
 const reportTitle='SENAPRED · GridVision (alertas observadas, no impacto confirmado)';
 const summary=[[reportTitle],['Desde',from,'Hasta',to],['Instalación',asset||'Todas'],['Consultas válidas',r.consultas,'Días observados',r.obs.length,'Días transcurridos',r.expected],['Última consulta archivada',data.ultimaConsulta||''],['Cobertura','La ausencia de registros no acredita ausencia de alertas.'],['Reconstrucción',data.ultimoCommit?'Historial Git procesado':'Muestra inicial de copias diarias'],[],['Instalación','Total','ATP / Verde','Amarilla','Roja'],['Alertas únicas',r.total.total,r.total.ATP,r.total.AMARILLA,r.total.ROJA],...Object.entries(r.byAsset).map(([a,v])=>[a,v.total,v.ATP,v.AMARILLA,v.ROJA]),[],['Nuevas',r.nuevas],['Arrastre',r.arrastre],['Inicio no confirmado',r.sinInicio],['Publicaciones del período observadas',r.publications],['Modificaciones observadas',r.modifications],['Cancelaciones explícitas observadas',r.cancellations]];
 const detail=[['ID de episodio','Región','Inicio declarado','Primera observación en período','Última observación en período','Instalación','Mayor nivel','Última publicación conocida al cierre','Fuente SENAPRED','Impacto operacional (local)']];
 const pubs=[['ID de episodio','Fecha publicación','Título','Nivel','Estado','Fuente SENAPRED']];
 for(const e of r.events){for(const [a,l] of Object.entries(e.levels))detail.push([e.id,e.region,e.inicio||'No confirmado',e.assetDates[a][0],e.assetDates[a].at(-1),a,HS_LEVEL_NAME[l],e.latest.titulo||'',hsOfficial(e.latest.url),HS_IMPACT[notes[e.id+'|'+a]||'']]);
 for(const p of e.within)pubs.push([e.id,p.fecha,p.titulo,HS_LEVEL_NAME[p.nivel]||p.nivel,p.estado,hsOfficial(p.url)])}
 return [{name:'Resumen',rows:summary,widths:[42,52,23,24,22,24]},{name:'Detalle',rows:detail,widths:[27,35,23,30,30,18,18,75,78,26]},{name:'Publicaciones',rows:pubs,widths:[27,30,80,18,26,78]},{name:'Cobertura',rows:[['Día','Consultas','Primera','Última','Brecha máx. interna (min)'],...r.obs.map(([d,c])=>[d,c.consultas,c.primera,c.ultima,c.maxBrechaMin])],widths:[18,18,32,32,30]}];
}
if(typeof module!=='undefined'&&module.exports)module.exports={hsRange,hsWeek,hsReport,hsSheets,hsXlsx,hsToday};
if(typeof document!=='undefined')(()=>{
 const $=id=>document.getElementById(id);
 const mode=$('mode'),from=$('from'),to=$('to'),asset=$('asset'),status=$('status'),body=$('report'),download=$('download');
 let data=null,current=null,notes={};
 try{const saved=JSON.parse(localStorage.getItem('gridvision-senapred-impacto-local-v1')||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))notes=saved}catch{}
 function setRange(m,a){mode.value=m;[from.value,to.value]=hsRange(m,a)}
 function lastWeek(){setRange('week',hsAdd(hsRange('week',hsToday())[0],-7))}
 lastWeek();
 function html(text){return hsEscape(text)}
 function update(){
   if(!data)return;
   const a=from.value,b=to.value;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(a)||!/^\d{4}-\d{2}-\d{2}$/.test(b)||a>b){status.className='notice error';status.textContent='Selecciona un intervalo de fechas válido.';body.hidden=true;download.disabled=true;return}
   const r=hsReport(data,a,b,asset.value);current=r;body.hidden=false;
   const startDays=Object.keys(data.cobertura||{}).sort(),latest=data.ultimaConsulta;
   let warning=[];
   if(!data.ultimoCommit)warning.push('Muestra histórica inicial; pendiente reconstrucción completa de las copias guardadas.');
   if(r.obs.length<r.expected)warning.push('Faltan registros en '+(r.expected-r.obs.length)+' día(s) del período transcurrido.');
   if(r.obs.some(([day,c])=>c.consultas<8||c.maxBrechaMin>180||(day<hsToday()&&(c.primera.slice(11,16)>'03:00'||c.ultima.slice(11,16)<'21:00'))))warning.push('Hay días con baja frecuencia de consulta o brechas; puede faltar alguna alerta.');
   if(b>hsToday())warning.push('Período aún no terminado.');
   if(r.expected===0)warning.push('Período futuro, sin observaciones.');
   if(!r.obs.length)warning.push('No hay observaciones disponibles para este intervalo; no equivale a cero alertas.');
   if(latest&&Date.now()-Date.parse(latest)>8*3600000)warning.push('El archivo histórico no tiene una actualización reciente.');
   if(data.omitidas)warning.push('Copias inválidas u omitidas durante la recuperación: '+data.omitidas+'.');
   status.className='notice'+(warning.length?' warning':'');
   status.textContent=(warning.join(' ')||'Historial de copias válidas actualizado. El conteo corresponde a alertas observadas, no a afectaciones reales.')+' Archivo desde '+hsFmt(startDays[0])+' · Última copia '+hsFmt(latest)+(latest?' '+latest.slice(11,16)+' h':'')+'.';
   const week=hsWeek(a);
   $('period-title').textContent=(mode.value==='week'?'Semana '+week[0]+' / '+week[1]+' · ':'')+hsFmt(a)+' – '+hsFmt(b);
   $('coverage').textContent=r.obs.length+' de '+r.expected+' días transcurridos con registros · '+r.consultas+' consultas';
   $('kpis').innerHTML=[['Total','total',''],['ATP / Verde','ATP','ATP'],['Amarilla','AMARILLA','AMARILLA'],['Roja','ROJA','ROJA']].map(([n,k,cls])=>'<div class="kpi"><strong class="'+cls+'">'+(r.obs.length?r.total[k]:'—')+'</strong><span>'+n+'</span></div>').join('');
   $('breakdown').innerHTML=r.obs.length?['Nuevas: '+r.nuevas,'Arrastre: '+r.arrastre,'Inicio no confirmado: '+r.sinInicio,'Publicaciones: '+r.publications,'Modificaciones: '+r.modifications,'Cancelaciones: '+r.cancellations].map(s=>'<span>'+s+'</span>').join(''):'';
   $('assets').innerHTML=Object.entries(r.byAsset).map(([name,v])=>'<tr><td>'+html(name)+'</td>'+['total','ATP','AMARILLA','ROJA'].map(l=>'<td class="level-count '+l+'">'+(r.obs.length?v[l]:'—')+'</td>').join('')+'</tr>').join('');
   $('results').textContent=r.events.length+' evento(s) observado(s)';
   $('events').innerHTML=r.events.length?r.events.map(e=>{
    const src=hsOfficial(e.latest.url);
    const facilities=Object.entries(e.levels).map(([n,l])=>html(n)+' ('+HS_LEVEL_NAME[l]+')').join(' · ');
    const inputs=Object.keys(e.levels).map(n=>{const key=e.id+'|'+n;const value=notes[key]||'';return '<label>'+html(n)+' <select data-impact="'+html(key)+'" aria-label="Impacto operacional local '+html(n)+'">'+Object.entries(HS_IMPACT).map(([k,v])=>'<option value="'+k+'"'+(value===k?' selected':'')+'>'+v+'</option>').join('')+'</select></label>'}).join('');
    return '<article class="event"><div class="event-top"><p class="event-title">'+html(e.latest.titulo||e.region)+'</p><span class="chip '+e.max+'">'+HS_LEVEL_NAME[e.max]+'</span></div><div class="event-meta"><span>Inicio: <strong>'+html(hsFmt(e.inicio))+'</strong></span><span>Observada: '+hsFmt(e.dates[0])+' – '+hsFmt(e.dates.at(-1))+'</span><span>'+html(e.region)+'</span></div><div class="event-meta"><strong>'+facilities+'</strong><span>'+e.within.length+' publicación(es) del período</span></div><div class="event-links">'+(src?'<a href="'+html(src)+'" target="_blank" rel="noopener noreferrer">Ver publicación SENAPRED ↗</a>':'')+'<span>Último registro: '+hsFmt(e.latest.fecha)+' '+html(e.latest.estado||'')+'</span></div><div class="impact"><span class="muted">Impacto local:</span>'+inputs+'</div></article>'
   }).join(''):'<div class="empty">'+(r.obs.length?'No se observaron alertas con cobertura sobre la selección.':'Sin datos registrados para la selección.')+'</div>';
   $('coverage-rows').innerHTML=r.obs.map(([d,c])=>'<tr><td>'+hsFmt(d)+'</td><td>'+c.consultas+'</td><td>'+html(c.primera.slice(11,16))+'</td><td>'+html(c.ultima.slice(11,16))+'</td><td>'+c.maxBrechaMin+' min</td></tr>').join('')||'<tr><td colspan="5">Sin registros</td></tr>';
   download.disabled=!r.obs.length;
   $('prev').disabled=mode.value==='custom';$('next').disabled=mode.value==='custom';
 }
 mode.addEventListener('change',()=>{if(mode.value!=='custom')setRange(mode.value,from.value||hsToday());update()});
 for(const el of [from,to])el.addEventListener('change',()=>{mode.value='custom';update()});
 asset.addEventListener('change',update);
 for(const [id,dir] of [['prev',-1],['next',1]])$(id).addEventListener('click',()=>{setRange(mode.value,hsMove(mode.value,from.value,dir));update()});
 $('last').addEventListener('click',()=>{lastWeek();update()});
 $('events').addEventListener('change',e=>{const target=e.target,key=target.dataset.impact;if(!key||!Object.hasOwn(HS_IMPACT,target.value))return;notes[key]=target.value;try{localStorage.setItem('gridvision-senapred-impacto-local-v1',JSON.stringify(notes))}catch{status.textContent+=' No fue posible guardar la evaluación local; se conserva solo mientras la página esté abierta.'}});
 download.addEventListener('click',()=>{if(!current||!data)return;try{
  const content=hsXlsx(hsSheets(current,from.value,to.value,notes,data,asset.value));
  const url=URL.createObjectURL(new Blob([content],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const a=document.createElement('a');a.href=url;a.download='SENAPRED_'+from.value+'_'+to.value+(asset.value?'_'+asset.value:'')+'.xlsx';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(e){status.className='notice error';status.textContent='No se pudo generar el Excel: '+e.message}});
 fetch('data/historial_senapred.json?t='+Date.now(),{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json()}).then(d=>{
  if(d.schema!==1||d.fuente!=='SENAPRED'||!d.eventos||!d.cobertura||!d.ultimaConsulta)throw Error('Archivo inválido');
  data=d;update()
 }).catch(e=>{status.className='notice error';status.textContent='No fue posible cargar el historial. Verifica la conexión o vuelve a intentar. '+e.message;body.hidden=true;download.disabled=true});
})();
