// HN AGRO · torre en vivo · EL RECEPTOR (núcleo, sin transporte). USO INTERNO.
// La torre EMPUJA cada archivo apenas lo cierra. El receptor:
//   · autentica la torre (credencial POR TORRE, lib/credenciales.mjs);
//   · valida el NOMBRE ORIGINAL con una lista blanca ANTES de todo, y arma las claves de R2 SÓLO con partes controladas
//     (torre autenticada + tipo + sello parseado + sha): el nombre que manda la torre nunca entra en una clave;
//   · controla el checksum (sha256 de los bytes tal como llegaron) y el formato (cabecera, filas=, gzip entero);
//   · controla que el crudo CUBRA la hora: si llega entero pero no la cubre, lo guarda aparte como PARCIAL (202) y el
//     inventario lo sigue contando como faltante;
//   · guarda en R2 con «sólo si no existe»: un DUPLICADO (mismo nombre y mismo sha) contesta 200 «ya estaba» y no escribe;
//     el mismo nombre con OTRO contenido no pisa nada (409, el otro queda aparte para un humano);
//   · un archivo ROTO se rechaza (422, `reenviar: true`): la torre lo conserva y lo vuelve a mandar; mientras tanto
//     el período sigue en los faltantes;
//   · lleva el INVENTARIO (lib/inventario.mjs) y se lo da a la torre (GET pendientes): desde el último punto confirmado
//     completo (o el alta) hasta ahora, paginado; después de un corte de 4G, la torre pide lo atrasado y lo manda sola;
//   · el crudo grande (más de MAX_DIRECTO) va DIRECTO a R2 con una URL firmada (subida → PUT → confirmar).
// Rutas (todas con x-torre + Authorization: Bearer <token>; toda respuesta lleva hora_servidor):
//   POST /torre/v1/archivo?nombre=<n>       cuerpo = el archivo · x-sha256 · x-formato (opcional; si no, el de la torre)
//   POST /torre/v1/subida   {nombre, sha256, bytes}   → { url, vence, headers } (la URL FIRMA el Content-Length: otro tamaño, R2 lo rechaza)
//   POST /torre/v1/confirmar {nombre, sha256}          → como archivo (antes de leer: HEAD, tamaño = declarado y ≤ MAX_CRUDO)
//   GET  /torre/v1/pendientes[?limite=500][&desde_resumen=<sello>][&desde_crudo=<sello>]
//        → { completo, hay_mas, faltan: [nombre] | null, parciales, siguiente: { resumen, crudo } (sello o null), ... }
//        Si `hay_mas`, la torre vuelve a pedir con desde_<tipo>=siguiente.<tipo> (TODOS los tipos, también los «terminado»)
//        hasta `completo`: un tipo «terminado» ya no se vuelve a recorrer, así la paginación siempre termina.
//   POST /torre/v1/sin-dato {nombres: [n]}             → la torre no tiene esos períodos (hueco real): dejan de pedirse
//   POST /torre/v1/latido   {v_bat, cola, memoria_libre_pct} · x-hora-torre (ms)  → guarda la deriva del reloj
// manejar() devuelve { status, cuerpo } y NUNCA tira: un error de R2 es 503 (la torre reintenta).
import { verificar, configDe } from './credenciales.mjs';
import { validar, leerNombre, claveDe, sha256, diaUTC, H, nombreOriginalSeguro, sello, deSello, escribirResumen, leerResumen, nombreResumen, COLUMNAS_RESUMEN } from './formato.mjs';
import { pendientes, TERMINADO, cotaInferior, DIAS_HISTORIA_MAX, listarAcotado } from './inventario.mjs';
import { ADAPTADORES } from '../adaptadores/index.mjs';

export const MAX_DIRECTO = 4 * 1024 * 1024;        // 6 MB de tope de la función, menos el ~30 % del base64 de lo binario
export const MAX_CRUDO = 200 * 1024 * 1024;
export const VENCE_SUBIDA_S = 900;
export const MAX_JSON = 256 * 1024;        // (v14) cuerpo de /subida, /confirmar, /sin-dato y /latido
export const MAX_SIN_DATO = 2000;
// (v15) SUBIDAS sin confirmar: cada declaración vence con su URL (VENCE_SUBIDA_S) + MARGEN_SUBIDA_S de reloj; cada /subida y
// /confirmar borra las vencidas (declaración y entrada) y una torre no puede tener más de MAX_SUBIDAS_PENDIENTES vivas (429).
export const MARGEN_SUBIDA_S = 300;
export const MAX_SUBIDAS_PENDIENTES = 20;          // (v14) nombres por pedido de /sin-dato (62 días de medias horas y horas son 4464: van en 3 pedidos)
const DIA_MS = 24 * H;
const altaDe = (cfg) => (cfg && cfg.alta ? Date.parse(cfg.alta) : null);
const textoCota = (cfg) => (altaDe(cfg) != null ? 'al alta de la torre' : `a hoy − ${DIAS_HISTORIA_MAX} días`);

const r = (status, cuerpo, ahoraMs) => ({ status, cuerpo: { ...cuerpo, hora_servidor: new Date(ahoraMs).toISOString() } });

/** Guarda un archivo ya recibido (bytes de la torre). Común a /archivo y /confirmar. */
async function guardar({ almacen, torre, nombre, buf, shaDeclarado, formato, cfg, ahoraMs }) {
  // el nombre original, ANTES de todo (lista blanca: sin «/», «\», «..», «%», largo máximo)
  if (!nombreOriginalSeguro(nombre)) { await anotarRechazo(almacen, torre, 'nombre inválido', ahoraMs, buf); return r(400, { error: 'nombre inválido (sólo letras, dígitos, «.», «_» y «-», sin «..», hasta 100 caracteres)', reenviar: false }, ahoraMs); }
  if (!/^[0-9a-f]{64}$/.test(String(shaDeclarado || ''))) return r(400, { error: 'falta x-sha256' }, ahoraMs);
  if (sha256(buf) !== shaDeclarado) {
    await anotarRechazo(almacen, torre, 'checksum', ahoraMs, buf);
    return r(422, { error: 'checksum distinto: el archivo llegó roto', reenviar: true }, ahoraMs);
  }
  let nombreCanon = nombre, bufCanon = buf;
  const fmt = formato || cfg.formato || 'canonico';
  if (fmt !== 'canonico') {
    const a = Object.hasOwn(ADAPTADORES, fmt) ? ADAPTADORES[fmt] : null;   // (v14) sólo los propios: ni «__proto__» ni «constructor»
    if (!a || !a.convertir) return r(400, { error: 'formato desconocido' }, ahoraMs);
    const c = a.convertir(buf, torre, cfg);
    if (!c.ok) { await anotarRechazo(almacen, torre, 'adaptador: ' + c.motivo, ahoraMs, buf); return r(422, { error: c.motivo, reenviar: !c.definitivo }, ahoraMs); }
    nombreCanon = c.nombre; bufCanon = c.buf;
  }
  const n = leerNombre(nombreCanon);        // el canónico: torre, tipo y sello PARSEADOS (sólo esto arma las claves)
  if (!n) return r(400, { error: 'nombre fuera del formato' }, ahoraMs);
  if (n.torre !== torre) return r(403, { error: 'el archivo es de otra torre' }, ahoraMs);
  if (n.ms > ahoraMs + 2 * H) return r(422, { error: 'archivo del futuro (¿reloj de la torre?)', reenviar: false }, ahoraMs);
  // (v14) ni anterior a la cota (el alta, o hoy − DIAS_HISTORIA_MAX), con un día de tolerancia
  if (n.ms + DIA_MS < cotaInferior(altaDe(cfg), ahoraMs)) return r(422, { error: `archivo anterior ${textoCota(cfg)}`, reenviar: false }, ahoraMs);
  const v = validar(nombreCanon, bufCanon, { segundos: cfg.crudoSegundos, hz: cfg.crudoHz });
  if (!v.ok) { await anotarRechazo(almacen, torre, v.motivo, ahoraMs, bufCanon); return r(422, { error: v.motivo, reenviar: !v.definitivo }, ahoraMs); }
  const shaC = sha256(bufCanon);
  if (v.parcial) {
    // entero pero NO cubre la hora: se guarda aparte; el inventario lo sigue contando como FALTANTE (y lo lista en «parciales»)
    // (v15) UNO por sello: la variante nueva REEMPLAZA a la anterior (antes, cada contenido distinto era otra clave y un día
    // con miles de variantes se listaba entero en /pendientes); el sha va aparte, para contestar «duplicado»
    const kp = `torres/${torre}/crudo-parcial/${diaUTC(n.ms)}/${n.sello}.csv.gz`, kSha = `torres/${torre}/crudo-parcial/${diaUTC(n.ms)}/${n.sello}.sha`;
    const shaPrevio = await almacen.leer(kSha);
    const nuevoP = !(shaPrevio && shaPrevio.toString() === shaC);
    if (nuevoP) { await almacen.escribir(kp, bufCanon, { tipo: 'application/gzip' }); await almacen.escribir(kSha, shaC, { tipo: 'text/plain' }); }
    return r(202, { ok: true, parcial: true, duplicado: !nuevoP, nombre: nombreCanon, cobertura: Math.floor(v.cobertura * 1000) / 1000, motivo: v.motivoParcial,
      reenviar: false, nota: 'se guardó como PARCIAL: el período sigue faltando; si la torre tiene el archivo completo, mandarlo; si no, declararlo con /sin-dato' }, ahoraMs);
  }
  // (v15) la cota se mira en CADA fila del resumen, no sólo en la última (que es la del nombre)
  if (n.tipo === 'resumen' && Array.isArray(v.filas)) {
    const cota = cotaInferior(altaDe(cfg), ahoraMs), viejas = v.filas.filter((f) => f.ms + DIA_MS < cota).length;
    if (viejas) { await anotarRechazo(almacen, torre, 'filas anteriores a la cota', ahoraMs, bufCanon); return r(422, { error: `${viejas} fila(s) anterior(es) ${textoCota(cfg)}: no se guarda ninguna`, reenviar: false }, ahoraMs); }
  }
  // revisión n3 v2 de Codex (#37-4): un resumen con VARIAS medias horas se guarda partido, una por sello: así el inventario
  // ve presente cada media hora que llegó, y un individual que después se superponga es «duplicado», no una fila doble
  if (n.tipo === 'resumen' && v.filas.length > 1) return await guardarVarias({ almacen, torre, filas: v.filas, buf, nombre, fmt, nombreCanon, ahoraMs });
  const clave = claveDe(n);
  const nuevo = await almacen.escribir(clave, bufCanon, { soloSiNoExiste: true, tipo: n.tipo === 'crudo' ? 'application/gzip' : 'text/csv' });
  if (!nuevo) {
    const previo = await almacen.leer(clave);
    if (previo && (sha256(previo) === shaC || (n.tipo === 'resumen' && mismaMedia(previo, v.filas[0], n)))) return r(200, { ok: true, duplicado: true, nombre: nombreCanon }, ahoraMs);
    await almacen.escribir(`torres/${torre}/conflictos/${n.tipo}/${n.sello}.${shaC.slice(0, 12)}`, bufCanon);
    return r(409, { error: 'ya hay un archivo con ese nombre y otro contenido: quedó aparte para revisar', reenviar: false }, ahoraMs);
  }
  // el original del adaptador: clave con partes controladas (tipo, sello y sha); el nombre original va DENTRO, en el índice
  if (fmt !== 'canonico') {
    const sh = sha256(buf).slice(0, 12);
    await almacen.escribir(`torres/${torre}/original/${diaUTC(n.ms)}/${n.sello}.${sh}.orig`, buf);
    await almacen.escribir(`torres/${torre}/original/${diaUTC(n.ms)}/${n.sello}.${sh}.json`, JSON.stringify({ nombre_original: nombre, formato: fmt, recibido: new Date(ahoraMs).toISOString() }));
  }
  return r(201, { ok: true, nombre: nombreCanon }, ahoraMs);
}

/** ¿El resumen guardado tiene la MISMA media hora (mismos valores, ±1e-4) que esta fila? (para un partido contra un individual) */
function mismaMedia(previoBuf, fila, n) {
  const pr = leerResumen(previoBuf, n);
  if (!pr.ok || pr.filas.length !== 1) return false;
  const a = pr.filas[0];
  return COLUMNAS_RESUMEN.every((c) => {
    if (c.startsWith('TIMESTAMP')) return a[c] === fila[c];
    const x = a[c] ?? null, y = fila[c] ?? null;
    if (x == null || y == null) return x === y;
    return Math.abs(x - y) <= 1e-4 * Math.max(1, Math.abs(x));
  });
}

/** Guarda cada media hora de un resumen múltiple en su clave (sólo si no existe). → 201 si entró alguna, 200 si todas ya estaban. */
async function guardarVarias({ almacen, torre, filas, buf, nombre, fmt, nombreCanon, ahoraMs }) {
  const res = { nuevos: [], duplicados: [], conflictos: [] };
  for (const f of filas) {
    const nm = nombreResumen(torre, f.ms), nf = leerNombre(nm);
    const b = Buffer.from(escribirResumen(torre, [f]));
    const clave = claveDe(nf);
    if (await almacen.escribir(clave, b, { soloSiNoExiste: true, tipo: 'text/csv' })) { res.nuevos.push(nm); continue; }
    const previo = await almacen.leer(clave);
    if (previo && (sha256(previo) === sha256(b) || mismaMedia(previo, f, nf))) { res.duplicados.push(nm); continue; }
    await almacen.escribir(`torres/${torre}/conflictos/resumen/${nf.sello}.${sha256(b).slice(0, 12)}`, b);
    res.conflictos.push(nm);
  }
  if (fmt !== 'canonico' && res.nuevos.length) {
    const n = leerNombre(nombreCanon), sh = sha256(buf).slice(0, 12);
    await almacen.escribir(`torres/${torre}/original/${diaUTC(n.ms)}/${n.sello}.${sh}.orig`, buf);
    await almacen.escribir(`torres/${torre}/original/${diaUTC(n.ms)}/${n.sello}.${sh}.json`, JSON.stringify({ nombre_original: nombre, formato: fmt, recibido: new Date(ahoraMs).toISOString() }));
  }
  const status = res.nuevos.length ? 201 : res.conflictos.length ? 409 : 200;
  return r(status, { ok: status !== 409, nombre: nombreCanon, medias_horas: filas.length, nuevos: res.nuevos.length, duplicado: status === 200, duplicados: res.duplicados.length, conflictos: res.conflictos.length,
    ...(status === 409 ? { error: 'esas medias horas ya estaban con otro contenido: quedaron aparte para revisar', reenviar: false } : {}) }, ahoraMs);
}

const claveDeclarada = (torre, sha) => `torres/${torre}/subida-declarada/${sha}.json`;
/** (v15) Borra las subidas VENCIDAS de la torre (declaración y entrada) y cuenta las vivas. → vivas (o Infinity si el listado se cortó) */
async function limpiarSubidas(almacen, torre, ahoraMs) {
  const l = await listarAcotado(almacen, `torres/${torre}/subida-declarada/`, 2 * MAX_SUBIDAS_PENDIENTES);
  let vivas = 0;
  for (const k of l.claves) {
    const m = /\/([0-9a-f]{64})\.json$/.exec(k); if (!m) continue;
    const d = await leerDeclarado(almacen, k);
    const venceMs = d && Number.isFinite(Date.parse(d.vence)) ? Date.parse(d.vence) : d && Number.isFinite(Date.parse(d.cuando)) ? Date.parse(d.cuando) + VENCE_SUBIDA_S * 1000 : 0;
    if (venceMs + MARGEN_SUBIDA_S * 1000 < ahoraMs) { await almacen.borrar(`torres/${torre}/entrada/${m[1]}`); await almacen.borrar(k); }
    else vivas++;
  }
  return l.incompleto ? Infinity : vivas;
}
async function leerDeclarado(almacen, k) {
  const b = await almacen.leer(k);
  try { const j = b ? JSON.parse(b.toString()) : null; return j && Number.isInteger(j.bytes) ? j : null; } catch { return null; }
}
async function anotarRechazo(almacen, torre, motivo, ahoraMs, buf) {
  try {
    await almacen.escribir(`torres/${torre}/rechazos/${diaUTC(ahoraMs)}/${ahoraMs}-${sha256(buf || '').slice(0, 12)}.json`, JSON.stringify({ motivo: String(motivo).slice(0, 120), cuando: new Date(ahoraMs).toISOString() }));
  } catch { /* el rechazo se contesta igual */ }
}

const json = (buf) => { try { return JSON.parse(Buffer.from(buf || '').toString('utf8')); } catch { return null; } };

/**
 * pedido = { metodo, ruta, query: {}, headers: {minúsculas}, cuerpo: Buffer }
 * deps   = { almacen (con prefirmarSubida), env, ahoraMs }
 */
export async function manejar(pedido, { almacen, env, ahoraMs = Date.now() }) {
  try {
    const headers = Object.fromEntries(Object.entries(pedido.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const a = verificar(headers, env);
    if (!a.ok) return r(a.status, { error: a.motivo }, ahoraMs);
    const torre = a.torre, cfg = configDe(env, torre);
    const ruta = String(pedido.ruta || '').replace(/\/+$/, '');
    const q = pedido.query || {};
    const cuerpo = pedido.cuerpo || Buffer.alloc(0);
    if (ruta !== '/torre/v1/archivo' && cuerpo.length > MAX_JSON) return r(413, { error: `cuerpo de más de ${MAX_JSON} bytes`, reenviar: false }, ahoraMs);

    if (pedido.metodo === 'POST' && ruta === '/torre/v1/archivo') {
      const nombre = typeof q.nombre === 'string' ? q.nombre : '';
      if (cuerpo.length > MAX_DIRECTO) return r(413, { error: `más de ${MAX_DIRECTO} bytes: usar /subida`, usar: 'subida' }, ahoraMs);
      return await guardar({ almacen, torre, nombre, buf: cuerpo, shaDeclarado: headers['x-sha256'], formato: headers['x-formato'], cfg, ahoraMs });
    }
    if (pedido.metodo === 'POST' && ruta === '/torre/v1/subida') {
      const b = json(cuerpo);
      const n = b && leerNombre(b.nombre);
      if (!n || n.torre !== torre || n.tipo !== 'crudo') return r(400, { error: 'la subida directa es sólo para crudos de esta torre' }, ahoraMs);
      if (!(Number.isInteger(b.bytes) && b.bytes > 0 && b.bytes <= MAX_CRUDO) || !/^[0-9a-f]{64}$/.test(String(b.sha256))) return r(400, { error: 'bytes o sha256 inválidos' }, ahoraMs);
      if (!almacen.prefirmarSubida || !almacen.tamano) return r(503, { error: 'el almacén no firma subidas' }, ahoraMs);
      // (v12) la URL FIRMA el Content-Length declarado (R2 rechaza otro tamaño) y el receptor anota lo declarado para
      // /confirmar, que mide el objeto (HEAD) antes de leerlo
      const vivas = await limpiarSubidas(almacen, torre, ahoraMs);
      const yaEsta = await almacen.leer(claveDeclarada(torre, b.sha256));
      if (!yaEsta && vivas >= MAX_SUBIDAS_PENDIENTES) return r(429, { error: `ya hay ${MAX_SUBIDAS_PENDIENTES} subidas sin confirmar: confirmarlas o esperar a que venzan`, reenviar: true }, ahoraMs);
      await almacen.escribir(claveDeclarada(torre, b.sha256), JSON.stringify({ bytes: b.bytes, cuando: new Date(ahoraMs).toISOString(), vence: new Date(ahoraMs + VENCE_SUBIDA_S * 1000).toISOString() }));
      const url = almacen.prefirmarSubida(`torres/${torre}/entrada/${b.sha256}`, VENCE_SUBIDA_S, new Date(ahoraMs), b.bytes);
      return r(200, { url, vence: new Date(ahoraMs + VENCE_SUBIDA_S * 1000).toISOString(), headers: { 'content-length': String(b.bytes) } }, ahoraMs);
    }
    if (pedido.metodo === 'POST' && ruta === '/torre/v1/confirmar') {
      const b = json(cuerpo);
      if (!b || !/^[0-9a-f]{64}$/.test(String(b.sha256))) return r(400, { error: 'falta sha256' }, ahoraMs);
      const kEntrada = `torres/${torre}/entrada/${b.sha256}`, kDecl = claveDeclarada(torre, b.sha256);
      if (!almacen.tamano) return r(503, { error: 'el almacén no mide objetos' }, ahoraMs);
      await limpiarSubidas(almacen, torre, ahoraMs);     // (v15) una subida vencida ya no se confirma: se borró recién
      // (v12) el tamaño REAL (HEAD, sin leer el cuerpo) contra el DECLARADO en /subida y contra MAX_CRUDO, ANTES de leer
      const decl = await leerDeclarado(almacen, kDecl);
      const tam = await almacen.tamano(kEntrada);
      if (tam == null) return r(404, { error: 'no llegó la subida: volver a pedir /subida', reenviar: true }, ahoraMs);
      const descartar = async (motivo) => { await almacen.borrar(kEntrada); await almacen.borrar(kDecl); await anotarRechazo(almacen, torre, motivo, ahoraMs, Buffer.from(b.sha256)); };
      if (tam > MAX_CRUDO) { await descartar('subida de más de MAX_CRUDO'); return r(413, { error: `más de ${MAX_CRUDO} bytes`, reenviar: false }, ahoraMs); }
      if (!decl) { await descartar('subida sin /subida previa'); return r(404, { error: 'no hay /subida previa para ese sha256: volver a pedir /subida', reenviar: true }, ahoraMs); }
      if (tam !== decl.bytes) { await descartar(`tamaño subido ${tam} ≠ declarado ${decl.bytes}`); return r(422, { error: `tamaño subido (${tam} bytes) distinto del declarado (${decl.bytes})`, reenviar: true }, ahoraMs); }
      const buf = await almacen.leer(kEntrada);
      if (!buf) return r(404, { error: 'no llegó la subida: volver a pedir /subida', reenviar: true }, ahoraMs);
      if (buf.length !== tam) { await descartar('el objeto cambió entre HEAD y la lectura'); return r(422, { error: 'el objeto cambió durante la confirmación', reenviar: true }, ahoraMs); }
      const res = await guardar({ almacen, torre, nombre: typeof b.nombre === 'string' ? b.nombre : '', buf, shaDeclarado: b.sha256, formato: 'canonico', cfg, ahoraMs });
      if (res.status < 500) { await almacen.borrar(kEntrada); await almacen.borrar(kDecl); }
      return res;
    }
    if (pedido.metodo === 'GET' && ruta === '/torre/v1/pendientes') {
      const cursor = {};
      for (const t of ['resumen', 'crudo']) { const s = q['desde_' + t]; if (s === TERMINADO) { cursor[t] = TERMINADO; continue; } if (s != null && s !== '') { const ms = deSello(s); if (ms == null) return r(400, { error: `desde_${t} inválido (AAAAMMDDHHMM)` }, ahoraMs);
        // (v14) un cursor anterior a la cota (el alta, o hoy − DIAS_HISTORIA_MAX) se rechaza: la torre no puede pedir siglos
        if (ms < cotaInferior(altaDe(cfg), ahoraMs)) return r(422, { error: `desde_${t} anterior ${textoCota(cfg)}`, reenviar: false }, ahoraMs);
        cursor[t] = ms; } }
      const diasMax = Number(env.TORRES_PENDIENTES_DIAS_MAX) > 0 ? Number(env.TORRES_PENDIENTES_DIAS_MAX) : undefined;
      const p = await pendientes(almacen, torre, { ahoraMs, crudo: cfg.crudo, altaMs: cfg.alta ? Date.parse(cfg.alta) : null, limite: q.limite, diasMax, cursor });
      const s = (ms) => (ms == null ? null : ms === TERMINADO ? TERMINADO : sello(ms));
      return r(200, { completo: p.completo, hay_mas: p.hay_mas, faltan: p.faltan, parciales: p.parciales, siguiente: { resumen: s(p.siguiente.resumen), crudo: s(p.siguiente.crudo) },
        desde: Object.fromEntries(Object.entries(p.desde).map(([k, v]) => [k, s(v)])), hasta: s(p.hasta - (p.hasta % 60000)), esperados: p.esperados, presentes: p.presentes, sin_dato: p.sinDato,
        ...(p.listadoIncompleto ? { listado_incompleto: p.listadoIncompleto } : {}),
        ...(p.sinInicio ? { sin_inicio: true, error: 'la torre no tiene alta en TORRES_CONFIG ni archivos: no se sabe desde cuándo pedir' } : {}) }, ahoraMs);
    }
    if (pedido.metodo === 'POST' && ruta === '/torre/v1/sin-dato') {
      const b = json(cuerpo);
      const lista = b && Array.isArray(b.nombres) ? b.nombres : [];
      // (v14) como mucho MAX_SIN_DATO nombres por pedido, y sólo períodos entre la cota y ahora (ni el año 100 ni el 9999)
      if (lista.length > MAX_SIN_DATO) return r(413, { error: `más de ${MAX_SIN_DATO} nombres por pedido`, reenviar: false }, ahoraMs);
      const cota = cotaInferior(altaDe(cfg), ahoraMs);
      const validos = lista.map((x) => (typeof x === 'string' ? leerNombre(x) : null)).filter((n) => n && n.torre === torre && n.ms >= cota && n.ms <= ahoraMs);
      // (v17) los CONTADORES cuentan lo efectivamente hecho: repetidos del pedido una vez, y «anotados» sólo si se escribió
      const ns = [...new Map(validos.map((n) => [`${n.tipo}/${n.sello}`, n])).values()];
      let anotados = 0;
      for (const n of ns) if (await almacen.escribir(`torres/${torre}/sin-dato/${n.tipo}/${n.sello}`, JSON.stringify({ cuando: new Date(ahoraMs).toISOString() }), { soloSiNoExiste: true })) anotados++;
      return r(200, { ok: true, anotados, ya_existian: ns.length - anotados, repetidos: validos.length - ns.length, descartados: lista.length - validos.length }, ahoraMs);
    }
    if (pedido.metodo === 'POST' && ruta === '/torre/v1/latido') {
      const b = json(cuerpo) || {};
      const horaTorre = Number(headers['x-hora-torre']);
      const lat = { recibido: new Date(ahoraMs).toISOString(), deriva_s: Number.isFinite(horaTorre) ? Math.round((horaTorre - ahoraMs) / 100) / 10 : null };
      for (const k of ['v_bat', 'cola', 'memoria_libre_pct']) if (Number.isFinite(Number(b[k]))) lat[k] = Number(b[k]);
      await almacen.escribir(`torres/${torre}/latido.json`, JSON.stringify(lat));
      return r(200, { ok: true }, ahoraMs);
    }
    return r(404, { error: 'ruta desconocida' }, ahoraMs);
  } catch (e) {
    return r(503, { error: 'el almacén no contestó: reintentar', reenviar: true }, ahoraMs);
  }
}
