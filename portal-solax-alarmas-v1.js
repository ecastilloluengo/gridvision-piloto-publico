/* Lectura independiente de alarmas activas SolaX. Sin historicos. */
(function (root) {
  'use strict';
  const TTL = 180000;
  function leer(datos, ahora = Date.now()) {
    const a = datos?.alarmas;
    if (!a || a.verificadas !== true || !Number.isInteger(a.consulta_ms) ||
        a.consulta_ms > ahora + 120000 || ahora >= a.consulta_ms + TTL ||
        !Number.isInteger(a.cantidad) || a.cantidad < 0 ||
        !Array.isArray(a.muestra) || a.muestra.length > a.cantidad ||
        (a.cantidad > 0 && a.muestra.length === 0) ||
        a.muestra_completa !== (a.muestra.length === a.cantidad) ||
        !a.muestra.every(x => x && ['nombre','codigo','equipo','inicio'].every(k =>
          typeof x[k] === 'string' && x[k].trim()))) return null;
    const items = a.muestra.map(x => x.equipo + ': ' + x.nombre + ' ('+x.codigo+')');
    const texto = a.cantidad + ' alarma(s) activa(s) SolaX' +
      (items.length ? ': ' + items.slice(0, 2).join(' / ') : '') +
      (a.cantidad > 2 ? ' / …' : '') + '. Revisar SolaX Cloud.';
    const firma = 'solax-real:' + JSON.stringify([a.cantidad,
      a.muestra.map(x => [x.equipo, x.codigo, x.inicio, x.nombre]).sort()]);
    return {cantidad:a.cantidad, vence:a.consulta_ms+TTL, texto, firma};
  }
  root.GVSolaxAlarmas = {leer};
})(typeof module !== 'undefined' && module.exports ? module.exports : window);
