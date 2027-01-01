/* GridVision SEN Offline V1. Alcance: los tres visores y recursos estáticos,
   nunca API/clima/alertas en vivo ni teselas externas. */
'use strict';
const CACHE='gridvision-nav-offline-v1';
const CORE=['portal.html','portal-salud-v1.js','portal-salud-v1.css',
  'informe-meteorologico.html','informe-meteorologico-activos.js','informe-meteorologico-lineas.js','informe-meteorologico-compartir.js','informe-meteorologico-exportar-v2.js','informe-meteorologico-resumen-diario.js','informe-meteorologico-offline-v51.js',
  'gv-offline-v50.js','sitr.html','sitr-tabla.js','sitr-tabla.css',
  'portal-alertas-pfv-v49.js',
  'portal-meteo-v45.js',
  'portal-solax-estado-v1.js','portal-solax-consultas-v1.js','portal-solax-alarmas-v1.js','portal-fusion-alarmas-v1.js',
  'portal-meteo-v46-solax.js','portal-alertas-pfv-v50-solax.js',
  'fusionsolar-detalle-v461.js',
  'portal-santa-v2.js',
  'portal-resumen-pfv-v43.js',

  'portal.css',
  'portal.js',
  'portal-offline.js',
  'buscador-activos.html', // GV_PORTAL_EQM_OFFLINE_V1
  'portal-solax-diagnostico-potencias.js',
  'portal-alertas-pfv.js',
  'fusionsolar-detalle-v1.css',
  'fusionsolar-detalle-v1.js',
  'components/alertas/activos-meteorologicos.js',
  'components/alertas/estado-alertas.js',
  'assets/logo-pecket-energy.png',
  'portal-fondo-control-renovable.png',
  'data/processed/pfv_netbilling.geojson',
  'index.html','gridvision-fire.html','gridvision-vulcano.html',
  'components/gridvision-nav/gridvision-nav.css',
  'components/gridvision-nav/gridvision-nav.js',
  'components/gridvision-nav/gridvision-electric-hover.js',
  'components/gridvision-nav/gridvision-base-offline.js',
  'components/gridvision-nav/gridvision-base-offline.css',
  'components/gridvision-nav/gridvision-modo-clima.js',
'components/gridvision-nav/gridvision-modo-clima.css',
'vendor/leaflet/leaflet.css','vendor/leaflet/leaflet.js'];
// GV_OFFLINE_VISOR_V2: paquete básico de los tres visores. No incluye estados
// oficiales ni las geometrías voluminosas de Vulcano, que siguen bajo descarga explícita.
const VIEWER_CORE=[
  'components/gridvision-nav/gridvision-camara-v1.js',
  'components/gridvision-nav/gridvision-camara-v1.css',
  'components/gridvision-nav/gridvision-terreno-v1.js',
  'components/gridvision-nav/gridvision-terreno-v1.css',
  'components/gridvision-nav/gridvision-osm-zonas-v1.js',
  'components/gridvision-nav/gridvision-osm-zonas-v1.css',
  'app.js',
  'clima-lineas.js',
  'clima.js',
  'components/acerca-gridvision/acerca-gridvision.css',
  'components/acerca-gridvision/acerca-gridvision.js',
  'components/administracion-accesos/administracion-accesos.css',
  'components/administracion-accesos/administracion-accesos.js',
  'components/administracion-accesos/almacenamiento.js',
  'components/administracion-accesos/usuarios.js',
  'components/alertas/activos-meteorologicos.js',
  'components/alertas/alertas.css',
  'components/alertas/alertas.js',
  'components/alertas/estado-alertas.js',
  'components/buscador-coordenadas.js',
  'components/dmc/dmc.css',
  'components/dmc/dmc.js',
  'components/google-streetview.js',
  'components/gridvision-nav/gridvision-base-offline.css',
  'components/gridvision-nav/gridvision-base-offline.js',
  'components/gridvision-nav/gridvision-base-sector-v388.js',
  'components/gridvision-nav/gridvision-base-vulcano-v388.css',
  'components/gridvision-nav/gridvision-electric-hover.js',
  'components/gridvision-nav/gridvision-modo-clima.css',
  'components/gridvision-nav/gridvision-modo-clima.js',
  'components/gridvision-nav/gridvision-nav-vulcano-v388.css',
  'components/gridvision-nav/gridvision-nav-vulcano-v388.js',
  'components/gridvision-nav/gridvision-nav.css',
  'components/gridvision-nav/gridvision-nav.js',
  'components/gridvision-nav/gridvision-offline-unificado-v1.js',
  'components/gridvision-nav/gridvision-v374-localidades.css',
  'components/gridvision-nav/gridvision-v374-localidades.js',
  'components/gridvision-nav/gridvision-volcanes-offline-v388d.js',
  'components/gridvision-nav/gridvision-vulcano-base-original-v388.js',
  'components/gridvision-nav/gridvision-vulcano-v388-offline.js',
  'components/gridvision-nav/gridvision-vulcano-v388d.js',
  'components/localizador-fallas/localizador-fallas.css',
  'components/localizador-fallas/localizador-fallas.html',
  'components/localizador-fallas/localizador-fallas.js',
  'components/medicion/medicion-unificada-v01.js',
  'components/medicion/medicion.css',
  'components/medicion/medicion.js',
  'components/panel-operacional.css',
  'components/panel-operacional.html',
  'components/panel-operacional.js',
  'components/senapred/senapred.css',
  'components/senapred/senapred.js',
  'components/stll/stll.js',
  'data/offline/base-chile-v2.geojson',
  'data/offline/localidades-v374.json',
  'data/offline/sectores-v382/manifest-v382.json',
  'data/processed/activos_puntuales_validados.geojson',
  'data/processed/lineas_validadas.geojson',
  'data/processed/pfv_netbilling.geojson',
  'data/vulcano/catalogo_vulcano_v06.json',
  'data/vulcano/manifest-offline-v388d.json',
  'data/vulcano/volcanes_v068.json',
  'favicon.svg',
  'gridvision-fire-mobile.css',
  'gridvision-fire-mobile.js',
  'gridvision-fire.css',
  'gridvision-fire.html',
  'gridvision-fire.js',
  'gridvision-medidor-lineas-v01/gridvision-medidor-lineas.js',
  'gridvision-medidor-lineas-v01/integracion-gridvision.js',
  'gridvision-sw.js',
  'gridvision-vulcano-estados.css',
  'gridvision-vulcano-estados.js',
  'gridvision-vulcano-mobile.css',
  'gridvision-vulcano-mobile.js',
  'gridvision-vulcano.css',
  'gridvision-vulcano.html',
  'index.html',
  'piloto.js',
  'styles.css',
  'vendor/leaflet/images/layers-2x.png',
  'vendor/leaflet/images/layers.png',
  'vendor/leaflet/images/marker-icon-2x.png',
  'vendor/leaflet/images/marker-icon.png',
  'vendor/leaflet/images/marker-shadow.png',
  'vendor/leaflet/leaflet.css',
  'vendor/leaflet/leaflet.js',
];
function eqmValido(texto){return texto.includes('<script id="embeddedCatalog"') && texto.includes('<script id="offlineApp"');}
const root = new URL('./', self.registration.scope);
const urlFor = p => new URL(p,root).href;
function normURL(input){const u=new URL(input);u.search='';u.hash='';return u.href;}
// Cache compartida conservar: las descargas existentes (incluido Vulcano)
// no se eliminan al actualizar el Service Worker.
let repairingCore=null;
async function fillCore(paths, refresh=false){
  const cache=await caches.open(CACHE);
  const failed=[];
  // Límite de concurrencia para evitar saturar móviles o el servidor.
  await Promise.all(Array.from({length:4},async (_,worker)=>{
    for(let i=worker;i<paths.length;i+=4){
      const p=paths[i],key=urlFor(p);
      try{
        const previous=await cache.match(key);
        if(!refresh && previous?.ok)continue;
        const r=await fetch(key,{cache:'no-store'});
        if(!r.ok || (p==='buscador-activos.html'&&!eqmValido(await r.clone().text())))throw Error('Recurso inválido');
        await cache.put(key,r);
      }catch(e){failed.push(p);console.warn('SW sin recurso inicial',p,e);}
    }
  }));
  return failed;
}
function repairViewerCore(){
  if(!repairingCore)repairingCore=fillCore(VIEWER_CORE).finally(()=>{repairingCore=null;});
  return repairingCore;
}
self.addEventListener('install', event=>{
  event.waitUntil((async()=>{
    // Guardar dependencias antes de renovar las páginas de los visores.
    const pages=VIEWER_CORE.filter(p=>p.endsWith('.html'));
    const deps=VIEWER_CORE.filter(p=>!pages.includes(p));
    const missing=await fillCore(deps,true);
    await fillCore(missing,false); // reintento solo de lo que realmente falte
    await fillCore(pages,true);
    await fillCore(CORE.filter(p=>!VIEWER_CORE.includes(p)),true);
    await self.skipWaiting();
  })());
});
self.addEventListener('message',event=>{
  // La apertura conectada del portal completa una instalación interrumpida.
  if(event.data?.type==='GV_REPAIR_VIEWER_CORE')event.waitUntil((async()=>{
    const missing=await repairViewerCore();
    event.source?.postMessage({type:'GV_VIEWER_CORE_CHECKED',missing});
  })());
});
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', event => {
  if (event.notification.data?.modulo !== 'sitr') return;
  event.notification.close();
  event.waitUntil((async () => {
    const destino = urlFor('sitr.html');
    const ventanas = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const abierta = ventanas.find(ventana => normURL(ventana.url) === destino);
    if (abierta) {
      try { await abierta.focus(); return; } catch (_) { /* La pestaña pudo cerrarse. */ }
    }
    await self.clients.openWindow(destino);
  })());
});
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET')return;
  const u=new URL(req.url);
  if(u.origin!==root.origin || !u.pathname.startsWith(root.pathname)) return;
  const relative=u.pathname.slice(root.pathname.length);
  if(!relative || relative.startsWith('api/') || relative==='data/vulcano/estados_oficiales.json' ||
     /^data\/(alertas_senapred\.json|dmc\/|sitr_)/i.test(relative)) return;
  const appPage=['portal.html','informe-meteorologico.html','sitr.html','buscador-activos.html','index.html','gridvision-fire.html','gridvision-vulcano.html',
'components/localizador-fallas/localizador-fallas.html',
'components/panel-operacional.html'].includes(relative);
  const appStatic=/\.(js|css|svg|png|webmanifest|ico|woff2?)$/i.test(relative);
  const geo=/^data\/processed\/.+\.geojson$/i.test(relative) || relative==='data/offline/base-chile-v2.geojson' || relative==='data/offline/localidades-v374.json' || relative==='data/offline/sectores-v382/manifest-v382.json';
  const vol=/^data\/vulcano\/.+\.(geojson|json)$/i.test(relative);
  if(!appPage && !appStatic && !geo && !vol)return;
  const key=normURL(req.url);
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    if(self.navigator?.onLine===false){
      const saved=await cache.match(key);
      if(saved?.ok && (relative!=='buscador-activos.html' || eqmValido(await saved.clone().text())))return saved;
    }
    try {
      const result=await fetch(req);
      if(relative==='buscador-activos.html' && result.ok && !eqmValido(await result.clone().text())){
        const saved=await cache.match(key);
        if(saved?.ok && eqmValido(await saved.clone().text()))return saved;
        return new Response('Catalogo EQM no disponible',{status:503});
      }
      if(result.ok){
        // El material de Vulcano es muy voluminoso: únicamente se
        // almacena cuando el usuario lo prepara explícitamente.
        if(!vol || VIEWER_CORE.includes(relative)) event.waitUntil(cache.put(key,result.clone()).catch(()=>{}));
      }
      if([502,503,504].includes(result.status)){
        const saved=await cache.match(key);
        if(saved)return saved;
      }
      return result;
    } catch(err){
      const saved=await cache.match(key);
      if(saved)return saved;
      throw err;
    }
  })());
});

// Actualizacion Portal PFV nocturno V21552

// Portal PFV nocturno sin respaldo V21553

// Portal energia diaria parcial V21554

// Portal indicadores PFV unificados V21555

// GV_PERSISTENCIA_OFFLINE_V2: conservar cache existente durante actualizaciones.

// GV V5.0.1 revision 3: actualizar scripts del consolidado sin eliminar respaldos.

// GV_OFFLINE_INCREMENTAL_V2: renovar control de verificación en Chile y Fire.
