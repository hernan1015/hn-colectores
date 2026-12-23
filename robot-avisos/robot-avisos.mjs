// HN AGRO · ROBOT DE AVISOS (pedido de local 2026-12-22_1313). Ver robot-avisos/LEEME.md. USO INTERNO.
// Reemplaza los mails de granizo-frescura y de vigia-estaciones: UN resumen por día y un mail inmediato sólo con más de 2 h
// sin dato, DESPUÉS de diagnosticar (origen o nuestro) y de intentar el arreglo.
//   node robot-avisos/robot-avisos.mjs evaluar --estado <dir> --salida eval.json [--seco]
//        → lee (base, R2, hn-radar), diagnostica, ARREGLA (relanza, cancela, levanta el freno, pide el relleno), deja
//          la MEMORIA (lo que vale si NO sale el mail) en R2 (robot-avisos/estado.json, privado) y en <dir>/estado.json (la
//          copia de la caché), y la fila de registro_procesos; avisar/cambio en GITHUB_OUTPUT. Ver lib/memoria.mjs.
//          --seco: sólo lee y muestra (sin sondas de origen, sin arreglos, sin estado, sin registro).
//   node robot-avisos/robot-avisos.mjs mandar --evaluacion eval.json --estado <dir>
//        → los mails (SATCHI_SMTP_*, SATCHI_VIGIA_DESTINO), CADA UNO confirmado al salir: su efecto (avisado, «resuelto»
//          entregado, resumen del día) se guarda en la memoria en el acto; el que falla queda pendiente para la vuelta siguiente.
//   node robot-avisos/robot-avisos.mjs cadena --estado <dir> → ¿se relanza? (freno tras FRENO_CADENA corridas en rojo, confirmado
//        sólo cuando salió su mail; si falla, sigue relanzando y lo reintenta: ejecutarCadena)
// Entorno: PARSEO_PG_URL (rol colector_estaciones), R2_* (los de la ronda), RADAR_TOKEN (lectura de hn-radar), GITHUB_TOKEN y
// GITHUB_REPOSITORY (Actions de este repo: relanzar y cancelar), VIGIA_ESTACIONES_CLAVE, ROBOT_ORIGEN_AL_RESUMEN (si/no).
// El registro de Actions es PÚBLICO: se imprimen sólo cantidades y claves de fuente (las de estación, contadas).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { REDES, estacionesClave } from '../vigia-estaciones/lib/redes.mjs';
import { leerTodo } from '../vigia-estaciones/lib/lectura.mjs';
import { clavesPublicas } from '../vigia-estaciones/vigia-estaciones.mjs';
import { leerEstado as leerGranizo } from '../granizo-archivo/lib/frescura.mjs';
import { vuelta, mailInmediato, aplicarEfecto } from './lib/robot.mjs';
import { leerMemoria, guardarMemoria, resumenMarcado, marcarResumen, claveDeCache } from './lib/memoria.mjs';
import { armarResumen, tocaResumen, diaAR } from './lib/resumen.mjs';
import { sondear } from './lib/sondas.mjs';
import { clienteActions } from './lib/actions.mjs';

export const PROCESO = 'robot_avisos';
export const PROCESO_LATIDO_VIEJO = 'vigia_estaciones';   // doctor-latido (hn-agro) mira éste: se sigue escribiendo hasta cambiarlo
export const FRENO_CADENA = 4;                            // corridas seguidas con error → la cadena deja de relanzarse (avisa 1 vez)
const FALLAS = new Set(['failure', 'timed_out', 'startup_failure']);

/** La memoria de la vuelta (R2 + caché) y si el resumen de hoy ya salió (la marca del día, aparte del estado). */
export async function cargarMemoria({ almacen, dir, clave, ahoraMs }) {
  const memoria = await leerMemoria({ almacen, dir, clave });
  let resumenYaSalio = false;
  if (tocaResumen(memoria.estado, ahoraMs)) resumenYaSalio = (await resumenMarcado(almacen, diaAR(ahoraMs))) === true;
  return { memoria, resumenYaSalio };
}

/** El archivo del radar: las líneas de manifiesto.txt de dia-<ayer> y dia-<hoy> (hn-radar). null si no se pudo leer. */
export async function leerRadar(cliente, ahoraMs) {
  try {
    if (!(await cliente.repoVisible())) return null;
    const lineas = [];
    for (const d of [diaAR(ahoraMs - 864e5), diaAR(ahoraMs)]) {
      const rel = await cliente.release('dia-' + d);
      if (!rel) continue;
      for (const { buf } of await cliente.leerVarios(rel, (n) => n === 'manifiesto.txt')) lineas.push(...buf.toString().split(/\r?\n/).filter(Boolean));
    }
    return { lineas };
  } catch { return null; }
}

/** La corrida entera, con todo inyectable. lecturas = { estaciones, granizo, radar }. */
/**
 * `memoria` = { origen: 'r2' | 'cache' | 'perdido' | 'ilegible' } (de leerMemoria): con 'perdido' o 'ilegible' la vuelta lo
 * avisa UNA vez («estado perdido, reconstruyo»); con 'ilegible' además no arregla nada (el tope de intentos no se conoce).
 * `resumenYaSalio`: la marca del día en R2 (por si se perdió el estado). Cada mail lleva su `efecto`: lo que confirma al salir.
 */
export async function evaluarAhora({ lecturas, estadoPrev, ahoraMs = Date.now(), deps = {}, claves = {}, origenAlResumen = false, memoria = null, resumenYaSalio = false, torres = null, torresMotivo = null }) {
  const iso = new Date(ahoraMs).toISOString();
  const perdida = !!memoria && (memoria.origen === 'perdido' || memoria.origen === 'ilegible');
  // torres = { externos, lineas, memoria } de torre-vivo/robot-torres.mjs ronda() (TORRES_ON=si): sus incidentes entran como externos
  const v = await vuelta({ lecturas, estadoPrev: perdida ? null : estadoPrev, ahoraMs, deps, claves, origenAlResumen, sinArreglos: !!memoria && memoria.origen === 'ilegible', externos: torres ? torres.externos : null });
  const estado = v.estado;
  if (torres && torres.memoria) estado.torres = torres.memoria;                  // bases e histéresis de las torres, en la misma memoria
  else if (estadoPrev && estadoPrev.torres) estado.torres = estadoPrev.torres;
  if (perdida && !estado.avisoMemoria) estado.avisoMemoria = { cuando: iso, origen: memoria.origen };
  const mails = [];
  const inm = mailInmediato({ avisos: v.avisos, resueltos: v.resueltos, ahoraMs, avisoMemoria: estado.avisoMemoria || null });
  if (inm) mails.push({ tipo: 'inmediato', ...inm, efecto: { avisados: v.avisos.map((a) => a.clave), resueltos: v.resueltos.map((r) => r.clave), memoria: !!estado.avisoMemoria } });
  let conteos = null;
  if (tocaResumen(estado, ahoraMs) && !resumenYaSalio) {
    // revisión n3 de Codex (#38, bloqueante 3): si la ronda de torres NO corrió, el resumen lo dice (nunca una sección vacía)
    const extras = torres ? torres.lineas : torresMotivo ? [lineaTorresNoEvaluadas(torresMotivo)] : [];
    const r = armarResumen({ lecturas, estado, ahoraMs, claves, extras });
    mails.push({ tipo: 'resumen', asunto: r.asunto, cuerpo: r.cuerpo, efecto: { resumen: diaAR(ahoraMs) } });
    conteos = r.conteos;
  }
  // si salen TODOS (para los tests y para comparar); mandar confirma uno por uno
  const estadoSiSale = mails.reduce((e, m) => aplicarEfecto(e, m.efecto, iso), estado);
  const publico = { abiertos: clavesPublicas(Object.keys(estado.incidentes)), avisos: clavesPublicas(v.avisos.map((a) => a.clave)),
    resueltos: clavesPublicas(v.resueltos.map((r) => r.clave)), eventos: v.eventos.length,
    acciones: v.eventos.flatMap((e) => e.acciones).length, mails: mails.map((m) => m.tipo), memoria: memoria ? memoria.origen : null,
    torres: torres ? 'evaluadas' : torresMotivo ? 'no evaluadas: ' + torresMotivo : null };
  const sinGuardado = (e) => { if (!e) return e; const { guardado, ...r } = e; return r; };
  return { ahora: iso, mails, estadoSiNoSale: estado, estadoSiSale, eventos: v.eventos, publico, conteos,
    cambio: JSON.stringify(sinGuardado(estadoPrev)) !== JSON.stringify(estado) };
}

export const lineaTorresNoEvaluadas = (motivo) => `TORRES DE FLUJO: no evaluadas (${motivo}) · no se sabe si están bien: sus incidentes abiertos quedan como estaban`;

/**
 * La ronda de las torres de flujo (torre-vivo), sólo con TORRES_ON=si: lee su propio depósito privado (TORRES_R2_*). Si no
 * corre (apagada, sin credenciales o con error), la vuelta sigue sin ellas, pero con el MOTIVO, que va al resumen y al registro.
 * `cargar` es inyectable para los tests. → { torres, motivo }
 */
/**
 * La memoria que se le pasa a la ronda de torres (revisión n3 v7 de Codex): sus bases y abiertas, MÁS todo incidente de torre
 * que el robot tenga abierto (clave torre:<id>:<código>). Así, aunque la memoria de la ronda se haya perdido o atrasado, la
 * ronda sabe qué está abierto y le aplica su histéresis y su predicado de recuperación.
 */
export function memoriaDeTorres(estado) {
  const m = (estado && estado.torres) || {};
  const abiertas = Object.fromEntries(Object.entries(m.abiertas || {}).map(([t, cs]) => [t, [...cs]]));
  for (const k of Object.keys((estado && estado.incidentes) || {})) {
    const x = /^torre:([^:]+):(.+)$/.exec(k);
    if (!x) continue;
    abiertas[x[1]] = [...new Set([...(abiertas[x[1]] || []), x[2]])];
  }
  return { ...m, abiertas };
}

export async function rondaDeTorres({ env, memoria, ahoraMs, cargar = null }) {
  if (env.TORRES_ON !== 'si') return { torres: null, motivo: 'TORRES_ON apagado' };
  try {
    const m = cargar ? await cargar() : { ronda: (await import('../torre-vivo/robot-torres.mjs')).ronda, almacenDeEntorno: (await import('../torre-vivo/lib/almacen.mjs')).almacenDeEntorno };
    const alm = m.almacenDeEntorno(env);
    if (!alm) return { torres: null, motivo: 'faltan las credenciales TORRES_R2_*' };
    return { torres: await m.ronda({ almacen: alm, env, ahoraMs, memoria: memoriaDeTorres(memoria && memoria.estado) }), motivo: null };
  } catch (e) {
    return { torres: null, motivo: 'error en la ronda: ' + String((e && (e.codigo || e.code)) || 'error').slice(0, 30) };
  }
}

// revisión n3 de Codex (#38, bloqueante 1; y la observación de #36 para las estaciones): registro_procesos NO recibe ids de
// torres ni de estaciones. La clave se reemplaza por un ALIAS estable y no reversible: HMAC-SHA256 con una clave derivada
// del secreto del robot (sin el secreto no se puede volver al id, ni probando ids a mano). Sin secreto, el id se tapa («*»).
export function claveDeAlias(secreto) {
  if (!secreto) return null;
  return Buffer.from(crypto.hkdfSync('sha256', String(secreto), 'hn-colectores/robot-avisos', 'alias-de-registro/v1', 32));
}
export const aliasDe = (id, clave) => (clave ? crypto.createHmac('sha256', clave).update(String(id)).digest('hex').slice(0, 12) : '*');
export function clavePrivada(k, clave) {
  const s = String(k);
  let m = /^torre:([^:]+):(.+)$/.exec(s);
  if (m) return `torre:${aliasDe('torre:' + m[1], clave)}:${m[2]}`;
  m = /^estacion:([^:]+):(.+)$/.exec(s);
  if (m) return `estacion:${m[1]}:${aliasDe('estacion:' + m[1] + ':' + m[2], clave)}`;
  return s;
}
export const eventosParaRegistro = (eventos, clave) => (eventos || []).map((e) => ({ ...e, clave: clavePrivada(e.clave, clave) }));

/** registro_procesos: una fila por vuelta con los eventos (incidente, causa, acción y resultado) y el latido viejo. Sin ids. */
export async function registrar(db, ev, { lecturaOk, claveAlias = null }) {
  if (!db) return { registrado: false, motivo: 'sin base' };
  const out = {};
  const filas = [[PROCESO, lecturaOk && !ev.eventos.some((e) => e.acciones.some((a) => a.endsWith(':falló'))), { eventos: eventosParaRegistro(ev.eventos, claveAlias), abiertos: ev.publico.abiertos, mails: ev.publico.mails, conteos: ev.conteos, ...(ev.publico.torres ? { torres: ev.publico.torres } : {}) }],
    [PROCESO_LATIDO_VIEJO, lecturaOk, { por: 'robot-avisos', abiertos: ev.publico.abiertos }]];
  for (const [proceso, ok, resumen] of filas) {
    try { await db.q('insert into public.registro_procesos (proceso, ok, resumen) values ($1, $2, ($3::text)::jsonb)', [proceso, !!ok, JSON.stringify(resumen)], 'registro'); out[proceso] = 'ok'; }
    catch (e) { out[proceso] = String((e && (e.codigo || e.code)) || 'error').slice(0, 30); }
  }
  return out;
}

/**
 * Los mails, CADA UNO CONFIRMADO POR SEPARADO (revisión n3, bloqueante 2): tras cada envío que sale, se aplica su efecto
 * (avisado, «resuelto» entregado, resumen del día, aviso de memoria) y se guarda la memoria (R2 + caché) en el acto. Si uno
 * falla, su efecto NO se aplica (el «resuelto» queda pendiente y se reintenta la vuelta siguiente) y se sigue con el otro.
 * Base: el estado que dejó evaluar (ev.estadoSiNoSale). Tira al final si alguno falló (la corrida queda en rojo).
 */
export async function ejecutarMandar(ev, { enviar, cfg, dirEstado, almacen = null, claveCache = null, ahoraMs = Date.now() }) {
  if (!ev || !ev.mails || !ev.mails.length) return { enviados: 0, motivo: 'nada que mandar' };
  const mem = { almacen, dir: dirEstado, clave: claveCache };
  const cuando = Math.max(ahoraMs, Date.parse(ev.ahora) + 1);
  let estado = ev.estadoSiNoSale;
  const enviados = [], fallados = [];
  for (const m of ev.mails) {
    try { await enviar({ ...cfg, asunto: m.asunto, cuerpo: m.cuerpo }); } catch { fallados.push(m.tipo); continue; }
    estado = aplicarEfecto(estado, m.efecto, ev.ahora);
    await guardarMemoria(mem, estado, cuando);
    enviados.push(m.tipo);
    if (m.efecto && m.efecto.resumen) await marcarResumen(almacen, m.efecto.resumen, cuando);
  }
  if (fallados.length) throw Object.assign(new Error(`no salió: ${fallados.join(', ')} (salió: ${enviados.join(', ') || 'nada'})`), { enviados, fallados });
  return { enviados: enviados.length };
}

/** LA CADENA: ¿toca frenar? Con FRENO_CADENA corridas seguidas con error (esta incluida). Sólo cuenta: el freno lo
 *  CONFIRMA ejecutarCadena, y recién después de que salió el aviso de freno. */
export function decidirCadena({ previas = [], actualFallo, n = FRENO_CADENA }) {
  if (!actualFallo) return { frena: false, seguidas: 0 };
  let seguidas = 1;
  for (const c of previas) { if (FALLAS.has(c)) seguidas++; else break; }
  return { frena: seguidas >= n, seguidas };
}

export const AVISO_FRENO = (seguidas) => ({ asunto: '⚠ HN AGRO: el robot de avisos se frenó',
  cuerpo: `El robot de avisos falló ${seguidas} corridas seguidas y dejó de relanzarse (para no gastar minutos en vano).\n` +
    'QUÉ HAY QUE HACER: mirar Actions → robot-avisos (el paso en rojo). Las corridas programadas lo vuelven a intentar solas; si una sale bien, la cadena sigue.\n' +
    'Mientras tanto NO hay vigilancia de SATCHI ni de las estaciones.' });

/**
 * La cadena con el freno CONFIRMADO AL SALIR EL AVISO (revisión n3 v2 de Codex, bloqueante 2). En la memoria, `freno`:
 *   { pendiente: iso, seguidas }  → tocaba frenar pero el aviso no salió: la cadena SIGUE relanzándose y cada corrida roja
 *                                   lo reintenta (vigilar sin avisar nunca);
 *   { avisado: iso, seguidas }    → el aviso salió: recién ahí relanzar = no, y no se vuelve a mandar.
 * Una corrida verde borra el freno (el próximo vuelve a avisar). → { relanzar, aviso: 'no' | 'enviado' | 'fallo' | 'ya', seguidas }
 */
export async function ejecutarCadena({ previas, actualFallo, enviar, cfg = {}, mem, ahoraMs = Date.now() }) {
  const d = decidirCadena({ previas, actualFallo });
  const iso = new Date(ahoraMs).toISOString();
  const { estado: leido } = await leerMemoria(mem);
  const estado = leido || { v: 2, incidentes: {}, historial: [], resumenes: {}, pendientes: {} };
  const freno = estado.freno || null;
  if (!d.frena) {
    if (freno && !actualFallo) { const { freno: _f, ...resto } = estado; await guardarMemoria(mem, resto, ahoraMs); }
    return { relanzar: true, aviso: 'no', seguidas: d.seguidas };
  }
  if (freno && freno.avisado) return { relanzar: false, aviso: 'ya', seguidas: d.seguidas };
  try { await enviar({ ...cfg, ...AVISO_FRENO(d.seguidas) }); }
  catch {
    await guardarMemoria(mem, { ...estado, freno: { pendiente: (freno && freno.pendiente) || iso, seguidas: d.seguidas } }, ahoraMs);
    return { relanzar: true, aviso: 'fallo', seguidas: d.seguidas };
  }
  await guardarMemoria(mem, { ...estado, freno: { avisado: iso, seguidas: d.seguidas } }, ahoraMs);
  return { relanzar: false, aviso: 'enviado', seguidas: d.seguidas };
}

function arg(n) { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; }
const limpio = (e) => String((e && e.message) || e).replace(/https?:\/\/\S+/g, '<url>').replace(/postgres(ql)?:\/\/\S+/g, '<pg>').slice(0, 120);

/** Las credenciales R2_* de la ronda (depósito PRIVADO), o null. */
async function almacenDeEntorno(env) {
  if (!(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET)) return null;
  const { almacenR2 } = await import('../sipan-alto-valle/lib/almacen.mjs');
  return almacenR2({ cuenta: env.R2_ACCOUNT_ID, clave: env.R2_ACCESS_KEY_ID, secreto: env.R2_SECRET_ACCESS_KEY, deposito: env.R2_BUCKET });
}

async function main() {
  const modo = process.argv[2];
  const dirEstado = arg('--estado') || '.robot-avisos-estado';
  const env = process.env;
  if (modo === 'evaluar') {
    const seco = process.argv.includes('--seco');
    const ahoraMs = Date.now();
    let db = null, radar = null;
    let almacen = await almacenDeEntorno(env);
    if (env.PARSEO_PG_URL) {
      try { const { conectarPg } = await import('../estaciones-parseo/lib/base.mjs'); db = await conectarPg({ url: env.PARSEO_PG_URL }); }
      catch (e) { db = { q: async () => { throw Object.assign(new Error('conectar'), { codigo: String((e && e.codigo) || 'conectar') }); }, cerrar: async () => {} }; }
    }
    if (env.RADAR_TOKEN) { const { clienteReleases } = await import('../lib/releases.mjs'); try { radar = clienteReleases({ token: env.RADAR_TOKEN, repo: 'hernan1015/hn-radar', userAgent: 'hn-colectores-robot-avisos' }); } catch { radar = null; } }
    const sinLlave = (que) => ({ q: async () => { throw Object.assign(new Error(que), { codigo: 'sin_llave' }); }, leer: async () => { throw Object.assign(new Error(que), { codigo: 'sin_llave' }); }, escribir: async () => { throw new Error(que); }, listar: async () => { throw new Error(que); }, cerrar: async () => {} });
    if (!seco && !db) db = sinLlave('base');
    if (!seco && !almacen) almacen = sinLlave('r2');
    const claves = estacionesClave(env.VIGIA_ESTACIONES_CLAVE);
    const lecturas = {
      estaciones: await leerTodo({ db, almacen, ahoraMs, redes: REDES, claves }),
      granizo: radar ? await leerGranizo(radar, ahoraMs) : null,
      radar: radar ? await leerRadar(radar, ahoraMs) : null,
    };
    const deps = seco ? {} : {
      sondear: (id) => sondear(id, { ahoraMs, almacen, diaAR: diaAR(ahoraMs) }),
      actions: clienteActions({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY }),
      almacen, repoVisible: radar ? () => radar.repoVisible() : null,
    };
    const mem = { almacen, dir: dirEstado, clave: claveDeCache(env.R2_SECRET_ACCESS_KEY) };
    const { memoria, resumenYaSalio } = await cargarMemoria({ ...mem, ahoraMs });
    // las torres de flujo (torre-vivo): si la ronda no corre, el motivo va al resumen y al registro (nunca en silencio)
    const { torres, motivo: torresMotivo } = await rondaDeTorres({ env, memoria, ahoraMs });
    const v = await evaluarAhora({ lecturas, estadoPrev: memoria.estado, ahoraMs, deps, claves, origenAlResumen: env.ROBOT_ORIGEN_AL_RESUMEN === 'si', memoria, resumenYaSalio, torres, torresMotivo });
    let reg = { motivo: 'seco' }, guardado = { motivo: 'seco' };
    if (!seco) {
      guardado = await guardarMemoria(mem, v.estadoSiNoSale, ahoraMs);     // lo que vale si NO sale ningún mail
      reg = await registrar(db, v, { lecturaOk: lecturas.estaciones.base === 'ok' && lecturas.estaciones.r2 === 'ok' && !!lecturas.granizo && !!lecturas.radar, claveAlias: claveDeAlias(env.R2_SECRET_ACCESS_KEY) });
    }
    if (db && db.cerrar) await db.cerrar();
    console.log('robot-avisos:', JSON.stringify({ base: lecturas.estaciones.base, r2: lecturas.estaciones.r2, granizo: lecturas.granizo ? 'ok' : 'sin-lectura',
      radar: lecturas.radar ? 'ok' : 'sin-lectura', ...v.publico, memoriaR2: memoria.r2, guardado, registro: reg }));
    const salida = arg('--salida');
    if (salida) fs.writeFileSync(salida, JSON.stringify(v));
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `avisar=${v.mails.length ? 'si' : 'no'}\ncambio=${!seco && v.cambio ? 'si' : 'no'}\n`);
    return;
  }
  if (modo === 'mandar') {
    const f = arg('--evaluacion');
    if (!f) throw new Error('mandar necesita --evaluacion (la de evaluar): no se vuelve a leer');
    const { mandar, desdeEntorno } = await import('../vigia/lib/correo.mjs');
    const r = await ejecutarMandar(JSON.parse(fs.readFileSync(f, 'utf8')), { enviar: mandar, cfg: desdeEntorno(), dirEstado, almacen: await almacenDeEntorno(env), claveCache: claveDeCache(env.R2_SECRET_ACCESS_KEY) });
    console.log('robot-avisos:', r.enviados ? r.enviados + ' mail(s) enviado(s)' : r.motivo);
    return;
  }
  if (modo === 'cadena') {
    // ¿se relanza la cadena? Lee las corridas anteriores de este workflow (sólo conclusiones) y decide; si se frena, UN mail.
    let previas = [];
    try {
      const act = clienteActions({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY });
      const cs = act ? await act.corridas('robot-avisos.yml', 20) : [];
      previas = cs.filter((c) => String(c.id) !== String(env.GITHUB_RUN_ID) && c.status === 'completed').map((c) => c.conclusion);
    } catch { previas = []; }          // sin poder leer: no se frena (mejor seguir vigilando)
    // el freno se confirma recién cuando sale el aviso: si el mail falla, se sigue relanzando y se reintenta (ejecutarCadena)
    const { mandar, desdeEntorno } = await import('../vigia/lib/correo.mjs');
    const mem = { almacen: await almacenDeEntorno(env), dir: dirEstado, clave: claveDeCache(env.R2_SECRET_ACCESS_KEY) };
    let d;
    try { d = await ejecutarCadena({ previas, actualFallo: env.ESTA_FALLO === 'true', enviar: (m) => mandar({ ...desdeEntorno(), ...m }), mem }); }
    catch (e) { console.log('robot-avisos cadena: error, sigue', limpio(e)); d = { relanzar: true, aviso: 'error' }; }
    console.log('robot-avisos cadena:', JSON.stringify(d));
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `relanzar=${d.relanzar ? 'si' : 'no'}\n`);
    return;
  }
  throw new Error('modo: evaluar | mandar | cadena');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main().catch((e) => { console.error('robot-avisos: error', limpio(e)); process.exit(1); });
}
