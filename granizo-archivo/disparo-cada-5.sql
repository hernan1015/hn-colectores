-- HN AGRO · granizo-huecos (21/12/2026) · el disparo del archivo de granizo pasa de cada 10 a cada 5 min.
-- PROPUESTA: la aplica local (pc-nanci no toca Supabase). Cambia SÓLO el horario del job de la 0148
-- (`granizo-archivo-disparo`); el comando es el mismo, palabra por palabra. Se puede correr dos veces.
--
-- Por qué: granizo-vivo sólo da el ÚLTIMO scan de GOES-19 (cada 10 min, con ~17 min de atraso que va y viene). Con el
-- pedido también cada 10 min, cuando el atraso se mueve, dos pedidos seguidos traen el mismo scan y el siguiente se
-- saltea: ése se pierde para siempre (el 20/12 quedaron 133 de 144). Con dos pedidos por scan, cada scan queda a tiro.
-- El pedido de más con un scan ya guardado no sube nada (el nombre del asset es el scan): sólo suma una línea al índice.
--
-- Va JUNTO con el PR fix/granizo-huecos de hn-colectores, que pasa el `_t` de la URL a turnos de 5 min. ORDEN:
-- primero mergear el PR (si no, el pedido de :x2 y el de :x7 del mismo turno de 10 min piden la MISMA URL y el
-- segundo reusa la copia de la red del primero: no rompe nada, pero el pedido de más no sirve).
--
-- Costo: ~288 corridas de Actions por día en vez de 144 (repo público: sin costo) y ~288 cálculos de granizo-vivo en
-- Netlify en vez de ~144 (uno por turno de `_t`; dentro del contenedor el scan ya calculado se reusa 10 min).
--
-- pg_cron ≥ 1.4: cron.schedule con un nombre que ya existe ACTUALIZA ese job (no crea otro).
select cron.schedule('granizo-archivo-disparo',  '2,7,12,17,22,27,32,37,42,47,52,57 * * * *',
  $cron$select public.gh_colector_disparo('granizo-archivo.yml', '{"modo":"real"}'::jsonb, 'granizo-archivo')$cron$);

-- Verificar: tiene que haber UNA fila con el horario nuevo.
select jobid, jobname, schedule, active from cron.job where jobname = 'granizo-archivo-disparo';

-- Volver atrás (cada 10 min, como la 0148):
-- select cron.schedule('granizo-archivo-disparo',  '7,17,27,37,47,57 * * * *',
--   $cron$select public.gh_colector_disparo('granizo-archivo.yml', '{"modo":"real"}'::jsonb, 'granizo-archivo')$cron$);
