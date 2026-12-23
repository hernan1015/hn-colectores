// Tests de la revisión n3 v12 de Codex (SEGURIDAD): la subida firmada queda atada al tamaño declarado, /confirmar mide el
// objeto (HEAD) antes de leerlo y el gzip se descomprime con tope. Fallan con 42af204.
// Correr: node --test torre-vivo/test/revision-n3-v12.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { manejar, MAX_CRUDO } from '../lib/receptor.mjs';
import * as F from '../lib/formato.mjs';
const { escribirCrudo, nombreCrudo, sha256, leerCrudo } = F;
const MAX_DESCOMPRIMIDO = F.MAX_DESCOMPRIMIDO ?? 64 * 1024 * 1024;   // (así el control con 42af204 falla por la conducta, no por el import)
import { almacenDeEntorno } from '../lib/almacen.mjs';
import { entorno, carpeta, cab } from './ayuda.mjs';

const H = 3600e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const crudo = (torre, ini) => escribirCrudo(torre, ini, 10, Array.from({ length: 36000 }, (_, i) => [(i / 10).toFixed(3), 1, 0, 0.01, 25, 16, 800, 0, 0, 96]));
const subida = (nc, buf, bytes = buf.length) => ({ metodo: 'POST', ruta: '/torre/v1/subida', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombre: nc, sha256: sha256(buf), bytes })) });
const confirmar = (nc, buf) => ({ metodo: 'POST', ruta: '/torre/v1/confirmar', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombre: nc, sha256: sha256(buf) })) });
// el almacén de la carpeta, avisando si alguien LEE el cuerpo de una subida
const vigilado = (a, leidos) => ({ ...a, leer: async (k) => { if (k.includes('/entrada/')) leidos.push(k); return a.leer(k); } });

test('v12 (1) la URL de /subida FIRMA el Content-Length declarado: en R2 va en X-Amz-SignedHeaders, y un PUT de otro tamaño se rechaza', async () => {
  const r2 = almacenDeEntorno({ TORRES_R2_CUENTA: 'cuenta', TORRES_R2_ACCESS_KEY_ID: 'AKIDEJEMPLO', TORRES_R2_SECRET_ACCESS_KEY: 'secreto-de-ejemplo', TORRES_R2_DEPOSITO: 'dep' });
  const url = r2.prefirmarSubida('torres/torre-a/entrada/abc', 900, new Date(T0), 1234);
  assert.match(url, /X-Amz-SignedHeaders=content-length%3Bhost/);
  assert.notEqual(url, r2.prefirmarSubida('torres/torre-a/entrada/abc', 900, new Date(T0), 1235), 'otro tamaño, otra firma');
  const c = carpeta(); const env = entorno();
  try {
    const nc = nombreCrudo('torre-a', T0), cr = crudo('torre-a', T0);
    const s = await manejar(subida(nc, cr), { almacen: c.almacen, env, ahoraMs: T0 + 2 * H });
    assert.equal(s.status, 200);
    assert.equal(s.cuerpo.headers['content-length'], String(cr.length));
    await assert.rejects(c.almacen.subirFirmado(s.cuerpo.url, Buffer.concat([cr, Buffer.alloc(10)]), T0 + 2 * H), /tamaño distinto del firmado/);
    await c.almacen.subirFirmado(s.cuerpo.url, cr, T0 + 2 * H);
    assert.equal((await manejar(confirmar(nc, cr), { almacen: c.almacen, env, ahoraMs: T0 + 2 * H })).status, 201);
  } finally { c.borrar(); }
});

test('v12 (2) objeto MAYOR al declarado (llegó sin pasar por la firma): /confirmar lo mide con HEAD, lo rechaza y lo borra SIN leer el cuerpo', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const nc = nombreCrudo('torre-a', T0), cr = crudo('torre-a', T0), leidos = [];
    await manejar(subida(nc, cr), { almacen: c.almacen, env, ahoraMs: T0 + 2 * H });
    await c.almacen.escribir(`torres/torre-a/entrada/${sha256(cr)}`, Buffer.concat([cr, Buffer.alloc(5000)]));
    const r = await manejar(confirmar(nc, cr), { almacen: vigilado(c.almacen, leidos), env, ahoraMs: T0 + 2 * H });
    assert.equal(r.status, 422);
    assert.match(r.cuerpo.error, /distinto del declarado/);
    assert.deepEqual(leidos, [], 'leyó el cuerpo antes de medir');
    assert.equal(await c.almacen.tamano(`torres/torre-a/entrada/${sha256(cr)}`), null, 'quedó en el almacén');
  } finally { c.borrar(); }
});

test('v12 (2) tamaño real MENOR que el declarado: 422 por tamaño, sin leer · y más de MAX_CRUDO: 413 sin leer', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const nc = nombreCrudo('torre-a', T0), cr = crudo('torre-a', T0), leidos = [];
    await manejar(subida(nc, cr, cr.length + 100), { almacen: c.almacen, env, ahoraMs: T0 + 2 * H });
    await c.almacen.escribir(`torres/torre-a/entrada/${sha256(cr)}`, cr);
    const r = await manejar(confirmar(nc, cr), { almacen: vigilado(c.almacen, leidos), env, ahoraMs: T0 + 2 * H });
    assert.equal(r.status, 422);
    assert.match(r.cuerpo.error, /distinto del declarado/);
    assert.deepEqual(leidos, []);
    await manejar(subida(nc, cr), { almacen: c.almacen, env, ahoraMs: T0 + 2 * H });
    await c.almacen.escribir(`torres/torre-a/entrada/${sha256(cr)}`, cr);
    const gordo = { ...vigilado(c.almacen, leidos), tamano: async () => MAX_CRUDO + 1 };
    const g = await manejar(confirmar(nc, cr), { almacen: gordo, env, ahoraMs: T0 + 2 * H });
    assert.equal(g.status, 413);
    assert.deepEqual(leidos, []);
  } finally { c.borrar(); }
});

test('v12 (3) BOMBA de gzip: unos KB que se expanden por encima de MAX_DESCOMPRIMIDO se cortan al tope y se rechazan sin reenvío', async () => {
  const bomba = zlib.gzipSync(Buffer.alloc(MAX_DESCOMPRIMIDO + 1024, 0x61), { level: 9 });
  assert.ok(bomba.length < 200 * 1024, `la bomba pesa ${bomba.length} bytes`);
  const l = leerCrudo(bomba);
  assert.equal(l.ok, false);
  assert.match(l.motivo, /descomprimido pasa de/);
  const c = carpeta(); const env = entorno();
  try {
    const nc = nombreCrudo('torre-a', T0);
    const r = await manejar({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre: nc }, headers: cab('torre-a', { 'x-sha256': sha256(bomba) }), cuerpo: bomba }, { almacen: c.almacen, env, ahoraMs: T0 + 2 * H });
    assert.equal(r.status, 422);
    assert.match(r.cuerpo.error, /bomba de gzip/);
    assert.equal(r.cuerpo.reenviar, false);
  } finally { c.borrar(); }
});
