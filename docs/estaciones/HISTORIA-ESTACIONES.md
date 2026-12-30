# La historia de las estaciones, usable · Frente A · 22/12/2026

pc-nanci, a pedido del maker vía local (canal `2026-12-22_0318_local-a-pc-nanci_mapa-estaciones-historia.md`). Directiva 138b: «armamos NUESTRA historia desde ya».
Rama `feat/historia-estaciones` de **hn-colectores**. **Desde pc-nanci no se tocó la base ni R2, no se disparó ninguna Action y no se publicó nada.**
La causa del corte del 28-30/11 en R2 la investiga otro agente (cambio de reparto del 22/12): no está en este documento.

## Estado al 30/12/2026 (leer primero)

- **La 0178 está aplicada** desde el 22/12 (la corrió local en el editor del maker). Donde más abajo diga «si se corre la 0178», ya está.
- **Por qué `estaciones_obs` sigue sólo con SNIH e INTA_SIPAN_AV:** el armado del diario vive en esta rama (PR #35) y la rama no se mergeó. En `main` ningún código de las estaciones privadas escribe esa tabla. No falta nada en la base.
- **Mergear no prende nada:** el diario tiene llave propia, `ESTACIONES_DIARIO`, apagada salvo que valga `si`. Además, el workflow de la cadena todavía no se la pasa al job (§7, paso 6).
- **Cambios del 30/12**, al traer `main`:
  - las claves de las rondas salen de las marcas `_rondas/<hora>.json` (GET), como en `parsear.mjs`. Antes eran 120 LIST por día (clase A); ahora, 0 fuera de la temporada de heladas. El LIST queda de respaldo para el día que lo necesita;
  - el diario va en un proceso aparte con un tope que lo mata (§3): no puede atrasar una ronda;
  - una mínima sin la madrugada, o una máxima sin la tarde, no se publican: van NULL (§2);
  - un día guardado no empeora, y uno incompleto se corrige cuando llega lo que faltaba (§2);
  - lee R2 de a 6 archivos y reintenta hasta 3 veces un tropiezo (no un 4xx).

### Días guardados en R2, por red (15/11 al 30/12, 46 días argentinos)

**Contado** en los registros de Actions de `colector-estaciones-privadas`: 218 cadenas terminadas bien, 1.017 rondas con su resumen por red. El resumen dice si la ronda guardó el archivo. No se miró R2.

| red | primera ronda | días con dato | días enteros sin dato | rondas guardadas |
|---|---|---:|---|---:|
| WeatherLink | 15/11 13:03 | 43 | **28, 29 y 30/11** | 941 |
| Weathercloud (no se parsea) | 15/11 13:03 | 46 | ninguno | 1.016 |
| SIGA | 15/11 14:39 | 46 | ninguno | 983 |
| EEAOC | 15/11 14:39 | 46 | ninguno | 999 |
| Mendoza | 15/11 14:39 | 44 | **19 y 20/12** | 857 |
| San Luis | 15/11 14:39 | 46 | ninguno | 1.015 |
| BCP | 15/11 14:39 | 46 | ninguno | 1.015 |
| Entre Ríos | 15/11 14:39 | 46 | ninguno | 1.015 |
| INA | 15/11 14:39 | 46 | ninguno | 992 |

La última ronda contada es la del 30/12 a las 08:11 (la cadena siguiente estaba corriendo); en Mendoza, la de las 03:11. El 15/11 y el 30/12 son días parciales.

**Huecos con fecha (hora argentina, de la última ronda buena a la siguiente):**
- **WeatherLink:** del 27/11 19:11 al 1/12 00:10 (77 h). Las otras 8 redes sí guardaron esos días.
- **Mendoza:** del 18/12 11:10 al 21/12 13:10 (74 h). El 18 y el 21 tienen datos parciales (5 y 7 rondas). **Desde entonces sigue cortando:** entre 1 y 16 rondas por día del 22 al 29/12.
- **Todas las redes:** 18/12 de 02:11 a 09:34 (ver lo supuesto) y 22/12 de 15:11 a 21:10.
- **EEAOC:** del 20/12 13:10 al 21/12 01:11.
- **SIGA**, tramos de 6 h: 3/12 17:10, 12/12 06:10, 18/12 14:10, 19/12 00:10 y 15:10, y 20/12 16:11.
- **Todas, desde el 22/12:** 18 o 19 rondas por día en vez de 24 (15 el 22/12). Del 21 al 29/12 faltan 48 de 216 (§8). WeatherLink, además, queda recortada en las rondas largas (380 de 414 estaciones el 30/12 a las 09 UTC).
- **INA, la madrugada:** se pierden temperatura y humedad de ~23 a ~02 h. El INA carga la noche de golpe, tarde, y la ronda pedía sólo 6 h (12 desde la cadena que siga al 30/12). **Comprobado** la noche del 30/12 (informe del frente 3). **Inferido** por el tamaño de las respuestas en otras 18 noches, y empezó antes de lo que se creía: 9, 11 al 15, 17, 19 al 30/12 (la del 18/12 no tiene registro). Del 16/11 al 8/12, el 10 y el 16/12 no se ve. Los días figuran «con dato» en la tabla, pero su `tmin_c` sale NULL si faltan 2 horas seguidas.

**Supuesto o dudoso:**
- **18/12, 02:11 a 09:34:** la cadena murió sin registro. Local contó 20 archivos de WeatherLink ese día en R2 y acá salen 17, así que 3 rondas de ese tramo parecen estar guardadas.
- **INA (9 rondas) y EEAOC (1):** el resumen dice «corte» y esas redes hacen varios pedidos: pudo guardarse una parte. No están sumadas, y ningún día depende de ellas.
- **«Día con dato» = al menos una ronda guardada.** No dice cuántas estaciones traían lecturas válidas. Eso sale de la corrida en seco del relleno.

**Para confirmarlo contra R2** (local, con el token de sólo lectura): `node estaciones-parseo/contar-r2.mjs`. Sólo lista nombres: ~20 LIST (clase A) y ningún GET.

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
- **Día incompleto:** `registros_validos < registros_esperados`. Dice cuántas casillas faltan, no cuáles.
- **tmin/tmax NULL con el día «con dato»:** la franja donde cae el extremo no quedó cubierta (§2). Lo observado está en `crudo->>'tmin_parcial_c'` y `crudo->>'tmax_parcial_c'`: es un techo de la mínima y un piso de la máxima. **No se muestran como la mínima o la máxima del día.**
- **tmin/tmax son MUESTREADAS:** salen de lecturas cada `muestreo_min` (60 = una por hora). No son los extremos de la consola. La mínima verdadera puede ser más baja. Rotular «mín. muestreada (cada 60 min)».
- **`lluvia_mm` NULL con `crudo->>'lluvia_completa' = 'false'`:** se vio sólo parte del día. Lo visto está en `crudo->>'lluvia_parcial_mm'` y es un **piso**: no se muestra como la lluvia del día. Si `lluvia_mm` tiene valor, la lluvia es del día completo.
- **EEAOC:** su lluvia lleva `lluvia_origen = 'total_diario_fuente'` con `hora_corte = '00:00'`: es el día de 0 a 24, leído a no más de 30 min de las 24:00 (`crudo->>'lluvia_24h_desfase_min'`). Ver §2.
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
| `lluvia_completa boolean` | la lluvia cubre el día. El diario guarda `true` o NULL; el piso va en `crudo` (§2) |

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
- **La mínima y la máxima, sólo si se vio su franja.** Válidos/esperados dice cuántas casillas faltan, no cuáles: con 21 de 24 puede faltar justo la madrugada (le pasa al INA). La protección está en el dato, no en quien lo lee:

  | columna | franja (hora argentina) | estación horaria | cada 2 o 3 h |
  |---|---|---|---|
  | `tmin_c` | 00 a 09 | 7 de 9 casillas y nunca 2 seguidas vacías | todas |
  | `tmin_noche_c` | 18 a 24 del día anterior **y** 00 a 09 | 5 de 6 y 7 de 9, y nunca 2 seguidas vacías, tampoco a caballo de la medianoche | todas |
  | `tmax_c` | 12 a 19 | 5 de 7 y nunca 2 seguidas vacías | todas |
  | `temp_media_c` | las dos | las dos | las dos |

  - La casilla que empieza dentro de la franja cuenta entera. La tarde de una estación de cada 3 h son las casillas de 12, 15 y 18 h; la de cada 2 h, las de 12, 14, 16 y 18 h. Sin eso, la de las 18 h no se pedía, y en verano la máxima puede caer ahí.
  - `tmin_c` y `tmax_c` piden además el 70 % de las casillas del día: la mínima puede caer a la noche, con un frente.
  - Lo que no pasa va NULL, y lo observado queda en `crudo` como `tmin_parcial_c`, `tmax_parcial_c`, `tmin_noche_parcial_c` o `temp_media_parcial_c`.
  - **El paso de la estación** sale de todas sus lecturas leídas, con el percentil 10 y no la mediana: si alguna vez informó cada hora, se le espera cada hora. Así, las rondas que perdemos nosotros no la hacen pasar por una estación más espaciada. Más de 3 h no alcanza nunca.
  - La HR mínima y máxima siguen siendo las de lo observado: nadie las lee todavía.
- **Reescribir un día guardado:** entra sólo si no pierde ninguna variable, ni horas, ni casillas; y si trae las mismas lecturas o más, **o** completa algo que faltaba. Por eso una madrugada que llega tarde corrige el día aunque la cantidad de lecturas no cambie.
- **Lluvia:**
  1. `acumulado_consola`: el **mayor** del día, no la suma. Está completa si hubo una lectura en la última hora;
  2. `suma_registros`: los registros cuyos períodos caen enteros en el día y no se pisan. Está completa con ≥ 95 %;
  3. `total_diario_fuente`: el INA, de 9 a 9.

  4. la EEAOC, `total_diario_fuente` con `hora_corte` 00:00. Su `RR_dia` **no es del día: es la suma de las últimas 24 h** (medido el 30/12; la fuente no lo declara). Va a `crudo.lluvia_24h_mm` y `lluvia_dia_mm` queda NULL. El día D es lo que vale a las 24:00 de D: la lectura más cercana, de cualquiera de los dos lados, a 30 min como mucho. Nunca el máximo, que contaba la misma tormenta en dos días. Sin esa lectura, NULL y `crudo.lluvia_24h_sin_cierre`.

  Sin ninguna de las cuatro → NULL.

  **La lluvia incompleta tampoco se publica:** va NULL, y lo visto queda en `crudo` como `lluvia_parcial_mm`, `lluvia_parcial_origen` y `lluvia_completa: false`. La **columna** `lluvia_completa` queda NULL con ella: la 0178 exige que `lluvia_mm`, `lluvia_origen` y `lluvia_completa` tengan valor las tres o ninguna. Una lluvia completa ya guardada no se pierde, y una incompleta se corrige cuando se completa.
- **Radiación** en MJ/m² sólo con ≥ 90 % de las casillas.
- **La noche:** (D−1 18:00, D 09:00].

**Tests** (30/12): `estaciones-parseo/test/diario.test.mjs`, **48/48** con PGlite. Cubren:
- la cuenta pura;
- el job de punta a punta como el rol con la 0178;
- la idempotencia: la 2.ª corrida no escribe;
- que un relleno con menos crudo no pise;
- que no pise otro origen;
- el **control negativo** sin la 0178: no escribe nada y el rol no podría;
- los CHECK;
- lo estático del workflow y del enganche.

**Mutantes:** `estaciones-parseo/test/mutantes-diario.mjs`, **84/84 muertos**. Entre ellos:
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
- **El enganche:** `parsear.mjs`, que corre después de cada ronda horaria, lanza el diario a las **04, 12 y 20 h ARG** y arma los **3 días completos que terminan ayer**.
  - Son tres oportunidades por día y es idempotente: lo que una no hizo, lo hace la siguiente.
  - Cubre lecturas que llegan tarde, como los registros de Entre Ríos o el 9 a 9 del INA.
- **El tope** (`lib/lanzar-diario.mjs`): va en un proceso aparte. La cadena espera al parseo, así que un diario colgado se comería una ronda.
  - El proceso se mata (SIGKILL) a las hh:10 o hh:59, lo que venga primero: antes de la ronda de las hh:11 y sin cruzar la hora. Corta un pedido a R2, una escritura o la cuenta misma.
  - 30 s antes deja de pedir, para cerrar ordenado. Con menos de 90 s por delante, ni arranca.
  - **Lo cortado no queda a medias:** cada fila se arma con todas las rondas del día ya leídas, y entra entera o no entra. Si la base ya había recibido el lote, puede terminarlo sola después del corte.
  - El orden de las redes gira en cada oportunidad, para que un corte no deje siempre afuera a las mismas.
- **Cuándo no corre:**
  - en seco;
  - con `--fuentes` (la mini-ronda de heladas);
  - con `--ahora` del pasado;
  - **sin la llave:** sólo corre con la variable de entorno `ESTACIONES_DIARIO=si`.
- **Un diario que falla no cambia** el resultado del parseo.
- **Sin la 0178 sale** con `diario: esquema_0178_sin_aplicar` y no escribe nada.
- **Weathercloud no se lee** (formato sin verificar, no se guarda).

### Qué da cada red (lo que sale del parseo de hoy)

| red (`red`) | temp | HR | viento / racha | lluvia del día | radiación | muestreo |
|---|---|---|---|---|---|---|
| WeatherLink (`WEATHERLINK_PUB`) | sí | sí | sí / sí | `acumulado_consola` | no | 60 |
| SIGA (`SIGA_RT`) | sí | sí | no | no (la precipitación va a crudo) | no | 60 (10 cuando venga la serie de 10 min) |
| EEAOC (`EEAOC`) | sí | sí | no (unidad sin confirmar) | `total_diario_fuente` de 0 a 24 (la suma de 24 h de `RR_dia` al cierre del día) | no | 60 |
| Mendoza (`DACC_MZA`) | sí | sí | no (sólo dirección) | no (período desconocido) | no | 60 |
| San Luis (`REM_SL`) | sí | no | no | no (período desconocido) | no | 60 |
| BCP (`BCP_RT`) | sí | no | sí / sí | `acumulado_consola` | sí (W/m²) | 60 |
| Entre Ríos (`ER_HIDRAULICA`) | sí | sí | no | `suma_registros` | no | el de la consola (mediana) |
| INA (`INA_ALERTA`) | sí | sí | no (unidad sin verificar) | `total_diario_fuente` (9 a 9) | no | 60 |
| Weathercloud | — no se guarda (formato sin verificar) — | | | | | |

## 4. El relleno desde R2 (15/11 → ayer)

- El workflow `estaciones-parseo/estaciones-diario-relleno.workflow.yml.txt` va como **.txt** porque el token no tiene el permiso «workflow». **El maker lo copia:**
  ```
  cp estaciones-parseo/estaciones-diario-relleno.workflow.yml.txt .github/workflows/estaciones-diario-relleno.yml
  ```
- **Se dispara sólo a mano** (`workflow_dispatch`), con `desde` (por defecto 2026-11-15), `hasta` (vacío = ayer) y `modo`.
- **`modo`** es **seco** por defecto: lee R2 y escribe en una PGlite que se tira.
  - **real** necesita la llave `ESTACIONES_PARSEO_ON = 'si'` y la 0178 aplicada.
- **Los secretos** ya existen: son los del parseo. El token de R2 es de **sólo lectura** y la base va con el rol `colector_estaciones`.
- **El log trae sólo cantidades** por fuente: rondas, estaciones, filas, huecos, nuevas, cambiadas e iguales.
- **Idempotente:** se puede repetir.
- **Los días sin archivos** quedan como hueco entre el primer y el último día con dato de cada estación. Ejemplo: el 28, 29 y 30/11 de WeatherLink.
- **Lee de a 7 días** (con un día de margen a cada lado), para no cargar 37 días en memoria.
- **Lo que gasta en R2** (estimado): hasta el 23/12 las marcas no traen las claves, así que esos días van por LIST: unos 450 LIST (clase A) y ~12.000 GET (clase B) por corrida. La seca gasta lo mismo que la real.
- **El 28, 29 y 30/11** no tienen archivos de WeatherLink: quedan como 3 huecos por estación (hay un test con ese caso exacto).
  - **No está medido:** calculo 10-30 min. El tope es de 90.

## 5. MB por año y qué va dónde

**⚠ Medido de nuevo el 30/12 (reemplaza los números de abajo):** las 48.142 filas del relleno en seco, inventadas con la mezcla real de redes y armadas con el código de hoy, ocupan **28,3 MB** en PGlite: 24,3 la tabla y 4,0 los dos índices, **617 bytes por fila**. Los 416 de abajo son de antes: desde el 30/12 `crudo` lleva las coberturas y los valores parciales (327 bytes de promedio). Al ritmo del relleno (~1.070 filas por día) son **~19 MB por mes y ~230 MB por año**. Con la base en 334 MB de 500, después del relleno quedan ~138: unos 7 meses, si lo demás no crece.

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

**El diario entero no entra un año en la base, pero no es urgente.** Medido por local el 30/12: la base ocupa **334 MB de 500** (se limpió el 28/12; antes, 427). De eso, `estaciones_lecturas` son 97 y `estaciones_obs`, 7. Quedan 166 libres; después del relleno (~19 MB), **~147**.

### La decisión del maker: cuánto se guarda en la base

| opción | ocupa el diario | libre después | qué implica |
|---|---:|---:|---|
| **A.** 120 días en la base, lo viejo a R2 | ~52 MB, fijo | ~114 MB | cubre una campaña |
| **B.** 60 días en la base, lo viejo a R2 | ~26 MB, fijo | ~140 MB | más aire; `can-clima` (pide hasta 400 días) ve sólo 60 |
| **C.** guardar todo | +13 MB por mes | se llena en ~11 meses (hacia fines de 2027) | después, A o B, o un plan pago (gastar plata) |

**Recomendación: C por ahora**, y volver a mirarlo cuando la base pase los **425 MB**, unos 5 meses antes de llenarse. No hay nada programado.

Los «libres» cuentan **sólo** lo que crece el diario; el resto de la base también crece y acorta el plazo. **A y B no están hechas:** el exportador `archivo-base` no incluye `estaciones_obs` y hay que sumarla, y el rol del colector no puede borrar.

El detalle de la propuesta original (opción A):

1. **En la base, sólo el diario de los últimos ~120 días** (≈ 52 MB). Es la ventana caliente: alcanza para la campaña en curso, para `clima-medido` (hoy y ayer) y para la mayoría de `can-clima`, que pide hasta 400 días.
2. **Lo más viejo del diario, a R2 por mes.** Se haría con el exportador de hn-agro-modelos (`archivo-base`, rama `feat/archivo-base-r2`), sumándole esta tabla:
   - `archivo-base/estaciones_obs/<AAAA-MM>.csv.gz` en `hn-respaldo`, con verificación;
   - el borrado de lo verificado con el `04` de ese plan;
   - corte: `fecha < now() − 120 días`, **sólo filas con `origen = 'r2_rondas_v1'`**: SNIH y SIPAN no se tocan;
   - en R2, el diario pesa **~1 MB/mes** comprimido.
3. **El horario largo, a R2.** Los crudos de las rondas **ya están** en R2 para siempre: es lo que relee el relleno. Para que la telemetría (Frente B) lea horas viejas sin re-parsear:
   - un **JSONL.gz por red y mes** con las lecturas ya limpias: `estaciones-historia/horario/<red>/<AAAA-MM>.jsonl.gz`, ~25-40 B por lectura comprimida;
   - eso son ~750.000 lecturas/mes, **~20-30 MB/mes, ~300 MB/año** de los 10 GB de R2.
   - **No está hecho**: necesita una llave de **escritura** en R2 para ese job (la del parseo es de sólo lectura a propósito) y una de lectura en Netlify. Decide el maker.
4. **Alternativa:** pasar Supabase a un plan pago. Es gastar plata: decide el maker.

Si hace falta frenar el diario, alcanza con borrar la variable `ESTACIONES_DIARIO` del repo.

## 6. Lectores de `estaciones_obs`: qué cambia

| lector | lee | ¿hay que cambiarlo? |
|---|---|---|
| `netlify/functions/estaciones-mapa.js` + `_lib/estaciones-mapa.js` (`_v1936`), leído en `origin/main` e2214edb | la última fila de los 10 días: `lluvia_mm`, `tmin_c`, `tmax_c`, `horas_validas` | **No.** Muestra `lluvia_mm` tal cual, sin mirar si está completa: por eso el piso va NULL. Un NULL sigue siendo null (nunca 0) y la ficha sólo escribe «mín / máx» si están las dos; si falta una, no muestra ninguna. No lee `crudo`, así que el valor parcial no aparece. |
| `netlify/functions/can-clima.js` (`_v1897`) | `lluvia_mm` por (red, estación, día) como «medido»; y para los días sin lluvia en `estaciones_obs`, la consulta `lec`: el mayor `lluvia_dia_mm` de `estaciones_lecturas` | **Sí, conviene** (ver abajo). El piso ya no le llega por `estaciones_obs`. **Además cambia el resultado:** aparecen días «medido» del INA (9 a 9), Entre Ríos, EEAOC y BCP que antes no estaban, y días viejos de WeatherLink. |
| `netlify/functions/_lib/clima-medido.mjs` + `0172`/`0175` (`clima_punto_medido`) | `estaciones_obs` de **hoy y ayer** (`fecha`, `lluvia_mm`, `horas_validas`, `tmin_c`, `tmax_c`) | **No.** El diario no escribe hoy, y un NULL se descarta (sale «estimado»). La lluvia de `estaciones_obs` viene en la consulta pero **no la usa**: la de hoy sale de las lecturas, con sus propios controles. Ayer pasa tal cual: `horas_validas` = horas locales con alguna lectura (0-24), con la misma semántica. |
| `tools/validar-lluvia-estaciones.mjs` (`_v873`) | `estaciones_obs ⋈ estaciones` por red | No. Con `--red WEATHERLINK_PUB` (u otra) ahora tiene datos. |
| `snih-lecturas-background.js`, `supabase/functions/snih-toma` | ESCRIBEN el SNIH | No: nombran sus columnas y el diario nunca toca filas con otro origen. |
| `tests/v873_snih_pluviometros.test.mjs` ⑥ | «ninguna otra function usa estaciones_obs» | **No se toca** (decisión pendiente: «No toco v873», canal 21/12 19:49). Según el código, ⑥ ya debería estar en rojo en main por `can-clima.js`, desde antes de esta rama. No lo corrí. |
| hn-colectores `vigia-estaciones` | `estaciones_lecturas` | No (no lee `estaciones_obs`). |

**El agujero de `can-clima`, que no es del diario:** `lec` toma el máximo de `lluvia_dia_mm` del día aunque el día esté incompleto, y lo da por «medido». Pasa **hoy**, sin el diario, mientras esas lecturas sigan en la base (~10 días). Con el piso en NULL, ese día cae en `lec` y vuelve a salir el mismo piso.

Cambio mínimo propuesto, **sin implementar** (decide local): en `lec`, después de `group by 1, 2, 3`, pedir una lectura en la última hora del día, la misma regla del diario:
```sql
having max(extract(hour from (l.instante at time zone 'UTC') - interval '3 hours')) = 23
```
El día en curso deja de salir «medido» y usa el satélite hasta las 23 h. La condición se probó en PGlite con filas inventadas, no en la function.

En hn-agro **no se cambió nada** en esta pieza.

## 7. Los pasos que faltan, en orden

0. **Los arreglos de rondas:** ya están en `main` (30/12). Valen desde la próxima cadena.
1. **Mergear el PR #35** (local, con el OK del maker y con Codex en ENTRA). No prende nada.
2. **Copiar el workflow del relleno** a `main` (hace falta el permiso «workflow»). Con `cp`, no con `git mv`: un test lee el `.txt`.
   ```
   cp estaciones-parseo/estaciones-diario-relleno.workflow.yml.txt .github/workflows/estaciones-diario-relleno.yml
   git add .github/workflows/estaciones-diario-relleno.yml
   git commit -m "ci(estaciones): instala el relleno del diario [skip netlify]"
   ```
3. **Corrida en seco:** Actions → `estaciones-diario-relleno` → `modo: seco`, `desde: 2026-11-15`, `hasta` vacío. No toca la base. En el registro mirar:
   - `ok: true` y ninguna fuente con `error`;
   - `rondas` > 0 en las 8 fuentes;
   - `huecos` de WeatherLink: del orden de 3 × 400 o más (28, 29 y 30/11);
   - `total.filas` + `total.huecos`: del orden de 45.000. Si da mucho más, frenar: son MB.
4. **Corrida real:** lo mismo con `modo: real`, con el diario todavía apagado. Se puede repetir: la segunda da `nuevas: 0`.
5. **Consulta de verificación** (sólo lectura):
   ```sql
   select red, count(*) filter (where not hueco) dias, count(*) filter (where hueco) huecos,
          count(distinct estacion_id) estaciones, min(fecha), max(fecha)
     from estaciones_obs where origen = 'r2_rondas_v1' group by red order by red;

   -- WeatherLink, 28 al 30/11: todo hueco y ningún valor
   select fecha, count(*) filas, count(*) filter (where hueco) huecos, count(tmin_c) con_tmin, count(lluvia_mm) con_lluvia
     from estaciones_obs where red = 'WEATHERLINK_PUB' and fecha between '2026-11-27' and '2026-12-01' group by fecha order by fecha;

   -- SNIH y SIPAN no se tocaron: con_origen = 0
   select red, count(*), count(origen) con_origen from estaciones_obs where red in ('SNIH', 'INTA_SIPAN_AV') group by red;

   select pg_size_pretty(pg_database_size(current_database())) base, pg_size_pretty(pg_total_relation_size('estaciones_obs')) diario;
   ```
   Y 2 o 3 estaciones conocidas contra `estaciones_lecturas`: tmin y tmax tienen que ser el mínimo y el máximo de las lecturas de ese día local.
6. **Recién ahí, prender el diario** (dos partes; hace falta el permiso «workflow»):
   - copiar `estaciones-privadas/estaciones-privadas.workflow.yml.txt` sobre `.github/workflows/estaciones-privadas.yml`. Agrega una línea al `env` del paso de las rondas: `ESTACIONES_DIARIO: ${{ vars.ESTACIONES_DIARIO }}`. Si los arreglos de rondas también tocaron ese archivo, tienen que estar los dos cambios;
   - crear la variable del repo `ESTACIONES_DIARIO` con el valor `si`.
   - Vale desde la cadena siguiente (hasta ~5 h después). A las 04, 12 o 20 h ARG, el registro tiene que mostrar `{"diario":true,"resultado":"termino"}`. Con `cortado` o `sin_tiempo` varias veces seguidas, avisar.
   - **Apagarlo:** borrar la variable.
7. **Retención** (§5): no es urgente. Volver a mirarla cuando la base pase los 425 MB.

**Orden con las otras ramas:** primero los arreglos de rondas, después ésta y después `pc-nanci/estaciones-pba` (vista en 73c173b). El único choque es en `lib/base.mjs`: cada rama agrega una constante en el mismo lugar y se conservan las dos (`MIGRACION_0178` y `MIGRACION_0184`). `parsear.mjs` se une solo. SIMPARH no entra en el diario: esa rama la deja fuera de `FUENTES`.

**Paso aparte: volver a pedirle al INA las madrugadas perdidas.** Preparado y **sin correr** (rama `pc-nanci/ina-recuperar`, va después de ésta).
- **Contesta:** 6 pedidos de prueba el 30/12, los seis con 200. Temperatura (28/12, 29/11, 10/11, 29/12/2025 y 15/07/2024) y humedad (28/12, tres series): vinieron las 24 horas, salvo una serie de humedad que mide cada 4 h.
- **Qué hace** (`estaciones-privadas/ina-recuperar.mjs`): pide temperatura y humedad de las 22:00 a las 04:30 de cada noche y las guarda **aparte**, en `estaciones-internas/ina-recuperado/`. No toca las rondas ni la base.
- **Cuidados:** un pedido por vez con 5 s de pausa, tope de pedidos, y ante 403, 429, 5xx o un error frena todo sin reintentar. Una noche se guarda sólo entera; repetirlo no vuelve a pedir lo guardado.
- **Costo** (calculado): 570 series, de a 150 = 4 pedidos por noche. Las 20 noches que trae por defecto (del 9 al 30/12, menos el 10 y el 16) más el listado: **81 pedidos**, unos 10 minutos. Una está comprobada; el resto se infirió por el tamaño de las respuestas.
- **Hasta qué noche:** la del 30/12 inclusive. `main` ya pide 12 h al INA, pero la cadena que arrancó el 30 a las 13:01 ARG corre todavía el código anterior, y la siguiente ya no llega a las 02 h de ese día. La del 31 queda cubierta si la cadena nueva está andando antes de las 14 h ARG del 31; si no, hay que sumarla.
- **El diario** lee ese prefijo sólo para el INA, y dice cuántas lecturas del día son recuperadas en `crudo->>'recuperadas'`. **La regla de las 12 h no cambia para las rondas.** Ante el mismo instante gana la lectura de la ronda, salvo que la recuperada traiga más variables.
- **Pasos:** 1) copiar `estaciones-privadas/ina-recuperar.workflow.yml.txt` a `.github/workflows/ina-recuperar.yml` (permiso «workflow»); 2) correrlo en `seco`, que no pide nada; 3) correrlo en `real` con el OK del maker; 4) si el relleno ya se hizo, repetirlo desde el 2026-12-08: esos días ganan la mínima. Si no, conviene hacer esto antes del relleno real.
- **No probado:** 150 series por pedido sobre días viejos, y el job en Actions.

## 8. Límites conocidos y sin verificar

- **Mendoza corta de su lado, y nosotros lo agrandamos.** Del 22 al 29/12, de 146 rondas: 72 bien, **46 con corte de su servidor** (403, 429 o 5xx) y **28 que no pedimos** porque el freno espera 6 h después de 3 cortes seguidos. En casi todos esos cortes las otras redes anduvieron. **No se sabe cuál de los tres códigos fue:** el registro sólo dice «corte». Falta guardarlo en `ronda.mjs` para saber si nos bloquean o si se cae.
- **Días que faltan de Mendoza y WeatherLink:**
  - **Mendoza, quizá:** su página usa `api/getUltimasInstantaneas.php?estacion=<id>`, que trae varias lecturas pasadas por estación (la página muestra hasta 100). No se probó cuánto atrás llega ni si acepta fechas; el nombre dice «últimas». Son ~58 pedidos, uno por estación.
  - **WeatherLink, no con lo que tenemos:** el mapa público da sólo lo actual. Los históricos piden la API v2 con clave, y sólo de estaciones propias o compartidas, con plan Pro o Pro+.

- **Del 22 al 30/12 se perdieron 5 o 6 rondas por día en todas las redes.** La ronda pasaba la hora en punto y la cadena salteaba la siguiente. Está arreglado en `main` desde el 30/12 (`5b23fc1`) y vale desde la próxima cadena. Esos días quedan con ~19 de 24 registros válidos.
- **La madrugada del INA** (arriba): desde la próxima cadena la ronda pide 12 h y no 6. Falta ver en los datos que alcance. El relleno no puede recuperar lo que no está en R2; para esas noches está el paso aparte de la §7. Mientras tanto salen con `tmin_c` NULL.
- **Un corte de 4 días o más** no queda marcado por el armado diario, que lee 5 días y necesita ver dato de los dos lados. Esos días quedan sin fila (= sin dato) hasta que se corra de nuevo el relleno sobre ese tramo.
- **Sin medir:** cuánto tardan en Actions el diario y el relleno (tope: 90 min).
- **Una mínima, máxima o lluvia ya guardada no pasa a NULL** aunque una lectura posterior del mismo día la vea sin cobertura: gana la regla de no perder datos.
  - **En el relleno no puede pasar:** escribe cada estación y día una sola vez, y la tabla no tiene todavía filas de estas redes. Repetirlo con los mismos datos y la misma ventana da lo mismo.
  - **Puede pasar después**, si cambia la ventana: el paso de la estación se estima con los días leídos (hasta 9 en el relleno, 5 en el diario). El valor guardado cumplió la regla cuando entró.
  - Tampoco se compara **qué** horas cubre cada versión, sólo cuántas.
  - Si se cambian las reglas, hay que borrar las filas con `origen = 'r2_rondas_v1'` de ese tramo (el rol del colector no puede: lo hace el maker) y correr el relleno.
- **La lluvia acumulada** se da por completa con una lectura en la última hora del día: puede faltar lo que llovió después de esa lectura. Por registros, alcanza con el 95 % del día.
- **EEAOC:** que `RR_dia` es la suma de 24 h está medido, no publicado. El cierre puede estar corrido hasta 30 min: la lluvia de esos minutos cae en el otro día. Si la estación estuvo cortada parte del día, no sabemos si la fuente suma lo que falta. **Weathercloud** no se guarda en la base.
