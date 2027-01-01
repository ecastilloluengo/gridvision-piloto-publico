/* GridVision - identificacion electrica uniforme, sin consultas externas. */
(() => {
  'use strict';
  const maps = new WeakMap();
  const css = document.createElement('style');
  css.textContent = '.leaflet-tooltip.gv-electric-hover{font:600 13px/1.35 system-ui,sans-serif;color:#142c42;background:#fff;border:1px solid #a9bdcf;border-radius:6px;padding:6px 9px;white-space:normal;max-width:min(420px,80vw);pointer-events:none;box-shadow:0 2px 8px #0003}';
  document.head.appendChild(css);

  function closest(p,a,b) {
    const dx=b.x-a.x,dy=b.y-a.y,n=dx*dx+dy*dy;
    const t=n?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/n)):0;
    const q={x:a.x+t*dx,y:a.y+t*dy};
    return {point:q,distance:Math.hypot(p.x-q.x,p.y-q.y)};
  }
  function lineHits(p,entries,tolerance) {
    const hits=[];
    for(const e of entries){
      const bounds=e.layer._pxBounds,parts=e.layer._parts;
      if(!bounds||!Array.isArray(parts)||!parts.length||
          p.x<bounds.min.x-tolerance||p.x>bounds.max.x+tolerance||
          p.y<bounds.min.y-tolerance||p.y>bounds.max.y+tolerance) continue;
      let best=null;
      for(const part of parts)for(let i=1;i<part.length;i++){
        const a=part[i-1],b=part[i],limit=best?best.distance:tolerance;
        if(p.x<Math.min(a.x,b.x)-limit||p.x>Math.max(a.x,b.x)+limit||
           p.y<Math.min(a.y,b.y)-limit||p.y>Math.max(a.y,b.y)+limit)continue;
        const hit=closest(p,a,b);
        if(hit.distance<=tolerance&&(!best||hit.distance<best.distance))best=hit;
      }
      if(best)hits.push({...best,entry:e});
    }
    return hits.sort((a,b)=>a.distance-b.distance||a.entry.name.localeCompare(b.entry.name,'es'));
  }
  function choices(hits) {
    if(!hits.length)return [];
    // Avoid silently choosing one of nearly coincident circuits at crossings.
    return hits.filter(h=>h.distance<=hits[0].distance+8);
  }
  function controller(map) {
    if (maps.has(map)) return maps.get(map);
    const container = map.getContainer();
    const active = new Set();
    const registered = new WeakSet();
    const tooltip = L.tooltip({ direction:'top', offset:[0,-11], opacity:1,
      className:'gv-electric-hover', interactive:false });
    let selected = null, frame = 0, pending = null, moving = false, revision = 0;

    function hide() {
      selected = null;
      if (map.hasLayer(tooltip)) map.removeLayer(tooltip);
    }
    function reset() {
      pending = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      hide();
    }
    function nearest(p) {
      // Points take precedence over lines. Only mounted layers are considered.
      let point = null, pd = Infinity;
      for (const e of active) {
        if (e.line || !map.hasLayer(e.layer)) continue;
        if (e.revision !== revision) {
          e.pixel = map.latLngToLayerPoint(e.layer.getLatLng());
          e.revision = revision;
        }
        const d = Math.hypot(p.x-e.pixel.x,p.y-e.pixel.y);
        const radius = typeof e.layer.getRadius === 'function' ? e.layer.getRadius() : 12;
        if (d <= Math.max(9,radius+3) && d < pd) { point=e; pd=d; }
      }
      if (point) return point;
      let line = null, best = map.getZoom()<8 ? 12 : 9;
      for (const e of active) {
        if (!e.line || !map.hasLayer(e.layer)) continue;
        // Leaflet's rendered, clipped and simplified pixel geometry avoids
        // projecting the entire national inventory on each pointer movement.
        const bounds=e.layer._pxBounds, parts=e.layer._parts;
        if (!bounds || !Array.isArray(parts) || !parts.length) continue;
        if (p.x<bounds.min.x-best || p.x>bounds.max.x+best ||
            p.y<bounds.min.y-best || p.y>bounds.max.y+best) continue;
        for (const part of parts) for (let i=1;i<part.length;i++) {
          const a=part[i-1], b=part[i];
          if (p.x<Math.min(a.x,b.x)-best || p.x>Math.max(a.x,b.x)+best ||
              p.y<Math.min(a.y,b.y)-best || p.y>Math.max(a.y,b.y)+best) continue;
          const d=L.LineUtil.pointToSegmentDistance(p,a,b);
          if (d<=best) { best=d; line=e; }
        }
      }
      return line;
    }
    function render() {
      frame=0;
      const event=pending; pending=null;
      if (!event || moving) return hide();
      const p=map.mouseEventToLayerPoint(event);
      const hit=nearest(p);
      if (!hit) return hide();
      if (hit!==selected) {
        const label=document.createElement('span');
        label.textContent=hit.name;
        tooltip.setContent(label);
        selected=hit;
      }
      tooltip.setLatLng(map.layerPointToLatLng(p));
      if (!map.hasLayer(tooltip)) tooltip.addTo(map);
    }
    function pointer(event) {
      if (event.pointerType==='touch' || event.buttons || moving ||
          event.target?.closest?.('.leaflet-control,.leaflet-popup,.leaflet-tooltip,button,input,select,textarea')) {
        reset(); return;
      }
      pending=event;
      if (!frame) frame=requestAnimationFrame(render);
    }
    // Capture sees the pointer even when a volcanic/fire overlay is above SEN.
    container.addEventListener('pointermove',pointer,{capture:true,passive:true});
    container.addEventListener('pointerleave',reset,{passive:true});
    container.addEventListener('pointerdown',reset,{capture:true,passive:true});
    map.on('movestart zoomstart',()=>{moving=true;reset();});
    map.on('moveend zoomend',()=>{moving=false;revision++;reset();});
    map.on('viewreset resize',()=>{revision++;reset();});
    map.on('popupopen',reset);
    // Touch selection on GridVision Chile; desktop hover and other visors remain unchanged.
    let gesture=null,lastTouch=0,highlight=null,selectedLine=null,choosing=false;
    const excluded=e=>e.target?.closest?.('.leaflet-control,.leaflet-popup,.leaflet-tooltip,button,input,select,textarea,a');
    function clearSelection(){
      if(highlight){map.removeLayer(highlight);highlight=null;}
      selectedLine=null;choosing=false;
    }
    function pointHit(p){
      for(const e of active){
        if(e.line||!map.hasLayer(e.layer))continue;
        const q=map.latLngToLayerPoint(e.layer.getLatLng());
        const r=typeof e.layer.getRadius==='function'?e.layer.getRadius():10;
        if(Math.hypot(p.x-q.x,p.y-q.y)<=Math.max(r+2,9))return true;
      }
      const fix=window.GridVisionNavigationV1?.getGPSState?.().fix;
      if(fix){
        const q=map.latLngToLayerPoint([fix.lat,fix.lon]);
        if(Math.hypot(p.x-q.x,p.y-q.y)<=11)return true;
      }
      return false;
    }
    function show(hit){
      if(!map.hasLayer(hit.entry.layer))return;
      const layer=hit.entry.layer, ll=map.layerPointToLatLng(L.point(hit.point.x,hit.point.y));
      map.closePopup();clearSelection();
      selectedLine=layer;
      highlight=L.polyline(layer.getLatLngs(),{color:'#00c7eb',weight:7,opacity:.9,
        interactive:false,gridvisionMedible:false,lineCap:'round',lineJoin:'round'}).addTo(map);
      layer.bringToFront?.();
      if(window.GridVisionTerreno?.active()){
        window.GridVisionTerreno.showLine(hit.entry, ll);
      }else layer.openPopup(ll);
    }
    function choose(hits,ll){
      clearSelection();
      choosing=true;
      const box=document.createElement('div');box.className='gv-touch-choices';
      const title=document.createElement('strong');title.textContent='Varias líneas cercanas';box.append(title);
      const note=document.createElement('p');note.textContent='Elige el trazado que quieres consultar.';box.append(note);
      const list=document.createElement('div');list.className='gv-touch-choices-list';box.append(list);
      for(const hit of hits.slice(0,12)){
        const p=hit.entry.layer.feature?.properties||{};
        const b=document.createElement('button');b.type='button';
        const name=document.createElement('strong');name.textContent=hit.entry.name;
        const detail=document.createElement('small');detail.textContent=[p.subcategoria,p.id].filter(Boolean).join(' · ');
        b.append(name,detail);b.addEventListener('click',e=>{e.stopPropagation();show(hit);});list.append(b);
      }
      if(hits.length>12){const p=document.createElement('p');p.textContent='Acerca el mapa para distinguir más líneas.';box.append(p);}
      L.popup({maxWidth:330,maxHeight:300,className:'gv-touch-popup'}).setLatLng(ll).setContent(box).openOn(map);
    }
    function captureClick(ev){
      const terrain=!!window.GridVisionTerreno?.active();
      const touch=ev.pointerType==='touch'||ev.sourceCapabilities?.firesTouchEvents||Date.now()-lastTouch<900;
      if(!touch&&!terrain)return;
      if(excluded(ev)||moving||map._animatingZoom||
         container.classList.contains('gvmx-modo')||container.classList.contains('modo-medicion')||
         window.GridVisionMedicionUnificada?.getMode?.()||map.dragging?.moved?.()||
         (touch&&gesture?.cancelled))return;
      const p=map.mouseEventToLayerPoint(ev);
      if(pointHit(p))return;
      const entries=Array.from(active).filter(e=>e.line&&map.hasLayer(e.layer)&&e.layer.getPopup?.());
      const hits=choices(lineHits(p,entries,touch?24:12));
      if(!hits.length){if(terrain)window.GridVisionTerreno?.clearLine?.();clearSelection();return;}
      ev.preventDefault();ev.stopImmediatePropagation();reset();
      if(hits.length===1)show(hits[0]);
      else choose(hits,map.layerPointToLatLng(p));
    }
    if(container.id==='mapa'){
      container.addEventListener('pointerdown',ev=>{
        if(ev.pointerType!=='touch')return;
        if(gesture&&gesture.down){gesture.cancelled=true;return;}
        gesture={id:ev.pointerId,x:ev.clientX,y:ev.clientY,down:true,cancelled:false};
      },{capture:true,passive:true});
      container.addEventListener('pointermove',ev=>{
        if(gesture?.down&&gesture.id===ev.pointerId&&Math.hypot(ev.clientX-gesture.x,ev.clientY-gesture.y)>9)gesture.cancelled=true;
      },{capture:true,passive:true});
      container.addEventListener('pointerup',ev=>{
        if(ev.pointerType==='touch'){lastTouch=Date.now();if(gesture?.id===ev.pointerId)gesture.down=false;}
      },{capture:true,passive:true});
      container.addEventListener('pointercancel',()=>{if(gesture){gesture.down=false;gesture.cancelled=true;}},{capture:true,passive:true});
      container.addEventListener('click',captureClick,true);
      map.on('popupclose',()=>{if(!window.GridVisionTerreno?.active())clearSelection();});
      map.on('layerremove',e=>{if(e.layer===selectedLine){clearSelection();window.GridVisionTerreno?.clearLine?.();}});
    }
    const result={clearSelection,register(layer,name){
      if (registered.has(layer)) return;
      const line=layer instanceof L.Polyline && !(layer instanceof L.Polygon);
      if (!line && typeof layer.getLatLng!=='function') return;
      registered.add(layer);
      const e={layer,line,name:String(name??'').trim() || (line?'Línea eléctrica sin nombre':'Activo eléctrico sin nombre'),revision:-1,pixel:null};
      const add=()=>{e.revision=-1;active.add(e);};
      const remove=()=>{active.delete(e);if(selected===e)reset();};
      layer.on('add',add);
      layer.on('remove',remove);
      if (map.hasLayer(layer)) add();
    }};
    maps.set(map,result);
    return result;
  }
  window.GridVisionElectricHover={register(map,layer,name){controller(map).register(layer,name);},clearSelection(map){maps.get(map)?.clearSelection();},_test:{closest,lineHits,choices}};
})();
