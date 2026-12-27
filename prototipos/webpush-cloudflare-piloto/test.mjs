import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {generateVAPIDKeys,generateRequestDetails} from "web-push";
import {createECDH,randomBytes} from "node:crypto";
import {makeAPI,subscriptionValid} from "./core.mjs";

const url="https://pilot.example";
const secret="test-only-private-enrollment-"+randomBytes(16).toString("hex");
const pair=generateVAPIDKeys();
function subscription(endpoint="https://fcm.googleapis.com/fcm/send/test-fake-device"){
 const ec=createECDH("prime256v1");ec.generateKeys();
 return {endpoint,keys:{p256dh:ec.getPublicKey().toString("base64url"),auth:randomBytes(16).toString("base64url")}};
}
function db(){
 const db=new DatabaseSync(":memory:");
 db.exec(readFileSync(new URL("./schema.sql",import.meta.url),"utf8"));
 return {prepare(sql){const s=db.prepare(sql);return {bind(...args){return {async run(){const r=s.run(...args);return {meta:{changes:r.changes}};},async first(){return s.get(...args)||null;}};}};}};
}
function setup(providerStatus=201){
 let timestamp=Date.now(),sends=0,opts;
 const env={DB:db(),ENROLL_CODE:secret,VAPID_PUBLIC_KEY:pair.publicKey,VAPID_PRIVATE_KEY:pair.privateKey,VAPID_SUBJECT:"mailto:testing@example.invalid"};
 const api=makeAPI(generateRequestDetails,async(endpoint,options)=>{sends++;opts={endpoint,...options};return new Response(null,{status:providerStatus});},()=>timestamp,()=>Promise.resolve());
 const post=(path,body,origin=url,ctx)=>api(new Request(url+path,{method:"POST",headers:{"Origin":origin,"Content-Type":"application/json"},body:JSON.stringify(body)}),env,ctx);
 return {post,api,env,get sends(){return sends},get opts(){return opts},advance(ms){timestamp+=ms}};
}
test("Validación de proveedor y claves; rechazo SSRF",()=>{
 assert.equal(subscriptionValid(subscription()),true);
 for(const endpoint of ["http://fcm.googleapis.com/send","https://evil.example/push","https://fcm.googleapis.com.evil.example/send","https://user@fcm.googleapis.com/send","https://127.0.0.1/send","https://fcm.googleapis.com:444/send"])assert.equal(subscriptionValid(subscription(endpoint)),false);
 assert.equal(subscriptionValid({...subscription(),keys:{p256dh:"bad",auth:"bad"}}),false);
});
test("Sin configuración o autorizaciones no se registra ni envía",async()=>{
 const s=setup();
 assert.equal((await s.api(new Request(url+"/api/key"),{})).status,503);
 assert.equal((await s.post("/api/enroll",{code:"incorrecto",subscription:subscription()})).status,403);
 assert.equal((await s.post("/api/enroll",{code:secret,subscription:subscription()},"https://evil.example")).status,403);
 assert.equal((await s.post("/api/test",{token:"incorrecto"})).status,401);
 assert.equal(s.sends,0);
});
test("Registro, VAPID real y payload cifrado; límite, revocación",async()=>{
 const s=setup();const sub=subscription();
 const reg=await s.post("/api/enroll",{code:secret,subscription:sub});assert.equal(reg.status,200);
 const {token}=await reg.json();assert.equal((await s.post("/api/status",{token})).status,200);
 const send=await s.post("/api/test",{token,title:"Intento de alterar"});assert.equal(send.status,200);
 assert.equal((await send.json()).providerStatus,201);
 assert.equal(s.opts.endpoint,sub.endpoint);assert.equal(s.opts.redirect,"error");
 assert.match(s.opts.headers.get("authorization"),/vapid/i);
 assert.equal(s.opts.headers.get("content-encoding"),"aes128gcm");
 assert.ok(s.opts.body.length>100);assert.ok(!Buffer.from(s.opts.body).includes(Buffer.from("Aviso simulado")));
 assert.equal((await s.post("/api/test",{token})).status,429);
 s.advance(60001);assert.equal((await s.post("/api/test",{token})).status,200);assert.equal(s.sends,2);
 assert.equal((await s.post("/api/unenroll",{token})).status,200);
 assert.equal((await s.post("/api/status",{token})).status,401);
});
test("Máximo cinco equipos; rotación y baja por proveedor 410",async()=>{
 const s=setup(410);const sub=subscription();
 const reg=await s.post("/api/enroll",{code:secret,subscription:sub});const {token}=await reg.json();
 for(let i=0;i<4;i++)assert.equal((await s.post("/api/enroll",{code:secret,subscription:subscription("https://fcm.googleapis.com/fcm/send/other"+i)})).status,200);
 assert.equal((await s.post("/api/enroll",{code:secret,subscription:subscription("https://fcm.googleapis.com/fcm/send/sixth")})).status,409);
 const rotated=await s.post("/api/enroll",{code:secret,subscription:sub});assert.equal(rotated.status,200);
 const fresh=(await rotated.json()).token;assert.equal((await s.post("/api/status",{token})).status,401);
 assert.equal((await s.post("/api/test",{token:fresh})).status,410);
 assert.equal((await s.post("/api/status",{token:fresh})).status,401);
});

test("Envío diferido independiente de que se cierre la página",async()=>{
 const s=setup(),reg=await s.post("/api/enroll",{code:secret,subscription:subscription()});
 const {token}=await reg.json();let background;
 const queued=await s.post("/api/test",{token},url,{waitUntil(p){background=p;}});
 assert.equal(queued.status,202);assert.ok(background);
 await background;assert.equal(s.sends,1);
 const status=await s.post("/api/status",{token});
 assert.equal((await status.json()).lastResult,"accepted");
});
