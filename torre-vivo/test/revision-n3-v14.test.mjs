// Tests de la revisión n3 v14 de Codex (SEGURIDAD) y del BARRIDO de topes de entrada (LEEME, «Topes de entrada»): toda
// entrada que manda la torre o el cliente tiene un tope antes de costar memoria o escrituras. Fallan con 3d6034a.
// Correr: node --test torre-vivo/test/revision-n3-v14.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manejar } from '../lib/receptor.mjs';
import * as F from '../lib/formato.mjs';
import { pendientes } from '../lib/inventario.mjs';
import { entorno, carpeta, cab, filaSana } from './ayuda.mjs';

const { escribirResumen, nombreResumen, sha256, leerResumen, COLUMNAS_RESUMEN } = F;
const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0), AHORA = T0 + 2 * H;
const get = (query) => ({ metodo: 'GET', ruta: '/torre/v1/pendientes', query, headers: cab('torre-a') });
const post = (ruta, obj) => ({ metodo: 'POST', ruta, headers: cab('torre-a'), cuerpo: Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)) });
const archivo = (nombre, buf, extra = {}) => ({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre }, headers: cab('torre-a', { 'x-sha256': sha256(buf), ...extra }), cuerpo: buf });
// cuenta los push() mientras corre fn (esperados() armaba un arreglo de todos los períodos hasta hoy)
async function contarPush(fn) {
  const orig = Array.prototype.push; let n = 0;
  Array.prototype.push = function (...a) { n += a.length; return orig.apply(this, a); };
  try { return { r: await fn(), n }; } finally { Array.prototype.push = orig; }
}

test('v14 BLOQUEANTE: /pendientes con un cursor de siglos atrás (año 1000 o 1900) se rechaza con 422 sin recorrer nada · el del año 100 ni siquiera es un sello (400)', async () => {
  const c = carpeta();
  try {
    assert.equal((await manejar(get({ desde_resumen: '010001010000' }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA })).status, 400);
    assert.equal((await manejar(get({ desde_crudo: '190001010000' }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA })).status, 422);
    const { r, n } = await contarPush(() => manejar(get({ desde_resumen: '100001010000' }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA }));
    assert.equal(r.status, 422);
    assert.match(r.cuerpo.error, /anterior al alta/);
    assert.ok(n < 1e5, `${n} push`);
  } finally { c.borrar(); }
});

test('v14 «¿queda algo por mirar?» es aritmético: un cursor de hace 100 años (directo al inventario) no arma los períodos hasta hoy · y el tope de días no se pasa de 366 aunque el entorno pida 100 000', async () => {
  const c = carpeta();
  try {
    // crudos: 62 días son 1488 horas, menos que el límite de 2000 faltantes, así que el corte es por el tope de días y la
    // pregunta «¿queda algo?» se hace (con 3d6034a armaba las ~876 000 horas de 100 años)
    const { r, n } = await contarPush(() => pendientes(c.almacen, 'torre-a', { ahoraMs: AHORA, limite: 2000, cursor: { resumen: 'terminado', crudo: AHORA - 100 * 365 * DIA } }));
    assert.equal(r.hay_mas, true);
    assert.ok(n < 1e5, `${n} push`);
    // 5 años de medias horas son 87 600 períodos; con el tope de 366 días se arman como mucho 17 568
    const { r: r2, n: n2 } = await contarPush(() => pendientes(c.almacen, 'torre-a', { ahoraMs: AHORA, crudo: false, diasMax: 100000, cursor: { resumen: AHORA - 5 * 365 * DIA } }));
    assert.equal(r2.hay_mas, true);
    assert.ok(n2 < 40000, `miró 5 años de una vez (${n2} push)`);
  } finally { c.borrar(); }
});

test('v14 un ARCHIVO anterior al alta (año 2000) se rechaza (422, sin reenvío) · el del alta entra', async () => {
  const c = carpeta();
  try {
    const viejo = Date.UTC(2000, 0, 1, 0, 30), buf = Buffer.from(escribirResumen('torre-a', [filaSana(viejo)]));
    const r = await manejar(archivo(nombreResumen('torre-a', viejo), buf), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA });
    assert.equal(r.status, 422);
    assert.match(r.cuerpo.error, /anterior al alta/);
    assert.equal(r.cuerpo.reenviar, false);
    const ok = Buffer.from(escribirResumen('torre-a', [filaSana(T0)]));
    assert.equal((await manejar(archivo(nombreResumen('torre-a', T0), ok), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA })).status, 201);
  } finally { c.borrar(); }
});

test('v14 /sin-dato: más de MAX_SIN_DATO nombres es 413; los del año 100 o del futuro no se anotan', async () => {
  const c = carpeta();
  try {
    const muchos = Array.from({ length: 2001 }, (_, i) => nombreResumen('torre-a', T0 - i * MEDIA));
    assert.equal((await manejar(post('/torre/v1/sin-dato', { nombres: muchos }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA })).status, 413);
    const r = await manejar(post('/torre/v1/sin-dato', { nombres: ['torre-a_resumen_010001010030.csv', nombreResumen('torre-a', Date.UTC(9999, 0, 1)), nombreResumen('torre-a', T0)] }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA });
    assert.equal(r.cuerpo.anotados, 1);
    assert.equal((await c.almacen.listar('torres/torre-a/sin-dato/')).length, 1);
  } finally { c.borrar(); }
});

test('v14 cuerpo JSON de más de MAX_JSON (300 KB en /latido) es 413', async () => {
  const c = carpeta();
  try {
    const r = await manejar(post('/torre/v1/latido', { v_bat: 12.6, relleno: 'x'.repeat(300 * 1024) }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA });
    assert.equal(r.status, 413);
  } finally { c.borrar(); }
});

test('v14 RESUMEN: una línea de más de MAX_LINEA_RESUMEN y filas= de más de 62 días se rechazan sin reenvío', () => {
  const MAXL = F.MAX_LINEA_RESUMEN ?? 1024;
  const larga = Buffer.from(`# hn-torre resumen v1 torre=torre-a filas=1\n${COLUMNAS_RESUMEN.join(',')}\n${'1'.repeat(MAXL * 4)}\n`);
  const r = leerResumen(larga);
  assert.equal(r.ok, false); assert.equal(r.definitivo, true); assert.match(r.motivo, /MAX_LINEA_RESUMEN/);
  const filas = Array.from({ length: 48 * 62 + 1 }, (_, i) => filaSana(T0 - (48 * 62 - i) * MEDIA));
  const r2 = leerResumen(Buffer.from(escribirResumen('torre-a', filas)));
  assert.equal(r2.ok, false); assert.equal(r2.definitivo, true);
  // filas= que miente (3000) con pocas filas reales: también es definitivo, por MAX_FILAS_RESUMEN
  const miente = Buffer.from(escribirResumen('torre-a', filas.slice(0, 3)).toString().replace('filas=3', 'filas=3000'));
  const r3 = leerResumen(miente);
  assert.equal(r3.ok, false); assert.equal(r3.definitivo, true); assert.match(r3.motivo, /MAX_FILAS_RESUMEN/);
});

test('v14 ADAPTADORES: 10 000 líneas o una línea de 20 000 bytes se cortan ANTES del split (422, sin reenvío)', async () => {
  const c = carpeta();
  try {
    const env = entorno({ 'torre-a': { formato: 'csv-simple' } });
    const muchas = Buffer.from('hora,FC,LE,H,USTAR\n' + '2018-12-01 03:30,-4.2,130.5,70.1,0.31\n'.repeat(10000));
    const r = await manejar(archivo('datos.csv', muchas), { almacen: c.almacen, env, ahoraMs: AHORA });
    assert.equal(r.status, 422); assert.equal(r.cuerpo.reenviar, false); assert.match(r.cuerpo.error, /líneas/);
    const larga = Buffer.from('hora,FC,LE,H,USTAR,' + 'X'.repeat(20000) + '\n2018-12-01 03:30,-4.2,130.5,70.1,0.31,1\n');
    const r2 = await manejar(archivo('datos.csv', larga), { almacen: c.almacen, env, ahoraMs: AHORA });
    assert.equal(r2.status, 422); assert.equal(r2.cuerpo.reenviar, false); assert.match(r2.cuerpo.error, /MAX_LINEA_ADAPTADOR/);
  } finally { c.borrar(); }
});

test('v14 x-formato «__proto__» o «constructor» no es un adaptador: 400', async () => {
  const c = carpeta();
  try {
    for (const fmt of ['__proto__', 'constructor', 'toString']) {
      const buf = Buffer.from('x\n');
      const r = await manejar(archivo('datos.csv', buf, { 'x-formato': fmt }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA });
      assert.equal(r.status, 400, fmt);
    }
  } finally { c.borrar(); }
});

test('v14 la función de NETLIFY lee el cuerpo con tope: de 10 MB sin Content-Length tira como mucho ~4 MB y contesta 413', async () => {
  const viejo = { ...process.env };
  Object.assign(process.env, { TORRES_R2_CUENTA: 'cuenta', TORRES_R2_ACCESS_KEY_ID: 'AKIDEJEMPLO', TORRES_R2_SECRET_ACCESS_KEY: 'secreto-de-ejemplo', TORRES_R2_DEPOSITO: 'dep' });
  const log = console.log; console.log = () => {};
  try {
    const { default: funcion } = await import('../receptor-netlify.mjs');
    let tirados = 0; const trozo = new Uint8Array(64 * 1024);
    const cuerpo = new ReadableStream({ pull(ctl) { if (tirados >= 10 * 1024 * 1024) return ctl.close(); tirados += trozo.length; ctl.enqueue(trozo); } });
    const res = await funcion(new Request('https://x.example/torre/v1/archivo?nombre=a', { method: 'POST', body: cuerpo, duplex: 'half' }));
    assert.equal(res.status, 413);
    assert.ok(tirados <= 4 * 1024 * 1024 + 2 * trozo.length, `leyó ${tirados} bytes`);
  } finally { console.log = log; for (const k of Object.keys(process.env)) if (!(k in viejo)) delete process.env[k]; }
});

test('v14 una torre SIN alta con un archivo viejísimo en R2: /pendientes arranca en hoy − DIAS_HISTORIA_MAX y su «siguiente» se puede volver a pedir (no da 422)', async () => {
  const c = carpeta();
  try {
    const env = entorno({ 'torre-a': { alta: null } });
    const viejo = AHORA - 2000 * DIA;
    await c.almacen.escribir(F.claveDe(F.leerNombre(nombreResumen('torre-a', viejo))), Buffer.from(escribirResumen('torre-a', [filaSana(viejo)])));
    const r = await manejar(get({}), { almacen: c.almacen, env, ahoraMs: AHORA });
    assert.equal(r.status, 200);
    assert.ok(F.deSello(r.cuerpo.desde.resumen) >= AHORA - 1100 * DIA - DIA, r.cuerpo.desde.resumen);
    const r2 = await manejar(get({ desde_resumen: r.cuerpo.siguiente.resumen, desde_crudo: r.cuerpo.siguiente.crudo }), { almacen: c.almacen, env, ahoraMs: AHORA });
    assert.equal(r2.status, 200, JSON.stringify(r2.cuerpo));
  } finally { c.borrar(); }
});
