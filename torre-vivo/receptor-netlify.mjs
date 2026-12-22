// HN AGRO · torre en vivo · el receptor como FUNCIÓN DE NETLIFY (Functions v2). USO INTERNO. NO ESTÁ DESPLEGADO.
// Para ponerlo en marcha (decisión del maker): copiar torre-vivo/ (y sipan-alto-valle/lib/almacen.mjs, del que depende)
// a hn-agro, con este archivo en netlify/functions/torre-receptor.mjs, y cargar en Netlify las variables TORRES_R2_*,
// TORRES_CONFIG y una TORRE_<ID>_TOKEN_SHA256 por torre. El log no imprime ids ni cuerpos: sólo ruta y status.
// Por qué Netlify: el sitio ya sirve funciones y ya lee R2 del lado del servidor; no suma un proveedor nuevo. El tope de
// 6 MB por pedido no molesta: el crudo grande va directo a R2 con URL firmada (ver lib/receptor.mjs, /subida).
import { manejar } from './lib/receptor.mjs';
import { almacenDeEntorno } from './lib/almacen.mjs';

export default async (req) => {
  const url = new URL(req.url);
  const almacen = almacenDeEntorno(process.env);
  if (!almacen) return new Response(JSON.stringify({ error: 'receptor sin configurar' }), { status: 503 });
  const cuerpo = req.method === 'POST' ? Buffer.from(await req.arrayBuffer()) : Buffer.alloc(0);
  const headers = Object.fromEntries([...req.headers.entries()].map(([k, v]) => [k.toLowerCase(), v]));
  const res = await manejar({ metodo: req.method, ruta: url.pathname, query: Object.fromEntries(url.searchParams), headers, cuerpo }, { almacen, env: process.env, ahoraMs: Date.now() });
  console.log('torre-receptor', req.method, url.pathname, res.status);
  return new Response(JSON.stringify(res.cuerpo), { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
};

export const config = { path: '/torre/v1/*', method: ['GET', 'POST'] };
