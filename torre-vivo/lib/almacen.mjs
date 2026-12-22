// HN AGRO · torre en vivo · el ALMACÉN (R2 o carpeta) y la URL FIRMADA para subir el crudo directo a R2. USO INTERNO.
// Reusa el firmado SigV4 propio del repo (sipan-alto-valle/lib/almacen.mjs: sin dependencias, probado con el ejemplo de AWS)
// y le suma la firma POR QUERY (URL prefirmada), que es lo que deja a la torre subir un crudo de varios MB directo a R2 sin
// pasar por la función del receptor (el pedido a una función tiene tope de 6 MB; ver TORRE-EN-VIVO.md).
// Variables (secrets del receptor; nunca se imprimen): TORRES_R2_CUENTA, TORRES_R2_ACCESS_KEY_ID, TORRES_R2_SECRET_ACCESS_KEY,
// TORRES_R2_DEPOSITO (un depósito PRIVADO, aparte del público de SATCHI).
import crypto from 'node:crypto';
import { almacenCarpeta, almacenR2 } from '../../sipan-alto-valle/lib/almacen.mjs';

export { almacenCarpeta, almacenR2 };

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const hmac = (k, x) => crypto.createHmac('sha256', k).update(x).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/**
 * URL prefirmada S3/R2 (SigV4 por query, carga sin firmar). Exportada para el test con el ejemplo publicado por AWS.
 * `ruta` = '/<depósito>/<clave>' (estilo ruta) o '/<clave>' (estilo host virtual).
 */
export function prefirmar({ metodo = 'PUT', host, ruta, clave, secreto, region = 'auto', fecha = new Date(), vence = 900, headers = {} }) {
  const amz = fecha.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dia = amz.slice(0, 8);
  const alcance = `${dia}/${region}/s3/aws4_request`;
  const h = { host, ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])) };
  const nombres = Object.keys(h).sort();
  const q = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${clave}/${alcance}`, 'X-Amz-Date': amz, 'X-Amz-Expires': String(vence), 'X-Amz-SignedHeaders': nombres.join(';') };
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
  a.prefirmarSubida = (k, vence = 900, ahora = new Date()) => prefirmar({ host, ruta: `/${c.deposito}/${k}`, clave: c.clave, secreto: c.secreto, fecha: ahora, vence }).url;
  return a;
}

/**
 * Para tests y el simulador: una carpeta con una «URL firmada» de mentira (`carpeta://<clave>?vence=<ms>`) que
 * `subirFirmado` acepta mientras no venza. Imita lo que hace R2 con la URL de verdad.
 */
export function almacenCarpetaConSubida(raiz) {
  const a = almacenCarpeta(raiz);
  a.prefirmarSubida = (k, vence = 900, ahora = new Date()) => `carpeta://${k}?vence=${ahora.getTime() + vence * 1000}`;
  a.subirFirmado = async (url, buf, ahoraMs = Date.now()) => {
    const m = /^carpeta:\/\/(.+)\?vence=(\d+)$/.exec(url);
    if (!m) throw Object.assign(new Error('URL firmada inválida'), { http: 403 });
    if (ahoraMs > +m[2]) throw Object.assign(new Error('URL firmada vencida'), { http: 403 });
    await a.escribir(m[1], buf);
    return true;
  };
  return a;
}
