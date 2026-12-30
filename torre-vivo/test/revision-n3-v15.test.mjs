// Tests de la revisión n3 v15 de Codex (SEGURIDAD): un parcial por sello, todo listado con tope, subidas que vencen, la
// cota max(alta, hoy − 1100 días) siempre y en cada fila del resumen. Fallan con cbe6265.
// Correr: node --test torre-vivo/test/revision-n3-v15.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manejar } from '../lib/receptor.mjs';
import * as F from '../lib/formato.mjs';
import * as I from '../lib/inventario.mjs';
import { almacenDeEntorno } from '../lib/almacen.mjs';
import { entorno, carpeta, cab, filaSana } from './ayuda.mjs';

const { escribirCrudo, escribirResumen, nombreCrudo, nombreResumen, sha256 } = F;
const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0), AHORA = T0 + 2 * H;
const MAX_LISTADO = I.MAX_LISTADO ?? 500;
const archivo = (nombre, buf) => ({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre }, headers: cab('torre-a', { 'x-sha256': sha256(buf) }), cuerpo: buf });
const post = (ruta, obj) => ({ metodo: 'POST', ruta, headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify(obj)) });
const get = (query = {}) => ({ metodo: 'GET', ruta: '/torre/v1/pendientes', query, headers: cab('torre-a') });
// un crudo PARCIAL distinto para cada i (40 muestras de 36 000; cambia un valor)
const parcial = (ini, i) => escribirCrudo('torre-a', ini, 10, Array.from({ length: 40 }, (_, j) => [(j / 10).toFixed(3), 1 + i / 1000, 0, 0.01, 25, 16, 800, 0, 0, 96]));

test('v15 (1) muchas VARIANTES de un parcial para la misma hora dejan UNA sola clave: la nueva reemplaza a la anterior · la repetida es «duplicado»', async () => {
  const c = carpeta();
  try {
    const nc = nombreCrudo('torre-a', T0);
    for (let i = 0; i < 30; i++) assert.equal((await manejar(archivo(nc, parcial(T0, i)), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA })).status, 202);
    const gz = (await c.almacen.listar('torres/torre-a/crudo-parcial/')).filter((k) => k.endsWith('.csv.gz'));
    assert.equal(gz.length, 1, gz.join('\n'));
    assert.equal(sha256(await c.almacen.leer(gz[0])), sha256(parcial(T0, 29)), 'quedó la última');
    assert.equal((await manejar(archivo(nc, parcial(T0, 29)), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA })).cuerpo.duplicado, true);
  } finally { c.borrar(); }
});

test('v15 (2) /pendientes lista CADA prefijo con tope (pide MAX_LISTADO + 1) y, si un día tiene más, lo dice («listado_incompleto»)', async () => {
  const c = carpeta();
  try {
    for (let i = 0; i < MAX_LISTADO + 20; i++) await c.almacen.escribir(`torres/torre-a/crudo-parcial/2018-12-01/201812010000.${i.toString(16).padStart(12, '0')}.csv.gz`, Buffer.from('x'));
    const pedidos = [];
    const espia = { ...c.almacen, listar: async (p, o) => { pedidos.push([p, o && o.max]); return c.almacen.listar(p, o); } };
    const r = await manejar(get(), { almacen: espia, env: entorno(), ahoraMs: AHORA });
    assert.equal(r.status, 200);
    assert.ok(pedidos.length > 0 && pedidos.every(([, m]) => Number.isInteger(m) && m <= MAX_LISTADO + 1), JSON.stringify(pedidos.filter(([, m]) => !m).slice(0, 3)));
    assert.ok(r.cuerpo.listado_incompleto && r.cuerpo.listado_incompleto.some((x) => /crudo-parcial\/2018-12-01/.test(x)), JSON.stringify(r.cuerpo.listado_incompleto));
    assert.equal(r.cuerpo.completo, false);
  } finally { c.borrar(); }
});

test('v15 (2) el listado de R2 con tope usa max-keys y no baja más páginas de las necesarias', async () => {
  const urls = [];
  const fetchFn = async (url) => { urls.push(String(url)); const pag = urls.length;
    const keys = Array.from({ length: 1000 }, (_, i) => `<Key>torres/torre-a/x/${pag}-${i}</Key>`).join('');
    return new Response(`<ListBucketResult>${keys}<IsTruncated>true</IsTruncated><NextContinuationToken>t${pag}</NextContinuationToken></ListBucketResult>`, { status: 200 }); };
  const a = almacenDeEntorno({ TORRES_R2_CUENTA: 'cuenta', TORRES_R2_ACCESS_KEY_ID: 'AKIDEJEMPLO', TORRES_R2_SECRET_ACCESS_KEY: 'secreto-de-ejemplo', TORRES_R2_DEPOSITO: 'dep' }, { fetchFn });
  const ks = await a.listar('torres/torre-a/x/', { max: 501 });
  assert.equal(ks.length, 501);
  assert.equal(urls.length, 1, `${urls.length} páginas`);
  assert.match(urls[0], /max-keys=501/);
});

test('v15 (3) SUBIDAS abandonadas: más de MAX_SUBIDAS_PENDIENTES vivas es 429; vencidas, la próxima /subida borra declaración y entrada; y una vencida no se confirma', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const sub = (i, ms) => manejar(post('/torre/v1/subida', { nombre: nombreCrudo('torre-a', T0 - i * H), sha256: sha256(Buffer.from(String(i))), bytes: 10 }), { almacen: c.almacen, env, ahoraMs: ms });
    for (let i = 0; i < 20; i++) assert.equal((await sub(i, AHORA)).status, 200, `subida ${i}`);
    await c.almacen.escribir(`torres/torre-a/entrada/${sha256(Buffer.from('0'))}`, Buffer.alloc(10));
    assert.equal((await sub(20, AHORA)).status, 429);
    const tarde = AHORA + 21 * 60e3;          // 15 min de la URL + 5 de margen
    assert.equal((await sub(20, tarde)).status, 200);
    const decl = await c.almacen.listar('torres/torre-a/subida-declarada/');
    assert.equal(decl.length, 1, decl.join('\n'));
    assert.equal(await c.almacen.tamano(`torres/torre-a/entrada/${sha256(Buffer.from('0'))}`), null, 'la entrada abandonada quedó');
    // la que se pidió «tarde», confirmada después de vencer: 404
    await c.almacen.escribir(`torres/torre-a/entrada/${sha256(Buffer.from('20'))}`, Buffer.alloc(10));
    const conf = await manejar(post('/torre/v1/confirmar', { nombre: nombreCrudo('torre-a', T0 - 20 * H), sha256: sha256(Buffer.from('20')) }), { almacen: c.almacen, env, ahoraMs: tarde + 21 * 60e3 });
    assert.equal(conf.status, 404);
  } finally { c.borrar(); }
});

test('v15 (4) la cota es SIEMPRE max(alta, hoy − 1100 días): con un alta del año 2000, /pendientes arranca en hoy − 1100 días', async () => {
  const c = carpeta();
  try {
    const r = await manejar(get(), { almacen: c.almacen, env: entorno({ 'torre-a': { alta: '2000-01-01T00:00:00Z' } }), ahoraMs: AHORA });
    assert.equal(r.status, 200);
    assert.ok(F.deSello(r.cuerpo.desde.resumen) >= AHORA - 1100 * DIA - DIA, r.cuerpo.desde.resumen);
  } finally { c.borrar(); }
});

test('v15 (5) un resumen MÚLTIPLE con filas anteriores a la cota se rechaza entero (422, sin reenvío), aunque la última fila esté bien', async () => {
  const c = carpeta();
  try {
    const filas = Array.from({ length: 4 * 48 }, (_, i) => filaSana(T0 - (4 * 48 - 1 - i) * MEDIA));   // 4 días hasta T0; el alta es el 30/11
    const buf = Buffer.from(escribirResumen('torre-a', filas));
    const r = await manejar(archivo(nombreResumen('torre-a', T0), buf), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA });
    assert.equal(r.status, 422, JSON.stringify(r.cuerpo));
    assert.match(r.cuerpo.error, /anterior/);
    assert.equal(r.cuerpo.reenviar, false);
    assert.equal((await c.almacen.listar('torres/torre-a/resumen/')).length, 0);
  } finally { c.borrar(); }
});
