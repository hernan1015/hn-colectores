// Tests del RECEPTOR (parte a). Cada rechazo tiene su control negativo: el mismo pedido sano se acepta.
// Correr: node --test torre-vivo/test/receptor.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { manejar, MAX_DIRECTO } from '../lib/receptor.mjs';
import { escribirResumen, escribirCrudo, nombreResumen, nombreCrudo, sha256, leerNombre, claveDe } from '../lib/formato.mjs';
import { TOKENS, entorno, carpeta, cab, filaSana } from './ayuda.mjs';

const T0 = Date.UTC(2018, 11, 1, 12, 0);
const archivo = (torre, finMs, extra) => Buffer.from(escribirResumen(torre, [filaSana(finMs, extra)]));
const post = (torre, nombre, buf, extraH = {}) => ({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre }, headers: cab(torre, { 'x-sha256': sha256(buf), ...extraH }), cuerpo: buf });
// un crudo SANO cubre la hora entera (revisión n3 de Codex: 40 muestras ya no son «sano»): 10 Hz × 3600 s = 36 000 filas
const crudo = (torre, iniMs, filas = 36000, hz = 10) => escribirCrudo(torre, iniMs, hz, Array.from({ length: filas }, (_, i) => [(i / hz).toFixed(2), 1, 0, 0.01, 25, 16, 800, 0, 0, 96]));

test('un resumen sano entra (201) y queda en su clave', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const n = nombreResumen('torre-a', T0), b = archivo('torre-a', T0);
    const res = await manejar(post('torre-a', n, b), { almacen: c.almacen, env, ahoraMs: T0 + 60e3 });
    assert.equal(res.status, 201);
    assert.ok(res.cuerpo.hora_servidor);
    assert.deepEqual(await c.almacen.leer(claveDe(leerNombre(n))), b);
  } finally { c.borrar(); }
});

test('DUPLICADO: el mismo archivo dos veces no duplica (200 «duplicado») · control: el primero sí escribe', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const n = nombreResumen('torre-a', T0), b = archivo('torre-a', T0);
    assert.equal((await manejar(post('torre-a', n, b), { almacen: c.almacen, env, ahoraMs: T0 })).status, 201);
    const r2 = await manejar(post('torre-a', n, b), { almacen: c.almacen, env, ahoraMs: T0 });
    assert.equal(r2.status, 200); assert.equal(r2.cuerpo.duplicado, true);
    assert.equal((await c.almacen.listar('torres/torre-a/resumen/')).length, 1);
    // mismo nombre con OTRO contenido: no pisa (409) y queda aparte
    const otro = archivo('torre-a', T0, { FC: -9 });
    const r3 = await manejar(post('torre-a', n, otro), { almacen: c.almacen, env, ahoraMs: T0 });
    assert.equal(r3.status, 409);
    assert.deepEqual(await c.almacen.leer(claveDe(leerNombre(n))), archivo('torre-a', T0));
    assert.equal((await c.almacen.listar('torres/torre-a/conflictos/')).length, 1);
  } finally { c.borrar(); }
});

test('ROTO por checksum: 422 con reenviar, no se guarda y sigue en los faltantes; al reenviarlo sano, entra', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const n = nombreResumen('torre-a', T0), b = archivo('torre-a', T0);
    const roto = Buffer.from(b); roto[roto.length - 5] ^= 0x01;
    const p = post('torre-a', n, roto); p.headers['x-sha256'] = sha256(b);     // la torre declaró el sha del bueno
    const res = await manejar(p, { almacen: c.almacen, env, ahoraMs: T0 + 60e3 });
    assert.equal(res.status, 422); assert.equal(res.cuerpo.reenviar, true);
    assert.equal((await c.almacen.listar('torres/torre-a/resumen/')).length, 0);
    const pend = await manejar({ metodo: 'GET', ruta: '/torre/v1/pendientes', query: { horas: 1 }, headers: cab('torre-a') }, { almacen: c.almacen, env: entorno({ 'torre-a': { crudo: false } }), ahoraMs: T0 + 20 * 60e3 });
    assert.ok(pend.cuerpo.faltan.includes(n), 'el roto se vuelve a pedir');
    assert.equal((await manejar(post('torre-a', n, b), { almacen: c.almacen, env, ahoraMs: T0 + 60e3 })).status, 201);
  } finally { c.borrar(); }
});

test('ROTO por formato: resumen cortado, filas= mentido, gzip del crudo cortado → 422 · control: los sanos entran', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const n = nombreResumen('torre-a', T0), b = archivo('torre-a', T0);
    const cortado = b.subarray(0, b.length - 20);
    assert.equal((await manejar(post('torre-a', n, cortado), { almacen: c.almacen, env, ahoraMs: T0 })).status, 422);
    const mentido = Buffer.from(b.toString().replace('filas=1', 'filas=2'));
    assert.equal((await manejar(post('torre-a', n, mentido), { almacen: c.almacen, env, ahoraMs: T0 })).status, 422);
    const ini = T0 - 3600e3, nc = nombreCrudo('torre-a', ini), cr = crudo('torre-a', ini);
    assert.equal((await manejar(post('torre-a', nc, cr.subarray(0, cr.length - 30)), { almacen: c.almacen, env, ahoraMs: T0 })).status, 422);
    // un crudo que dice una fila más de las que trae (el gzip cierra bien, pero falta una fila)
    const txt = zlib.gunzipSync(cr).toString().replace('filas=36000', 'filas=36001');
    assert.equal((await manejar(post('torre-a', nc, zlib.gzipSync(txt)), { almacen: c.almacen, env, ahoraMs: T0 })).status, 422);
    assert.equal((await manejar(post('torre-a', n, b), { almacen: c.almacen, env, ahoraMs: T0 })).status, 201);
    assert.equal((await manejar(post('torre-a', nc, cr), { almacen: c.almacen, env, ahoraMs: T0 })).status, 201);
    assert.ok((await c.almacen.listar('torres/torre-a/rechazos/')).length >= 3, 'los rechazos quedan anotados');
  } finally { c.borrar(); }
});

test('CREDENCIAL: la de otra torre se rechaza (403), sin token o torre desconocida 401 · control: la propia entra', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const n = nombreResumen('torre-a', T0), b = archivo('torre-a', T0);
    const ajena = post('torre-a', n, b); ajena.headers.authorization = 'Bearer ' + TOKENS['torre-b'];
    assert.equal((await manejar(ajena, { almacen: c.almacen, env, ahoraMs: T0 })).status, 403);
    // la torre B con SU token, mandando un archivo a nombre de la A
    const b2 = post('torre-b', n, b);
    assert.equal((await manejar(b2, { almacen: c.almacen, env, ahoraMs: T0 })).status, 403);
    const sin = post('torre-a', n, b); delete sin.headers.authorization;
    assert.equal((await manejar(sin, { almacen: c.almacen, env, ahoraMs: T0 })).status, 401);
    const desconocida = post('torre-a', n, b); desconocida.headers['x-torre'] = 'torre-z';
    assert.equal((await manejar(desconocida, { almacen: c.almacen, env, ahoraMs: T0 })).status, 401);
    assert.equal((await c.almacen.listar('torres/')).filter((k) => k.includes('/resumen/')).length, 0);
    assert.equal((await manejar(post('torre-a', n, b), { almacen: c.almacen, env, ahoraMs: T0 })).status, 201);
  } finally { c.borrar(); }
});

test('CRUDO grande: /archivo lo manda a /subida; subida → PUT firmado → confirmar; la URL vencida no sirve', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const ini = T0 - 3600e3, nc = nombreCrudo('torre-a', ini), cr = crudo('torre-a', ini);
    const grande = Buffer.alloc(MAX_DIRECTO + 1);
    assert.equal((await manejar(post('torre-a', nc, grande), { almacen: c.almacen, env, ahoraMs: T0 })).status, 413);
    const s = await manejar({ metodo: 'POST', ruta: '/torre/v1/subida', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombre: nc, sha256: sha256(cr), bytes: cr.length })) }, { almacen: c.almacen, env, ahoraMs: T0 });
    assert.equal(s.status, 200);
    await assert.rejects(c.almacen.subirFirmado(s.cuerpo.url, cr, T0 + 3600e3), /vencida/);
    await c.almacen.subirFirmado(s.cuerpo.url, cr, T0 + 1000);
    const conf = await manejar({ metodo: 'POST', ruta: '/torre/v1/confirmar', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombre: nc, sha256: sha256(cr) })) }, { almacen: c.almacen, env, ahoraMs: T0 + 2000 });
    assert.equal(conf.status, 201);
    assert.deepEqual(await c.almacen.leer(claveDe(leerNombre(nc))), cr);
    assert.equal((await c.almacen.listar('torres/torre-a/entrada/')).length, 0, 'la entrada se limpia');
    // confirmar sin subida: 404 con reenviar
    const sin = await manejar({ metodo: 'POST', ruta: '/torre/v1/confirmar', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombre: nc, sha256: 'a'.repeat(64) })) }, { almacen: c.almacen, env, ahoraMs: T0 });
    assert.equal(sin.status, 404);
  } finally { c.borrar(); }
});

test('PENDIENTES tras un corte: lista exactamente lo que falta; sin-dato lo saca · control: sin corte no falta nada', async () => {
  const ahora = T0 + 6 * 3600e3;
  const c = carpeta(); const env = entorno({ 'torre-a': { crudo: false, alta: new Date(ahora - 6 * 3600e3).toISOString() } });
  try {
    const todos = []; for (let t = ahora - 6 * 3600e3 + 1800e3; t <= ahora - 1800e3; t += 1800e3) todos.push(t);
    const corte = new Set(todos.slice(3, 7));
    for (const t of todos) if (!corte.has(t)) await manejar(post('torre-a', nombreResumen('torre-a', t), archivo('torre-a', t)), { almacen: c.almacen, env, ahoraMs: ahora });
    const p = await manejar({ metodo: 'GET', ruta: '/torre/v1/pendientes', query: { horas: 6 }, headers: cab('torre-a') }, { almacen: c.almacen, env, ahoraMs: ahora + 11 * 60e3 });
    // el último período (ahora) también falta: es el que la torre está por mandar
    assert.deepEqual(p.cuerpo.faltan.sort(), [...[...corte].map((t) => nombreResumen('torre-a', t)), nombreResumen('torre-a', ahora)].sort());
    await manejar({ metodo: 'POST', ruta: '/torre/v1/sin-dato', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombres: [nombreResumen('torre-a', [...corte][0])] })) }, { almacen: c.almacen, env, ahoraMs: ahora });
    for (const t of [...corte].slice(1)) await manejar(post('torre-a', nombreResumen('torre-a', t), archivo('torre-a', t)), { almacen: c.almacen, env, ahoraMs: ahora });
    await manejar(post('torre-a', nombreResumen('torre-a', ahora), archivo('torre-a', ahora)), { almacen: c.almacen, env, ahoraMs: ahora });
    const p2 = await manejar({ metodo: 'GET', ruta: '/torre/v1/pendientes', query: { horas: 6 }, headers: cab('torre-a') }, { almacen: c.almacen, env, ahoraMs: ahora + 11 * 60e3 });
    assert.deepEqual(p2.cuerpo.faltan, []);
    assert.equal(p2.cuerpo.sin_dato, 1);
    // otra torre no puede anotar sin-dato en la A
    const r = await manejar({ metodo: 'POST', ruta: '/torre/v1/sin-dato', headers: cab('torre-b'), cuerpo: Buffer.from(JSON.stringify({ nombres: [nombreResumen('torre-a', T0)] })) }, { almacen: c.almacen, env, ahoraMs: ahora });
    assert.equal(r.cuerpo.anotados, 0);
  } finally { c.borrar(); }
});

test('LATIDO: guarda la deriva del reloj de la torre', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const res = await manejar({ metodo: 'POST', ruta: '/torre/v1/latido', headers: cab('torre-a', { 'x-hora-torre': String(T0 + 42e3) }), cuerpo: Buffer.from(JSON.stringify({ v_bat: 12.9, cola: 3 })) }, { almacen: c.almacen, env, ahoraMs: T0 });
    assert.equal(res.status, 200);
    const l = JSON.parse((await c.almacen.leer('torres/torre-a/latido.json')).toString());
    assert.equal(l.deriva_s, 42); assert.equal(l.v_bat, 12.9); assert.equal(l.cola, 3);
  } finally { c.borrar(); }
});

test('ADAPTADOR: un ASCII de 4 encabezados con hora local entra convertido al formato abierto; el original queda aparte', async () => {
  const c = carpeta();
  const env = entorno({ 'torre-b': { formato: 'csv-4-encabezados', husoH: 3, columnas: { FC: 'Fc_mol', LE: 'LE_wpm2', H: 'H_wpm2', USTAR: 'u_star', TA: 'T_air' } } });
  try {
    const txt = ['"ENC","x","y"', '"TIMESTAMP","RECORD","Fc_mol","LE_wpm2","H_wpm2","u_star","T_air"', '"TS","RN","umol/m2/s","W/m2","W/m2","m/s","C"', '"","","Avg","Avg","Avg","Avg","Avg"',
      '"2018-12-01 09:00:00",1,-4.2,130.5,70.1,0.31,23.4'].join('\r\n') + '\r\n';
    const buf = Buffer.from(txt);
    const res = await manejar({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre: 'TABLA_FLUX_001.dat' }, headers: cab('torre-b', { 'x-sha256': sha256(buf) }), cuerpo: buf }, { almacen: c.almacen, env, ahoraMs: T0 });
    assert.equal(res.status, 201, JSON.stringify(res.cuerpo));
    assert.equal(res.cuerpo.nombre, nombreResumen('torre-b', Date.UTC(2018, 11, 1, 12, 0)));
    const guardado = (await c.almacen.leer(claveDe(leerNombre(res.cuerpo.nombre)))).toString();
    assert.match(guardado, /-4\.2,130\.5,70\.1,0\.31/);
    assert.equal((await c.almacen.listar('torres/torre-b/original/')).filter((k) => k.endsWith('.orig')).length, 1);
    // sin la columna obligatoria en el mapeo → 422
    const mal = Buffer.from(txt.replace('u_star', 'otra'));
    assert.equal((await manejar({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre: 'X.dat' }, headers: cab('torre-b', { 'x-sha256': sha256(mal) }), cuerpo: mal }, { almacen: c.almacen, env, ahoraMs: T0 })).status, 422);
  } finally { c.borrar(); }
});

test('el almacén caído contesta 503 (la torre reintenta) y no tira', async () => {
  const env = entorno();
  const roto = { leer: async () => { throw new Error('x'); }, escribir: async () => { throw new Error('x'); }, listar: async () => { throw new Error('x'); }, borrar: async () => {} };
  const n = nombreResumen('torre-a', T0), b = archivo('torre-a', T0);
  const res = await manejar(post('torre-a', n, b), { almacen: roto, env, ahoraMs: T0 });
  assert.equal(res.status, 503); assert.equal(res.cuerpo.reenviar, true);
});
