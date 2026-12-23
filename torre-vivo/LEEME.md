# Torre en vivo · USO INTERNO

Pedido del maker por el canal (`2026-12-22_1921`, `_1924` y `_1937`). Ningún dato de la torre de flujo depende de una bajada humana. El resumen de 30 min y el crudo de 10-20 Hz viajan solos al CAN. Un robot vigila las fallas y avisa.

La arquitectura, los números de volumen y costo, los umbrales con sus citas y la tabla falla × detección están en hn-cortex, en `docs/can/torre/TORRE-EN-VIVO.md`.

**Nada de esto está desplegado.** No hay workflow nuevo. El receptor es una función que hay que poner en hn-agro, y el robot corre dentro del robot de avisos (#36). Las dos cosas las decide el maker.

## Qué hay

| Archivo | Qué hace |
|---|---|
| `lib/formato.mjs` | El formato abierto, sin marca. Resumen CSV con columnas al estilo AmeriFlux. Crudo `CSV.gz`. Los dos llevan cabecera `filas=`, que detecta los archivos cortados. El crudo además tiene que **cubrir la hora**: al menos el 99 % de las muestras esperadas (hz × 3600 s) válidas, con tiempos monótonos dentro de la hora y valores numéricos en rango; si no, entra como **parcial** y sigue faltando. El nombre original se valida con una lista blanca (`nombreOriginalSeguro`). |
| `adaptadores/index.mjs` | Pasan cualquier formato al abierto, con un mapeo por torre: el ASCII de 4 encabezados y el CSV simple. Nunca se exige marca. |
| `lib/credenciales.mjs` | La credencial por torre. Se guarda el `sha256` del token en `TORRE_<ID>_TOKEN_SHA256`. El token de otra torre da 403. El token se genera con `node torre-vivo/lib/credenciales.mjs nueva <id>` (32 bytes al azar); el receptor rechaza un token débil. |
| `lib/receptor.mjs` | El receptor sin transporte. Hace el checksum y es idempotente: un duplicado da 200, otro contenido da 409, un roto da 422 (se reenvía) y un crudo que no cubre la hora da 202 «parcial». Las claves de R2 se arman sólo con partes controladas (torre, tipo, sello, sha): el nombre que manda la torre nunca entra en una clave. Lleva el inventario y los pendientes. Recibe el latido con la deriva del reloj. Para el crudo grande da una URL firmada a R2, y `/confirmar` controla el tamaño real. |
| `receptor-netlify.mjs` | El envoltorio como función de Netlify. **No está desplegado.** |
| `lib/almacen.mjs` | Usa el firmado SigV4 del repo (`sipan-alto-valle/lib/almacen.mjs`) y le suma la URL prefirmada, probada con el ejemplo de AWS. |
| `lib/inventario.mjs` | Lo que tendría que haber contra lo que hay. Lo que la torre no tiene queda como «sin dato»; un crudo parcial sigue faltando. Los pendientes van desde el último punto confirmado completo (o el alta) hasta ahora, **paginados** (`limite`, `siguiente`); con el tope operativo de días (`TORRES_PENDIENTES_DIAS_MAX`, 62) la respuesta dice `hay_mas` y nunca `faltan: []` si no miró todo. |
| `lib/qc.mjs` | El QC de cada media hora: lluvia, señal, viento de atrás, noche sin turbulencia (u*), estacionariedad, rango, y el cierre del balance por día. |
| `lib/fallas.mjs` | El robot de fallas. Primero separa comunicación de físico. Después clasifica en urgente, visita o comunicación. Si faltan las columnas que evalúan una falla, queda «no evaluada» (ni se abre ni se cierra) y el resumen lo dice. |
| `lib/avisos.mjs` | La interfaz con el robot de avisos (#36): incidentes externos ya diagnosticados y las líneas del resumen diario. |
| `lib/incidentes.mjs` | Una máquina mínima con las reglas de #36, sólo para el simulador. |
| `robot-torres.mjs` | La ronda de cada 30 min. Lee R2, corre el QC y el robot, y devuelve los incidentes para #36. «La torre habló» sólo con mediciones válidas; «datos buenos ayer» sólo si el día es ayer. |
| `simulador/` | Dos torres «en vivo», la sana y la enferma, con semihorarios reales de AR-CCa o una serie sintética. También mide el volumen (`volumen.mjs`). |
| `sql/torre_semihorario_PROPUESTA.sql` | Una tabla opcional para consultar desde la base. **Sin aplicar.** |

## Tests

Sin red y sin Chrome:

```
node --test torre-vivo/test/*.test.mjs        # incluye revision-n3(-v2..-v17).test.mjs y propiedades-fallas.test.mjs (2500 rondas + 150 QC por la ronda)
node torre-vivo/test/control-negativo.mjs     # mutantes: cada uno tiene que dar rojo
```

Lo que fijó la segunda vuelta de la revisión n3 (cada punto con su test y su mutante):

- Ventana entera sin mediciones (todo -9999): la torre está **callada**, aunque los archivos lleguen puntuales.
- Una falla se evalúa sólo con **todas** sus columnas; si no, queda «no evaluada» (ni se abre ni se cierra). La batería
  pide V_BAT en el último dato y 3 días para proyectar.
- `/pendientes` pagina los dos tipos con un cursor por tipo; un tipo recorrido entero vuelve como `terminado`, y la torre
  lo manda tal cual en la página siguiente: la paginación siempre termina y nada se pide dos veces.
- Un resumen con varias medias horas se guarda partido, una clave por sello; `leerFilas` deduplica por sello.
- El log del receptor: método, ruta normalizada y estado; nunca el pathname ni un id.
- Torre callada: sus fallas físicas van a «no evaluadas» y el resumen nunca dice «sin urgencias».
- Tokens: sólo los del generador (`hnt1.<43 al azar>.<8 de verificación>`). La verificación detecta errores de tipeo;
  el azar lo da `randomBytes` del generador (la suma es pública: no prueba el origen).

Tercera vuelta:

- El analizador ciego se da por evaluado sólo con ≥3 mediciones válidas de SIGNAL_IRGA y de DIAG_IRGA_FRAC en 2 h.
- Una falla abierta que la ronda no pudo evaluar sigue en `memoria.abiertas` (la histéresis de la batería no se pierde).
- «Datos buenos ayer» sobre las 48 medias horas esperadas: las faltantes cuentan como no buenas.
- `noEvaluadas` lleva TODO lo no evaluado con su motivo; con alguna, el resumen dice «nada urgente en lo evaluado, pero N
  SIN EVALUAR», nunca «sin urgencias».

Cuarta vuelta:

- Una sola regla de cobertura, la tabla `COBERTURA` de `lib/fallas.mjs`: cada falla declara sus columnas y el mínimo de
  mediciones VÁLIDAS de cada una en su ventana (≥3; más donde la cuenta lo pide). Sin eso, «no evaluada» con motivo y la
  abierta no se cierra. Fuera de la tabla, con su regla: clavada-<v>, reloj, cierre-cae, incoherente-satelite.
- El QC de ayer recibe la media hora anterior al día como contexto (lluvia previa), sin contarla.

Quinta vuelta, por invariantes (`test/propiedades-fallas.test.mjs` los comprueba en 2000 rondas al azar con huecos, NaN,
lluvia y escalamientos; los oráculos recalculan todo sin usar `lib/fallas.mjs`):

- I1: un código se cierra sólo si se lo miró y dio ausente. Al escalar (lente-sucia/banderas → analizador-ciego,
  sonico-descartes → sonico-ciego, bateria-baja → bateria, gabinete-humedo → gabinete-agua, reloj-deriva → reloj) el
  menor se mira igual; presente y abierto sigue abierto, presente y cerrado queda `incluidas` en el mayor. RH saturada
  no prueba que el sensor ande: clavada-RH queda no evaluada.
- I2: lo que se declara continuo exige sellos seguidos de 30 min (`consecutivas`/`continua`): contexto del QC, clavada-*,
  tríos del ruido de TA (6 tríos seguidos). La lluvia previa vale aunque la fila traiga sólo P.
- I3: la carga que anula la proyección de la batería tiene que ser posterior al último mínimo de tensión.
- I4: el satélite sólo con días de LE entero (≥44 de 48); un LE faltante nunca cuenta como cero.

Sexta vuelta:

- perdida-datos ↔ callada: cambiar de un estado de comunicación al otro no es recuperación; las dos se cierran recién
  con mediciones Y latido (una torre sin latido configurado, sólo con mediciones).
- El QC del día recibe también las filas con sólo P (contexto de lluvia; no cuentan como buenas).
- ruido-TA: los 6 tríos, seguidos en un solo segmento.
- Batería urgente abierta: la carga anula la proyección sólo si además la tensión se recupera (mínimo diario que sube o
  `bateriaCierreV` = 12,4 V).
- cierre-cae: con el último día completo lluvioso, no evaluada.
- Un NaN no es un valor (último V_BAT, deriva del reloj, inclinación, deriva de H₂O): lo encontró la propiedad.
- Las propiedades tienen oráculos propios por fuerza bruta (casilleros de media hora) y el QC se prueba a través de la
  ronda; al final exigen que cada rama se haya ejercitado.

Séptima vuelta: **el modelo de cierre cambió de raíz.**

- Un incidente abierto se cierra sólo si da verdadero su predicado EXPLÍCITO de recuperación, uno por código, en la tabla
  `RECUPERACION` de `lib/fallas.mjs`. Que la falla deje de detectarse no alcanza nunca: sin predicado verdadero, sigue
  abierto con el motivo «sin recuperación demostrada: …». Un código no abierto sin recuperación demostrada no figura
  evaluado, así que tampoco se cierra si se perdió la memoria de abiertas.
- Batería: la última tensión ≥ 12,4 V y el mínimo de las últimas 24 h ≥ 12,0 V (`bateriaCierreMinV`). Una batería que se
  estabiliza baja (12,1 → 12,0 → 11,9 → 11,9 V) sigue abierta.
- Un error al leer `latido.json` ya no es «torre sin latido»: no cierra callada ni perdida-datos.
- ruido-TA: la detección cuenta los saltos por segmento; la recuperación pide 6 tríos seguidos sin saltos.
- Un día está completo con 44 medias horas con medición; las filas de sólo lluvia no lo completan (lo encontró la propiedad).
- La propiedad es «nunca se cierra un incidente si el oráculo de recuperación da falso». El oráculo se escribió desde la
  ficha técnica (números a mano), sin importar COBERTURA ni RECUPERACION ni repetir la proyección de la batería.

Octava vuelta:

- La carga anula la proyección de la batería sólo si la tensión se recuperó (el mismo predicado que la cierra), haya o no
  incidente abierto: una carga breve con la batería cayendo ya no impide el primer aviso.
- Lo abierto que sigue abierto sin estar en las fallas (`retenidas`) sale en el resumen como «sigue abierta: sin
  recuperación demostrada»; nunca «nada urgente» ni «sin urgencias».
- La propiedad suma lo NO abierto: «nunca deja de abrirse una falla que el oráculo de detección detecta».

Novena vuelta:

- La proyección de la batería usa la pendiente robusta de Theil-Sen (mediana de las pendientes de todos los pares) sobre
  los mínimos diarios válidos de la ventana (3 a 5 ventanas móviles de 24 h), sin exigir que bajen todos los días: una
  meseta o el ruido ya no anulan una caída. Proyecta si la pendiente es de al menos −0,1 V/día (`bateriaPendienteVdia`);
  menos que eso es estable o la estación: la torre sana del simulador baja hasta −0,096 V/día en junio sin falla. El
  umbral no cambia la urgencia (con 11,8 V o más, llegar al corte en menos de 3 días ya pide −0,1 V/día). La propiedad incluye mesetas.

Décima vuelta:

- Theil-Sen usa el DÍA REAL de cada mínimo (x = días desde la ventana más vieja): si falta la ventana de un día, la
  distancia entre los que quedan no se achica (12,4 / — / 12,2 / — / 12,0 V es −0,1 V/día, no −0,2). Con menos de 3 días
  válidos la batería queda «no evaluada» con su motivo, nunca un null silencioso.
- Se proyecta con la PEOR de dos pendientes, las dos con el umbral de −0,1 V/día: la de Theil-Sen de toda la ventana
  (3 a 5 días) y la de los últimos 3 días válidos CONSECUTIVOS. Hay urgencia si cualquiera llega al corte de 11,5 V en
  menos de 3 días: 12,20 ×3 → 12,05 → 11,90 V da −0,075 en 5 días pero −0,15 en los últimos 3, unos 2,7 días al corte, y
  avisa. La de 3 días cuenta sólo para la urgencia: la visita «viene bajando» sigue con la de toda la ventana, porque en
  junio la torre sana baja −0,105 V/día durante 3 días (12,48 → 12,35 → 12,27 V, ~7 días al corte) sin falla.

Undécima vuelta:

- Se separan la pendiente y el punto de partida. La pendiente sigue saliendo sólo de ventanas COMPLETAS de 24 h (≥ 12
  lecturas); el punto de partida es el mínimo de TODAS las lecturas válidas de V_BAT de las últimas 24 h, aunque sean
  menos de 12. Días al corte = (partida − 11,5) / |pendiente|. Con una última ventana incompleta ya no se proyecta desde
  un mínimo viejo: 12,5 → 12,2 → 11,9 V y lecturas recientes en 12,6 V dan ~3,7 días, sin urgencia (antes ~1,3); 12,8 →
  … → 12,2 V y una reciente de 11,9 V con −0,2 V/día dan 2 días, urgencia (antes 3,5). Sin ninguna lectura en 24 h, la
  proyección queda «no evaluada» con su motivo.

Duodécima vuelta (seguridad de la subida directa):

- La URL de `/subida` FIRMA el Content-Length declarado (`X-Amz-SignedHeaders=content-length;host`): R2 rechaza un PUT
  de otro tamaño. El receptor anota lo declarado (`subida-declarada/<sha>.json`).
- `/confirmar` mide el objeto con HEAD ANTES de leerlo: si pasa de MAX_CRUDO (413) o no coincide con lo declarado (422), lo
  borra sin bajar el cuerpo.
- El gzip se descomprime con tope (`MAX_DESCOMPRIMIDO` = 64 MiB, `maxOutputLength` de zlib): una bomba de descompresión se
  corta al llegar al tope y se rechaza (422) sin pedir reenvío.

Decimotercera vuelta (seguridad del parseo):

- El crudo se parsea LÍNEA POR LÍNEA sobre el búfer descomprimido, sin un split global ni el texto entero: la cabecera se
  valida primero (inválida: 422 sin seguir), y se corta apenas pasa las filas declaradas o una fila no tiene las columnas.
- Topes con la cuenta: la fila más larga posible del crudo canónico es de 233 bytes (SEG con 3 decimales y 9 números de JS
  de hasta 24 caracteres) → `MAX_LINEA` = 256; `MAX_FILAS` = 100 Hz × 3600 s + 1 % = 363 600; `MAX_DESCOMPRIMIDO` ≥
  363 602 × 257 = 93,4 MB → 96 MiB (64 MiB no alcanzaba para un crudo válido de 100 Hz con números largos). Pasado
  cualquiera: 422 con motivo, sin pedir reenvío.
- El resumen (≤ 4 MB por /archivo) cuenta sus fines de línea sobre los bytes antes de partirlo: más de 100 000 → 422.

Con los semihorarios reales (el CSV de AmeriFlux no va al repo, que es público):

```
node torre-vivo/simulador/simular.mjs --ameriflux <AMF_AR-CCa_FLUXNET_FLUXMET_HH_2012-2020_v1.3_r1.csv> --desde 2018-12-01T03:00:00Z --dias 120
```

## Topes de entrada

Barrido de las vueltas 14 y 15: cada entrada que controla la torre o el cliente, con su tope y el test que lo prueba. Los
marcados con † fallan con el commit anterior a su vuelta (3d6034a o cbe6265). Pasado un tope: 413, 422 o 429 con motivo y,
si reenviar no lo arregla, `reenviar: false`. La COTA de todo lo fechado es siempre max(alta, hoy − 1100 días)
(`lib/inventario.mjs:25`).

| Entrada | Dónde | Tope | Test |
|---|---|---|---|
| Cuerpo del pedido (Netlify) | `receptor-netlify.mjs:29` | se lee en trozos y se corta pasado MAX_DIRECTO (4 MB), aunque mientan el Content-Length | revision-n3-v14 † |
| Cuerpo JSON (subida, confirmar, sin-dato, latido) | `lib/receptor.mjs:185` | MAX_JSON = 256 KB antes de `JSON.parse` | revision-n3-v14 † |
| Cuerpo de /archivo | `lib/receptor.mjs:189` | MAX_DIRECTO (4 MB); más, a /subida | receptor |
| x-torre, Authorization | `lib/credenciales.mjs:54-55` | ID_TORRE (regex) y token de 1 a 256 caracteres | receptor, revision-n3 |
| Nombre original (?nombre=) | `lib/receptor.mjs:50` | lista blanca, hasta 100 caracteres | revision-n3 |
| x-formato | `lib/receptor.mjs:59` | sólo adaptadores propios (`Object.hasOwn`) | revision-n3-v14 (endurecimiento: con 3d6034a ya daba 400) |
| Fecha del archivo | `lib/receptor.mjs:70` | entre la cota (1 día de tolerancia) y ahora + 2 h | revision-n3-v14 † |
| Fecha de CADA fila de un resumen múltiple | `lib/receptor.mjs:87` | ninguna anterior a la cota; si hay, no se guarda ninguna | revision-n3-v15 † |
| Crudo parcial | `lib/receptor.mjs:78` | UNA clave por sello (la variante nueva reemplaza; el sha va en `<sello>.sha`) | revision-n3-v15 † |
| Adaptadores (CSV de datalogger) | `adaptadores/index.mjs:20` | antes del split: MAX_FILAS_RESUMEN + encabezados líneas y MAX_LINEA_ADAPTADOR = 8192 bytes | revision-n3-v14 † |
| Resumen canónico | `lib/formato.mjs:136-149` | antes del split: 2976 + 2 líneas (62 días de medias horas), 1024 bytes por línea, filas= ≤ 2976 | revision-n3-v13, revision-n3-v14 † |
| Escrituras de un resumen múltiple | `lib/receptor.mjs:124` | una por media hora: como mucho 2976 por pedido | revision-n3-v14 † |
| /subida: bytes | `lib/receptor.mjs:196` | entero en (0, MAX_CRUDO = 200 MB] | receptor |
| /subida: subidas sin confirmar | `lib/receptor.mjs:148, 202` | vencen con la URL (15 min) + 5 min; cada /subida y /confirmar borra las vencidas (declaración y entrada); como mucho 20 vivas (429) | revision-n3-v15 † |
| PUT firmado | `lib/almacen.mjs:48` | la URL firma el Content-Length declarado | revision-n3-v12 |
| /confirmar | `lib/receptor.mjs:215` | HEAD antes de leer: ≤ MAX_CRUDO e igual a lo declarado | revision-n3-v12 |
| gzip del crudo | `lib/formato.mjs:221` | maxOutputLength = MAX_DESCOMPRIMIDO (96 MiB) | revision-n3-v12, -v13 |
| Parseo del crudo | `lib/formato.mjs:230-251` | línea por línea; MAX_LINEA = 256, MAX_FILAS = 363 600, corta al pasar filas= | revision-n3-v13 |
| /pendientes: desde_resumen, desde_crudo | `lib/receptor.mjs:232` | sello válido y no anterior a la cota | revision-n3-v14 † |
| /pendientes: ¿queda algo por mirar? | `lib/inventario.mjs:50` | aritmético (`hayEsperado`), sin armar los períodos | revision-n3-v14 † |
| /pendientes: días por pedido | `lib/inventario.mjs:141` | 62 por defecto; ni TORRES_PENDIENTES_DIAS_MAX pasa de 366 | revision-n3-v14 † |
| /pendientes: limite | `lib/inventario.mjs:140` | 1 a 2000 faltantes; `esperados` cuenta sólo lo procesado en la página | revision-n3, revision-n3-v16 † |
| /pendientes: arranque sin cursor | `lib/inventario.mjs:159` | nunca antes de la cota (así «siguiente» siempre se puede volver a pedir) | revision-n3-v14, revision-n3-v15 † |
| LISTADOS de prefijos en un pedido | `lib/inventario.mjs:31` (`listarAcotado`), `lib/almacen.mjs:53` (R2 con max-keys) | como mucho MAX_LISTADO = 500 objetos por llamada; si hay más, «listado_incompleto» y lo no listado cuenta como faltante (`lib/inventario.mjs:169`) | revision-n3-v15 † |
| — presentes por día (resumen, crudo, crudo-parcial) | `lib/inventario.mjs:59` | un listado acotado por día (un día legítimo: 48 / 24 / 24) | revision-n3-v15 † |
| — sin-dato | `lib/inventario.mjs:75` | un listado acotado por DÍA del rango del pedido (antes, todo el prefijo) | revision-n3-v15 |
| — primer objeto (torre sin alta ni punto) | `lib/inventario.mjs:118` | los 10 primeros (el listado viene ordenado por día), nunca la historia entera | revision-n3-v15 |
| — subidas declaradas | `lib/receptor.mjs:148` | 40 por llamada (el doble de las vivas permitidas) | revision-n3-v15 † |
| — resúmenes del robot | `robot-torres.mjs:38` | un listado acotado por día; si se corta, la torre queda NO EVALUADA («listado incompleto»): no cierra incidentes, no dice «sin urgencias», no calcula el QC, no arma su línea de base y no entra en la referencia de CO₂ de las demás (`robot-torres.mjs:77,95`) | revision-n3-v15, revision-n3-v16 †, revision-n3-v17 † |
| /sin-dato: nombres | `lib/receptor.mjs:246` | ≤ 2000 por pedido y sólo entre la cota y ahora; los repetidos del pedido se anotan una vez | revision-n3-v14 †, revision-n3-v17 † |
| /latido | `lib/receptor.mjs:256` | 3 campos numéricos y la deriva; el resto se descarta | receptor |

Quedan acotados POR PEDIDO pero no entre pedidos (falta un límite de tasa, que va en la plataforma, no en este código):
cada rechazo escribe un objeto en `rechazos/` (`lib/receptor.mjs:164`), y `conflictos/` y `original/` guardan una copia
por contenido distinto. Ninguno de esos tres prefijos se lista durante un pedido. El simulador no va a producción.

### Contadores que devuelve el receptor (revisados en la v17)

Criterio: cada contador cuenta lo EFECTIVAMENTE hecho en ese pedido, no lo pedido. Revisados uno por uno:

| Respuesta | Contador | Qué cuenta | Dónde |
|---|---|---|---|
| /sin-dato | `anotados` | marcas escritas de verdad (`escribir` con `soloSiNoExiste` devolvió true); un reintento da 0 (antes contaba los nombres válidos: reintento → 1, repetido → 2) | `lib/receptor.mjs:252`, revision-n3-v17 † |
| /sin-dato | `ya_existian` | nombres válidos (sin repetir) cuya marca ya estaba | ídem |
| /sin-dato | `repetidos`, `descartados` | repetidos dentro del pedido (se anotan una vez) y nombres inválidos, de otra torre, anteriores a la cota o del futuro | ídem |
| /archivo, resumen múltiple | `medias_horas` | filas del archivo; no hay repetidas porque `validar` exige filas consecutivas (422) | `lib/receptor.mjs:142` |
| /archivo, resumen múltiple | `nuevos`, `duplicados`, `conflictos` | por media hora: escrita ahora / ya estaba igual / ya estaba con otro valor (copia aparte); suman `medias_horas` | `lib/receptor.mjs:124`, revision-n3-v2 |
| /archivo | `duplicado` | individual: `escribir` no escribió y el contenido coincide; parcial: el sha guardado es el mismo (no se reescribe); múltiple: ninguna media hora nueva ni en conflicto | `lib/receptor.mjs:82,97,142` |
| /pendientes | `esperados`, `presentes`, `sin_dato`, `faltan`, `parciales` | sólo los períodos procesados en ESTA página (el corte por `limite` va antes de contar); `presentes` + `sin_dato` + `faltan` = `esperados` | `lib/inventario.mjs:174`, revision-n3-v16 † |
| /subida | (vivas, interno) | subidas declaradas no vencidas; si el listado se corta cuenta como lleno (429) | `lib/receptor.mjs:148`, revision-n3-v15 † |

Los rechazos no se cuentan en ninguna respuesta: cada uno es un objeto en `rechazos/` (ver arriba).

## Variables del receptor

Son secretos de la función; nunca se imprimen:
- `TORRES_R2_CUENTA`, `TORRES_R2_ACCESS_KEY_ID`, `TORRES_R2_SECRET_ACCESS_KEY` y `TORRES_R2_DEPOSITO`. El depósito es **privado**.
- `TORRE_<ID>_TOKEN_SHA256`, una por torre.
- `TORRES_CONFIG`, una variable sin secretos. Lleva el alta (obligatoria: los pendientes arrancan ahí), la fecha de la visita, el formato, el mapeo, el huso, el sector de atrás y, opcional, `crudoHz` (si viene, el crudo tiene que coincidir). `crudoSegundos` existe sólo para el simulador.
- `TORRES_PENDIENTES_DIAS_MAX`, opcional: días listados por tipo en cada pedido de pendientes (62 por defecto).

Los ids reales de las torres no van al repo.
