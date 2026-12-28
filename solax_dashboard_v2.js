/* Lo Aguirre V2.3: canvas and statistics from one validated snapshot; no network calls. */
(function (root) {
  'use strict';
  const DEVICES = [
    {label:'INV 60 kW', nominal:60, color:'#43c6f5'},
    {label:'INV 40 kW', nominal:40, color:'#ffb054'},
    {label:'INV 50 kW', nominal:50, color:'#a4dc56'}
  ];
  const METRICS = {
    inverterTemperature:['Temperatura','°C',1], potencia_kw:['Potencia activa','kW',2],
    acVoltage1:['Tensión L1','V',1],acVoltage2:['Tensión L2','V',1],acVoltage3:['Tensión L3','V',1],
    acCurrent1:['Corriente L1','A',2],acCurrent2:['Corriente L2','A',2],acCurrent3:['Corriente L3','A',2],
    gridFrequency:['Frecuencia de red','Hz',2],acFrequency1:['Frecuencia L1','Hz',2],acFrequency2:['Frecuencia L2','Hz',2],acFrequency3:['Frecuencia L3','Hz',2],totalPowerFactor:['Factor de potencia total','',3]
  };
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const analyticalTemp = r => r.zero === true || !finite(r.inverterTemperature) ? null : r.inverterTemperature;
  const getValue = (r, field, raw) => field === 'inverterTemperature' && !raw ? analyticalTemp(r) : finite(r[field]) ? r[field] : null;
  function pearson(pairs) {
    if(pairs.length < 2) return null;
    const x=pairs.reduce((s,p)=>s+p[0],0)/pairs.length, y=pairs.reduce((s,p)=>s+p[1],0)/pairs.length;
    let xx=0,yy=0,xy=0;
    for(const [a,b] of pairs){xx+=(a-x)**2;yy+=(b-y)**2;xy+=(a-x)*(b-y);}
    const d=Math.sqrt(xx*yy);return d?Math.max(-1,Math.min(1,xy/d)):null;
  }
  function summary(rows) {
    const temps=rows.filter(r=>analyticalTemp(r)!==null);
    const values=temps.map(analyticalTemp), power=rows.filter(r=>finite(r.potencia_kw));
    const pairs=temps.filter(r=>finite(r.potencia_kw)&&r.potencia_kw>0).map(r=>[r.potencia_kw,analyticalTemp(r)]);
    const max=values.length?Math.max(...values):null;
    return {count:rows.length,valid:temps.length,zero:rows.filter(r=>r.zero===true).length,missing:rows.filter(r=>!finite(r.inverterTemperature)).length,
      powerCount:power.length, powerMax:power.length?Math.max(...power.map(r=>r.potencia_kw)):null,
      min:values.length?Math.min(...values):null,mean:values.length?values.reduce((s,x)=>s+x,0)/values.length:null,max,
      first:max===null?null:Math.min(...temps.filter(r=>analyticalTemp(r)===max).map(r=>r.ms)),pairCount:pairs.length,r:pearson(pairs)};
  }
  function within(rows,a,b){return rows.filter(r=>r.ms>=a&&r.ms<=b);}
  // Split on a missing point or a long gap. Never invent synthetic readings.
  function segments(rows,field,raw,interval){
    const out=[];let seq=[],last=null;
    for(const row of rows){const v=getValue(row,field,raw);if(v===null){if(seq.length)out.push(seq);seq=[];last=null;continue;}
      if(last!==null&&row.ms-last>interval*60000*1.5){if(seq.length)out.push(seq);seq=[];}
      seq.push({ms:row.ms,value:v,row});last=row.ms;
    }if(seq.length)out.push(seq);return out;
  }
  function nearest(rows,t,tolerance){
    if(!rows.length)return null;let lo=0,hi=rows.length;
    while(lo<hi){const m=(lo+hi)>>1;if(rows[m].ms<t)lo=m+1;else hi=m;}
    const opts=[rows[lo],rows[lo-1]].filter(Boolean).sort((a,b)=>Math.abs(a.ms-t)-Math.abs(b.ms-t));
    return opts.length&&Math.abs(opts[0].ms-t)<=tolerance?opts[0]:null;
  }
  function fitRange(a,b,start,end,minSpan){
    const span=Math.min(end-start,Math.max(minSpan,b-a));let center=(a+b)/2, left=center-span/2;
    left=Math.max(start,Math.min(end-span,left));return [Math.round(left),Math.round(left+span)];
  }
  function bounds(values,field){
    if(!values.length)return [0,1,0.2];
    let low=Math.min(...values),high=Math.max(...values);
    // Keep a zero reference for load/power; preserve resolution for electrical data.
    if(['potencia_kw','acCurrent1','acCurrent2','acCurrent3','load'].includes(field))low=Math.min(0,low);
    if(low===high){const p=Math.max(Math.abs(low)*0.02,field==='totalPowerFactor'?0.01:0.5);low-=p;high+=p;}
    const span=high-low,rough=span/5,pow=10**Math.floor(Math.log10(rough));
    const factor=[1,2,2.5,5,10].find(v=>v*pow>=rough)||10,step=factor*pow;
    let min=Math.floor(low/step)*step,max=Math.ceil(high/step)*step;
    if(max<=min)max=min+step;return [min,max,step];
  }
  const effectiveSelection=(global,local)=>global.map((v,i)=>Boolean(v&&local[i]));
  const plotWindow=(local,a,b,minSpan)=>local?fitRange(local[0],local[1],a,b,Math.min(minSpan,b-a)):[a,b];
  function zoomAxes(view,base,factor){
    const one=(lo,hi,baseLo,baseHi)=>{const span=Math.max((baseHi-baseLo)*.01,Math.min(baseHi-baseLo,(hi-lo)*factor));const x=Math.max(baseLo,Math.min(baseHi-span,(lo+hi-span)/2));return [x,x+span];};
    return [...one(view[0],view[1],base[0],base[1]),...one(view[2],view[3],base[2],base[3])];
  }
  const api={DEVICES,METRICS,analyticalTemp,summary,pearson,within,segments,nearest,fitRange,bounds,effectiveSelection,plotWindow,zoomAxes};
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(!root||!root.document)return;
  const doc=root.document,$=id=>doc.getElementById(id);
  const source=$('gv-dashboard-data');if(!source)return;
  const snapshot=JSON.parse(source.textContent),start=snapshot.start,end=snapshot.end,interval=snapshot.interval;
  const all=DEVICES.map((d,i)=>snapshot.rows.filter(r=>r.eq===i).sort((a,b)=>a.ms-b.ms));
  const timeFormat=new Intl.DateTimeFormat('es-CL',{timeZone:snapshot.zone,dateStyle:'short',timeStyle:'medium',hour12:false});
  const tickFormat=new Intl.DateTimeFormat('es-CL',{timeZone:snapshot.zone,day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const time=ms=>finite(ms)?timeFormat.format(new Date(ms)):'—';
  const fmt=(n,d=1)=>finite(n)?n.toLocaleString('es-CL',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
  const count=n=>Number.isInteger(n)?n.toLocaleString('es-CL'):'—';
  const fmtTick=n=>Math.abs(n)<1e-9?'0':n.toLocaleString('es-CL',{maximumFractionDigits:4});
  const chosen=[true,true,true],minSpan=Math.min(end-start,interval*60000*2);
  let a=start,b=end,hover=null,drag=null,queued=false,printing=false,scatterPoints=[],scatterDrag=null,visualScale=1,readingDirty=false,scatterSelected=null;
  const raw=()=>$('raw-temp').checked,field=()=>$('metric').value,relative=()=>$('scatter-mode').value==='relative';
  const make=(tag,value,cls)=>{const e=doc.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;};
  const createPlot=(id,field)=>({id,field,canvas:$(id+'-chart'),readout:$(id+'-readout'),scope:$(id+'-scope'),tools:$(id+'-tools'),mask:[true,true,true],local:null,range:[a,b],rows:[[],[],[]],selected:[true,true,true],controls:{}});
  const tcharts=[createPlot('temp',()=> 'inverterTemperature'),createPlot('power',()=> 'potencia_kw'),createPlot('metric',field)];
  const sp=createPlot('scatter',null),charts=[...tcharts,sp];sp.axes=null;sp.baseAxes=null;sp.currentAxes=null;
  const colors=()=>printing?['#006f9f','#b65d00','#3c7719']:DEVICES.map(d=>d.color);
  const selectedLabels=mask=>DEVICES.filter((_,i)=>mask[i]).map(d=>d.label).join(' · ')||'Ningún inversor';
  function updatePlot(plot){
    plot.selected=effectiveSelection(chosen,plot.mask);plot.range=plotWindow(plot.local,a,b,minSpan);
    plot.rows=all.map((rr,i)=>plot.selected[i]?within(rr,...plot.range):[]);plot.renderData=null;
  }
  function updateScope(plot){
    const w=plot.range;plot.scope.replaceChildren(make('span',plot===sp?'Período general · ':plot.local?'Zoom independiente · ':'Zoom general · ','scope-emphasis'),make('span',time(w[0])+' — '+time(w[1])+' · '));
    for(let i=0;i<3;i++)if(plot.selected[i]){const legend=make('span',undefined,'scope-device');legend.append(make('span',undefined,'scope-dot series-'+i),make('span',DEVICES[i].label));plot.scope.append(legend);}
    if(!plot.selected.some(Boolean))plot.scope.append(make('span','Ningún inversor'));
    if(plot===sp&&sp.axes){const xUnit=relative()?' %':' kW';plot.scope.append(make('span',' | Ejes: '+fmt(sp.axes[0],1)+'–'+fmt(sp.axes[1],1)+xUnit+'; '+fmt(sp.axes[2],1)+'–'+fmt(sp.axes[3],1)+' °C'));}
    for(let i=0;i<3;i++){plot.controls.checks[i].checked=chosen[i]&&plot.mask[i];plot.controls.checks[i].disabled=!chosen[i];}
    if(plot!==sp){const [lo,hi]=plot.range;plot.controls.plus.disabled=hi-lo<=Math.min(minSpan,b-a)+1;plot.controls.minus.disabled=hi-lo>=b-a-1;plot.controls.left.disabled=lo<=a;plot.controls.right.disabled=hi>=b;plot.controls.reset.disabled=!plot.local;}
    else {const valid=!!sp.baseAxes;plot.controls.plus.disabled=!valid||!scatterPoints.length;plot.controls.minus.disabled=!sp.axes;plot.controls.reset.disabled=!sp.axes;}
  }
  function makeTools(plot){
    const group=make('div',undefined,'local-group');group.append(make('span','Inversores','local-label'));plot.controls.checks=[];
    DEVICES.forEach((d,i)=>{const label=make('label',undefined,'choice'),check=make('input'),dot=make('span',undefined,'dot');check.type='checkbox';check.checked=true;check.setAttribute('aria-label',plot.id+' '+d.label);dot.style.background=d.color;label.append(check,dot,make('span',d.nominal+' kW'));check.addEventListener('change',()=>{plot.mask[i]=check.checked;if(plot===sp)sp.axes=null;refresh();});plot.controls.checks.push(check);group.append(label);});
    const actions=make('div',undefined,'local-group');actions.append(make('span',plot===sp?'Zoom de ejes':'Zoom temporal','local-label'));
    const add=(id,text,title,fn)=>{const button=make('button',text);button.type='button';button.setAttribute('aria-label',title);button.addEventListener('click',fn);plot.controls[id]=button;actions.append(button);};
    if(plot===sp){add('plus','+','Acercar ejes de dispersión',()=>setScatterZoom(.5));add('minus','−','Alejar ejes de dispersión',()=>setScatterZoom(2));add('reset','Restablecer','Restablecer ejes de dispersión',()=>{sp.axes=null;refresh();});}
    else{
      add('plus','+','Acercar gráfico '+plot.id,()=>{const [lo,hi]=plot.range,s=(hi-lo)*.25;setLocal(plot,lo+s,hi-s);});
      add('minus','−','Alejar gráfico '+plot.id,()=>{const [lo,hi]=plot.range,s=(hi-lo)*.5;setLocal(plot,lo-s,hi+s);});
      add('left','←','Desplazar gráfico a la izquierda',()=>{const [lo,hi]=plot.range,s=(hi-lo)*.5;setLocal(plot,lo-s,hi-s);});
      add('right','→','Desplazar gráfico a la derecha',()=>{const [lo,hi]=plot.range,s=(hi-lo)*.5;setLocal(plot,lo+s,hi+s);});
      add('reset','Vincular','Restablecer zoom al rango general',()=>{plot.local=null;refresh();});
    }
    add('expand','Ampliar','Ampliar gráfico '+plot.id,()=>openView(plot.id,plot.controls.expand));
    plot.controls.expand.className='expand';
    add('clear','Limpiar lectura','Limpiar lectura fijada',clearReadings);plot.controls.clear.className='mobile-only';
    plot.tools.append(group,actions);
  }
  for(const c of charts)makeTools(c);

  // Move the actual chart nodes, never duplicate datasets or reset local masks/windows.
  const dialog=$('compare-dialog'),grid=$('compare-grid'),first=$('compare-first'),second=$('compare-second');
  let view=null,returnFocus=null,fullscreenOwned=false,compareDetails=false,mobileFilters=false;
  function setVisualScale(value){
    const n=Number(value);if(![.75,1,1.25,1.5,2].includes(n))return;
    visualScale=n;doc.documentElement.style.setProperty('--chart-scale',String(n));
    $('visual-scale').value=String(n);$('compare-scale').value=String(n);drag=null;scatterDrag=null;queueDraw();
  }
  function restoreCharts(){for(const c of charts)$(c.id+'-home').append($(c.id+'-article'));}
  function safePair(changed){
    if(first.value===second.value){const other=changed===first?second:first;other.value=charts.find(c=>c.id!==first.value).id;}
    return [first.value,second.value];
  }
  function renderView(changed){
    if(!view)return;restoreCharts();
    const keys=view==='compare'?safePair(changed):[view];
    grid.className='compare-grid'+(keys.length===1?' single':'')+(compareDetails?' show-details':'');
    for(const k of keys)grid.append($(k+'-article'));
    drag=null;scatterDrag=null;queueDraw();
  }
  $('mobile-filters-toggle').addEventListener('click',()=>{
    mobileFilters=!mobileFilters;
    $('global-filter-grid').className='filtergrid'+(mobileFilters?'':' mobile-collapsed');
    $('mobile-filters-toggle').textContent=mobileFilters?'Ocultar filtros generales':'Mostrar filtros generales';
    $('mobile-filters-toggle').setAttribute('aria-expanded',String(mobileFilters));
  });
  $('compare-details').addEventListener('click',()=>{
    compareDetails=!compareDetails;
    $('compare-details').textContent=compareDetails?'Vista compacta':'Mostrar controles';
    $('compare-details').setAttribute('aria-pressed',String(compareDetails));
    grid.className='compare-grid'+(view!=='compare'?' single':'')+(compareDetails?' show-details':'');
    queueDraw();
  });
  function fullscreenLabel(){
    $('compare-fullscreen').textContent=doc.fullscreenElement?'Salir de pantalla completa':'Pantalla completa';
  }
  function openView(kind,trigger){
    if(view)return;returnFocus=trigger;view=kind;
    $('compare-title').textContent=kind==='compare'?'Comparar gráficos':'Vista ampliada';
    $('compare-choices').hidden=kind!=='compare';$('compare-tip').hidden=kind!=='compare';
    renderView();dialog.showModal();fullscreenLabel();$('compare-close').focus();queueDraw();
  }
  function finishView(){
    if(!view)return;view=null;restoreCharts();drag=null;scatterDrag=null;
    if(fullscreenOwned&&doc.fullscreenElement&&doc.exitFullscreen)doc.exitFullscreen().catch(()=>{});
    fullscreenOwned=false;fullscreenLabel();
    if(returnFocus)returnFocus.focus();returnFocus=null;queueDraw();
  }
  function closeView(){if(dialog.open)dialog.close();finishView();}
  $('visual-scale').addEventListener('change',e=>setVisualScale(e.target.value));
  $('compare-scale').addEventListener('change',e=>setVisualScale(e.target.value));
  $('chart-layout').addEventListener('change',e=>{$('trend-grid').className='charts'+(e.target.value==='single'?' single':'');queueDraw();});
  $('compare-open').addEventListener('click',()=>openView('compare',$('compare-open')));
  first.addEventListener('change',()=>renderView(first));second.addEventListener('change',()=>renderView(second));
  $('compare-close').addEventListener('click',closeView);
  dialog.addEventListener('close',finishView);dialog.addEventListener('cancel',e=>{e.preventDefault();closeView();});
  if(!doc.documentElement.requestFullscreen||!doc.exitFullscreen)$('compare-fullscreen').hidden=true;
  $('compare-fullscreen').addEventListener('click',async()=>{
    try{
      if(doc.fullscreenElement){await doc.exitFullscreen();fullscreenOwned=false;}
      else {await doc.documentElement.requestFullscreen();if(view)fullscreenOwned=true;else if(doc.fullscreenElement)await doc.exitFullscreen();}
    }catch(_){/* the full-window dialog remains available if fullscreen is denied */}
    fullscreenLabel();queueDraw();
  });
  doc.addEventListener('fullscreenchange',()=>{if(!doc.fullscreenElement)fullscreenOwned=false;fullscreenLabel();queueDraw();});
  $('compare-print').addEventListener('click',()=>{closeView();root.print();});

  function readingTile(label,value,detail,color,quality){const box=make('div',undefined,'reading-card');if(color)box.style.setProperty('--series',color);box.append(make('div',label,'series-name'),make('strong',value,'reading-value'),make('small',detail));if(quality)box.append(make('span',quality,'reading-quality'));return box;}
  function readoutHeader(el,title,info){const h=make('div',undefined,'reading-header');h.append(make('strong',title),make('span',info));el.replaceChildren(h);const grid=make('div',undefined,'reading-grid');el.append(grid);return grid;}
  function clearReadings(){hover=null;scatterSelected=null;scatterReadout(null);scheduleReadings();}
  function scheduleReadings(){readingDirty=true;queueDraw();}
  function touchReadouts(){
    for(const c of tcharts){const f=c.field(),meta=METRICS[f],inRange=hover!==null&&hover>=c.range[0]&&hover<=c.range[1];
      c.readout.setAttribute('data-idle',String(!inRange));const grid=readoutHeader(c.readout,inRange?'Lectura de referencia: '+time(hover):'Lecturas por inversor',inRange?'Hora del cursor · no interpolada':hover===null?'Toca o mueve el cursor sobre la curva':'Cursor fuera de esta ventana');
      for(let i=0;i<3;i++)if(c.selected[i]){
        const r=inRange?nearest(c.rows[i],hover,interval*60000*.76):null,v=r?getValue(r,f,raw()):null;
        const val=v===null?'—':fmt(v,meta[2])+(meta[1]?' '+meta[1]:'');
        const detail=r?'Registro: '+time(r.ms):inRange?'Sin muestra cercana':'Sin lectura seleccionada';
        const qual=r&&f==='inverterTemperature'&&r.zero?'Cero térmico no verificable':r&&v===null?'Sin lectura válida':'';
        grid.append(readingTile(DEVICES[i].label,val,detail,DEVICES[i].color,qual));
      }if(!c.selected.some(Boolean))grid.append(make('p','Sin inversores seleccionados','empty'));
    }
  }
  function scatterReadout(point){const el=sp.readout;if(!point){el.replaceChildren(make('div','Toca o acerca el cursor a un punto para ver su registro.','reading-header'));return;}
    const r=point.r,d=DEVICES[point.i],grid=readoutHeader(el,d.label,time(r.ms));grid.append(readingTile('Temperatura',fmt(r.inverterTemperature)+' °C','Muestra válida',d.color),readingTile('Potencia AC',fmt(r.potencia_kw,2)+' kW','Mismo registro',d.color),readingTile('Carga nominal',fmt(r.potencia_kw/d.nominal*100,1)+' %','Potencia / '+d.nominal+' kW',d.color));
  }
  function tableRow(tbody,values){const tr=make('tr');for(const v of values)tr.append(make('td',v));tbody.append(tr);}
  function refresh(){
    const visible=all.map((rr,i)=>chosen[i]?within(rr,a,b):[]),stats=visible.map(summary);hover=null;scatterPoints=[];for(const c of charts)updatePlot(c);
    const cards=$('cards'),corr=$('corr-body'),quality=$('quality-body');cards.replaceChildren();corr.replaceChildren();quality.replaceChildren();
    let total=0,zeros=0,active=0;scatterSelected=null;
    for(let i=0;i<3;i++)if(chosen[i]){
      active++;const d=DEVICES[i],s=stats[i];total+=s.count;zeros+=s.zero;
      const card=make('article',undefined,'kcard'),head=make('div',undefined,'khead'),dot=make('span',undefined,'dot');dot.style.background=d.color;head.append(dot,make('span',d.label));
      card.append(head,make('div',s.max===null?'—':fmt(s.max)+' °C','big'),make('small','Temperatura máxima · '+(s.first===null?'sin dato':time(s.first))));
      const metrics=make('div',undefined,'kmetrics');for(const [label,value] of [['Temperatura media',s.mean===null?'—':fmt(s.mean)+' °C'],['Temperatura mínima',s.min===null?'—':fmt(s.min)+' °C'],['Potencia máxima',s.powerMax===null?'—':fmt(s.powerMax,2)+' kW'],['Pares en generación',count(s.pairCount)]]){
        const item=make('div');item.append(make('span',label),make('b',value));metrics.append(item);
      }card.append(metrics);cards.append(card);
      const expected=(b-a)/(interval*60000);tableRow(quality,[d.label,count(s.count),count(s.valid),count(s.zero),count(s.missing),count(s.powerCount),expected>0?fmt(s.count/expected*100,1)+' %':'—']);
    }
    for(let i=0;i<3;i++)if(sp.selected[i]){const s=summary(sp.rows[i]);tableRow(corr,[DEVICES[i].label,count(s.pairCount),fmt(s.r,3),fmt(s.max),time(s.first)]);}
    $('no-selection').hidden=active>0;$('summary-count').textContent=count(total)+' registros · '+active+'/3 inversores';
    $('quality-note').textContent=`${count(zeros)} ceros térmicos no verificables en la ventana. Cobertura nominal = registros ÷ (duración / intervalo); puede exceder 100 % por muestreo en ambos extremos y no equivale a disponibilidad operacional.`;
    const q=snapshot.counters||{};$('snapshot-counters').textContent=`Validación del respaldo completo (antes de filtros): ${count(q.sin_fecha)} sin fecha válida · ${count(q.fuera_intervalo)} fuera de intervalo · ${count(q.duplicados_conflictivos)} duplicados conflictivos. Respaldo finalizado: ${time(snapshot.completed)}.`+ (q.horas_corregidas==null?' Respaldo anterior: horario sin validar.':` Horario: ${count(q.horas_corregidas)} ajustados · ${count(q.horas_sin_local)} sin fecha local · ${count(q.horas_no_verificables)} descartados por inconsistencia.`);
    $('temp-mode').textContent=raw()?'Modo reportado: incluye ceros no verificables; las estadísticas siguen depuradas.':'Análisis depurado: ceros no verificables omitidos.';
    const m=METRICS[field()];$('metric-title').textContent=m[0]+(m[1]?' ('+m[1]+')':'');$('metric-chart').setAttribute('aria-label',m[0]+' por inversor');
    $('from-label').textContent=time(a);$('to-label').textContent=time(b);$('from').value=Math.round((a-start)/(end-start)*1000);$('to').value=Math.round((b-start)/(end-start)*1000);
    $('window-label').textContent=time(a)+' — '+time(b)+' · '+count(total)+' registros visibles';$('mobile-selection').textContent=selectedLabels(chosen)+' · '+(raw()?'Ceros térmicos reportados':'Temperatura depurada');$('print-global').textContent='Filtro general: '+selectedLabels(chosen)+' · '+(raw()?'modo térmico reportado':'modo térmico depurado');
    $('zoom-in').disabled=b-a<=minSpan+1;$('zoom-out').disabled=b-a>=end-start-1;$('pan-left').disabled=a<=start;$('pan-right').disabled=b>=end;
    scatterReadout(null);touchReadouts();for(const c of charts)updateScope(c);queueDraw();
  }
  function setRange(x,y){[a,b]=fitRange(x,y,start,end,minSpan);for(const c of tcharts)c.local=null;sp.axes=null;refresh();}
  function setLocal(plot,x,y){plot.local=fitRange(x,y,a,b,Math.min(minSpan,b-a));if(plot.local[0]===a&&plot.local[1]===b)plot.local=null;refresh();}
  function setScatterZoom(factor){if(!sp.baseAxes||!sp.currentAxes)return;const box=zoomAxes(sp.currentAxes,sp.baseAxes,factor);sp.axes=box.every((v,i)=>Math.abs(v-sp.baseAxes[i])<1e-8)?null:box;scatterSelected=null;scatterReadout(null);queueDraw();}
  function queueDraw(){if(!queued){queued=true;root.requestAnimationFrame(()=>{queued=false;if(readingDirty){readingDirty=false;touchReadouts();}drawAll();});}}
  function geometry(w,h){
    const scale=printing?1:visualScale,font=Math.max(10,Math.min(12*scale,Math.max(10,w/25))),left=Math.min(w*.26,(w<420?48:66)*scale),right=w-Math.min(w*.09,15*scale),top=17*scale,bottom=h-45*scale;
    return {left,right,top,bottom,font,scale};
  }
  function frame(canvas){
    const r=canvas.getBoundingClientRect(),w=Math.max(1,r.width),h=Math.max(1,r.height),ratio=printing?2:Math.min(root.devicePixelRatio||1,root.matchMedia&&root.matchMedia("(pointer: coarse)").matches?1.5:2);
    if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
    const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
    if(printing){ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);}
    return {ctx,w,h,...geometry(w,h)};
  }
  function niceStep(min,max){const rough=(max-min)/5,p=10**Math.floor(Math.log10(rough));return ([1,2,2.5,5,10].find(v=>v*p>=rough)||10)*p;}
  function axis(f,ymin,ymax,step,xlabels,unit){
    const {ctx,left,right,top,bottom,w}=f,Y=v=>bottom-(v-ymin)/(ymax-ymin)*(bottom-top);
    ctx.font=f.font+'px system-ui';ctx.textBaseline='middle';ctx.textAlign='right';ctx.lineWidth=1;
    const skip=Math.max(1,Math.ceil((f.font+3)*(ymax-ymin)/(Math.max(1,bottom-top)*step)));step*=skip;const first=Math.ceil(ymin/step-1e-9)*step;
    for(let j=0;j<20;j++){const v=first+j*step;if(v>ymax+step/1000)break;const y=Y(v);ctx.strokeStyle=printing?'#cbd6de':'#294252';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.fillStyle=printing?'#304c5c':'#ccdce5';ctx.fillText(fmtTick(v),left-8*f.scale,y);}
    ctx.textAlign='center';ctx.textBaseline='top';for(const [x,label] of xlabels){ctx.strokeStyle=printing?'#e0e8ed':'#213a4a';ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();ctx.fillStyle=printing?'#344f60':'#c1d5e1';ctx.fillText(label,Math.max(42*f.scale,Math.min(w-43*f.scale,x)),bottom+9*f.scale);}
    if(unit){ctx.fillStyle=printing?'#334d5c':'#b7d4e4';ctx.textAlign='left';ctx.fillText(unit,left,0);}return Y;
  }
  function emptyPlot(f,message){f.ctx.font=(f.font+1)+'px system-ui';f.ctx.fillStyle=printing?'#365060':'#b8cfdb';f.ctx.textAlign='center';f.ctx.textBaseline='middle';f.ctx.fillText(message,(f.left+f.right)/2,(f.top+f.bottom)/2);}
  function timePlot(item){
    const f=frame(item.canvas),{ctx,left,right,top,bottom}=f,k=item.field(),meta=METRICS[k],[loTime,hiTime]=item.range;
    if(!item.renderData){
      const parts=item.rows.map(rr=>segments(rr,k,raw(),interval)),vals=parts.flatMap(p=>p.flatMap(seq=>seq.map(x=>x.value)));
      item.renderData={parts,hasValues:vals.length>0,limits:bounds(vals,k)};
    }
    const {parts,hasValues,limits}=item.renderData;
    const [lo,hi,step]=limits,X=t=>left+(t-loTime)/(hiTime-loTime)*(right-left);
    const ticks=Math.max(1,Math.min(6,Math.floor((right-left)/(118*f.scale)))),labels=[];for(let i=0;i<=ticks;i++){const t=loTime+(hiTime-loTime)*i/ticks;labels.push([X(t),tickFormat.format(new Date(t))]);}
    const Y=axis(f,lo,hi,step,labels,meta[1]);if(!hasValues){emptyPlot(f,'Sin lecturas para esta variable');return;}
    const cs=colors(),showHover=!printing&&hover!==null&&hover>=loTime&&hover<=hiTime;
    ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
    for(let i=0;i<3;i++){
      ctx.strokeStyle=cs[i];ctx.fillStyle=cs[i];ctx.lineWidth=printing?1.4:1.8*Math.sqrt(f.scale);ctx.lineJoin='round';
      for(const seq of parts[i]){ctx.beginPath();ctx.moveTo(X(seq[0].ms),Y(seq[0].value));for(let j=1;j<seq.length;j++)ctx.lineTo(X(seq[j].ms),Y(seq[j].value));ctx.stroke();if(seq.length===1||hiTime-loTime<=interval*60000*15)for(const p of seq){ctx.beginPath();ctx.arc(X(p.ms),Y(p.value),2.5,0,Math.PI*2);ctx.fill();}}
      if(k==='inverterTemperature'&&raw())for(const r of item.rows[i])if(r.zero){ctx.fillStyle=printing?'#b66e00':'#f4bc65';ctx.fillRect(X(r.ms)-1.5,Y(r.inverterTemperature)-1.5,3,3);}
      if(showHover){const r=nearest(item.rows[i],hover,interval*60000*.76),v=r?getValue(r,k,raw()):null;if(v!==null){ctx.fillStyle=cs[i];ctx.beginPath();ctx.arc(X(r.ms),Y(v),4.5,0,Math.PI*2);ctx.fill();}}
    }
    if(showHover){ctx.strokeStyle='#d8e8f1';ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(X(hover),top);ctx.lineTo(X(hover),bottom);ctx.stroke();ctx.setLineDash([]);}
    if(!printing&&drag&&drag.item===item){const x=X(Math.min(drag.start,drag.end)),width=Math.abs(X(drag.end)-X(drag.start));ctx.fillStyle='rgba(67,198,245,.18)';ctx.fillRect(x,top,width,bottom-top);}ctx.restore();
  }
  function scatterPlot(){
    const f=frame(sp.canvas),{ctx,left,right,top,bottom}=f,rel=relative();
    if(!sp.renderData){
      const points=[];
      for(let i=0;i<3;i++)for(const r of sp.rows[i])if(analyticalTemp(r)!==null&&finite(r.potencia_kw)&&r.potencia_kw>0)points.push({i,r,x:rel?r.potencia_kw/DEVICES[i].nominal*100:r.potencia_kw,y:analyticalTemp(r)});
      const [bl,bh]=bounds(points.map(p=>p.x),'load'),[bt,bm]=bounds(points.map(p=>p.y),'inverterTemperature');sp.renderData={points,limits:[bl,bh,bt,bm]};
    }
    const {points,limits:[bl,bh,bt,bm]}=sp.renderData;sp.baseAxes=points.length?[bl,bh,bt,bm]:null;
    if(!sp.baseAxes)sp.axes=null;
    const [xmin,xmax,ymin,ymax]=sp.axes||[bl,bh,bt,bm];sp.currentAxes=[xmin,xmax,ymin,ymax];
    const X=x=>left+(x-xmin)/(xmax-xmin)*(right-left),labs=[],xstep=niceStep(xmin,xmax),ystep=niceStep(ymin,ymax);
    const xfirst=Math.ceil(xmin/xstep-1e-9)*xstep;for(let j=0;j<20;j++){const v=xfirst+j*xstep;if(v>xmax+xstep/1000)break;labs.push([X(v),fmtTick(v)]);}
    const Y=axis(f,ymin,ymax,ystep,labs,'°C');ctx.fillStyle=printing?'#34505f':'#b8cfdb';ctx.textAlign='center';ctx.font=f.font+'px system-ui';ctx.fillText(rel?'Carga (% nominal)':'Potencia (kW)',(left+right)/2,bottom+28*f.scale);
    scatterPoints=[];sp.frameData={left,right,top,bottom};if(!points.length){emptyPlot(f,'Sin pares válidos con generación positiva');updateScope(sp);return;}
    const cs=colors();ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
    for(const p of points){if(p.x<xmin||p.x>xmax||p.y<ymin||p.y>ymax)continue;const px=X(p.x),py=Y(p.y);ctx.globalAlpha=printing?.8:.7;ctx.fillStyle=cs[p.i];ctx.beginPath();ctx.arc(px,py,3,0,Math.PI*2);ctx.fill();scatterPoints.push({...p,px,py});}
    if(!printing&&scatterSelected){
      const p=scatterPoints.find(x=>x.i===scatterSelected.i&&x.r===scatterSelected.r);
      if(p){ctx.globalAlpha=1;ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.beginPath();ctx.arc(p.px,p.py,7,0,Math.PI*2);ctx.stroke();}
    }
    ctx.restore();if(!scatterPoints.length)emptyPlot(f,'Sin pares en este zoom; restablece los ejes');
    if(!printing&&scatterDrag){const d=scatterDrag;ctx.fillStyle='rgba(67,198,245,.22)';ctx.fillRect(Math.min(d.x,d.ex),Math.min(d.y,d.ey),Math.abs(d.ex-d.x),Math.abs(d.ey-d.y));}
    updateScope(sp);
  }
  function drawAll(){
    const shown=c=>printing||!view||$(c.id+'-article').parentNode===grid;
    for(const c of tcharts)if(shown(c))timePlot(c);
    if(shown(sp))scatterPlot();
  }
  function pointTime(item,e){const rect=item.canvas.getBoundingClientRect(),{left:l,right:r}=geometry(rect.width,rect.height),x=e.clientX-rect.left,[lo,hi]=item.range;return lo+(hi-lo)*Math.max(0,Math.min(1,(x-l)/(r-l)));}
  function touchInteraction(canvas,onRead){
    let gesture=null;
    canvas.addEventListener('pointerdown',e=>{
      if(e.pointerType!=='touch')return;
      if(e.isPrimary===false){gesture=null;return;}
      gesture={id:e.pointerId,x:e.clientX,y:e.clientY,mode:null};
    });
    canvas.addEventListener('pointermove',e=>{
      if(e.pointerType!=='touch'||!gesture||e.pointerId!==gesture.id)return;
      const dx=Math.abs(e.clientX-gesture.x),dy=Math.abs(e.clientY-gesture.y);
      if(!gesture.mode&&Math.max(dx,dy)>9)gesture.mode=dx>dy*1.25?'read':'scroll';
      if(gesture.mode==='read')onRead(e);
    });
    canvas.addEventListener('pointerup',e=>{
      if(e.pointerType!=='touch'||!gesture||e.pointerId!==gesture.id)return;
      const d=gesture;gesture=null;
      if(d.mode==='read'||Math.hypot(e.clientX-d.x,e.clientY-d.y)<=12)onRead(e);
    });
    canvas.addEventListener('pointercancel',e=>{if(e.pointerType==='touch')gesture=null;});
  }
  function timeEvent(item){const c=item.canvas;
    touchInteraction(c,e=>{hover=pointTime(item,e);scheduleReadings();});
    c.addEventListener('pointermove',e=>{if(e.pointerType==='touch')return;hover=pointTime(item,e);if(drag&&drag.item===item)drag.end=hover;scheduleReadings();});
    c.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch'&&!drag){hover=null;scheduleReadings();}});
    c.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'||e.button!==0)return;drag={item,start:pointTime(item,e),end:pointTime(item,e),x:e.clientX};c.setPointerCapture(e.pointerId);});
    c.addEventListener('pointerup',e=>{if(e.pointerType==='touch'||!drag||drag.item!==item)return;const d=drag;drag=null;if(Math.abs(e.clientX-d.x)>=12){const t=pointTime(item,e);setLocal(item,Math.min(d.start,t),Math.max(d.start,t));}else queueDraw();});
    c.addEventListener('pointercancel',e=>{if(e.pointerType==='touch')return;drag=null;hover=null;scheduleReadings();});
    c.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const [lo,hi]=item.range;if(e.key==='Home')hover=lo;else if(e.key==='End')hover=hi;else hover=Math.max(lo,Math.min(hi,(hover===null?lo:hover)+(e.key==='ArrowLeft'?-1:1)*interval*60000));touchReadouts();queueDraw();});
  }
  for(const c of tcharts)timeEvent(c);
  const scatter=sp.canvas;
  function scatterXY(e){const r=scatter.getBoundingClientRect(),f=sp.frameData;return {x:Math.max(f.left,Math.min(f.right,e.clientX-r.left)),y:Math.max(f.top,Math.min(f.bottom,e.clientY-r.top))};}
  function nearestScatter(e,radius){
    if(!sp.frameData)return null;
    const {x,y}=scatterXY(e);let nearestPoint=null,best=radius*radius;
    for(const p of scatterPoints){const dist=(p.px-x)**2+(p.py-y)**2;if(dist<best){best=dist;nearestPoint=p;}}
    return nearestPoint;
  }
  touchInteraction(scatter,e=>{scatterSelected=nearestScatter(e,26);scatterReadout(scatterSelected);queueDraw();});
  scatter.addEventListener('pointermove',e=>{if(e.pointerType==='touch'||!sp.frameData)return;const {x,y}=scatterXY(e);if(scatterDrag){scatterDrag.ex=x;scatterDrag.ey=y;queueDraw();return;}scatterSelected=null;scatterReadout(nearestScatter(e,15));queueDraw();});
  scatter.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch'&&!scatterDrag){scatterSelected=null;scatterReadout(null);queueDraw();}});
  scatter.addEventListener('pointerdown',e=>{if(!sp.baseAxes||!sp.frameData||e.pointerType==='touch'||e.button!==0)return;const {x,y}=scatterXY(e);scatterDrag={x,y,ex:x,ey:y};scatter.setPointerCapture(e.pointerId);});
  scatter.addEventListener('pointerup',e=>{if(e.pointerType==='touch'||!scatterDrag)return;const d=scatterDrag,{x,y}=scatterXY(e),f=sp.frameData;scatterDrag=null;
    if(Math.abs(x-d.x)>=12&&Math.abs(y-d.y)>=12){const [xl,xh,yl,yh]=sp.currentAxes,tx=p=>xl+(p-f.left)/(f.right-f.left)*(xh-xl),ty=p=>yh-(p-f.top)/(f.bottom-f.top)*(yh-yl);const box=[tx(Math.min(x,d.x)),tx(Math.max(x,d.x)),ty(Math.max(y,d.y)),ty(Math.min(y,d.y))];sp.axes=zoomAxes(box,sp.baseAxes,1);scatterSelected=null;scatterReadout(null);}queueDraw();});
  scatter.addEventListener('pointercancel',()=>{scatterDrag=null;queueDraw();});
  doc.querySelectorAll('#devices input').forEach(e=>e.addEventListener('change',()=>{chosen[Number(e.value)]=e.checked;sp.axes=null;refresh();}));
  $('raw-temp').addEventListener('change',refresh);$('metric').addEventListener('change',refresh);$('scatter-mode').addEventListener('change',()=>{sp.axes=null;refresh();});
  $('zoom-in').addEventListener('click',()=>setRange(a+(b-a)*.25,b-(b-a)*.25));$('zoom-out').addEventListener('click',()=>setRange(a-(b-a)*.5,b+(b-a)*.5));
  $('pan-left').addEventListener('click',()=>setRange(a-(b-a)*.5,b-(b-a)*.5));$('pan-right').addEventListener('click',()=>setRange(a+(b-a)*.5,b+(b-a)*.5));$('all-time').addEventListener('click',()=>setRange(start,end));
  $('from').addEventListener('input',e=>setRange(Math.min(b-minSpan,start+(end-start)*Number(e.target.value)/1000),b));$('to').addEventListener('input',e=>setRange(a,Math.max(a+minSpan,start+(end-start)*Number(e.target.value)/1000)));
  $('reset').addEventListener('click',()=>{chosen.fill(true);for(const c of charts)c.mask.fill(true);doc.querySelectorAll('#devices input').forEach(e=>e.checked=true);$('raw-temp').checked=false;$('metric').value='acVoltage1';$('scatter-mode').value='relative';setRange(start,end);});
  $('print-pdf').addEventListener('click',()=>{root.print();});
  root.addEventListener('beforeprint',()=>{closeView();printing=true;drag=null;scatterDrag=null;drawAll();});root.addEventListener('afterprint',()=>{printing=false;queueDraw();});
  if(typeof ResizeObserver!=='undefined'){const ro=new ResizeObserver(queueDraw);for(const c of tcharts)ro.observe(c.canvas);ro.observe(scatter);}else root.addEventListener('resize',queueDraw);
  refresh();
})(typeof window==='undefined'?null:window);
