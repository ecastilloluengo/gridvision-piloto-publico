/* Portal Pecket Energy: totales parciales por magnitud, ceros validos y respaldo V5.0. */
(() => {
  'use strict';
  const plantas=[['lo-aguirre','Lo Aguirre',150,3],['techo','VSE Techo',125,4],['paidahuen','VSE Paidahuen',240,4],['santa-leonides','Santa Leónides',100,1],['santa-berta','Santa Berta',150,2]];
  const $=id=>document.getElementById(id);
  const fmt=n=>n.toLocaleString('es-CL',{maximumFractionDigits:2});
  const txt=e=>e?.textContent.trim()||'';
  function leer(e,unidad){
    const m=txt(e).match(/^(-?\d+(?:\.\d{3})*(?:,\d+)?)[\s\u00a0]*([^\s]+)$/);
    if(!m||m[2].toLowerCase()!==unidad.toLowerCase())return null;
    const n=Number(m[1].replace(/\./g,'').replace(',','.'));
    return Number.isFinite(n)&&n>=0?n:null;
  }
  function conteo(e,total){const m=txt(e).match(/^(\d+)\s*\/\s*(\d+)$/);return m&&Number(m[2])===total&&Number(m[1])<=total?Number(m[1]):null;}
  function etiqueta(id,t){const e=$(id)?.previousElementSibling;if(e)e.textContent=t;}
  function badge(texto,clase){const e=$('gv-res-estado');e.textContent=texto;e.className='solar-status '+clase;}
  function fila(f,historico=false){
    const e=$('gv-res-p-'+f.id),bar=$('gv-res-bar-'+f.id);if(!e||!bar)return;
    e.textContent=f.p===null?'-- kW':fmt(f.p)+' kW'+(!historico&&(f.est||f.parcial)?'*':'');
    e.title=historico?'Potencia registrada, no vigente':f.est?'Cero estimado por horario solar nocturno; no es telemetria.':f.parcial?'Suma parcial de potencia vigente; total de planta no confirmado.':f.p===null?'Potencia no verificable':'Potencia informada por la planta';
    bar.style.width=(f.p===null?0:Math.min(100,f.p/f.nominal*100))+'%';
  }
  function historico(cache){
    const s=cache?.read('resumen'),d=s?.data;
    if(!d||!Number.isFinite(d.pot)||d.pot<0||!Number.isFinite(d.energia)||d.energia<0||!Number.isInteger(d.oper)||d.oper<0||d.oper>14||!Array.isArray(d.filas)||d.filas.length!==5||!plantas.every(([id,,nominal])=>d.filas.some(f=>f.id===id&&f.nominal===nominal&&Number.isFinite(f.p)&&f.p>=0)))return false;
    $('gv-res-pot').textContent=fmt(d.pot)+' kW';$('gv-res-energia').textContent=fmt(d.energia)+' kWh';$('gv-res-inv').textContent=d.oper+' / 14';
    badge('HISTÓRICO','estado-espera');d.filas.forEach(f=>fila(f,true));
    etiqueta('gv-res-pot','Potencia total registrada');etiqueta('gv-res-energia','Energía total registrada');etiqueta('gv-res-inv','Último conteo');
    $('gv-res-cobertura').textContent='Última captura completa: 5/5 · 0 lecturas vigentes verificadas';
    $('gv-res-aviso').textContent='HISTÓRICO · Captura '+cache.date(s.source)+' · Lecturas no simultáneas. No representa generación actual.';
    return true;
  }
  function pintar(){
    if(!$('solar-resumen-pfv'))return;
    const online=navigator.onLine,cache=window.GVOfflineV50,solar=window.GVPortalSolarOffline;
    if(!online&&historico(cache))return;
    let pot=0,energia=0,np=0,ne=0,ni=0,oper=0,ok=0,npc=0,nec=0,estimadas=0,energiaGuardada=0;
    const filas=[];
    for(const [id,nombre,nominal,total] of plantas){
      const estado=$('solar-status-'+id),power=$('solar-power-'+id),energy=$('solar-energy-'+id),inv=$('solar-inverters-'+id),update=$('solar-update-'+id);
      const estadoTexto=txt(estado),fuente=txt(update);
      const vigente=online&&estado?.classList.contains('estado-ok')&&/^ok$/i.test(estadoTexto)&&!estado.dataset?.gvSolarHistorico;
      if(vigente)ok++;
      const cuentaParcial=online&&inv?.title==='Inversores con telemetria en la consulta actual'&&/^(PARCIAL|FALLA)$/.test(estadoTexto)&&/^Consulta parcial:/.test(fuente);
      const solaxActual=online&&id==='lo-aguirre'&&!estado?.dataset?.gvSolarHistorico&&!/HIST[ÓO]RICO|SIN RESPALDO/i.test(estadoTexto)&&(/inversores con potencia vigente/.test(fuente)||/^Último dato SolaX:/.test(fuente));
      // ESPERA y FALLA pueden informar datos validos. Verificar el timestamp de cada inversor.
      const solaxDatos=Array.isArray(window.__gvSolaxLoAguirreSnapshot)?window.__gvSolaxLoAguirreSnapshot:[];
      const solaxVigentes=solaxActual?solaxDatos.filter(x=>{
        const t=Date.parse(String(x?.ultimo_dato||'').replace(' ','T'));
        return x?.nivel!=='sin_datos'&&x?.potencia_ac!=null&&String(x.potencia_ac).trim()!==''&&Number.isFinite(Number(x.potencia_ac))&&Number.isFinite(t)&&Date.now()-t>=-120000&&Date.now()-t<=600000;
      }):[];
      const solaxCuenta=solaxActual&&solaxDatos.length<=3&&new Set(solaxDatos.map(x=>x?.nombre)).size===solaxDatos.length?solaxVigentes.length:null;
      const santaActual=online&&id.startsWith('santa-')&&/^(FALLA|DATOS PARCIALES)$/.test(estadoTexto)&&/^FusionSolar · consulta /.test(fuente);
      const i=id==='lo-aguirre'?(solaxCuenta!==null&&solaxCuenta===conteo(inv,total)?solaxCuenta:null):(vigente||cuentaParcial||santaActual)?conteo(inv,total):null;
      if(i!==null){oper+=i;ni++;}
      let p=(id==='lo-aguirre'?solaxActual&&i!==null&&i>0:vigente||santaActual)&&!power?.dataset?.gvSolarHistorico?leer(power,'kW'):null;
      let est=false,parcial=p!==null&&i!==total;
      // No inferir un cero nocturno cuando falta una lectura.
      if(p!==null){pot+=p;np++;if(est)estimadas++;else if(!parcial)npc++;}
      let e=(vigente||santaActual)&&!energy?.dataset?.gvSolarHistorico?leer(energy,'kWh'):null;
      let completa=e!==null&&vigente;
      // SolaX tiene un registro por inversor y dia civil chileno. No sumar el dia anterior.
      if(id==='lo-aguirre'&&online){
        const hoy=solar?.resumenEnergiaSolax?.();
        e=null;completa=false;
        if(hoy&&Number.isFinite(hoy.kwh)&&hoy.kwh>=0&&Number.isInteger(hoy.equipos)&&hoy.equipos>0&&hoy.equipos<=3){
          const actual=solaxActual&&i===3&&!energy?.dataset?.gvSolarHistorico?leer(energy,'kWh'):null;
          e=actual!==null&&hoy.equipos===3?actual:hoy.kwh;
          completa=hoy.equipos===3;
          if(actual===null||hoy.equipos<3)energiaGuardada++;
        }
      }
      if(e!==null){energia+=e;ne++;if(completa)nec++;}
      filas.push({id,p,nominal,fuente,est,parcial});
    }
    if(online&&np===0&&ne===0&&ni===0&&historico(cache))return;
    filas.forEach(f=>fila(f));
    const pCompleta=npc===5, pEst=estimadas>0, eCompleta=nec===5;
    $('gv-res-pot').textContent=np?fmt(pot)+' kW'+(!pCompleta?'*':''):'-- kW';
    $('gv-res-energia').textContent=ne?fmt(energia)+' kWh'+(!eCompleta||energiaGuardada?'*':''):'-- kWh';
    $('gv-res-inv').textContent=ni?oper+' / 14':'-- / 14';
    etiqueta('gv-res-pot',pCompleta?'Potencia total actual':pEst?'Potencia estimada/parcial':'Potencia parcial informada');
    etiqueta('gv-res-energia',eCompleta&&!energiaGuardada?'Energía hoy total':eCompleta?'Energía hoy registrada':'Energía hoy parcial');
    etiqueta('gv-res-inv','Inversores informados');
    badge(!online?'SIN DATOS':npc+' / 5 INFORMADAS',online&&pCompleta&&eCompleta&&ni===5&&oper===14?'estado-ok':'estado-espera');
    $('gv-res-cobertura').textContent='Potencia: '+npc+'/5 verificadas'+(estimadas?' + '+estimadas+' est.':'')+' | Energía: '+nec+'/5 completas | Inversores: '+(ni?oper:'--')+'/14';
    const notas=[];
    if(!online)notas.push('Sin conexión y sin captura completa guardada.');
    else{
      if(pEst)notas.push('* Lo Aguirre: 0 kW estimado por noche, no medido.');
      if(np&&npc+estimadas<5)notas.push('Potencia parcial: faltan lecturas completas.');
      if(!np&& (ne||ni))notas.push('Potencia no verificable.');
      if(!ne&&(np||ni))notas.push('Energía del día no disponible.');
      if(!ni&&(np||ne))notas.push('Conteo de inversores no verificable.');
      if(ne&&(!eCompleta||energiaGuardada))notas.push('Energía según datos disponibles del día; puede ser parcial o registrada anteriormente.');
      if(ni&&oper<14)notas.push('Inversores informados: '+oper+'/14; los restantes no están verificados.');
      if(!np&&!ne&&!ni)notas.push('Sin lecturas disponibles.');
      if(!notas.length)notas.push('Lecturas completas según las tarjetas. Alarmas no consolidadas.');
    }
    $('gv-res-aviso').textContent=notas.join(' ');
    // Mantener solo capturas completas y sin valores estimados o energia recuperada.
    if(online&&pCompleta&&eCompleta&&!energiaGuardada&&ni===5&&oper===14){
      const data={pot,energia,oper,filas:filas.map(({id,p,nominal,fuente})=>({id,p,nominal,fuente}))};const old=cache?.read('resumen');
      if(JSON.stringify(old?.data)!==JSON.stringify(data))cache?.save('resumen',data,Date.now());
    }
  }
  function iniciar(){
    if(!$('solar-resumen-pfv'))return;
    let pendiente=false;
    const actualizar=()=>{if(pendiente)return;pendiente=true;setTimeout(()=>{pendiente=false;pintar();},100);};
    for(const [id] of plantas){const c=$('solar-'+id);if(c)new MutationObserver(actualizar).observe(c,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});}
    window.addEventListener('online',actualizar);window.addEventListener('offline',actualizar);pintar();setInterval(pintar,15000);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',iniciar,{once:true});else iniciar();
})();
