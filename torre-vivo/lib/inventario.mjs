// HN AGRO · torre en vivo · EL INVENTARIO: qué archivos tendría que haber, cuáles están y cuáles faltan. USO INTERNO.
// La verdad son los objetos mismos en R2 (no hay un índice aparte que se pueda desincronizar ni pisar entre dos pedidos
// a la vez). Se lista por día y por tipo: torres/<id>/<tipo>/<AAAA-MM-DD>/.
// Un hueco REAL de la torre (la torre dice que no lo tiene: se le cortó la luz, el datalogger no midió) queda marcado en
// torres/<id>/sin-dato/<tipo>/<sello> y deja de pedirse: el CAN lo sabe y lo cuenta aparte; no queda «pendiente» para siempre.
// Un crudo PARCIAL (llegó entero pero no cubre la hora: lib/formato.mjs leerCrudo) está en torres/<id>/crudo-parcial/ y
// NO cuenta como presente: sigue en los faltantes y además se lista en «parciales».
//
// LOS PENDIENTES (revisión n3 de Codex, bloqueante 4): el inventario que se le da a la torre cubre desde el ÚLTIMO PUNTO
// CONFIRMADO COMPLETO (todo lo anterior está presente o declarado sin dato; torres/<id>/inventario/<tipo>.json) o, si no
// hay, desde el ALTA de la torre (TORRES_CONFIG) hasta ahora. Sin ventana de 48 h ni tope de 30 días que esconda un hueco
// viejo. Va PAGINADO: como mucho `limite` faltantes por tipo y `diasMax` días listados por tipo en un pedido; si quedó algo
// sin mirar, la respuesta lo dice (`completo: false`, `hay_mas: true`, `siguiente`) y NUNCA devuelve `faltan: []`
// (devuelve `faltan: null`) cuando no miró todo.
import { MEDIA, H, diaUTC, deClave, nombreResumen, nombreCrudo, sello, deSello } from './formato.mjs';

export const MARGEN_MIN = 10;     // un período recién cerrado tiene 10 min para llegar antes de contar como faltante
export const LIMITE_PENDIENTES = 500, LIMITE_PENDIENTES_MAX = 2000;
export const DIAS_MAX_PEDIDO = 62;
export const DIAS_MAX_PEDIDO_TOPE = 366;   // (v14) ni TORRES_PENDIENTES_DIAS_MAX puede pedir más días por pedido
// (v14) la COTA INFERIOR de todo lo que la torre puede nombrar (cursores, archivos, sin-dato): el alta de la torre, o, si no
// tiene alta en TORRES_CONFIG, hoy − DIAS_HISTORIA_MAX. Un sello anterior (p. ej. el año 100) se rechaza con 422.
export const DIAS_HISTORIA_MAX = 1100;
// (v15) SIEMPRE max(alta, hoy − DIAS_HISTORIA_MAX): un alta de hace más de 1100 días tampoco abre la historia entera.
export const cotaInferior = (altaMs, ahoraMs) => Math.max(Number.isFinite(altaMs) ? altaMs : -Infinity, ahoraMs - DIAS_HISTORIA_MAX * 24 * H);

// (v15) TODO listado de un prefijo durante un pedido pide como mucho MAX_LISTADO + 1 objetos (el almacén de R2 lo corta con
// max-keys): si hay más, devuelve los primeros MAX_LISTADO y `incompleto`, nunca materializa sin tope. Un día legítimo
// tiene como mucho 48 resúmenes, 24 crudos, 24 parciales (uno por sello) y 48 + 24 sin-dato.
export const MAX_LISTADO = 500;
export async function listarAcotado(almacen, prefijo, max = MAX_LISTADO) {
  const ks = await almacen.listar(prefijo, { max: max + 1 });
  return ks.length > max ? { claves: ks.slice(0, max), incompleto: true } : { claves: ks, incompleto: false };
}
export const TERMINADO = 'terminado';   // cursor de un tipo ya recorrido entero en esta paginación   // tope OPERATIVO de días listados por tipo y por pedido (con «hay_mas» si no alcanza)
const DIA = 24 * H;
const TIPOS = ['resumen', 'crudo'];
const PASO = { resumen: MEDIA, crudo: H };

/** Los períodos esperados en (desde, hasta]: resúmenes por su FIN; crudos por su INICIO (cerrados: inicio + 1 h ≤ hasta). */
export function esperados(tipo, desdeMs, hastaMs) {
  const out = [];
  if (tipo === 'resumen') { for (let t = Math.ceil((desdeMs + 1) / MEDIA) * MEDIA; t <= hastaMs; t += MEDIA) out.push(t); }
  else { for (let t = Math.ceil(desdeMs / H) * H; t + H <= hastaMs; t += H) out.push(t); }
  return out;
}

/** (v14) ¿hay algún período esperado en (desde, hasta]? Por aritmética, sin armar el arreglo (antes, un cursor del año 100
 * materializaba más de 33 millones de medias horas). */
export function hayEsperado(tipo, desdeMs, hastaMs) {
  if (tipo === 'resumen') return Math.ceil((desdeMs + 1) / MEDIA) * MEDIA <= hastaMs;
  return Math.ceil(desdeMs / H) * H + H <= hastaMs;
}

/**
 * Los presentes de un tipo entre dos fechas (lista día por día, cada día con listarAcotado). `carpeta` = 'resumen' |
 * 'crudo' | 'crudo-parcial'. `incompletos` (opcional) junta los prefijos que pasaron de MAX_LISTADO. → Set de ms
 */
export async function presentes(almacen, torre, tipo, desdeMs, hastaMs, carpeta = tipo, incompletos = []) {
  const s = new Set();
  for (let d = Date.parse(diaUTC(desdeMs - MEDIA)); d <= hastaMs; d += DIA) {
    const pre = `torres/${torre}/${carpeta}/${diaUTC(d)}/`;
    const l = await listarAcotado(almacen, pre);
    if (l.incompleto) incompletos.push(pre);
    for (const k of l.claves) {
      // (v15) el parcial es UNO por sello (`<sello>.csv.gz`); se aceptan también los viejos con el sha en la clave
      if (carpeta === 'crudo-parcial') { const m = /\/(\d{12})(?:\.[0-9a-f]{12})?\.csv\.gz$/.exec(k); const ms = m && deSello(m[1]); if (ms != null) s.add(ms); continue; }
      const n = deClave(k); if (n) s.add(n.ms);
    }
  }
  return s;
}

/** (v15) Los sin-dato de un tipo entre dos fechas: un listado por DÍA (el sello empieza con AAAAMMDD), cada uno acotado. */
export async function sinDato(almacen, torre, tipo, desdeMs, hastaMs, incompletos = []) {
  const s = new Set();
  for (let d = Date.parse(diaUTC(desdeMs - MEDIA)); d <= hastaMs; d += DIA) {
    const pre = `torres/${torre}/sin-dato/${tipo}/${diaUTC(d).replace(/-/g, '')}`;
    const l = await listarAcotado(almacen, pre);
    if (l.incompleto) incompletos.push(pre);
    for (const k of l.claves) { const m = /\/(\d{12})$/.exec(k); if (m) s.add(m[1]); }
  }
  return s;
}

const nombreDe = (torre, tipo, t) => (tipo === 'resumen' ? nombreResumen(torre, t) : nombreCrudo(torre, t));

/**
 * Los FALTANTES (nombres canónicos) de una torre entre desde y ahora − margen. `cfg.crudo === false` → sólo resúmenes.
 * Es la cuenta del CAN para un rango dado (el simulador la usa al final). → { faltan, parciales, sinDato, esperados, presentes }
 */
export async function faltantes(almacen, torre, { desdeMs, ahoraMs, crudo = true, altaMs = null }) {
  const desde = Math.max(desdeMs, altaMs || 0);
  const hasta = ahoraMs - MARGEN_MIN * 60e3;
  const out = { faltan: [], parciales: [], sinDato: 0, esperados: 0, presentes: 0 };
  for (const tipo of crudo ? TIPOS : ['resumen']) {
    const esp = esperados(tipo, desde, hasta);
    const hay = await presentes(almacen, torre, tipo, desde, hasta);
    const par = tipo === 'crudo' ? await presentes(almacen, torre, tipo, desde, hasta, 'crudo-parcial') : new Set();
    const sd = await sinDato(almacen, torre, tipo, desde, hasta);
    out.esperados += esp.length;
    for (const t of esp) {
      if (hay.has(t)) out.presentes++;
      else if (sd.has(sello(t))) out.sinDato++;
      else { out.faltan.push(nombreDe(torre, tipo, t)); if (par.has(t)) out.parciales.push(nombreDe(torre, tipo, t)); }
    }
  }
  return out;
}

const clavePunto = (torre, tipo) => `torres/${torre}/inventario/${tipo}.json`;
async function leerPunto(almacen, torre, tipo) {
  try { const b = await almacen.leer(clavePunto(torre, tipo)); const j = b ? JSON.parse(b.toString()) : null; return j && Number.isFinite(j.hastaMs) ? j.hastaMs : null; }
  catch (e) { if (e instanceof SyntaxError) return null; throw e; }
}

/** El primer período con algún objeto de la torre (cuando no hay alta ni punto). null si no hay nada. */
async function primerObjeto(almacen, torre) {
  let min = null;
  for (const tipo of TIPOS) {
    // (v15) los listados vienen ORDENADOS (las carpetas son AAAA-MM-DD): alcanza con los primeros, nunca la historia entera
    for (const k of (await listarAcotado(almacen, `torres/${torre}/${tipo}/`, 10)).claves) { const n = deClave(k); if (n) { const ini = tipo === 'resumen' ? n.ms - MEDIA : n.ms; if (min == null || ini < min) min = ini; } }
  }
  return min;
}

/**
 * LOS PENDIENTES DE UNA TORRE, PAGINADOS (el GET /pendientes).
 *   opciones = { ahoraMs, crudo, altaMs, limite, diasMax, cursor: { resumen?: ms, crudo?: ms } }
 *   cursor[tipo] = seguir DESPUÉS de ese período (lo devuelve `siguiente` de la página anterior), o TERMINADO: ese tipo ya
 *   se recorrió entero en esta paginación y no se vuelve a mirar (revisión n3 v2 de Codex, #37-3: así la paginación de los
 *   dos tipos siempre termina; sin eso, el tipo ya terminado volvía a arrancar desde su punto y repetía sus faltantes).
 * Sin cursor, cada tipo arranca en max(alta, punto confirmado) y, al terminar, ADELANTA el punto hasta justo antes del
 * primer faltante (o hasta donde miró, si no faltó nada). El punto nunca pasa por encima de un faltante ni de un parcial.
 * → { completo, hay_mas, faltan: [nombre] | null, parciales: [nombre], siguiente: { resumen, crudo } (ms o null),
 *     desde: { resumen, crudo } (ms), hasta (ms), sinDato, esperados, presentes, sinInicio?: true }
 */
export async function pendientes(almacen, torre, { ahoraMs, crudo = true, altaMs = null, limite = LIMITE_PENDIENTES, diasMax = DIAS_MAX_PEDIDO, cursor = {} }) {
  const hasta = ahoraMs - MARGEN_MIN * 60e3;
  const lim = Math.max(1, Math.min(LIMITE_PENDIENTES_MAX, Math.floor(Number(limite)) || LIMITE_PENDIENTES));
  const dMax = Math.min(DIAS_MAX_PEDIDO_TOPE, Math.max(1, Math.floor(Number(diasMax)) || DIAS_MAX_PEDIDO));
  const out = { completo: true, hay_mas: false, faltan: [], parciales: [], siguiente: { resumen: null, crudo: null }, desde: {}, hasta, sinDato: 0, esperados: 0, presentes: 0 };
  let inicioSinPunto;      // se calcula una sola vez, si hace falta
  for (const tipo of crudo ? TIPOS : ['resumen']) {
    if (cursor && cursor[tipo] === TERMINADO) { out.siguiente[tipo] = TERMINADO; continue; }
    const conCursor = cursor && Number.isFinite(cursor[tipo]);
    const punto = await leerPunto(almacen, torre, tipo);
    let desde;
    if (conCursor) desde = cursor[tipo];
    else {
      const candidatos = [altaMs, punto].filter((x) => Number.isFinite(x));
      if (candidatos.length) desde = Math.max(...candidatos);
      else {
        if (inicioSinPunto === undefined) inicioSinPunto = await primerObjeto(almacen, torre);
        if (inicioSinPunto == null) { out.completo = false; out.sinInicio = true; continue; }   // sin alta y sin archivos: no se sabe desde cuándo
        desde = inicioSinPunto;
      }
    }
    if (!conCursor) desde = Math.max(desde, cotaInferior(altaMs, ahoraMs));   // (v14) nunca antes de la cota: así «siguiente» siempre la respeta
    out.desde[tipo] = desde;
    // tope operativo: como mucho dMax días listados de este tipo en este pedido
    const tope = Math.min(hasta, Date.parse(diaUTC(desde)) + dMax * DIA);
    const esp = esperados(tipo, desde, tope);
    const inc = [];
    const hay = await presentes(almacen, torre, tipo, desde, tope, tipo, inc);
    const par = tipo === 'crudo' ? await presentes(almacen, torre, tipo, desde, tope, 'crudo-parcial', inc) : new Set();
    const sd = await sinDato(almacen, torre, tipo, desde, tope, inc);
    // (v15) un listado cortado: lo no listado cuenta como faltante (la torre lo reenvía y es «duplicado»), y se avisa
    if (inc.length) { out.completo = false; (out.listadoIncompleto ||= []).push(...inc.map((x) => `más de ${MAX_LISTADO} objetos en ${x.split('/').slice(2).join('/')}`)); }
    let primerFaltante = null, ultimoMirado = desde, n = 0, cortado = false;
    for (const t of esp) {
      const falta = !hay.has(t) && !sd.has(sello(t));
      if (falta && n >= lim) { cortado = true; break; }  // (v16) ANTES de contar: esperados = sólo lo procesado en esta página
      out.esperados++;
      if (hay.has(t)) out.presentes++;
      else if (sd.has(sello(t))) out.sinDato++;          // hueco real declarado por la torre: deja de pedirse
      else {
        if (primerFaltante == null) primerFaltante = t;
        out.faltan.push(nombreDe(torre, tipo, t)); n++;
        if (par.has(t)) out.parciales.push(nombreDe(torre, tipo, t));
      }
      ultimoMirado = tipo === 'resumen' ? t : t + H;      // el fin del último período mirado
    }
    // ¿quedó algo de este tipo sin mirar? (por el límite de faltantes o por el tope de días)
    const faltaMirar = cortado || (tope < hasta && hayEsperado(tipo, ultimoMirado, hasta));
    if (faltaMirar) { out.completo = false; out.hay_mas = true; out.siguiente[tipo] = ultimoMirado; }
    else out.siguiente[tipo] = TERMINADO;
    // el PUNTO CONFIRMADO: sólo sin cursor (desde el punto mismo), y sólo hasta antes del primer faltante
    if (!conCursor) {
      const nuevo = primerFaltante != null ? (tipo === 'resumen' ? primerFaltante - MEDIA : primerFaltante) : ultimoMirado;
      if (nuevo > desde && (punto == null || nuevo > punto)) await almacen.escribir(clavePunto(torre, tipo), JSON.stringify({ hastaMs: nuevo, cuando: new Date(ahoraMs).toISOString() }));
    }
  }
  if (!out.completo && !out.faltan.length) out.faltan = null;     // no miró todo: nunca un «no falta nada»
  return out;
}
