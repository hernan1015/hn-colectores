# Robot de avisos · USO INTERNO

Pedido de local `2026-12-22_1313` (orden del maker). El plan está en hn-cortex `docs/hn-colectores/PLAN-AVISOS-AUTOARREGLO.md`.

El 20/12 llegaron 11 mails de SATCHI y el 21/12, 7, más unos 8 de estaciones, uno por cada evento chico. Ahora hay **un solo resumen por día** y un **mail inmediato sólo con más de 2 h sin dato**. Ese mail sale **después** de que el robot miró el origen y lo nuestro e intentó arreglarlo.

## Qué reemplaza

| Antes | Ahora |
|---|---|
| `granizo-frescura`: un mail por parado, repite, fallando, parciales, racha de huecos («faltan N barridos») y sin-lectura, más su resumen | Fuente `granizo`: incidente con más de 2 h sin barrido nuevo. Los huecos sueltos van al resumen. |
| `vigia-estaciones`: un mail por sin-dato (6 h), caída, marca, estación callada y sin-lectura, más su resumen | Fuente por red: incidente con más de max(2 h, cadencia + 1 h). La caída y la estación callada van al resumen. El freno lo levanta el robot. |
| — | Fuente `radar`: el colector SINARAME. Su manifiesto en hn-radar contra un pedido HEAD al sitio. |

`opera-frescura` (sus mails son raros) y `vigia-satchi` (avisos de contenido) no se tocan.

## La vuelta (cada 30 min, en Actions)

1. **Lee lo nuestro.** Para la base y R2, con las mismas consultas de `vigia-estaciones/lib/lectura.mjs`. Para el granizo, las releases `granizo-*` (`granizo-archivo/lib/frescura.mjs`). Para el radar, `manifiesto.txt` de `dia-<ayer>` y `dia-<hoy>`. En una vuelta sana no sale **ningún** pedido afuera.
2. **Hueco → diagnóstico** (`lib/diagnostico.mjs`):
   - **Origen** (`lib/sondas.mjs`). Hace 1 o 2 pedidos con el UA y las URL de la ronda y lee la respuesta con el **mismo parser** del parseo. Ante 403, 429 o 5xx no reintenta.
     - Si el origen no tiene un dato más nuevo que el nuestro, o no contesta, la causa es **origen**: no se relanza nada.
   - **Lo nuestro.** Mira, en este orden:
     - las corridas del workflow: si falló, en qué paso; si quedó trabada más allá de su tope;
     - el `RADAR_TOKEN`;
     - el último archivo en R2 contra la base;
     - el freno `_cortes.json`.
3. **Arreglo** (con un tope de 2 intentos por incidente):
   - cancela la vuelta trabada y relanza la Action;
   - levanta el freno si el origen ya contesta;
   - relanza el parseo si R2 está al día y la base no;
   - pide el relleno del METAR (`modo=relleno`).
4. **El mail.**
   - Si arregló algo, **espera una vuelta**: si el dato volvió, no hay mail y queda «arreglado solo» en el resumen.
   - Si no volvió, o si no había nada que arreglar, manda **un mail por incidente** con:
     - qué hay que hacer, en una línea;
     - qué encontró;
     - qué hizo;
     - si se puede rellenar.
   - No se repite. Cuando vuelve el dato, llega **«resuelto»**.
   - Si el robot no puede leer algo, avisa recién en la 2.ª vuelta seguida.
5. **El registro.** Una fila por vuelta en `registro_procesos` (`robot_avisos`), con los eventos: incidente, causa, acción y resultado. El estado queda en la caché de Actions.
6. **El resumen** sale de 09 a 12 ART, una vez por día. Lleva:
   - granizo de ayer, N de 144, y cuáles faltaron;
   - radar de ayer, imágenes por radar;
   - por red, cuántas estaciones reportaron contra las habituales, más las calladas con id;
   - «N cortes · X arreglados solos · Y de origen · Z abiertos».

**Qué NO dispara mail:** una estación sola callada (la Davis), una caída de estaciones, los huecos sueltos del granizo y un incidente que el robot arregló solo. Todo eso va al resumen.

## Fuentes que no se pueden rellenar

El granizo (SATCHI da sólo el último scan), WeatherLink, Weathercloud, Mendoza, EEAOC, San Luis y BCP dan sólo la foto del momento. SIGA se puede rellenar en parte: sólo el mismo día UTC. El detalle está en `lib/fuentes.mjs` y en el plan, §3.

## Archivos

- `robot-avisos.mjs`: `evaluar` (lee, diagnostica, arregla y deja el estado) y `mandar` (los mails; el estado con lo avisado se guarda **sólo** si salieron).
- `lib/fuentes.mjs`, `lib/sondas.mjs`, `lib/actions.mjs` (GitHub API: corridas, paso fallido, relanzar, cancelar), `lib/diagnostico.mjs`, `lib/robot.mjs` (la máquina de incidentes y el mail inmediato) y `lib/resumen.mjs`.
- `robot-avisos.workflow.yml.txt`: copiarlo a `.github/workflows/robot-avisos.yml` y **borrar** `granizo-frescura.yml` y `vigia-estaciones.yml`. El token de pc-nanci no tiene `workflow`.
- `sql/robot-avisos_PROPUESTA.sql`: suma `robot_avisos` a la política de `registro_procesos`. **Sin aplicar.**
- Tests:
  - `test/robot.test.mjs`: 21, sin red; lo corre el workflow;
  - `test/control-negativo.mjs`: 27 mutantes, cada uno tiene que dar rojo.

## Secretos y variables

No hay secretos nuevos. Usa:
- los `SATCHI_SMTP_*` y `SATCHI_VIGIA_DESTINO`;
- `SIPAN_PG_URL`;
- los `R2_*`;
- `RADAR_TOKEN`;
- el `GITHUB_TOKEN` de la corrida.

Variables:
- `ROBOT_AVISOS_ON = no` lo apaga;
- `ROBOT_ORIGEN_AL_RESUMEN = si` hace que los incidentes de origen no manden mail;
- `VIGIA_ESTACIONES_CLAVE`, la de siempre.
