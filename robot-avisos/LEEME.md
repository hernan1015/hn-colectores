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
     - Si el origen **contestó** y no tiene un dato más nuevo que el nuestro, la causa es **origen** (confirmado): no se relanza nada.
     - Si la sonda **no pudo consultar** la fuente (403, 429, 5xx, tiempo, red), eso **no** confirma el origen: el mail dice «no se pudo consultar la fuente» y se sigue con lo nuestro (Actions, R2, freno, vuelta trabada). Si no aparece nada nuestro, la causa queda «desconocida», nunca «origen». Con 403 o 429 (la fuente nos frena) no se relanza el colector, para no insistir.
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
5. **El registro.** Una fila por vuelta en `registro_procesos` (`robot_avisos`), con los eventos: incidente, causa, acción y resultado.
6. **El resumen** sale de 09 a 12 ART, una vez por día. Lleva:
   - granizo de ayer, N de 144, y cuáles faltaron;
   - radar de ayer, imágenes por radar;
   - por red, cuántas estaciones reportaron contra las habituales, más las calladas con id;
   - «N cortes · X arreglados solos · Y de origen · Z abiertos».

**`ROBOT_ORIGEN_AL_RESUMEN=si`** manda al resumen **sólo** los incidentes de origen **confirmado** (la fuente contestó y no tiene dato nuevo). Con la sonda caída el aviso sale igual.

## La memoria (revisión n3 de Codex)

- **Dónde vive.** La principal es `robot-avisos/estado.json` en R2, en el depósito **privado** de la ronda (`R2_BUCKET`, el de los crudos de estaciones), con los mismos `R2_*` que el robot ya usaba para las marcas: ningún secreto nuevo. La copia es la caché de Actions, **cifrada**. Se usa la **más nueva** (campo `guardado`), así una escritura fallida en una la cubre la otra.
  - **La caché va cifrada (revisión n3 v2 de Codex).** hn-colectores es público y un PR desde un fork puede restaurar las cachés de la rama base: la copia en claro dejaba leer los ids de las estaciones clave. Ahora va `.robot-avisos-estado/estado.cifrado`, con AES-256-GCM. La clave se deriva con HKDF, y una etiqueta propia, de `R2_SECRET_ACCESS_KEY`, que ya está en la corrida y que un fork no ve: **ningún secreto nuevo**. GCM autentica, así que una copia tocada, plantada en claro o cifrada con otra clave no se lee y cuenta como «no hay caché». Sin la clave no se escribe ni se lee caché.
  - **Por qué no se sacó la caché.** Es la que cubre una caída de R2: sin ella, con R2 caído, cada vuelta volvería a mandar «estado perdido» y no podría anotar el freno de la cadena. Guardar sólo lo no sensible no alcanzaba, porque lo que hace falta recuperar son justamente los incidentes, que tienen los ids en la clave.
  - Si se rota `R2_SECRET_ACCESS_KEY`, la caché vieja deja de leerse: se usa R2, sin más.
  - Se descartó una rama `estado-robot`: hn-colectores es público y el estado lleva ids de estaciones clave.
  - No toca la base: la memoria no está en Supabase.
- **Qué guarda.** Los incidentes abiertos con sus intentos de arreglo (el tope de 2 sobrevive), lo avisado, los «resuelto» **pendientes de aviso**, el historial de 3 días y los resúmenes mandados. Aparte, una marca por día `robot-avisos/resumen/<día>.json`: si se pierde el estado, el resumen del día no se repite.
- **Cada mail se confirma al salir.** `mandar` aplica el efecto de cada mail (avisado, «resuelto» entregado, resumen del día) y guarda la memoria **después** de que ese mail salió. Si falla uno, su efecto no se aplica y se reintenta en la vuelta siguiente; el que ya salió no se repite. Un incidente avisado que se cierra queda como «resuelto pendiente» hasta que el «resuelto» sale de verdad.
- **Si se pierde.**
  - Sin la caché, pero con R2: no pasa nada (no se repiten ni el mail ni los arreglos).
  - Sin R2 y sin la caché: la primera vuelta lo dice en un mail **único**, «estado perdido, reconstruyo», y sigue. Los incidentes abiertos se evalúan de nuevo: puede repetirse un aviso ya mandado; el resumen del día no se repite si está la marca.
  - R2 **ilegible** (error, no «falta») y sin caché: lo mismo, y además esa vuelta **no arregla nada**, porque no se sabe cuántos intentos van.

## La cadena

Cada corrida real se relanza al terminar (`always()`).

**Freno** (revisión n3 v2 de Codex). Con 4 corridas seguidas en rojo (`FRENO_CADENA`), se manda **un** mail («el robot de avisos se frenó»). La cadena deja de relanzarse **sólo si ese mail salió**:
- Si el mail falla, la cadena **sigue** relanzándose y queda `freno: { pendiente }` en la memoria. Cada corrida roja siguiente reintenta el aviso. Así no puede quedar sin vigilar y sin avisar.
- Cuando el aviso sale, queda `freno: { avisado }` y recién ahí `relanzar=no`. Las corridas rojas siguientes no lo repiten.
- Una corrida verde borra el freno y la cadena sigue; el próximo freno vuelve a avisar.
- Si no se pueden leer las corridas anteriores, no se frena.
- Si el SMTP queda caído para siempre y el robot sigue en rojo, la cadena no se frena: gasta minutos (~30 por corrida, casi todo espera), pero no deja de vigilar en silencio.

**Respaldo por `schedule`.** El cron ya pide cada 30 min (`26,56`), que es lo más frecuente que tiene sentido. El límite es GitHub, que en este repo lanza los `schedule` pocas veces por día. Con la cadena frenada no se gastan minutos salvo en esas corridas, y el freno se confirma sólo con aviso, así que alguien ya está enterado. Subir la frecuencia no cambia nada: no lo controlamos.

**Carreras.** Las corridas reales comparten grupo de concurrencia y se serializan. La corrida seca no guarda. La escritura del estado en R2 **no** es condicional (sin `If-Match`): el firmado común (`sipan-alto-valle/lib/almacen.mjs`) sólo soporta `If-None-Match: *` y no devuelve el ETag al leer. Dos escritores fuera de ese grupo (p. ej., alguien que corre `evaluar` a mano con las llaves reales) se pueden pisar; gana el último. Queda anotado; si hace falta, se suma `If-Match` al almacén común.

**Qué NO dispara mail:** una estación sola callada (la Davis), una caída de estaciones, los huecos sueltos del granizo y un incidente que el robot arregló solo. Todo eso va al resumen.

## Fuentes que no se pueden rellenar

El granizo (SATCHI da sólo el último scan), WeatherLink, Weathercloud, Mendoza, EEAOC, San Luis y BCP dan sólo la foto del momento. SIGA se puede rellenar en parte: sólo el mismo día UTC. El detalle está en `lib/fuentes.mjs` y en el plan, §3.

## Archivos

- `robot-avisos.mjs`: `evaluar` (lee, diagnostica, arregla y deja el estado) `mandar` (los mails; el estado con lo avisado se guarda **sólo** si salieron) y `cadena` (¿se relanza?, con el freno).
- `lib/memoria.mjs`: la memoria en R2 y en la caché (leer, guardar, la marca del resumen).
- `lib/fuentes.mjs`, `lib/sondas.mjs`, `lib/actions.mjs` (GitHub API: corridas, paso fallido, relanzar, cancelar), `lib/diagnostico.mjs`, `lib/robot.mjs` (la máquina de incidentes y el mail inmediato) y `lib/resumen.mjs`.
- `robot-avisos.workflow.yml.txt`: copiarlo a `.github/workflows/robot-avisos.yml` y **borrar** `granizo-frescura.yml` y `vigia-estaciones.yml`. El token de pc-nanci no tiene `workflow`.
- `sql/robot-avisos_PROPUESTA.sql`: suma `robot_avisos` a la política de `registro_procesos`. **Sin aplicar.**
- Tests:
  - `test/robot.test.mjs`: 36, sin red; lo corre el workflow;
  - `test/control-negativo.mjs`: 51 mutantes, cada uno tiene que dar rojo.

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

## Observaciones pendientes (revisión n3 de Codex)

- El workflow sigue como `.yml.txt`: hay que instalarlo y borrar `granizo-frescura.yml` y `vigia-estaciones.yml` (lo hace el maker). El archivo de granizo (`granizo-archivo.yml`) sigue independiente.
- El latido viejo se sigue escribiendo como `vigia_estaciones` hasta que `doctor-latido` (hn-agro) mire `robot_avisos`. El registro nuevo depende de aplicar `sql/robot-avisos_PROPUESTA.sql`; un error al insertar no corta la corrida (queda en el log, contado).
- El tope de 2 intentos es **por incidente**; la cadena ahora tiene su propio freno (arriba).
- Si se pierden R2 y la caché a la vez, un incidente abierto puede avisarse de nuevo (lo dice el mail de «estado perdido»).

## Torres de flujo (rama `feat/avisos-torre`)

Con `TORRES_ON=si`, cada vuelta corre además la ronda de `torre-vivo/robot-torres.mjs`. La ronda lee el depósito privado de torres (`TORRES_R2_*`, `TORRES_CONFIG`) y entrega **incidentes externos ya diagnosticados**:
- las **urgentes** mandan un mail una sola vez y «resuelto» al cerrar;
- las de **visita** y **comunicación** van sólo al resumen, en la sección «TORRES DE FLUJO»;
- lo **no evaluado** queda como estaba.

Una torre callada más de 2 h entra por esta puerta. El registro público cuenta las claves `torre:<código>×n`, sin ids. Si la ronda falla, la vuelta sigue sin ella y conserva la memoria de las torres. Tests: `robot-avisos/test/torres.test.mjs`.

Revisión n3 de Codex (#38):
- **`registro_procesos` no recibe ids** de torres ni de estaciones: cada clave `torre:<id>:…` y `estacion:<red>:<id>` va con un **alias** de 12 hex, HMAC-SHA256 con una clave derivada de `R2_SECRET_ACCESS_KEY` (estable entre vueltas, no reversible sin el secreto). Sin secreto, el id va tapado (`*`).
- **Si la ronda de torres no corre** (`TORRES_ON` apagado, faltan `TORRES_R2_*`, error), el resumen lo dice: «TORRES DE FLUJO: no evaluadas (motivo)», y el registro lleva `torres: "no evaluadas: …"`. Los incidentes abiertos de las torres quedan como estaban.
- **«La torre habló»** sólo con mediciones válidas, y **«datos buenos ayer»** sólo si el día es ayer (si no, la fecha real o «ayer: sin datos»): eso vive en `torre-vivo/robot-torres.mjs` (tests en `torre-vivo/test/revision-n3.test.mjs`).
- **Torre callada** (segunda vuelta de la revisión): sus fallas físicas quedan «no evaluadas» y el resumen dice «CALLADA · no se pudieron evaluar sus fallas físicas», nunca «sin urgencias» (test `#38-2 v2` en `robot-avisos/test/torres.test.mjs`).
- **Lo no evaluado, todo** (tercera vuelta): también lo que no se evaluó por datos insuficientes, sin base o sin datos externos va al resumen con su motivo; con alguna física sin evaluar, la torre nunca sale «sin urgencias» (test `#38 v3`).
- **Cobertura válida** (cuarta vuelta): una urgencia física se da por evaluada —y se puede resolver— sólo con el mínimo de mediciones válidas de cada columna (tabla `COBERTURA` de `torre-vivo/lib/fallas.mjs`); con una sola válida queda abierta y «sin evaluar» (test `#38 v4`).
- **Escalamientos** (quinta vuelta, invariante I1): cuando una falla de visita escala a urgente, la de visita no se da por resuelta si sigue presente (test `#38 v5`); las propiedades de `torre-vivo/test/propiedades-fallas.test.mjs` lo comprueban al azar.
- **Recuperación** (sexta vuelta): la batería urgente no se da por resuelta con una carga transitoria si la tensión no
  se recupera; cierre-cae no se resuelve si el último día completo fue lluvioso (queda «no evaluada»); y el paso de
  «pérdida de datos» a «callada» (o al revés) no resuelve el estado anterior (tests «#38 v6»).
- **Cierre sólo con recuperación** (séptima vuelta): un incidente de torre se resuelve sólo si da verdadero su predicado
  explícito de recuperación (tabla `RECUPERACION` de torre-vivo); «no se detecta» no alcanza. Una batería estabilizada baja
  no se resuelve. La ronda de torres recibe como abiertos los incidentes de torre que el robot tiene abiertos
  (`memoriaDeTorres`), aunque su propia memoria se haya perdido (tests «#38 v7»).
- El workflow instalado en main (`.github/workflows/robot-avisos.yml`) todavía no tiene las variables `TORRES_*`: hay que pasarle lo de `robot-avisos.workflow.yml.txt` (el token de pc-nanci no tiene permiso `workflow`).
