/* GridVision Terreno V1 — reuse the same map, cache, lines and GPS.
 * Not a routing/navigation engine. No new location requests until user asks. */
(() => {
  'use strict';
  const map=window.GridVisionMapa;
  if(!map||typeof capas==='undefined'||typeof indiceBusqueda==='undefined')return;
  const trigger=document.getElementById('gv-terreno-abrir'),main=document.querySelector('main');
  if(!trigger||!main)return;
  const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node;};
  const btn=(text,action,cls)=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',action);return b;};
  let saved=null,selected=null,assets=false,gpsWarning="";
  const header=el('div','','gv-terreno-header');header.hidden=true;header.setAttribute('aria-label','Controles de vista Terreno');
  const heading=el('div','','gv-terreno-heading');
  const title=el('strong','GridVision · Terreno');const hint=el('small','Sin clima · mapa de consulta, sin rutas guiadas');heading.append(title,hint);
  const exitButton=btn('Volver',()=>leave(),'gv-terreno-back');
  const camera=btn('📷',()=>window.GridVisionCamara?.open?.(),'gv-terreno-camera');camera.title='Identificar con cámara';camera.setAttribute('aria-label','Identificar con cámara');
  header.append(heading,camera,exitButton);
  const bar=el('div','','gv-terreno-bar');bar.hidden=true;
  const status=el('div','GPS desactivado','gv-terreno-status');status.setAttribute('role','status');
  const controls=el('div','','gv-terreno-buttons');
  const gps=btn('▶ Seguir GPS',()=>{gpsWarning='';window.GridVisionNavigationV1?.toggleFollow?.();}, 'gv-terreno-gps');
  const center=btn('◎ Centrar',()=>{const n=window.GridVisionNavigationV1;if(n?.getGPSState?.().fix)n.recenter();else n?.locateOnce?.();});
  const points=btn('Activos',()=>toggleAssets());points.setAttribute('aria-pressed','false');
  const maps=btn('Mapas offline',()=>window.GVOSMDetail?.open?.());
  controls.append(gps,center,points,maps);bar.append(status,controls);
  const sheet=el('section','','gv-terreno-line');sheet.hidden=true;sheet.setAttribute('aria-live','polite');
  const top=el('div','','gv-terreno-line-top'),label=el('strong','Línea seleccionada');
  const close=btn('×',()=>clearLine(),'gv-terreno-close');close.setAttribute('aria-label','Cerrar información de línea');
  top.append(label,close);
  const name=el('h2',''),detail=el('p',''),full=btn('Ficha eléctrica',()=>{
    const item=selected;if(!item||!active())return;
    // Inspect the electrical popup inside Terreno. Only Volver exits this mode.
    sheet.hidden=true;
    blockWeather();
    if(map.hasLayer(item.entry.layer))item.entry.layer.openPopup(item.ll);
  });
  sheet.append(top,name,detail,full);main.append(header,bar,sheet);
  const sizeBar=()=>{if(!bar.hidden) main.style.setProperty('--gv-terreno-bar-height',bar.offsetHeight+'px');if(!header.hidden)main.style.setProperty('--gv-terreno-header-height',header.offsetHeight+'px');};
  if(typeof ResizeObserver!=='undefined'){const observer=new ResizeObserver(sizeBar);observer.observe(bar);observer.observe(header);}
  window.addEventListener('resize',sizeBar);
  for(const n of [header,bar,sheet]){
    L.DomEvent.disableClickPropagation(n);L.DomEvent.disableScrollPropagation(n);
  }
  const active=()=>!!saved;
  const groupList=()=>{const list=Object.entries(capas),stll=window.GridVisionSTLL?.getLayers?.();if(stll)for(const k of ['estructuras','numeros','accesos'])list.push(['stll-'+k,stll[k]]);return list;};
  const baseList=()=>[mapaCalles,mapaClaro,mapaSatelitalHD,mapaSatelital,mapaGoogleSatelite];
  function blockWeather(){
    window.GridVisionModoClima?.setSuspended?.(true);
    window.GridVisionClima?.ocultar?.();window.GridVisionClimaLineas?.ocultar?.();
  }
  function clearLine(){selected=null;sheet.hidden=true;window.GridVisionElectricHover?.clearSelection(map);}
  function showLine(entry,ll){
    if(!active())return;
    selected={entry,ll};const p=entry.layer.feature?.properties||{};
    name.textContent=entry.name;detail.textContent=[p.subcategoria||'Tensión no informada',p.id].filter(Boolean).join(' · ');
    sheet.hidden=false;
  }
  function updateGPS(ev){
    if(!active())return;
    const s=window.GridVisionNavigationV1?.getGPSState?.()||{mode:'off',fix:null};
    gps.textContent=s.mode==='follow'?'■ Detener GPS':'▶ Seguir GPS';
    gps.setAttribute('aria-pressed',String(s.mode==='follow'));
    if(ev?.detail){const d=ev.detail;if(d.kind==='warning'&&/GPS|ubicaci[oó]n/i.test(d.message))gpsWarning=d.message;else if(/GPS|ubicaci[oó]n/i.test(d.message))gpsWarning='';}
    const red=navigator.onLine?'En línea':'Sin internet';
    const fix=s.fix;
    let state=s.mode==='off'?'GPS desactivado':fix?'GPS · precisión ±'+Math.round(fix.accuracy)+' m':'Buscando posición GPS…';
    if(fix&&Date.now()-fix.at>60000)state='GPS · última posición, sin lectura reciente';
    status.textContent=(gpsWarning||state)+' · '+red+(navigator.onLine?'':' · detalle solo en zonas descargadas');
  }
  function toggleAssets(){
    if(!active())return;
    assets=!assets;
    points.setAttribute('aria-pressed',String(assets));
    points.textContent=assets?'Ocultar activos':'Activos';
    for(const [key,group] of groupList()){
      if(key==='lineas')continue;
      // Optional plant and substation points; keep secondary categories hidden.
      const show=assets&&(key==='subestaciones'||key==='centrales');
      if(show&&!map.hasLayer(group))map.addLayer(group);
      else if(!show&&map.hasLayer(group))map.removeLayer(group);
    }
  }
  function changeBase(to){
    if(!to)return;
    for(const base of baseList())if(base!==to&&map.hasLayer(base))map.removeLayer(base);
    if(!map.hasLayer(to))map.addLayer(to);
    map.fire('baselayerchange',{layer:to,name:to===mapaCalles?'OSM':'Mapa anterior'});
  }
  function resize(){requestAnimationFrame(()=>map.invalidateSize({animate:false,pan:false,debounceMoveend:true}));}
  function enter(){
    if(active())return;
    if(window.GridVisionMedicionUnificada?.getMode?.()){alert('Termina o cierra la medición antes de entrar a Terreno.');return;}
    if(document.getElementById('estado')?.dataset.carga!=='ok'){
      alert('Espera a que GridVision termine de cargar las líneas o comprueba los datos guardados.');return;
    }
    const groups=groupList();
    const originalBase=baseList().find(layer=>map.hasLayer(layer));
    const national=!!window.GridVisionBaseOfflineV2?.active();
    saved={groups:groups.map(([key,g])=>({key,group:g,visible:map.hasLayer(g)})),
      base:originalBase,changedBase:false,extra:[],
      dmcPane:map.getPane('dmcAvisos')||null,dmcDisplay:map.getPane('dmcAvisos')?.style.display||''};
    // No filter controls are changed. Extra line records enabled in the
    // simplified mode are removed on return, preserving the original filter.
    for(const entry of indiceBusqueda){
      if(entry.capa===capas.lineas&&!capas.lineas.hasLayer(entry.layer)){
        capas.lineas.addLayer(entry.layer);saved.extra.push(entry.layer);
      }
    }
    for(const {key,group} of saved.groups){
      if(key==='lineas'){if(!map.hasLayer(group))map.addLayer(group);}
      else if(map.hasLayer(group))map.removeLayer(group);
    }
    map.closePopup();clearLine();
    blockWeather();
    if(saved.dmcPane)saved.dmcPane.style.display='none';
    // If the user already chose offline cartography, do not replace it.
    if(navigator.onLine&&!national&&originalBase!==mapaCalles){
      changeBase(mapaCalles);saved.changedBase=true;
    }
    document.body.classList.add('gv-terreno-activo');
    trigger.setAttribute('aria-pressed','true');
    header.hidden=bar.hidden=false;assets=false;points.textContent='Activos';points.setAttribute('aria-pressed','false');
    if(window.GridVisionNavigationV1?.getGPSState?.().fix&&map.getZoom()<13)window.GridVisionNavigationV1.recenter();
    updateGPS();sizeBar();resize();
  }
  function leave(){
    if(!active())return;
    const restore=saved;saved=null;clearLine();map.closePopup();
    for(const layer of restore.extra)capas.lineas.removeLayer(layer);
    for(const {group,visible} of restore.groups){
      if(visible&&!map.hasLayer(group))map.addLayer(group);
      if(!visible&&map.hasLayer(group))map.removeLayer(group);
    }
    if(restore.changedBase&&restore.base)changeBase(restore.base);
    if(restore.dmcPane)restore.dmcPane.style.display=restore.dmcDisplay;
    document.body.classList.remove('gv-terreno-activo');
    trigger.setAttribute('aria-pressed','false');header.hidden=bar.hidden=true;
    window.GridVisionModoClima?.setSuspended?.(false);resize();
    trigger.focus({preventScroll:true});
  }
  trigger.addEventListener('click',enter);trigger.disabled=false;
  // Defensive against a late or previously cached weather popup, not electrical or GPS popups.
  map.on('popupopen',event=>{
    if(!active())return;
    blockWeather();
    if(event.popup?.options?.className?.includes('gv-popup-clima')) map.closePopup(event.popup);
  });
  window.addEventListener('gridvision:gps-state',updateGPS);
  window.addEventListener('online',updateGPS);window.addEventListener('offline',updateGPS);
  window.addEventListener('pageshow',updateGPS);
  setInterval(()=>{if(active())updateGPS();},15000);
  // A safety label does not imply turn-by-turn navigation, road conditions, or
  // guaranteed driver attention. Configure the view while stopped.
  bar.append(el('small','Si conduces, detente para consultar el mapa.','gv-terreno-safety'));
  window.GridVisionTerreno={active,enter,leave,showLine,clearLine};
})();
