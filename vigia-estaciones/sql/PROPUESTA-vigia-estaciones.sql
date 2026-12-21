-- HN AGRO · vigía de estaciones · PROPUESTA · SIN APLICAR. La aplica local por el editor de Supabase (el número de
-- migración lo pone local: acá no se reserva prefijo). Idempotente: se puede correr dos veces.
--
-- 1) EL LATIDO: el vigía (rol colector_estaciones, el de SIPAN_PG_URL) deja una fila por corrida en registro_procesos con
--    proceso = 'vigia_estaciones'. La política del rol sólo deja insertar sus procesos (0147b + 0161): se le SUMA éste, con
--    el mismo método de la 0161 (se lee la lista que ya tiene y se une). Sin esto, la corrida sigue (no corta), pero el
--    latido no queda y doctor-latido va a decir «el vigía de estaciones está mudo» — que es justamente el aviso correcto.
-- 2) DOS ÍNDICES para que las consultas del vigía (cada 30 min) no recorran la tabla: max(leido_en) por red y las ventanas de
--    instante por red. La PK (red, estacion_id, instante) no sirve para «por red, ordenado por instante/leido_en».
--    Medir antes con explain (ver abajo); con ~600 mil filas (10 días) no es urgente, pero es barato.
begin;

do $$
declare expr text; m text[]; actual text[]; procesos text[];
begin
  select pp.with_check into expr from pg_policies pp
   where pp.schemaname = 'public' and pp.tablename = 'registro_procesos' and pp.policyname = 'colector_estaciones_sus_procesos';
  m := regexp_match(coalesce(expr, ''), '^\(proceso = ANY \((.*)\)\)$');
  if m is null then raise exception 'vigia-estaciones: no entiendo la política de registro_procesos (%): revisarla a mano', expr; end if;
  execute format('select (%s)::text[]', m[1]) into actual;
  select array_agg(distinct x order by x) into procesos from unnest(actual || array['vigia_estaciones']) x;
  execute format('alter policy colector_estaciones_sus_procesos on public.registro_procesos with check (proceso = any (%L::text[]))', procesos);
end $$;

commit;

-- Los índices van FUERA de la transacción (concurrently no corre dentro de una).
create index concurrently if not exists estaciones_lecturas_red_leido on public.estaciones_lecturas (red, leido_en desc);
create index concurrently if not exists estaciones_lecturas_red_instante on public.estaciones_lecturas (red, instante desc);

-- Verificación (a mano, después de aplicar):
--   select with_check from pg_policies where policyname = 'colector_estaciones_sus_procesos';   -- tiene que tener vigia_estaciones
--   explain analyze select red, max(leido_en) from public.estaciones_lecturas
--     where red = any (array['WEATHERLINK_PUB','SIGA_RT','INA_ALERTA','REM_SL','EEAOC','BCP_RT','ER_HIDRAULICA','DACC_MZA']) group by red;
--   select creado_at, ok from registro_procesos where proceso = 'vigia_estaciones' order by creado_at desc limit 3;   -- tras la 1.ª corrida
-- Para deshacer: volver a correr el bloque de arriba quitando 'vigia_estaciones' del arreglo, y
--   drop index concurrently if exists estaciones_lecturas_red_leido; drop index concurrently if exists estaciones_lecturas_red_instante;
