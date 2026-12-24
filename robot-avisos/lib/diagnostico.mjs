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
import { PARSEO } from './fuentes.mjs';
import { claveMarca, FUENTES_HELADAS, tocaTemporadaHeladas } from '../../estaciones-parseo/parsear.mjs';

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

// [r2 · 24/12] EL ÚLTIMO ARCHIVO DE UNA RED SALE DE LAS MARCAS DE LAS RONDAS, no de un LIST (clase A) por día.
// La ronda horaria (estaciones-privadas/ronda.mjs) anota en `_rondas/<AAAA-MM-DDTHH UTC>.json` las claves que guardó esa
// hora (`claves`); el parseo ya las lee así (estaciones-parseo/parsear.mjs, de donde salen claveMarca y la temporada de
// heladas). Acá se leen con GET (clase B) de la hora más nueva para atrás, y se para en la primera que trae un archivo de
// la red: ése es el último, el mismo que daría el LIST. Vuelve al LIST de respaldo (con el MISMO resultado de antes):
//   · si NINGUNA hora de los dos días tiene marca (la cadena parada, o una carpeta de prueba sin _rondas);
//   · si una marca más nueva que el archivo encontrado no tiene `claves` (de antes del cambio, o una ronda cortada o que
//     sigue corriendo: puede haber escrito archivos que no anotó todavía), es ilegible o trae una clave rara;
//   · si el GET de una marca falla, o si el archivo encontrado no está en R2 (la ronda anota ANTES de escribir: un PUT
//     que no llegó queda en la marca);
//   · para las redes de la mini-ronda de heladas, si los dos días tocan la temporada (no escriben marca).
// Las marcas se leen una vez por vuelta (`memoMarcas`, compartido entre las fuentes del mismo diagnóstico).
const inicioDiaAR = (dia) => Date.parse(dia + 'T03:00:00Z');     // la carpeta del día argentino empieza a las 03 UTC

async function leerMarcaMemo(almacen, h, memo, cuenta) {
  const k = claveMarca(h);
  if (memo && memo.has(k)) return memo.get(k);
  cuenta.marcas++;
  const p = (async () => {
    const b = await almacen.leer(k);
    if (!b) return null;
    let m;
    try { m = JSON.parse(b.toString('utf8')); } catch { return 'ilegible'; }
    return m && typeof m === 'object' && !Array.isArray(m) ? m : 'ilegible';
  })();
  if (memo) memo.set(k, p);
  return p;
}

/** → { ultimo: ms | null } si las marcas alcanzan, o { respaldo: motivo } para ir al LIST. `cuenta` suma los GET. */
export async function ultimoDeMarcas(almacen, fuente, dias, ahoraMs, { memo = null, cuenta = { marcas: 0, comprobados: 0 } } = {}) {
  const desde = Math.min(...dias.map(inicioDiaAR));
  if (FUENTES_HELADAS.includes(fuente.id) && tocaTemporadaHeladas(desde, ahoraMs)) return { respaldo: 'heladas' };
  const prefijos = dias.map((d) => fuente.r2 + d + '/');
  let alguna = false;
  // desde la hora SIGUIENTE a la de ahora (una ronda que arrancó mientras corre el robot) hasta el comienzo del día de ayer
  for (let h = Math.floor(ahoraMs / H) * H + H; h >= desde; h -= H) {
    let marca;
    try { marca = await leerMarcaMemo(almacen, h, memo, cuenta); } catch { return { respaldo: 'marca_no_se_pudo_leer' }; }
    if (marca === null) continue;
    alguna = true;
    if (marca === 'ilegible' || !Array.isArray(marca.claves)) return { respaldo: 'marca_sin_claves' };
    let top = null;
    for (const k of marca.claves) {
      if (typeof k !== 'string') return { respaldo: 'marca_rara' };
      if (!prefijos.some((p) => k.startsWith(p))) continue;
      const t = msDeClaveR2(k);
      if (t == null) continue;
      if (Math.floor(t / H) * H !== h) return { respaldo: 'marca_rara' };   // una clave de otra hora: no es de fiar
      if (!top || t > top.t) top = { t, k };
    }
    if (!top) continue;
    cuenta.comprobados++;
    let b;
    try { b = await almacen.leer(top.k); } catch { return { respaldo: 'archivo_no_se_pudo_leer' }; }
    return b ? { ultimo: top.t } : { respaldo: 'archivo_anotado_falta' };
  }
  return alguna ? { ultimo: null } : { respaldo: 'sin_marcas' };
}

/** Lee lo que hace falta para diagnosticar UNA fuente. Cada parte que falla queda en null (no corta el resto). */
export async function juntarHechos(fuente, { ahoraMs, sondear, actions, almacen, repoVisible, memoMarcas = null } = {}) {
  const hechos = { origen: null, corridas: null, pasoFallido: null, token: null, r2UltimoMs: null, marca: undefined };
  if (sondear) { try { hechos.origen = await sondear(fuente.id); } catch { hechos.origen = { estado: 'no-contesta', ultimoMs: null }; } }
  if (actions && fuente.workflow) {
    try {
      hechos.corridas = await actions.corridas(fuente.workflow);
      const ult = hechos.corridas.find((c) => c.status === 'completed');
      if (ult && ult.conclusion === 'failure') hechos.pasoFallido = (await actions.pasoFallido(ult.id)) || '¿?';
    } catch (e) { hechos.corridas = null; hechos.actionsError = (e && e.http) || 'error'; }
  }
  if (repoVisible && (fuente.tipo === 'granizo' || fuente.tipo === 'radar')) {
    try { hechos.token = (await repoVisible()) ? 'ok' : 'sin-permiso'; } catch (e) { hechos.token = (e && e.http) === 401 || /HTTP 401\b/.test(String(e && e.message)) ? 'vencido' : 'error'; }
  }
  if (almacen && fuente.r2) {
    const dias = [diaAR(ahoraMs - 24 * H), diaAR(ahoraMs)];
    const cuenta = { marcas: 0, comprobados: 0 };
    const r = await ultimoDeMarcas(almacen, fuente, dias, ahoraMs, { memo: memoMarcas, cuenta });
    hechos.r2Ops = { origen: r.respaldo ? 'listado_' + r.respaldo : 'marcas', listados: 0, marcas: cuenta.marcas, comprobados: cuenta.comprobados };
    if (!r.respaldo) hechos.r2UltimoMs = r.ultimo;
    else {
      try {
        let ult = null;
        for (const d of dias) {
          hechos.r2Ops.listados++;
          for (const k of await almacen.listar(fuente.r2 + d + '/')) { const t = msDeClaveR2(k); if (t != null && (ult == null || t > ult)) ult = t; }
        }
        hechos.r2UltimoMs = ult;
      } catch { hechos.r2UltimoMs = undefined; }
    }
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
export function diagnosticar(fuente, hechos, { nuestroMs, ahoraMs }) {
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
    if (enCurso && ahoraMs - enCurso.creada > fuente.topeMin * MIN) {
      hallazgos.push(`La vuelta de ${fuente.workflow} está trabada (en curso hace ${Math.round((ahoraMs - enCurso.creada) / MIN)} min; el tope es ${fuente.topeMin}).`);
      acciones.push({ tipo: 'cancelar', run: enCurso.id });
      if (!nosFrena) acciones.push({ tipo: 'relanzar', workflow: fuente.workflow, inputs: fuente.inputs });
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

/** Ejecuta las acciones (cada una por su lado: una que falla no corta las otras). → [{ tipo, ok, error? }] */
export async function ejecutar(acciones, { actions, almacen, fuente, ahoraMs }) {
  const out = [];
  for (const a of acciones) {
    try {
      if (a.tipo === 'cancelar') await actions.cancelar(a.run);
      else if (a.tipo === 'relanzar' || a.tipo === 'rellenar') await actions.relanzar(a.workflow, a.inputs || {});
      else if (a.tipo === 'parseo') await actions.relanzar(PARSEO.workflow, { modo: 'real', horas: String(a.horas) });
      else if (a.tipo === 'levantar-marca') {
        const k = fuente.r2 + '_cortes.json';
        const b = await almacen.leer(k);
        const prev = b ? JSON.parse(b.toString()) : null;
        const { marca, escribir } = marcaNueva(prev, 'ok', new Date(ahoraMs).toISOString());
        if (escribir) await almacen.escribir(k, JSON.stringify({ ...marca, levantada_por: 'robot-avisos' }));
      } else throw new Error('acción desconocida');
      out.push({ tipo: a.tipo, ok: true });
    } catch (e) { out.push({ tipo: a.tipo, ok: false, error: String((e && (e.http || e.message)) || 'error').slice(0, 40) }); }
  }
  return out;
}

export const TEXTO_ACCION = {
  cancelar: 'cancelé la vuelta trabada', relanzar: 'relancé la Action', 'levantar-marca': 'levanté el freno de cortes',
  parseo: 'relancé el parseo (R2 → base)', rellenar: 'pedí el relleno de lo que faltó',
};
