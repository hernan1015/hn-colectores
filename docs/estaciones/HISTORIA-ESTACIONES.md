# La historia de las estaciones, usable · Frente A · 22/12/2026

pc-nanci, a pedido del maker vía local (canal `2026-12-22_0318_local-a-pc-nanci_mapa-estaciones-historia.md`). Directiva 138b: «armamos NUESTRA historia desde ya».
Rama `feat/historia-estaciones` de **hn-colectores**. **Desde pc-nanci no se tocó la base ni R2, no se disparó ninguna Action y no se publicó nada.**
La causa del corte del 28-30/11 en R2 la investiga otro agente (cambio de reparto del 22/12): no está en este documento.

## 0. Para el Frente B (el mapa y la telemetría): cómo se lee el diario

Una fila por **(red, estacion_id, fecha)** en `public.estaciones_obs`. `fecha` es el **día local argentino**. Se lee **sólo desde el servidor**, con el pool (`netlify/functions/_lib/db`) y la puerta de maker. La tabla tiene RLS activa sin políticas para anon/authenticated (0110), así que el navegador no la ve.

```sql
-- la serie diaria de UNA estación (las filas del diario de hn-colectores: origen = 'r2_rondas_v1')
select fecha, hueco,
       tmin_c, tmax_c, temp_media_c, muestreo_min, registros_validos, registros_esperados, horas_validas, lecturas_n,
       lluvia_mm, lluvia_origen, lluvia_completa, hora_corte,
       hum_media_pct, hum_min_pct, hum_max_pct, viento_medio_ms, racha_max_ms, rad_mj_m2, rad_registros,
       tmin_noche_c, tmin_noche_en, noche_registros, noche_esperados, origen
  from public.estaciones_obs
 where red = $1 and estacion_id = $2 and fecha between $3::date and $4::date
 order by fecha;
```

- **`hueco = true`**: ese día no hubo ninguna lectura válida. **Todo va en NULL** (lo exige un CHECK). En el gráfico se dibuja como hueco: **no se une la línea ni se interpola**.
  - Sólo hay filas `hueco` entre el primer y el último día con dato de la estación.
  - Antes de que la estación empiece y después de que se calle, **no hay fila**: ausencia de fila = sin dato.
- **Día incompleto:** `registros_validos < registros_esperados`. Sugerencia para pantalla: con menos de 80 %, marcar tmin/tmax como «incompleto». La mínima real puede estar en las horas que faltan.
- **tmin/tmax son MUESTREADAS:** salen de lecturas cada `muestreo_min` (60 = una por hora). No son los extremos de la consola. La mínima verdadera puede ser más baja. Rotular «mín. muestreada (cada 60 min)».
- **`lluvia_completa = false`** quiere decir que la lluvia es un **piso**: faltó parte del día.
- **`hora_corte = '09:00'`** (sólo el INA): la lluvia es la de 9 a 9. El día D va de D 09:00 a D+1 09:00, igual que el SNIH. Las temperaturas de esa fila siguen siendo de 00 a 24.
- Lo que la red no da es **NULL, nunca 0**. Por ejemplo, el viento de SIGA o la radiación de WeatherLink.
- **Uso interno:** las WeatherLink (`WEATHERLINK_PUB`) no van a pantallas de productores. En la telemetría del maker, sí.
- **Lo horario** está en `estaciones_lecturas`, que guarda los últimos 10 días. Lo anterior sólo está en R2: son los crudos de las rondas, `estaciones-internas/<fuente>/<día>/<HHMM>.json(l)`, que Netlify hoy no puede leer (ver §5).

**Sin la 0178 aplicada no hay ninguna de las columnas nuevas.** El Frente B tiene que tolerar que no existan: si la consulta da `42703`, mostrar «la historia diaria todavía no está».

## 1. ¿Alcanza `estaciones_obs`? Sí, con 10 columnas más (0178)

`estaciones_obs` (0110 + 0147) ya tenía casi todo lo que pide la 138b:
- la clave `(red, estacion_id, fecha)` con `fecha` = día local;
- `tmin_c`, `tmax_c`, `muestreo_min`, `registros_validos`, `registros_esperados`, `horas_validas`, `hora_corte`;
- `lluvia_mm` con su `lluvia_origen`;
- `rad_mj_m2` / `rad_registros`;
- la noche: `tmin_noche_c`, `tmin_noche_en`, `noche_registros`, `noche_esperados`.

Le faltaba:

| columna nueva | para qué |
|---|---|
| `hueco boolean not null default false` | el día sin dato, marcado (y un CHECK: si es hueco, todo NULL) |
| `origen text` | quién armó la fila (`r2_rondas_v1`); NULL = SNIH y SIPAN. El diario **nunca pisa** otro origen |
| `lecturas_n smallint` | para no pisar un día más completo con uno menos completo |
| `temp_media_c` | la media de las casillas |
| `hum_media_pct`, `hum_min_pct`, `hum_max_pct` | HR |
| `viento_medio_ms`, `racha_max_ms` | viento |
| `lluvia_completa boolean` | la lluvia cubre el día o es un piso |

Además:
- `lluvia_origen` suma `'total_diario_fuente'`, que es el 9 a 9 del INA.
- **El problema real de la 138b:** la política del rol `colector_estaciones` sobre `estaciones_obs` (0147b) sólo dejaba escribir **INTA_SIPAN_AV y WEATHERLINK_PUB**, y nadie escribía el diario de WeatherLink. La 0161 amplió las redes en `estaciones` y `estaciones_lecturas`, pero **no en `estaciones_obs`**. Por eso hay 0 filas de las redes de estaciones-privadas.
- La 0178 une la lista con las 9 redes del parseo y agrega el proceso `estaciones_diario`.

**El SQL:** `estaciones-parseo/esquema/0178_estaciones_diario_PROPUESTA.sql` (hn-colectores, rama `feat/historia-estaciones`).
- Lo corre el maker, ENTERO, en el editor SQL, como postgres.
- Es un bloque `BEGIN … COMMIT`.
- **Chequeos que abortan:**
  - antes: el rol, las tablas, las columnas de la 0147, la política de la 0147b y el CHECK de `lluvia_origen`;
  - después: el conteo por red antes/después, con filas, con lluvia y con tmin, que tiene que ser igual; las 10 columnas; la política con las redes nuevas y las de antes; el proceso; que anon/authenticated sigan sin leer; que el rol siga sin DELETE.
- **El conteo** sale a la vista dos veces: `momento = antes` y `momento = despues`.
- Es **aditiva** y se puede correr dos veces.
- El número: la 0177 la tiene `nube/snih-nea`. Cuando se aplique, local la copia a `hn-agro/migrations/0178_…`.

## 2. La cuenta del día (`estaciones-parseo/lib/diario.mjs`, función pura)

- **Día local** argentino (UTC−3 fija). Nunca el día UTC.
- **Muestreo:**
  - instantáneas → `muestreo_min = 60`, el paso de la ronda. Las mini-rondas de heladas (10 min, de mayo a septiembre, 0-9 h) suman lecturas, pero no cambian el paso declarado;
  - registros de consola (Entre Ríos, la serie de 10 min del SIGA) → la mediana entre registros, llevada a la grilla.
- **Válidos/esperados:** se cuentan casillas de `muestreo_min` con temperatura válida, con tope en las esperadas (1440/paso). Una lectura con la temperatura en NULL (imposible o faltante) **no cuenta**.
- **Hueco:** un día sin ninguna lectura válida es hueco, todo NULL, **nunca rellenado**.
- **Lluvia:**
  1. `acumulado_consola`: el **mayor** del día, no la suma. Está completa si hubo una lectura en la última hora;
  2. `suma_registros`: los registros cuyos períodos caen enteros en el día y no se pisan. Está completa con ≥ 95 %;
  3. `total_diario_fuente`: el INA, de 9 a 9.

  Sin ninguna de las tres → NULL.
- **Radiación** en MJ/m² sólo con ≥ 90 % de las casillas.
- **La noche:** (D−1 18:00, D 09:00].

**Tests:** `estaciones-parseo/test/diario.test.mjs`, **19/19** con PGlite. Cubren:
- la cuenta pura;
- el job de punta a punta como el rol con la 0178;
- la idempotencia: la 2.ª corrida no escribe;
- que un relleno con menos crudo no pise;
- que no pise otro origen;
- el **control negativo** sin la 0178: no escribe nada y el rol no podría;
- los CHECK;
- lo estático del workflow y del enganche.

**Mutantes:** `estaciones-parseo/test/mutantes-diario.mjs`, **22/22 muertos**. Entre ellos:
- **rellenar un hueco** con el día anterior;
- **usar el día UTC** en vez del local (tres variantes);
- **contar inválidos** como registros válidos;
- válidos = lecturas en vez de casillas;
- sumar el acumulado;
- registros que se pisan;
- el 9 a 9 del INA;
- radiación con < 90 %;
- huecos fuera del tramo;
- un hueco que pisa un dato;
- pisar otro origen;
- escribir sin la 0178;
- leer Weathercloud;
- el CHECK del hueco;
- la política sin las redes;
- el diario sin llave de apagado.

La primera pasada dejó vivo el CHECK del hueco; se cerró con un test más.

Los tests del parseo que ya estaban siguen verdes, corridos de a uno: estatico 7/7 (+1 salteado, sin HN_AGRO_RAIZ), guardado-pglite 8/8 y sin-datos-reales 2/2 (+1 salteado).

## 3. El armado diario, dentro del colector (no desde una PC)

- `estaciones-parseo/diario.mjs` arma los días desde R2 con **el mismo parseo** que `parsear.mjs` (`fuentes/*.mjs` + `lib/calidad.mjs`) y hace el upsert.
- **El enganche** no toca ningún workflow:
  - `parsear.mjs` ya corre después de **cada ronda horaria** de `colector-estaciones-privadas`;
  - ahora, a las **04, 12 y 20 h ARG**, después del parseo, arma los **3 días completos que terminan ayer**;
  - son tres oportunidades por día: si una ronda se cae, la siguiente lo hace;
  - es idempotente, y cubre lecturas que llegan tarde, como los registros de Entre Ríos o el 9 a 9 del INA.
- **Cuándo no corre:**
  - en seco;
  - con `--fuentes` (la mini-ronda de heladas);
  - con `--ahora` del pasado;
  - con la variable de entorno `ESTACIONES_DIARIO=no`.
- **Un diario que falla no cambia** el resultado del parseo.
- **Sin la 0178 sale** con `diario: esquema_0178_sin_aplicar` y no escribe nada. O sea: **se prende solo cuando el maker corre el SQL**.
- **Weathercloud no se lee** (formato sin verificar, no se guarda).

### Qué da cada red (lo que sale del parseo de hoy)

| red (`red`) | temp | HR | viento / racha | lluvia del día | radiación | muestreo |
|---|---|---|---|---|---|---|
| WeatherLink (`WEATHERLINK_PUB`) | sí | sí | sí / sí | `acumulado_consola` | no | 60 |
| SIGA (`SIGA_RT`) | sí | sí | no | no (la precipitación va a crudo) | no | 60 (10 cuando venga la serie de 10 min) |
| EEAOC (`EEAOC`) | sí | sí | no (unidad sin confirmar) | `acumulado_consola` (`RR_dia`; corte no publicado) | no | 60 |
| Mendoza (`DACC_MZA`) | sí | sí | no (sólo dirección) | no (período desconocido) | no | 60 |
| San Luis (`REM_SL`) | sí | no | no | no (período desconocido) | no | 60 |
| BCP (`BCP_RT`) | sí | no | sí / sí | `acumulado_consola` | sí (W/m²) | 60 |
| Entre Ríos (`ER_HIDRAULICA`) | sí | sí | no | `suma_registros` | no | el de la consola (mediana) |
| INA (`INA_ALERTA`) | sí | sí | no (unidad sin verificar) | `total_diario_fuente` (9 a 9) | no | 60 |
| Weathercloud | — no se guarda (formato sin verificar) — | | | | | |

## 4. El relleno desde R2 (15/11 → ayer)

- El workflow `estaciones-parseo/estaciones-diario-relleno.workflow.yml.txt` va como **.txt** porque el token no tiene el permiso «workflow». **El maker lo copia:**
  ```
  git mv estaciones-parseo/estaciones-diario-relleno.workflow.yml.txt .github/workflows/estaciones-diario-relleno.yml
  ```
- **Se dispara sólo a mano** (`workflow_dispatch`), con `desde` (por defecto 2026-11-15), `hasta` (vacío = ayer) y `modo`.
- **`modo`** es **seco** por defecto: lee R2 y escribe en una PGlite que se tira.
  - **real** necesita la llave `ESTACIONES_PARSEO_ON = 'si'` y la 0178 aplicada.
- **Los secretos** ya existen: son los del parseo. El token de R2 es de **sólo lectura** y la base va con el rol `colector_estaciones`.
- **El log trae sólo cantidades** por fuente: rondas, estaciones, filas, huecos, nuevas, cambiadas e iguales.
- **Idempotente:** se puede repetir.
- **Los días sin archivos** quedan como hueco entre el primer y el último día con dato de cada estación. Ejemplo: el 28, 29 y 30/11 de WeatherLink.
- **Lee de a 7 días** (con un día de margen a cada lado), para no cargar 37 días en memoria.
- **Lo que lee:** ~37 días × 8 fuentes. WeatherLink son ~24 archivos/día.
  - **No está medido:** calculo 10-30 min. El tope es de 90.

## 5. MB por año y qué va dónde

**Medido** en PGlite, con el esquema real y la 0178: **≈ 416 bytes por fila**, con la PK y el índice por fecha. La prueba fue con 30.000 filas realistas (12 MB).

**Estaciones con dato por día** (informe `estaciones-r2-informe-2112.md`, 7-21/12):

| Red | Estaciones con dato |
|---|---:|
| WeatherLink | ~410 |
| INA | ~370 |
| SIGA | ~73 |
| San Luis | ~58 |
| Mendoza | ~58, cuando anda |
| EEAOC | ~37 |
| BCP | ~27 |
| Entre Ríos | ~5 |
| **Total** | **≈ 1.040 filas por día** |

| | filas | MB |
|---|---:|---:|
| por día | ~1.040 | ~0,43 |
| por mes | ~31.000 | **~13** |
| por año | ~380.000 | **~155-160** |
| relleno 15/11 → 21/12 (37 días) | ~38.000 | ~16 |

**Con 418,7 de 500 MB (81 libres), el diario entero NO entra un año en la base.** Entra unos 5 meses, sin contar lo que crece todo lo demás. Propuesta, a decidir por el maker:

1. **En la base, sólo el diario de los últimos ~120 días** (≈ 52 MB). Es la ventana caliente: alcanza para la campaña en curso, para `clima-medido` (hoy y ayer) y para la mayoría de `can-clima`, que pide hasta 400 días.
2. **Lo más viejo del diario, a R2 por mes.** Se hace con el exportador que ya existe en hn-agro-modelos (`archivo-base`, PR del 21/12):
   - `archivo-base/estaciones_obs/<AAAA-MM>.csv.gz` en `hn-respaldo`, con verificación;
   - el borrado de lo verificado con el `04` de ese plan;
   - corte: `fecha < now() − 120 días`, **sólo filas con `origen = 'r2_rondas_v1'`**: SNIH y SIPAN no se tocan;
   - en R2, el diario pesa **~1 MB/mes** comprimido.
3. **El horario largo, a R2.** Los crudos de las rondas **ya están** en R2 para siempre: es lo que relee el relleno. Para que la telemetría (Frente B) lea horas viejas sin re-parsear:
   - un **JSONL.gz por red y mes** con las lecturas ya limpias: `estaciones-historia/horario/<red>/<AAAA-MM>.jsonl.gz`, ~25-40 B por lectura comprimida;
   - eso son ~750.000 lecturas/mes, **~20-30 MB/mes, ~300 MB/año** de los 10 GB de R2.
   - **No está hecho**: necesita una llave de **escritura** en R2 para ese job (la del parseo es de sólo lectura a propósito) y una de lectura en Netlify. Decide el maker.
4. **Alternativa:** pasar Supabase a un plan pago. Es gastar plata: decide el maker.

**Mientras el maker no decida**, la 0178 + el armado diario + el relleno suman ~16 MB ahora y ~13 MB por mes. Si la decisión tarda, se puede apagar el diario sin tocar nada más (`ESTACIONES_DIARIO=no` en el workflow, o no correr la 0178).

## 6. Lectores de `estaciones_obs`: qué cambia

| lector | lee | ¿hay que cambiarlo? |
|---|---|---|
| `netlify/functions/can-clima.js` (`_v1897`) | `lluvia_mm` por (red, estación, día), con `estaciones_lecturas` (máx. de `lluvia_dia_mm`) para los días que `estaciones_obs` no tiene | **No hace falta para que lea el diario:** las filas nuevas entran solas por la misma consulta. Los huecos tienen lluvia NULL y quedan afuera por el `lluvia_mm is not null`. **Cambia el resultado:** aparecen días «medido» del INA (9 a 9), Entre Ríos, EEAOC y BCP que antes no estaban, y días viejos de WeatherLink. **Sugerencia (no aplicada):** sumar `and o.lluvia_completa is not false` para no tomar un piso como el día entero. Lo decide local. |
| `netlify/functions/_lib/clima-medido.mjs` + `0172`/`0175` (`clima_punto_medido`) | `estaciones_obs` de **hoy y ayer** (`fecha`, `lluvia_mm`, `horas_validas`, `tmin_c`, `tmax_c`) | **No.** El diario no escribe hoy. Ayer pasa tal cual: `horas_validas` = horas locales con alguna lectura (0-24), con la misma semántica. |
| `tools/validar-lluvia-estaciones.mjs` (`_v873`) | `estaciones_obs ⋈ estaciones` por red | No. Con `--red WEATHERLINK_PUB` (u otra) ahora tiene datos. |
| `snih-lecturas-background.js`, `supabase/functions/snih-toma` | ESCRIBEN el SNIH | No: nombran sus columnas y el diario nunca toca filas con otro origen. |
| `tests/v873_snih_pluviometros.test.mjs` ⑥ | «ninguna otra function usa estaciones_obs» | **No se toca** (decisión pendiente: «No toco v873», canal 21/12 19:49). Según el código, ⑥ ya debería estar en rojo en main por `can-clima.js`, desde antes de esta rama. No lo corrí. |
| hn-colectores `vigia-estaciones` | `estaciones_lecturas` | No (no lee `estaciones_obs`). |

En hn-agro **no se cambió nada** en esta pieza.

## 7. Falta verificar

1. **El maker** corre `0178_estaciones_diario_PROPUESTA.sql` en el editor SQL.
   - Mirar que los dos conteos (`antes` / `despues`) sean iguales;
   - si algo no cuadra, el script aborta solo.
2. **El maker** copia el workflow del relleno (`git mv …`, §4) y lo dispara **en seco** primero (`modo: seco`).
   - Mirar en el log que `rondas` > 0 por fuente y que `huecos` tenga sentido: las WeatherLink deberían dar ~3 días × ~400 el 28-30/11.
   - **Después, en real.**
3. **Local** verifica en la base:
   ```sql
   select red, count(*) filter (where not hueco) dias, count(*) filter (where hueco) huecos, min(fecha), max(fecha)
     from estaciones_obs where origen = 'r2_rondas_v1' group by red order by red;
   ```
   - y mirar 2-3 estaciones conocidas contra su `estaciones_lecturas` de los últimos 10 días;
   - tmin/tmax tienen que coincidir con el min/max de las lecturas del día local.
4. **El primer armado automático** es a las 04, 12 o 20 h ARG siguientes a la 0178.
   - En el log de `colector-estaciones-privadas` aparece una línea `{"diario":true,…}`;
   - `registro_procesos` tiene `proceso = 'estaciones_diario'`.
5. **No medido:** cuánto tarda el armado dentro de la ronda (calculo < 2 min, 5 días × 8 fuentes) y cuánto el relleno.
6. **El formato** de cada red está verificado sólo hasta donde lo está el parseo de hoy:
   - EEAOC: el corte del `RR_dia` no está publicado;
   - Weathercloud: no se guarda.
7. **La decisión de MB (§5)** es del maker: ventana caliente de 120 días + archivo a R2, el horario largo a R2, o plan pago.
