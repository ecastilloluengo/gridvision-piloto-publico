/* GridVision Lo Aguirre: diagnostico de potencia, sin llamadas adicionales al backend. */
(() => {
  'use strict';
  const ID = 'gv-solax-v7-potencias';
  const URL_SOLAX = 'https://global.solaxcloud.com/user-center/';
  // Sin caché ni cálculo propios: leer el registro ya aplicado a la tarjeta.
  const formato = valor => window.GVSolaxEstado.formato(valor);

  function crear() {
    const dlg = document.getElementById('gv-solax-v5-dialogo');
    if (!dlg) return null;
    let el = document.getElementById(ID);
    if (el) return el;
    el = document.createElement('section');
    el.id = ID;
    el.className = 'gv-solax-v7-potencias';
    el.setAttribute('aria-label', 'Potencia instantanea de inversores');
    const indicadores = dlg.querySelector('#gv-solax-v5-indicadores');
    if (indicadores) indicadores.insertAdjacentElement('afterend', el);
    else dlg.appendChild(el);
    return el;
  }
  function renderizar() {
    const destino = crear();
    if (!destino) return;
    destino.replaceChildren();
    const modelo = window.__gvSolaxLoAguirreEstado;
    const datos = modelo?.filas ?? [];
    const validos = modelo?.conTelemetria ?? 0;
    const completos = validos === 3;

    const titulo = document.createElement('div');
    titulo.className = 'gv-solax-v7-head';
    const bloque = document.createElement('div');
    const etiqueta = document.createElement('span');
    etiqueta.textContent = completos ? 'POTENCIA INSTANTÁNEA TOTAL' : 'POTENCIA INSTANTÁNEA REPORTADA';
    const valor = document.createElement('strong');
    valor.textContent = modelo?.potenciaTexto ?? 'No verificable';
    const nota = document.createElement('small');
    nota.textContent = completos
      ? 'Suma de los 3 inversores · lecturas vigentes'
      : validos > 0
        ? `Lectura parcial · ${validos}/3 inversores con potencia vigente. Total no confirmado.`
        : 'Sin potencia vigente de los inversores. Total no verificable.';
    const fecha = document.createElement('small');
    fecha.textContent = modelo?.textoLectura ?? 'Sin lectura eléctrica vigente';
    bloque.append(etiqueta, valor, nota, fecha);
    const enlace = document.createElement('a');
    enlace.textContent = 'Abrir SolaX Cloud';
    enlace.href = URL_SOLAX;
    enlace.target = '_blank';
    enlace.rel = 'noopener noreferrer';
    enlace.addEventListener('click', e => e.stopPropagation());
    titulo.append(bloque, enlace);
    destino.appendChild(titulo);

    // Agregar potencia a las filas YA EXISTENTES del diagnostico V5.
    // Evita duplicar nombres, estados y horarios en el modal.
    const filas = document.querySelectorAll('#gv-solax-v5-filas .gv-solax-v5-fila');
    filas.forEach((fila, i) => {
      const e = datos[i];

      let marcador = fila.querySelector('.gv-solax-v7-kw');
      if (!marcador) {
        marcador = document.createElement('strong');
        marcador.className = 'gv-solax-v7-kw';
        const contenedor = fila.querySelector('.gv-solax-v5-estados') || fila;
        contenedor.appendChild(marcador);
      }
      marcador.textContent = e?.potenciaKw != null
        ? formato(e.potenciaKw) : 'Potencia no verificable';
      marcador.title = e?.ultimo_dato ?? 'Sin fecha verificable';
    });
  }
  function preparar() { if (document.getElementById('gv-solax-v5-dialogo')) renderizar(); }
  window.addEventListener('gv:solax:lo-aguirre-actualizado', preparar);
  preparar();
  document.addEventListener('click', e => {
    if (e.target.closest('.gv-solax-v5-abrir')) queueMicrotask(preparar);
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.closest('.gv-solax-v5-abrir')) queueMicrotask(preparar);
  }, true);
  const estilos = document.createElement('style');
  estilos.textContent = `
    .gv-solax-v7-potencias{margin:0 24px 18px;border:1px solid #2d516b;background:#092439;border-radius:12px;padding:14px;color:#ecfaff}
    .gv-solax-v7-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;border-bottom:1px solid #32506a;padding-bottom:12px;margin-bottom:8px}
    .gv-solax-v7-head>div{display:grid;gap:5px;min-width:0}
    .gv-solax-v7-head span{font-size:10px;letter-spacing:.07em;color:#98c1d8;font-weight:800}
    .gv-solax-v7-head strong{font-size:24px;line-height:1.2;color:#a8e9c2}
    .gv-solax-v7-head small,.gv-solax-v7-fila small{font-size:10px;line-height:1.4;color:#a6bdcc}
    .gv-solax-v7-head a{flex:none;text-decoration:none;border:1px solid #3a7595;border-radius:8px;padding:9px 11px;color:#a1e5ff;font-size:11px;font-weight:700}
    .gv-solax-v7-head a:hover{background:#153d56}
    .gv-solax-v7-kw{display:block!important;margin-top:5px;color:#c1e7fb!important;font-size:12px!important;font-weight:800}
    @media(max-width:600px){.gv-solax-v7-potencias{margin:0 14px 15px;padding:12px}.gv-solax-v7-head{flex-direction:column}.gv-solax-v7-head a{align-self:flex-start}.gv-solax-v7-head small{overflow-wrap:anywhere}}
  `;
  document.head.appendChild(estilos);
})();