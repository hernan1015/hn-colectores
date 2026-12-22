# Torre en vivo · USO INTERNO

Pedido del maker por el canal (`2026-12-22_1921`, `_1924` y `_1937`). Ningún dato de la torre de flujo depende de una bajada humana. El resumen de 30 min y el crudo de 10-20 Hz viajan solos al CAN. Un robot vigila las fallas y avisa.

La arquitectura, los números de volumen y costo, los umbrales con sus citas y la tabla falla × detección están en hn-cortex, en `docs/can/torre/TORRE-EN-VIVO.md`.

**Nada de esto está desplegado.** No hay workflow nuevo. El receptor es una función que hay que poner en hn-agro, y el robot corre dentro del robot de avisos (#36). Las dos cosas las decide el maker.

## Qué hay

| Archivo | Qué hace |
|---|---|
| `lib/formato.mjs` | El formato abierto, sin marca. Resumen CSV con columnas al estilo AmeriFlux. Crudo `CSV.gz`. Los dos llevan cabecera `filas=`, que detecta los archivos cortados. |
| `adaptadores/index.mjs` | Pasan cualquier formato al abierto, con un mapeo por torre: el ASCII de 4 encabezados y el CSV simple. Nunca se exige marca. |
| `lib/credenciales.mjs` | La credencial por torre. Se guarda el `sha256` del token en `TORRE_<ID>_TOKEN_SHA256`. El token de otra torre da 403. |
| `lib/receptor.mjs` | El receptor sin transporte. Hace el checksum y es idempotente: un duplicado da 200, otro contenido da 409 y un roto da 422 (se reenvía). Lleva el inventario y los pendientes. Recibe el latido con la deriva del reloj. Para el crudo grande da una URL firmada a R2. |
| `receptor-netlify.mjs` | El envoltorio como función de Netlify. **No está desplegado.** |
| `lib/almacen.mjs` | Usa el firmado SigV4 del repo (`sipan-alto-valle/lib/almacen.mjs`) y le suma la URL prefirmada, probada con el ejemplo de AWS. |
| `lib/inventario.mjs` | Lo que tendría que haber contra lo que hay. Lo que la torre no tiene queda como «sin dato». |
| `lib/qc.mjs` | El QC de cada media hora: lluvia, señal, viento de atrás, noche sin turbulencia (u*), estacionariedad, rango, y el cierre del balance por día. |
| `lib/fallas.mjs` | El robot de fallas. Primero separa comunicación de físico. Después clasifica en urgente, visita o comunicación. |
| `lib/avisos.mjs` | La interfaz con el robot de avisos (#36): incidentes externos ya diagnosticados y las líneas del resumen diario. |
| `lib/incidentes.mjs` | Una máquina mínima con las reglas de #36, sólo para el simulador. |
| `robot-torres.mjs` | La ronda de cada 30 min. Lee R2, corre el QC y el robot, y devuelve los incidentes para #36. |
| `simulador/` | Dos torres «en vivo», la sana y la enferma, con semihorarios reales de AR-CCa o una serie sintética. También mide el volumen (`volumen.mjs`). |
| `sql/torre_semihorario_PROPUESTA.sql` | Una tabla opcional para consultar desde la base. **Sin aplicar.** |

## Tests

Sin red y sin Chrome:

```
node --test torre-vivo/test/receptor.test.mjs torre-vivo/test/qc.test.mjs torre-vivo/test/fallas.test.mjs torre-vivo/test/simulador.test.mjs
node torre-vivo/test/control-negativo.mjs     # mutantes: cada uno tiene que dar rojo
```

Con los semihorarios reales (el CSV de AmeriFlux no va al repo, que es público):

```
node torre-vivo/simulador/simular.mjs --ameriflux <AMF_AR-CCa_FLUXNET_FLUXMET_HH_2012-2020_v1.3_r1.csv> --desde 2018-12-01T03:00:00Z --dias 120
```

## Variables del receptor

Son secretos de la función; nunca se imprimen:
- `TORRES_R2_CUENTA`, `TORRES_R2_ACCESS_KEY_ID`, `TORRES_R2_SECRET_ACCESS_KEY` y `TORRES_R2_DEPOSITO`. El depósito es **privado**.
- `TORRE_<ID>_TOKEN_SHA256`, una por torre.
- `TORRES_CONFIG`, una variable sin secretos. Lleva el alta, la fecha de la visita, el formato, el mapeo, el huso y el sector de atrás.

Los ids reales de las torres no van al repo.
