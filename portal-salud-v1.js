/* Centro de Salud del Portal Pecket Energy V1.
 * Solo lectura. No realiza consultas adicionales a fabricantes ni acciona equipos.
 * No guarda telemetría ni credenciales; consume el manifiesto y consultas existentes.
 */
(function (root) {
  'use strict';
  const MIN = 60000;
  const PFV = {
    'lo-aguirre': {name:'SolaX · Lo Aguirre', count:3, type:'solax'},
    techo: {name:'FusionSolar · VSE Techo', count:4, type:'fusion'},
    paidahuen: {name:'FusionSolar · VSE Paidahuen', count:4, type:'fusion'},
    'santa-leonides': {name:'FusionSolar · Santa Leónides', count:1, type:'santa'},
    'santa-berta': {name:'FusionSolar · Santa Berta', count:2, type:'santa'}
  };
  const FUENTES = {
    DMC:{name:'DMC',path:'data/dmc/indice.json',href:'index.html'},
    SENAPRED:{name:'SENAPRED',path:'data/alertas_senapred.json',href:'index.html'},
    VULCANO:{name:'SERNAGEOMIN · Vulcano',path:'data/vulcano/estados_oficiales.json',href:'gridvision-vulcano.html'}
  };
  const ESTADOS = {ok:'Verificado',partial:'Parcial',stale:'Desactualizado',unknown:'No verificable',waiting:'Pendiente',offline:'Sin conexión'};
  const fecha = (val, ahora) => typeof val === 'number' && Number.isFinite(val) && val > 0 && val <= ahora+2*MIN ? val : 0;
  const parseFecha = (val, ahora) => typeof val === 'string' ? fecha(Date.parse(val),ahora) : 0;
  const num = val => (typeof val==='number' || (typeof val==='string' && val.trim()!=='')) && Number.isFinite(Number(val));
  const dato = (state,last,detail) => ({state,last,detail});
  function interpretarManifiesto(m, ahora) {
    if (m?.schema!==1 || typeof m.revision!=='string' || !/^[a-f0-9]{40}$/i.test(m.revision) || !m.fuentes) return null;
    const preparado=parseFecha(m.preparadoEn,ahora);
    if (!preparado) return null;
    const fuentes={};
    for (const [id,config] of Object.entries(FUENTES)) {
      const x=m.fuentes[id];
      const consultado=parseFecha(x?.consultaExitosa,ahora);
      if (!consultado || x.archivo!==config.path || !Number.isInteger(x.umbralMinutos) ||
          x.umbralMinutos<1 || x.umbralMinutos>1440 || !/^[a-f0-9]{64}$/i.test(x.sha256||'') ||
          consultado>preparado+2*MIN) return null;
      fuentes[id]={consultado,umbral:x.umbralMinutos};
    }
    return {revision:m.revision,preparado,fuentes};
  }
  function estadoFuente(x, confirmado, online, ahora) {
    if (!online) return dato('offline',x?.consultado||0,'Última consulta registrada; dato vigente no confirmado.');
    if (!confirmado || !x) return dato('unknown',x?.consultado||0,'Manifiesto no verificable en esta sesión.');
    const edad=Math.max(0,Math.floor((ahora-x.consultado)/MIN));
    return dato(ahora-x.consultado<=x.umbral*MIN?'ok':'stale',x.consultado,
      'Antigüedad '+edad+' min · umbral técnico '+x.umbral+' min. No evalúa riesgo del activo.');
  }
  function interpretarPFV(id, d, alarmaHasta, ahora) {
    const config=PFV[id];
    if (!config || !d || typeof d!=='object' || d.error) return null;
    const lista=Array.isArray(d.inversores) ? d.inversores : [];
    const ids=lista.map(e=>config.type==='solax' ? e?.nombre : e?.devId);
    const inventario=lista.length<=config.count && ids.every(x=>x!=null && String(x).trim()!=='') && new Set(ids.map(String)).size===ids.length;
    const telem=[];
    let desconectada=false;
    if (config.type==='solax' && inventario) {
      for (const e of lista) {
        const t=parseFecha(String(e?.ultimo_dato||'').replace(' ','T'),ahora);
        if (t && e.nivel!=='sin_datos' && num(e.potencia_ac) && t+10*MIN>ahora) telem.push({t,vence:t+10*MIN});
      }
    } else if (config.type!=='solax') {
      const t=parseFecha(d.actualizado_en,ahora);
      const edad=d.edad_dato_segundos;
      desconectada=/SIN COMUNICACI[ÓO]N|SIN CONEXI[ÓO]N/.test(String(d.estado||'').toUpperCase()) || d.estado_codigo===1;
      const valido=t && typeof edad==='number' && Number.isFinite(edad) && edad>=0 && edad<720 &&
        t+12*MIN>ahora && d.datos_desactualizados!==true && !desconectada && inventario &&
        (config.type!=='santa' || d.inventario_configurado===true);
      if (valido) {
        const vence=Math.min(t+12*MIN,ahora+(720-edad)*1000);
        for (const e of lista) if (e?.telemetria===true && num(e.potencia_kw)) telem.push({t,vence});
      }
    }
    const alarmaFecha=fecha(d.alarmas?.consulta_ms,ahora);
    const alarma=alarmaFecha && Number.isFinite(alarmaHasta) && alarmaHasta>ahora ?
      {t:alarmaFecha,vence:alarmaHasta} : null;
    return {telem,alarma,desconectada};
  }
  function estadoPFV(id, lectura, online, ahora, ultima=0) {
    const esperado=PFV[id].count;
    if(!online) return dato('offline',ultima,'Sin conexión del navegador; no se verifica la planta.');
    if(lectura===undefined) return dato('waiting',ultima,'Esperando la consulta existente del Portal.');
    if(!lectura) return dato('unknown',ultima,'Consulta no disponible; no confirma una falla de planta.');
    const vigentes=lectura.telem.filter(x=>x.vence>ahora);
    const alarma=lectura.alarma && lectura.alarma.vence>ahora ? lectura.alarma : null;
    const timestamps=[...vigentes.map(x=>x.t),...(alarma?[alarma.t]:[])];
    const last=timestamps.length?Math.min(...timestamps):ultima;
    const s=vigentes.length===esperado && alarma?'ok':vigentes.length||alarma?'partial':'unknown';
    const detalle=vigentes.length+'/'+esperado+' inversores con potencia vigente · Alarmas '+(alarma?'consultadas':'no verificadas')+
      (lectura.desconectada?' · Fabricante informa pérdida de comunicación.':'.');
    return dato(s,last,detalle);
  }
  function estadoSITR(lectura,ultima,online,ahora) {
    if (!online) return dato('offline',ultima,'No se verifica el estado actual del CEN.');
    if (lectura===undefined) return dato('waiting',ultima,'Esperando consulta SITR existente.');
    if (!lectura) return dato('unknown',ultima,'No se confirmó una lectura completa y vigente.');
    const edad=Math.max(0,Math.floor((ahora-lectura)/MIN));
    return dato(ahora-lectura<=30*MIN?'ok':'stale',lectura,'Fuente CEN · '+edad+' min · 45 variables validadas. Las incidencias se muestran en SITR.');
  }
  function resumen(rows) {
    const ok=rows.filter(x=>x.state==='ok').length;
    return {ok,total:rows.length,state:ok===rows.length?'ok':rows.some(x=>x.state==='offline')?'offline':
      rows.every(x=>x.state==='waiting'||x.state==='ok')?'waiting':'partial'};
  }
  if (typeof module!=='undefined' && module.exports) {
    module.exports={PFV,interpretarManifiesto,estadoFuente,interpretarPFV,estadoPFV,estadoSITR,resumen};return;
  }
  if (typeof document==='undefined') return;
  const $=id=>document.getElementById(id);
  const panel=$('gv-salud-portal');
  if (!panel) return;
  const lecturas=Object.create(null), ultimas=Object.create(null);
  let manifiesto=null, manifiestoOk=false, manifiestoRespondido=false, manifiestoEnCurso=false, ultimaConsultaPages=0, ultimaConsultaManifest=0;
  let sitr, ultimaSitr=0, ultimoRender=0, renderDisponible=false, renderIntentado=false, generacion=0;
  function renderContacto() {if(navigator.onLine){ultimoRender=Date.now();renderDisponible=true;renderIntentado=true;}}
  function registrarPFV(id,d,alarmaHasta) {
    if (!Object.hasOwn(PFV,id) || !navigator.onLine) return;
    try {
      const ahora=Date.now();
      renderIntentado=true;
      if(d && typeof d==='object' && !Array.isArray(d)) renderContacto();
      lecturas[id]=interpretarPFV(id,d,alarmaHasta,ahora);
      const resultado=estadoPFV(id,lecturas[id],true,ahora,ultimas[id]||0);
      if (resultado.state==='ok' || resultado.state==='partial') ultimas[id]=resultado.last;
      convocarPintado();
    } catch (_) {lecturas[id]=null;convocarPintado();}
  }
  root.GVSaludPortal={registrarPFV,renderContacto,actualizar:convocarPintado};
  root.addEventListener('gv:sitr:lectura-v4',e=>{
    if (!navigator.onLine) return;
    renderIntentado=true;
    const f=e.detail?.ok===true ? fecha(e.detail.fuente,Date.now()) : 0;
    sitr=f||null;
    if (f) {ultimaSitr=f;renderContacto();}
    convocarPintado();
  });
  const descriptores=[
    ['pages','Publicación web','portal.html'],
    ...Object.entries(FUENTES).map(([id,x])=>[id,x.name,x.href]),
    ['sitr','SITR · CEN','sitr.html'],
    ['render','Render API',null],
    ...Object.entries(PFV).map(([id,x])=>[id,x.name,'#solar-'+id]),
    ['audio','Sonido de alarmas PFV',null]
  ];
  // La página pública conserva solo el indicador general. El detalle se entrega
  // al documento privado de Render, después de que Render valide la clave.
  const origenPrivado=/^(localhost|127\.0\.0\.1)$/.test(location.hostname)?
    location.origin:'https://gridvision-piloto-publico.onrender.com';
  let marco=null, privadoListo=false, ultimoSnapshot=null;
  function enviarSnapshot() {
    if (!panel.open || !marco || !privadoListo || !ultimoSnapshot) return;
    marco.contentWindow?.postMessage({tipo:'gv-estado-datos-v1',...ultimoSnapshot},origenPrivado);
  }
  root.addEventListener('message',e=>{
    if (!panel.open || !marco || e.origin!==origenPrivado || e.source!==marco.contentWindow) return;
    if (e.data?.tipo==='gv-estado-autorizado-v1') {
      privadoListo=true;
      enviarSnapshot();
    } else if (privadoListo && e.data?.tipo==='gv-estado-comprobar-v1') {
      void consultarManifiesto();
      pintar();
    }
  });
  function abrirPrivado() {
    if (panel.open) return;
    privadoListo=false;
    marco=document.createElement('iframe');
    marco.title='Autenticación y detalle de Estado Portal';
    marco.referrerPolicy='no-referrer';
    marco.addEventListener('load',()=>{privadoListo=false;});
    marco.src=origenPrivado+'/estado-portal';
    $('gv-salud-marco').appendChild(marco);
    panel.showModal();
  }
  function limpiarPrivado() {
    privadoListo=false;
    if(marco)marco.remove();
    marco=null;
  }
  $('gv-salud-nav')?.addEventListener('click',abrirPrivado);
  $('gv-salud-cerrar')?.addEventListener('click',()=>{panel.close();limpiarPrivado();});
  panel.addEventListener('close',limpiarPrivado);
  // Si el documento del marco navega, se requiere una nueva petición de su
  // vista autenticada; no se mantiene una sesión en el portal.
  let pendiente=false;
  function convocarPintado() {
    if(!pendiente){pendiente=true;setTimeout(()=>{pendiente=false;pintar();},100);}
  }
  function pintar() {
    const ahora=Date.now(), online=navigator.onLine;
    const actual=manifiestoOk && ahora-ultimaConsultaPages<5*MIN;
    const filas={};
    filas.pages= !online?dato('offline',manifiesto?.preparado||0,'No se verifica la publicación en línea.'):
      actual?dato('ok',manifiesto.preparado,'Manifiesto consultado · revisión '+manifiesto.revision.slice(0,8)+'.'):
        dato(manifiestoRespondido?'unknown':'waiting',manifiesto?.preparado||0,'Esperando confirmación del manifiesto de Pages.');
    for(const id of Object.keys(FUENTES))filas[id]=online && !manifiestoRespondido ?
      dato('waiting',0,'Esperando el manifiesto de publicación.') : estadoFuente(manifiesto?.fuentes[id],actual,online,ahora);
    filas.sitr=estadoSITR(sitr,ultimaSitr,online,ahora);
    filas.render= !online?dato('offline',ultimoRender,'No se verifica el backend.'):
      renderDisponible && ultimoRender && ahora-ultimoRender<5*MIN?dato('ok',ultimoRender,'Respuesta recibida por una consulta PFV/SITR; no implica datos completos.'):
      dato(renderIntentado?'unknown':'waiting',ultimoRender,'Sin respuesta reciente confirmada; no se declara caída de Render.');
    for(const id of Object.keys(PFV))filas[id]=estadoPFV(id,lecturas[id],online,ahora,ultimas[id]||0);
    const audio=$('pfv-activar-audio');
    const activo=audio?.classList.contains('activado');
    filas.audio=dato(activo?'ok':audio?'partial':'waiting',0,
      activo?'Contexto de audio habilitado en este navegador; no confirma volumen físico.':
        'Audio pendiente de activación del navegador. Mantener el Portal abierto.');
    const r=resumen(Object.values(filas));
    ultimoSnapshot={evaluado:ahora,resumen:r,filas:descriptores.map(([id,nombre])=>({nombre,...filas[id]}))};
    enviarSnapshot();
    const sidebar=$('gv-salud-sidebar-estado');
    if(sidebar) {
      sidebar.textContent=r.state==='ok'?'Verificado':r.state==='offline'?'Sin conexión':r.state==='waiting'?'Consultando':'Revisar estado';
      sidebar.closest('.system-card')?.setAttribute('data-state',r.state);
    }

  }
  async function consultarManifiesto() {
    if(manifiestoEnCurso || !navigator.onLine) return;
    manifiestoEnCurso=true;
    const ciclo=generacion;
    ultimaConsultaManifest=Date.now();
    const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),12000);
    try {
      const res=await fetch('data/estado_publicacion_pages.json',{cache:'no-store',signal:ctrl.signal});
      if (!res.ok) throw Error('Manifiesto no disponible');
      const nuevo=interpretarManifiesto(await res.json(),Date.now());
      if (ciclo!==generacion || !navigator.onLine) return;
      if(!nuevo)throw Error('Manifiesto no válido');
      // Una lectura antigua no debe sustituir otra más reciente.
      if(manifiesto && nuevo.preparado<manifiesto.preparado) throw Error('Retroceso de publicación');
      manifiesto=nuevo;
      manifiestoRespondido=true;
      manifiestoOk=true;
      ultimaConsultaPages=Date.now();
    } catch (_) {if(ciclo===generacion){manifiestoRespondido=true;manifiestoOk=false;}}
    finally {
      clearTimeout(timer); manifiestoEnCurso=false;
      convocarPintado();
      if(ciclo!==generacion && navigator.onLine) void consultarManifiesto();
    }
  }

  root.addEventListener('offline',()=>{
    generacion++; manifiestoOk=false; sitr=null; renderDisponible=false;
    Object.keys(PFV).forEach(id=>{lecturas[id]=null;});
    pintar();
  });
  root.addEventListener('online',()=>{pintar();void consultarManifiesto();});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden){pintar();if(Date.now()-ultimaConsultaManifest>MIN)void consultarManifiesto();}
  });
  setInterval(()=>{if(!document.hidden)void consultarManifiesto();},2*MIN);
  setInterval(pintar,30000);
  pintar();
  void consultarManifiesto();
})(typeof window!=='undefined'?window:globalThis);
