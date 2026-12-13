/* Santa V2: isolated, read-only display. No guessed inventory or weather. */
(() => {
  'use strict';
  const plantas = {'santa-leonides':'NE=60164200','santa-berta':'NE=60210340'};
  const intervalo = 315000;
  const nombres = {'1000000060164236':'INV 100 kW','1000000060210344':'INV 100 kW','1000000060210345':'INV 50 kW'};
  const numero = v => typeof v === 'number' && Number.isFinite(v);
  const fmt = (v, unidad) => numero(v) ? `${v.toLocaleString('es-CL',{maximumFractionDigits:2})} ${unidad}` : `-- ${unidad}`;
  const sinConexion = () => ({estado:'Sin conexión',clase:'estado-error',power:'-- kW',energy:'-- kWh',inverters:'-- / --',detail:'Telemetría no vigente',update:'Sin conexión. Revisar directamente la página del fabricante.'});
  function interpretar(d, codigo, ahora=Date.now()) {
    if (d?.stationCode === codigo && d.datos_desactualizados === true) {
      const v = sinConexion();
      const ultimo = Date.parse(d.actualizado_en);
      const hora = Number.isFinite(ultimo) ? new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'medium'}).format(new Date(ultimo)) : '--';
      v.update += ` Último dato recibido: ${hora} (no vigente).`;
      return v;
    }
    const fecha = Date.parse(d?.actualizado_en);
    if (d?.stationCode !== codigo || !numero(d.edad_dato_segundos) || d.edad_dato_segundos < 0 || d.edad_dato_segundos > 720 || !Number.isFinite(fecha) || ahora-fecha > 720000 || ahora-fecha < -120000) return sinConexion();
    const lista = Array.isArray(d.inversores) ? d.inversores : [];
    const inventario = d.inventario_configurado === true && lista.length > 0;
    const validos = lista.filter(x=>x?.telemetria === true && numero(x.potencia_kw)).length;
    const completa = inventario && d.potencia_completa === true && validos === lista.length && numero(d.potencia_instantanea_kw);
    if (d.estado_codigo === 1) return sinConexion();
    const estado = d.estado_codigo === 2 ? 'FALLA' : d.estado_codigo !== 3 ? 'DESCONOCIDO' : completa ? 'OK' : 'DATOS PARCIALES';
    const clase = estado==='OK'?'estado-ok':estado==='DATOS PARCIALES'?'estado-espera':'estado-error';
    const hora = new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(fecha));
    const detail = lista.map(x=>`${nombres[String(x.devId)] || 'Inversor'}: ${fmt(x.potencia_kw,'kW')} · ${fmt(x.temperatura_c,'°C')}`).join(' | ') || 'Inventario pendiente';
    return {estado,clase,detail,power:fmt(completa ? d.potencia_instantanea_kw : null,'kW'),energy:fmt(d.energia_hoy_kwh,'kWh'),inverters:inventario?`${validos} / ${lista.length}`:'-- / --',update:`FusionSolar · consulta ${hora}${inventario?'':' · Inventario pendiente'}`};
  }
  if (typeof module !== 'undefined' && module.exports) {module.exports={interpretar,sinConexion};return;}
  if (typeof document === 'undefined') return;
  const base = ['localhost','127.0.0.1'].includes(location.hostname)?location.origin:'https://gridvision-piloto-publico.onrender.com';
  const ocupadas = new Set();
  const respaldo = window.GVOfflineV50;
  function historico(id) {
    const s=respaldo?.readSanta(id);
    if(!s)return sinConexion();
    const d=s.data;
    return {estado:'HISTORICO',clase:'estado-espera',historico:true,
      power:fmt(d.potencia_instantanea_kw,'kW'),energy:fmt(d.energia_hoy_kwh,'kWh'),
      inverters:`${d.inversores.length} / ${d.inversores.length}`,
      detail:'Estado actual de equipos no verificable',
      update:`Histórico: ${respaldo.date(s.source)} · Último estado: OK. Sin conexión o dato no vigente.`};
  }
  function mostrar(id, v) {
    const labels={power:v.historico?'Potencia registrada':'Potencia actual',energy:v.historico?'Energía registrada':'Energía hoy',inverters:v.historico?'Último conteo':'Inversores'};
    for(const [k,label] of Object.entries(labels)) {
      const e=document.getElementById(`solar-${k}-${id}`)?.previousElementSibling;
      if(e)e.textContent=label;
    }
    for(const [campo,valor] of Object.entries({status:v.estado,power:v.power,energy:v.energy,inverters:v.inverters,detail:v.detail,update:v.update})) {
      const el=document.getElementById(`solar-${campo}-${id}`);
      if (!el) continue;
      el.textContent=valor;
      if(campo==='status'){el.classList.remove('estado-ok','estado-espera','estado-error');el.classList.add(v.clase);}
    }
  }
  async function cargar(id) {
    if(ocupadas.has(id))return;
    ocupadas.add(id);
    const boton=document.getElementById(`santa-refresh-${id}`);
    if(boton)boton.disabled=true;
    const ctrl=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),65000);
    try {
      if(!navigator.onLine || !['http:','https:'].includes(location.protocol))throw Error('offline');
      const r=await fetch(`${base}/api/fusionsolar/${id}`,{cache:'no-store',signal:ctrl.signal});
      if(!r.ok)throw Error('HTTP');
      const datos=await r.json();
      if(!navigator.onLine)throw Error('offline');
      const vista=interpretar(datos,plantas[id]);
      if(vista.estado==='OK')respaldo?.saveSanta(id,datos);
      mostrar(id,vista.estado==='Sin conexión'?historico(id):vista);
    }catch(_){mostrar(id,historico(id));}
    finally{clearTimeout(timer);ocupadas.delete(id);if(boton)boton.disabled=false;}
  }
  function iniciar(){
    if(!Object.keys(plantas).every(id=>document.getElementById(`solar-${id}`)))return;
    for(const id of Object.keys(plantas))document.getElementById(`santa-refresh-${id}`)?.addEventListener('click',()=>cargar(id));
    const renovar=()=>Object.keys(plantas).forEach(cargar);
    renovar();setInterval(renovar,intervalo);
    window.addEventListener('online',renovar);
    window.addEventListener('offline',()=>Object.keys(plantas).forEach(id=>mostrar(id,historico(id))));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',iniciar,{once:true});else iniciar();
})();
