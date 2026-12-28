# Historial de alertas SENAPRED — GridVision
Se accede desde Portal Pecket Energy > Historial SENAPRED. La pantalla abre la última semana ISO cerrada (lunes a domingo en America/Santiago), con filtros por período e instalación y exportación Excel real.

## Fuente y cobertura
- El JSON de alertas vigentes **no se altera**. El nuevo workflow `senapred-historial.yml` recoge cada tres horas las copias guardadas en Git. La primera ejecución reconstruye todos los commits disponibles de `data/alertas_senapred.json`; luego procesa desde el último commit analizado. No consulta un nuevo proveedor.
- La semilla inicial incluye una copia de cada día del 21 al 28 de diciembre de 2026; se sustituye en el primer rebuild, no se suma.
- Solo se cuentan alertas activas observadas con cobertura sobre las cuatro instalaciones; no se supone que una alerta que desaparece haya sido cancelada. Las copias con formato inválido se omiten y la pantalla lo advierte. Consultas, días y brechas se exponen para que un cero no se lea como certeza de ausencia de alertas.
- PECN/PEVP: Punta Arenas, provincia de Magallanes, región de Magallanes. Capullo/Pulelfu: Puyehue, provincia de Osorno, región de Los Lagos. Priorizar alcance comunal/provincial indicado en el título/metadatos; no ampliar una alerta de otra comuna a toda la región. Cuando no se determina el territorio se excluye de forma conservadora.
- Una alerta se agrupa por enlace oficial y, para un monitoreo/modificación con otro enlace, por inicio explícito, región, riesgo y cobertura coincidentes con un solo episodio. Dos declaraciones independientes no se fusionan. Es una deduplicación conservadora, no un identificador oficial perfecto.
- Cada evento se contabiliza una vez por instalación y se usa el máximo nivel del período. El total general deduplica alertas compartidas. Publicaciones, modificaciones y cancelaciones explícitas son métricas secundarias de los episodios observados durante el período, no eventos adicionales.
- El registro histórico es una reconstrucción de observaciones, no un inventario oficial exhaustivo: versiones que nunca llegaron a las copias, errores de clasificación o intervalos de indisponibilidad pueden limitarlo.
- Las evaluaciones de impacto operacional son locales al navegador y se exportan a Excel. Nunca se publican en el repositorio público ni se comparten entre equipos; no introducir información reservada en este repositorio.

## Pruebas
```
python -m unittest discover -s tests -p test_historial_senapred.py -v
node --test tests/test_historial_senapred.js
```
El flujo existente de publicación de Pages sigue siendo el único publicador. No requiere un servidor adicional.
