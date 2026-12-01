-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- HN AGRO · 0174 · LA RADIACIÓN GLOBAL INSTANTÁNEA de las estaciones (W/m²), primero la de la BCP          [1/12/2026]
-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- ⚠ PROPUESTA · NO APLICADA (pc-nanci no toca Supabase). La aplica local, como postgres, entera. OK de local: canal
--   2026-12-01_0511 (la opción (a) de docs/estaciones/bcp-radiacion.md). El número: la 0173 es la de CAN.
--   Necesita la 0161 (estaciones_lecturas).
--
-- · estaciones_lecturas.radiacion_wm2: la radiación global del MOMENTO de la lectura, en W/m². NULL = sin dato (nunca 0:
--   el 0 es «de noche, medido»). CHECK de 0 a 1.500 W/m² (la constante solar es 1.361 W/m²).
-- · La escribe el parseo de hn-colectores (estaciones-parseo, rama feat/bcp-radiacion): mientras esta columna no exista, el
--   parseo la guarda en `crudo.radiacion_wm2` y la fila entra igual (lo prueba su test con PGlite, con y sin la columna).
-- · El total del DÍA (MJ/m²) NO se guarda acá: lo calcula netlify/functions/lib/clima/radiacion-dia.mjs (trapecio, huecos
--   ≤ 1 h), detrás de la llave HN_RADIACION_MEDIDA, apagada hasta tener un mes contra NASA POWER en las 7 estaciones.
-- · Los permisos: el rol colector_estaciones ya tiene INSERT/UPDATE/SELECT sobre la tabla (0161), que cubre la columna
--   nueva; anon y authenticated siguen sin nada (RLS «sólo el maker»).
-- Idempotente.
-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regclass('public.estaciones_lecturas') is null then
    raise exception '0174: falta estaciones_lecturas (aplicar antes la 0161)';
  end if;
end $$;

alter table public.estaciones_lecturas add column if not exists radiacion_wm2 numeric;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'el_radiacion') then
    alter table public.estaciones_lecturas add constraint el_radiacion check (radiacion_wm2 is null or (radiacion_wm2 >= 0 and radiacion_wm2 <= 1500));
  end if;
end $$;
comment on column public.estaciones_lecturas.radiacion_wm2 is
  'Radiación global INSTANTÁNEA (W/m²) del momento de la lectura. NULL = sin dato. El total diario (MJ/m²) se integra fuera (trapecio, huecos ≤ 1 h).';

commit;

-- Verificación (a mano):
--   select column_name, data_type from information_schema.columns where table_name = 'estaciones_lecturas' and column_name = 'radiacion_wm2';
--   insert … radiacion_wm2 = 1600 → ERROR: el_radiacion
-- ROLLBACK (comentado a propósito):
-- alter table public.estaciones_lecturas drop constraint if exists el_radiacion, drop column if exists radiacion_wm2;
