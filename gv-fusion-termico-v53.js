/* Portal Pecket Energy V5.3.2: mismo snapshot del dialogo existente. */
(() => {
  'use strict';
  const IDS = Object.freeze({
    techo: ['1000000036085062','1000000036085063','1000000036085064','1000000036085065'],
    paidahuen: ['1000000038719723','1000000038719725','1000000038719724','1000000038719722'],
    'santa-leonides': ['1000000060164236'],
    'santa-berta': ['1000000060210344','1000000060210345']
  });
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const format = (v, decimals=1) => v.toLocaleString('es-CL', {minimumFractionDigits:decimals,maximumFractionDigits:decimals});
  function summarize(data,id,historical=false,now=Date.now(),online=true) {
    const ids=IDS[id]; if(!ids) return null;
    const stamp=typeof data?.actualizado_en==='string'?Date.parse(data.actualizado_en):NaN;
    const reportedAge=data?.edad_dato_segundos;
    const age=now-stamp;
    const fresh=!historical && online && data?.datos_desactualizados!==true && finite(reportedAge) && reportedAge>=0 && reportedAge<=720 && Number.isFinite(stamp) && age>=-120000 && age<=720000;
    const list=Array.isArray(data?.inversores)?data.inversores:[];
    const rows=ids.map((key,n)=>{
      const matches=list.filter(v=>v && String(v.devId)===key);
      const v=matches.length===1?matches[0]:null;
      const t=finite(v?.temperatura_c)?v.temperatura_c:null;
      const valid=fresh && v?.telemetria===true && t!==null && t!==0;
      return {key,label:'Inversor '+(n+1),temperature:t,power:finite(v?.potencia_kw)?v.potencia_kw:null,valid,
        state:matches.length>1?'ID duplicado · no verificable':t===null?'Sin dato térmico':t===0?'Cero reportado · no verificado':valid?'Lectura reciente (API)':historical||!fresh?'Histórico / no vigente':'Telemetría no verificada'};
    });
    const validRows=rows.filter(r=>r.valid);
    const max=validRows.length?Math.max(...validRows.map(r=>r.temperature)):null;
    return {rows,expected:ids.length,count:validRows.length,max,stamp,fresh,unknown:list.filter(v=>v && !ids.includes(String(v.devId))).length};
  }
  const make=(tag,text,style)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(style)e.style.cssText=style;return e;};
  let timer=null;
  function paint(parent,data,id,historical=false){
    if(!IDS[id])return;
    if(timer!==null){clearInterval(timer);timer=null;}
    const panel=make('section',undefined,'margin:12px 0;padding:14px;border:1px solid #365a73;border-radius:12px;background:#102b3d;color:#e3f4ff;display:grid;gap:10px');
    panel.id='gv-fusion-termico-v53'; panel.setAttribute('aria-label','Monitoreo térmico FusionSolar');
    const render=()=>{
      const s=summarize(data,id,historical,Date.now(),navigator.onLine);
      panel.replaceChildren();
      const header=make('div',undefined,'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap');
      header.append(make('strong','MONITOREO TÉRMICO · HUAWEI V5.3.2','font-size:12px;color:#a1cde6'),make('span',`${s.count}/${s.expected} lecturas vigentes`,'font-size:12px;color:#c3dce9'));panel.append(header);
      panel.append(make('strong',s.max===null?'Temperatura máxima vigente: --':`Temperatura máxima ${s.count<s.expected?'parcial ':''}: ${format(s.max)} °C`,'font-size:20px;color:#e1f1fc'));
      const grid=make('div',undefined,'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr));gap:8px');
      for(const r of s.rows){
        const card=make('div',undefined,'border:1px solid #45647b;border-radius:9px;padding:10px;display:grid;gap:5px;min-width:0;background:#143649');
        card.append(make('strong',r.label,'font-size:12px;color:#b9d7e8'),make('strong',r.temperature===null?'-- °C':format(r.temperature)+' °C','font-size:24px;color:'+(r.valid?'#e1f3fc':'#a8b8c3')),
          make('small',r.state,'font-size:11px;color:#bfd0da'),make('small',r.power===null?'Potencia no informada':`Potencia ${r.valid?'API':'reportada'}: ${format(r.power,2)} kW`,'font-size:11px;color:#b9d7e8'),make('small','ID: '+r.key,'font-size:10px;overflow-wrap:anywhere;color:#b9d7e8'));
        grid.append(card);
      }
      panel.append(grid);
      const stamp=Number.isFinite(s.stamp)?new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'medium',hour12:false}).format(new Date(s.stamp)):'No informada';
      panel.append(make('small','Actualización del servidor: '+stamp+' · Hora de consulta, no de medición del inversor.','font-size:11px;color:#b9d7e8'),make('small','Sin umbrales térmicos de alarma validados. Reabra Ver equipos para obtener la última consulta disponible.','font-size:11px;color:#b9d7e8'));
      if(s.unknown)panel.append(make('small','Inventario: '+s.unknown+' equipo(s) no reconocido(s); revisar identificación.','font-size:11px;color:#b9d7e8'));
    };
    parent.append(panel);render();
    timer=setInterval(()=>{if(!panel.isConnected||!panel.closest('dialog')?.open){clearInterval(timer);timer=null;return;}render();},15000);
  }
  window.GVFusionTermicoV53=Object.freeze({paint,summarize});
})();
