# precocido · las teselas de SATCHI ya reproyectadas, en R2 (r77)

**Para qué:** que la película satelital de SATCHI (GeoColor y GREMLIN β) arranque en 1-2 s. Hoy cada tesela sale del relevo `satelite-slider` de hn-agro, que reproyecta desde SLIDER de a una nativa por vez. El primero que entra espera uno o dos minutos.

**Qué hace:** cada 10 min, por producto, pide `latest_times.json` y, para los tiempos nuevos, las nativas de SLIDER que hacen falta. Con eso reproyecta **todas las teselas de Leaflet de z3 a z5 del recorte del relevo** (−100° a −20°, 13° N a −60°): 106 por tiempo y producto. Usa la misma cuenta que el relevo: `lib/satelite-slider.copia.mjs` es una copia textual de hn-agro `netlify/functions/lib/satelite-slider.mjs`, y un test controla su sha256.

**El Visible (band_02) ya no se precocina** (r2 · T1, 24/12/2026, pedido de local con el OK del maker, para bajar las operaciones clase A de R2). De noche no muestra nada y a z3-z5 de día se ve como GeoColor. Está en `PRODUCTOS_RETIRADOS`:
- no se le pide nada a SLIDER ni se escribe ninguna tesela nueva (`slider/band_02/{tiempo}/{z}/{x}/{y}.png` deja de existir para los tiempos nuevos);
- **lo que ya había NO SE TOCA** (borrar en R2 necesita el OK del maker): con `DRENAR_RETIRADOS = false`, como viene, ni se lee su índice. Quedan las teselas de los tiempos que estaban en la retención (6 h: unos 36 tiempos, más los que esperaban en `borrar`), a lo sumo ~37 × 106 ≈ 3.900 objetos (≈ 200 MB a ~55 KB por tesela), y `slider/band_02/indice.json` tal cual. El relevo sólo usa los tiempos que SLIDER todavía lista (~17 h): después, va a CIRA en vivo;
- **para limpiarlo, con el OK:** `DRENAR_RETIRADOS = true`. La retención diferida de siempre lo drena sola en ~6 h (más los 5 min de espera): los tiempos pasan a `borrar`, se borran sus teselas (DELETE es gratis; unos 2 PUT de índice por corrida mientras dura) y el índice queda con `retirado: true`, `tiempos: {}` y `borrar: []`, sin reescribirse más. Sin el OK, la retención **no** las saca sola.

**Cita:** «GOES-19 · NOAA · imágenes CIRA/RAMMB SLIDER». En GREMLIN, «GREMLIN (CIRA) · …». Va en cada índice.

## Qué queda en el depósito público (`PRECOCIDO_DEPOSITO`, `satchi-slider` por defecto)

```
slider/{producto}/{tiempo}/{z}/{x}/{y}.png    una tesela de 256 × 256 (RGBA), Cache-Control: public, max-age=86400, immutable
slider/{producto}/indice.json                 { v, producto, z_min, z_max, recorte, ruta, cita, tiempos: { t: { estado, n, faltan, intentos } }, borrar }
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
node --test test/precocido.test.mjs     # 34 tests, sin red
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
