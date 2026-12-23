# Robot de avisos · USO INTERNO

Pedido de local `2026-12-22_1313` (orden del maker). El plan está en hn-cortex `docs/hn-colectores/PLAN-AVISOS-AUTOARREGLO.md`.

El 20/12 llegaron 11 mails de SATCHI y el 21/12, 7, más unos 8 de estaciones, uno por cada evento chico. Ahora hay **un solo resumen por día** y un **mail inmediato sólo con más de 2 h sin dato**. Ese mail sale **después** de que el robot miró el origen y lo nuestro e intentó arreglarlo.

**Decisión del maker del 22/12: los inmediatos están APAGADOS.** Queda un solo aviso por día, el resumen de las 9.
- Sólo `ROBOT_INMEDIATOS=si` los vuelve a prender, también los URGENTE: la cancelación que no se suelta, la verificación fallida y las 3 vueltas sin poder verificar.
- Cada urgencia queda como **evento con fecha** (`urgencias`) hasta que la lleva el resumen de las 9. Una verificación exitosa posterior no la borra; sólo la borra el resumen que salió.
- La memoria guarda hasta 50 urgencias pendientes (`MAX_URGENCIAS`); las de más no se descartan en silencio: el resumen dice cuántas se omitieron.
- Si hubo relanzamiento, el incidente cuenta como «arreglado» sólo con su verificación; una acción secundaria, como el parseo, no alcanza.
- Si un incidente se cierra con una verificación que falló o quedó indeterminada, el motivo queda en el historial y como evento urgente, y el resumen de las 9 lo lista.
- **La regla única del cierre (n3 v8)** tiene tres partes:
  - (a) un relanzamiento nuevo empieza limpio: borra la `urgente` y el `verificado` de antes;
  - (b) al cerrar, si hay un `verificar` pendiente, se verifica **siempre**, sin mirar `urgente`. Si no da ok, se crea el evento con su motivo, y «arreglado» es sólo lo que dio esa verificación;
  - (c) el resumen lista también lo urgente de los incidentes cerrados en 24 h.
- Cada urgencia crea su evento donde nace: verificación fallida, 3 vueltas indeterminadas, cancelación fallida o cierre no verificado.
- La variable va en `evaluar` y en `mandar`.
- Con los inmediatos apagados, el resumen lleva **arriba** lo URGENTE de las últimas 24 h (el asunto empieza con «‼ URGENTE ·»). Después, por incidente, qué hizo el robot, qué NO pudo y si quedó arreglado.
- El aviso del FRENO del robot sigue como siempre.
- Los mails llevan `Date` en RFC 5322, con hora argentina en 24 h y huso numérico (`Tue, 22 Dec 2026 20:26:00 -0300`).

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

## Cadena trabada (fix/robot-trabada, pedido de local 2026-12-22_2038)

**Qué pasó el 22/12.** La corrida de `estaciones-privadas` del 19:01Z llevaba 4,5 h «viva» (`in_progress`), sin rondas desde las 21:11Z y lejos de su timeout (350 min). El robot sólo cortaba una corrida con más de `topeMin` (360 min) en curso: la vio «corriendo» y no la tocó. Local la canceló a mano.

**La señal de vida (v2).** La marca `_rondas/<AAAA-MM-DDTHH>.json` se escribe sólo al **empezar** cada ronda, y una cadena **sana** puede pasar ~120 min sin marca nueva. El 22/12 las rondas tardaban 43-50 min y, cuando llegaban a 50, el lazo se salteaba la hora siguiente (13, 16, 19 y 22Z). Con la marca sola y 70 min, el robot habría cancelado una cadena sana.

Por eso la cadena ahora escribe un **latido**, `estaciones-internas/_rondas/_latido.json` (`estaciones-privadas/latido.mjs`):
- al empezar y al terminar cada ronda;
- en cada pedido de las redes y de WeatherLink, como mucho uno cada 2 min;
- en cada mini-ronda de heladas (cada 10 min), aunque esté fuera de temporada.

En una cadena viva, el latido nunca pasa de ~12 min.

Dos reglas de la revisión n3 de Codex:
- El latido lleva la corrida que lo escribió (`run`, `intento`, de `GITHUB_RUN_ID` y `GITHUB_RUN_ATTEMPT`), y vale **sólo para esa corrida**. Un latido residual de otra corrida no activa los 70 min: se usa la marca, con su umbral largo. La marca de la hora también lleva el `run`.
- La escritura del latido tiene un tope de 10 s (`LATIDO_TOPE_MS`). Una escritura que no termina no frena la ronda. Mientras esa escritura siga en vuelo, no se manda otra: nunca hay dos en vuelo, así que una escritura tardía no puede pisar un latido más nuevo. Si R2 se cuelga para siempre, la ronda, que escribe en el mismo R2, también queda trabada, y que el robot la corte es lo correcto.

La cadena está **trabada** si está `in_progress` hace más del umbral **y** no dio señal de vida en más del umbral:
- **con latido de esa corrida:** la señal es su latido, con `ROBOT_TRABADA_MIN` (70; nunca menos de 65);
- **sin latido propio** (la ronda de antes de este PR, o un latido de otra corrida): la marca sola, con `ROBOT_TRABADA_MARCA_MIN` (135 = 2 rondas + 15 min; nunca menos de 125), que deja pasar la hora salteada.

Sin poder leer R2 no se decide por la vida: queda sólo el `topeMin` de siempre.

**La hora «hecha» (el WeatherLink del 22/12).** La ronda interrumpida dejaba la marca de la hora puesta, y la corrida siguiente no la repetía. Ahora la hora está hecha sólo si la marca tiene el `resumen` del final. Si la marca tiene sólo `empezo`, la ronda se rehace (`rehecha: true` en el resumen).

**Cómo cancela** (`lib/diagnostico.mjs`, `cancelarTrabada`):
1. relee la corrida **por id** y la toca sólo si es de **ese** workflow y sigue viva;
2. freno: no más de `ROBOT_CANCEL_MAX_DIA` (3) cancelaciones por workflow en 24 h, contadas en la memoria (`cancelaciones`). Pasado el tope no cancela y avisa URGENTE;
3. `cancel`; si en `ROBOT_CANCEL_ESPERA_MIN` (3) min no terminó, `force-cancel`, y 2 min más;
4. si ni así terminó, **no relanza** (quedaría en cola detrás de ella) y avisa URGENTE en esa misma vuelta.

Las 7 redes de la ronda comparten la misma lectura de corridas y de marcas: se cancela y se relanza **una** vez.

**Cómo relanza** (`relanzarYVer`). Si ya hay otra corrida viva o en cola del workflow (el cron de respaldo, o el «Relanzar la cadena» que la cancelada larga sola con `always()`), no manda otra: sigue ésa. Si no hay ninguna, manda el `workflow_dispatch`. En los dos casos anota si la que queda **arrancó** (`in_progress`) o quedó **en cola** (`encolada`).

**Cómo verifica** (`verificarArreglo`, en la vuelta siguiente). Se verifica **una sola corrida**: la que se siguió (su id) o, si no hay id, la primera creada después de la decisión. Hace falta:
- que la trabada ya no esté viva;
- que la corrida seguida esté `in_progress` o haya terminado con `success`; una corrida terminada con otra conclusión no verifica nada;
- **el intento seguido:** tiene que ser el mismo que se ve. Un re-run, que es otro intento, no verifica la acción del robot. Sin intento conocido, la verificación queda indeterminada;
- para la ronda, además, una señal de vida (latido o marca) **de esa misma corrida y de ese intento** (`run` y `intento`), **estrictamente posterior** a la decisión. No hay tolerancia hacia atrás, y el latido de otra corrida no la acredita;
- un relanzamiento nuevo borra el «verificado» del anterior, así que no lo acredita;
- sin id seguido (el dispatch todavía no aparecía), la primera corrida creada desde la decisión tiene que estar en el intento 1. Si ya va por otro intento, la verificación queda indeterminada: su re-run no la verifica.

**Cancelar** guarda la corrida y el intento diagnosticados. `cancelarTrabada` relee la corrida (con `run_attempt`) y exige el **mismo intento**. Si es un re-run (otro intento) o no se sabe el intento, no la toca, no relanza y queda como URGENTE para el resumen.
- Si la señal no se puede leer (R2), o la ronda todavía no anota de qué corrida es, la verificación queda **indeterminada**: no cuenta como verificada, el incidente sigue abierto y se reintenta en la vuelta siguiente. A las 3 vueltas seguidas (`MAX_INDETERMINADAS`), avisa.
- Un relanzamiento visto corriendo no es un arreglo por sí solo. Si el dato vuelve antes de verificar, se verifica al cerrar, y sólo cuenta como «arreglado solo» si pasa.
- Si pasa: queda «verificado». Si el dato todavía no llegó a la base (la ronda tarda ~45 min más el parseo), el robot espera **una** vuelta más.
- Si no pasa: **URGENTE**, con el motivo («sigue EN COLA», «la trabada SIGUE VIVA», «no dio señal de vida»). El aviso sale aunque el incidente ya se hubiera avisado, una vez por motivo.
- Un relanzamiento que quedó en cola, o una cancelación sola, **no cuenta** como «arreglado solo» en el resumen.

**Permiso.** `cancel` y `force-cancel` piden el mismo `actions: write` que el workflow instalado ya tiene: no hace falta ningún permiso nuevo. Las tres variables son opcionales. Para cambiarlas desde el repo, el `.yml.txt` las pasa al paso «Evaluar»: hay que reinstalarlo. Sin eso valen los valores por defecto.

**Lo público.** En el registro de Actions salen sólo cantidades y los nombres de las acciones (`cancelar`, `relanzar:en-cola`, `verificar:falló`). El id de la corrida queda en la memoria privada (R2).

## Fuentes que no se pueden rellenar

El granizo (SATCHI da sólo el último scan), WeatherLink, Weathercloud, Mendoza, EEAOC, San Luis y BCP dan sólo la foto del momento. SIGA se puede rellenar en parte: sólo el mismo día UTC. El detalle está en `lib/fuentes.mjs` y en el plan, §3.

## Archivos

- `robot-avisos.mjs`: `evaluar` (lee, diagnostica, arregla y deja el estado) `mandar` (los mails; el estado con lo avisado se guarda **sólo** si salieron) y `cadena` (¿se relanza?, con el freno).
- `lib/memoria.mjs`: la memoria en R2 y en la caché (leer, guardar, la marca del resumen).
- `lib/fuentes.mjs`, `lib/sondas.mjs`, `lib/actions.mjs` (GitHub API: corridas, paso fallido, relanzar, cancelar), `lib/diagnostico.mjs`, `lib/robot.mjs` (la máquina de incidentes y el mail inmediato) y `lib/resumen.mjs`.
- `robot-avisos.workflow.yml.txt`: copiarlo a `.github/workflows/robot-avisos.yml` y **borrar** `granizo-frescura.yml` y `vigia-estaciones.yml`. El token de pc-nanci no tiene `workflow`.
- `sql/robot-avisos_PROPUESTA.sql`: suma `robot_avisos` a la política de `registro_procesos`. **Sin aplicar.**
- Tests:
  - `test/robot.test.mjs`: 37, sin red; lo corre el workflow;
  - `test/trabada.test.mjs`: 37, la cadena trabada (n3 v8: la regla única del cierre, con un test de tabla; n3 v7: cerrar con verificación no ok deja motivo y evento urgente; n3 v6: con relanzamiento cuenta sólo su verificación, tope de urgencias contado; n3 v5: urgencias como eventos, cancelar sólo el mismo intento, sin id el intento 1; n3 v4: el re-run y el verificado anterior; los inmediatos apagados y el resumen con lo URGENTE; n3 de Codex incluido: latido de otra corrida, verificación indeterminada, señal de la misma corrida e intento, sin tolerancia, failure, el caso del 22/12, la cadena sana que se saltea una hora y la trabada de verdad), sin red;
  - `estaciones-privadas/latido.test.mjs`: 7, el latido (con su corrida, su tope de 10 s y nunca dos escrituras en vuelo) y la hora «hecha»;
  - `test/control-negativo.mjs`: 138 mutantes (87 de la cadena trabada y del latido), cada uno tiene que dar rojo.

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
- `VIGIA_ESTACIONES_CLAVE`, la de siempre;
- `ROBOT_TRABADA_MIN` (70), `ROBOT_TRABADA_MARCA_MIN` (135), `ROBOT_CANCEL_ESPERA_MIN` (3), `ROBOT_CANCEL_MAX_DIA` (3): la cadena trabada (ver arriba).

## Observaciones pendientes (revisión n3 de Codex)

- El workflow sigue como `.yml.txt`: hay que instalarlo y borrar `granizo-frescura.yml` y `vigia-estaciones.yml` (lo hace el maker). El archivo de granizo (`granizo-archivo.yml`) sigue independiente.
- El latido viejo se sigue escribiendo como `vigia_estaciones` hasta que `doctor-latido` (hn-agro) mire `robot_avisos`. El registro nuevo depende de aplicar `sql/robot-avisos_PROPUESTA.sql`; un error al insertar no corta la corrida (queda en el log, contado).
- El tope de 2 intentos es **por incidente**; la cadena ahora tiene su propio freno (arriba).
- Si se pierden R2 y la caché a la vez, un incidente abierto puede avisarse de nuevo (lo dice el mail de «estado perdido»).
