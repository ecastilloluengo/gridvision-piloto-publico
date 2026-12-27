// Piloto cerrado de Web Push: nunca consulta fuentes ni envia alarmas reales.
const encoder = new TextEncoder();
const JSON_HEADERS = {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const json = (body, status=200) => new Response(JSON.stringify(body),{status,headers:JSON_HEADERS});
const err = (status, message) => json({ok:false,message},status);

function equal(a,b){
  if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;
  let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
const bytesToB64 = b => btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const randomToken=()=>bytesToB64(crypto.getRandomValues(new Uint8Array(32)));
const hash=async value=>bytesToB64(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(value))));
function keyValid(value,length){
  if(typeof value!=="string"||!/^[A-Za-z0-9_-]+$/.test(value)||value.length>120)return false;
  try{return atob(value.replace(/-/g,"+").replace(/_/g,"/")).length===length;}catch{return false;}
}
export function subscriptionValid(sub){
  if(!sub||typeof sub.endpoint!=="string"||sub.endpoint.length>2048||!keyValid(sub.keys?.p256dh,65)||!keyValid(sub.keys?.auth,16))return false;
  try{
    const u=new URL(sub.endpoint);
    if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash||u.hostname=== "localhost")return false;
    return u.hostname==="fcm.googleapis.com"||u.hostname==="updates.push.services.mozilla.com"||
      u.hostname==="notify.windows.com"||u.hostname.endsWith(".notify.windows.com")||
      u.hostname==="web.push.apple.com";
  }catch{return false;}
}
async function bodyLimited(request){
  if(!request.headers.get("content-type")?.startsWith("application/json")||!request.body)throw Error("body");
  if(Number(request.headers.get("content-length")||0)>8192)throw Error("size");
  const reader=request.body.getReader();
  const decoder=new TextDecoder();
  let size=0,text="";
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>8192){await reader.cancel();throw Error("size");}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    const data=JSON.parse(text);
    if(!data||typeof data!=="object"||Array.isArray(data))throw Error("body");
    return data;
  }finally{reader.releaseLock();}
}
function configured(env){
  return env.DB&&typeof env.ENROLL_CODE==="string"&&env.ENROLL_CODE.length>=24&&
    keyValid(env.VAPID_PUBLIC_KEY,65)&&keyValid(env.VAPID_PRIVATE_KEY,32)&&
    typeof env.VAPID_SUBJECT==="string"&&/^(mailto:|https:\/\/)/.test(env.VAPID_SUBJECT);
}
export function makeAPI(generateRequestDetails, sendFetch=fetch, now=Date.now, delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
  return async function api(request,env,ctx){
    const path=new URL(request.url).pathname;
    if(!configured(env))return err(503,"Piloto sin configurar.");
    if(path==="/api/key"&&request.method==="GET")return json({ok:true,publicKey:env.VAPID_PUBLIC_KEY});
    if(request.method!=="POST")return err(405,"Método no permitido.");
    if(request.headers.get("origin")!==new URL(request.url).origin)return err(403,"Origen no autorizado.");
    let b;
    try{b=await bodyLimited(request);}catch{return err(400,"Solicitud inválida.");}
    try{
      if(path==="/api/enroll"){
        if(!equal(b.code,env.ENROLL_CODE))return err(403,"Código de registro incorrecto.");
        if(!subscriptionValid(b.subscription))return err(400,"Suscripción no admitida.");
        const sub={endpoint:b.subscription.endpoint,keys:{p256dh:b.subscription.keys.p256dh,auth:b.subscription.keys.auth}};
        const token=randomToken(), digest=await hash(token), endpointHash=await hash(sub.endpoint);
        // Sólo el código privado puede registrar o rotar una suscripción.
        // Límite de cinco equipos en el piloto, con condición atómica.
        const result=await env.DB.prepare(
          "INSERT INTO devices (id, token_hash, subscription, updated_at, last_test) SELECT ?,?,?,?,0 WHERE EXISTS (SELECT 1 FROM devices WHERE id=?) OR (SELECT COUNT(*) FROM devices)<5 ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash,subscription=excluded.subscription,updated_at=excluded.updated_at"
        ).bind(endpointHash,digest,JSON.stringify(sub),now(),endpointHash).run();
        if(!result.meta?.changes)return err(409,"Se alcanzó el máximo de cinco equipos.");
        return json({ok:true,token});
      }
      if(!["/api/test","/api/unenroll","/api/status"].includes(path))return err(404,"No encontrado.");
      if(!keyValid(b.token,32))return err(401,"Registra este dispositivo primero.");
      const digest=await hash(b.token);
      if(path==="/api/unenroll"){
        await env.DB.prepare("DELETE FROM devices WHERE token_hash=?").bind(digest).run();
        return json({ok:true});
      }
      if(path==="/api/status"){
        const device=await env.DB.prepare("SELECT id,last_test,last_result FROM devices WHERE token_hash=?").bind(digest).first();
        return device?json({ok:true,lastTest:device.last_test,lastResult:device.last_result}):err(401,"Registro no vigente.");
      }
      // Máximo un envío cada 60 segundos por dispositivo. No se aceptan payloads ni destinos del cliente.
      const ts=now();
      const device=await env.DB.prepare(
        "UPDATE devices SET last_test=?,last_result='queued' WHERE token_hash=? AND last_test<=? RETURNING id,subscription"
      ).bind(ts,digest,ts-60_000).first();
      if(!device)return err(429,"Registro no vigente o espera de 60 segundos entre pruebas.");
      const sub=JSON.parse(device.subscription);
      if(!subscriptionValid(sub))return err(400,"Suscripción inválida.");
      const payload=JSON.stringify({title:"GridVision – PRUEBA",body:"Aviso simulado. No corresponde a una alarma operacional.",tag:"gridvision-test-"+ts,kind:"test"});
      const record=async result=>env.DB.prepare("UPDATE devices SET last_result=? WHERE id=? AND token_hash=? AND last_test=?").bind(result,device.id,digest,ts).run();
      const deliver=async()=>{
        try{
          // El registro puede haber sido revocado durante la espera.
          if(!await env.DB.prepare("SELECT id FROM devices WHERE id=? AND token_hash=?").bind(device.id,digest).first())return err(401,"Registro revocado.");
          const details=generateRequestDetails(sub,payload,{vapidDetails:{subject:env.VAPID_SUBJECT,publicKey:env.VAPID_PUBLIC_KEY,privateKey:env.VAPID_PRIVATE_KEY},TTL:120,urgency:"high"});
          if(details.endpoint!==sub.endpoint){await record("failed");return err(502,"Destino de notificación no válido.");}
          const headers=new Headers(details.headers);headers.delete("content-length");
          const res=await sendFetch(details.endpoint,{method:"POST",headers,body:details.body,redirect:"error"});
          if([404,410].includes(res.status)){
            await env.DB.prepare("DELETE FROM devices WHERE id=? AND token_hash=?").bind(device.id,digest).run();
            return err(410,"Suscripción vencida. Registra el dispositivo nuevamente.");
          }
          if(!res.ok){await record("rejected");return err(502,"El servicio de notificaciones rechazó el envío.");}
          await record("accepted");
          return json({ok:true,message:"Envío aceptado por el servicio push; verifica la recepción física.",providerStatus:res.status});
        }catch{await record("failed").catch(()=>{});return err(503,"No se confirma el envío.");}
      };
      if(ctx?.waitUntil){
        // No depende de que el navegador mantenga abierta la petición HTTP.
        ctx.waitUntil(delay(10000).then(deliver).catch(()=>record("failed")).catch(()=>{}));
        return json({ok:true,message:"Prueba programada para dentro de 10 segundos. Puedes cerrar el navegador o bloquear el teléfono.",queued:true},202);
      }
      return deliver();
    }catch{return err(503,"Servicio temporalmente no disponible. No se confirma el envío.");}
  };
}
