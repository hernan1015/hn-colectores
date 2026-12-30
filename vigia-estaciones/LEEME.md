# Vigía de estaciones por red · USO INTERNO

Pedido de local `2026-12-21_1040` (orden del maker: «esto ya pasó varias veces, no quiero que pase más»). Mendoza estuvo
frenada del 18/12 al 21/12 por su marca `estaciones-internas/mendoza/_cortes.json` y ningún vigía lo dijo: el único con
mail era `granizo-frescura`, que no mira estaciones.

## Qué hace

Corre en **GitHub Actions** cada 30 min (`26,56 * * * *`), nunca en una PC. Por cada red (`lib/redes.mjs`): WeatherLink,
SIGA, INA, San Luis, EEAOC, BCP, Entre Ríos, Mendoza, SIPAN y METAR.

| regla | cuándo avisa | de dónde lee |
|---|---|---|
| `sin-dato:<red>` | sin dato nuevo en más de max(6 h, 3 rondas): 6 h para las horarias y el METAR, 18 h para el SIPAN (cada 6 h) | `max(leido_en)` de `estaciones_lecturas` (el parseo); SIPAN, el fin de su último día con horas válidas en `estaciones_obs` (21/12: no `leido_en`, que el colector renueva en cada corrida); el METAR, de sus índices en R2 |
| `caida:<red>` | estaciones de las últimas 24 h < mediana de los 7 días anteriores × 0,7, con al menos 2 estaciones menos (o cero) | estaciones distintas por ventana de 24 h (`instante`); SIPAN, por día argentino con horas válidas |
| lluvia diaria (no avisa) | [30/12] las filas que sólo traen lluvia de 24 h (INA) se cuentan aparte, en 48 h: llevan hora 12Z y entran ~16Z, así que a las 9 ART faltaban las de hoy. Una red que sólo informe eso se declara con `soloLluviaDiaria` en `redes.mjs` y se cuenta por ella; en las demás, si sólo llega lluvia avisa `caida`, aunque pase más de una semana | `lluvia_periodo_min = 1440` sin otra variable |
| `marca:<red>` | la marca de cortes está puesta (≥ 3 rondas con corte) hace más de 12 h | `estaciones-internas/<red>/_cortes.json` en R2; la fecha sale del campo nuevo `frenada_desde` (cortes.mjs) |
| `sin-lectura:base` / `sin-lectura:r2` | el vigía no pudo leer (o le falta la llave en una corrida programada) | — |

**Un mail por episodio.** El estado (episodios abiertos y avisados) pasa de una corrida a la otra en la caché de Actions.
Un episodio avisa una vez; se cierra cuando la condición falta 2 corridas seguidas y, si vuelve, avisa de nuevo. Si el mail
no sale, se reintenta en la corrida siguiente. Una red que no se pudo leer conserva su episodio.

**Resumen diario** entre las 09 y las 12 ART (la ventana del resumen del granizo), una vez por día:
`WeatherLink 405 · SIGA 70 · … · Mendoza 0 ⚠`, con el detalle por red.

**El latido.** Cada corrida programada deja una fila en `registro_procesos` (`proceso = 'vigia_estaciones'`, sólo
cantidades). `doctor-latido` de hn-agro avisa si no hay una reciente (rama aparte en hn-agro). Necesita el SQL de `sql/`.

## Archivos

- `vigia-estaciones.mjs`: `evaluar` (lee una vez) y `mandar` (el mail, con `vigia/lib/correo.mjs`), como `granizo-archivo/vigia-frescura.mjs`.
- `lib/reglas.mjs` (puras), `lib/lectura.mjs` (la base con el rol `colector_estaciones` y R2), `lib/redes.mjs`.
- `vigia-estaciones.workflow.yml.txt` → copiar a `.github/workflows/vigia-estaciones.yml` (el token de pc-nanci no tiene `workflow`).
- `sql/PROPUESTA-vigia-estaciones.sql`: la política para el latido y 2 índices. **Sin aplicar.**
- Tests: `test/vigia-estaciones.test.mjs` (sin red; lo corre el workflow), `test/pglite.test.mjs` (con `HN_PGLITE`),
  `test/control-negativo.mjs` (33 mutantes, uno por regla y borde; cada uno tiene que dar rojo).

## Secretos y variables

Ninguno nuevo: `SATCHI_SMTP_HOST/PORT/USER/PASS`, `SATCHI_SMTP_FROM` (opcional) y `SATCHI_VIGIA_DESTINO` (los del granizo);
`SIPAN_PG_URL` (el rol `colector_estaciones`, el de la ronda y el parseo); `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (los de la ronda). Variable `VIGIA_ESTACIONES_ON = no` lo apaga; sin la variable, corre.

## Lo del Paso 0 (`hn-cortex/docs/mejora-continua/PASO0-vigia-externo.md`) que cambió o quedó afuera

- **Desde dónde:** el Paso 0 proponía una function programada en Netlify (`vigia-colectores`) para no depender de Actions.
  El pedido de hoy dice GitHub Actions, al lado del granizo. El riesgo que el Paso 0 señalaba (si se cae el cron de GitHub,
  se calla) lo cubre el latido: `doctor-latido` corre en Netlify, con otro cron y otra plataforma.
- **El canal:** el Paso 0 usaba el mail de Netlify (`enviar-mail`, `NOTIFY_EMAIL`); acá van los `SATCHI_SMTP_*` del granizo, como pidió local.
- **Transiciones en `salud_estado` / `salud_evento`:** reemplazadas por el estado en la caché de Actions (no hace falta
  escribir en la base desde Actions más que el latido). No hay mail de «se recuperó»: el resumen diario lo muestra.
- **La función `colectores_al_dia()` de la sección 5:** no hace falta; el rol `colector_estaciones` ya ve sus redes por RLS.
  Queda sólo la política del latido y dos índices.
- **Granizo, heladas, SMN y la bitácora de disparos:** fuera de este vigía. El granizo ya tiene `granizo-frescura`;
  `medicion-heladas` y la bitácora de `colector_disparo_bitacora` quedan para una segunda vuelta.
- **SMN y SNIH:** el SNIH no es de hn-colectores (lo lee hn-agro) y el SMN abierto no está en main; además el rol no ve esas
  filas. Weathercloud tampoco: el parseo no la guarda en la base.
- **El dead-man externo (healthchecks.io):** fuera; es una cuenta nueva y lo decide el maker (pregunta 1 del Paso 0).
- **Umbral del SIPAN:** el Paso 0 proponía 7 h; el pedido dice «6 h o 3 rondas», y con rondas de 6 h quedan 18 h.

## La cadena (21/12, pedido de local 1332, opción A)

En hn-colectores GitHub larga los `schedule` unas 5 o 6 veces por **día**, tenga el cron que tenga: el 20/12, vigia-satchi (cada 15 min) y granizo-frescura (cada 20) corrieron 6 veces cada uno, y el vigía no tuvo ninguna corrida programada desde que se instaló. Por eso el vigía funciona igual que el colector de estaciones:

- Cada corrida **real** (la programada, la de la cadena o la que se larga a mano en `real`) evalúa, guarda el estado, espera el próximo :26 o :56 y se **relanza** con `gh workflow run … -f modo=real`. Usa el GITHUB_TOKEN con `actions: write`, como el colector.
- La corrida **seca** va en otro grupo de concurrencia (`vigia-estaciones-seco`) y **no se relanza**. Así, una prueba a mano no reemplaza la corrida pendiente de la cadena y no abre una segunda cadena.
- El cron `26,56` queda de respaldo: si la cadena se corta, la retoma la primera programada que salga. Si pasa mucho sin corrida, avisa el latido de doctor-latido, en hn-agro.
- **Apagado:** la variable `VIGIA_ESTACIONES_ON = 'no'` corta también la cadena.
- **Minutos:** unos 30 por corrida, casi todo de espera. El repo es público, así que no se cobran.
- **Para instalarlo:** copiar `vigia-estaciones.workflow.yml.txt` sobre `.github/workflows/vigia-estaciones.yml` y largar una corrida a mano en `real` para arrancar la cadena.

## Por estación (21/12, pedido de local 1443)

La 45 de SIPAN dejó de publicar el 12/12 a las 13:40 ART: el archivo del INTA no cambia desde ahí. Ningún vigía lo dijo, porque la 40 sigue viva y el vigía miraba la red entera. Ahora, además de la red, se vigila **cada estación** de las redes chicas: **San Luis, EEAOC, BCP, Entre Ríos y SIPAN**.

| Clave | Cuándo |
|---|---|
| `estacion:<red>:<id>` | una estación **habitual** (dato en al menos 5 de los últimos 30 días) lleva más de **24 h** callada. En SIPAN se mide por día: el último dato es el fin de su último día con horas válidas, así que la estación que reportó ayer y todavía no hoy no avisa. |

- **Con la red entera caída o sin dato**, las estaciones no se evalúan: avisa el episodio de la red y no llega un mail por cada estación. Sus episodios quedan como estaban.
- **Una estación callada tanto tiempo que ya no es habitual**, es decir con menos de 5 días de dato en 30, deja de evaluarse. Su episodio queda abierto, sin repetirse.
- **WeatherLink, INA y SIGA** quedan afuera, salvo sus **estaciones clave**: la variable del repo `VIGIA_ESTACIONES_CLAVE = "weatherlink:123,ina:4567"` (red:id, separadas por coma). Arranca vacía. No hace falta tocar el código, y cada red con claves suma una consulta.
- **Privacidad:** el id de la estación va en el mail y en el estado, que está en la caché de Actions, privada. En el **registro público** y en el latido las claves van contadas por red (`estacion:sipan×1`) y se imprime `calladas=1/2`.
- **Tests:** `test/por-estacion.test.mjs`, sin base. El de PGlite prueba las consultas de verdad con el rol del colector. El control negativo suma 13 mutantes.

## SIPAN no mira `leido_en` (21/12, pedido de local 1527)

El colector del SIPAN **re-escribe en cada corrida** las filas de los días anteriores, así que `leido_en` se renueva aunque el dato sea viejo o el INTA no conteste. Antes:
- «24 h» contaba las estaciones con una fila renovada: daba **5** con una sola viva, y eso tapaba la caída de la red.
- «el último dato» era la última corrida del colector: el **sin-dato** de SIPAN no podía saltar nunca.

Ahora:
- «24 h» = las estaciones con horas válidas en la fila de **hoy o de ayer** (fecha argentina).
- «el último dato» = el **fin del último día** con horas válidas, sin pasar de now().

Con eso, el sin-dato de SIPAN, que tiene un umbral de 18 h, salta si **hoy** no hay ninguna hora válida pasadas las 18 h ART.
