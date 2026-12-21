// HN AGRO · vigía de estaciones · LA LECTURA (sólo lectura, salvo el latido). USO INTERNO.
// La base: el MISMO rol de los colectores (colector_estaciones, secreto SIPAN_PG_URL, vía estaciones-parseo/lib/base.mjs con
// sus defensas). Ese rol ve sus redes por RLS (0147b + 0161): estaciones_lecturas y estaciones_obs. Tres consultas en total.
// R2: el MISMO depósito privado de la ronda (R2_*): las marcas `estaciones-internas/<red>/_cortes.json` y los índices del
// METAR `metar/AAAA/MM/DD/indice.json` (9 días UTC). Como mucho 8 + 9 = 17 lecturas a R2, ningún pedido a las redes.
// Las ventanas se miden con el reloj de la BASE (now()) en la base y con `ahoraMs` en R2 (la diferencia es de segundos).
// Nada de lo que se lee se imprime: sólo cantidades por red.
import { REDES } from './redes.mjs';

const DIA = 864e5;
export const VENTANAS = 8;   // d = 0 (las últimas 24 h) y d = 1..7 (la serie de la mediana)

/** Las estaciones distintas por ventana de 24 h hacia atrás (d = 0 … 7), en UNA pasada. Un instante hasta 1 h en el futuro
 *  (un reloj de estación adelantado) cuenta como d = 0; más adelante no cuenta. */
export const SQL_LECTURAS_VENTANAS = `
select red, greatest(0, floor(extract(epoch from (now() - instante)) / 86400))::int as d, count(distinct estacion_id)::int as n
  from public.estaciones_lecturas
 where red = any($1::text[]) and instante > now() - interval '8 days' and instante <= now() + interval '1 hour'
 group by 1, 2`;
export const SQL_LECTURAS_ULTIMO = `
select red, max(leido_en) as ultimo from public.estaciones_lecturas where red = any($1::text[]) group by red`;
/** SIPAN (estaciones_obs, una fila por estación y DÍA argentino): «24 h» = estaciones cuya fila se renovó en las últimas
 *  24 h con alguna hora válida; la serie = estaciones con horas válidas por día argentino, de ayer a hace 7 días. */
export const SQL_OBS = `
select red, -1 as d, max(leido_en) as ultimo, null::int as n from public.estaciones_obs where red = any($1::text[]) group by red
union all
select red, 0 as d, null, count(distinct estacion_id)::int from public.estaciones_obs
 where red = any($1::text[]) and leido_en > now() - interval '24 hours' and coalesce(horas_validas, 0) > 0 group by red
union all
select red, (((now() at time zone 'UTC') - interval '3 hours')::date - fecha)::int as d, null, count(distinct estacion_id)::int
  from public.estaciones_obs
 where red = any($1::text[]) and coalesce(horas_validas, 0) > 0
   and fecha between ((now() at time zone 'UTC') - interval '3 hours')::date - 7 and ((now() at time zone 'UTC') - interval '3 hours')::date - 1
 group by 1, 2`;

const msDe = (v) => (v == null ? null : (v instanceof Date ? v.getTime() : Date.parse(String(v))));
const datosVacios = () => ({ ultimoDato: null, n24: 0, serie: Array(VENTANAS - 1).fill(0) });

async function leerBase(db, redes) {
  const out = {};
  const lect = redes.filter((r) => r.tabla === 'lecturas'), obs = redes.filter((r) => r.tabla === 'obs');
  for (const r of [...lect, ...obs]) out[r.id] = datosVacios();
  const porRed = Object.fromEntries([...lect, ...obs].map((r) => [r.red, r.id]));
  if (lect.length) {
    const nombres = lect.map((r) => r.red);
    for (const f of await db.q(SQL_LECTURAS_VENTANAS, [nombres], 'vigia_ventanas')) {
      const id = porRed[f.red]; const d = Number(f.d);
      if (!id || !(d >= 0 && d < VENTANAS)) continue;
      if (d === 0) out[id].n24 = Number(f.n) || 0; else out[id].serie[d - 1] = Number(f.n) || 0;
    }
    for (const f of await db.q(SQL_LECTURAS_ULTIMO, [nombres], 'vigia_ultimo')) {
      const id = porRed[f.red]; if (id) out[id].ultimoDato = msDe(f.ultimo);
    }
  }
  if (obs.length) {
    for (const f of await db.q(SQL_OBS, [obs.map((r) => r.red)], 'vigia_obs')) {
      const id = porRed[f.red]; const d = Number(f.d);
      if (!id) continue;
      if (d === -1) out[id].ultimoDato = msDe(f.ultimo);
      else if (d === 0) out[id].n24 = Number(f.n) || 0;
      else if (d >= 1 && d < VENTANAS) out[id].serie[d - 1] = Number(f.n) || 0;
    }
  }
  return out;
}

/** El METAR desde sus índices diarios de R2: las estaciones con parte (no NIL) por ventana de 24 h y el último parte. */
export async function leerMetar(almacen, ahoraMs) {
  const out = datosVacios();
  const porVentana = Array.from({ length: VENTANAS }, () => new Set());
  for (let k = VENTANAS; k >= 0; k--) {
    const dia = new Date(ahoraMs - k * DIA).toISOString().slice(0, 10);
    const buf = await almacen.leer(`metar/${dia.slice(0, 4)}/${dia.slice(5, 7)}/${dia.slice(8, 10)}/indice.json`);
    if (!buf) continue;
    let ind; try { ind = JSON.parse(buf.toString()); } catch { continue; }
    for (const o of Object.values((ind && ind.obs) || {})) {
      if (!o || o.nil) continue;
      const ms = Date.parse(o.hora);
      if (!Number.isFinite(ms) || ms > ahoraMs + 3600e3) continue;
      if (out.ultimoDato == null || ms > out.ultimoDato) out.ultimoDato = Math.min(ms, ahoraMs);
      const d = Math.max(0, Math.floor((ahoraMs - ms) / DIA));
      if (d < VENTANAS) porVentana[d].add(o.estacion);
    }
  }
  out.n24 = porVentana[0].size;
  out.serie = porVentana.slice(1).map((s) => s.size);
  return out;
}

export async function leerMarca(almacen, id) {
  const b = await almacen.leer(`estaciones-internas/${id}/_cortes.json`);
  if (!b) return null;
  try { return JSON.parse(b.toString()); } catch { return { seguidos: 0, ilegible: true }; }
}

const codigo = (e) => String((e && (e.codigo || e.code || e.message)) || 'error').replace(/[^A-Za-z0-9 _:.-]/g, '').slice(0, 60);

/**
 * Todo lo de una corrida. db / almacen pueden ser null (sin la llave): esa parte queda sin intentar (null), no en error.
 * Devuelve { base: 'ok' | 'error <código>' | null, r2: idem, porRed: { id: { datos, marca } } }.
 */
export async function leerTodo({ db, almacen, ahoraMs, redes = REDES }) {
  const porRed = Object.fromEntries(redes.map((r) => [r.id, { datos: null, marca: undefined }]));
  const res = { base: null, r2: null, porRed };
  if (db) {
    try {
      const b = await leerBase(db, redes);
      for (const [id, datos] of Object.entries(b)) porRed[id].datos = datos;
      res.base = 'ok';
    } catch (e) { res.base = 'error ' + codigo(e); }
  }
  if (almacen) {
    try {
      for (const r of redes) {
        if (r.marca) porRed[r.id].marca = await leerMarca(almacen, r.id);
        if (r.tabla === 'metar-r2') porRed[r.id].datos = await leerMetar(almacen, ahoraMs);
      }
      res.r2 = 'ok';
    } catch (e) {
      res.r2 = 'error ' + codigo(e);
      for (const r of redes) { if (r.marca) porRed[r.id].marca = undefined; if (r.tabla === 'metar-r2') porRed[r.id].datos = null; }
    }
  }
  return res;
}

/** EL LATIDO: una fila en registro_procesos por corrida completa (la mira doctor-latido de hn-agro: si no hay una de las
 *  últimas horas, el vigía está mudo). Sólo cantidades por red. Si falla (falta el SQL de la política), no corta la corrida. */
export const PROCESO_LATIDO = 'vigia_estaciones';
export async function registrarLatido(db, { ok, resumen }) {
  if (!db) return { registrado: false, motivo: 'sin base' };
  try {
    await db.q('insert into public.registro_procesos (proceso, ok, resumen) values ($1, $2, ($3::text)::jsonb)',
      [PROCESO_LATIDO, !!ok, JSON.stringify(resumen)], 'latido');
    return { registrado: true };
  } catch (e) { return { registrado: false, motivo: codigo(e) }; }
}
