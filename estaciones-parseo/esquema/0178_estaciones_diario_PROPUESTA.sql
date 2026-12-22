-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- HN AGRO · 0178 · LA HISTORIA DE LAS ESTACIONES: el resumen DIARIO de todas las redes de estaciones-privadas en
--                  estaciones_obs (directiva 138b, pedido del maker del 22/12/2026).                [22/12/2026]
-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- ⚠ PROPUESTA · NO APLICADA. La corre el MAKER en el editor SQL de Supabase, ENTERA, como postgres. Un solo bloque
--   BEGIN … COMMIT: si cualquier chequeo falla, se deshace todo (no queda nada a medias).
--   Necesita, ya aplicadas: 0110 (estaciones_obs), 0147 (muestreo_min, registros_*, tmin_noche_*, rad_*, lluvia_origen),
--   0147b (el rol colector_estaciones y sus políticas) y 0161 (las redes del parseo). Si falta alguna, ABORTA.
--   El número: la última en main es la 0176; la 0177 la tiene nube/snih-nea (22/12). Esta es la 0178.
--   El código que la usa: hn-colectores, estaciones-parseo/diario.mjs (rama feat/historia-estaciones). MIENTRAS ESTA
--   MIGRACIÓN NO ESTÉ, ESE CÓDIGO NO ESCRIBE NADA (mira las columnas y sale con «esquema_0178_sin_aplicar»).
--
-- ADITIVA: sólo agrega columnas NULLables (o con default), CHECKs nuevos, amplía un CHECK y amplía las listas del rol.
--   No cambia ni borra ninguna fila. Los escritores de hoy (SNIH: snih-lecturas-background y snih-toma; SIPAN) nombran sus
--   columnas en el INSERT y siguen igual. Los lectores de hoy (can-clima, clima-medido, 0172/0175, validar-lluvia) leen
--   columnas que ya existían y siguen igual.
--
-- Columnas nuevas de estaciones_obs (NULL = no hay dato; NUNCA 0 por falta):
--   hueco            true = día SIN NINGUNA lectura válida entre el primer y el último día con dato de la estación. Todas
--                    las variables en NULL (lo exige un CHECK). Nunca se rellena.
--   origen           qué armó la fila: 'r2_rondas_v1' (el diario de hn-colectores). NULL = los escritores de antes (SNIH,
--                    SIPAN). El diario NUNCA pisa una fila con otro origen.
--   lecturas_n       lecturas con algún dato en el día (deduplicadas por instante). Sirve para no pisar un día más completo.
--   temp_media_c     la media de las casillas de muestreo con temperatura (MUESTREADA, como tmin_c/tmax_c: ver muestreo_min).
--   hum_media_pct, hum_min_pct, hum_max_pct     la HR del día (de las lecturas muestreadas).
--   viento_medio_ms  la media de las lecturas de viento (m/s) · racha_max_ms: la mayor racha leída (m/s).
--   lluvia_completa  true = la lluvia del día cubre el día entero (acumulado leído en la última hora del día, registros
--                    que cubren ≥ 95 %, o el total de 9 a 9 de la fuente); false = es un PISO (falta parte del día).
--   lluvia_origen    (ya existía) se amplía con 'total_diario_fuente' (INA, «precipitación diaria 12Z», de 9 a 9: la fila
--                    lleva hora_corte = 09:00, misma convención que el SNIH; las temperaturas siguen siendo de 00 a 24).
--
-- El rol colector_estaciones puede escribir estaciones_obs de TODAS las redes del parseo (la 0147b le dejaba sólo
-- INTA_SIPAN_AV y WEATHERLINK_PUB) y anotar el proceso 'estaciones_diario' en registro_procesos. Sin DELETE: sigue igual.
-- ⛔ INTERNO: no cambia nada de quién LEE estaciones_obs (RLS activa sin políticas para anon/authenticated; la app llega por
--   las functions con el pool). Las WeatherLink siguen sin poder mostrarse (CHECK de la 0161 sobre estaciones).
-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- ── 0. Chequeos previos y CONTEO ANTES ─────────────────────────────────────────────────────────────────────────
do $$
declare faltan text[];
begin
  if current_user in ('anon', 'authenticated', 'service_role', 'colector_estaciones') then
    raise exception '0178: aplicala como postgres, no como %', current_user;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'colector_estaciones') then
    raise exception '0178: falta el rol colector_estaciones (0147b)';
  end if;
  if to_regclass('public.estaciones_obs') is null or to_regclass('public.estaciones_lecturas') is null
     or to_regclass('public.registro_procesos') is null then
    raise exception '0178: faltan estaciones_obs (0110), estaciones_lecturas (0161) o registro_procesos (0075)';
  end if;
  select array_agg(c) into faltan from unnest(array['muestreo_min', 'registros_validos', 'registros_esperados', 'tmin_noche_c',
         'tmin_noche_en', 'noche_registros', 'noche_esperados', 'rad_mj_m2', 'rad_registros', 'lluvia_origen', 'horas_validas', 'hora_corte']) c
   where not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'estaciones_obs' and column_name = c);
  if faltan is not null then raise exception '0178: a estaciones_obs le faltan columnas de la 0147: %', faltan; end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'estaciones_obs' and policyname = 'colector_estaciones_sus_redes') then
    raise exception '0178: falta la política colector_estaciones_sus_redes en estaciones_obs (0147b)';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'estaciones_obs_lluvia_origen') then
    raise exception '0178: falta el CHECK estaciones_obs_lluvia_origen (0147)';
  end if;
end $$;

create temp table _0178_antes on commit drop as
  select red, count(*)::bigint as n, count(lluvia_mm)::bigint as con_lluvia, count(tmin_c)::bigint as con_tmin
    from public.estaciones_obs group by red;
-- el conteo ANTES queda a la vista en el resultado del editor:
select 'antes' as momento, red, n, con_lluvia, con_tmin from _0178_antes order by red;

-- ── 1. Las columnas nuevas ─────────────────────────────────────────────────────────────────────────────────────
alter table public.estaciones_obs add column if not exists hueco            boolean not null default false;
alter table public.estaciones_obs add column if not exists origen           text;
alter table public.estaciones_obs add column if not exists lecturas_n       smallint;
alter table public.estaciones_obs add column if not exists temp_media_c     numeric;
alter table public.estaciones_obs add column if not exists hum_media_pct    numeric;
alter table public.estaciones_obs add column if not exists hum_min_pct      numeric;
alter table public.estaciones_obs add column if not exists hum_max_pct      numeric;
alter table public.estaciones_obs add column if not exists viento_medio_ms  numeric;
alter table public.estaciones_obs add column if not exists racha_max_ms     numeric;
alter table public.estaciones_obs add column if not exists lluvia_completa  boolean;

-- ── 2. Los CHECK ───────────────────────────────────────────────────────────────────────────────────────────────
do $$
begin
  -- lluvia_origen: los dos de la 0147 + el total de 9 a 9 de la fuente
  alter table public.estaciones_obs drop constraint estaciones_obs_lluvia_origen;
  alter table public.estaciones_obs add constraint estaciones_obs_lluvia_origen
    check (lluvia_origen is null or lluvia_origen in ('suma_registros', 'acumulado_consola', 'total_diario_fuente'));
  if not exists (select 1 from pg_constraint where conname = 'estaciones_obs_hueco_vacio') then
    alter table public.estaciones_obs add constraint estaciones_obs_hueco_vacio check (not hueco or (
      tmin_c is null and tmax_c is null and temp_media_c is null and lluvia_mm is null and hum_media_pct is null and hum_min_pct is null
      and hum_max_pct is null and viento_medio_ms is null and racha_max_ms is null and rad_mj_m2 is null and tmin_noche_c is null
      and coalesce(registros_validos, 0) = 0 and coalesce(lecturas_n, 0) = 0));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'estaciones_obs_origen_forma') then
    alter table public.estaciones_obs add constraint estaciones_obs_origen_forma check (origen is null or origen ~ '^[a-z0-9_]{1,40}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'estaciones_obs_diario_rangos') then
    alter table public.estaciones_obs add constraint estaciones_obs_diario_rangos check (
      (temp_media_c is null or (temp_media_c > -40 and temp_media_c < 60))
      and (hum_media_pct is null or (hum_media_pct > 0 and hum_media_pct <= 100))
      and (hum_min_pct is null or (hum_min_pct > 0 and hum_min_pct <= 100))
      and (hum_max_pct is null or (hum_max_pct > 0 and hum_max_pct <= 100))
      and (viento_medio_ms is null or (viento_medio_ms >= 0 and viento_medio_ms < 100))
      and (racha_max_ms is null or (racha_max_ms >= 0 and racha_max_ms < 100))
      and (lecturas_n is null or lecturas_n >= 0));
  end if;
  -- el diario: la lluvia y su origen van juntos (las filas viejas, origen NULL, no se miran)
  if not exists (select 1 from pg_constraint where conname = 'estaciones_obs_diario_lluvia') then
    alter table public.estaciones_obs add constraint estaciones_obs_diario_lluvia check (
      origen is null or ((lluvia_mm is null) = (lluvia_origen is null) and (lluvia_mm is null) = (lluvia_completa is null)));
  end if;
end $$;

comment on column public.estaciones_obs.hueco is
  'true = día sin ninguna lectura válida entre el primer y el último día con dato de la estación (todo NULL, nunca rellenado).';
comment on column public.estaciones_obs.origen is
  'Quién armó la fila: r2_rondas_v1 = el diario de hn-colectores (estaciones-parseo/diario.mjs). NULL = escritores anteriores (SNIH, SIPAN).';
comment on column public.estaciones_obs.lluvia_completa is
  'true = la lluvia cubre el día entero; false = es un piso (faltó parte del día). NULL = sin lluvia.';
comment on column public.estaciones_obs.temp_media_c is
  'Media de las casillas de muestreo_min con temperatura (muestreada, como tmin_c/tmax_c).';

-- ── 3. El rol del colector: todas las redes del parseo en estaciones_obs, y el proceso estaciones_diario ─────────
do $$
declare
  nuevas constant text[] := array['WEATHERLINK_PUB', 'WEATHERCLOUD_PUB', 'SIGA_RT', 'EEAOC', 'DACC_MZA', 'REM_SL',
                                  'BCP_RT', 'ER_HIDRAULICA', 'INA_ALERTA'];
  redes text[] := nuevas; expr text; m text[]; actual text[]; procesos text[] := array['estaciones_diario'];
begin
  for expr in select x from pg_policies pp, unnest(array[pp.qual, pp.with_check]) x
               where pp.schemaname = 'public' and pp.tablename = 'estaciones_obs' and pp.policyname = 'colector_estaciones_sus_redes' loop
    continue when expr is null;
    m := regexp_match(expr, '^\(red = ANY \((.*)\)\)$');
    if m is null then raise exception '0178: no entiendo la política de estaciones_obs (%): revisarla a mano', expr; end if;
    execute format('select (%s)::text[]', m[1]) into actual;
    redes := redes || actual;
  end loop;
  select array_agg(distinct x order by x) into redes from unnest(redes) x;
  expr := format('red = any (%L::text[])', redes);
  execute format('alter policy colector_estaciones_sus_redes on public.estaciones_obs using (%s) with check (%s)', expr, expr);

  select pp.with_check into expr from pg_policies pp
   where pp.schemaname = 'public' and pp.tablename = 'registro_procesos' and pp.policyname = 'colector_estaciones_sus_procesos';
  m := regexp_match(coalesce(expr, ''), '^\(proceso = ANY \((.*)\)\)$');
  if m is null then raise exception '0178: no entiendo la política de registro_procesos (%): revisarla a mano', expr; end if;
  execute format('select (%s)::text[]', m[1]) into actual;
  select array_agg(distinct x order by x) into procesos from unnest(procesos || actual) x;
  execute format('alter policy colector_estaciones_sus_procesos on public.registro_procesos with check (proceso = any (%L::text[]))', procesos);
end $$;
-- (los grants select/insert/update del rol sobre estaciones_obs ya están desde la 0147b; se repiten por si acaso, sin DELETE)
grant select, insert, update on table public.estaciones_obs to colector_estaciones;

-- ── 4. CONTEO DESPUÉS y chequeos que abortan ───────────────────────────────────────────────────────────────────
do $$
declare d record; n_cols int; pol text;
begin
  -- ninguna fila se perdió ni cambió de contenido en lluvia/tmin
  for d in select coalesce(a.red, b.red) as red, a.n as antes, b.n as despues, a.con_lluvia as ll_a, b.con_lluvia as ll_d, a.con_tmin as t_a, b.con_tmin as t_d
             from _0178_antes a full join (select red, count(*)::bigint as n, count(lluvia_mm)::bigint as con_lluvia, count(tmin_c)::bigint as con_tmin
                                             from public.estaciones_obs group by red) b using (red) loop
    if d.antes is distinct from d.despues or d.ll_a is distinct from d.ll_d or d.t_a is distinct from d.t_d then
      raise exception '0178: cambió el conteo de estaciones_obs en la red % (% → % filas): se deshace todo', d.red, d.antes, d.despues;
    end if;
  end loop;
  if exists (select 1 from public.estaciones_obs where hueco) then raise exception '0178: hay filas con hueco = true recién creada la columna'; end if;
  select count(*) into n_cols from information_schema.columns where table_schema = 'public' and table_name = 'estaciones_obs'
     and column_name in ('hueco', 'origen', 'lecturas_n', 'temp_media_c', 'hum_media_pct', 'hum_min_pct', 'hum_max_pct', 'viento_medio_ms',
                         'racha_max_ms', 'lluvia_completa');
  if n_cols <> 10 then raise exception '0178: faltan columnas nuevas (% de 10)', n_cols; end if;
  select qual into pol from pg_policies where schemaname = 'public' and tablename = 'estaciones_obs' and policyname = 'colector_estaciones_sus_redes';
  if pol not like '%INA_ALERTA%' or pol not like '%WEATHERLINK_PUB%' or pol not like '%INTA_SIPAN_AV%' then
    raise exception '0178: la política de estaciones_obs no quedó con todas las redes';
  end if;
  select with_check into pol from pg_policies where schemaname = 'public' and tablename = 'registro_procesos' and policyname = 'colector_estaciones_sus_procesos';
  if pol not like '%estaciones_diario%' or pol not like '%estaciones_parseo%' then
    raise exception '0178: la política de registro_procesos no quedó con estaciones_diario y estaciones_parseo';
  end if;
  -- anon y authenticated siguen sin permisos sobre estaciones_obs
  if has_table_privilege('anon', 'public.estaciones_obs', 'select') or has_table_privilege('authenticated', 'public.estaciones_obs', 'select') then
    raise exception '0178: anon o authenticated pueden leer estaciones_obs: no debería';
  end if;
  -- y el rol sigue SIN delete
  if has_table_privilege('colector_estaciones', 'public.estaciones_obs', 'delete') then
    raise exception '0178: el rol colector_estaciones puede borrar estaciones_obs: no debería';
  end if;
end $$;

select 'despues' as momento, red, count(*) as n, count(lluvia_mm) as con_lluvia, count(tmin_c) as con_tmin
  from public.estaciones_obs group by red order by red;

commit;

-- Verificación (a mano, después):
--   select column_name from information_schema.columns where table_name = 'estaciones_obs' order by ordinal_position;
--   select qual from pg_policies where tablename = 'estaciones_obs' and policyname = 'colector_estaciones_sus_redes';
--   -- después de la primera corrida del diario (≤ 1 día) o del relleno:
--   select red, count(*) filter (where not hueco) as dias, count(*) filter (where hueco) as huecos, min(fecha), max(fecha)
--     from estaciones_obs where origen = 'r2_rondas_v1' group by red order by red;
--
-- ROLLBACK (comentado a propósito; borra lo que haya escrito el diario en esas columnas):
-- alter table public.estaciones_obs drop constraint if exists estaciones_obs_hueco_vacio, drop constraint if exists estaciones_obs_origen_forma,
--   drop constraint if exists estaciones_obs_diario_rangos, drop constraint if exists estaciones_obs_diario_lluvia;
-- alter table public.estaciones_obs drop column if exists hueco, drop column if exists origen, drop column if exists lecturas_n,
--   drop column if exists temp_media_c, drop column if exists hum_media_pct, drop column if exists hum_min_pct, drop column if exists hum_max_pct,
--   drop column if exists viento_medio_ms, drop column if exists racha_max_ms, drop column if exists lluvia_completa;
-- (la lista de redes de la política y el CHECK de lluvia_origen se pueden dejar: son más amplios, no rompen nada)
