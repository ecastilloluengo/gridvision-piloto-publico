/* GridVision: consulta de solo lectura compartida exclusivamente para Lo Aguirre.
 * El backend conserva sus cachés y límites por fabricante; nunca se fuerza su renovación.
 * La primera respuesta de SolaX puede llegar antes de sus alarmas asíncronas. */
(function (root) {
  'use strict';
  const plantas = {
    'lo-aguirre': {ruta:'/api/solax/lo-aguirre', intervalo:60000, asincrona:true}
  };
  // 5, 15, 35 y 50 segundos acumulados (más la duración de cada consulta).
  // Solo durante la entrada o recuperación de conexión y solo para alarmas asíncronas.
  const reintentos = [5000,10000,20000,15000];
  const esperaMinima = 3000;
  function crear({fetcher, base, online, validar, reloj=Date.now,
                   programar=setTimeout, cancelar=clearTimeout, avisar=console.warn}) {
    const estados = Object.fromEntries(Object.keys(plantas).map(id=>[id,{
      oyentes:new Set(), ultima:null, finalizada:-Infinity, activa:null, timer:null,
      epoca:0, inicial:true, intento:0, ctrl:null, proxima:0
    }]));
    function emitir(id, lectura) {
      const e=estados[id];
      e.ultima=lectura;
      for (const fn of e.oyentes) {
        try { fn(lectura); } catch (error) { avisar('GridVision PFV, vista '+id, error); }
      }
    }
    function suscribir(id, fn) {
      const e=estados[id];
      if(!e)throw Error('PFV desconocida');
      e.oyentes.add(fn);
      if(e.ultima)fn(e.ultima);
      return ()=>e.oyentes.delete(fn);
    }
    function limpiarTimer(e) {
      if(e.timer!==null)cancelar(e.timer);
      e.timer=null;
    }
    function siguiente(id, demora) {
      const e=estados[id];
      limpiarTimer(e);
      e.proxima=reloj()+demora;
      if(online())e.timer=programar(()=>{ e.timer=null; solicitar(id); },demora);
    }
    function solicitar(id, {retorno=false}={}) {
      const e=estados[id], config=plantas[id];
      if(!e) return Promise.resolve({datos:null,error:new Error('PFV desconocida'),verificando:false});
      if(!online())return Promise.resolve({datos:null,error:new Error('Sin conexión'),verificando:false});
      if(e.activa)return e.activa;
      // Al volver a la pestaña no adelantar reintentos iniciales ni disparar
      // una consulta recién finalizada. El botón manual comparte la llamada en curso.
      if(e.ultima && (reloj()-e.finalizada<esperaMinima ||
         (retorno && reloj()<e.proxima)))return Promise.resolve(e.ultima);
      limpiarTimer(e);
      const epoca=e.epoca;
      const ctrl=new AbortController();
      e.ctrl=ctrl;
      const timeout=programar(()=>ctrl.abort(),130000);
      const trabajo=Promise.resolve().then(async()=>{
        let datos=null,error=null;
        try {
          const r=await fetcher(base+config.ruta,{cache:'no-store',signal:ctrl.signal});
          if(!r.ok)throw Error('HTTP '+r.status);
          datos=await r.json();
          if(!datos || typeof datos!=='object' || datos.error)throw Error('Respuesta no verificable');
        } catch(err) { datos=null;error=err; }
        finally { cancelar(timeout); }
        if(e.epoca!==epoca || !online())return {datos:null,error:new Error('Consulta interrumpida'),verificando:false};
        let verificada=false;
        if(datos && config.asincrona) {
          try { verificada=!!validar(id,datos); } catch(_) {}
        }
        let demora=config.intervalo, verificando=false;
        if(config.asincrona && e.inicial && !verificada && e.intento<reintentos.length) {
          demora=reintentos[e.intento++];
          // Ante un error de transporte no disfrazar una desconexión como una consulta pendiente.
          verificando=!error;
        } else { e.inicial=false; }
        e.finalizada=reloj();
        const lectura={datos,error,verificando};
        emitir(id,lectura);
        siguiente(id,demora);
        return lectura;
      }).finally(()=>{
        if(e.activa===trabajo){ e.activa=null;e.ctrl=null; }
      });
      e.activa=trabajo;
      return trabajo;
    }
    function suspender() {
      for(const e of Object.values(estados)) {
        e.epoca++;limpiarTimer(e);e.ctrl?.abort();e.ctrl=null;e.activa=null;
        e.ultima=null;e.finalizada=-Infinity;e.inicial=true;e.intento=0;e.proxima=0;
      }
    }
    function renovar(retorno=false) {
      return Promise.allSettled(Object.keys(estados).map(id=>solicitar(id,{retorno})));
    }
    return {suscribir,solicitar,renovar,suspender};
  }
  if(typeof module!=='undefined' && module.exports){module.exports={crear};return;}
  const base=/^(localhost|127\.0\.0\.1)$/.test(location.hostname)?location.origin:'https://gridvision-piloto-publico.onrender.com';
  const consultas=crear({fetcher:(...args)=>fetch(...args),base,online:()=>navigator.onLine,
    validar:(_,datos)=>root.GVSolaxAlarmas?.leer(datos)});
  root.GVSolaxConsulta=consultas;
  const inicio=()=>consultas.renovar();
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',inicio,{once:true});
  else inicio();
  root.addEventListener('offline',()=>consultas.suspender());
  root.addEventListener('online',inicio);
  root.addEventListener('pageshow',e=>{if(e.persisted)consultas.renovar(true);});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)consultas.renovar(true);});
})(typeof window!=='undefined'?window:globalThis);
