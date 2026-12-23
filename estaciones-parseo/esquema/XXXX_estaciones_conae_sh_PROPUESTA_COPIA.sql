-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- XXXX · LA RED CONAE_SH (sondas de humedad y temperatura del suelo de la CONAE, SAOCOM) EN EL CATÁLOGO COMÚN · PROPUESTA
-- 22/12/2026 · pc-nanci, pedido de local (canal 2026-12-22_2208). SIN APLICAR: la aplica local/el maker (pc-nanci no toca la base).
-- NÚMERO SIN ASIGNAR (XXXX): el 0178 ya está usado y aplicado; el número lo asigna local. La copia de hn-colectores
-- (estaciones-parseo/esquema/XXXX_…_COPIA.sql) es IGUAL a la de hn-agro (migrations/XXXX_…).
--
-- Qué hace (y nada más):
--   1. la fila de la red en estaciones_redes: mostrar = false (nace interna, como todas: lo decide el maker), la prioridad
--      MÁS ALTA de todas (95: entre duplicadas a < 2 km, una sonda de suelo nunca es la preferida frente a una estación del
--      aire) y la nota de los términos (datos públicos, citar a la CONAE);
--   2. CONAE_SH en la política colector_estaciones_sus_redes (estaciones y estaciones_lecturas): cada política y cada
--      expresión (USING / WITH CHECK) conserva su propio arreglo y se le suma la red, por separado (ver abajo).
-- No crea tablas ni columnas. El parseo (fuentes/conae.mjs) escribe sólo en `estaciones` (una por sitio, con los sensores en
-- metadatos.conae); a estaciones_lecturas NO escribe nada (es la atmósfera). Requiere la 0161.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
do $$
begin
  if to_regclass('public.estaciones_redes') is null then
    raise exception 'XXXX: falta public.estaciones_redes (aplicar antes la 0161)';
  end if;
  if current_user in ('anon', 'authenticated', 'service_role', 'colector_estaciones') then
    raise exception 'XXXX: aplicala como postgres, no como %', current_user;
  end if;
end $$;

insert into public.estaciones_redes (red, nombre, terminos, terminos_url, prioridad) values
  ('CONAE_SH', 'CONAE, red de humedad y temperatura del suelo (SAOCOM)',
   'Datos públicos (lo confirmó la CONAE al maker, 22/12/2026). Citar siempre: «Red Telemétrica de Medición de Humedad y Temperatura del Suelo – SAOCOM – ©CONAE». Nace interno: lo decide el maker.',
   'https://redsensoreshumedad.conae.gov.ar/monitoreo/', 95)
on conflict (red) do nothing;

-- Cada política y CADA EXPRESIÓN (USING y WITH CHECK) se extiende POR SEPARADO: se lee su propio arreglo, se le suma
-- CONAE_SH y se reescribe sólo esa expresión. Nunca se unen las redes de una tabla con las de la otra ni las de USING con
-- las de WITH CHECK (revisión n3 de Codex: unirlas podía ampliar permisos de una tabla a la otra). Una expresión ausente
-- (null) queda ausente.
create or replace function pg_temp.redes_mas(expr text, tabla text, nuevas text[]) returns text language plpgsql as $f$
declare m text[]; actual text[]; redes text[];
begin
  if expr is null then return null; end if;
  m := regexp_match(expr, '^\(red = ANY \((.*)\)\)$');
  if m is null then raise exception 'XXXX: no entiendo la política de % (%): revisarla a mano', tabla, expr; end if;
  execute format('select (%s)::text[]', m[1]) into actual;
  select array_agg(distinct x order by x) into redes from unnest(actual || nuevas) x;
  return format('red = any (%L::text[])', redes);
end $f$;

do $$
declare
  nuevas constant text[] := array['CONAE_SH'];
  p record; q text; c text;
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'estaciones'
                  and policyname = 'colector_estaciones_sus_redes') then
    raise exception 'XXXX: falta la política colector_estaciones_sus_redes en estaciones (aplicar antes la 0147b y la 0161)';
  end if;
  for p in select pp.tablename, pp.qual, pp.with_check from pg_policies pp
            where pp.schemaname = 'public' and pp.policyname = 'colector_estaciones_sus_redes'
              and pp.tablename in ('estaciones', 'estaciones_lecturas') order by pp.tablename loop
    q := pg_temp.redes_mas(p.qual, p.tablename, nuevas);
    c := pg_temp.redes_mas(p.with_check, p.tablename, nuevas);
    if q is not null then
      execute format('alter policy colector_estaciones_sus_redes on public.%I using (%s)', p.tablename, q);
    end if;
    if c is not null then
      execute format('alter policy colector_estaciones_sus_redes on public.%I with check (%s)', p.tablename, c);
    end if;
  end loop;
end $$;
