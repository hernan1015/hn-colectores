# hn-colectores

Recolectores programados de HN AGRO (GitHub Actions). **Este repositorio sólo tiene los programas: no guarda ningún dato.**
Lo que bajan se guarda en un repositorio privado (permiso limitado a ese repositorio) y no se publica.

| Tarea | Cada cuánto | Fuente |
|---|---|---|
| colector-radar | cada hora | radares SINARAME (imágenes; uso interno, no se publican) |
| colector-inundacion | 2 veces por día | NASA LANCE (MODIS/VIIRS), con token de Earthdata |
| colector-smap | diario | NASA SMAP L4, con token de Earthdata |
| colector-lagunas | lunes | NASA SWOT (Hydrocron) |
| colector-imerg | diario | NASA IMERG-Late (lluvia satelital), con token de Earthdata |
| colector-imerg-pendientes | cada hora (apagado hasta que la variable IMERG_PENDIENTES_ON sea «si»; ver imerg-pendientes/imerg-pendientes.workflow.yml.txt) | NASA IMERG-Final por celda (Giovanni), con token de Earthdata: la serie desde 2000 de las celdas que la app tiene pendientes, de a una por vez y como mucho 2 por corrida |
| colector-sipan-alto-valle | cada 6 h (apagado hasta SIPAN_ON=si; ver sipan-alto-valle/LEEME.md) | red agrometeorológica del INTA EEA Alto Valle (uso interno; los datos van a la base y a R2 privado) |
| parseo-estaciones | al terminar cada cadena de colector-estaciones-privadas (apagado hasta ESTACIONES_PARSEO_ON=si; el workflow va como estaciones-parseo/estaciones-parseo.workflow.yml.txt) | las rondas de las estaciones internas que ya están en R2 (sólo lectura) → la base (uso interno; el log, sólo cantidades) |
| medicion-heladas-sipan | diario 09:41 AR (apagado hasta SIPAN_ON=si) | pronóstico de mínima de SATCHI (Open-Meteo) contra la noche observada en el SIPAN |
| vigia-satchi | cada 15 min (apagado hasta que la variable SATCHI_VIGIA_ON sea «si»; ver vigia/LEEME.md) | SATCHI público (crecidas y focos de calor): manda un mail si hay algo nuevo |
| granizo-archivo | cada 10 min (apagado hasta que la variable GRANIZO_ARCHIVO_ON sea «si»; ver granizo-archivo/PRENDER.md) | SATCHI público (granizo en vivo): cada barrido, entero, a una release diaria del repo privado |
| granizo-frescura | cada 20 min (con la misma variable) | el archivo de granizo: manda un mail si en 40 min no se guardó nada |
| granizo-beta-fase-b | a mano, un caso por corrida (apagado hasta GRANIZO_BETA_B_ON=si; ver granizo-beta-fase-b/LEEME.md) | medición 226 (P2 del granizo β) con GOES de S3 de NOAA: sólo métricas por celda e instante, como artefacto; nada a la app |
| colector-gremlin | cada 10 min (apagado hasta que la variable GREMLIN_ON sea «si»; ver gremlin/LEEME.md) | GREMLIN (CIRA/RAMMB SLIDER, GOES-19): radar sintético, no es radar. Las 9 teselas de la Argentina al zoom nativo (2 km), a R2 privado, para validarlo contra el granizo y el radar |
| colector-metar | cada 30 min (apagado hasta que la variable METAR_ON sea «si»; ver metar/LEEME.md) | METAR/SPECI de los 93 aeropuertos argentinos (aviationweather.gov, NOAA), un pedido por corrida: el crudo y el granizo (GR/GS) parseado a R2 privado, y las últimas 24 h a un depósito público para SATCHI. Idea de familygw/chusmeteo (MIT) |
| metar-validacion | a mano | la tabla del ojo del granizo contra los METAR con GR/GS (≤ 30 km, ±30 min), a R2 privado |
| colector-conae-sondas | cada hora (apagado hasta que la variable CONAE_SONDAS_ON sea «si»; el workflow va como conae-sondas/conae-sondas.workflow.yml.txt; ver conae-sondas/LEEME.md) | Red Telemétrica de Humedad y Temperatura del Suelo (SAOCOM, ©CONAE; datos públicos, se cita «CONAE»): la tabla de la última lectura de cada sensor, cada hora, y una vez por día la serie de los activos, de a un pedido, a R2 privado, con el QC (imposibles marcados, nunca usados) |

Los registros de cada corrida muestran sólo cantidades.
