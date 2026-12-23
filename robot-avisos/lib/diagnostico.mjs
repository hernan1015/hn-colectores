// HN AGRO · robot de avisos · EL DIAGNÓSTICO Y EL ARREGLO de un hueco. USO INTERNO.
// Orden del pedido (local 2026-12-22_1313, punto 3):
//   1. el ORIGEN: si la fuente CONTESTÓ y tampoco tiene dato nuevo → causa «origen» (no se relanza nada, se sigue
//      vigilando). Si la sonda NO PUDO consultarla (403/429/5xx, tiempo, red), eso NO confirma el origen (revisión n3 de
//      Codex, bloqueante 1): se dice «no se pudo consultar la fuente» y se sigue con lo nuestro como si no hubiera sonda.
//      Con 403/429 (la fuente nos frena) no se relanza el colector, para no insistir;
//   2. LO NUESTRO, en orden: la Action (¿corrió?, ¿falló y en qué paso?, ¿quedó trabada?), el token, R2 y la base, el freno
//      (`_cortes.json`, el del esCorte del 28-30/11);
//   3. el ARREGLO: cancelar la trabada, relanzar, levantar el freno si el origen ya contesta, relanzar el parseo, rellenar.
// `juntarHechos` es lo único que lee (con todo inyectado); `diagnosticar` es PURA; `ejecutar` es lo único que actúa.
import { marcaNueva, marcaPuestaDesde } from '../../estaciones-privadas/cortes.mjs';
import { PARSEO, TRABADA } from './fuentes.mjs';

const H = 3600e3, MIN = 60e3;
export const MARGEN_ORIGEN_MIN = 10;     // el origen tiene que estar al menos 10 min adelante de lo nuestro para ser «nuevo»
export const HORAS_PARSEO_MAX = 72;
const hs = (ms) => Math.max(0, Math.round(ms / H * 10) / 10);
const diaAR = (ms) => new Date(ms - 3 * H).toISOString().slice(0, 10);

/** El último archivo que la ronda escribió en R2 para una red: estaciones-internas/<red>/<día ART>/<HHMM UTC>.json(l). */
export function msDeClaveR2(clave) {
  const m = /\/(\d{4}-\d{2}-\d{2})\/(\d{2})(\d{2})\.jsonl?$/.exec(String(clave));
  if (!m) return null;
  const [a, me, d] = m[1].split('-').map(Number);
  let t = Date.UTC(a, me - 1, d, +m[2], +m[3]);
  if (+m[2] < 3) t += 24 * H;                 // la carpeta es el día ARGENTINO: de 00 a 02 UTC ya es el día siguiente
  return t;
}

/**
 * [fix/robot-trabada] La última marca `_rondas/<AAAA-MM-DDTHH>.json` (la ronda la escribe AL EMPEZAR cada hora): su `empezo`,
 * o la hora de la clave + 11 min (el minuto de la ronda) si no se puede leer. Mira el día UTC de hoy y el de ayer.
 * → ms | null (ninguna marca en 2 días) | undefined (R2 no se pudo leer: NO se decide «trabada» por las marcas).
 * [n3 · 3] `alCorrer(run)`: la corrida que la escribió (la ronda nueva la anota), si se pudo leer.
 */
export async function ultimaMarcaRonda(almacen, prefijo, ahoraMs, alCorrer = () => {}) {
  try {
    let clave = null, t = null;
    for (const d of [new Date(ahoraMs - 24 * H), new Date(ahoraMs)].map((x) => x.toISOString().slice(0, 10))) {
      for (const k of await almacen.listar(prefijo + d)) {
        const m = /(\d{4})-(\d{2})-(\d{2})T(\d{2})\.json$/.exec(k);
        if (!m) continue;
        const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], 11);
        if (t == null || ms > t) { t = ms; clave = k; }
      }
    }
    if (clave == null) return null;
    try { const b = await almacen.leer(clave); const j = b && JSON.parse(b.toString()); const e = j && Date.parse(j.empezo); if (Number.isFinite(e)) t = e; if (j && j.run != null) alCorrer(String(j.run), j.intento != null ? String(j.intento) : null); } catch { /* queda la hora de la clave */ }
    return t;
  } catch { return undefined; }
}

/** [fix/robot-trabada] El latido de la cadena (estaciones-privadas/latido.mjs): { t, run, intento } | null (no hay) | undefined
 *  (R2 no se pudo leer). [n3 · 2] `run`/`intento`: la corrida que lo escribió; sólo vale para ESA corrida. */
export async function leerLatido(almacen, clave) {
  try {
    const b = await almacen.leer(clave);
    if (!b) return null;
    try { const j = JSON.parse(b.toString()); const t = Date.parse(j.t); return Number.isFinite(t) ? { t, run: j.run != null ? String(j.run) : null, intento: j.intento != null ? String(j.intento) : null } : null; } catch { return null; }
  } catch { return undefined; }
}

/**
 * [fix/robot-trabada] PURA. La señal de vida de la corrida `c` (la viva): su latido contra trabadaMin. [n3 · 2] El latido vale
 * SÓLO si es de esa corrida (run_id y, si están los dos, run_attempt): un latido residual de otra corrida no cuenta. Sin
 * latido propio (la ronda vieja, o uno ajeno), la marca contra trabadaMarcaMin (contempla la hora salteada).
 * → { ms, cual, umbralMin } | null (null = no se pudo leer R2: no se decide nada por la vida).
 */
export const latidoDe = (hechos, c) => !!(hechos.latidoMs != null && c && hechos.latidoRun != null && String(hechos.latidoRun) === String(c.id)
  && (hechos.latidoIntento == null || c.intento == null || String(hechos.latidoIntento) === String(c.intento)));
export function senalDeVida(hechos, { trabadaMin = TRABADA.trabadaMin, trabadaMarcaMin = TRABADA.trabadaMarcaMin } = {}, c = null) {
  if (hechos.latidoMs === undefined || hechos.ultimaRondaMs === undefined) return null;
  if (latidoDe(hechos, c)) return { ms: hechos.latidoMs, cual: 'latido', umbralMin: trabadaMin };
  return { ms: hechos.ultimaRondaMs, cual: 'marca de ronda', umbralMin: trabadaMarcaMin };
}

/** Lee lo que hace falta para diagnosticar UNA fuente. Cada parte que falla queda en null (no corta el resto). */
// [fix/robot-trabada] `cache` (el de la vuelta): las redes de la ronda comparten la MISMA lectura de corridas y de marcas, así
// diagnostican lo mismo ANTES de cualquier arreglo (y la cancelación / el relanzamiento se hacen una vez, ver ejecutar).
export async function juntarHechos(fuente, { ahoraMs, sondear, actions, almacen, repoVisible, cache = null } = {}) {
  const deCache = async (k, f) => { if (!cache) return f(); if (!cache.has(k)) cache.set(k, f()); return cache.get(k); };
  const hechos = { origen: null, corridas: null, pasoFallido: null, token: null, r2UltimoMs: null, marca: undefined };
  if (sondear) { try { hechos.origen = await sondear(fuente.id); } catch { hechos.origen = { estado: 'no-contesta', ultimoMs: null }; } }
  if (actions && fuente.workflow) {
    try {
      hechos.corridas = await deCache('corridas:' + fuente.workflow, () => actions.corridas(fuente.workflow));
      const ult = hechos.corridas.find((c) => c.status === 'completed');
      if (ult && ult.conclusion === 'failure') hechos.pasoFallido = (await actions.pasoFallido(ult.id)) || '¿?';
    } catch (e) { hechos.corridas = null; hechos.actionsError = (e && e.http) || 'error'; }
  }
  if (almacen && fuente.marcaRonda) {
    const m = await deCache('ronda:' + fuente.marcaRonda, async () => { let run = null, intento = null; const ms = await ultimaMarcaRonda(almacen, fuente.marcaRonda, ahoraMs, (r, n) => { run = r; intento = n; }); return { ms, run, intento }; });
    hechos.ultimaRondaMs = m.ms; hechos.marcaRun = m.run; hechos.marcaIntento = m.intento;
  }
  if (almacen && fuente.latido) {
    const l = await deCache('latido:' + fuente.latido, () => leerLatido(almacen, fuente.latido));
    hechos.latidoMs = l == null ? l : l.t; hechos.latidoRun = l ? l.run : null; hechos.latidoIntento = l ? l.intento : null;
  }
  if (repoVisible && (fuente.tipo === 'granizo' || fuente.tipo === 'radar')) {
    try { hechos.token = (await repoVisible()) ? 'ok' : 'sin-permiso'; } catch (e) { hechos.token = (e && e.http) === 401 || /HTTP 401\b/.test(String(e && e.message)) ? 'vencido' : 'error'; }
  }
  if (almacen && fuente.r2) {
    try {
      let ult = null;
      for (const d of [diaAR(ahoraMs - 24 * H), diaAR(ahoraMs)]) {
        for (const k of await almacen.listar(fuente.r2 + d + '/')) { const t = msDeClaveR2(k); if (t != null && (ult == null || t > ult)) ult = t; }
      }
      hechos.r2UltimoMs = ult;
    } catch { hechos.r2UltimoMs = undefined; }
    if (fuente.marca) {
      try { const b = await almacen.leer(fuente.r2 + '_cortes.json'); hechos.marca = b ? JSON.parse(b.toString()) : null; } catch { hechos.marca = undefined; }
    }
  }
  return hechos;
}

/**
 * PURA. → { causa: 'origen' | 'nuestra' | 'formato' | 'desconocida', hallazgos: [texto], acciones: [{ tipo, … }], queHacer }
 *   acciones: { tipo: 'cancelar', run } · { tipo: 'relanzar', workflow, inputs } · { tipo: 'levantar-marca' } ·
 *             { tipo: 'parseo', horas } · { tipo: 'rellenar', workflow, inputs }
 */
export function diagnosticar(fuente, hechos, { nuestroMs, ahoraMs, trabadaMin = TRABADA.trabadaMin, trabadaMarcaMin = TRABADA.trabadaMarcaMin }) {
  const hallazgos = [], acciones = [];
  let queHacer = null;
  const o = hechos.origen || { estado: 'sin-sonda' };
  const nuestro = nuestroMs == null ? 'nunca' : `hace ${hs(ahoraMs - nuestroMs)} h`;
  // 1 · el origen
  const sinConsulta = o.estado === 'no-contesta';
  const nosFrena = sinConsulta && (o.http === 403 || o.http === 429);
  if (sinConsulta) {
    hallazgos.push(`No se pudo consultar la fuente (${o.http ? 'HTTP ' + o.http : 'sin respuesta o sin red'}): no se sabe si es del origen; se mira lo nuestro.`);
  } else if (o.estado === 'formato') {
    hallazgos.push('La fuente contesta, pero con un formato que el robot no entiende: puede haber cambiado.');
    return { causa: 'formato', hallazgos, acciones, queHacer: `revisar el lector de ${fuente.nombre} (cambio de formato de la fuente)` };
  } else if (o.estado === 'ok') {
    const nuevo = o.ultimoMs != null && o.ultimoMs > (nuestroMs == null ? 0 : nuestroMs) + MARGEN_ORIGEN_MIN * MIN;
    if (!nuevo) {
      hallazgos.push(`La fuente tampoco tiene dato nuevo (su último: ${o.ultimoMs == null ? 'ninguno' : 'hace ' + hs(ahoraMs - o.ultimoMs) + ' h'}; el nuestro: ${nuestro}): es la telemetría de origen.`);
      return { causa: 'origen', hallazgos, acciones, queHacer: null };
    }
    hallazgos.push(`La fuente SÍ tiene dato (hace ${hs(ahoraMs - o.ultimoMs)} h) y el nuestro es de ${nuestro}: el problema es nuestro.`);
  } else hallazgos.push('Esta fuente no se puede consultar en vivo: se mira sólo lo nuestro.');
  // 2 · el token
  if (hechos.token === 'vencido' || hechos.token === 'sin-permiso') {
    hallazgos.push(`El RADAR_TOKEN ${hechos.token === 'vencido' ? 'está vencido o revocado' : 'no tiene permiso sobre hn-radar'}.`);
    queHacer = 'renovar el secreto RADAR_TOKEN de hn-colectores (Settings → Secrets → Actions)';
  }
  // 3 · la Action
  const cs = hechos.corridas;
  if (cs) {
    // la que CORRE manda (una en cola detrás de la cadena espera horas a propósito: concurrency)
    const enCurso = cs.find((c) => c.status === 'in_progress') || cs.find((c) => c.status === 'queued' || c.status === 'pending' || c.status === 'waiting');
    const ult = cs.find((c) => c.status === 'completed');
    const viva = enCurso ? Math.round((ahoraMs - enCurso.creada) / MIN) : 0;
    // [fix/robot-trabada] viva más del umbral y SIN SEÑAL DE VIDA (latido; sin latido, la marca con su umbral largo) en más del
    // umbral → trabada, aunque no llegue al tope. Sin poder leer R2 no se corta nada por la vida.
    const vida = fuente.marcaRonda ? senalDeVida(hechos, { trabadaMin, trabadaMarcaMin }, enCurso) : null;
    const sinMarca = enCurso && enCurso.status === 'in_progress' && vida
      && viva > vida.umbralMin && (vida.ms == null || ahoraMs - vida.ms > vida.umbralMin * MIN);
    if (enCurso && (ahoraMs - enCurso.creada > fuente.topeMin * MIN || sinMarca)) {
      hallazgos.push(sinMarca && viva <= fuente.topeMin
        ? `La cadena de ${fuente.workflow} está TRABADA: viva hace ${viva} min, pero sin ${vida.cual} ${vida.ms == null ? 'en dos días' : 'desde hace ' + Math.round((ahoraMs - vida.ms) / MIN) + ' min'} (umbral ${vida.umbralMin}).`
        : `La vuelta de ${fuente.workflow} está trabada (en curso hace ${viva} min; el tope es ${fuente.topeMin}).`);
      acciones.push({ tipo: 'cancelar', run: enCurso.id, intento: enCurso.intento ?? null, workflow: fuente.workflow });
      if (!nosFrena) acciones.push({ tipo: 'relanzar', workflow: fuente.workflow, inputs: fuente.inputs, trasCancelar: enCurso.id });
    } else if (!enCurso) {
      if (ult && ult.conclusion === 'failure') hallazgos.push(`Action fallida: la última corrida de ${fuente.workflow} falló en el paso «${hechos.pasoFallido || '¿?'}».`);
      else if (!ult) hallazgos.push(`${fuente.workflow} no tiene corridas recientes.`);
      else hallazgos.push(`${fuente.workflow} no está corriendo (la última terminó hace ${Math.round((ahoraMs - (ult.actualizada || ult.creada)) / MIN)} min, ${ult.conclusion}).`);
      if (!queHacer && nosFrena) hallazgos.push(`La fuente nos frena (HTTP ${o.http}): no relanzo ${fuente.workflow} para no insistir.`);
      else if (!queHacer) acciones.push({ tipo: 'relanzar', workflow: fuente.workflow, inputs: fuente.inputs });
    } else hallazgos.push(`${fuente.workflow} está corriendo (hace ${Math.round((ahoraMs - enCurso.creada) / MIN)} min).`);
  } else if (fuente.workflow) hallazgos.push('No se pudieron leer las corridas de Actions' + (hechos.actionsError ? ` (${hechos.actionsError})` : '') + '.');
  // 4 · R2, la base y el freno (sólo las redes de la ronda)
  if (fuente.r2) {
    const marcaDesde = hechos.marca ? marcaPuestaDesde(hechos.marca) : null;
    if (marcaDesde !== null && hechos.marca) {
      hallazgos.push(`El freno de cortes (_cortes.json) está puesto${Number.isFinite(marcaDesde) ? ' hace ' + hs(ahoraMs - marcaDesde) + ' h' : ''}${o.estado === 'ok' ? ' y la fuente ya contesta' : ''}.`);
      if (o.estado === 'ok') acciones.push({ tipo: 'levantar-marca' });
    }
    const r2 = hechos.r2UltimoMs;
    if (r2 != null && ahoraMs - r2 <= fuente.umbralH * H && (nuestroMs == null || r2 > nuestroMs + MARGEN_ORIGEN_MIN * MIN)) {
      const horas = Math.min(HORAS_PARSEO_MAX, Math.max(2, Math.ceil((ahoraMs - (nuestroMs || ahoraMs - 8 * H)) / H) + 1));
      hallazgos.push(`R2 está al día (último archivo hace ${hs(ahoraMs - r2)} h) y la base no: es el parseo.`);
      acciones.push({ tipo: 'parseo', horas });
    } else if (r2 !== undefined) {
      hallazgos.push(`R2: ${r2 == null ? 'ningún archivo de hoy ni de ayer' : 'último archivo hace ' + hs(ahoraMs - r2) + ' h'}.`);
      if (!acciones.length && !queHacer && cs && cs.some((c) => c.status === 'in_progress'))
        queHacer = `mirar el resumen de ${fuente.nombre} en la ronda (Actions → colector-estaciones-privadas): corre pero no escribe esa red`;
    }
  }
  // 5 · el relleno (sólo si hay un modo relleno y el hueco es nuestro)
  if (fuente.relleno && o.estado === 'ok') {
    const desde = new Date(nuestroMs == null ? ahoraMs - 24 * H : nuestroMs).toISOString().slice(0, 13);
    acciones.push({ tipo: 'rellenar', workflow: fuente.workflow, inputs: { ...fuente.relleno, desde } });
  }
  const causa = o.estado === 'ok' || acciones.length || queHacer ? 'nuestra' : 'desconocida';
  if (causa === 'nuestra' && !acciones.length && !queHacer && fuente.workflow)
    queHacer = `mirar la última corrida de ${fuente.workflow} en Actions: corre pero no guarda el dato`;
  if (causa === 'desconocida') hallazgos.push(sinConsulta ? 'Lo nuestro se ve sano, pero la fuente no se pudo consultar: NO está confirmado que sea el origen.'
    : 'Lo nuestro se ve sano: lo más probable es que sea el origen.');
  return { causa, hallazgos, acciones, queHacer };
}

const VIVA = new Set(['in_progress', 'queued', 'pending', 'waiting', 'requested']);
const EN_COLA = new Set(['queued', 'pending', 'waiting', 'requested']);
const SONDEO_MS = 15e3;
const dormirReal = (ms) => new Promise((r) => setTimeout(r, ms));

/** El contexto de UNA vuelta, compartido por todos los incidentes (las 7 redes de la ronda comparten la MISMA corrida). */
export function contextoArreglos({ cancelaciones = {}, ahoraMs, cfg = TRABADA, dormir = dormirReal } = {}) {
  const limite = ahoraMs - 24 * H, c = {};
  for (const [w, l] of Object.entries(cancelaciones || {})) { const v = (l || []).filter((x) => Date.parse(x) >= limite); if (v.length) c[w] = v; }
  return { hechas: new Map(), lecturas: new Map(), cancelaciones: c, cfg: { ...TRABADA, ...cfg }, dormir };
}

/**
 * [fix/robot-trabada] CANCELA UNA corrida trabada, con seguros:
 *   · sólo esa corrida (por id) y sólo si es de ESE workflow y sigue viva (se relee por id antes de tocarla);
 *   · freno: no más de cfg.maxDia cancelaciones por workflow en 24 h (cuenta cada cancel pedido);
 *   · cancel común → espera hasta cfg.esperaMin que termine → si sigue viva, force-cancel → espera 2 min más.
 * → { ok, forzada?, error? ('otro-workflow' | 'freno' | 'sigue-viva' | http) }
 */
export async function cancelarTrabada(actions, run, workflow, ctx, ahoraMs, intento = null) {
  const c = await actions.corrida(run);
  if (!c || c.workflow !== workflow) return { ok: false, error: 'otro-workflow' };
  // [n3 v5 · 2] sólo el MISMO intento diagnosticado: un re-run (otro intento, mismo id) no se toca; sin intento, tampoco
  if (intento == null || c.intento == null) return { ok: false, error: 'sin-intento' };
  if (String(c.intento) !== String(intento)) return { ok: false, error: 'otro-intento' };
  if (!VIVA.has(c.status)) return { ok: true, ya: 'terminada' };
  const hechas = ctx.cancelaciones[workflow] || [];
  if (hechas.length >= ctx.cfg.maxDia) return { ok: false, error: 'freno' };
  ctx.cancelaciones[workflow] = [...hechas, new Date(ahoraMs).toISOString()];
  await actions.cancelar(run);
  const esperar = async (vueltas) => {
    for (let k = 0; k < vueltas; k++) { await ctx.dormir(SONDEO_MS); const s = await actions.corrida(run); if (s && !VIVA.has(s.status)) return true; }
    return false;
  };
  if (await esperar(Math.max(1, Math.ceil(ctx.cfg.esperaMin * 60e3 / SONDEO_MS)))) return { ok: true, forzada: false };
  if (!actions.forzarCancelacion) return { ok: false, error: 'sigue-viva' };
  await actions.forzarCancelacion(run);
  if (await esperar(8)) return { ok: true, forzada: true };
  return { ok: false, forzada: true, error: 'sigue-viva' };
}

/**
 * [fix/robot-trabada] Relanza (o no) y dice si la corrida que queda ARRANCÓ. Un relanzamiento que queda en cola
 * (queued/pending/waiting) detrás de una corrida viva NO es un arreglo: `encolada: true`, y la vuelta siguiente lo verifica.
 *   · trasCancelar: si la trabada no se pudo cancelar, NO se relanza (quedaría en cola detrás de ella);
 *   · si ya hay otra corrida viva del workflow (el cron en cola, o el «Relanzar la cadena» que la cancelada larga sola con
 *     always()), no se manda otra: se sigue ésa.
 */
export async function relanzarYVer(actions, a, ctx) {
  if (a.trasCancelar != null) {
    const c = ctx.hechas.get('cancelar:' + a.trasCancelar);
    if (!c || !c.ok) return { ok: false, error: 'trabada-sigue' };
  }
  const vivas = async () => (await actions.corridas(a.workflow)).filter((c) => c.id !== a.trasCancelar && VIVA.has(c.status));
  let otras = await vivas(), mandada = false;
  if (!otras.length) { await actions.relanzar(a.workflow, a.inputs || {}); mandada = true; await ctx.dormir(SONDEO_MS); otras = await vivas(); }
  const corre = otras.find((c) => c.status === 'in_progress');
  const sigue = corre || otras[0] || null;
  return { ok: true, mandada, run: sigue ? sigue.id : null, intento: sigue ? sigue.intento ?? null : null, encolada: !corre };
}

/**
 * [fix/robot-trabada] PURA. La vuelta siguiente a un relanzamiento: ¿la corrida nueva corre y la ronda dejó marca?
 * v = { workflow, desde (iso), run (la que quedó, id | null), trabada (id | null), marca (bool) }. → { ok: true | false | null, motivo }
 * null = no se pudo mirar (sin corridas): no se escala por eso.
 */
export function verificarArreglo(v, hechos, { ahoraMs, trabadaMin = TRABADA.trabadaMin, trabadaMarcaMin = TRABADA.trabadaMarcaMin } = {}) {
  const cs = hechos.corridas;
  if (!cs) return { ok: null, motivo: 'no se pudieron leer las corridas para verificar el relanzamiento' };
  if (v.trabada != null && cs.some((c) => c.id === v.trabada && VIVA.has(c.status)))
    return { ok: false, motivo: `la corrida trabada de ${v.workflow} SIGUE VIVA: el relanzamiento quedó en cola detrás de ella` };
  const desde = Date.parse(v.desde);
  // [n3 v3 · 1] se verifica UNA corrida: la que se siguió (v.run); sin id, la primera creada DESPUÉS de la decisión. El estado y
  // la señal son de esa misma corrida (y de su intento): el latido de A no acredita a B.
  const seg = v.run != null ? cs.find((c) => String(c.id) === String(v.run))
    : cs.filter((c) => c.id !== v.trabada && c.creada >= desde).sort((a, b) => a.creada - b.creada)[0];
  if (!seg) {
    if (v.run != null) return { ok: null, motivo: `la corrida que se sigue de ${v.workflow} no aparece en la lista` };
    if (cs.some((c) => c.id !== v.trabada && EN_COLA.has(c.status))) return { ok: false, motivo: `la corrida nueva de ${v.workflow} sigue EN COLA (queued/pending), no arrancó` };
    return { ok: false, motivo: `no hay ninguna corrida de ${v.workflow} después del relanzamiento` };
  }
  if (EN_COLA.has(seg.status)) return { ok: false, motivo: `la corrida nueva de ${v.workflow} sigue EN COLA (queued/pending), no arrancó` };
  // [n3 v4 · 2] el intento: el SEGUIDO (v.intento) tiene que ser el que se ve; un re-run (otro intento) no verifica la acción del
  // robot, y sin intento conocido no se puede atribuir → indeterminado
  const seguido = v.run != null ? v.intento : 1;   // [n3 v5 · 3] sin id: el dispatch es el intento 1; su re-run no lo verifica
  if (seguido == null || seg.intento == null) return { ok: null, motivo: `no se conoce el intento de la corrida de ${v.workflow} que se sigue` };
  if (String(seguido) !== String(seg.intento)) return { ok: null, motivo: `la corrida de ${v.workflow} que se sigue se volvió a correr (intento ${seg.intento}, se seguía el ${seguido}): no es el arreglo del robot` };
  // [n3 v3 · 3] terminada: sólo con success verifica algo
  if (seg.status === 'completed' && seg.conclusion !== 'success')
    return { ok: false, motivo: `la corrida nueva de ${v.workflow} terminó con ${seg.conclusion || 'sin conclusión'}` };
  if (!v.marca) return { ok: true, motivo: `la corrida nueva de ${v.workflow} ${seg.status === 'completed' ? 'terminó bien' : 'corre'}` };
  // [n3 · 1] sin poder leer la señal: INDETERMINADO (ni ok ni verificado); la vuelta siguiente reintenta.
  if (hechos.latidoMs === undefined || hechos.ultimaRondaMs === undefined) return { ok: null, motivo: 'la señal de vida de la ronda no se pudo leer (R2)' };
  // [n3 v3 · 1 y 2] la señal: de ESA corrida y de su intento, y ESTRICTAMENTE posterior a la decisión (sin tolerancia)
  const run = String(seg.id), intento = String(seguido);
  const deEsa = (r, n) => r != null && String(r) === run && n != null && String(n) === intento;
  const propia = (hechos.latidoMs != null && deEsa(hechos.latidoRun, hechos.latidoIntento) && hechos.latidoMs > desde)
    || (hechos.ultimaRondaMs != null && deEsa(hechos.marcaRun, hechos.marcaIntento) && hechos.ultimaRondaMs > desde);
  if (propia) return { ok: true, motivo: `la corrida nueva de ${v.workflow} ${seg.status === 'completed' ? 'terminó bien' : 'corre'} y dio señal de vida propia después del relanzamiento` };
  if (hechos.latidoRun == null && hechos.marcaRun == null) return { ok: null, motivo: 'la ronda no anota de qué corrida es su señal (la ronda de antes del latido)' };
  if (seg.status === 'completed') return { ok: false, motivo: `la corrida nueva de ${v.workflow} terminó sin dar señal de vida propia` };
  return { ok: false, motivo: `la corrida nueva de ${v.workflow} está viva pero no dio señal de vida propia después del relanzamiento` };
}

/** Ejecuta las acciones (cada una por su lado: una que falla no corta las otras). → [{ tipo, ok, error?, encolada?, … }]
 *  `ctx` (contextoArreglos) es de la VUELTA: la misma acción pedida por varios incidentes se hace UNA vez (`compartida`). */
export async function ejecutar(acciones, { actions, almacen, fuente, ahoraMs, ctx = contextoArreglos({ ahoraMs }) }) {
  const out = [];
  for (const a of acciones) {
    const clave = a.tipo === 'cancelar' ? 'cancelar:' + a.run : a.tipo === 'relanzar' || a.tipo === 'rellenar' ? `${a.tipo}:${a.workflow}:${JSON.stringify(a.inputs || {})}`
      : a.tipo === 'parseo' ? 'parseo' : null;
    if (clave && ctx.hechas.has(clave)) { out.push({ ...ctx.hechas.get(clave), compartida: true }); continue; }
    let r;
    try {
      if (a.tipo === 'cancelar') r = { tipo: a.tipo, run: a.run, ...(await cancelarTrabada(actions, a.run, a.workflow || fuente.workflow, ctx, ahoraMs, a.intento)) };
      else if (a.tipo === 'relanzar') r = { tipo: a.tipo, ...(await relanzarYVer(actions, a, ctx)) };
      else if (a.tipo === 'rellenar') await actions.relanzar(a.workflow, a.inputs || {});
      else if (a.tipo === 'parseo') await actions.relanzar(PARSEO.workflow, { modo: 'real', horas: String(a.horas) });
      else if (a.tipo === 'levantar-marca') {
        const k = fuente.r2 + '_cortes.json';
        const b = await almacen.leer(k);
        const prev = b ? JSON.parse(b.toString()) : null;
        const { marca, escribir } = marcaNueva(prev, 'ok', new Date(ahoraMs).toISOString());
        if (escribir) await almacen.escribir(k, JSON.stringify({ ...marca, levantada_por: 'robot-avisos' }));
      } else throw new Error('acción desconocida');
      if (!r) r = { tipo: a.tipo, ok: true };
    } catch (e) { r = { tipo: a.tipo, ok: false, error: String((e && (e.http || e.message)) || 'error').slice(0, 40) }; }
    if (clave) ctx.hechas.set(clave, r);
    out.push(r);
  }
  return out;
}

export const TEXTO_ACCION = {
  cancelar: 'cancelé la vuelta trabada', relanzar: 'relancé la Action', verificar: 'verifiqué el relanzamiento', 'levantar-marca': 'levanté el freno de cortes',
  parseo: 'relancé el parseo (R2 → base)', rellenar: 'pedí el relleno de lo que faltó',
};
