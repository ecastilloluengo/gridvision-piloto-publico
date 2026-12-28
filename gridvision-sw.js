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
function eqmValido(texto){return texto.includes('<script id="embeddedCatalog"') && texto.includes('<script id="offlineApp"');}
const root = new URL('./', self.registration.scope);
const urlFor = p => new URL(p,root).href;
function normURL(input){const u=new URL(input);u.search='';u.hash='';return u.href;}
self.addEventListener('install', event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    // Cada recurso se gestiona individualmente para no impedir la instalación
    // por una descarga ocasionalmente fallida.
    await Promise.all(CORE.map(async p=>{
      try {const r=await fetch(urlFor(p),{cache:'no-store'});
        if(r.ok && (p!=='buscador-activos.html' || eqmValido(await r.clone().text()))) await cache.put(urlFor(p),r);
      } catch(e) {console.warn('SW sin recurso inicial',p,e);} 
    }));
    await self.skipWaiting();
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
  if(!relative || relative.startsWith('api/') ||
     /^data\/(alertas_senapred\.json|dmc\/|sitr_)/i.test(relative)) return;
  const appPage=['portal.html','informe-meteorologico.html','sitr.html','buscador-activos.html','index.html','gridvision-fire.html','gridvision-vulcano.html',
'components/localizador-fallas/localizador-fallas.html',
'components/panel-operacional.html'].includes(relative);
  const appStatic=/\.(js|css|svg|png|webmanifest|ico|woff2?)$/i.test(relative);
  const geo=/^data\/processed\/.+\.geojson$/i.test(relative) || relative==='data/offline/base-chile-v2.geojson';
  const vol=/^data\/vulcano\/.+\.(geojson|json)$/i.test(relative);
  if(!appPage && !appStatic && !geo && !vol)return;
  const key=normURL(req.url);
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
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
        if(!vol) event.waitUntil(cache.put(key,result.clone()).catch(()=>{}));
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
