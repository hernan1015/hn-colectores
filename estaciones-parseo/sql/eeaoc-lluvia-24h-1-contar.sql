-- HN AGRO · EEAOC · la lluvia de las últimas 24 h guardada como «lluvia del día»: CONTAR. SÓLO LECTURA (no cambia nada).
-- El porqué está en estaciones-parseo/fuentes/eeaoc.mjs. Las tres consultas dan sólo cantidades.

-- 1. estaciones_lecturas: qué hay para corregir.
--    a_corregir       lecturas con el valor en lluvia_dia_mm: es lo que mueve el archivo 2.
--    solo_lluvia      de ésas, las que no traen NINGUNA otra variable: no se pueden dejar en NULL (CHECK el_algo) y el archivo 2
--                     no las toca. En la muestra real del 15/11 no había ninguna.
--    en_conflicto     las que tienen los DOS valores y no coinciden. Se espera 0: con una sola, el archivo 2 aborta sin tocar nada.
--    ya_corregidas    las que ya tienen el valor en crudo (el colector nuevo, o el archivo 2).
select count(*)                                                                                      as lecturas,
       count(*) filter (where lluvia_dia_mm is not null)                                             as a_corregir,
       count(*) filter (where lluvia_dia_mm is not null
                          and num_nonnulls(temp_c, hum_pct, lluvia_mm, viento_ms, racha_ms, viento_dir_gr, presion_hpa) = 0) as solo_lluvia,
       count(*) filter (where lluvia_dia_mm is not null and crudo ? 'lluvia_24h_mm'
                          and crudo -> 'lluvia_24h_mm' is distinct from to_jsonb(lluvia_dia_mm))     as en_conflicto,
       count(*) filter (where crudo ? 'lluvia_24h_mm')                                               as ya_corregidas,
       count(distinct estacion_id) filter (where lluvia_dia_mm is not null)                          as estaciones,
       min(instante) as desde, max(instante) as hasta
  from public.estaciones_lecturas
 where red = 'EEAOC';

-- 2. estaciones_obs: ¿hay días de la EEAOC? Se espera CERO filas (el diario está apagado y no hubo relleno real).
select coalesce(origen, '(sin origen)') as origen, lluvia_origen, count(*) as filas, count(lluvia_mm) as con_lluvia,
       min(fecha) as desde, max(fecha) as hasta, min(leido_en) as primera_escritura
  from public.estaciones_obs
 where red = 'EEAOC'
 group by 1, 2 order by 1, 2;

-- 3. Qué tan seguido se va a poder cerrar el día: días y estaciones con alguna lectura a 30 min o menos de las 24:00 (03:00 UTC).
with l as (
  select estacion_id, instante, (instante at time zone 'UTC') - interval '3 hours' as ar,
         coalesce(lluvia_dia_mm, (crudo ->> 'lluvia_24h_mm')::numeric) as mm
    from public.estaciones_lecturas where red = 'EEAOC'),
dias as (select distinct estacion_id, ar::date as dia from l
          where mm is not null and ar::date < ((now() at time zone 'UTC') - interval '3 hours')::date)
select count(*) as dias_estacion,
       count(*) filter (where exists (select 1 from l where l.estacion_id = d.estacion_id and l.mm is not null
                                        and l.ar between d.dia + 1 - interval '30 minutes' and d.dia + 1 + interval '30 minutes')) as con_cierre
  from dias d;
