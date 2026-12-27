import {generateRequestDetails} from "web-push";
import {makeAPI} from "./core.mjs";
import {html,client,sw} from "./ui.mjs";
const api=makeAPI(generateRequestDetails);
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
export default {
 async fetch(request,env,ctx){
  const path=new URL(request.url).pathname;
  if(path.startsWith("/api/"))return api(request,env,ctx);
  if(request.method!=="GET")return new Response("Método no permitido",{status:405});
  const routes={"/":[html,"text/html; charset=utf-8"],"/app.js":[client,"application/javascript; charset=utf-8"],"/sw.js":[sw,"application/javascript; charset=utf-8"]};
  const route=routes[path];return route?new Response(route[0],{headers:{...headers,"Content-Type":route[1]}}):new Response("No encontrado",{status:404,headers});
 }
};
