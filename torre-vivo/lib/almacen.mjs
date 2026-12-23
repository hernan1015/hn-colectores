// HN AGRO · torre en vivo · el ALMACÉN (R2 o carpeta) y la URL FIRMADA para subir el crudo directo a R2. USO INTERNO.
// Reusa el firmado SigV4 propio del repo (sipan-alto-valle/lib/almacen.mjs: sin dependencias, probado con el ejemplo de AWS)
// y le suma la firma POR QUERY (URL prefirmada), que es lo que deja a la torre subir un crudo de varios MB directo a R2 sin
// pasar por la función del receptor (el pedido a una función tiene tope de 6 MB; ver TORRE-EN-VIVO.md).
// Variables (secrets del receptor; nunca se imprimen): TORRES_R2_CUENTA, TORRES_R2_ACCESS_KEY_ID, TORRES_R2_SECRET_ACCESS_KEY,
// TORRES_R2_DEPOSITO (un depósito PRIVADO, aparte del público de SATCHI).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { almacenCarpeta, almacenR2 } from '../../sipan-alto-valle/lib/almacen.mjs';

export { almacenCarpeta, almacenR2 };

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const hmac = (k, x) => crypto.createHmac('sha256', k).update(x).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/**
 * URL prefirmada S3/R2 (SigV4 por query, carga sin firmar). Exportada para el test con el ejemplo publicado por AWS.
 * `ruta` = '/<depósito>/<clave>' (estilo ruta) o '/<clave>' (estilo host virtual).
 */
export function prefirmar({ metodo = 'PUT', host, ruta, clave, secreto, region = 'auto', fecha = new Date(), vence = 900, headers = {}, query = {} }) {
  const amz = fecha.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dia = amz.slice(0, 8);
  const alcance = `${dia}/${region}/s3/aws4_request`;
  const h = { host, ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])) };
  const nombres = Object.keys(h).sort();
  const q = { ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])), 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${clave}/${alcance}`, 'X-Amz-Date': amz, 'X-Amz-Expires': String(vence), 'X-Amz-SignedHeaders': nombres.join(';') };
  const canonQ = Object.keys(q).sort().map((k) => `${enc(k)}=${enc(q[k])}`).join('&');
  const canonRuta = ruta.split('/').map(enc).join('/');
  const canonH = nombres.map((n) => `${n}:${h[n].trim()}\n`).join('');
  const canon = [metodo, canonRuta, canonQ, canonH, nombres.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const aFirmar = ['AWS4-HMAC-SHA256', amz, alcance, sha(canon)].join('\n');
  const k = hmac(hmac(hmac(hmac('AWS4' + secreto, dia), region), 's3'), 'aws4_request');
  const firma = crypto.createHmac('sha256', k).update(aFirmar).digest('hex');
  return { url: `https://${host}${canonRuta}?${canonQ}&X-Amz-Signature=${firma}`, firma };
}

/** El almacén de R2 desde el entorno, con `prefirmarSubida(clave, vence)`. null si faltan variables. */
export function almacenDeEntorno(env, { fetchFn = fetch } = {}) {
  const c = { cuenta: env.TORRES_R2_CUENTA, clave: env.TORRES_R2_ACCESS_KEY_ID, secreto: env.TORRES_R2_SECRET_ACCESS_KEY, deposito: env.TORRES_R2_DEPOSITO };
  if (!c.cuenta || !c.clave || !c.secreto || !c.deposito) return null;
  const a = almacenR2({ ...c, fetchFn });
  const host = `${c.cuenta}.r2.cloudflarestorage.com`;
  // (v12) el Content-Length declarado va FIRMADO (X-Amz-SignedHeaders=content-length;host): R2 rechaza un PUT de otro tamaño
  a.prefirmarSubida = (k, vence = 900, ahora = new Date(), bytes) => {
    if (!(Number.isInteger(bytes) && bytes > 0)) throw new Error('prefirmarSubida: falta el tamaño declarado');
    return prefirmar({ host, ruta: `/${c.deposito}/${k}`, clave: c.clave, secreto: c.secreto, fecha: ahora, vence, headers: { 'content-length': bytes } }).url;
  };
  // (v15) LISTADO CON TOPE: `max` objetos como mucho (max-keys de S3/R2 por página, hasta 1000), ordenados; nunca baja el
  // prefijo entero si no se lo pide. Sin `max`, el listado de siempre del repo (sólo fuera de un pedido).
  const listarTodo = a.listar;
  a.listar = async (prefijo = '', { max } = {}) => {
    if (!(Number.isInteger(max) && max > 0)) return listarTodo(prefijo);
    const out = []; let token = null;
    while (out.length < max) {
      const query = { 'list-type': '2', prefix: prefijo, 'max-keys': Math.min(1000, max - out.length), ...(token ? { 'continuation-token': token } : {}) };
      const { url } = prefirmar({ metodo: 'GET', host, ruta: `/${c.deposito}`, clave: c.clave, secreto: c.secreto, vence: 60, query });
      const res = await fetchFn(url, { method: 'GET', signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`R2 listar: HTTP ${res.status}`);
      const xml = await res.text();
      for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) { if (out.length >= max) break; out.push(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')); }
      if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
      token = (xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/) || [])[1];
      if (!token) break;
    }
    return out;
  };
  // (v12) el tamaño de un objeto con HEAD (prefirmado, sin bajar el cuerpo); null si no existe
  a.tamano = async (k) => {
    const { url } = prefirmar({ metodo: 'HEAD', host, ruta: `/${c.deposito}/${k}`, clave: c.clave, secreto: c.secreto, vence: 60 });
    const res = await fetchFn(url, { method: 'HEAD', signal: AbortSignal.timeout(30000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`R2 tamaño: HTTP ${res.status}`);
    const n = Number(res.headers.get('content-length'));
    if (!Number.isInteger(n) || n < 0) throw new Error('R2 tamaño: sin content-length');
    return n;
  };
  return a;
}

/**
 * Para tests y el simulador: una carpeta con una «URL firmada» de mentira (`carpeta://<clave>?vence=<ms>`) que
 * `subirFirmado` acepta mientras no venza. Imita lo que hace R2 con la URL de verdad.
 */
export function almacenCarpetaConSubida(raiz) {
  const a = almacenCarpeta(raiz);
  // listar sólo bajo la carpeta del prefijo (la del repo recorre todo: con miles de archivos el simulador se arrastra)
  const base = path.resolve(raiz);
  a.listar = async (prefijo = '', { max } = {}) => {
    const corte = prefijo.lastIndexOf('/');
    const dir = path.resolve(base, ...(corte >= 0 ? prefijo.slice(0, corte) : '').split('/').filter(Boolean));
    if (!dir.startsWith(base)) throw new Error('clave fuera de la carpeta');
    const out = [];
    const recorrer = (d) => {
      let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
      for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) recorrer(p); else if (!e.name.includes('.tmp')) out.push(path.relative(base, p).split(path.sep).join('/')); }
    };
    recorrer(dir);
    const ks = out.filter((k) => k.startsWith(prefijo)).sort();
    return Number.isInteger(max) && max > 0 ? ks.slice(0, max) : ks;   // (v15) como R2 con max-keys (sólo tests y simulador)
  };
  a.prefirmarSubida = (k, vence = 900, ahora = new Date(), bytes) => {
    if (!(Number.isInteger(bytes) && bytes > 0)) throw new Error('prefirmarSubida: falta el tamaño declarado');
    return `carpeta://${k}?vence=${ahora.getTime() + vence * 1000}&bytes=${bytes}`;
  };
  a.tamano = async (k) => {
    const p = path.resolve(base, ...k.split('/'));
    if (!p.startsWith(base)) throw new Error('clave fuera de la carpeta');
    try { return fs.statSync(p).size; } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  };
  a.subirFirmado = async (url, buf, ahoraMs = Date.now()) => {
    const m = /^carpeta:\/\/(.+)\?vence=(\d+)&bytes=(\d+)$/.exec(url);
    if (!m) throw Object.assign(new Error('URL firmada inválida'), { http: 403 });
    if (ahoraMs > +m[2]) throw Object.assign(new Error('URL firmada vencida'), { http: 403 });
    // como R2 con el Content-Length firmado: otro tamaño no coincide con la firma
    if (buf.length !== +m[3]) throw Object.assign(new Error('tamaño distinto del firmado'), { http: 403 });
    await a.escribir(m[1], buf);
    return true;
  };
  return a;
}
