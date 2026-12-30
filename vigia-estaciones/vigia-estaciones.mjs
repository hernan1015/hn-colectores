// HN AGRO · VIGÍA DE ESTACIONES POR RED (pedido de local 2026-12-21_1040). Ver vigia-estaciones/LEEME.md. USO INTERNO.
// La forma es la de granizo-archivo/vigia-frescura.mjs: `evaluar` lee UNA vez y guarda la evaluación; `mandar` manda ESO.
//   node vigia-estaciones/vigia-estaciones.mjs evaluar --estado <dir> --salida eval.json [--seco]
//        → lee la base y R2, decide, deja <dir>/estado.json (lo que vale si NO sale mail) y el latido en registro_procesos;
//          avisar / cambio en GITHUB_OUTPUT. --seco: no escribe estado ni latido (sólo muestra).
//   node vigia-estaciones/vigia-estaciones.mjs mandar --evaluacion eval.json --estado <dir>
//        → el mail (SATCHI_SMTP_*, SATCHI_VIGIA_DESTINO); SÓLO si salió deja <dir>/estado.json con los episodios avisados.
// Entorno: PARSEO_PG_URL (= secrets.SIPAN_PG_URL, el rol colector_estaciones), R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY, R2_BUCKET. El registro de Actions es PÚBLICO: se imprimen sólo cantidades por red y las claves.
// [21/12] VIGIA_ESTACIONES_CLAVE (variable del repo, opcional): las estaciones clave de las redes grandes (lib/redes.mjs).
// Las claves por estación (estacion:<red>:<id>) llevan el id: en el registro y en el latido van CONTADAS por red
// (estacion:sipan×1), nunca con el id. El id va sólo en el mail y en el estado (caché de Actions, privada).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REDES, estacionesClave } from './lib/redes.mjs';
import { evaluarTodo, decidir, armarMail } from './lib/reglas.mjs';
import { leerTodo, registrarLatido } from './lib/lectura.mjs';

const ARCHIVO_ESTADO = 'estado.json';

export function leerEstado(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, ARCHIVO_ESTADO), 'utf8')); } catch { return null; }
}
function escribirEstado(dir, estado) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ARCHIVO_ESTADO), JSON.stringify(estado));
}

/** [21/12] Las claves para el registro PÚBLICO: las de estación, contadas por red y sin el id. */
export function clavesPublicas(claves) {
  const otras = [], porRed = {};
  for (const k of claves || []) {
    const m = /^estacion:([a-z]+):/.exec(String(k));
    if (String(k).startsWith('torre:')) { const c = String(k).split(':').pop(); porRed['torre:' + c] = (porRed['torre:' + c] || 0) + 1; continue; }   // sin el id de la torre: sólo el código
    if (m) porRed[m[1]] = (porRed[m[1]] || 0) + 1; else if (!String(k).startsWith('estacion:')) otras.push(k); else porRed['?'] = (porRed['?'] || 0) + 1;
  }
  return [...otras, ...Object.entries(porRed).map(([r, n]) => r.startsWith('torre:') ? `${r}×${n}` : `estacion:${r}×${n}`)];
}

/** La corrida entera, con todo inyectable (los tests la usan sin red). */
export async function evaluarAhora({ db, almacen, ahoraMs = Date.now(), estadoPrev = null, redes = REDES, claves = {} }) {
  const lect = await leerTodo({ db, almacen, ahoraMs, redes, claves });
  const ev = evaluarTodo(redes, lect, ahoraMs);
  const dec = decidir({ condiciones: ev.condiciones, evaluadas: ev.evaluadas, estadoPrev, ahoraMs });
  const mail = armarMail({ ev, dec, ahoraMs });
  const resumen = { base: lect.base, r2: lect.r2, avisos_nuevos: clavesPublicas(dec.nuevos.map((c) => c.clave)), abiertos: clavesPublicas(Object.keys(dec.estadoSiNoSale.episodios)),
    redes: Object.fromEntries(ev.porRed.map((r) => [r.id, { n24: r.n24, mediana: r.mediana, horas_sin_dato: r.horasSinDato, marca_h: r.marcaHoras,
      ...(r.estacionesVigiladas != null ? { estaciones: r.estacionesVigiladas, calladas: r.estacionesCalladas } : {}) }])) };
  return { ahora: new Date(ahoraMs).toISOString(), lectura: { base: lect.base, r2: lect.r2 }, porRed: ev.porRed, dec, mail, resumen,
    cambio: JSON.stringify(estadoPrev) !== JSON.stringify(dec.estadoSiNoSale) };
}

export async function ejecutarMandar(ev, { enviar, cfg, dirEstado }) {
  if (!ev || !ev.mail) return { enviado: false, motivo: 'nada que mandar' };
  const r = await enviar({ ...cfg, asunto: ev.mail.asunto, cuerpo: ev.mail.cuerpo });
  escribirEstado(dirEstado, ev.dec.estadoSiSale);                 // SÓLO si salió: si no, el episodio se reintenta
  return { enviado: true, destinatarios: r && r.destinatarios };
}

function arg(nombre) { const i = process.argv.indexOf(nombre); return i > 0 ? process.argv[i + 1] : null; }
const limpio = (e) => String((e && e.message) || e).replace(/https?:\/\/\S+/g, '<url>').replace(/postgres(ql)?:\/\/\S+/g, '<pg>').slice(0, 120);

async function main() {
  const modo = process.argv[2];
  const dirEstado = arg('--estado') || '.vigia-estaciones-estado';
  if (modo === 'evaluar') {
    const seco = process.argv.includes('--seco');
    const env = process.env;
    let db = null, almacen = null;
    if (env.PARSEO_PG_URL) {
      try { const { conectarPg } = await import('../estaciones-parseo/lib/base.mjs'); db = await conectarPg({ url: env.PARSEO_PG_URL }); }
      catch (e) { db = { q: async () => { throw Object.assign(new Error('conectar'), { codigo: String((e && e.codigo) || 'conectar') }); }, cerrar: async () => {} }; }
    }
    if (env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET) {
      const { almacenR2 } = await import('../sipan-alto-valle/lib/almacen.mjs');
      almacen = almacenR2({ cuenta: env.R2_ACCOUNT_ID, clave: env.R2_ACCESS_KEY_ID, secreto: env.R2_SECRET_ACCESS_KEY, deposito: env.R2_BUCKET });
    }
    // Programado o «real» sin una llave: eso es «no puedo leer» (avisa), no «no se intentó» (que sólo vale en seco).
    const sinLlave = (que) => ({ q: async () => { throw Object.assign(new Error(que), { codigo: 'sin_llave' }); },
      leer: async () => { throw Object.assign(new Error(que), { codigo: 'sin_llave' }); }, cerrar: async () => {} });
    if (!seco && !db) db = sinLlave('base');
    if (!seco && !almacen) almacen = sinLlave('r2');
    const estadoPrev = leerEstado(dirEstado);
    const v = await evaluarAhora({ db, almacen, estadoPrev, claves: estacionesClave(env.VIGIA_ESTACIONES_CLAVE) });
    let latido = { registrado: false, motivo: 'seco' };
    if (!seco) {
      escribirEstado(dirEstado, v.dec.estadoSiNoSale);
      latido = await registrarLatido(db, { ok: v.lectura.base === 'ok' && v.lectura.r2 === 'ok', resumen: v.resumen });
    }
    if (db && db.cerrar) await db.cerrar();
    for (const r of v.porRed) console.log(`vigia-estaciones: ${r.id} 24h=${r.n24 ?? '?'} mediana=${r.mediana ?? '?'} sin_dato_h=${r.horasSinDato ?? '?'} marca_h=${r.marcaHoras ?? '-'}${r.estacionesVigiladas != null ? ` calladas=${r.estacionesCalladas}/${r.estacionesVigiladas}` : ''}${r.condiciones.length ? ' ⚠ ' + [...new Set(r.condiciones.map((c) => c.tipo))].join(',') : ''}`);
    console.log('vigia-estaciones:', JSON.stringify({ base: v.lectura.base, r2: v.lectura.r2, nuevos: v.resumen.avisos_nuevos, abiertos: v.resumen.abiertos,
      cerrados: clavesPublicas(v.dec.cerrados), resumen_diario: v.dec.resumen, mail: !!v.mail, latido: latido.registrado ? 'ok' : latido.motivo }));
    const salida = arg('--salida');
    if (salida) fs.writeFileSync(salida, JSON.stringify(v));
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `avisar=${v.mail ? 'si' : 'no'}\ncambio=${!seco && v.cambio ? 'si' : 'no'}\n`);
    return;
  }
  if (modo === 'mandar') {
    const f = arg('--evaluacion');
    if (!f) throw new Error('mandar necesita --evaluacion (la de evaluar): no se vuelve a leer');
    const { mandar, desdeEntorno } = await import('../vigia/lib/correo.mjs');
    const r = await ejecutarMandar(JSON.parse(fs.readFileSync(f, 'utf8')), { enviar: mandar, cfg: desdeEntorno(), dirEstado });
    console.log('vigia-estaciones:', r.enviado ? 'mail enviado a ' + r.destinatarios + ' destinatario(s)' : r.motivo);
    return;
  }
  throw new Error('modo: evaluar | mandar');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main().catch((e) => { console.error('vigia-estaciones: error', limpio(e)); process.exit(1); });
}
