/* GridVision Portal - diagnostico FusionSolar por inversor, V1.
 * Solo Techo y Paidahuen. No altera consultas principales ni estados/alertas.
 */
(() => {
  'use strict';
  const PLANTAS = {
    'santa-leonides': {
        nombre: 'Santa Le?nides',
        card: 'solar-santa-leonides'
    },
    'santa-berta': {
        nombre: 'Santa Berta',
        card: 'solar-santa-berta'
    },

    techo: { nombre: 'VSE Techo', card: 'solar-techo' },
    paidahuen: { nombre: 'VSE Paidahuen', card: 'solar-paidahuen' }
  };
  const BASE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? location.origin : 'https://gridvision-piloto-publico.onrender.com';
  const FUSIONSOLAR = 'https://la5.fusionsolar.huawei.com/';
  const LIMITE_EDAD = 12 * 60;
  const fNum = n => Number(n).toLocaleString('es-CL', { maximumFractionDigits: 2 });
  const valido = n => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n));
  const fechaLocal = iso => {
    if (!iso) return 'No informada';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('es-CL');
  };
  const el = (tag, className, texto) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (texto !== undefined) e.textContent = texto;
    return e;
  };
  let dialogo;
  let origen = null;
  let secuencia = 0;

  function crearDialogo() {
    if (dialogo) return dialogo;
    dialogo = el('dialog', 'gv-fusion-modal');
    dialogo.id = 'gv-fusion-diagnostico';
    dialogo.setAttribute('aria-labelledby', 'gv-fusion-titulo');
    const cabecera = el('div', 'gv-fusion-cabecera');
    const titulo = el('div');
    titulo.append(el('small', '', 'DIAGNOSTICO FUSIONSOLAR'), el('h2', '', ''));
    titulo.querySelector('h2').id = 'gv-fusion-titulo';
    const cerrar = el('button', 'gv-fusion-cerrar');
    cerrar.type = 'button';
    cerrar.setAttribute('aria-label', 'Cerrar diagnóstico');
    cerrar.title = 'Cerrar';
    cerrar.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    cerrar.addEventListener('click', () => dialogo.close());
    cabecera.append(titulo, cerrar);
    const cuerpo = el('div', 'gv-fusion-cuerpo');
    cuerpo.id = 'gv-fusion-cuerpo';
    const pie = el('div', 'gv-fusion-pie');
    const link = el('a', '', 'Abrir FusionSolar Cloud');
    link.href = FUSIONSOLAR;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    pie.append(link);
    dialogo.append(cabecera, cuerpo, pie);
    dialogo.addEventListener('click', e => { if (e.target === dialogo) dialogo.close(); });
    dialogo.addEventListener('close', () => { secuencia++; if (origen) origen.focus(); });
    document.body.append(dialogo);
    return dialogo;
  }

  function agregarDato(parent, etiqueta, valor, clase = '') {
    const d = el('div', 'gv-fusion-metrica ' + clase);
    d.append(el('span', '', etiqueta), el('strong', '', valor));
    parent.append(d);
  }

  function pintarMedidor(body, datos, id, historico=false) {
    if (!['santa-leonides','santa-berta'].includes(id)) return;
    const m = datos.medidor;
    body.append(el('h3','gv-fusion-subtitulo','Medidor el\u00e9ctrico'));
    if (!m) { body.append(el('p','gv-fusion-aviso','Medidor pendiente de consulta.')); return; }
    const age = m.edad_segundos;
    const valid = historico ? m.verificado === true && Number.isFinite(m.consulta_ms) : navigator.onLine && m.verificado === true && Number.isFinite(age) && age >= 0 && age < 1200 &&
      Number.isFinite(m.consulta_ms) && Date.now() - m.consulta_ms >= -120000 && Date.now() - m.consulta_ms < 1200000;
    body.append(el('p','gv-fusion-nota',`ID: ${m.devId} \u00b7 Tipo API: ${m.devTypeId}. ` +
      (valid ? (historico ? `HISTÓRICO · Consulta registrada: ${fechaLocal(m.consulta_ms)}.` : `Consulta: ${fechaLocal(m.consulta_ms)} (hace ${Math.floor(age/60)} min).`) : 'Lectura no verificada. ' + (m.error || 'Consulta pendiente o dato antiguo.'))));
    if (!valid) { body.append(el('p','gv-fusion-aviso','No se muestran valores antiguos como vigentes. Vuelva a abrir el diagn\u00f3stico tras la siguiente consulta.')); return; }
    const v = m.valores || {};
    const fmt = (k,u) => typeof v[k] === 'number' && Number.isFinite(v[k]) ? `${v[k].toLocaleString('es-CL', {maximumFractionDigits:k === 'factor_potencia' || k === 'potencia_activa_kw' || k === 'potencia_reactiva_kvar' ? 3 : 2})}${u ? ' '+u : ''}` : 'No informado';
    const numero = k => typeof v[k] === 'number' && Number.isFinite(v[k]);
    const p = v.potencia_activa_kw, q = v.potencia_reactiva_kvar;
    const s = numero('potencia_activa_kw') && numero('potencia_reactiva_kvar') ? Math.hypot(p,q) : null;
    const fp = numero('factor_potencia') ? Math.abs(v.factor_potencia) : null;
    const n = (x, dec=3) => Number.isFinite(x) ? x.toLocaleString('es-CL',{maximumFractionDigits:dec}) : 'No informado';
    const grid = el('div','gv-fusion-indicadores');
    agregarDato(grid,'Potencia activa',fmt('potencia_activa_kw','kW'));
    agregarDato(grid,'Potencia reactiva',fmt('potencia_reactiva_kvar','kVAr'));
    agregarDato(grid,'Magnitud del FP (API)',n(fp));
    body.append(grid);
    const extra = el('div','gv-fusion-indicadores');
    agregarDato(extra, numero('potencia_aparente_kva') ? 'Potencia aparente (API)' : 'Potencia aparente (calculada)',
      numero('potencia_aparente_kva') ? fmt('potencia_aparente_kva','kVA') : (s === null ? 'No informado' : n(s)+' kVA'));
    agregarDato(extra,'FP original (API)',fmt('factor_potencia',''));
    agregarDato(extra,'Frecuencia',fmt('frecuencia_hz','Hz'));
    body.append(extra);
    const contenedor = el('div','gv-fusion-fila');
    contenedor.style.display='block';
    contenedor.style.overflowX='auto';
    const tabla=el('table');
    tabla.style.cssText='width:100%;border-collapse:collapse;font-size:13px;text-align:left';
    const cab=el('thead'), tbody=el('tbody');
    const fila = (destino, valores, head=false) => {
      const tr=el('tr');
      for(const valor of valores){
        const td=el(head?'th':'td','',valor);
        td.style.cssText='padding:8px 6px;border-bottom:1px solid rgba(150,190,215,.19);white-space:nowrap';
        if(head) td.scope='col';
        tr.append(td);
      }
      destino.append(tr);
    };
    fila(cab,['Fase','Tensi\u00f3n F-N','Corriente','Entre fases'],true);
    for (const [fase,k,par,kk] of [['L1','a','L1-L2','ab'],['L2','b','L2-L3','bc'],['L3','c','L3-L1','ca']]) {
      fila(tbody,[fase,fmt('tension_'+k+'_v','V'),fmt('corriente_'+k+'_a','A'),par+': '+fmt('tension_'+kk+'_v','V')]);
    }
    tabla.append(cab,tbody);contenedor.append(tabla);body.append(contenedor);
    const contadores=el('div','gv-fusion-fila');
    contadores.style.display='block';
    contadores.append(el('p','gv-fusion-nota','Contador active_cap (API): '+fmt('contador_active_cap','')),
      el('p','gv-fusion-nota','Contador reverse_active_cap (API): '+fmt('contador_reverse_active_cap','')));
    if(m.devTypeId===47) contadores.append(el('p','gv-fusion-nota','Tensi\u00f3n general (meter_u): '+fmt('tension_meter_u_v','V')+' | Corriente general (meter_i): '+fmt('corriente_meter_i_a','A')));
    body.append(contadores);
    body.append(el('p','gv-fusion-explicacion','Signos P, Q y FP seg\u00fan la API. Sentido importaci\u00f3n/exportaci\u00f3n y unidades de contadores pendientes de contrastar. Hora de consulta, no hora de medici\u00f3n del equipo.'));
  }

  function pintar(datos, id, historico=false) {
    const body = document.getElementById('gv-fusion-cuerpo');
    body.replaceChildren();
    const inversores = Array.isArray(datos.inversores) ? datos.inversores : [];
    const edad = valido(datos.edad_dato_segundos) ? Number(datos.edad_dato_segundos) : null;
    const fusion = window.GVFusionAlarmas;
    const legado = fusion?.aplica(id);
    const sinCom = legado && fusion.desconectada(datos);
    const vigente = !sinCom && !historico && navigator.onLine && datos.datos_desactualizados!==true && edad !== null && edad >= 0 && edad <= LIMITE_EDAD && Date.now()-Date.parse(datos.actualizado_en)>=-120000 && Date.now()-Date.parse(datos.actualizado_en)<=LIMITE_EDAD*1000;
    const mostrarLectura = !sinCom && (vigente || historico);
    const conTelemetria = legado && !mostrarLectura ? [] : inversores.filter(i => i && i.telemetria === true && valido(i.potencia_kw));
    const completo = mostrarLectura && inversores.length > 0 && conTelemetria.length === inversores.length;
    const potencia = completo ? conTelemetria.reduce((s, i) => s + Number(i.potencia_kw), 0) : null;
    const nota = el('p', 'gv-fusion-nota',
      `Estado planta informado por FusionSolar: ${datos.estado || 'Sin información'}. ` +
      `Actualización: ${fechaLocal(datos.actualizado_en)}. ` +
      (historico ? 'HISTÓRICO — no representa el estado actual de los equipos.' : vigente ? `Dato vigente (hace ${Math.floor(edad / 60)} min).` : 'Dato desactualizado o sin hora verificable.'));
    body.append(nota);
    if (legado) {
      const a = !historico && navigator.onLine ? fusion.leer(datos) : null;
      const bloque = el('section', 'gv-fusion-lista');
      bloque.append(el('h3','gv-fusion-subtitulo','Alarmas activas FusionSolar'));
      if (sinCom && fusion.vigente(datos) && !historico)
        bloque.append(el('p','gv-fusion-aviso','Sin comunicación con la planta. No se puede confirmar generación ni falla de inversores.'));
      if (!a) bloque.append(el('p','gv-fusion-aviso','Detalle de alarmas no verificado. Revisar FusionSolar Cloud.'));
      else {
        bloque.append(el('p','gv-fusion-nota', 'Consulta: ' + new Date(a.consulta_ms).toLocaleString('es-CL',{timeZone:'America/Santiago'}) + ' · Ventana de 30 días'));
        if (!a.cantidad) bloque.append(el('p','gv-fusion-nota','Sin alarmas activas devueltas en esta consulta.'));
        for (const alarma of a.activas) {
          const fila = el('div','gv-fusion-fila');
          const info = el('div','gv-fusion-equipo');
          info.append(el('strong','',fusion.nombre(alarma)),
            el('small','', 'Equipo: ' + alarma.equipo + (alarma.tipo_equipo ? ' · ' + alarma.tipo_equipo : '')),
            el('small','', 'Código: ' + alarma.alarmId + ' · Severidad: ' + (alarma.severidad || 'No informada')),
            el('small','', 'Inicio: ' + new Date(alarma.inicio_ms).toLocaleString('es-CL',{timeZone:'America/Santiago'})));
          if (alarma.causa) info.append(el('small','', 'Causa informada: ' + alarma.causa));
          fila.append(info);
          bloque.append(fila);
        }
      }
      body.append(bloque);
    }
    const indicadores = el('div', 'gv-fusion-indicadores');
    agregarDato(indicadores, historico?'POTENCIA REGISTRADA TOTAL':'POTENCIA INSTANTANEA TOTAL', potencia === null ? 'No verificable' : `${fNum(potencia)} kW`, potencia === null || historico ? 'precaucion' : 'potencia');
    agregarDato(indicadores, 'EQUIPOS CON TELEMETRIA', `${conTelemetria.length}/${inversores.length}`);
    agregarDato(indicadores, 'ESTADO DE DATOS', sinCom?'Sin comunicación':historico?'HISTÓRICO':vigente?'Vigente':'Desactualizado', vigente?'ok':'precaucion');
    body.append(indicadores);
    if (!sinCom) window.GVFusionTermicoV53?.paint(body, datos, id, historico);
    body.append(el('p', 'gv-fusion-explicacion',
      historico?'Última consulta guardada en este dispositivo; no confirma disponibilidad actual.':'El contador de telemetría no representa disponibilidad operacional. La potencia total se confirma solo si todas las lecturas son válidas y están vigentes.'));
    const titulo = el('h3', 'gv-fusion-subtitulo', 'Detalle por inversor');
    body.append(titulo);
    if (!inversores.length) {
      body.append(el('p', 'gv-fusion-aviso', 'La API no entregó inversores.'));
      pintarMedidor(body, datos, id, historico);
      return;
    }
    const lista = el('div', 'gv-fusion-lista');
    inversores.forEach((i, n) => {
      const fila = el('div', 'gv-fusion-fila');
      const info = el('div', 'gv-fusion-equipo');
      info.append(el('strong', '', `Inversor ${n + 1}`),
        el('small', '', `ID: ${i.devId ?? 'No disponible'}${i.sn ? ' · SN: ' + i.sn : ''}`),
        el('small', '', `Estado operativo API: ${legado && !mostrarLectura ? 'No verificable' : i.estado_operacion ?? 'No informado'}`));
      const valores = el('div', 'gv-fusion-valores');
      const datoEquipoValido = mostrarLectura && i.telemetria === true && valido(i.potencia_kw);
      valores.append(el('strong', datoEquipoValido && !historico ? 'gv-fusion-pot-ok' : '',
        datoEquipoValido ? `${fNum(i.potencia_kw)} kW` : 'Potencia no verificable'));
      valores.append(el('small', '', valido(i.energia_hoy_kwh) && mostrarLectura
        ? `${historico?"Energía registrada":"Energía hoy"}: ${fNum(i.energia_hoy_kwh)} kWh` : 'Energía de hoy no verificable'));
      if (valido(i.temperatura_c) && mostrarLectura) {
        valores.append(el('small', '', `Temperatura: ${fNum(i.temperatura_c)} °C`));
      }
      valores.append(el('span', datoEquipoValido && !historico ? 'gv-fusion-vigente' : 'gv-fusion-antiguo',
        historico?'Lectura histórica':datoEquipoValido?'Telemetría vigente':'No verificable'));
      fila.append(info, valores);
      lista.append(fila);
    });
    body.append(lista);
    pintarMedidor(body, datos, id, historico);
  }

  async function abrir(id, boton) {
    const planta = PLANTAS[id];
    if (!planta) return;
    const d = crearDialogo();
    origen = boton;
    d.querySelector('h2').textContent = id === 'santa-leonides' ? 'Santa Le\u00f3nides' : planta.nombre;
    const body = d.querySelector('#gv-fusion-cuerpo');
    body.replaceChildren(el('p', 'gv-fusion-nota', 'Consultando diagnóstico de inversores…'));
    if (!d.open) d.showModal();
    const consulta = ++secuencia;
    try {
      if (!navigator.onLine) throw Error('Sin conexion');
      const r = await fetch(`${BASE}/api/fusionsolar/${id}`, { cache: 'no-store' });
      if (!r.ok) throw Error(`HTTP ${r.status}`);
      const datos = await r.json();
      if (!navigator.onLine || datos.error) {
        throw Error('Respuesta no verificable');
      }
      window.GVOfflineV50?.saveSanta(id,datos);
      if (consulta === secuencia && d.open) pintar(datos, id);
    } catch (e) {
      if (consulta === secuencia && d.open) {
        const s=window.GVOfflineV50?.readSanta(id);
        if(s){pintar(s.data,id,true);return;}
        body.replaceChildren(el('p', 'gv-fusion-aviso',
          'No fue posible consultar FusionSolar desde GridVision. Verificar la conexión con el backend.'));
      }
      console.warn('GridVision diagnóstico FusionSolar:', e);
    }
  }

  window.addEventListener('offline',()=>{if(dialogo?.open)dialogo.close();});
  function instalar() {
    for (const [id, config] of Object.entries(PLANTAS)) {
      const tarjeta = document.getElementById(config.card);
      const valores = tarjeta?.querySelector('.solar-values');
      if (!tarjeta || !valores || tarjeta.querySelector('.gv-fusion-banda')) continue;
      const banda = el('div', 'gv-fusion-banda');
      const texto = el('span', '', 'Diagnóstico por inversor');
      const boton = el('button', 'gv-fusion-ver', 'Ver equipos');
      boton.type = 'button';
      boton.setAttribute('aria-haspopup', 'dialog');
      boton.setAttribute('aria-controls', 'gv-fusion-diagnostico');
      // Detener la navegación de la tarjeta hacia GridVision.
      boton.addEventListener('click', e => {
        e.preventDefault(); e.stopPropagation(); abrir(id, boton);
      });
      boton.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      });
      banda.append(texto, boton);
      valores.insertAdjacentElement('afterend', banda);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', instalar);
  else instalar();
})();
