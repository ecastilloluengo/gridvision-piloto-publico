# Centro de Salud del Portal Pecket Energy — V1

Indicador general público (Estado Portal) y diagnóstico técnico privado, de solo lectura. No modifica estados de planta, alarmas ni sus reconocimientos.

## Verificaciones
- Publicación Pages: manifiesto publicado validado por el publicador único.
- DMC, SENAPRED y SERNAGEOMIN/Vulcano: consulta exitosa y antigüedad recalculada con los umbrales del manifiesto.
- SITR: recepción de la consulta existente, con las 45 variables ya validadas por el Portal y límite de 30 min.
- Render: recepción de JSON por una consulta existente, no disponibilidad garantizada de sus servicios.
- Cinco PFV: telemetría vigente por inversor y consulta de alarmas validada por los lectores actuales, de forma independiente.
- Audio: contexto habilitado, sin confirmar volumen o salida física.

Un servicio verificado no significa que una instalación esté sana o libre de alarmas. Los estados parciales, vencidos o no verificables nunca se convierten en normal por ausencia de datos. Las referencias son de consulta, fuente o publicación, no tiempos de ocurrencia de fallas. No se guarda información extra en el navegador.

Se consulta únicamente el manifiesto de Pages cada 2 min con la página visible; no se generan llamadas nuevas a fabricantes ni a SITR. La lectura del panel se recalcula cada 30 s y al recibir observaciones. Los umbrales son técnicos del Portal y no normativos.

## Alcance de recuperación
No se modifica el supervisor GitHub existente ni su límite de reintentos. El enlace directo al supervisor abre su registro. Las métricas reales de intentos y recuperación unificada de Render/proveedores quedan para una etapa siguiente. No se añaden acciones externas ni alarmas de escritorio globales en esta versión.

## Pruebas
```sh
node --test tests/test_portal_salud_v1.js
node --test tests/test_solax_consultas_v1.js tests/test_solax_alarmas_v1.js tests/test_fusionsolar_alarmas_v1.js
node --check portal-salud-v1.js
```


## Acceso privado V2
La vista de diagnóstico se entrega desde Render únicamente después de un POST autenticado a /estado-portal.
En GitHub Pages solo se conserva el estado general en el menú; no se renderizan las doce filas.
El propietario debe configurar **GV_ESTADO_PORTAL_CLAVE** en Environment del servicio Render con una clave exclusiva de al menos 16 caracteres, sin espacios al principio o final. No incluirla en GitHub, en la consola del navegador ni enviarla por chat.
Guardar y desplegar; la ruta permanece cerrada (HTTP 503) si la clave está ausente o no cumple el mínimo.
La vista pide la clave por cada apertura del detalle. Al cerrar el diálogo, el iframe se destruye. No hay cookie ni token de autorización; la respuesta autenticada es no-store. Se limita a seis intentos fallidos por cinco minutos (global al proceso del backend).
Las observaciones técnicas se transmiten únicamente al documento de Render dentro del marco aprobado tras la autenticación; el detalle no genera nuevas consultas a fabricantes.
**Límite de privacidad:** esta protección restringe el acceso a la vista detallada; los datos que ya estaban disponibles en las API y archivos públicos conservan su accesibilidad. No se debe incorporar información operacional confidencial hasta disponer de una fuente de datos y API privadas con control de acceso en el servidor.
