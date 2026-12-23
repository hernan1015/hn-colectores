// HN AGRO · robot de avisos · ESCENARIOS FALSOS para los tests (sin red, sin base, sin R2, sin mail). Datos inventados.
import { REDES } from '../../vigia-estaciones/lib/redes.mjs';

export const H = 3600e3, MIN = 60e3;
// 22/12/2026 15:00 ART: fuera de la ventana del resumen (09-12 ART)
export const AHORA = Date.parse('2026-12-22T18:00:00Z');
// 22/12/2026 09:30 ART: dentro de la ventana del resumen
export const AHORA_RESUMEN = Date.parse('2026-12-22T12:30:00Z');

const p2 = (n) => String(n).padStart(2, '0');
export function nombreBarrido(ms, estado = 'buena') {
  const d = new Date(Math.floor(ms / 600e3) * 600e3);
  return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}T${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}Z.${estado}.json.gz`;
}
export function lineaRadar(ms, radar = 'RMA1') {
  const s = new Date(Math.floor(ms / 600e3) * 600e3 - 3 * H).toISOString();
  return `${radar}/${s.slice(0, 4)}${s.slice(5, 7)}${s.slice(8, 10)}${s.slice(11, 13)}${s.slice(14, 16)}00`;
}

/** Todo sano a `ahora`. `cambios` = { <red>: { ultimoDato, estaciones, marca }, granizo, radar }. */
export function lecturas(ahora, cambios = {}) {
  const porRed = {};
  for (const r of REDES) {
    const c = cambios[r.id] || {};
    porRed[r.id] = {
      datos: { ultimoDato: 'ultimoDato' in c ? c.ultimoDato : ahora - 30 * MIN, n24: c.n24 ?? 10, serie: Array(7).fill(10) },
      marca: r.marca ? (c.marca ?? null) : undefined,
      estaciones: r.porEstacion ? (c.estaciones || [{ id: '7', dias: 30, ultimo: ahora - 30 * MIN }]) : null,
    };
  }
  const granizo = 'granizo' in cambios ? cambios.granizo : { barridos: [{ name: nombreBarrido(ahora - 10 * MIN), created_at: new Date(ahora - 5 * MIN).toISOString() }] };
  const radar = 'radar' in cambios ? cambios.radar : { lineas: [lineaRadar(ahora - 10 * MIN)] };
  return { estaciones: { base: 'ok', r2: 'ok', porRed }, granizo, radar };
}

/**
 * Actions falso: anota cada llamada. `corridas` = { workflow: [corridas] } (la más nueva primero).
 * [fix/robot-trabada] Las corridas son MUTABLES: cancelar / forzar la terminan (y la primera en cola del workflow arranca,
 * como la concurrency de GitHub). `cancela`: 'si' (el cancel común la suelta) | 'forzada' (sólo force-cancel) | 'no' (runner
 * colgado: nada la suelta). Lo relanzado: con `persistente`, queda en la lista (en cola si hay una viva, o `nuevaEnCola`);
 * sin `persistente` (los tests viejos), se ve UNA vez corriendo y después queda terminada EN ROJO (el arreglo no alcanzó).
 * `dormir`: el sondeo del cancel no espera de verdad.
 */
export function actionsFalso({ corridas = {}, paso = 'Rondas', falla = false, cancela = 'si', persistente = false, nuevaEnCola = false, ahora = AHORA } = {}) {
  const llamadas = [];
  const runs = {};
  for (const [w, l] of Object.entries(corridas)) runs[w] = l.map((c) => ({ ...c, workflow: w }));
  let sig = 1000, efimera = null;
  const buscar = (id) => { for (const l of Object.values(runs)) { const c = l.find((x) => x.id === id); if (c) return c; } return null; };
  const terminar = (c) => {
    c.status = 'completed'; c.conclusion = 'cancelled';
    const l = runs[c.workflow];
    if (l.some((x) => x.status === 'in_progress')) return;
    const cola = l.filter((x) => x.status === 'queued' || x.status === 'pending').sort((a, b) => a.creada - b.creada);
    if (cola[0]) { cola[0].status = 'in_progress'; cola[0].creada = ahora; }   // run_started_at: cuando arranca
  };
  return {
    llamadas, runs,
    async corridas(w) {
      llamadas.push(['corridas', w]);
      const l = (runs[w] || []).map((c) => ({ intento: 1, ...c }));
      if (efimera && efimera.workflow === w) { l.unshift({ intento: 1, ...efimera }); (runs[w] = runs[w] || []).unshift({ ...efimera, status: 'completed', conclusion: 'failure' }); efimera = null; }
      return l;
    },
    async corrida(id) { llamadas.push(['corrida', id]); const c = buscar(id); return c ? { intento: 1, ...c } : null; },
    async pasoFallido(id) { llamadas.push(['paso', id]); return paso; },
    async relanzar(w, inputs) {
      llamadas.push(['relanzar', w, inputs]);
      if (falla) throw Object.assign(new Error('x'), { http: 403 });
      const l = (runs[w] = runs[w] || []);
      const viva = l.some((x) => x.status === 'in_progress');
      const nueva = { id: sig++, status: persistente && (viva || nuevaEnCola) ? 'queued' : 'in_progress', conclusion: null, event: 'workflow_dispatch', creada: ahora, actualizada: ahora, workflow: w };
      if (persistente) l.unshift(nueva); else efimera = nueva;
      return true;
    },
    async cancelar(id) { llamadas.push(['cancelar', id]); const c = buscar(id); if (c && cancela === 'si') terminar(c); return true; },
    async forzarCancelacion(id) { llamadas.push(['forzar', id]); const c = buscar(id); if (c && cancela !== 'no') terminar(c); return true; },
    async dormir() {},
  };
}

/** [fix/robot-trabada] La marca de ronda que la ronda deja al EMPEZAR cada hora (estaciones-internas/_rondas/<AAAA-MM-DDTHH>.json). */
export const marcaRonda = (ms, run = null) => ({ [`estaciones-internas/_rondas/${new Date(ms).toISOString().slice(0, 13)}.json`]: JSON.stringify({ empezo: new Date(ms).toISOString(), ...(run != null ? { run: String(run) } : {}) }) });
/** [n3] El latido de la cadena, de la corrida `run` (estaciones-privadas/latido.mjs). */
export const LATIDO = 'estaciones-internas/_rondas/_latido.json';
export const latidoDe = (ms, run, intento = '1') => ({ [LATIDO]: JSON.stringify({ t: new Date(ms).toISOString(), fase: 'helada', run: String(run), intento }) });

/** R2 falso en memoria. */
export function almacenFalso(objetos = {}) {
  const o = { ...objetos }, escritos = [];
  return {
    escritos,
    async leer(k) { return k in o ? Buffer.from(o[k]) : null; },
    async escribir(k, c) { o[k] = String(c); escritos.push([k, String(c)]); return true; },
    async listar(pref) { return Object.keys(o).filter((k) => k.startsWith(pref)).sort(); },
  };
}

/** Sondas falsas: { id: resultado }; anota cuáles se pidieron. */
export function sondasFalsas(res = {}) {
  const pedidas = [];
  const f = async (id) => { pedidas.push(id); return res[id] || { estado: 'sin-sonda', ultimoMs: null }; };
  f.pedidas = pedidas;
  return f;
}

export const terminada = (ahora, { conclusion = 'success', haceMin = 50 } = {}) => ({ id: 11, status: 'completed', conclusion, event: 'workflow_dispatch', creada: ahora - (haceMin + 5) * MIN, actualizada: ahora - haceMin * MIN });
export const enCurso = (ahora, haceMin = 20) => ({ id: 22, status: 'in_progress', conclusion: null, event: 'workflow_dispatch', creada: ahora - haceMin * MIN, actualizada: ahora });
