(() => {
  'use strict';
  const plantas = [
    ['lo-aguirre','Lo Aguirre',150,3], ['techo','VSE Techo',125,4],
    ['paidahuen','VSE Paidahuen',240,4], ['santa-leonides','Santa Le\u00f3nides',100,1],
    ['santa-berta','Santa Berta',150,2]
  ];
  const $ = id => document.getElementById(id);
  const fmt = n => n.toLocaleString('es-CL',{maximumFractionDigits:2});
  function leer(id, unidad) {
    const texto = $(id)?.textContent.trim() || '';
    const m = texto.match(/^(-?\d+(?:\.\d{3})*(?:,\d+)?)[\s\u00a0]*([^\s]+)$/);
    if (!m || m[2].toLowerCase() !== unidad.toLowerCase()) return null;
    const n = Number(m[1].replace(/\./g,'').replace(',','.'));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  function pintar() {
    const card = $('solar-resumen-pfv');
    if (!card) return;
    let pot=0, energia=0, np=0, ne=0, ni=0, oper=0, ok=0;
    for (const [id,nombre,nominal,total] of plantas) {
      const estado=$('solar-status-'+id);
      // Do not sum offline, unverified, partial, or stored values.
      const vigente = navigator.onLine && estado?.classList.contains('estado-ok') && /^ok$/i.test(estado.textContent.trim());
      if (vigente) ok++;
      const p=vigente?leer('solar-power-'+id,'kW'):null;
      const e=vigente?leer('solar-energy-'+id,'kWh'):null;
      if(p!==null){pot+=p;np++;}
      if(e!==null){energia+=e;ne++;}
      const m=vigente?($('solar-inverters-'+id)?.textContent.trim()||'').match(/^(\d+)\s*\/\s*(\d+)$/):null;
      if(m && Number(m[2])===total && Number(m[1])<=total){oper+=Number(m[1]);ni++;}
      $('gv-res-p-'+id).textContent=p===null?'-- kW':fmt(p)+' kW';
      $('gv-res-bar-'+id).style.width=(p===null?0:Math.min(100,p/nominal*100))+'%';
    }
    $('gv-res-pot').textContent=np===5?fmt(pot)+' kW':'-- kW';
    $('gv-res-energia').textContent=ne===5?fmt(energia)+' kWh':'-- kWh';
    $('gv-res-inv').textContent=ni===5?oper+' / 14':'-- / 14';
    $('gv-res-estado').textContent=ok===5?'5 / 5 OK':ok+' / 5 OK';
    $('gv-res-estado').className='solar-status '+(ok===5?'estado-ok':'estado-espera');
    $('gv-res-cobertura').textContent='Potencia: '+np+'/5 | Energ\u00eda: '+ne+'/5 | Inversores: '+ni+'/5';
    $('gv-res-aviso').textContent= np===5 && ne===5 && ni===5?'Lecturas completas seg\u00fan las tarjetas. Alarmas no consolidadas.':'Datos incompletos. No se calcula un total con datos faltantes.';
  }
  function iniciar(){
    if(!$('solar-resumen-pfv'))return;
    let pendiente=false;
    const actualizar=()=>{if(pendiente)return;pendiente=true;setTimeout(()=>{pendiente=false;pintar();},100);};
    for(const [id] of plantas){const c=$('solar-'+id);if(c)new MutationObserver(actualizar).observe(c,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});}
    window.addEventListener('online',actualizar);window.addEventListener('offline',actualizar);
    pintar();setInterval(pintar,15000);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',iniciar,{once:true});else iniciar();
})();
