// HN AGRO · vigía de estaciones · LA LECTURA (sólo lectura, salvo el latido). USO INTERNO.
// La base: el MISMO rol de los colectores (colector_estaciones, secreto SIPAN_PG_URL, vía estaciones-parseo/lib/base.mjs con
// sus defensas). Ese rol ve sus redes por RLS (0147b + 0161): estaciones_lecturas y estaciones_obs. Seis consultas (las 4 de la red y las 2 por estación), más una por red grande con estaciones clave.
// R2: el MISMO depósito privado de la ronda (R2_*): las marcas `estaciones-internas/<red>/_cortes.json` y los índices del
// METAR `metar/AAAA/MM/DD/indice.json` (9 días UTC). Como mucho 8 + 9 = 17 lecturas a R2, ningún pedido a las redes.
// Las ventanas se miden con el reloj de la BASE (now()) en la base y con `ahoraMs` en R2 (la diferencia es de segundos).
// Nada de lo que se lee se imprime: sólo cantidades por red.
import { REDES } from './redes.mjs';
import { VENTANA_ESTACION_DIAS } from './reglas.mjs';

const DIA = 864e5;
export const VENTANAS = 8;   // d = 0 (las últimas 24 h) y d = 1..7 (la serie de la mediana)

/** Las estaciones distintas por ventana de 24 h hacia atrás (d = 0 … 7), en UNA pasada. Un instante hasta 1 h en el futuro
 *  (un reloj de estación adelantado) cuenta como d = 0; más adelante no cuenta.
 *  [30/12] La LLUVIA DIARIA no cuenta acá (va en SQL_DIARIA_VENTANAS): lleva instante 12Z y entra en la base ~16Z, así que
 *  entre las 12Z y las 16Z la de ayer ya salió de las 24 h y la de hoy no llegó; el resumen de las 9 ART (12Z) comparaba el INA
 *  sin ella (~285) contra una mediana con ella (~370). Una fila de 12Z que además trae otra variable SÍ cuenta. */
export const SOLO_LLUVIA_DIARIA = `(coalesce(lluvia_periodo_min, 0) = 1440
   and num_nonnulls(temp_c, hum_pct, lluvia_dia_mm, viento_ms, racha_ms, viento_dir_gr, presion_hpa) = 0)`;
export const SQL_LECTURAS_VENTANAS = `
select red, greatest(0, floor(extract(epoch from (now() - instante)) / 86400))::int as d, count(distinct estacion_id)::int as n
  from public.estaciones_lecturas
 where red = any($1::text[]) and instante > now() - interval '8 days' and instante <= now() + interval '1 hour'
   and not ${SOLO_LLUVIA_DIARIA}
 group by 1, 2`;
/** [30/12] La lluvia diaria, aparte, con ventanas de 48 h (siempre tienen adentro al menos un día ya cargado): d = 0, las
 *  últimas 48 h; d = 1 … 6, las 48 h que terminan hace d días (la serie de su mediana; entra justo en los 8 días). */
export const VENTANAS_DIARIA = 7;
export const SQL_DIARIA_VENTANAS = `
select red, k as d, count(distinct estacion_id)::int as n
  from public.estaciones_lecturas cross join generate_series(0, ${VENTANAS_DIARIA - 1}) as k
 where red = any($1::text[]) and instante > now() - interval '8 days' and instante <= now() + interval '1 hour'
   and ${SOLO_LLUVIA_DIARIA}
   and instante > now() - make_interval(hours => 24 * k + 48) and (k = 0 or instante <= now() - make_interval(hours => 24 * k))
 group by 1, 2`;
export const SQL_LECTURAS_ULTIMO = `
select red, max(leido_en) as ultimo from public.estaciones_lecturas where red = any($1::text[]) group by red`;
/** SIPAN (estaciones_obs, una fila por estación y DÍA argentino). [21/12 · pedido de local 1527] El colector RE-ESCRIBE en
 *  cada corrida las filas de los días anteriores (`leido_en` se renueva aunque el dato sea viejo o el INTA no conteste): por
 *  eso NADA de acá mira `leido_en`. Antes, «24 h» contaba las estaciones con una fila renovada (daba 5 con una sola viva) y
 *  «el último dato» era la última corrida del colector (el sin-dato de SIPAN no podía saltar nunca).
 *    d = -1 → el último dato = el FIN del último día argentino con horas válidas (sin pasar de now());
 *    d =  0 → «24 h» = las estaciones con horas válidas en la fila de HOY o de AYER (fecha argentina);
 *    d = 1…7 → la serie: las estaciones con horas válidas por día argentino, de ayer a hace 7 días. */
export const SQL_OBS = `
select red, -1 as d, least(now(), max(((fecha + 1)::timestamp + interval '3 hours') at time zone 'UTC')) as ultimo, null::int as n
  from public.estaciones_obs where red = any($1::text[]) and coalesce(horas_validas, 0) > 0 group by red
union all
select red, 0 as d, null, count(distinct estacion_id)::int from public.estaciones_obs
 where red = any($1::text[]) and coalesce(horas_validas, 0) > 0 and fecha >= ((now() at time zone 'UTC') - interval '3 hours')::date - 1
 group by red
union all
select red, (((now() at time zone 'UTC') - interval '3 hours')::date - fecha)::int as d, null, count(distinct estacion_id)::int
  from public.estaciones_obs
 where red = any($1::text[]) and coalesce(horas_validas, 0) > 0
   and fecha between ((now() at time zone 'UTC') - interval '3 hours')::date - 7 and ((now() at time zone 'UTC') - interval '3 hours')::date - 1
 group by 1, 2`;

/** [21/12] POR ESTACIÓN (reglas.mjs: estacion:<red>:<id>): en cuántos días de los últimos VENTANA_ESTACION_DIAS reportó cada
 *  estación y su último instante. Las redes chicas enteras ($1) y, aparte, las estaciones clave ($1 = red, $2 = ids). */
export const SQL_ESTACIONES_LECTURAS = `
select red, estacion_id, count(distinct floor(extract(epoch from (now() - instante)) / 86400))::int as dias, max(instante) as ultimo
  from public.estaciones_lecturas
 where red = any($1::text[]) and instante > now() - interval '${VENTANA_ESTACION_DIAS} days' and instante <= now() + interval '1 hour'
 group by 1, 2`;
export const SQL_ESTACIONES_CLAVE = `
select red, estacion_id, count(distinct floor(extract(epoch from (now() - instante)) / 86400))::int as dias, max(instante) as ultimo
  from public.estaciones_lecturas
 where red = $1 and estacion_id = any($2::text[]) and instante > now() - interval '${VENTANA_ESTACION_DIAS} days' and instante <= now() + interval '1 hour'
 group by 1, 2`;
/** SIPAN (una fila por estación y día argentino): los días con horas válidas y el ÚLTIMO de esos días (su fin, 24 h ART, es
 *  «el último dato»: con el día de hoy o el de ayer no pasan 24 h). */
export const SQL_ESTACIONES_OBS = `
select red, estacion_id, count(distinct fecha)::int as dias, to_char(max(fecha), 'YYYY-MM-DD') as ultimo_dia
  from public.estaciones_obs
 where red = any($1::text[]) and coalesce(horas_validas, 0) > 0
   and fecha > ((now() at time zone 'UTC') - interval '3 hours')::date - ${VENTANA_ESTACION_DIAS}
 group by 1, 2`;
const finDiaAR = (dia) => { const t = Date.parse(String(dia || '') + 'T03:00:00Z'); return Number.isFinite(t) ? t + 864e5 : null; };

const msDe = (v) => (v == null ? null : (v instanceof Date ? v.getTime() : Date.parse(String(v))));
const datosVacios = () => ({ ultimoDato: null, n24: 0, serie: Array(VENTANAS - 1).fill(0) });

async function leerBase(db, redes, claves = {}) {
  const out = {}, est = {};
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
    for (const f of await db.q(SQL_DIARIA_VENTANAS, [nombres], 'vigia_diaria')) {
      const id = porRed[f.red]; const d = Number(f.d);
      if (!id || !(d >= 0 && d < VENTANAS_DIARIA)) continue;
      const x = out[id].diaria ||= { n48: 0, serie: Array(VENTANAS_DIARIA - 1).fill(0) };
      if (d === 0) x.n48 = Number(f.n) || 0; else x.serie[d - 1] = Number(f.n) || 0;
    }
    /* una red que SÓLO informa lluvia diaria (ninguna otra lectura en los 8 días) se cuenta por ella, con sus 48 h: no queda en
       cero. Si en la semana tuvo otra cosa, no: ahí el cero de las 24 h es una caída de verdad. */
    for (const r of lect) {
      const x = out[r.id];
      if (x.diaria && x.n24 === 0 && x.serie.every((n) => n === 0)) Object.assign(x, { n24: x.diaria.n48, serie: [...x.diaria.serie], soloDiaria: true });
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
  // [21/12] por estación: las redes chicas (porEstacion) y las estaciones clave de las grandes
  const estacion = (id, f, ultimo) => (est[id] = est[id] || []).push({ id: String(f.estacion_id), dias: Number(f.dias) || 0, ultimo });
  const peL = lect.filter((r) => r.porEstacion), peO = obs.filter((r) => r.porEstacion);
  for (const r of [...peL, ...peO]) est[r.id] = [];
  if (peL.length) for (const f of await db.q(SQL_ESTACIONES_LECTURAS, [peL.map((r) => r.red)], 'vigia_estaciones')) {
    const id = porRed[f.red]; if (id) estacion(id, f, msDe(f.ultimo));
  }
  if (peO.length) for (const f of await db.q(SQL_ESTACIONES_OBS, [peO.map((r) => r.red)], 'vigia_estaciones_obs')) {
    const id = porRed[f.red]; if (id) estacion(id, f, finDiaAR(f.ultimo_dia));
  }
  for (const r of lect.filter((x) => !x.porEstacion && (claves[x.id] || []).length)) {
    est[r.id] = [];
    for (const f of await db.q(SQL_ESTACIONES_CLAVE, [r.red, claves[r.id]], 'vigia_estaciones_clave')) estacion(r.id, f, msDe(f.ultimo));
  }
  return { out, est };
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
export async function leerTodo({ db, almacen, ahoraMs, redes = REDES, claves = {} }) {
  const porRed = Object.fromEntries(redes.map((r) => [r.id, { datos: null, marca: undefined, estaciones: null }]));
  const res = { base: null, r2: null, porRed };
  if (db) {
    try {
      const { out: b, est } = await leerBase(db, redes, claves);
      for (const [id, datos] of Object.entries(b)) porRed[id].datos = datos;
      for (const [id, lista] of Object.entries(est)) porRed[id].estaciones = lista;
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
