-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 0178 · LA RED CONAE_SH (sondas de humedad y temperatura del suelo de la CONAE, SAOCOM) EN EL CATÁLOGO COMÚN · PROPUESTA
-- 22/12/2026 · pc-nanci, pedido de local (canal 2026-12-22_2208). SIN APLICAR: la aplica local/el maker (pc-nanci no toca la base).
-- La copia de hn-colectores (estaciones-parseo/esquema/0178_…_COPIA.sql) es IGUAL a la de hn-agro (migrations/0178_…).
--
-- Qué hace (y nada más):
--   1. la fila de la red en estaciones_redes: mostrar = false (nace interna, como todas: lo decide el maker), la prioridad
--      MÁS ALTA de todas (95: entre duplicadas a < 2 km, una sonda de suelo nunca es la preferida frente a una estación del
--      aire) y la nota de los términos (datos públicos, citar a la CONAE);
--   2. CONAE_SH en la política colector_estaciones_sus_redes (estaciones y estaciones_lecturas), UNIDA con lo que ya tenía
--      (la misma forma que la 0161: se lee el arreglo de la política y se le suma la red).
-- No crea tablas ni columnas. El parseo (fuentes/conae.mjs) escribe sólo en `estaciones` (una por sitio, con los sensores en
-- metadatos.conae); a estaciones_lecturas NO escribe nada (es la atmósfera). Requiere la 0161.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
do $$
begin
  if to_regclass('public.estaciones_redes') is null then
    raise exception '0178: falta public.estaciones_redes (aplicar antes la 0161)';
  end if;
  if current_user in ('anon', 'authenticated', 'service_role', 'colector_estaciones') then
    raise exception '0178: aplicala como postgres, no como %', current_user;
  end if;
end $$;

insert into public.estaciones_redes (red, nombre, terminos, terminos_url, prioridad) values
  ('CONAE_SH', 'CONAE, red de humedad y temperatura del suelo (SAOCOM)',
   'Datos públicos (lo confirmó la CONAE al maker, 22/12/2026). Citar siempre: «Red Telemétrica de Medición de Humedad y Temperatura del Suelo – SAOCOM – ©CONAE». Nace interno: lo decide el maker.',
   'https://redsensoreshumedad.conae.gov.ar/monitoreo/', 95)
on conflict (red) do nothing;

do $$
declare
  nuevas constant text[] := array['CONAE_SH'];
  redes text[] := nuevas; expr text; p record; m text[]; actual text[];
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'estaciones'
                  and policyname = 'colector_estaciones_sus_redes') then
    raise exception '0178: falta la política colector_estaciones_sus_redes en estaciones (aplicar antes la 0147b y la 0161)';
  end if;
  for p in select pp.tablename, pp.qual, pp.with_check from pg_policies pp
            where pp.schemaname = 'public' and pp.policyname = 'colector_estaciones_sus_redes'
              and pp.tablename in ('estaciones', 'estaciones_lecturas') loop
    foreach expr in array array[p.qual, p.with_check] loop
      continue when expr is null;
      m := regexp_match(expr, '^\(red = ANY \((.*)\)\)$');
      if m is null then raise exception '0178: no entiendo la política de % (%): revisarla a mano', p.tablename, expr; end if;
      execute format('select (%s)::text[]', m[1]) into actual;
      redes := redes || actual;
    end loop;
  end loop;
  select array_agg(distinct x order by x) into redes from unnest(redes) x;
  expr := format('red = any (%L::text[])', redes);
  execute format('alter policy colector_estaciones_sus_redes on public.estaciones using (%s) with check (%s)', expr, expr);
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'estaciones_lecturas'
              and policyname = 'colector_estaciones_sus_redes') then
    execute format('alter policy colector_estaciones_sus_redes on public.estaciones_lecturas using (%s) with check (%s)', expr, expr);
  end if;
end $$;
