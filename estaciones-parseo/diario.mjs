// HN AGRO · estaciones-parseo · EL ARMADO DEL DIARIO: R2 (las rondas de estaciones-privadas/ronda.mjs) → estaciones_obs, una
// fila por (red, estación, día local). USO INTERNO. Directiva 138b + pedido del maker del 22/12.
//   · Lee R2 con el MISMO parseo que parsear.mjs (fuentes/*.mjs + lib/calidad.mjs) y arma el día con lib/diario.mjs.
//   · SÓLO LEE R2 (el almacén congelado de lib/almacen.mjs) y no le pide nada a ninguna fuente.
//   · IDEMPOTENTE: la fila se reescribe sólo si cambió algo Y no empeora la guardada: no pierde variables, horas ni casillas,
//     y trae las mismas lecturas o más, o completa una mínima, máxima o variable que faltaba (un hueco nunca pisa un dato). No toca filas de otros escritores (SNIH, SIPAN): sólo las de origen = lib/diario VERSION.
//   · Sin la migración 0178 aplicada no escribe NADA: sale con `diario: esquema_0178_sin_aplicar`.
//   · [30/12] LAS CLAVES SALEN DE LAS MARCAS _rondas/<hora>.json (GET, clase B), como en parsear.mjs, y no de un LIST por
//     fuente y día (clase A: eran 120 por día). El LIST queda de respaldo, sólo para el día que lo necesita (clavesDelDia).
//   · EL LOG DE ACTIONS ES PÚBLICO: sólo cantidades y categorías (soloCantidades de parsear.mjs).
//
// Uso:
//   node estaciones-parseo/diario.mjs                          real, los últimos 3 días completos (hasta ayer, ARG)
//   node estaciones-parseo/diario.mjs --dias 7                 real, los últimos 7
//   node estaciones-parseo/diario.mjs --desde 2026-11-15 --hasta 2026-12-21     el relleno
//   … --seco [--carpeta D]                                     R2 (o una carpeta) → PGlite en memoria, no toca la base
//   … --fuentes weatherlink,ina                                sólo esas
//   … --limite MS                                              no pedir nada más después de ese instante (lib/lanzar-diario.mjs)
import { fileURLToPath } from 'node:url';
import { FUENTES } from './fuentes/index.mjs';
import { limpiar, conDatos, lluvia24h, motivoEdad, VARIABLES } from './lib/calidad.mjs';
import { instante, diaArg } from './lib/comun.mjs';
import { clavesRecuperadas, leerRecuperado } from './lib/recuperadas.mjs';
import { PREF, instanteDeClave, soloCantidades, leerMarcas, clavesDeMarcas, tocaTemporadaHeladas, FUENTES_HELADAS } from './parsear.mjs';
import { diasEntre, sumarDias, inicioLocal, diasDeEstacion, diasConDato, filaHueco, MUESTREO_NOMINAL } from './lib/diario.mjs';

export const PROCESO = 'estaciones_diario';
export const BLOQUE_DIAS = 7;
/* Weathercloud no se guarda (formato sin verificar): no se lee para el diario (son ~12 MB por hora de crudo). */
export const FUENTES_DIARIO = Object.freeze(FUENTES.filter((f) => f.id !== 'weathercloud')
  .map((f) => (f.id === 'ina' ? Object.freeze({ ...f, recuperadas: true }) : f)));
export const COLUMNAS_0178 = ['hueco', 'origen', 'lecturas_n', 'hum_media_pct', 'viento_medio_ms', 'racha_max_ms', 'lluvia_completa', 'temp_media_c'];

/** ¿La base ya tiene la 0178? (las columnas nuevas de estaciones_obs) */
export async function hayEsquema(db) {
  const r = await db.q(`select count(*)::int as n from information_schema.columns where table_schema = 'public' and table_name = 'estaciones_obs'
    and column_name = any($1::text[])`, [COLUMNAS_0178], 'esquema_0178');
  return Number(r[0]?.n) === COLUMNAS_0178.length;
}

const COLS = [
  ['fecha', 'date'], ['hueco', 'boolean'], ['origen', 'text'], ['muestreo_min', 'smallint'], ['registros_validos', 'smallint'],
  ['registros_esperados', 'smallint'], ['horas_validas', 'smallint'], ['lecturas_n', 'smallint'], ['tmin_c', 'numeric'], ['tmax_c', 'numeric'],
  ['temp_media_c', 'numeric'], ['hum_media_pct', 'numeric'], ['hum_min_pct', 'numeric'], ['hum_max_pct', 'numeric'],
  ['viento_medio_ms', 'numeric'], ['racha_max_ms', 'numeric'], ['rad_mj_m2', 'numeric'], ['rad_registros', 'smallint'],
  ['lluvia_mm', 'numeric'], ['lluvia_origen', 'text'], ['lluvia_completa', 'boolean'], ['hora_corte', 'time'],
  ['tmin_noche_c', 'numeric'], ['tmin_noche_en', 'timestamptz'], ['noche_registros', 'smallint'], ['noche_esperados', 'smallint'],
  ['crudo', 'jsonb'],
];
/* Lo que un día guardado no puede perder: si estaba, tiene que seguir estando */
const NO_PERDER = ['tmin_c', 'tmax_c', 'temp_media_c', 'hum_media_pct', 'viento_medio_ms', 'racha_max_ms', 'rad_mj_m2', 'lluvia_mm', 'tmin_noche_c'];
const CONTENIDO = COLS.map(([c]) => c).filter((c) => c !== 'fecha');

export const SQL_ESTACIONES_FALTANTES = `
insert into public.estaciones (red, estacion_id, nombre, lat, lon, precision_ubicacion, fuente_ubicacion, activa, metadatos, actualizado_en)
select $1, x.estacion_id, x.nombre, x.lat, x.lon, x.precision_ubicacion, x.fuente_ubicacion, coalesce(x.activa, true), coalesce(x.metadatos, '{}'::jsonb), now()
  from jsonb_to_recordset(($2::text)::jsonb) as x(estacion_id text, nombre text, lat numeric, lon numeric, precision_ubicacion text,
       fuente_ubicacion text, activa boolean, metadatos jsonb)
on conflict (red, estacion_id) do nothing
returning 1 as n`;

export const SQL_DIARIO = `
insert into public.estaciones_obs as o (red, estacion_id, ${COLS.map(([c]) => c).join(', ')}, leido_en)
select $1, x.estacion_id, ${COLS.map(([c]) => 'x.' + c).join(', ')}, now()
  from jsonb_to_recordset(($2::text)::jsonb) as x(estacion_id text, ${COLS.map(([c, t]) => c + ' ' + t).join(', ')})
on conflict (red, estacion_id, fecha) do update set
  ${COLS.filter(([c]) => c !== 'fecha').map(([c]) => `${c} = excluded.${c}`).join(', ')}, leido_en = now()
where o.origen = excluded.origen
  and (${CONTENIDO.map((c) => 'o.' + c).join(', ')}) is distinct from (${CONTENIDO.map((c) => 'excluded.' + c).join(', ')})
  and (o.hueco or (not excluded.hueco
    -- no empeora: no pierde ninguna variable, ni horas, ni casillas (la lluvia guardada siempre es completa: un piso va NULL) …
    and ${NO_PERDER.map((c) => `(o.${c} is null or excluded.${c} is not null)`).join(' and ')}
    and coalesce(excluded.horas_validas, 0) >= coalesce(o.horas_validas, 0)
    and (o.muestreo_min is distinct from excluded.muestreo_min or coalesce(excluded.registros_validos, 0) >= coalesce(o.registros_validos, 0))
    -- … y trae al menos las mismas lecturas, o completa algo que faltaba (llegó la madrugada, aunque no haya más lecturas)
    and (coalesce(excluded.lecturas_n, 0) >= coalesce(o.lecturas_n, 0)
      or ${NO_PERDER.map((c) => `(o.${c} is null and excluded.${c} is not null)`).join(' or ')})))
returning (xmax = 0) as nueva`;

const HORA_MS = 3600e3;
/** Cuántos GET a la vez (es nuestro R2, no una fuente). Un relleno son ~10.000 rondas: de a una no entra en el tope. */
export const LECTURAS_A_LA_VEZ = 6;
const INTENTOS = 3;
const errorCon = (codigo) => Object.assign(new Error(codigo), { codigo, propio: true });

/** El almacén del diario: reintenta un tropiezo de R2 (no un 4xx: ése no se arregla insistiendo) y, con `limite` (ms),
 *  deja de pedir cuando se acaba el tiempo. Sigue siendo sólo de lectura. */
export function almacenDelDiario(almacen, { limite = null, espera = 500, reloj = Date.now } = {}) {
  const con = (f) => async (x) => {
    for (let i = 1; ; i++) {
      if (limite != null && reloj() >= limite) throw errorCon('sin_tiempo');
      try { return await f(x); } catch (e) {
        if (i >= INTENTOS || /HTTP 4\d\d$/.test(String(e && e.message))) throw e;
        await new Promise((r) => setTimeout(r, espera * i));
      }
    }
  };
  return Object.freeze({ tipo: almacen.tipo, leer: con((k) => almacen.leer(k)), listar: con((p) => almacen.listar(p)) });
}

/** Las marcas de las 24 horas de un día ARG, una sola vez por corrida (`cache`) para todas las fuentes. null = no se pudieron leer. */
async function marcasDelDia(almacen, dia, cache) {
  if (!cache.has(dia)) {
    const fin = inicioLocal(dia) + 864e5 - 1;
    let m = null;
    try { m = await leerMarcas(almacen, fin, 23); } catch (e) { if (e && e.propio) throw e; }
    cache.set(dia, m);
  }
  return cache.get(dia);
}

/**
 * Las claves de una fuente en un día ARG. De las marcas de sus 24 horas, sin LIST, con las reglas de parsear.mjs. Va el LIST
 * de ESE día si: ninguna hora tiene marca, alguna marca no trae `claves` (todas las de antes del 24/12, o una ronda cortada)
 * o no es de fiar, no se pudieron leer, o el día es de la temporada de heladas y la red es de la mini-ronda (no deja marca).
 */
export async function clavesDelDia(almacen, fuente, dia, cache = new Map()) {
  const ini = inicioLocal(dia), fin = ini + 864e5 - 1;
  if (!(FUENTES_HELADAS.includes(fuente.id) && tocaTemporadaHeladas(ini, fin))) {
    const marcas = await marcasDelDia(almacen, dia, cache);
    if (marcas && marcas.some((m) => m.marca !== null)) {
      const ks = clavesDeMarcas(marcas, fuente, ini - 1, fin);
      if (ks) return { claves: ks, listados: 0 };
    }
  }
  const ext = fuente.ext || /\.json$/;
  const claves = [];
  for (const k of await almacen.listar(`${PREF}${fuente.id}/${dia}/`)) {
    if (!ext.test(k)) continue;
    const t = instanteDeClave(k);
    if (t != null) claves.push({ clave: k, t });
  }
  return { claves, listados: 1 };
}

/** Para el diario sirve lo mismo que para la base y, además, la lectura de la EEAOC que sólo trae la lluvia (la suma de 24 h). */
const sirve = (l) => conDatos(l) || lluvia24h(l) != null;

/** Lee y limpia las rondas de `dias` de una fuente → { estaciones: Map, porEstacion: Map(id → lecturas) }. */
export async function leerFuente(almacen, f, dias, r, cache = new Map(), futuras = null) {
  const ks = [];
  for (const dia of dias) {
    const c = await clavesDelDia(almacen, f, dia, cache);
    ks.push(...c.claves);
    r.listados = (r.listados || 0) + c.listados;
  }
  ks.sort((a, b) => a.t - b.t);
  const ctx = f.contexto ? await f.contexto({ almacen, dias }) : {};
  const ests = new Map(); const lects = new Map();
  const llenas = (y) => VARIABLES.filter((c) => y[c] != null).length + (lluvia24h(y) != null ? 1 : 0);
  /* lo recuperado del INA va primero: ante el mismo instante gana la ronda (lib/recuperadas.mjs) */
  for (const dia of f.recuperadas ? dias : []) {
    for (const k of await clavesRecuperadas(almacen, dia)) {
      const b = await almacen.leer(k);
      let x = null;
      try { x = b && leerRecuperado(JSON.parse(b.toString('utf8')), f, r.descartadas); } catch { /* roto */ }
      if (!x) { r.rondas_rotas++; continue; }
      r.recuperados = (r.recuperados || 0) + 1;
      for (const e of x.estaciones) ests.set(e.estacion_id, e);
      for (const l of x.lecturas) {
        const c = l.estacion_id + '|' + l.instante, v = lects.get(c);
        if (!v || llenas(l) > llenas(v)) lects.set(c, l);
      }
    }
    r.listados = (r.listados || 0) + 1;
  }
  let tanda = [];
  for (const [i, { clave, t }] of ks.entries()) {
    if (i % LECTURAS_A_LA_VEZ === 0) tanda = await Promise.all(ks.slice(i, i + LECTURAS_A_LA_VEZ).map((k) => almacen.leer(k.clave)));
    const b = tanda[i % LECTURAS_A_LA_VEZ];
    if (!b) continue;
    let obj;
    try { obj = f.abrir ? f.abrir(b.toString('utf8')) : JSON.parse(b.toString('utf8')); } catch { r.rondas_rotas++; continue; }
    r.rondas++;
    const leido = instante(obj?.leido) ?? t;
    const res = f.leer(obj, ctx);
    for (const e of res.estaciones) ests.set(e.estacion_id, e);
    if (futuras) anotarFuturas(futuras, clave, res.lecturas, leido);
    const l = limpiar(res.lecturas, leido, r.descartadas, motivoEdad, sirve);
    for (const x of l.lecturas) {
      const k = x.estacion_id + '|' + x.instante;
      const v = lects.get(k);
      if (!v || llenas(x) >= llenas(v)) lects.set(k, x);
    }
  }
  const porEstacion = new Map();
  for (const x of lects.values()) {
    if (!porEstacion.has(x.estacion_id)) porEstacion.set(x.estacion_id, []);
    porEstacion.get(x.estacion_id).push(x);
  }
  return { estaciones: ests, porEstacion };
}

/* ── [30/12] EL DIAGNÓSTICO DE LAS «FUTURAS» (sólo en seco): ¿reloj de la estación o zona horaria mal leída? ──
   Agregado y sin identificar a nadie: cuántas estaciones las concentran y cuánto adelantan. Si leyéramos mal la zona, se
   adelantarían TODAS las estaciones de la red, por horas enteras; un reloj mal puesto es de pocas estaciones, siempre las mismas. */
/** Anota las lecturas de una ronda. Cada ronda una sola vez: los días de margen de los bloques se leen dos veces. */
export function anotarFuturas(ac, clave, lecturas, leido) {
  ac.claves ||= new Set(); ac.estaciones ||= new Map(); ac.atraso ||= new Map();
  if (ac.claves.has(clave)) return;
  ac.claves.add(clave);
  for (const l of lecturas) {
    if (!Number.isFinite(l.instante)) continue;
    if (!ac.estaciones.has(l.estacion_id)) ac.estaciones.set(l.estacion_id, { n: 0, min: [] });
    const e = ac.estaciones.get(l.estacion_id);
    e.n++;
    const motivo = motivoEdad(l, leido), min = (l.instante - leido) / 60e3;
    if (motivo === 'futura') e.min.push(min);
    else if (motivo == null && l.tipo === 'instantanea') ac.atraso.set(Math.round(-min), (ac.atraso.get(Math.round(-min)) || 0) + 1);
  }
}
const CERCA_MIN = 15;
/** → sólo cantidades. `adelanto_min`: percentiles de los minutos de adelanto contra la hora de la ronda. `cerca_Nh`: lecturas a
 *  ±15 min de N horas, contando lo que tarda en llegar un dato de esa red (`atraso_tipico_min`, la mediana de las que entran):
 *  un reloj 1 h adelantado en una red que atrasa 11 min se ve a +49, no a +60. */
export function resumenFuturas(ac) {
  const es = [...(ac.estaciones || new Map()).values()], con = es.filter((e) => e.min.length);
  const todas = con.flatMap((e) => e.min).sort((a, b) => a - b);
  const r = { futuras: todas.length, estaciones: es.length, estaciones_con_futuras: con.length };
  if (!todas.length) return r;
  const pct = (a, q) => a[Math.min(a.length - 1, Math.floor(q * a.length))];
  let suma = 0, n80 = 0;
  for (const n of con.map((e) => e.min.length).sort((a, b) => b - a)) { if (suma >= 0.8 * todas.length) break; suma += n; n80++; }
  r.estaciones_con_el_80_pct = n80;
  r.estaciones_casi_siempre_futuras = con.filter((e) => e.min.length >= 0.9 * e.n).length;
  /* estable: el 80 % central de sus adelantos entra en una hora → un reloj corrido siempre lo mismo */
  r.estaciones_con_adelanto_estable = con.filter((e) => { const s = [...e.min].sort((a, b) => a - b); return s.length >= 10 && pct(s, 0.9) - pct(s, 0.1) <= 60; }).length;
  r.adelanto_min = Object.fromEntries([5, 10, 25, 50, 75, 90, 95].map((p) => ['p' + p, Math.round(pct(todas, p / 100))]));
  let mitad = 0; const orden = [...(ac.atraso || new Map())].sort((a, b) => a[0] - b[0]), total = orden.reduce((s, [, n]) => s + n, 0);
  const atraso = (orden.find(([, n]) => (mitad += n) >= total / 2) || [0])[0];
  r.atraso_tipico_min = atraso;
  const entre = (a, b) => todas.filter((m) => m > a && m <= b).length;
  r.tramos = { hasta_1h: entre(0, 60), de_1_a_2h: entre(60, 120), de_2_a_3h: entre(120, 180), de_3_a_24h: entre(180, 1440), mas_de_un_dia: entre(1440, Infinity) };
  for (const h of [1, 2, 3]) r[`cerca_${h}h`] = todas.filter((m) => Math.abs(m + atraso - 60 * h) <= CERCA_MIN).length;
  return r;
}

const enLotes = (a, n = 500) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

/** Guarda las filas de una red. → { nuevas, cambiadas, iguales, estaciones_altas } */
export async function guardarDiario(db, red, estaciones, filas) {
  const g = { nuevas: 0, cambiadas: 0, iguales: 0, estaciones_altas: 0 };
  const ids = new Set(filas.map((f) => f.estacion_id));
  const altas = [...ids].map((id) => estaciones.get(id) || { estacion_id: id }).map((e) => ({ estacion_id: e.estacion_id, nombre: e.nombre ?? null,
    lat: e.lat ?? null, lon: e.lon ?? null, precision_ubicacion: e.precision_ubicacion ?? null, fuente_ubicacion: e.fuente_ubicacion ?? null,
    activa: e.activa ?? true, metadatos: e.metadatos || {} }));
  for (const lote of enLotes(altas)) g.estaciones_altas += (await db.q(SQL_ESTACIONES_FALTANTES, [red, JSON.stringify(lote)], 'estaciones')).length;
  for (const lote of enLotes(filas)) {
    const r = await db.q(SQL_DIARIO, [red, JSON.stringify(lote)], 'estaciones_obs');
    const n = r.filter((x) => x.nueva === true || x.nueva === 't').length;
    g.nuevas += n; g.cambiadas += r.length - n; g.iguales += lote.length - r.length;
  }
  return g;
}

/**
 * Una corrida: para cada fuente, de a bloques de `bloque` días (con un día de margen a cada lado para la noche, las lecturas
 * de las 23 h que trae la ronda de las 00 h y el total de 9 a 9), arma las filas y las guarda. Los HUECOS se deciden al
 * final, con los días con dato de TODA la ventana leída. → el resumen (sólo cantidades).
 * `limite` (ms): a esa hora deja de leer R2; las fuentes que no llegaron quedan con error «sin_tiempo», sin escribir nada
 * suyo, y las hace la oportunidad siguiente.
 * `diagnostico` (el modo seco): suma `futuras` por red (resumenFuturas).
 */
export async function correrDiario({ almacen, db, desde, hasta, fuentes = FUENTES_DIARIO, bloque = BLOQUE_DIAS, registrar = true, limite = null, reloj = Date.now, diagnostico = false }) {
  const resumen = { dias: diasEntre(desde, hasta).length, fuentes: {}, total: { filas: 0, huecos: 0, nuevas: 0, cambiadas: 0, iguales: 0 } };
  if (!(await hayEsquema(db))) return soloCantidades({ ...resumen, ok: true, diario: 'esquema_0178_sin_aplicar' });
  let ok = true;
  const todos = diasEntre(desde, hasta);
  const r2 = almacenDelDiario(almacen, { limite, reloj });
  const cache = new Map();
  for (const f of fuentes) {
    const r = { rondas: 0, rondas_rotas: 0, estaciones: 0, filas: 0, huecos: 0, descartadas: {} };
    resumen.fuentes[f.id] = r;
    const futuras = diagnostico ? {} : null;
    try {
      /* 1.ª pasada: por bloques, las filas de los días con dato (se guardan) y los días con dato de cada estación */
      const conDato = new Map(); const ests = new Map(); const nominal = f.muestreo_min || MUESTREO_NOMINAL;
      const filasConDato = [];
      for (let i = 0; i < todos.length; i += bloque) {
        const a = todos[i], b = todos[Math.min(todos.length, i + bloque) - 1];
        const leidos = diasEntre(sumarDias(a, -1), sumarDias(b, 1));
        const { estaciones, porEstacion } = await leerFuente(r2, f, leidos, r, cache, futuras);
        for (const [id, e] of estaciones) ests.set(id, e);
        for (const [id, ls] of porEstacion) {
          const s = conDato.get(id) || new Set();
          for (const d of diasConDato(ls)) s.add(d);
          conDato.set(id, s);
          for (const fila of diasDeEstacion(ls, { desde: a, hasta: b, nominal })) if (!fila.hueco) filasConDato.push({ estacion_id: id, ...fila });
        }
      }
      /* 2.ª pasada: los huecos, entre el primer y el último día con dato de cada estación en la ventana leída */
      const huecos = [];
      for (const [id, s] of conDato) {
        const orden = [...s].sort(); const primero = orden[0], ultimo = orden[orden.length - 1];
        for (const d of todos) if (d >= primero && d <= ultimo && !s.has(d)) {
          huecos.push({ estacion_id: id, ...filaHueco(d, nominal) });
        }
      }
      if (futuras) r.futuras = resumenFuturas(futuras);
      r.estaciones = conDato.size; r.filas = filasConDato.length; r.huecos = huecos.length;
      const filas = [...filasConDato, ...huecos];
      if (filas.length) {
        const g = await guardarDiario(db, f.red, ests, filas);
        r.guardado = g;
        resumen.total.nuevas += g.nuevas; resumen.total.cambiadas += g.cambiadas; resumen.total.iguales += g.iguales;
      }
      resumen.total.filas += filasConDato.length; resumen.total.huecos += huecos.length;
    } catch (e) {
      ok = false;
      r.error = e && e.propio ? e.codigo : e && e.codigo ? 'base:' + e.codigo : 'error';
    }
  }
  resumen.ok = ok;
  if (registrar) {
    try {
      await db.q('insert into public.registro_procesos (proceso, ok, resumen) values ($1, $2, ($3::text)::jsonb)',
        [PROCESO, ok, JSON.stringify(soloCantidades(structuredClone(resumen)))], 'registro_procesos');
    } catch (e) { resumen.ok = false; resumen.total.error_registro = e && e.codigo ? 'base:' + e.codigo : 'error'; }
  }
  return soloCantidades(resumen);
}

/** La ventana del armado de cada día: los `dias` días completos que terminan AYER (día ARG). */
export function ventanaDiaria(ahoraMs, dias = 3) {
  const hasta = sumarDias(diaArg(ahoraMs), -1);
  return { desde: sumarDias(hasta, -(dias - 1)), hasta };
}
/** ¿Le toca al parseo horario armar el diario? A las 04, 12 y 20 h ARG (tres oportunidades por día: si una ronda se cae, la
 *  siguiente lo hace; es idempotente). */
export const HORAS_DIARIO = Object.freeze([4, 12, 20]);
/** El orden de las fuentes gira en cada oportunidad: si el tiempo se corta siempre a la misma altura, no son siempre las
 *  mismas las que quedan sin hacer. */
export function rotar(fuentes, ahoraMs) {
  const k = Math.floor(ahoraMs / (8 * HORA_MS)) % (fuentes.length || 1);
  return [...fuentes.slice(k), ...fuentes.slice(0, k)];
}
export const diarioToca = (ahoraMs) => HORAS_DIARIO.includes(new Date(ahoraMs - 3 * 3600e3).getUTCHours());

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
export function opciones(argv, ahora = Date.now()) {
  const o = { seco: false, carpeta: null, dias: 3, desde: null, hasta: null, fuentes: null, limite: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--seco') o.seco = true;
    else if (a === '--carpeta') o.carpeta = argv[++i];
    else if (a === '--dias') o.dias = Math.min(10, Math.max(1, Number(argv[++i]) || 3));
    else if (a === '--desde') o.desde = argv[++i];
    else if (a === '--hasta') o.hasta = argv[++i];
    else if (a === '--fuentes') o.fuentes = String(argv[++i]).split(',');
    else if (a === '--limite') { o.limite = Number(argv[++i]); if (!Number.isFinite(o.limite)) throw new Error('límite mal'); }
    else throw new Error('opción desconocida');
  }
  if (o.desde || o.hasta) {
    if (!FECHA.test(o.desde || '') || !FECHA.test(o.hasta || '') || o.desde > o.hasta) throw new Error('fechas: --desde y --hasta AAAA-MM-DD');
    const ayer = sumarDias(diaArg(ahora), -1);
    if (o.hasta > ayer) o.hasta = ayer;                                        // hoy no está completo
    if (diasEntre(o.desde, o.hasta).length > 120) throw new Error('fechas: como mucho 120 días por corrida');
  } else Object.assign(o, ventanaDiaria(ahora, o.dias));
  return o;
}

async function principal() {
  const o = opciones(process.argv.slice(2));
  const { almacenDeR2, almacenDeCarpeta } = await import('./lib/almacen.mjs');
  const { conectarPg, conectarPglite } = await import('./lib/base.mjs');
  if (o.carpeta && !o.seco) throw new Error('--carpeta va sólo con --seco');
  const almacen = o.carpeta ? almacenDeCarpeta(o.carpeta) : almacenDeR2();
  const db = o.seco ? await conectarPgliteDiario(conectarPglite) : await conectarPg({ url: process.env.PARSEO_PG_URL });
  const fuentes = o.fuentes ? FUENTES_DIARIO.filter((f) => o.fuentes.includes(f.id)) : rotar(FUENTES_DIARIO, Date.now());
  try {
    const r = await correrDiario({ almacen, db, desde: o.desde, hasta: o.hasta, fuentes, limite: o.limite, diagnostico: o.seco });
    console.log(JSON.stringify({ diario: true, modo: o.seco ? 'seco' : 'real', ...r }));
    if (!r.ok) process.exitCode = 1;
  } finally { await db.cerrar(); }
}

/** En seco, la PGlite con la 0178 aplicada (si no, el seco no mostraría nada). */
export async function conectarPgliteDiario(conectarPglite, o = {}) {
  const fs = await import('node:fs');
  const { MIGRACION_0178 } = await import('./lib/base.mjs');
  const db = await conectarPglite({ ...o, comoRol: false });
  await db.pg.exec(fs.readFileSync(MIGRACION_0178, 'utf8'));
  await db.pg.exec('set role colector_estaciones');
  return db;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => {
    const m = String(e && e.message || '');
    const cat = e && e.codigo ? 'base:' + String(e.codigo).slice(0, 16)
      : /^faltan? /.test(m) ? 'falta_secreto' : /^fechas/.test(m) ? 'fechas_mal' : /PARSEO_PG_URL/.test(m) ? 'url_de_la_base_no_permitida'
      : /otro usuario/.test(m) ? 'usuario_de_la_base_no_es_el_rol' : (/^R2 \w+: HTTP (\d{3})$/.exec(m) ? 'r2_http_' + /\d{3}$/.exec(m)[0] : 'error_al_arrancar');
    console.log(JSON.stringify({ ok: false, error: cat }));
    process.exitCode = 1;
  });
}
