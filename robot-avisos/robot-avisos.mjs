// HN AGRO · ROBOT DE AVISOS (pedido de local 2026-12-22_1313). Ver robot-avisos/LEEME.md. USO INTERNO.
// Reemplaza los mails de granizo-frescura y de vigia-estaciones: UN resumen por día y un mail inmediato sólo con más de 2 h
// sin dato, DESPUÉS de diagnosticar (origen o nuestro) y de intentar el arreglo.
//   node robot-avisos/robot-avisos.mjs evaluar --estado <dir> --salida eval.json [--seco]
//        → lee (base, R2, hn-radar), diagnostica, ARREGLA (relanza, cancela, levanta el freno, pide el relleno), deja
//          <dir>/estado.json (lo que vale si NO sale el mail) y la fila de registro_procesos; avisar/cambio en GITHUB_OUTPUT.
//          --seco: sólo lee y muestra (sin sondas de origen, sin arreglos, sin estado, sin registro).
//   node robot-avisos/robot-avisos.mjs mandar --evaluacion eval.json --estado <dir>
//        → los mails (SATCHI_SMTP_*, SATCHI_VIGIA_DESTINO); SÓLO si salieron todos deja <dir>/estado.json con lo avisado.
// Entorno: PARSEO_PG_URL (rol colector_estaciones), R2_* (los de la ronda), RADAR_TOKEN (lectura de hn-radar), GITHUB_TOKEN y
// GITHUB_REPOSITORY (Actions de este repo: relanzar y cancelar), VIGIA_ESTACIONES_CLAVE, ROBOT_ORIGEN_AL_RESUMEN (si/no).
// El registro de Actions es PÚBLICO: se imprimen sólo cantidades y claves de fuente (las de estación, contadas).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REDES, estacionesClave } from '../vigia-estaciones/lib/redes.mjs';
import { leerTodo } from '../vigia-estaciones/lib/lectura.mjs';
import { clavesPublicas } from '../vigia-estaciones/vigia-estaciones.mjs';
import { leerEstado as leerGranizo } from '../granizo-archivo/lib/frescura.mjs';
import { vuelta, mailInmediato } from './lib/robot.mjs';
import { armarResumen, tocaResumen, diaAR } from './lib/resumen.mjs';
import { sondear } from './lib/sondas.mjs';
import { clienteActions } from './lib/actions.mjs';

const ARCHIVO_ESTADO = 'estado.json';
export const PROCESO = 'robot_avisos';
export const PROCESO_LATIDO_VIEJO = 'vigia_estaciones';   // doctor-latido (hn-agro) mira éste: se sigue escribiendo hasta cambiarlo

export function leerEstadoDir(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, ARCHIVO_ESTADO), 'utf8')); } catch { return null; } }
function escribirEstado(dir, e) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, ARCHIVO_ESTADO), JSON.stringify(e)); }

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
export async function evaluarAhora({ lecturas, estadoPrev, ahoraMs = Date.now(), deps = {}, claves = {}, origenAlResumen = false }) {
  const v = await vuelta({ lecturas, estadoPrev, ahoraMs, deps, claves, origenAlResumen });
  const mails = [];
  const inm = mailInmediato({ avisos: v.avisos, resueltos: v.resueltos, ahoraMs });
  if (inm) mails.push({ tipo: 'inmediato', ...inm });
  let estadoSiSale = v.estadoSiSale;
  let conteos = null;
  if (tocaResumen(v.estadoSiNoSale, ahoraMs)) {
    const r = armarResumen({ lecturas, estado: v.estadoSiNoSale, ahoraMs, claves });
    mails.push({ tipo: 'resumen', asunto: r.asunto, cuerpo: r.cuerpo });
    conteos = r.conteos;
    estadoSiSale = { ...estadoSiSale, resumenes: { ...Object.fromEntries(Object.entries(estadoSiSale.resumenes || {}).filter(([d]) => d >= diaAR(ahoraMs - 7 * 864e5))), [diaAR(ahoraMs)]: new Date(ahoraMs).toISOString() } };
  }
  const publico = { abiertos: clavesPublicas(Object.keys(v.estadoSiNoSale.incidentes)), avisos: clavesPublicas(v.avisos.map((a) => a.clave)),
    resueltos: clavesPublicas(v.resueltos.map((r) => r.clave)), eventos: v.eventos.length,
    acciones: v.eventos.flatMap((e) => e.acciones).length, mails: mails.map((m) => m.tipo) };
  return { ahora: new Date(ahoraMs).toISOString(), mails, estadoSiNoSale: v.estadoSiNoSale, estadoSiSale, eventos: v.eventos, publico, conteos,
    cambio: JSON.stringify(estadoPrev) !== JSON.stringify(v.estadoSiNoSale) };
}

/** registro_procesos: una fila por vuelta con los eventos (incidente, causa, acción y resultado) y el latido viejo. */
export async function registrar(db, ev, { lecturaOk }) {
  if (!db) return { registrado: false, motivo: 'sin base' };
  const out = {};
  const filas = [[PROCESO, lecturaOk && !ev.eventos.some((e) => e.acciones.some((a) => a.endsWith(':falló'))), { eventos: ev.eventos, abiertos: ev.publico.abiertos, mails: ev.publico.mails, conteos: ev.conteos }],
    [PROCESO_LATIDO_VIEJO, lecturaOk, { por: 'robot-avisos', abiertos: ev.publico.abiertos }]];
  for (const [proceso, ok, resumen] of filas) {
    try { await db.q('insert into public.registro_procesos (proceso, ok, resumen) values ($1, $2, ($3::text)::jsonb)', [proceso, !!ok, JSON.stringify(resumen)], 'registro'); out[proceso] = 'ok'; }
    catch (e) { out[proceso] = String((e && (e.codigo || e.code)) || 'error').slice(0, 30); }
  }
  return out;
}

export async function ejecutarMandar(ev, { enviar, cfg, dirEstado }) {
  if (!ev || !ev.mails || !ev.mails.length) return { enviados: 0, motivo: 'nada que mandar' };
  let n = 0;
  for (const m of ev.mails) { await enviar({ ...cfg, asunto: m.asunto, cuerpo: m.cuerpo }); n++; }
  escribirEstado(dirEstado, ev.estadoSiSale);                     // SÓLO si salieron todos: si no, se reintenta la vuelta siguiente
  return { enviados: n };
}

function arg(n) { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; }
const limpio = (e) => String((e && e.message) || e).replace(/https?:\/\/\S+/g, '<url>').replace(/postgres(ql)?:\/\/\S+/g, '<pg>').slice(0, 120);

async function main() {
  const modo = process.argv[2];
  const dirEstado = arg('--estado') || '.robot-avisos-estado';
  const env = process.env;
  if (modo === 'evaluar') {
    const seco = process.argv.includes('--seco');
    const ahoraMs = Date.now();
    let db = null, almacen = null, radar = null;
    if (env.PARSEO_PG_URL) {
      try { const { conectarPg } = await import('../estaciones-parseo/lib/base.mjs'); db = await conectarPg({ url: env.PARSEO_PG_URL }); }
      catch (e) { db = { q: async () => { throw Object.assign(new Error('conectar'), { codigo: String((e && e.codigo) || 'conectar') }); }, cerrar: async () => {} }; }
    }
    if (env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET) {
      const { almacenR2 } = await import('../sipan-alto-valle/lib/almacen.mjs');
      almacen = almacenR2({ cuenta: env.R2_ACCOUNT_ID, clave: env.R2_ACCESS_KEY_ID, secreto: env.R2_SECRET_ACCESS_KEY, deposito: env.R2_BUCKET });
    }
    if (env.RADAR_TOKEN) { const { clienteReleases } = await import('../lib/releases.mjs'); try { radar = clienteReleases({ token: env.RADAR_TOKEN, repo: 'hernan1015/hn-radar', userAgent: 'hn-colectores-robot-avisos' }); } catch { radar = null; } }
    const sinLlave = (que) => ({ q: async () => { throw Object.assign(new Error(que), { codigo: 'sin_llave' }); }, leer: async () => { throw Object.assign(new Error(que), { codigo: 'sin_llave' }); }, listar: async () => { throw new Error(que); }, cerrar: async () => {} });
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
    const v = await evaluarAhora({ lecturas, estadoPrev: leerEstadoDir(dirEstado), ahoraMs, deps, claves, origenAlResumen: env.ROBOT_ORIGEN_AL_RESUMEN === 'si' });
    let reg = { motivo: 'seco' };
    if (!seco) {
      escribirEstado(dirEstado, v.estadoSiNoSale);
      reg = await registrar(db, v, { lecturaOk: lecturas.estaciones.base === 'ok' && lecturas.estaciones.r2 === 'ok' && !!lecturas.granizo && !!lecturas.radar });
    }
    if (db && db.cerrar) await db.cerrar();
    console.log('robot-avisos:', JSON.stringify({ base: lecturas.estaciones.base, r2: lecturas.estaciones.r2, granizo: lecturas.granizo ? 'ok' : 'sin-lectura',
      radar: lecturas.radar ? 'ok' : 'sin-lectura', ...v.publico, registro: reg }));
    const salida = arg('--salida');
    if (salida) fs.writeFileSync(salida, JSON.stringify(v));
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `avisar=${v.mails.length ? 'si' : 'no'}\ncambio=${!seco && v.cambio ? 'si' : 'no'}\n`);
    return;
  }
  if (modo === 'mandar') {
    const f = arg('--evaluacion');
    if (!f) throw new Error('mandar necesita --evaluacion (la de evaluar): no se vuelve a leer');
    const { mandar, desdeEntorno } = await import('../vigia/lib/correo.mjs');
    const r = await ejecutarMandar(JSON.parse(fs.readFileSync(f, 'utf8')), { enviar: mandar, cfg: desdeEntorno(), dirEstado });
    console.log('robot-avisos:', r.enviados ? r.enviados + ' mail(s) enviado(s)' : r.motivo);
    return;
  }
  throw new Error('modo: evaluar | mandar');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main().catch((e) => { console.error('robot-avisos: error', limpio(e)); process.exit(1); });
}
