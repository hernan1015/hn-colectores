// HN AGRO · torre en vivo · EL RECEPTOR (núcleo, sin transporte). USO INTERNO.
// La torre EMPUJA cada archivo apenas lo cierra. El receptor:
//   · autentica la torre (credencial POR TORRE, lib/credenciales.mjs);
//   · controla el checksum (sha256 de los bytes tal como llegaron) y el formato (cabecera, filas=, gzip entero);
//   · guarda en R2 con «sólo si no existe»: un DUPLICADO (mismo nombre y mismo sha) contesta 200 «ya estaba» y no escribe;
//     el mismo nombre con OTRO contenido no pisa nada (409, el otro queda aparte para un humano);
//   · un archivo ROTO se rechaza (422, `reenviar: true`): la torre lo conserva y lo vuelve a mandar; mientras tanto
//     el período sigue en los faltantes;
//   · lleva el INVENTARIO (lib/inventario.mjs) y se lo da a la torre (GET pendientes): después de un corte de 4G, la torre
//     pide lo atrasado y lo manda sola;
//   · el crudo grande (más de MAX_DIRECTO) va DIRECTO a R2 con una URL firmada (subida → PUT → confirmar).
// Rutas (todas con x-torre + Authorization: Bearer <token>; toda respuesta lleva hora_servidor):
//   POST /torre/v1/archivo?nombre=<n>       cuerpo = el archivo · x-sha256 · x-formato (opcional; si no, el de la torre)
//   POST /torre/v1/subida   {nombre, sha256, bytes}   → { url, vence }
//   POST /torre/v1/confirmar {nombre, sha256}          → como archivo
//   GET  /torre/v1/pendientes?horas=48                 → { faltan: [nombre] }
//   POST /torre/v1/sin-dato {nombres: [n]}             → la torre no tiene esos períodos (hueco real): dejan de pedirse
//   POST /torre/v1/latido   {v_bat, cola, memoria_libre_pct} · x-hora-torre (ms)  → guarda la deriva del reloj
// manejar() devuelve { status, cuerpo } y NUNCA tira: un error de R2 es 503 (la torre reintenta).
import { verificar, configDe } from './credenciales.mjs';
import { validar, leerNombre, claveDe, sha256, diaUTC, H } from './formato.mjs';
import { faltantes } from './inventario.mjs';
import { ADAPTADORES } from '../adaptadores/index.mjs';

export const MAX_DIRECTO = 4 * 1024 * 1024;        // 6 MB de tope de la función, menos el ~30 % del base64 de lo binario
export const MAX_CRUDO = 200 * 1024 * 1024;
export const VENCE_SUBIDA_S = 900;
export const HORAS_PENDIENTES = 48, HORAS_PENDIENTES_MAX = 24 * 30;

const r = (status, cuerpo, ahoraMs) => ({ status, cuerpo: { ...cuerpo, hora_servidor: new Date(ahoraMs).toISOString() } });

/** Guarda un archivo ya recibido (bytes de la torre). Común a /archivo y /confirmar. */
async function guardar({ almacen, torre, nombre, buf, shaDeclarado, formato, cfg, ahoraMs }) {
  if (!/^[0-9a-f]{64}$/.test(String(shaDeclarado || ''))) return r(400, { error: 'falta x-sha256' }, ahoraMs);
  if (sha256(buf) !== shaDeclarado) {
    await anotarRechazo(almacen, torre, nombre, 'checksum', ahoraMs, buf);
    return r(422, { error: 'checksum distinto: el archivo llegó roto', reenviar: true }, ahoraMs);
  }
  let nombreCanon = nombre, bufCanon = buf;
  const fmt = formato || cfg.formato || 'canonico';
  if (fmt !== 'canonico') {
    const a = ADAPTADORES[fmt];
    if (!a || !a.convertir) return r(400, { error: `formato desconocido: ${fmt}` }, ahoraMs);
    const c = a.convertir(buf, torre, cfg);
    if (!c.ok) { await anotarRechazo(almacen, torre, nombre, 'adaptador: ' + c.motivo, ahoraMs, buf); return r(422, { error: c.motivo, reenviar: true }, ahoraMs); }
    nombreCanon = c.nombre; bufCanon = c.buf;
  }
  const n = leerNombre(nombreCanon);
  if (!n) return r(400, { error: 'nombre fuera del formato' }, ahoraMs);
  if (n.torre !== torre) return r(403, { error: 'el archivo es de otra torre' }, ahoraMs);
  if (n.ms > ahoraMs + 2 * H) return r(422, { error: 'archivo del futuro (¿reloj de la torre?)', reenviar: false }, ahoraMs);
  const v = validar(nombreCanon, bufCanon);
  if (!v.ok) { await anotarRechazo(almacen, torre, nombreCanon, v.motivo, ahoraMs, bufCanon); return r(422, { error: v.motivo, reenviar: true }, ahoraMs); }
  const clave = claveDe(n);
  const nuevo = await almacen.escribir(clave, bufCanon, { soloSiNoExiste: true, tipo: n.tipo === 'crudo' ? 'application/gzip' : 'text/csv' });
  if (!nuevo) {
    const previo = await almacen.leer(clave);
    if (previo && sha256(previo) === sha256(bufCanon)) return r(200, { ok: true, duplicado: true, nombre: nombreCanon }, ahoraMs);
    await almacen.escribir(`torres/${torre}/conflictos/${nombreCanon}.${sha256(bufCanon).slice(0, 12)}`, bufCanon);
    return r(409, { error: 'ya hay un archivo con ese nombre y otro contenido: quedó aparte para revisar', reenviar: false }, ahoraMs);
  }
  if (fmt !== 'canonico') await almacen.escribir(`torres/${torre}/original/${diaUTC(n.ms)}/${nombre}`, buf);
  return r(201, { ok: true, nombre: nombreCanon }, ahoraMs);
}

async function anotarRechazo(almacen, torre, nombre, motivo, ahoraMs, buf) {
  try {
    const limpio = String(nombre).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80);
    await almacen.escribir(`torres/${torre}/rechazos/${diaUTC(ahoraMs)}/${ahoraMs}-${limpio}-${sha256(buf || '').slice(0, 8)}.json`, JSON.stringify({ nombre: limpio, motivo: String(motivo).slice(0, 120), cuando: new Date(ahoraMs).toISOString() }));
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

    if (pedido.metodo === 'POST' && ruta === '/torre/v1/archivo') {
      if (cuerpo.length > MAX_DIRECTO) return r(413, { error: `más de ${MAX_DIRECTO} bytes: usar /subida`, usar: 'subida' }, ahoraMs);
      return await guardar({ almacen, torre, nombre: String(q.nombre || ''), buf: cuerpo, shaDeclarado: headers['x-sha256'], formato: headers['x-formato'], cfg, ahoraMs });
    }
    if (pedido.metodo === 'POST' && ruta === '/torre/v1/subida') {
      const b = json(cuerpo);
      const n = b && leerNombre(b.nombre);
      if (!n || n.torre !== torre || n.tipo !== 'crudo') return r(400, { error: 'la subida directa es sólo para crudos de esta torre' }, ahoraMs);
      if (!(b.bytes > 0 && b.bytes <= MAX_CRUDO) || !/^[0-9a-f]{64}$/.test(String(b.sha256))) return r(400, { error: 'bytes o sha256 inválidos' }, ahoraMs);
      if (!almacen.prefirmarSubida) return r(503, { error: 'el almacén no firma subidas' }, ahoraMs);
      const url = almacen.prefirmarSubida(`torres/${torre}/entrada/${b.sha256}`, VENCE_SUBIDA_S, new Date(ahoraMs));
      return r(200, { url, vence: new Date(ahoraMs + VENCE_SUBIDA_S * 1000).toISOString() }, ahoraMs);
    }
    if (pedido.metodo === 'POST' && ruta === '/torre/v1/confirmar') {
      const b = json(cuerpo);
      if (!b || !/^[0-9a-f]{64}$/.test(String(b.sha256))) return r(400, { error: 'falta sha256' }, ahoraMs);
      const kEntrada = `torres/${torre}/entrada/${b.sha256}`;
      const buf = await almacen.leer(kEntrada);
      if (!buf) return r(404, { error: 'no llegó la subida: volver a pedir /subida', reenviar: true }, ahoraMs);
      const res = await guardar({ almacen, torre, nombre: String(b.nombre || ''), buf, shaDeclarado: b.sha256, formato: 'canonico', cfg, ahoraMs });
      if (res.status < 500) await almacen.borrar(kEntrada);
      return res;
    }
    if (pedido.metodo === 'GET' && ruta === '/torre/v1/pendientes') {
      const horas = Math.min(HORAS_PENDIENTES_MAX, Math.max(1, Number(q.horas) || HORAS_PENDIENTES));
      const f = await faltantes(almacen, torre, { desdeMs: ahoraMs - horas * H, ahoraMs, crudo: cfg.crudo, altaMs: cfg.alta ? Date.parse(cfg.alta) : null });
      return r(200, { faltan: f.faltan, esperados: f.esperados, sin_dato: f.sinDato }, ahoraMs);
    }
    if (pedido.metodo === 'POST' && ruta === '/torre/v1/sin-dato') {
      const b = json(cuerpo);
      const ns = (b && Array.isArray(b.nombres) ? b.nombres : []).map(leerNombre).filter((n) => n && n.torre === torre);
      for (const n of ns) await almacen.escribir(`torres/${torre}/sin-dato/${n.tipo}/${n.sello}`, JSON.stringify({ cuando: new Date(ahoraMs).toISOString() }), { soloSiNoExiste: true });
      return r(200, { ok: true, anotados: ns.length }, ahoraMs);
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
