# conae-sondas · Red Telemétrica de Humedad y Temperatura del Suelo (SAOCOM, CONAE)

**Fuente:** Red Telemétrica de Medición de Humedad y Temperatura del Suelo – SAOCOM – ©CONAE (`redsensoreshumedad.conae.gov.ar`).
**Los datos son públicos** (lo confirmó la CONAE al maker el 22/12/2026). **Siempre se cita «CONAE».**

## Qué baja

| Cuándo | Qué | Pedidos | Dónde queda (R2 privado) |
|---|---|---|---|
| cada hora (:37) | `api/tabla_mediciones/`: la última lectura de cada sensor (256 sensores en 83 sitios al 22/12) | 1 | `estaciones-internas/conae/<día ART>/<HHMM UTC>.json` (la forma de las rondas: `{ leido, partes: { tabla } }`). Sólo si cambió, o cada 6 h |
| una vez por día (desde las 06 ART) | `api/download_csv_sitio/` (el CSV de «Info. por Sitio», el que arma `static/js/sitioDepth.js`) de los sensores **activos**, 3 días hacia atrás | 1 por sensor activo (~20) | `estaciones-internas/conae-serie/<día ART>.json`, con el QC aplicado y el crudo al lado |
| en cada corrida | el estado propio de la red | — | `estaciones-internas/conae/_estado.json` |

**Las horas de la CONAE son UTC:** la serie las marca `+00:00`, y la tabla da el mismo instante sin zona.

**Cómo pide:**
- de a uno, con 3 s entre pedidos y como mucho 30 pedidos por corrida;
- con un User-Agent genérico (`colector-datos-abiertos/1.0`, sin nombres ni mails);
- ante un 403 o un 429 corta en el acto; ante un 5xx o un timeout, al segundo seguido;
- la marca de cortes es la de `estaciones-privadas/cortes.mjs`, por separado para la tabla (`_cortes.json`) y para la serie (`_cortes-serie.json`): con 3 corridas seguidas cortadas no pide más, y cada 6 h prueba un solo pedido. La corrida que prueba la marca de la tabla hace ese único pedido y nada más;
- la serie del día queda hecha sólo con `completa: true`. Si un pedido falló, hubo corte o se llegó al tope, `faltan` guarda qué sensores quedaron y la próxima corrida pide sólo esos, sin pasar el tope. Un 200 con otra forma (una página de mantenimiento, una respuesta vacía, un CSV con encabezado pero sin filas: `sin_filas`) no cuenta como recibido y sigue en `faltan`, con su `motivo`. Regla de fondo: un sensor sale de `faltan` SÓLO si su serie trae al menos una lectura útil; si no, queda con motivo `sin_lecturas_utiles`. Para no saturar, cada sensor se pide como mucho 2 veces por día (fecha AR). Después queda en `faltan` con motivo `sin_lectura_util_hoy` y `reintentos_agotados: true`: la serie del día sigue `completa: false` y el sensor no se vuelve a pedir hasta el día siguiente. Una tabla con `rows: []` es `tabla_vacia`: la corrida no la toma como buena ni borra el estado previo. El 2.º 5xx seguido corta en ese mismo pedido, aunque sea el último. Si no anda ningún pedido, igual queda guardado qué falta.

## El QC (`lib/qc.mjs`)

Las lecturas imposibles **se marcan con su motivo y nunca se usan**. El valor tal como vino queda en `crudo`.

| Variable | Posible | Marca |
|---|---|---|
| temperatura del suelo | −15 a 60 °C | `temp_suelo_imposible` |
| humedad volumétrica | 0 a 0,6 m³/m³ (la porosidad de un suelo mineral, con margen) | `hum_vol_imposible` |
| conductividad | 0 a 5 | `ce_imposible` |
| instante | con forma y no más de 15 min después de la lectura de la tabla | `sin_instante` · `hora_futura` |

- Una lectura con **alguna** variable imposible no se usa entera. La sonda corrige la humedad con su temperatura, así que con una T imposible la humedad de esa misma lectura también queda dudosa.
- Al 22/12, en la tabla, **240 de 256 sensores pasan el QC** y **18 de los 20 activos**. Los dos activos que no pasan son el de −31,7 °C y el de humedad −0,03.

## Estado de la red y estado CONAE (`lib/estado.mjs`)

- **El estado CONAE** es el que publica la CONAE para cada sensor: activo, en espera, inactivo o desinstalado. Se cuenta tal cual.
- **La frescura nuestra** sale de la lectura útil más nueva de un sensor activo:
  - `al_dia`: menos de 26 h;
  - `atrasada`: de 26 a 72 h;
  - `callada`: más de 72 h, o ningún activo con lectura útil;
  - `sin_tabla`: no se leyó bien la tabla en las últimas 3 h.
- La red sube las lecturas en tandas: el 22/12 a la noche, la más nueva de los activos tenía unas 19 h. Por eso los umbrales van en días.

## A la base y al mapa de estaciones

- El parseo (`estaciones-parseo/fuentes/conae.mjs`, red `CONAE_SH`) arma **una estación por sitio**. Los sensores, con su última lectura ya controlada, van en `metadatos.conae`.
- **A `estaciones_lecturas` no escribe nada.** Esa tabla es del aire: una T de suelo en `temp_c` sería un número equivocado para las heladas, la ET o el selector de fuentes.
- Va **aparte** de las 9 fuentes de la ronda: sólo corre con `--fuentes conae`.
- Necesita la migración **0179** (`0179_estaciones_conae_sh_PROPUESTA.sql`), que todavía está **SIN APLICAR**.
- Llaves: `ESTACIONES_PARSEO_ON = si` y `CONAE_PARSEO_ON = si`.
- El mapa de estaciones de HN AGRO (`_v1939`) lo lee de ahí.

## Robot de avisos: la propuesta (no se tocó `robot-avisos/`)

**Decisión del maker del 22/12:** los avisos inmediatos están apagados, así que la CONAE entra **sólo al resumen de las 9**. Nunca abre un incidente ni manda un mail suelto.

Para sumarla, en `robot-avisos/lib/resumen.mjs` (o donde arme el resumen) hay que:
1. leer `estaciones-internas/conae/_estado.json` de R2 (el mismo depósito y los mismos `R2_*` de la memoria del robot);
2. agregar una línea con `lineaResumen(estado, ahora)` de `conae-sondas/lib/estado.mjs`. Es pura y está testeada: sólo cantidades, sin sitios. Por ejemplo:

   > CONAE (sondas de suelo): al día · tabla leída hace 1 h · la lectura útil más nueva de un activo tiene 19 h · estado CONAE: 20 activos, 4 en espera, 71 inactivos, 161 desinstalados · 2 activo(s) con lecturas imposibles (marcadas, no se usan).

3. **no** agregarla a `FUENTES` de `robot-avisos/lib/fuentes.mjs`: eso la volvería candidata a incidente. Si algún día se prenden los inmediatos, la fila sería esta:

   `{ id: 'conae', nombre: 'CONAE (sondas de suelo)', tipo: 'estaciones', umbralH: 72, workflow: 'conae-sondas.yml', inputs: {}, topeMin: 15, rellena: 'parcial', comoRellena: 'la serie diaria trae 3 días: relanzar a tiempo lo trae', r2: 'estaciones-internas/conae/' }`

   Lleva `umbralH` de 72 h porque la red sube en tandas.

## Instalar

1. Copiar `conae-sondas.workflow.yml.txt` a `.github/workflows/conae-sondas.yml`. Lo hace el maker: el token de pc-nanci no tiene el permiso `workflow`.
2. Poner la variable del repo `CONAE_SONDAS_ON = si`.
3. Para la base: aplicar la 0179 y después poner `CONAE_PARSEO_ON = si`.

## Tests

```
node --test conae-sondas/test/conae.test.mjs
node --test estaciones-parseo/test/conae.test.mjs
```

- Corren sin red, con un fetch falso y un almacén de carpeta.
- Las fixtures son un **recorte de respuestas reales** del 22/12. La forma, los formatos y los valores son los reales, incluidos los dos imposibles.
- Los nombres de sitio, los rid, los números de serie y las coordenadas se reemplazaron, porque el repo es público.
