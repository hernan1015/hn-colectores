-- HN AGRO · robot de avisos · PROPUESTA · SIN APLICAR. La aplica local (o el maker) por el editor de Supabase; el número
-- de migración lo pone local. Idempotente: se puede correr dos veces. Mismo método que vigia-estaciones/sql/.
--
-- QUÉ HACE: el robot (rol colector_estaciones, el de SIPAN_PG_URL) deja UNA fila por vuelta en registro_procesos con
-- proceso = 'robot_avisos': los eventos (incidente abre/cierra/arreglo, causa origen|nuestra|…, acción y resultado), los
-- abiertos y, el día del resumen, sus conteos. La política del rol sólo deja insertar sus procesos (0147b + 0161 + la del
-- vigía): se le SUMA éste. NO hay tablas ni columnas nuevas: los incidentes viven en la caché de Actions.
-- Sin esto el robot anda igual (no corta), pero no queda el registro y el log dice «registro: {robot_avisos: '42501'}».
-- Mientras doctor-latido (hn-agro) mire 'vigia_estaciones', el robot TAMBIÉN escribe esa fila (ya está en la política si se
-- aplicó la propuesta del vigía).
begin;

do $$
declare expr text; m text[]; actual text[]; procesos text[];
begin
  select pp.with_check into expr from pg_policies pp
   where pp.schemaname = 'public' and pp.tablename = 'registro_procesos' and pp.policyname = 'colector_estaciones_sus_procesos';
  m := regexp_match(coalesce(expr, ''), '^\(proceso = ANY \((.*)\)\)$');
  if m is null then raise exception 'robot-avisos: no entiendo la política de registro_procesos (%): revisarla a mano', expr; end if;
  execute format('select (%s)::text[]', m[1]) into actual;
  select array_agg(distinct x order by x) into procesos from unnest(actual || array['robot_avisos', 'vigia_estaciones']) x;
  execute format('alter policy colector_estaciones_sus_procesos on public.registro_procesos with check (proceso = any (%L::text[]))', procesos);
end $$;

commit;

-- Verificación (a mano, después de aplicar):
--   select with_check from pg_policies where policyname = 'colector_estaciones_sus_procesos';   -- tiene robot_avisos
--   select creado_at, ok, resumen->'eventos' from registro_procesos where proceso = 'robot_avisos' order by creado_at desc limit 5;
-- Para deshacer: volver a correr el bloque quitando 'robot_avisos' del arreglo.
