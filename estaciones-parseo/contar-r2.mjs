// HN AGRO · estaciones-parseo · CUÁNTOS DÍAS HAY GUARDADOS EN R2, por red. SÓLO LEE, y sólo NOMBRES de archivos: no baja
// ninguna ronda ni toca la base. Lo corre local, en su máquina, con el token de R2 de SÓLO LECTURA (el del parseo).
//   Costo: un LIST por página de 1.000 nombres (clase A) y ningún GET. Con ~1.000 rondas por red al 30/12, ~2 por red: ~20.
//   Imprime sólo cantidades y fechas (ni nombres, ni ids, ni coordenadas de estaciones).
//   Un archivo de una red es «la ronda se guardó»; que adentro haya lecturas válidas lo dice la corrida EN SECO del relleno.
//
//   R2_ACCOUNT_ID, R2_BUCKET, PARSEO_R2_ACCESS_KEY_ID, PARSEO_R2_SECRET_ACCESS_KEY en el entorno, y:
//   node estaciones-parseo/contar-r2.mjs [--desde 2026-11-15] [--hasta AAAA-MM-DD] [--carpeta D]
import { fileURLToPath } from 'node:url';
import { FUENTES } from './fuentes/index.mjs';
import { diaArg } from './lib/comun.mjs';
import { diasEntre, sumarDias } from './lib/diario.mjs';
import { PREF, instanteDeClave } from './parsear.mjs';

const RONDAS_DEL_DIA = 24;

/** Las claves de una red → qué días tienen rondas. Los días son los ARGENTINOS (la carpeta de la ronda). Función pura. */
export function contarRed(claves, fuente, { desde, hasta }) {
  const ext = fuente.ext || /\.json$/;
  const horas = new Map();
  for (const k of claves) {
    if (!k.startsWith(`${PREF}${fuente.id}/`) || !ext.test(k)) continue;
    const t = instanteDeClave(k);                                  // los índices y _cortes.json no son rondas: null
    if (t == null) continue;
    const dia = diaArg(t);
    if (dia < desde || dia > hasta) continue;
    if (!horas.has(dia)) horas.set(dia, new Set());
    horas.get(dia).add(Math.floor(t / 3600e3));                    // horas distintas: las mini-rondas de heladas no suman
  }
  const con = [...horas.keys()].sort();
  const todos = diasEntre(desde, hasta);
  return { primero: con[0] ?? null, ultimo: con[con.length - 1] ?? null, dias: todos.length, dias_con_dato: con.length,
    horas: con.reduce((s, d) => s + horas.get(d).size, 0),
    dias_sin_dato: todos.filter((d) => !horas.has(d)),
    dias_incompletos: Object.fromEntries(con.filter((d) => horas.get(d).size < RONDAS_DEL_DIA).map((d) => [d, horas.get(d).size])) };
}

export async function contar({ almacen, desde, hasta, fuentes = FUENTES }) {
  const out = {};
  for (const f of fuentes) out[f.id] = contarRed(await almacen.listar(`${PREF}${f.id}/`), f, { desde, hasta });
  return out;
}

async function principal() {
  const a = process.argv.slice(2);
  const op = (n) => { const i = a.indexOf(n); return i < 0 ? null : a[i + 1]; };
  const desde = op('--desde') || '2026-11-15', hasta = op('--hasta') || sumarDias(diaArg(Date.now()), -1);
  if (![desde, hasta].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) || desde > hasta) throw new Error('fechas');
  const { almacenDeR2, almacenDeCarpeta } = await import('./lib/almacen.mjs');
  const r = await contar({ almacen: op('--carpeta') ? almacenDeCarpeta(op('--carpeta')) : almacenDeR2(), desde, hasta });
  for (const [id, x] of Object.entries(r)) {
    console.log(`${id}: ${x.dias_con_dato} de ${x.dias} días (${x.primero} a ${x.ultimo}), ${x.horas} horas con ronda`);
    console.log(`  sin ninguna ronda: ${x.dias_sin_dato.join(' ') || 'ningún día'}`);
    console.log(`  con menos de ${RONDAS_DEL_DIA}: ${Object.entries(x.dias_incompletos).map(([d, n]) => `${d.slice(5)}=${n}`).join(' ') || 'ninguno'}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => {
    const m = String(e && e.message || '');
    console.error(/^fechas$/.test(m) ? 'fechas: AAAA-MM-DD' : /^faltan? /.test(m) ? 'faltan las variables de R2 (ver el encabezado)' : (/^R2 listar: HTTP \d{3}$/.test(m) ? m : 'error'));
    process.exitCode = 1;
  });
}
