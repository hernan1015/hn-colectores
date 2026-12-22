// HN AGRO · torre en vivo · EL INVENTARIO: qué archivos tendría que haber, cuáles están y cuáles faltan. USO INTERNO.
// La verdad son los objetos mismos en R2 (no hay un índice aparte que se pueda desincronizar ni pisar entre dos pedidos
// a la vez). Se lista por día y por tipo: torres/<id>/<tipo>/<AAAA-MM-DD>/.
// Un hueco REAL de la torre (la torre dice que no lo tiene: se le cortó la luz, el datalogger no midió) queda marcado en
// torres/<id>/sin-dato/<tipo>/<sello> y deja de pedirse: el CAN lo sabe y lo cuenta aparte; no queda «pendiente» para siempre.
import { MEDIA, H, diaUTC, deClave, nombreResumen, nombreCrudo, sello } from './formato.mjs';

export const MARGEN_MIN = 10;     // un período recién cerrado tiene 10 min para llegar antes de contar como faltante

/** Los períodos esperados en (desde, hasta]: resúmenes por su FIN; crudos por su INICIO (cerrados: inicio + 1 h ≤ hasta). */
export function esperados(tipo, desdeMs, hastaMs) {
  const out = [];
  if (tipo === 'resumen') { for (let t = Math.ceil((desdeMs + 1) / MEDIA) * MEDIA; t <= hastaMs; t += MEDIA) out.push(t); }
  else { for (let t = Math.ceil(desdeMs / H) * H; t + H <= hastaMs; t += H) out.push(t); }
  return out;
}

/** Los presentes de un tipo entre dos fechas (lista día por día). → Set de ms */
export async function presentes(almacen, torre, tipo, desdeMs, hastaMs) {
  const s = new Set();
  for (let d = Date.parse(diaUTC(desdeMs - MEDIA)); d <= hastaMs; d += 24 * H) {
    for (const k of await almacen.listar(`torres/${torre}/${tipo}/${diaUTC(d)}/`)) { const n = deClave(k); if (n) s.add(n.ms); }
  }
  return s;
}

export async function sinDato(almacen, torre, tipo) {
  const s = new Set();
  for (const k of await almacen.listar(`torres/${torre}/sin-dato/${tipo}/`)) { const m = /\/(\d{12})$/.exec(k); if (m) s.add(m[1]); }
  return s;
}

/**
 * Los FALTANTES (nombres canónicos) de una torre entre desde y ahora − margen. `cfg.crudo === false` → sólo resúmenes.
 * → { faltan: [nombre], sinDato: n, esperados: n, presentes: n }
 */
export async function faltantes(almacen, torre, { desdeMs, ahoraMs, crudo = true, altaMs = null }) {
  const desde = Math.max(desdeMs, altaMs || 0);
  const hasta = ahoraMs - MARGEN_MIN * 60e3;
  const out = { faltan: [], sinDato: 0, esperados: 0, presentes: 0 };
  for (const tipo of crudo ? ['resumen', 'crudo'] : ['resumen']) {
    const esp = esperados(tipo, desde, hasta);
    const hay = await presentes(almacen, torre, tipo, desde, hasta);
    const sd = await sinDato(almacen, torre, tipo);
    out.esperados += esp.length;
    for (const t of esp) {
      if (hay.has(t)) out.presentes++;
      else if (sd.has(sello(t))) out.sinDato++;
      else out.faltan.push(tipo === 'resumen' ? nombreResumen(torre, t) : nombreCrudo(torre, t));
    }
  }
  return out;
}
