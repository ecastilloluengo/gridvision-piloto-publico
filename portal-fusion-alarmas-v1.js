/* Alarmas Northbound Techo/Paidahuen; independientes de telemetría. */
((root) => {
  'use strict';
  const ids = ['techo', 'paidahuen'];
  const aplica = id => ids.includes(id);
  const vigente = (datos, ahora = Date.now()) => {
    const edad = datos?.edad_dato_segundos;
    const fecha = Date.parse(datos?.actualizado_en);
    if (datos?.datos_desactualizados === true || !Number.isFinite(edad) || edad < 0 || edad >= 720 ||
        !Number.isFinite(fecha) || fecha > ahora + 120000 || fecha + 720000 <= ahora) return 0;
    return Math.min(fecha + 720000, ahora + (720-edad)*1000);
  };
  const desconectada = datos => /SIN COMUNICACI[ÓO]N/.test(String(datos?.estado).toUpperCase());
  function leer(datos, ahora = Date.now()) {
    const a = datos?.alarmas;
    if (!a || a.verificadas !== true || a.ventana_dias !== 30 ||
        a.vigencia_segundos !== 2100 || !Number.isFinite(a.consulta_ms) ||
        !Number.isFinite(a.edad_segundos) || a.edad_segundos < 0 || a.edad_segundos >= 2100 ||
        a.consulta_ms > ahora + 120000 || ahora >= a.consulta_ms + 2100000 ||
        !Array.isArray(a.activas) || a.cantidad !== a.activas.length ||
        !a.activas.every(x => typeof x?.firma === 'string' && x.firma &&
          typeof x.nombre === 'string' && x.nombre && typeof x.equipo === 'string')) return null;
    return {...a, vence: Math.min(a.consulta_ms + 2100000, ahora + (2100-a.edad_segundos)*1000)};
  }
  function nombre(a) {
    return /^network connection error$/i.test(a.nombre.trim()) ? 'Error de conexión de red' : a.nombre;
  }
  function condicion(datos, ahora = Date.now()) {
    const a = leer(datos, ahora);
    if (a?.cantidad > 0) {
      const principal = a.activas.slice().sort((x,y) => (Number(x.nivel)||99)-(Number(y.nivel)||99))[0];
      return {firma:'fusion-real:'+JSON.stringify(a.activas.map(x=>x.firma).sort()),
        texto: (desconectada(datos) && vigente(datos, ahora) ? 'Sin comunicación. ' : '') +
          nombre(principal) + (principal.severidad ? ' · ' + principal.severidad : '') +
          ' · ' + principal.equipo + (a.cantidad > 1 ? ' · +' + (a.cantidad-1) + ' alarma(s)' : ''),
        nivel:'aviso', vence:a.vence};
    }
    if (vigente(datos, ahora) && desconectada(datos)) {
      return {firma:'fusion-comunicacion', texto:'Sin comunicación con FusionSolar. Generación no verificable. ' +
        (a ? 'Sin detalle de alarma en la consulta.' : 'Detalle de alarma no verificado.'), nivel:'aviso',
        vence:vigente(datos, ahora)};
    }
    return null;
  }
  const api = {aplica, vigente, desconectada, leer, nombre, condicion};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GVFusionAlarmas = api;
})(typeof window !== 'undefined' ? window : globalThis);
