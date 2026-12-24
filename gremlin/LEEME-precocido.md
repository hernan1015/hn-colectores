# precocido · las teselas de SATCHI ya reproyectadas, en R2 (r77)

**Para qué:** que la película satelital de SATCHI (GeoColor y GREMLIN β) arranque en 1-2 s. Hoy cada tesela sale del relevo `satelite-slider` de hn-agro, que reproyecta desde SLIDER de a una nativa por vez. El primero que entra espera uno o dos minutos.

**Qué hace:** cada 10 min, por producto, pide `latest_times.json` y, para los tiempos nuevos, las nativas de SLIDER que hacen falta. Con eso reproyecta las teselas de Leaflet **de z3 y z4 de todo el recorte del relevo** (−100° a −20°, 13° N a −60°) y **las de z5 sólo en la caja de la Argentina y sus bordes**: 9 + 25 + 35 = **69 por tiempo y producto** (antes, 106 con las 72 z5 de todo el recorte). Usa la misma cuenta que el relevo: `lib/satelite-slider.copia.mjs` es una copia textual de hn-agro `netlify/functions/lib/satelite-slider.mjs`, y un test controla su sha256.

**El Visible (band_02) ya no se precocina** (r2 · T1, 24/12/2026, pedido de local con el OK del maker, para bajar las operaciones clase A de R2). De noche no muestra nada y a z3-z5 de día se ve como GeoColor. Está en `PRODUCTOS_RETIRADOS`:
- no se le pide nada a SLIDER ni se escribe ninguna tesela nueva (`slider/band_02/{tiempo}/{z}/{x}/{y}.png` deja de existir para los tiempos nuevos);
- **lo que ya había NO SE TOCA** (borrar en R2 necesita el OK del maker): con `DRENAR_RETIRADOS = false`, como viene, ni se lee su índice. Quedan las teselas de los tiempos que estaban en la retención (6 h: unos 36 tiempos, más los que esperaban en `borrar`), a lo sumo ~37 × 106 ≈ 3.900 objetos (≈ 200 MB a ~55 KB por tesela), y `slider/band_02/indice.json` tal cual. El relevo sólo usa los tiempos que SLIDER todavía lista (~17 h): después, va a CIRA en vivo;
- **para limpiarlo, con el OK:** `DRENAR_RETIRADOS = true`. La retención diferida de siempre lo drena sola en ~6 h (más los 5 min de espera): los tiempos pasan a `borrar`, se borran sus teselas (DELETE es gratis; unos 2 PUT de índice por corrida mientras dura) y el índice queda con `retirado: true`, `tiempos: {}` y `borrar: []`, sin reescribirse más. Sin el OK, la retención **no** las saca sola.

**z5 sólo en la caja de la Argentina** (r2 · T2, 24/12/2026, mismo pedido):
- `ARGENTINA`: los extremos de la Argentina **con Malvinas**, sin la Antártida ni las Georgias y Sandwich del Sur. Salen de Georef Argentina (IGN), provincias (hn-agro `tools/datos/georef-provincias-2026-10-07.geojson`): oeste −73,566589 (Santa Cruz), este −53,637383 (Misiones), sur −55,063507 (cabo San Pío, Tierra del Fuego), norte −21,780857 (Jujuy). Malvinas (−61,46 a −57,69; −52,92 a −51,00) queda adentro.
- `BORDE_TESELAS_Z5 = 1`: una tesela z5 (11,25° de longitud) de borde alrededor. La caja queda en las teselas z5 x 8 a 12 e y 16 a 22, o sea de −90° a −33,75° y de 0° a −61,6° (el recorte la corta en −60° y −20°). Son 35 teselas z5.
- Sin el borde serían 15 teselas z5 (x 9 a 11, y 17 a 21); con la caja aproximada del pedido (O −76, E −50, S −56, N −20), 18. Con el contorno real más un anillo de una tesela (en vez de una caja), 30.
- z3 y z4 siguen para todo el recorte. Fuera de la caja, z5 lo arma el relevo en vivo.
- Un tiempo queda `completo` con todas las teselas de adentro de la caja (las de afuera no se cuentan como faltantes: no forman parte del plan).
- El índice lo dice en `z_caja: { "5": { x0: 8, x1: 12, y0: 16, y1: 22 } }` (el campo que lee el relevo de hn-agro, _v1984: índices de tesela z5, bordes incluidos) y, con más detalle, en `caja`: `{ desde_z: 5, "5": { x0: 8, x1: 12, y0: 16, y1: 22 }, argentina, borde_teselas_z5 }` (el formato x0/x1/y0/y1 del relevo).
- **El borrado usa siempre la geometría entera** (las 106), así también se van las z5 de afuera de la caja que escribió la versión anterior. Un DELETE de una clave que no está es gratis.
- **Las cuentas de PUT** (revisión n3-r2-z5-argentina v1 de Codex): en régimen, cada corrida suma un tiempo nuevo y vence otro por producto, así que el índice se escribe **dos veces** por producto (después de las teselas y en la retención). Por corrida y producto: 69 teselas + 2 índices = 71. Por día: 144 × 2 × 71 = **20.448** (antes de T1: 144 × 3 × 108 = 46.656; con T1 sola: 144 × 2 × 108 = 31.104). Por mes: **613.440** en 30 días y **633.888** en 31, sin reintentos. Con los otros depósitos (~193.000 por 30 días): ≈ **806.000** (30 días) y ≈ **833.000** (31 días). Un tiempo incompleto que se rehace, o varios tiempos pendientes, suman índices.

**La medición de las teselas transparentes** (r2 · T3, 24/12/2026; **sólo se mide, todavía se escriben todas**):
- Por tesela: ¿alfa 0 en los 65.536 píxeles? Y aparte: ¿tuvo **todas** sus nativas («ok») o **alguna falla** (una nativa que faltó, un error o un timeout)? Las «con falla» son las que hoy no se escriben (la regla de la _v1829); se cuentan para saber cuántas serían, pero nunca podrían declararse «transparentes».
- Por corrida, en el registro (sólo números): `precocido · transparentes gremlin: z3 a/b ok · c/d con falla · z4 …`, donde a = transparentes con todas sus nativas, b = teselas con todas, c = transparentes con falla y d = teselas con falla.
- En el índice que ya se escribe (sin PUT de más):
  - cada tiempo lleva `tr: { "3": [teselas, con_falla, transparentes_ok, transparentes_con_falla], "4": …, "5": … }`;
  - `transparentes`: el acumulado por **día UTC del tiempo**, `{ "AAAA-MM-DD": { tiempos, z: { "3": [las mismas 4 cuentas] } } }`, de los últimos 14 días. Un tiempo que se rehace (estaba incompleto) descuenta lo que se había contado: no se cuenta dos veces.
- Para la decisión de la tarea 3 (no escribirlas): leer los dos índices unos días, con y sin tormentas, y mirar la columna transparentes_ok contra teselas.

**El contador del mes de clase A** (r2 · T5, 24/12/2026; sin escrituras de más):
- Cada índice que ya se escribe lleva `operaciones`: `{ v, mes (UTC), clase_a, clase_b, desde, ritmo_previo_h, actualizado, aviso_mes, alarma, proyeccion, apagados, nota }`. `clase_a` cuenta **cada intento** de PUT (teselas e índices, con los reintentos; un LIST también contaría) que hizo **este precocido** en el mes, incluido el PUT del mismo índice. `clase_b`, los GET.
- **Reinicios y concurrencia:** al empezar, el acumulado se lee de los índices anteriores y se toma el **mayor** del mes (el último que quedó escrito). El workflow serializa las corridas (`concurrency`), así que no hay dos sumando a la vez. Lo que se pierde: los PUT de una corrida que muere antes de escribir su último índice (lo cubre el margen).
- **Cambio de mes:** el contador arranca de cero y guarda el ritmo del mes anterior (`ritmo_previo_h`), que se usa mientras haya menos de 24 h medidas.
- **La proyección** = acumulado + ritmo por hora × horas que faltan del mes UTC, **más un margen fijo para los otros depósitos**: `MARGEN_OTROS_30D` = 193.000 por 30 días (satchi-mapas ~4,0 k/día, satchi-modelos ~2,4 k/día y el resto < 200/día, del panel de Cloudflare del 24/12), prorrateado al largo del mes. La variable del repo `PRECOCIDO_MARGEN_OTROS_30D` lo cambia. **No es el total real de la cuenta:** es lo que cuenta el precocido más ese margen; el total real está en el panel de Cloudflare.
- **Si pasa de 850.000** (`UMBRAL_CLASE_A`):
  - **un mail de salud por mes**, con el SMTP del vigía (`vigia/lib/correo.mjs`, los secretos `SATCHI_SMTP_*` y `SATCHI_VIGIA_DESTINO`): sólo números. Queda anotado (`aviso_mes`) recién cuando el mail salió; si falla, se reintenta en la corrida siguiente. Si en esa corrida no se escribía ningún índice, se escribe uno para anotarlo (a lo sumo un PUT por mes);
  - se apagan los `TRABAJOS_NO_ESENCIALES`: hoy, `['drenar-retirados']` (el drenado del Visible retirado, que igual viene apagado sin el OK del maker). Ningún esencial puede estar en la lista (el módulo no carga).
- **GREMLIN y GeoColor nunca:** nada de esto los espacia ni los recorta. Siguen cada 10 min, con todas sus teselas.
- En el registro, sólo números: `precocido · clase A del mes 2026-12 (este precocido): N · proyección: P precocido + O margen de otros = T (umbral 850000; base mes) · alarma no` y `precocido · operaciones de la corrida: A clase A, B clase B`.
- **El workflow** (`precocido.workflow.yml.txt`) suma `vigia/lib` al checkout y los secretos del SMTP del vigía (ninguno nuevo). Hasta que se instale, el aviso no sale (el registro dice `error:interno sin-correo` o `sin-smtp`) y se reintenta; el contador anda igual.

**Cita:** «GOES-19 · NOAA · imágenes CIRA/RAMMB SLIDER». En GREMLIN, «GREMLIN (CIRA) · …». Va en cada índice.

## Qué queda en el depósito público (`PRECOCIDO_DEPOSITO`, `satchi-slider` por defecto)

```
slider/{producto}/{tiempo}/{z}/{x}/{y}.png    una tesela de 256 × 256 (RGBA), Cache-Control: public, max-age=86400, immutable
slider/{producto}/indice.json                 { v, producto, z_min, z_max, recorte, caja, ruta, cita, tiempos: { t: { estado, n, faltan, intentos, z, tr } }, borrar, transparentes }
```

## Las reglas

- **Un fallo parcial nunca es una imagen buena** (la regla de la _v1829). Si a un píxel le faltó su nativa, esa tesela **no se escribe**. El tiempo queda `incompleto`, con la cantidad que falta, y se reintenta hasta 4 corridas. La página y el relevo, al no encontrarla, van a CIRA como hoy.
- **El orden:** primero las teselas y después el índice. Al borrar, al revés: primero el índice y después las teselas.
- **Del más nuevo al más viejo**, intercalando productos: la película arranca por el último cuadro.
- **Un producto diurno de noche** (era el caso del visible, hoy retirado): la tesela entera sin sol se escribe transparente, sin pedir nativas.
- **Retención:** `RETENCION_H`, 6 h por defecto (de 1 a 24), medida contra SLIDER, es decir, contra el tiempo más nuevo de `latest_times`, no contra el reloj. Si el reloj y SLIDER difieren en más de 1 h, no se borra nada.
- **El borrado es diferido** (revisión de Codex n3-r77-colector):
  - Un tiempo vencido sale del índice y pasa a `borrar` como `{ t, salio }`.
  - Sus teselas se borran recién en una corrida posterior, a más de 5 min. Así cubre el max-age del índice (30 s), la memoria del relevo (60 s) y un margen.
  - `tiempos` y `borrar` tienen que ser disjuntos, y `borrar` sólo acepta tiempos con forma válida y vencidos según SLIDER.
  - Si el índice no valida, no se borra nada.
  - Las claves salen de la geometría, sin listar. El DELETE de R2 es gratis.
- **La hora en el PNG:** cada tesela lleva un chunk `tEXt` `hn-slider` = `producto/tiempo/z/x/y`. El relevo sirve una tesela del depósito sólo si la etiqueta es exactamente la pedida y el tiempo está en `latest_times`.
- **Cortesía:** UA `hn-colector/1.0`, 1 s entre pedidos y un tope por corrida (`TOPE`, 120 por defecto, de 20 a 400). Un 429 o un 403 cortan la corrida, y también 3 fallas seguidas.
- **Los 5xx y los errores de red de R2 se reintentan** (la primera corrida real cortó con un 500, 18/11):
  - Cada PUT y cada DELETE: hasta 4 intentos, con esperas de 0,5 s, 1,5 s y 4 s (± 25 % de jitter), sin pasarse del presupuesto de la corrida (7 min; el workflow corta a los 9). Con el presupuesto gastado no se empieza otro tiempo.
  - Un 4xx no se reintenta: un 403 o un 400 es configuración y corta la corrida.
  - Si una tesela no quedó después de los reintentos, su tiempo **no se publica** en el índice ni gasta un intento: la próxima corrida lo rehace. La corrida sigue con el tiempo siguiente y termina en rojo (`error:almacen escritura-con-fallas`).
  - Con 20 escrituras fallidas en la corrida, se corta (`error:almacen tope-de-fallas`).
  - El índice se reintenta igual. Si al final no se pudo escribir, en esa corrida no se borra nada.
  - En el registro: `reintento:almacen http 500 (2/4)` y, al final, el total de reintentos y de escrituras fallidas.
- **El registro de Actions es público:** sólo se imprimen cantidades. Un error sale como una categoría fija (`error:almacen`, `error:red` o `error:interno`) y, si lo hay, el código HTTP numérico. Nunca sale el mensaje.

## Probar sin R2 (la llave seca)

```
PRECOCIDO_ON=si PUBLICO_CARPETA=/una/carpeta node gremlin/precocido.mjs            # baja de SLIDER y escribe en la carpeta
PRECOCIDO_ON=si MODO=seco PUBLICO_CARPETA=/una/carpeta node gremlin/precocido.mjs  # sólo cuenta
```

## Tests

```
cd gremlin
node --test test/precocido.test.mjs     # 50 tests, sin red
node test/control-precocido.mjs         # control negativo contado (mutantes), en una carpeta temporal fuera del repo
```

## Para activarlo (lo decide el maker)

1. **El depósito:** crear `satchi-slider` en R2, con lectura pública por dominio propio (con la caché de Cloudflare; `r2.dev` tiene límite de pedidos y no es para producción). Darle permiso de escritura al token de `R2_OPERA_*`.
2. **CORS** en el depósito: `GET` y `HEAD` desde los orígenes de SATCHI. Sin CORS la página igual anda, porque cae al relevo, pero pierde la ventaja.
3. **Los secretos:** **no hay secretos nuevos.** Se usan `R2_OPERA_CUENTA`, `R2_OPERA_ACCESS_KEY_ID` y `R2_OPERA_SECRET_ACCESS_KEY`, que ya están.
4. **El workflow:** copiar `gremlin/precocido.workflow.yml.txt` a `.github/workflows/precocido.yml`. Las variables del repo son `PRECOCIDO_ON=si` y, si se quiere, `PRECOCIDO_RETENCION_H` y `PRECOCIDO_DEPOSITO`. Probar primero a mano en `seco` y después en `real`.
5. **pg_cron**, como la 0159 (con el despachador de la 0148), en una migración nueva:
   ```sql
   insert into public.colector_llaves (etiqueta, activa, nota) values ('precocido', true, 'precocido.yml · modo=real') on conflict (etiqueta) do nothing;
   select cron.schedule('precocido-disparo', '6,16,26,36,46,56 * * * *',
     $cron$select public.gh_colector_disparo('precocido.yml', '{"modo":"real"}'::jsonb, 'precocido')$cron$);
   ```
6. **En hn-agro (Netlify):** `SATCHI_SLIDER_PRECOCIDO_URL` = la URL pública del depósito, sin la barra final. Sin esa variable, el relevo y la página quedan exactamente como antes.
