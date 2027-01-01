/* GridVision Cámara V1 — identification by cartography, GPS and optional
 * absolute camera orientation. No visual recognition, no upload, no automatic confirmation. */
(function(root){
  'use strict';
  const R=6371008.8, rad=Math.PI/180, norm=x=>((x%360)+360)%360;
  const finite=x=>typeof x==='number'&&Number.isFinite(x);
  const validCoord=c=>Array.isArray(c)&&finite(c[0])&&finite(c[1])&&Math.abs(c[0])<=180&&Math.abs(c[1])<=90;
  const validFix=f=>f&&finite(f.lat)&&finite(f.lon)&&Math.abs(f.lat)<=90&&Math.abs(f.lon)<=180;
  const diff=(a,b)=>Math.abs(((a-b+540)%360)-180);
  // Projection is local (maximum 5 km). No elevation/line-of-sight assumptions.
  function xy(c,fix){return {x:R*rad*((c[0]-fix.lon+540)%360-180)*Math.cos(fix.lat*rad),y:R*rad*(c[1]-fix.lat)};}
  const dist=p=>Math.hypot(p.x,p.y), bearing=p=>norm(Math.atan2(p.x,p.y)/rad);
  function foot(a,b){const dx=b.x-a.x,dy=b.y-a.y,d=dx*dx+dy*dy,t=d?Math.max(0,Math.min(1,-(a.x*dx+a.y*dy)/d)):0;return {x:a.x+t*dx,y:a.y+t*dy}}
  function ray(a,b,h){
    const u={x:Math.sin(h*rad),y:Math.cos(h*rad)},dx=b.x-a.x,dy=b.y-a.y;
    const den=dx*u.y-dy*u.x;
    if(Math.abs(den)<1e-9)return null;
    const t=-(a.x*u.y-a.y*u.x)/den;
    if(t<0||t>1)return null;
    const p={x:a.x+t*dx,y:a.y+t*dy};
    return p.x*u.x+p.y*u.y>=0?p:null;
  }
  function asEntry(feature){
    const g=feature?.geometry,p=feature?.properties||{};
    if(!g||!p.id||!p.nombre)return null;
    const isLine=g.type==='LineString'||g.type==='MultiLineString';
    const isTower=g.type==='Point'&&/^(Poste|Torre|Estructura STLL)$/i.test(String(p.categoria||''));
    if(!isLine&&!isTower)return null;
    let parts=isLine?(g.type==='LineString'?[g.coordinates]:g.coordinates):[[g.coordinates]];
    parts=parts.map(part=>part.filter(validCoord)).filter(part=>part.length>=(isLine?2:1));
    if(!parts.length)return null;
    let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity;
    for(const part of parts)for(const c of part){west=Math.min(west,c[0]);east=Math.max(east,c[0]);south=Math.min(south,c[1]);north=Math.max(north,c[1]);}
    return {id:String(p.id),name:String(p.nombre),voltage:String(p.subcategoria||''),kind:isLine?'line':'tower',category:String(p.categoria||''),parts,bbox:[west,south,east,north],coordinate:isTower?parts[0][0].slice(0,2):null};
  }
  function catalog(features){const seen=new Set(),list=[];for(const f of features||[]){const e=asEntry(f);if(e&&!seen.has(e.id)){seen.add(e.id);list.push(e);}}return list;}
  function evaluate(entry,fix,h,range=3000,cone=30){
    if(!validFix(fix))return null;
    const latPad=range/(R*rad),lonPad=latPad/Math.max(.01,Math.cos(fix.lat*rad)),b=entry.bbox;
    if(fix.lon+lonPad<b[0]||fix.lon-lonPad>b[2]||fix.lat+latPad<b[1]||fix.lat-latPad>b[3])return null;
    const known=finite(h),uncertainty=Math.max(10,finite(fix.accuracy)?fix.accuracy:20);
    let near=Infinity,best=null;
    const consider=p=>{
      if(!p)return;const d=dist(p);if(d>range)return;
      const br=bearing(p),delta=known?diff(br,h):null;
      if(d<=uncertainty)return; // Direction is unreliable inside GPS uncertainty.
      if(known&&delta<=cone){
        const score=d+delta*15;
        if(!best||score<best.score)best={dist:d,bearing:br,delta,score};
      }
    };
    for(const part of entry.parts){
      if(entry.kind==='tower'){const q=xy(part[0],fix);near=Math.min(near,dist(q));consider(q);continue;}
      let a=xy(part[0],fix);
      for(let i=1;i<part.length;i++){
        const b=xy(part[i],fix),p=foot(a,b);near=Math.min(near,dist(p));
        if(dist(p)<=range){consider(a);consider(b);consider(p);if(known){consider(ray(a,b,h));consider(ray(a,b,h-cone));consider(ray(a,b,h+cone));}}
        a=b;
      }
    }
    if(near>range)return null;
    return {entry,near,aimed:!!best,target:best?.dist??null,bearing:best?.bearing??null,delta:best?.delta??null,score:best?.score??near,uncertain:near<=uncertainty};
  }
  function candidates(entries,fix,h,range=3000){
    const result=[];
    for(const e of entries){const v=evaluate(e,fix,h,range);if(v)result.push(v);}
    result.sort((a,b)=>Number(b.aimed)-Number(a.aimed)||a.score-b.score||a.entry.name.localeCompare(b.entry.name,'es'));
    return result;
  }
  // W3C intrinsic Z-X'-Y'' rotations. Camera faces -Z of the physical device.
  // A nearly vertical camera ray cannot provide a meaningful map bearing.
  function cameraHeading(e){
    if(e.absolute===true&&finite(e.alpha)&&finite(e.beta)&&finite(e.gamma)){
      const a=e.alpha*rad,b=e.beta*rad,g=e.gamma*rad;
      const x=-Math.cos(a)*Math.sin(g)-Math.sin(a)*Math.sin(b)*Math.cos(g);
      const y=-Math.sin(a)*Math.sin(g)+Math.cos(a)*Math.sin(b)*Math.cos(g);
      if(Math.hypot(x,y)<.35)return null;
      return norm(Math.atan2(x,y)/rad);
    }
    // WebKit's compass reading is a separate approximate source. Only accept
    // an upright portrait posture, not a flat or upside-down device.
    if(finite(e.webkitCompassHeading)&&finite(e.webkitCompassAccuracy)&&e.webkitCompassAccuracy>=0&&e.webkitCompassAccuracy<=45&&finite(e.beta)&&e.beta>=55&&e.beta<=125&&Math.abs(e.gamma||0)<=35)return norm(e.webkitCompassHeading);
    return null;
  }
  function makeRecord({line,tower,fix,heading,headingSource,photo,photoAt,confirmed,notes,photoSource}){
    if(!confirmed||!line||line.kind!=='line'||!validFix(fix)||!photo||!photo.size||!finite(photoAt))throw Error('Confirma la línea, fotografía y coordenadas antes de guardar.');
    if(!finite(fix.accuracy)||fix.accuracy<0||!finite(fix.at)||Math.abs(photoAt-fix.at)>60000)throw Error('Se necesita una posición GPS reciente (hasta 60 segundos).');
    return {schema:'gridvision-observacion-v1',createdAt:new Date().toISOString(),photoAt:new Date(photoAt).toISOString(),
      observation:{lat:fix.lat,lon:fix.lon,accuracyM:fix.accuracy,gpsAt:new Date(fix.at).toISOString()},
      heading:finite(heading)?norm(heading):null,headingSource:headingSource||null,
      line:{id:line.id,name:line.name,voltage:line.voltage||null},
      tower:tower&&tower.kind==='tower'&&validCoord(tower.coordinate)?{id:tower.id,name:tower.name,latitude:tower.coordinate[1],longitude:tower.coordinate[0],source:'Catastro cartográfico GridVision; identificación confirmada por usuario, no medida in situ'}:null,
      confirmed:true,method:'Identificación asistida por cartografía; selección manual del usuario',notes:String(notes||'').slice(0,500),photoSource:photoSource||'camera',photo};
  }
  const core={catalog,asEntry,evaluate,candidates,cameraHeading,makeRecord,diff,validFix};
  if(typeof module!=='undefined'&&module.exports){module.exports=core;return;}
  if(!root?.document)return;
  const document=root.document;
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
  const btn=(text,fn,cls)=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;};
  const DB='GridVisionObservacionesCamaraV1',STORE='observaciones';
  let dbPromise=null;
  function db(){
    if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
      if(!root.indexedDB){reject(Error('Este navegador no permite guardar fotografías localmente.'));return;}
      const req=root.indexedDB.open(DB,1);
      req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE,{keyPath:'id'});};
      req.onsuccess=()=>resolve(req.result);
      req.onerror=req.onblocked=()=>reject(Error('No se pudo abrir el almacenamiento del dispositivo.'));
    }).catch(e=>{dbPromise=null;throw e;});
    return dbPromise;
  }
  async function transaction(mode,action){
    const base=await db();
    return new Promise((resolve,reject)=>{
      const tx=base.transaction(STORE,mode),store=tx.objectStore(STORE),req=action(store);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=tx.onerror=()=>reject(Error('No se pudo completar el almacenamiento. Revisa el espacio disponible.'));
    });
  }
  const listSaved=()=>transaction('readonly',s=>s.getAll());
  const saveLocal=record=>transaction('readwrite',s=>s.add(record));
  const deleteLocal=id=>transaction('readwrite',s=>s.delete(id));
  function download(blob,name){
    const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function photoData(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob);});}
  const coord=(v)=>Number(v).toFixed(6),metres=d=>d>=1000?(d/1000).toFixed(2)+' km':Math.round(d)+' m';
  const safeName=(v)=>String(v||'registro').replace(/[^a-zA-Z0-9_-]+/g,'_').slice(0,70);
  function csv(records){
    const cell=v=>{let s=String(v??'');if(/^[=+@\t\r]/.test(s)||(/^-/ .test(s)&&!/^[-+]?\d+(?:\.\d+)?$/.test(s)))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    const cols=['ID registro','Fecha de referencia foto UTC','Origen de foto','Línea ID','Línea','Tensión','Latitud observador','Longitud observador','Precisión GPS m','Rumbo aprox °','Origen orientación','Torre ID','Torre','Latitud catastro torre','Longitud catastro torre','Notas','Método'];
    const rows=records.map(r=>[r.id,r.photoAt,r.photoSource,r.line.id,r.line.name,r.line.voltage,r.observation.lat,r.observation.lon,r.observation.accuracyM,r.heading,r.headingSource,r.tower?.id,r.tower?.name,r.tower?.latitude,r.tower?.longitude,r.notes,r.method]);
    return '\ufeff'+[cols,...rows].map(row=>row.map(cell).join(';')).join('\r\n');
  }
  let ui=null,entries=[];
  function currentCatalog(){
    const features=typeof indiceBusqueda!=='undefined'?indiceBusqueda.map(x=>x.feature):[];
    // STLL traces are already drawn in the existing cartography. Do not
    // estimate undocumented structure coordinates from a line.
    const stll=root.GridVisionSTLL?.getLayers?.()?.trazado?.getLayers?.()||[];
    const names=['STLL · E22–E113','STLL · E1–E22'];
    stll.slice(0,2).forEach((l,i)=>{const ll=l.getLatLngs?.();if(!Array.isArray(ll)||!ll.length||!finite(ll[0]?.lat))return;
      features.push({type:'Feature',properties:{id:'STLL-TRAZADO-'+(i+1),nombre:names[i],categoria:'Línea STLL',subcategoria:''},
        geometry:{type:'LineString',coordinates:ll.map(v=>[v.lng,v.lat])}});});
    return catalog(features);
  }
  function mount(){
    if(ui)return ui;
    const dialog=el('dialog',null,'gv-cam-dialog');dialog.id='gv-camara-dialog';dialog.setAttribute('aria-labelledby','gv-cam-title');
    const header=el('div',null,'gv-cam-header'),title=el('h2','Cámara · identificar infraestructura');title.id='gv-cam-title';
    const close=btn('×',()=>dialog.close(),'gv-cam-close');close.setAttribute('aria-label','Cerrar cámara');
    header.append(title,close);
    const intro=el('p','Piloto de consulta: GPS + orientación aproximada + catastro. No reconoce visualmente una torre. Confirma siempre la línea y estructura. Úsalo detenido y desde un lugar seguro.','gv-cam-intro');
    const tabs=el('div',null,'gv-cam-tabs'),captureTab=btn('Identificar',()=>showPage('capture')),historyTab=btn('Mis registros',()=>showPage('history'));
    tabs.append(captureTab,historyTab);
    const capturePage=el('div',null,'gv-cam-page'),historyPage=el('div',null,'gv-cam-page');historyPage.hidden=true;
    const preview=el('div',null,'gv-cam-preview');
    const video=el('video');video.autoplay=true;video.muted=true;video.playsInline=true;video.hidden=true;
    const image=el('img');image.alt='Fotografía de observación';image.hidden=true;
    const empty=el('div','📷 Activa la cámara cuando estés detenido.','gv-cam-empty');
    const cross=el('div',null,'gv-cam-crosshair');cross.hidden=true;cross.setAttribute('aria-hidden','true');
    const liveHint=el('div',null,'gv-cam-live-hint');liveHint.hidden=true;
    preview.append(video,image,empty,cross,liveHint);
    const cameraState=el('p','Cámara desactivada','gv-cam-status');cameraState.setAttribute('role','status');
    const buttons=el('div',null,'gv-cam-actions');
    const start=btn('Activar cámara + GPS',()=>startSensors(true),'gv-cam-primary');
    const locate=btn('Actualizar GPS',()=>startSensors(false));
    const take=btn('Tomar foto',()=>takePhoto(),'gv-cam-primary');take.disabled=true;
    const reset=btn('Nueva foto',()=>requestRetake());reset.hidden=true;
    const fileLabel=el('label','Tomar o elegir foto','gv-cam-file'),file=el('input');file.type='file';file.accept='image/*';file.setAttribute('capture','environment');file.id='gv-cam-file';fileLabel.setAttribute('for',file.id);
    file.addEventListener('click',()=>{pickerSnapshot=recent(fix)?{fix:{...fix},heading:heading(),autoHeading:autoHeading(),at:Date.now()}:null;});
    file.addEventListener('cancel',()=>{pickerSnapshot=null;});
    file.addEventListener('change',()=>{const chosen=file.files?.[0],snapshot=pickerSnapshot;pickerSnapshot=null;file.value='';if(chosen)void loadPhoto(chosen,snapshot);});
    buttons.append(start,locate,take,reset,fileLabel,file);
    const status=el('p','GPS: pendiente · Rumbo: pendiente','gv-cam-status');status.setAttribute('role','status');
    const options=el('div',null,'gv-cam-options');
    const dirLabel=el('label','Orientación del objetivo'),dir=el('select');dir.id='gv-cam-direction';dirLabel.htmlFor=dir.id;
    for(const [v,t] of [['auto','Automática (brújula)'],['none','Sin rumbo · por cercanía'],['0','Norte'],['45','Noreste'],['90','Este'],['135','Sureste'],['180','Sur'],['225','Suroeste'],['270','Oeste'],['315','Noroeste']]){const o=el('option',t);o.value=v;dir.append(o);}
    const rangeLabel=el('label','Radio de búsqueda'),range=el('select');range.id='gv-cam-range';rangeLabel.htmlFor=range.id;
    for(const [v,t] of [[500,'500 m'],[1000,'1 km'],[3000,'3 km'],[5000,'5 km']]){const o=el('option',t);o.value=v;range.append(o);}range.value='3000';
    const dirBox=el('div');dirBox.append(dirLabel,dir);const rangeBox=el('div');rangeBox.append(rangeLabel,range);options.append(dirBox,rangeBox);
    const linesTitle=el('h3','1. Línea candidata'),lineSearch=el('input');lineSearch.type='search';lineSearch.placeholder='Buscar línea por nombre o ID';lineSearch.setAttribute('aria-label','Buscar línea por nombre o ID');
    const lineList=el('div',null,'gv-cam-candidates'),chosenLine=el('p','No has confirmado una línea.','gv-cam-chosen');
    const towerTitle=el('h3','2. Torre o poste (opcional)'),towerSearch=el('input');towerSearch.type='search';towerSearch.placeholder='Buscar estructura por nombre o ID';towerSearch.setAttribute('aria-label','Buscar torre o poste');
    const towerList=el('div',null,'gv-cam-candidates'),chosenTower=el('p','Sin estructura identificada.','gv-cam-chosen');
    const noTower=btn('Sin torre catalogada',()=>{selectedTower=null;confirm.checked=false;renderCandidates();});
    const noteLabel=el('label','Notas (opcional)'),notes=el('textarea');notes.id='gv-cam-notes';notes.maxLength=500;notes.rows=2;noteLabel.htmlFor=notes.id;
    const confirmLabel=el('label',null,'gv-cam-confirm'),confirm=el('input');confirm.type='checkbox';confirm.id='gv-cam-confirm';confirmLabel.htmlFor=confirm.id;
    confirmLabel.append(confirm,el('span','Confirmo que la fotografía corresponde a este punto de observación y que la línea (y torre, si seleccioné una) son las correctas.'));
    const save=btn('Guardar observación privada',()=>saveRecord(),'gv-cam-primary gv-cam-save');save.disabled=true;
    const saveHint=el('p','Falta tomar una foto.','gv-cam-save-hint');saveHint.setAttribute('role','status');saveHint.id='gv-cam-save-hint';save.setAttribute('aria-describedby',saveHint.id);
    const result=el('p','Las fotografías se guardan únicamente en este navegador. Exporta una copia si necesitas conservarlas.','gv-cam-status');result.setAttribute('role','status');
    capturePage.append(preview,cameraState,buttons,status,options,linesTitle,lineSearch,lineList,chosenLine,towerTitle,towerSearch,towerList,noTower,chosenTower,noteLabel,notes,confirmLabel,saveHint,save,result);
    const historyIntro=el('p','Tus registros están en este dispositivo; no se sincronizan con otros usuarios ni con el portal. Exporta antes de borrar los datos del navegador.','gv-cam-intro');
    const exportBtn=btn('Exportar registros a CSV',async()=>{try{const records=await listSaved();if(!records.length){historyMsg.textContent='No hay registros que exportar.';return;}download(new Blob([csv(records)],{type:'text/csv;charset=utf-8'}),'GridVision_observaciones.csv');}catch(e){historyMsg.textContent=e.message;}});
    const historyMsg=el('p','', 'gv-cam-status');historyMsg.setAttribute('role','status');
    const historyList=el('div',null,'gv-cam-history');
    historyPage.append(historyIntro,exportBtn,historyMsg,historyList);
    dialog.append(header,intro,tabs,capturePage,historyPage);document.body.append(dialog);
    let stream=null,watch=null,fix=null,sensorHeading=null,sensorAt=0,frozen=null,photo=null,photoAt=null,photoSource=null,photoURL=null;
    let selectedLine=null,selectedTower=null,epoch=0,rafTimer=null,lastRender=0,sensorListening=false,historyURLs=[],saving=false;
    let currentPage='capture',preparingPhoto=false,photoGeneration=0,pickerSnapshot=null;
    function autoHeading(){return sensorHeading!==null&&Date.now()-sensorAt<=15000?{value:sensorHeading,source:'sensor absoluto, rumbo aproximado'}:{value:null,source:null};}
    function heading(){
      if(dir.value==='none')return {value:null,source:null};
      if(dir.value!=='auto')return {value:Number(dir.value),source:'manual (dirección indicada por el usuario)'};
      return autoHeading();
    }
    const recent=f=>validFix(f)&&finite(f.accuracy)&&finite(f.at)&&Date.now()-f.at<=60000&&f.at<=Date.now()+5000;
    function current(){return frozen||{fix,heading:heading()};}
    function updateStatus(){
      const s=current(),p=s.fix,h=s.heading;
      status.textContent=(p?('GPS: '+coord(p.lat)+', '+coord(p.lon)+' · ±'+Math.round(p.accuracy)+' m'+(!frozen&&!recent(p)?' · lectura antigua':'')+(p.accuracy>50?' · precisión baja':'')):'GPS: esperando posición')+
        (h.value===null?' · rumbo no disponible; candidatos por cercanía':' · rumbo aprox. '+Math.round(h.value)+'°')+(frozen?(photoSource==='camera'?' · GPS al tomar foto':' · GPS de referencia al abrir/elegir foto'):'');
      take.disabled=preparingPhoto||!stream||!video.videoWidth||!recent(fix)||!!photo;
      file.disabled=preparingPhoto||!recent(fix)||!!photo;
      locate.disabled=preparingPhoto||!!photo;
      reset.disabled=preparingPhoto||saving;
      const missing=[];
      if(!photo)missing.push('tomar o elegir una foto');
      if(photo&&!frozen?.fix)missing.push('coordenadas GPS de referencia');
      if(!selectedLine)missing.push('seleccionar una línea');
      if(!confirm.checked)missing.push('marcar la confirmación');
      save.disabled=saving||preparingPhoto||missing.length>0;
      const msg=saving?'Guardando observación…':preparingPhoto?'Preparando foto… espera unos segundos.':missing.length?'Para guardar falta: '+missing.join(', ')+'.':'Listo para guardar. La torre y las notas son opcionales.';
      if(saveHint.textContent!==msg)saveHint.textContent=msg;
      saveHint.classList.toggle('gv-cam-save-ready',!save.disabled);
    }
    function setHeading(e){const h=cameraHeading(e);if(h===null)return;sensorHeading=h;sensorAt=Date.now();queueRender();}
    function listenOrientation(){
      if(sensorListening)return;sensorListening=true;
      root.addEventListener('deviceorientationabsolute',setHeading,true);root.addEventListener('deviceorientation',setHeading,true);
    }
    function stopSensors(){
      epoch++;
      if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}
      video.srcObject=null;video.hidden=true;cross.hidden=true;liveHint.hidden=true;
      if(watch!==null&&navigator.geolocation)navigator.geolocation.clearWatch(watch);watch=null;
      if(sensorListening){root.removeEventListener('deviceorientationabsolute',setHeading,true);root.removeEventListener('deviceorientation',setHeading,true);sensorListening=false;}
      clearTimeout(rafTimer);rafTimer=null;
      if(!photo){empty.hidden=false;empty.textContent=preparingPhoto?'Preparando foto…':'📷 Activa la cámara cuando estés detenido.';}
      updateStatus();
    }
    function receivePosition(pos){
      const c=pos.coords;if(!finite(c.latitude)||!finite(c.longitude)||!finite(c.accuracy)||!finite(pos.timestamp))return;
      fix={lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,at:pos.timestamp};queueRender();
    }
    async function startSensors(withCamera){
      if(preparingPhoto)return;
      if(frozen){result.textContent='Pulsa Nueva foto para efectuar otra observación.';return;}
      const token=++epoch;
      if(watch!==null&&navigator.geolocation){navigator.geolocation.clearWatch(watch);watch=null;}
      const initial=root.GridVisionNavigationV1?.getGPSState?.().fix;if(recent(initial))fix={...initial};
      if(navigator.geolocation){
        watch=navigator.geolocation.watchPosition(p=>{if(token===epoch)receivePosition(p);},err=>{
          if(token!==epoch)return;
          cameraState.textContent=err.code===1?'GPS denegado. Autoriza ubicación en el navegador o vuelve a intentar.':'GPS sin posición reciente; espera a obtener una lectura.';
          queueRender();
        },{enableHighAccuracy:true,maximumAge:0,timeout:20000});
      }else cameraState.textContent='Ubicación no disponible en este navegador.';
      // Request absolute orientation inside the user's own button activation.
      try{
        const orientation=root.DeviceOrientationEvent;
        if(typeof orientation?.requestPermission==='function'){
          orientation.requestPermission(true).then(v=>{if(token===epoch&&v==='granted')listenOrientation();}).catch(()=>{});
        }else listenOrientation();
      }catch{}
      if(withCamera&&!stream){
        if(!navigator.mediaDevices?.getUserMedia){cameraState.textContent='La cámara integrada no está disponible. Usa Tomar o elegir foto.';queueRender();return;}
        start.disabled=true;cameraState.textContent='Solicitando cámara trasera…';
        try{
          const opened=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
          if(token!==epoch||!dialog.open||currentPage!=='capture'){opened.getTracks().forEach(t=>t.stop());return;}
          stream=opened;video.srcObject=stream;video.hidden=false;empty.hidden=true;cross.hidden=false;
          await video.play().catch(()=>{});
          if(token===epoch&&!preparingPhoto&&!photo)cameraState.textContent='Apunta al activo y toma una foto cuando tengas la posición GPS.';
        }catch(e){
          if(token===epoch)cameraState.textContent='No se pudo activar la cámara. Revisa sus permisos o usa Tomar o elegir foto.';
        }finally{start.disabled=preparingPhoto||!!photo;updateStatus();}
      }
      queueRender();
    }
    video.addEventListener('loadedmetadata',updateStatus);
    video.addEventListener('playing',updateStatus);
    function canvasBlob(source,w,h){
      return new Promise((resolve,reject)=>{
        if(!w||!h){reject(Error('Imagen no disponible.'));return;}
        const scale=Math.min(1,1600/Math.max(w,h)),c=document.createElement('canvas');c.width=Math.round(w*scale);c.height=Math.round(h*scale);
        c.getContext('2d').drawImage(source,0,0,c.width,c.height);
        const timeout=setTimeout(()=>reject(Error('La preparación de la foto tardó demasiado. Vuelve a intentarlo.')),30000);
        try{c.toBlob(b=>{clearTimeout(timeout);b?resolve(b):reject(Error('No se pudo preparar la foto.'));},'image/jpeg',.84);}
        catch(e){clearTimeout(timeout);reject(e);}
      });
    }
    function photoReady(blob,source,snapshot,at){
      preparingPhoto=false;
      if(photoURL)URL.revokeObjectURL(photoURL);
      photo=blob;photoSource=source;photoAt=at;frozen=snapshot;photoURL=URL.createObjectURL(blob);
      image.src=photoURL;image.hidden=false;empty.hidden=true;reset.hidden=false;
      confirm.checked=false;stopSensors();start.disabled=true;locate.disabled=true;file.disabled=true;
      cameraState.textContent=source==='camera'?'Foto capturada en este dispositivo.':'Foto elegida. GPS de referencia del selector; confirma que la imagen corresponde a este punto.';
      result.textContent='Selecciona la línea candidata y confirma antes de guardar.';
      renderCandidates();
    }
    function beginPhoto(){
      preparingPhoto=true;const token=++photoGeneration;
      cameraState.textContent='Preparando foto…';result.textContent='No cierres ni recargues la página mientras se prepara la imagen.';
      confirm.checked=false;start.disabled=true;updateStatus();return token;
    }
    function failedPhoto(token,e){
      if(token!==photoGeneration)return;
      preparingPhoto=false;start.disabled=false;
      empty.textContent='📷 Captura pendiente. Vuelve a activar la cámara.';cameraState.textContent='No se pudo preparar la fotografía. Vuelve a activar la cámara o elige una foto.';
      result.textContent=e?.message||'La captura se interrumpió. Toma otra foto.';
      updateStatus();
    }
    async function takePhoto(){
      if(preparingPhoto||photo)return;
      if(!stream||!recent(fix)){result.textContent='Espera una posición GPS reciente antes de tomar la foto.';return;}
      const snapshot={fix:{...fix},heading:heading(),autoHeading:autoHeading()},at=Date.now();
      const token=beginPhoto();
      try{
        // drawImage is synchronous: once pixels are on the canvas, the
        // asynchronous JPEG completion belongs to the draft, not the stream.
        const pending=canvasBlob(video,video.videoWidth,video.videoHeight);
        stopSensors();
        const blob=await pending;if(token===photoGeneration)photoReady(blob,'camera',snapshot,at);
      }catch(e){failedPhoto(token,e);}
    }
    async function loadPhoto(fileBlob,picker){
      if(preparingPhoto||photo)return;
      const initial=picker|| (recent(fix)?{fix:{...fix},heading:heading(),autoHeading:autoHeading(),at:Date.now()}:null);
      if(!initial){result.textContent='Activa/actualiza GPS antes de elegir la foto; no se guardarán coordenadas inventadas.';updateStatus();return;}
      const {at,...snapshot}=initial,source=picker?'file (hora de apertura del selector; no EXIF)':'file (hora de selección; no EXIF)';
      const token=beginPhoto();stopSensors();
      const url=URL.createObjectURL(fileBlob),img=new Image();
      try{
        await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('No se pudo leer esta fotografía.'));img.src=url;});
        const blob=await canvasBlob(img,img.naturalWidth,img.naturalHeight);
        if(token===photoGeneration)photoReady(blob,source,snapshot,at);
      }catch(e){failedPhoto(token,e);}finally{URL.revokeObjectURL(url);}
    }
    function requestRetake(){
      if(preparingPhoto||saving)return;
      if(photo&&!root.confirm('¿Descartar la fotografía sin guardar y tomar otra?'))return;
      // Conservar selección y notas en un retake, pero exigir confirmación nueva.
      resetPhoto(true);
    }
    function resetPhoto(keepSelection=false){
      preparingPhoto=false;photoGeneration++;pickerSnapshot=null;stopSensors();
      if(photoURL)URL.revokeObjectURL(photoURL);photoURL=null;image.removeAttribute('src');image.hidden=true;empty.hidden=false;
      photo=frozen=photoAt=photoSource=null;if(!keepSelection){selectedLine=selectedTower=null;notes.value='';}confirm.checked=false;reset.hidden=true;
      start.disabled=false;locate.disabled=false;file.disabled=!recent(fix);
      empty.textContent='📷 Activa la cámara cuando estés detenido.';cameraState.textContent='Cámara desactivada. Activa cámara o GPS para una nueva observación.';
      result.textContent='Los registros se guardan únicamente en este navegador.';
      renderCandidates();
    }
    function queueRender(){
      if(rafTimer||!dialog.open||currentPage!=='capture')return;
      rafTimer=setTimeout(()=>{rafTimer=null;renderCandidates();},Math.max(150,900-(Date.now()-lastRender)));
    }
    function resultList(kind,search,list,selected,choose){
      const s=current(),searchTerm=search.value.trim().toLocaleLowerCase('es');
      let results=s.fix?candidates(entries.filter(e=>e.kind===kind),s.fix,s.heading.value,Number(range.value)):[],rows=results;
      if(searchTerm){
        const byId=new Map(results.map(r=>[r.entry.id,r]));
        rows=entries.filter(e=>e.kind===kind&&[e.name,e.id,e.voltage].join(' ').toLocaleLowerCase('es').includes(searchTerm)).map(e=>byId.get(e.id)||{entry:e,near:null,aimed:false});
      }
      const visible=rows.slice(0,8);
      list.replaceChildren();
      if(!visible.length){list.append(el('p',s.fix?'Sin coincidencias en este radio. Amplía el radio o busca por nombre.':'Activa GPS para sugerir infraestructura cercana.','gv-cam-empty-list'));return results;}
      for(const v of visible){
        const e=v.entry,b=btn(null,()=>{choose(e);confirm.checked=false;renderCandidates();},'gv-cam-candidate');
        b.setAttribute('aria-pressed',String(selected?.id===e.id));
        const label=el('strong',e.name),info=el('small',[e.kind==='line'?(e.voltage||'Tensión no informada'):e.category,e.id,
          v.near===null?'Fuera del radio o distancia no calculada':metres(v.near)+' aprox. a '+(kind==='tower'?'punto de catastro':'trazado'),
          v.aimed?'En rumbo aproximado':s.heading.value!==null?'Cercano · fuera del rumbo o sin dirección fiable':'Cercanía'].join(' · '));
        b.append(label,info);list.append(b);
      }
      if(rows.length>visible.length)list.append(el('small','Mostrando '+visible.length+' de '+rows.length+'. Busca por nombre para acotar.'));
      return results;
    }
    function renderCandidates(){
      lastRender=Date.now();updateStatus();
      const lineResults=resultList('line',lineSearch,lineList,selectedLine,e=>selectedLine=e);
      liveHint.hidden=!stream||!!photo;
      if(!liveHint.hidden){
        const s=current(),aimed=s.heading.value!==null,nearby=(lineResults||[]).filter(r=>!aimed||r.aimed).slice(0,2);
        liveHint.textContent=!recent(s.fix)?'Esperando GPS reciente…':!nearby.length?(aimed?'Sin coincidencia por rumbo · revisa cercanas':'Sin líneas en este radio'):(aimed?'Posibles líneas en el rumbo · confirmar: ':'Líneas cercanas (sin rumbo) · confirmar: ')+nearby.map(r=>r.entry.name).join(' / ');
      }
      resultList('tower',towerSearch,towerList,selectedTower,e=>selectedTower=e);
      chosenLine.textContent=selectedLine?'Línea seleccionada: '+selectedLine.name+' · '+(selectedLine.voltage||'tensión no informada'):'No has confirmado una línea.';
      chosenTower.textContent=selectedTower?'Torre/poste seleccionado: '+selectedTower.name+' · catastro '+coord(selectedTower.coordinate[1])+', '+coord(selectedTower.coordinate[0])+' — confirma su relación con la línea.':'Sin estructura identificada. Se guardará solo la posición del observador.';
      updateStatus();
    }
    for(const input of [range,dir,lineSearch,towerSearch])input.addEventListener(input.tagName==='INPUT'?'input':'change',()=>{
      if(frozen&&input===dir){frozen.heading=dir.value==='auto'?frozen.autoHeading:heading();}
      confirm.checked=false;renderCandidates();
    });
    confirm.addEventListener('change',updateStatus);
    async function saveRecord(){
      if(saving)return;
      saving=true;updateStatus();
      try{
        const record=makeRecord({line:selectedLine,tower:selectedTower,fix:frozen?.fix,heading:frozen?.heading?.value,headingSource:frozen?.heading?.source,photo,photoAt,photoSource,confirmed:confirm.checked,notes:notes.value});
        record.id=root.crypto?.randomUUID?.()||('gv-'+Date.now()+'-'+Math.random().toString(36).slice(2));
        await saveLocal(record);
        try{await navigator.storage?.persist?.();}catch{}
        resetPhoto();await showPage('history');
        historyMsg.textContent='Guardado: '+record.line.name+' · '+coord(record.observation.lat)+', '+coord(record.observation.lon)+'. '+historyMsg.textContent;
      }catch(e){result.textContent=e.message||'No se pudo guardar.';}
      finally{saving=false;updateStatus();}
    }
    function clearHistoryURLs(){historyURLs.forEach(u=>URL.revokeObjectURL(u));historyURLs=[];}
    async function loadHistory(){
      clearHistoryURLs();historyList.replaceChildren();historyMsg.textContent='Leyendo registros guardados…';
      try{
        const rows=(await listSaved()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
        if(!dialog.open||currentPage!=='history')return;
        historyMsg.textContent=rows.length+' observación'+(rows.length===1?'':'es')+' guardada'+(rows.length===1?'':'s')+' en este dispositivo.';
        for(const r of rows){
          const card=el('article',null,'gv-cam-record'),thumb=el('img');thumb.alt='Fotografía de '+r.line.name;const u=URL.createObjectURL(r.photo);historyURLs.push(u);thumb.src=u;thumb.loading='lazy';
          const info=el('div',null,'gv-cam-record-info');info.append(el('strong',r.line.name),el('small',new Date(r.photoAt).toLocaleString('es-CL')+' · '+(r.photoSource==='camera'?'Captura':r.photoSource?.includes('apertura')?'GPS al abrir selector':'Selección de foto')+' · '+(r.line.voltage||'Tensión no informada')),el('p','Observador: '+coord(r.observation.lat)+', '+coord(r.observation.lon)+' · ±'+Math.round(r.observation.accuracyM)+' m'));
          if(r.tower)info.append(el('p','Torre del catastro: '+r.tower.name+' · '+coord(r.tower.latitude)+', '+coord(r.tower.longitude)));
          if(r.notes)info.append(el('p',r.notes));
          const actions=el('div',null,'gv-cam-actions');
          actions.append(btn('Descargar foto',()=>download(r.photo,'GridVision_'+safeName(r.line.id)+'_'+r.id+'.jpg')),
            btn('Descargar ficha',async()=>{try{const {photo,...metadata}=r;metadata.photoDataUrl=await photoData(photo);download(new Blob([JSON.stringify(metadata,null,2)],{type:'application/json'}),'GridVision_'+r.id+'.json');}catch(e){historyMsg.textContent=e.message;}}),
            btn('Eliminar',async()=>{if(!root.confirm('¿Eliminar permanentemente esta observación local? Exporta una copia si la necesitas.'))return;try{await deleteLocal(r.id);await loadHistory();}catch(e){historyMsg.textContent=e.message;}}));
          card.append(thumb,info,actions);historyList.append(card);
        }
      }catch(e){historyMsg.textContent=e.message;}
    }
    async function showPage(page){
      currentPage=page;capturePage.hidden=page!=='capture';historyPage.hidden=page!=='history';
      captureTab.setAttribute('aria-pressed',String(page==='capture'));historyTab.setAttribute('aria-pressed',String(page==='history'));
      if(page==='history'){stopSensors();await loadHistory();}
      else{clearHistoryURLs();renderCandidates();}
    }
    function pauseCamera(){
      stopSensors();
      if(preparingPhoto){cameraState.textContent='Preparando foto…';return;}
      if(photo){cameraState.textContent='Foto conservada. Confirma la línea y guarda la observación.';return;}
      cameraState.textContent='Cámara pausada. Vuelve a activarla o elige una foto.';
    }
    // Cerrar el diálogo conserva el borrador en esta pestaña. Una recarga
    // puede perderlo; Guardar observación es el paso de persistencia local.
    dialog.addEventListener('close',()=>{pauseCamera();clearHistoryURLs();if(photo)result.textContent='Foto sin guardar conservada en esta pestaña. Guarda antes de recargar.';});
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open)pauseCamera();});
    root.addEventListener('pagehide',stopSensors);
    ui={dialog,showPage,resetPhoto};return ui;
  }
  function open(){
    if(!root.GridVisionTerreno?.active?.())return;
    entries=currentCatalog();
    const view=mount();
    if(!view.dialog.open){view.dialog.showModal();void view.showPage('capture');}
  }
  root.GridVisionCamara={open,_test:core};
})(typeof window!=='undefined'?window:typeof globalThis!=='undefined'?globalThis:null);
