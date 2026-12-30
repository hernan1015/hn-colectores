// HN AGRO · estaciones-parseo · EL NIVEL DEL AGUA (río y napa), aparte de estaciones_lecturas: esa tabla se poda a 10 días y
// pide al menos una variable del tiempo; el nivel vale por su historia y muchas estaciones no miden otra cosa.
// Tabla: estaciones_niveles (0184). Si todavía no existe, no falla: se cuenta y se sigue (el crudo queda en R2).
// Las edades son las mismas de calidad.mjs. Lo imposible (fuera de ±1.000 m: centinelas) no entra. Un 0 medido es un 0.
import { motivoEdad } from './calidad.mjs';
import { redondear, sumar } from './comun.mjs';

export const POSIBLE_M = 1000;
const LOTE = 500;

/** → las filas buenas, una por estación, cuerpo e instante (la última gana), con su `leido_en`. */
export function limpiarNiveles(niveles, leidoMs, descartadas = {}) {
  const m = new Map();
  for (const n of niveles) {
    const motivo = motivoEdad(n, leidoMs);
    if (motivo) { sumar(descartadas, motivo); continue; }
    if (typeof n.nivel_m !== 'number' || !Number.isFinite(n.nivel_m) || Math.abs(n.nivel_m) >= POSIBLE_M) { sumar(descartadas, 'nivel_imposible'); continue; }
    m.set(`${n.estacion_id}|${n.cuerpo}|${n.instante}`, { ...n, nivel_m: redondear(n.nivel_m, 3), leido_en: leidoMs });
  }
  return [...m.values()];
}

export const SQL_NIVELES = `
insert into public.estaciones_niveles as n (red, estacion_id, cuerpo, instante, nivel_m, referencia, leido_en)
select $1, x.estacion_id, x.cuerpo, x.instante, x.nivel_m, x.referencia, x.leido_en
  from jsonb_to_recordset(($2::text)::jsonb) as x(estacion_id text, cuerpo text, instante timestamptz, nivel_m numeric, referencia text, leido_en timestamptz)
on conflict (red, estacion_id, cuerpo, instante) do update set nivel_m = excluded.nivel_m, referencia = excluded.referencia, leido_en = excluded.leido_en
where (n.nivel_m, n.referencia) is distinct from (excluded.nivel_m, excluded.referencia) and excluded.leido_en >= n.leido_en
returning (xmax = 0) as nueva`;

/** Guarda los niveles (las estaciones ya tienen que estar). → sólo cantidades. */
export async function guardarNiveles(db, red, niveles) {
  const [{ hay }] = await db.q("select to_regclass('public.estaciones_niveles') is not null as hay", [], 'niveles');
  if (!hay) return { niveles_sin_tabla: niveles.length };
  const r = { niveles_nuevos: 0, niveles_cambiados: 0, niveles_iguales: 0 };
  for (let i = 0; i < niveles.length; i += LOTE) {
    const lote = niveles.slice(i, i + LOTE);
    const filas = await db.q(SQL_NIVELES, [red, JSON.stringify(lote.map((n) => ({ estacion_id: n.estacion_id, cuerpo: n.cuerpo,
      instante: new Date(n.instante).toISOString(), nivel_m: n.nivel_m, referencia: n.referencia, leido_en: new Date(n.leido_en).toISOString() })))], 'estaciones_niveles');
    const nuevos = filas.filter((f) => f.nueva === true || f.nueva === 't').length;
    r.niveles_nuevos += nuevos;
    r.niveles_cambiados += filas.length - nuevos;
    r.niveles_iguales += lote.length - filas.length;
  }
  return r;
}
