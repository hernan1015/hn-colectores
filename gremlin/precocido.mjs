// HN AGRO · [r77] las teselas de SATCHI ya reproyectadas (GeoColor y GREMLIN; el visible salió en la r2 · T1) en el depósito PÚBLICO. Ver gremlin/LEEME-precocido.md.
// Variables: PRECOCIDO_ON (sólo «si» hace algo), MODO (real | seco), TOPE (pedidos a SLIDER por corrida, 20 a 400; 120 por defecto),
// RETENCION_H (horas que se guardan, 1 a 24; 6 por defecto), PRECOCIDO_DEPOSITO (el depósito público; «satchi-slider» por defecto),
// R2_OPERA_CUENTA · R2_OPERA_ACCESS_KEY_ID · R2_OPERA_SECRET_ACCESS_KEY (las del depósito público de SATCHI; nunca se imprimen)
// o PUBLICO_CARPETA=/una/carpeta para probar SIN R2 (la llave seca: escribe en esa carpeta y nada más).
// [r2 · T5] PRECOCIDO_MARGEN_OTROS_30D (el margen de los otros depósitos, por 30 días; 193000 por defecto) y, para el mail de salud,
// SATCHI_SMTP_HOST/PORT/USER/PASS (FROM opcional) y SATCHI_VIGIA_DESTINO, los del vigía (vigia/lib/correo.mjs). Sin ellos, el aviso no sale
// (el registro dice «error:interno sin-smtp») y se reintenta en la corrida siguiente.
// [Codex n3-r77-colector · 3] El registro de Actions es PÚBLICO: se imprimen sólo cantidades y, si algo falla, UNA CATEGORÍA FIJA
// (error:almacen, error:red, error:interno) y el código HTTP numérico si lo hay. NUNCA el mensaje del error (puede traer una URL firmada,
// una cabecera o un secreto). Si falla el depósito, sale con error (corrida en rojo); si falla SLIDER, sigue con lo que pueda y sale bien.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { almacenCarpeta, almacenR2 } from '../rayos-hora/lib/almacen.mjs';
import { correr, categoriaError } from './lib/precocido.mjs';

/** [r2 · T5] el mail de salud con el SMTP del vigía. Se importa recién al mandar (el checkout del workflow viejo no trae vigia/). */
export const avisarSmtp = (env) => async ({ asunto, cuerpo }) => {
  let correo;
  try { correo = await import(new URL('../vigia/lib/correo.mjs', import.meta.url).href); } catch { const e = new Error('sin correo'); e.categoria = 'error:interno sin-correo'; throw e; }
  const c = correo.desdeEntorno(env);
  if (!c.host || !c.usuario || !c.clave || !c.para.length) { const e = new Error('sin SMTP'); e.categoria = 'error:interno sin-smtp'; throw e; }
  await correo.mandar({ ...c, asunto, cuerpo });
};
export async function principal({ env = process.env, almacen, fetchFn, log = console.log, logError = console.error, avisar = avisarSmtp(env) } = {}) {
  const DEPOSITO = String(env.PRECOCIDO_DEPOSITO || 'satchi-slider').trim();
  if (!almacen) {
    if (env.PUBLICO_CARPETA) almacen = almacenCarpeta(env.PUBLICO_CARPETA);
    else if (env.PRECOCIDO_ON === 'si' && env.R2_OPERA_CUENTA && env.R2_OPERA_ACCESS_KEY_ID && env.R2_OPERA_SECRET_ACCESS_KEY) {
      almacen = almacenR2({ cuenta: env.R2_OPERA_CUENTA, clave: env.R2_OPERA_ACCESS_KEY_ID, secreto: env.R2_OPERA_SECRET_ACCESS_KEY, deposito: DEPOSITO });
    }
  }
  /* el almacén marca sus errores: así se clasifican como error:almacen aunque el mensaje no lo diga */
  const marcado = almacen && Object.fromEntries(['leer', 'escribir', 'borrar', 'listar'].filter((k) => typeof almacen[k] === 'function')
    .map((k) => [k, (...a) => Promise.resolve().then(() => almacen[k](...a)).catch((e) => { try { e.almacen = true; } catch { /* */ } throw e; })]));
  try {
    await correr({ almacen: marcado ? { ...almacen, ...marcado } : almacen, llave: env.PRECOCIDO_ON, modo: env.MODO === 'seco' ? 'seco' : 'real', tope: env.TOPE, retencionH: env.RETENCION_H, ...(fetchFn ? { fetchFn } : {}), log,
      margenOtros30d: env.PRECOCIDO_MARGEN_OTROS_30D, avisar });
    return 0;
  } catch (e) {
    logError('precocido: falló (' + categoriaError(e) + ')');
    return 1;
  }
}
if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase()) process.exitCode = await principal();
