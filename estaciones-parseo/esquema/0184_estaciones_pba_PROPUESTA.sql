-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- HN AGRO · 0184 · Estaciones públicas de la Provincia de Buenos Aires (visor SIMPARH) y EL NIVEL DEL AGUA      [30/12/2026]
-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- ⚠ PROPUESTA · NO APLICADA (pc-nanci no toca Supabase). La aplica local, como postgres, ENTERA: va en un solo BEGIN…COMMIT.
--   El número: la última en las ramas de hn-agro al 30/12 es la 0183. Si ya se tomó la 0184, cambiar sólo el nombre.
--   Necesita la 0161 (estaciones_redes, estaciones_lecturas y las políticas del rol colector_estaciones).
--   1. la red SIMPARH_PBA, interna (mostrar = false);
--   2. la tabla estaciones_niveles: río y napa, en metros, con el cero que declare la estación (o «sin_declarar»). Aparte de
--      estaciones_lecturas porque ésa se poda a 10 días y no admite una fila sin ninguna variable del tiempo. Ésta NO se poda:
--      ~23 ríos cada 10 a 60 min y 13 napas por hora ≈ 2.500 filas por día (~0,9 millones por año);
--   3. el rol del colector puede escribir esa red (se UNE a la lista que ya tenga cada política, no pisa nada).
-- ⛔ INTERNO: anon nada; authenticated sólo si es el maker (RLS). El colector no puede borrar.
-- Idempotente.
-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regclass('public.estaciones_redes') is null or to_regclass('public.estaciones_lecturas') is null then
    raise exception '0184: falta la 0161';
  end if;
  if current_user in ('anon', 'authenticated', 'service_role', 'colector_estaciones') then
    raise exception '0184: aplicala como postgres, no como %', current_user;
  end if;
end $$;

insert into public.estaciones_redes (red, nombre, terminos, terminos_url, prioridad) values
  ('SIMPARH_PBA', 'Provincia de Buenos Aires, visor SIMPARH (ADA)',
   'Sin términos de uso de los datos ni robots.txt (30/12/2026); dato «crudo y preliminar»; el público ve 7 días: interno.',
   'https://public-map-simparh.ada.gba.gov.ar/glosario', 25)
on conflict (red) do nothing;

create table if not exists public.estaciones_niveles (
  red          text         not null,
  estacion_id  text         not null,
  cuerpo       text         not null,                  -- 'rio' (río, arroyo, canal o laguna) | 'napa'
  instante     timestamptz  not null,                  -- cuándo midió la estación
  nivel_m      numeric      not null,                  -- como lo da la fuente; la napa puede venir negativa
  referencia   text         not null,                  -- 'cota_ign' | 'sin_declarar' (cero propio: NO comparar entre estaciones)
  leido_en     timestamptz  not null,
  primary key (red, estacion_id, cuerpo, instante),
  foreign key (red, estacion_id) references public.estaciones (red, estacion_id),
  constraint en_cuerpo     check (cuerpo in ('rio', 'napa')),
  constraint en_referencia check (referencia in ('cota_ign', 'sin_declarar')),
  constraint en_nivel      check (nivel_m > -1000 and nivel_m < 1000),
  constraint en_no_futura  check (instante <= leido_en + interval '15 minutes')
);
comment on table public.estaciones_niveles is
  'Nivel del agua (río y napa) de las estaciones. Interno: RLS sólo el maker. referencia sin_declarar = cero propio de la estación: sirve para ver si sube o baja, no para comparar estaciones. No se poda.';
create index if not exists estaciones_niveles_instante_idx on public.estaciones_niveles (instante);

alter table public.estaciones_niveles enable row level security;
revoke all on table public.estaciones_niveles from anon, authenticated;
grant select on table public.estaciones_niveles to authenticated;
grant select, insert, update on table public.estaciones_niveles to colector_estaciones;
drop policy if exists solo_maker_lee on public.estaciones_niveles;
create policy solo_maker_lee on public.estaciones_niveles for select to authenticated using (public.is_maker());
drop policy if exists colector_estaciones_sus_redes on public.estaciones_niveles;
create policy colector_estaciones_sus_redes on public.estaciones_niveles for all to colector_estaciones
  using (red = 'SIMPARH_PBA') with check (red = 'SIMPARH_PBA');

-- La red nueva se suma a la lista de CADA política (mismo método de la 0161: la lista se lee del catálogo; si la forma es otra, corta).
do $$
declare p record; e text; m text[]; actual text[]; redes text[]; nueva text; n integer := 0;
begin
  for p in select pp.tablename, pp.qual, pp.with_check from pg_policies pp
            where pp.schemaname = 'public' and pp.policyname = 'colector_estaciones_sus_redes'
              and pp.tablename in ('estaciones', 'estaciones_lecturas') loop
    redes := array['SIMPARH_PBA'];
    foreach e in array array[p.qual, p.with_check] loop
      continue when e is null;
      m := regexp_match(e, '^\(red = ANY \((.*)\)\)$');
      if m is null then raise exception '0184: no entiendo la política de % (%): revisarla a mano', p.tablename, e; end if;
      execute format('select (%s)::text[]', m[1]) into actual;
      redes := redes || actual;
    end loop;
    select array_agg(distinct x order by x) into redes from unnest(redes) x;
    nueva := format('red = any (%L::text[])', redes);
    execute format('alter policy colector_estaciones_sus_redes on public.%I using (%s) with check (%s)', p.tablename, nueva, nueva);
    n := n + 1;
  end loop;
  if n <> 2 then raise exception '0184: esperaba 2 políticas colector_estaciones_sus_redes y hay %', n; end if;
end $$;

commit;

-- Verificación (a mano):
--   select red, mostrar from estaciones_redes where red = 'SIMPARH_PBA';                                  -- false
--   select tablename, qual from pg_policies where policyname = 'colector_estaciones_sus_redes';            -- las 3 con SIMPARH_PBA
-- ROLLBACK (comentado a propósito): drop table if exists public.estaciones_niveles;
--   (la red y su lugar en las políticas pueden quedar: sin el colector prendido no escriben nada)
