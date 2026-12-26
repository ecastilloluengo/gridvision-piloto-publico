# Centro de Salud del Portal Pecket Energy — V1

Panel plegable de diagnóstico técnico, de solo lectura. No modifica estados de planta, alarmas ni sus reconocimientos.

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
