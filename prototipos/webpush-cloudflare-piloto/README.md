# GridVision: piloto Web Push independiente

**Estado:** piloto sin datos operacionales, sin desplegar; no modifica Portal Pecket Energy, Render ni la publicación de GitHub Pages.
Reutiliza el enfoque de la prueba V5.1 (PushManager, permiso, VAPID y Service Worker). Este piloto tiene un origen propio en Cloudflare, por lo que el permiso/suscripción serán independientes del Portal hasta la integración definitiva.

## Infraestructura y seguridad

- Workers Free + D1 Free para persistencia (comprobar cuotas antes de producción).
- No hay cron ni conexión PFV/SITR en este piloto.
- El servidor sólo envía un texto fijo de prueba al dispositivo autenticado; cinco registros como máximo y 60 segundos de espera entre envíos por dispositivo.
- Código privado de alta de al menos 24 caracteres aleatorios, claves VAPID y asunto se configuran como secretos de Worker. No subirlos a GitHub ni enviarlos por chat.
- Suscripciones se almacenan exclusivamente en D1; identificador y credencial por dispositivo se guardan con hash. El endpoint y las claves de la suscripción únicamente en base privada.
- Sin redirecciones de envío, lista explícita de proveedores HTTPS y eliminación de suscripciones vencidas.
- El permiso y volumen del teléfono son responsabilidad del sistema operativo. HTTP 202 del piloto significa que se programó; el estado posterior 'accepted' indica aceptación por el servicio push, no recepción confirmada.

## Puesta en marcha (requiere cuenta Cloudflare autorizada)

1. Instalar Node y ejecutar npm install en esta carpeta. Ejecutar npm test. Instalar Wrangler en entorno local con npm install --no-save wrangler.
2. Autenticarse localmente con npx wrangler login (el usuario realiza la autorización).
3. Ejecutar npx wrangler d1 create gridvision-webpush-piloto. Copiar wrangler.example.jsonc como wrangler.jsonc y reemplazar el ID de D1 por el generado.
4. Crear tablas con npx wrangler d1 execute gridvision-webpush-piloto --remote --file=schema.sql.
5. Generar VAPID por única vez con npx web-push generate-vapid-keys. Usar la clave pública y privada respectivamente para VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY. Guardar respaldo privado de ambas fuera de Git y conservar las mismas entre despliegues.
6. Introducir secretos exclusivamente en los prompts de npx wrangler secret put VAPID_PUBLIC_KEY, npx wrangler secret put VAPID_PRIVATE_KEY, npx wrangler secret put VAPID_SUBJECT (mailto:correo autorizado) y npx wrangler secret put ENROLL_CODE (cadena aleatoria privada de al menos 24 caracteres). Si solicita crear Worker, aceptar sólo el proyecto piloto.
7. Ejecutar npm run deploy. Abrir la URL HTTPS del Worker en Android y PC; ingresar código de alta, permitir notificaciones y registrar.
8. Probar primero con navegador abierto y luego enviar prueba (se programa 10 segundos después mediante waitUntil) y bloquear pantalla/cerrar navegador. Verificar recepción, sonido, apertura de la notificación y anulación del registro.
9. Validar persistencia tras redeploy, control de bajas y ausencia de datos en logs.

**Siguiente fase, sólo tras validación:** integrar el permiso y suscripción desde el origen de Portal Pecket Energy, ampliar el Service Worker existente sin reemplazar sus funciones offline, establecer detección programada independiente de navegadores, controles de acceso y deduplicación de eventos reales, reintentos, estado de salud y política de privacidad. No tratar Web Push como único canal crítico de aviso.
