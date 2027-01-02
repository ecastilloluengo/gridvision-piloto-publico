/* Lo Aguirre: una sola interpretación de la lectura eléctrica para todas las vistas. */
(function(root) {
  'use strict';
  const NOMINALES = [60, 40, 50];
  const VIGENCIA_MS = 10 * 60 * 1000;
  const TOLERANCIA_MS = 120000;
  const niveles = new Set(['ok', 'falla', 'espera']);
  const formato = v => v === null ? 'No verificable' :
    v.toLocaleString('es-CL', {maximumFractionDigits:2}) + ' kW';
  function fecha(valor) {
    return typeof valor === 'string' && valor.trim()
      ? Date.parse(valor.replace(' ', 'T')) : NaN;
  }
  function numero(v) {
    if (typeof v !== 'number' && typeof v !== 'string' || String(v).trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function crear(entrada, ahora=Date.now(), {esNoche=()=>false, alarmaActiva=false}={}) {
    const lista = Array.isArray(entrada) ? entrada : [];
    const filas = NOMINALES.map(nominal => {
      // No sumar dos veces un equipo ni aceptar un inventario ambiguo.
      const candidatos = lista.filter(e => e && numero(e.potencia_nominal_kw) === nominal);
      const e = candidatos.length === 1 ? candidatos[0] : {};
      const fechaMs = fecha(e.ultimo_dato);
      const edad = ahora - fechaMs;
      const vigente = niveles.has(e.nivel) && Number.isFinite(fechaMs) &&
        edad >= -TOLERANCIA_MS && edad <= VIGENCIA_MS;
      const vatios = numero(e.potencia_ac);
      const potenciaKw = vigente && vatios !== null ? vatios / 1000 : null;
      return Object.freeze({
        nombre: 'Inversor ' + nominal + ' kW', potencia_nominal_kw:nominal,
        nivel:e.nivel || 'sin_datos', estado:typeof e.estado === 'string' ? e.estado : '',
        ultimo_dato:typeof e.ultimo_dato === 'string' ? e.ultimo_dato : null,
        fechaMs, vigente, potenciaKw, potencia_ac:potenciaKw === null ? null : vatios
      });
    });
    const vigentes = filas.filter(e => e.vigente);
    const telemetria = filas.filter(e => e.potenciaKw !== null);
    const total = NOMINALES.length;
    const conTelemetria = telemetria.length;
    const operativos = vigentes.filter(e => e.nivel === 'ok').length;
    const fallasVigentes = vigentes.filter(e => e.nivel === 'falla').length;
    const fallasConocidas = filas.filter(e => e.nivel === 'falla').length;
    const enEspera = vigentes.filter(e => e.nivel === 'espera').length;
    // Espera nocturna esperada, no confirmación de generación ni disponibilidad contractual.
    // El servidor también agrupa AUTOTEST, ACTUALIZANDO y estados desconocidos como espera.
    const estadosNocturnos = new Set(['ESPERA', 'SLEEP', 'STANDBY']);
    const enEsperaNocturna = !alarmaActiva && esNoche(ahora) ? vigentes.filter(e =>
      e.nivel === 'espera' && e.potenciaKw === 0 && esNoche(e.fechaMs) &&
      estadosNocturnos.has(e.estado.trim().toUpperCase())).length : 0;
    const okOEsperaNocturna = operativos + enEsperaNocturna;
    const sinVerificar = total - vigentes.length;
    const potenciaTotalKw = conTelemetria ? telemetria.reduce((s,e) => s + e.potenciaKw, 0) : null;
    const ultima = vigentes.reduce((a,e) => !a || e.fechaMs > a.fechaMs ? e : a, null);
    const ultimaFuente = ultima?.ultimo_dato ?? null;
    const textoLectura = ultimaFuente ? 'Último dato eléctrico SolaX: ' + ultimaFuente : 'Sin lectura eléctrica vigente';
    const venceEn = vigentes.length ? Math.min(...vigentes.map(e => e.fechaMs + VIGENCIA_MS + 1)) : null;
    const estado = fallasVigentes ? 'FALLA' : !vigentes.length ? 'SIN DATOS VIGENTES' :
      conTelemetria < total || sinVerificar ? 'COMUNICACIÓN PARCIAL' :
      operativos === total ? 'OK' : 'ESPERA';
    return Object.freeze({filas:Object.freeze(filas),total,operativos,fallasVigentes,fallasConocidas,
      enEspera,enEsperaNocturna,okOEsperaNocturna,sinVerificar,conTelemetria,potenciaTotalKw,potenciaTexto:formato(potenciaTotalKw),
      ultimaFuente,textoLectura,venceEn,estado});
  }
  const api = {crear,formato};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GVSolaxEstado = api;
})(typeof window !== 'undefined' ? window : globalThis);
