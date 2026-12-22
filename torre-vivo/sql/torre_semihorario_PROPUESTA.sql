-- HN AGRO · torre en vivo · PROPUESTA (SIN APLICAR). No hace falta para que la torre en vivo ande: la verdad vive en R2
-- (torres/<id>/...). Sirve sólo si el CAN quiere consultar los semihorarios desde la base (p. ej. para la app).
-- La llena un paso del robot (R2 → base), igual que el parseo de las estaciones; el receptor NO escribe en la base.
create table if not exists public.torre_semihorario (
  torre        text        not null,
  fin          timestamptz not null,          -- fin de la media hora (UTC)
  fc           real, le real, h real, ustar real, ws real, wd real, ta real, rh real, pa real, p real,
  sw_in        real, netrad real, g real, co2 real, h2o real,
  qc_fc        smallint,                      -- 0 bueno · 1 marcado por el QC (torre-vivo/lib/qc.mjs)
  qc_le        smallint,
  qc_h         smallint,
  banderas     text[],                        -- lluvia, señal, viento de atrás, noche sin turbulencia, ...
  archivo_sha  char(64)    not null,          -- el sha256 del archivo en R2 (trazabilidad)
  cargado_en   timestamptz not null default now(),
  primary key (torre, fin)
);
alter table public.torre_semihorario enable row level security;
-- sin políticas para anon/authenticated: la lee sólo el servidor (rol del colector), como las estaciones internas.
