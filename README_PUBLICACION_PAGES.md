# GridVision — corrección del publicador de GitHub Pages

## Alcance
- DMC: conserva actualización cada tres horas, validaciones geográficas y persistencia.
- SENAPRED: conserva actualización cada 15 minutos, valida la consulta y confirma únicamente su JSON en main.
- Vulcano EAV: conserva horarios, OCR y validaciones originales.
- El flujo pre-EAV antiguo solo muestra un aviso; ya no publica ni escribe.
- Un solo publicador GitHub Pages descarga la punta de main, compara fechas y contenido contra el portal, publica y verifica los tres JSON.
- Los productores solicitan la publicación con workflow_dispatch. Se añade un ciclo de respaldo cada 30 minutos, que evita publicar dos veces una revisión ya visible.
- El manifiesto data/estado_publicacion_pages.json se genera exclusivamente para la publicación y permite diagnosticar las fuentes. Los umbrales de 45 min (SENAPRED) y 270 min (DMC/Vulcano) son propuestas de monitoreo, no SLA oficiales. El indicador gráfico del portal queda fuera de este cambio.
- El monitor SITR, Render, FusionSolar, SolaX, scripts de extracción y diseño del portal no forman parte de este cambio.

## Pruebas antes de publicar
```bash
python -m unittest discover -s tests -p test_publicacion_pages.py -v
bash -n scripts/push_datos_pages.sh
```
Las pruebas de integración con los servicios externos y la publicación real solo se pueden confirmar durante el despliegue controlado.

## Secuencia de activación (no ejecutar sin revisión)
1. Crear una copia/rama de respaldo de la versión actual; revisar cambios en rama de prueba y abrir PR.
2. Confirmar que el repositorio permite que GITHUB_TOKEN solicite workflow_dispatch con actions: write y que Pages utiliza GitHub Actions.
3. Antes del merge, detener temporalmente la programación anterior y dejar terminar/cancelar todas las ejecuciones pendientes de DMC, SENAPRED y Vulcano que publiquen Pages: un runner anterior puede aún publicar una versión antigua.
4. Fusionar la rama revisada y activar sus workflows actualizados. No es necesario modificar datos históricos o servicios Render.
5. Ejecutar GridVision - Actualizar SENAPRED en main. Debe dejar un JSON reciente en main y solicitar el nuevo publicador. Un primer intento del publicador puede bloquearse si SENAPRED aún tiene datos viejos o inferiores a los visibles. Es intencional.
6. Confirmar GridVision - Publicador unico Pages y revisar el manifiesto y los tres JSON públicos; no basta con un estado verde.
7. Ejecutar DMC y Vulcano EAV manualmente de forma separada y confirmar que ninguna fecha de consulta retrocede. Si falla una consulta, debe conservarse el último dato válido.
8. Vigilar al menos dos ciclos de SENAPRED y un ciclo de tres horas.

## Recuperación
No forzar pushes ni volver a publicar un snapshot general de datos viejos. Si el cambio debe revertirse, pausar workflows y revertir únicamente el commit de código/configuración en main conservando todos los commits de datos posteriores. Revisar la causa antes de volver a activar publicación. La rama de respaldo es una referencia, no una instrucción para resetear main.

## Límites operativos
El control previo requiere consultar los tres JSON del portal público. Si el sitio no responde o un JSON no es válido, bloquea el despliegue en vez de asumir su vigencia; investigar y repetir tras recuperar la lectura. El criterio de SENAPRED de rechazar cero registros globales se conserva deliberadamente, aunque cero alertas relevantes sí es válido. Los estados de consulta se calculan respecto a la fecha de publicación; un futuro indicador visual deberá calcular la antigüedad en tiempo real.
