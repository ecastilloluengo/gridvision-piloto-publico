/* Informe Meteorologico Operacional Offline V5.1 */
(() => {
  'use strict';
  const KEY = 'gv-meteo-informe-offline-v51';
  const $ = (s, r=document) => r.querySelector(s);
  const all = (s,r=document) => Array.from(r.querySelectorAll(s));
  const root = $('#informe'), button = $('#generar-informe');
  if (!root || !button) return;
  const status = document.createElement('aside');
  status.setAttribute('role','status');
  status.style.cssText = 'border:1px solid #61758a;border-radius:10px;padding:12px;margin:12px 0;background:#102531;color:#e6eff5';
  const message = document.createElement('div');
  const action = document.createElement('button');
  action.type='button'; action.className='horizonte'; action.style.marginTop='8px';
  status.append(message, action); root.before(status);
  const archive = document.createElement('section');
  archive.className='seccion-informe gv-meteo-archivo'; archive.hidden=true;
  root.after(archive);
  const css = document.createElement('style');
  css.textContent='.gv-meteo-archivo:not([hidden]){display:block}.gv-meteo-archivo .gv-meteo-diario{margin-top:16px;padding-top:16px;border-top:1px solid rgba(255,255,255,.1)}.gv-meteo-archivo .gv-meteo-aviso{color:#ffd078;background:#352b15;border:1px solid #aa803b;padding:12px;border-radius:8px;margin:12px 0} @media print{html[data-gv-meteo-archivo="1"] #informe{display:none!important}html[data-gv-meteo-archivo="1"] body>.contenedor{display:block!important}html[data-gv-meteo-archivo="1"] .gv-meteo-archivo{display:block!important;color:#111}html[data-gv-meteo-archivo="1"] .gv-meteo-aviso{color:#111;background:white!important}}';
  document.head.append(css);
  let current = null, historical = false;
  const time = ms => new Date(ms).toLocaleString('es-CL',{timeZone:'America/Santiago',hour12:false});
  // Only inert formatting. No stored scripts, event handlers, links, forms or external resources.
  const tags=new Set('DIV SECTION ARTICLE HEADER FOOTER H1 H2 H3 H4 H5 H6 P SPAN STRONG B SMALL EM I BR HR TABLE THEAD TBODY TFOOT TR TD TH COLGROUP COL UL OL LI DL DT DD DETAILS SUMMARY'.split(' '));
  function clean(node) {
    if(node.nodeType===3) return document.createTextNode(node.textContent);
    if(node.nodeType!==1 || !tags.has(node.tagName) || node.classList.contains('informe-acciones') || node.classList.contains('mensaje-compartir')) return null;
    const out=document.createElement(node.tagName.toLowerCase());
    if(node.className && typeof node.className==='string') out.className=node.className;
    if(node.id==='resumen-diario-gridvision') out.classList.add('gv-meteo-diario');
    for(const name of ['colspan','rowspan','scope']) if(node.hasAttribute(name)) out.setAttribute(name,node.getAttribute(name));
    for(const child of node.childNodes){const safe=clean(child);if(safe)out.append(safe);}
    return out;
  }
  function read() {
    try {
      const s=JSON.parse(localStorage.getItem(KEY)||'null');
      if(!s || s.version!==1 || !Number.isFinite(s.savedAt) || s.savedAt<=0 || s.savedAt>Date.now()+300000 || ![24,48,72,96,120,144,168].includes(s.hours) || !Array.isArray(s.ids) || !s.ids.length || s.ids.some(x=>typeof x!=='string') || typeof s.html!=='string' || !s.html) return null;
      return s;
    } catch(_) {return null;}
  }
  function showMessage(text, label, fn) {
    message.textContent=text; action.hidden=!label; action.textContent=label||''; action.onclick=fn||null;
    status.style.borderColor=historical||!navigator.onLine?'#b88740':'#61758a';
  }
  function showReady(prefix='') {
    const s=read();
    showMessage(prefix+(s?'Respaldo offline disponible · '+time(s.savedAt)+' · '+s.hours+' h.':'Genere un informe con Internet para disponer de una copia offline.'), s?'Consultar último informe guardado':'', s?()=>showArchive():null);
  }
  function lock(on) {
    all('.item-activo input,.horizonte').filter(el=>el!==action).forEach(el=>el.disabled=on);
    button.disabled=on;
  }
  function showArchive(reason='') {
    historical=true; current=null; document.documentElement.dataset.gvMeteoArchivo='1'; lock(true);
    root.style.setProperty('display','none','important'); archive.hidden=false; archive.replaceChildren();
    const s=read();
    const warning=document.createElement('div'); warning.className='gv-meteo-aviso';
    if(s){
      warning.textContent='HISTÓRICO · Informe guardado '+time(s.savedAt)+' (hora de Chile). Horizonte original: '+s.hours+' h. No representa un pronóstico actualizado. Las alertas y condiciones operacionales no están verificadas actualmente.';
      archive.append(warning);
      // Parse inert text and rebuild using the same allowlist, never insert raw storage HTML.
      const parsed=document.createElement('template'); parsed.innerHTML=s.html;
      for(const child of parsed.content.childNodes){const safe=clean(child);if(safe)archive.append(safe);}
      const selected=new Set(s.ids);
      all('.item-activo input').forEach(el=>el.checked=selected.has(el.value));
      all('.horizonte[data-horas]').forEach(el=>el.classList.toggle('seleccionado',Number(el.dataset.horas)===s.hours));
    } else {
      warning.textContent='Todavía no hay un informe completo guardado en este navegador. Genérelo una vez con Internet.'; archive.append(warning);
    }
    const refresh=()=>{if(navigator.onLine)location.reload();};
    showMessage((reason?reason+' · ':'')+(s?'Consultando respaldo histórico.':'Sin respaldo disponible.'), navigator.onLine?'Volver a consultar en línea':'', navigator.onLine?refresh:null);
  }
  function finish(run) {
    if(current!==run || historical) return;
    current=null;
    if(!navigator.onLine){showArchive();return;}
    const daily=run.hours>=96;
    const dailyResult=window.GridVisionResumenDiario?.obtenerResultado?.();
    const valid=run.ok && all('#contenido-activos .reporte-activo').length===run.assets && all('#contenido-lineas .reporte-linea').length===run.lines && !$('.error-activo,.error-linea,.cargando-activos,.cargando-lineas',root) && (!daily || (dailyResult && dailyResult.horas===run.hours && Date.parse(dailyResult.generadoEn)>=run.started && dailyResult.entidades?.length===run.ids.length && dailyResult.fechas?.length===run.hours/24 && dailyResult.entidades.every(e=>e.dias?.length===run.hours/24) && Number.isFinite(Date.parse(dailyResult.senapred?.generadoEn)) && $('.resumen-diario-cabecera',root) && !$('.resumen-diario-error,.resumen-diario-cargando',root)));
    lock(false);
    if(!valid){showReady('Informe incompleto o fuente SENAPRED no verificable; se conserva el respaldo anterior. ');return;}
    try {
      // Run the original conclusion builder before the snapshot, including the original generation date.
      if(typeof window.GVMeteoActualizarFinal!=='function') throw Error('Resumen no disponible');
      window.GVMeteoActualizarFinal();
      const safe=document.createElement('div');
      for(const child of root.childNodes){const item=clean(child);if(item)safe.append(item);}
      const record={version:1,savedAt:Date.now(),hours:run.hours,ids:run.ids,html:safe.innerHTML};
      localStorage.setItem(KEY,JSON.stringify(record));
      showReady('Informe completo guardado. ');
    } catch(e) { console.warn('GV Meteo Offline: no se pudo guardar',e); showReady('No se pudo guardar este informe. '); }
  }
  window.GVMeteoOffline={track(name,promise){
    const run=current;
    if(!run || !run.expected.has(name) || run.pending.has(name)) return;
    run.pending.add(name);
    Promise.resolve(promise).catch(e=>{run.ok=false;console.warn('GV Meteo Offline',name,e);}).finally(()=>{
      run.done.add(name); if(run.done.size===run.expected.size) finish(run);
    });
  }};
  // Capture the original generation click before existing independent module listeners.
  document.addEventListener('click',e=>{
    if(!e.target.closest?.('#generar-informe'))return;
    if(historical || !navigator.onLine || current){e.preventDefault();e.stopImmediatePropagation();if(!navigator.onLine&&!historical)showArchive();return;}
    const selected=all('.item-activo input:checked');
    const hours=Number($('.horizonte.seleccionado')?.dataset.horas||72);
    if(!selected.length){e.preventDefault();e.stopImmediatePropagation();showReady('Seleccione al menos un activo o línea. ');return;}
    const assets=selected.filter(el=>el.closest('.item-activo').querySelector('.tipo-activo')).length;
    const run={started:Date.now(),hours,assets,lines:selected.length-assets,ids:selected.map(el=>el.value),expected:new Set(hours>=96?['activos','lineas','diario']:['activos','lineas']),pending:new Set(),done:new Set(),ok:true};
    current=run; showMessage('Generando informe; el respaldo anterior se conservará hasta completar las consultas.','',null);
    setTimeout(()=>{if(current===run)lock(true);},0);
  },true);
  window.addEventListener('offline',()=>showArchive());
  window.addEventListener('online',()=>{if(historical)showArchive('Conexión recuperada');});
  if(navigator.onLine){
    showReady();
    if(navigator.serviceWorker) navigator.serviceWorker.register(new URL('gridvision-sw.js',location.href),{scope:new URL('./',location.href).pathname}).catch(e=>console.warn('GV Meteo Offline SW',e));
  }else showArchive();
})();
