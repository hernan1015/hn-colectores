-- HN AGRO · EEAOC · pasa la suma de 24 h de lluvia_dia_mm a crudo.lluvia_24h_mm en las lecturas ya guardadas. ESCRIBE.
-- CUÁNDO: con el colector nuevo en main y SÓLO CUANDO NO QUEDE NINGUNA CADENA VIEJA EN MARCHA (una cadena dura hasta ~5 h y sigue
--   con el código con que arrancó). Los bloqueos de acá no frenan lo que se escriba después: una ronda vieja puede insertar
--   lecturas nuevas, o volver a escribir una con OTRA firma (si le cambió el contenido), con el valor en lluvia_dia_mm.
-- DESPUÉS: repetir el archivo 1, enseguida y tras la ronda siguiente. Si a_corregir es mayor que solo_lluvia, correr éste de nuevo.
-- Como postgres, ENTERO. Un solo bloque: si algo no cierra, se deshace todo. IDEMPOTENTE: la segunda vez da 0.
--   · El valor NO se pierde: queda en crudo.lluvia_24h_mm, el mismo nombre que usa el colector.
--   · Si alguna lectura ya tiene en crudo.lluvia_24h_mm OTRO valor, ABORTA sin tocar nada: no elige cuál vale (ver en_conflicto).
--   · No toca otras redes, ni las lecturas que sólo traen lluvia (el CHECK el_algo pide alguna variable en su columna).
--   · `firma` y `leido_en` quedan como estaban, A PROPÓSITO. La firma vieja es la que calcula el código viejo: si una cadena
--     vieja relee lo mismo, la ve igual y no deshace la corrección. El código nuevo la ve distinta y reescribe lo mismo, una sola
--     vez y sólo lo de su ventana (8 h).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare conflictos bigint; habia bigint; movidas bigint; quedan bigint; con_valor bigint;
begin
  if current_user in ('anon', 'authenticated', 'service_role', 'colector_estaciones') then
    raise exception 'eeaoc-24h: correrlo como postgres, no como %', current_user;
  end if;
  create temp table _eeaoc_24h on commit drop as
    select estacion_id, instante, lluvia_dia_mm as mm from public.estaciones_lecturas
     where red = 'EEAOC' and lluvia_dia_mm is not null
       and num_nonnulls(temp_c, hum_pct, lluvia_mm, viento_ms, racha_ms, viento_dir_gr, presion_hpa) > 0
     for update;
  select count(*) into conflictos from public.estaciones_lecturas
   where red = 'EEAOC' and lluvia_dia_mm is not null and crudo ? 'lluvia_24h_mm'
     and crudo -> 'lluvia_24h_mm' is distinct from to_jsonb(lluvia_dia_mm);
  if conflictos > 0 then
    raise exception 'eeaoc-24h: % lecturas ya tienen otro valor en crudo.lluvia_24h_mm: no se toca nada', conflictos;
  end if;
  select count(*) into habia from _eeaoc_24h;

  update public.estaciones_lecturas l
     set crudo = l.crudo || jsonb_build_object('lluvia_24h_mm', t.mm), lluvia_dia_mm = null
    from _eeaoc_24h t
   where l.red = 'EEAOC' and l.estacion_id = t.estacion_id and l.instante = t.instante;
  get diagnostics movidas = row_count;

  select count(*) into con_valor from _eeaoc_24h t join public.estaciones_lecturas l
      on l.red = 'EEAOC' and l.estacion_id = t.estacion_id and l.instante = t.instante
   where l.lluvia_dia_mm is null and (l.crudo ->> 'lluvia_24h_mm')::numeric = t.mm;
  if movidas <> habia or con_valor <> habia then
    raise exception 'eeaoc-24h: había %, se movieron % y quedaron bien %: se deshace todo', habia, movidas, con_valor;
  end if;
  select count(*) into quedan from public.estaciones_lecturas where red = 'EEAOC' and lluvia_dia_mm is not null;
  raise notice 'eeaoc-24h: movidas % · quedan % que sólo traen lluvia (sin tocar)', movidas, quedan;
end $$;

select count(*) filter (where crudo ? 'lluvia_24h_mm') as corregidas,
       count(*) filter (where lluvia_dia_mm is not null) as quedan_solo_lluvia
  from public.estaciones_lecturas where red = 'EEAOC';
commit;
