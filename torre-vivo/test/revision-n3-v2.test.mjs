// Tests de la revisión n3 v2 de Codex (2.ª vuelta: #37 NO ENTRA con 5 bloqueantes, #38 con 2).
// Cada test tiene su CONTROL NEGATIVO: con el código de 8de6c4d (o aa5ace1 en #38), falla (anotado en cada uno).
// Correr: node --test torre-vivo/test/revision-n3-v2.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { manejar } from '../lib/receptor.mjs';
import { escribirResumen, nombreResumen, nombreCrudo, sha256, leerNombre, claveDe } from '../lib/formato.mjs';
import { faltantes } from '../lib/inventario.mjs';
import { evaluarTorre, lineaDeBase } from '../lib/fallas.mjs';
import { externosDeTorres, lineasResumen } from '../lib/avisos.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { tokenFuerte, generarToken, armarToken, nombreVariable } from '../lib/credenciales.mjs';
import { ronda, leerFilas } from '../robot-torres.mjs';
import { entorno, carpeta, cab, filaSana, serieSana, hex } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);             // 01/12/2018 00:00 ART
const s12 = (ms) => nombreResumen('x0', ms).slice(11, 23);
const post = (torre, nombre, buf) => ({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre }, headers: cab(torre, { 'x-sha256': sha256(buf) }), cuerpo: buf });
const get = (torre, query = {}) => ({ metodo: 'GET', ruta: '/torre/v1/pendientes', query, headers: cab(torre) });
const BASE = lineaDeBase(serieSana(3, T0));
const evalua = (filas, extra = {}) => { const ahora = filas[filas.length - 1].ms + 5 * 60e3; return evaluarTorre({ filas, ahoraMs: ahora, base: BASE, red: { co2Mediodia: 402 }, latido: { recibido: new Date(ahora).toISOString(), deriva_s: 0 }, ...extra }); };
const abierto = (codigo, sev = 'urgente') => ({ incidentes: { [`torre:torre-a:${codigo}`]: { clave: `torre:torre-a:${codigo}`, desde: 'x', severidad: sev, primeraSeveridad: sev, titulo: 't', avisado: 'x' } }, historial: [] });
const cierra = (prev, r, ms) => !vueltaIncidentes(prev, externosDeTorres([{ torre: 'torre-a', ...r }]), ms).estado.incidentes[Object.keys(prev.incidentes)[0]];

// ───────── #37-1 / #38-1: toda la ventana con -9999 → la torre NO habló ─────────
test('v2 #37-1 TODA la ventana sin mediciones (archivos periódicos con todo en -9999): la torre está CALLADA, de punta a punta · control: con mediciones no (con 8de6c4d, el `??` caía a la hora de la última fila)', async () => {
  const c = carpeta(); const env = entorno({ 'torre-a': { alta: new Date(T0).toISOString() } });
  try {
    // 2 días de archivos que llegan puntuales, legibles, pero sin ninguna medición (sólo los TIMESTAMP)
    for (let t = T0 + MEDIA; t <= T0 + 2 * DIA; t += MEDIA) await c.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', t))), Buffer.from(escribirResumen('torre-a', [{ TIMESTAMP_START: s12(t - MEDIA), TIMESTAMP_END: s12(t) }])));
    const ahora = T0 + 2 * DIA + 5 * 60e3;
    const lf = await leerFilas(c.almacen, 'torre-a', ahora - 6 * DIA, ahora);
    assert.equal(lf.ultimoMs, null);
    const r = await ronda({ almacen: c.almacen, env, ahoraMs: ahora, torres: ['torre-a'] });
    assert.ok(r.resultados[0].fallas.some((f) => f.codigo === 'callada'), JSON.stringify(r.resultados[0].fallas.map((f) => f.codigo)));
    assert.match(r.lineas.join('\n'), /CALLADA/);
    // la función pura: `ultimoArchivoMs: null` explícito NO se reemplaza por la última fila
    const filas = serieSana(2, T0);
    assert.ok(evaluarTorre({ filas, ahoraMs: filas[filas.length - 1].ms + 60e3, ultimoArchivoMs: null, base: BASE }).fallas.some((f) => f.codigo === 'callada'));
    // CONTROL: con mediciones, no está callada
    const c2 = carpeta();
    try {
      for (const f of serieSana(2, T0)) await c2.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', f.ms))), Buffer.from(escribirResumen('torre-a', [f])));
      const r2 = await ronda({ almacen: c2.almacen, env, ahoraMs: ahora, torres: ['torre-a'] });
      assert.ok(!r2.resultados[0].fallas.some((f) => f.codigo === 'callada'));
    } finally { c2.borrar(); }
  } finally { c.borrar(); }
});

// ───────── #37-2: cada falla, sólo con TODAS sus columnas ─────────
test('v2 #37-2 el analizador ciego abierto por DIAGNÓSTICO no se cierra si falta DIAG_IRGA_FRAC (aunque la señal esté normal) · control: con la columna sana, se cierra (con 8de6c4d se cerraba)', () => {
  const desde = T0 + 6 * DIA - 3 * H;
  const filas = serieSana(6, T0, (f, t) => { if (t > desde) f.DIAG_IRGA_FRAC = null; });
  const r = evalua(filas, { abiertas: ['analizador-ciego'] });
  assert.ok(!r.evaluadas.includes('analizador-ciego'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'analizador-ciego' && /DIAG_IRGA_FRAC/.test(x.motivo)), JSON.stringify(r.noEvaluadas));
  assert.equal(cierra(abierto('analizador-ciego'), r, filas[filas.length - 1].ms), false, 'sigue abierto');
  // y si viene sólo la columna de diagnóstico, alta, la falla se DETECTA igual (no se esconde como «no evaluada»)
  const alta = serieSana(6, T0, (f, t) => { if (t > desde) { f.SIGNAL_IRGA = null; f.DIAG_IRGA_FRAC = 0.9; } });
  const ra = evalua(alta);
  assert.ok(ra.fallas.some((f) => f.codigo === 'analizador-ciego'));
  assert.ok(!ra.noEvaluadas.some((x) => x.codigo === 'analizador-ciego'));
  // CONTROL
  const sanas = serieSana(6, T0);
  assert.equal(cierra(abierto('analizador-ciego'), evalua(sanas, { abiertas: ['analizador-ciego'] }), sanas[sanas.length - 1].ms), true);
});

test('v2 #37-2 la BATERÍA urgente no se cierra sin V_BAT en el último dato ni sin datos para proyectar · control: con V_BAT y 6 días, se cierra (con 8de6c4d bastaba un V_BAT en 24 h)', () => {
  const filas = serieSana(6, T0);
  filas[filas.length - 1].V_BAT = null;
  const r = evalua(filas, { abiertas: ['bateria'] });
  assert.ok(!r.evaluadas.includes('bateria'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'bateria' && /último dato/.test(x.motivo)));
  assert.equal(cierra(abierto('bateria'), r, filas[filas.length - 1].ms), false);
  // un solo día de datos: no alcanza para proyectar → no evaluada
  const corto = serieSana(1, T0);
  const rc = evalua(corto, { abiertas: ['bateria'] });
  assert.ok(!rc.evaluadas.includes('bateria'));
  assert.equal(cierra(abierto('bateria'), rc, corto[corto.length - 1].ms), false);
  // CONTROL
  const sanas = serieSana(6, T0);
  const r2 = evalua(sanas, { abiertas: ['bateria'] });
  assert.ok(r2.evaluadas.includes('bateria'));
  assert.equal(cierra(abierto('bateria'), r2, sanas[sanas.length - 1].ms), true);
});

// ───────── #37-3: paginación de dos tipos que siempre termina ─────────
test('v2 #37-3 PAGINACIÓN con los DOS tipos y más faltantes que el límite: termina, y cada faltante sale UNA vez · cursor «terminado» por tipo (con 8de6c4d el tipo terminado volvía a empezar y repetía)', async () => {
  const c = carpeta(); const env = entorno({ 'torre-a': { alta: new Date(T0).toISOString() } });
  try {
    const hasta = T0 + DIA;
    const fr = new Set([1, 3, 5, 7, 9].map((k) => T0 + k * H)), fc = new Set([2, 4, 6, 8].map((k) => T0 + k * H));
    for (let t = T0 + MEDIA; t <= hasta; t += MEDIA) if (!fr.has(t)) await c.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', t))), Buffer.from(escribirResumen('torre-a', [filaSana(t)])));
    for (let t = T0; t + H <= hasta; t += H) if (!fc.has(t)) await c.almacen.escribir(claveDe(leerNombre(nombreCrudo('torre-a', t))), Buffer.from('x'));
    const vistos = []; let q = { limite: '2' }, r, paginas = 0;
    do {
      r = await manejar(get('torre-a', q), { almacen: c.almacen, env, ahoraMs: hasta + 20 * 60e3 });
      vistos.push(...(r.cuerpo.faltan || []));
      // el cliente documentado: manda TODOS los cursores de `siguiente` (también los «terminado»)
      q = { limite: '2', ...Object.fromEntries(Object.entries(r.cuerpo.siguiente).filter(([, v]) => v).map(([k, v]) => ['desde_' + k, v])) };
    } while (r.cuerpo.hay_mas && ++paginas < 30);
    assert.equal(r.cuerpo.completo, true, 'la paginación terminó');
    assert.ok(paginas <= 5, `${paginas} páginas`);
    const esperado = [...[...fr].map((t) => nombreResumen('torre-a', t)), ...[...fc].map((t) => nombreCrudo('torre-a', t))].sort();
    assert.deepEqual([...vistos].sort(), esperado, 'cada faltante una sola vez');
    assert.deepEqual(r.cuerpo.siguiente, { resumen: 'terminado', crudo: 'terminado' });
  } finally { c.borrar(); }
});

// ───────── #37-4: resumen con varias medias horas ─────────
test('v2 #37-4 un resumen con VARIAS medias horas registra cada sello en el inventario; un individual superpuesto es duplicado, y leerFilas no duplica · control: los que no llegaron siguen faltando (con 8de6c4d sólo contaba el último sello)', async () => {
  const c = carpeta(); const env = entorno({ 'torre-a': { crudo: false, alta: new Date(T0).toISOString() } });
  try {
    const ts = [1, 2, 3].map((k) => T0 + k * MEDIA);
    const multi = Buffer.from(escribirResumen('torre-a', ts.map((t) => filaSana(t))));
    const r = await manejar(post('torre-a', nombreResumen('torre-a', ts[2]), multi), { almacen: c.almacen, env, ahoraMs: T0 + 3 * H });
    assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.nuevos, 3);
    const f = await faltantes(c.almacen, 'torre-a', { desdeMs: T0, ahoraMs: T0 + 2 * H + 11 * 60e3, crudo: false });
    for (const t of ts) assert.ok(!f.faltan.includes(nombreResumen('torre-a', t)), 'cada media hora del múltiple está presente');
    assert.ok(f.faltan.includes(nombreResumen('torre-a', T0 + 4 * MEDIA)), 'CONTROL: la que no llegó sigue faltando');
    // un individual que se superpone: duplicado, no fila doble
    const ind = Buffer.from(escribirResumen('torre-a', [filaSana(ts[1])]));
    const r2 = await manejar(post('torre-a', nombreResumen('torre-a', ts[1]), ind), { almacen: c.almacen, env, ahoraMs: T0 + 3 * H });
    assert.equal(r2.status, 200); assert.equal(r2.cuerpo.duplicado, true);
    // el mismo múltiple otra vez: todo duplicado
    assert.equal((await manejar(post('torre-a', nombreResumen('torre-a', ts[2]), multi), { almacen: c.almacen, env, ahoraMs: T0 + 3 * H })).status, 200);
    const lf = await leerFilas(c.almacen, 'torre-a', T0, T0 + 3 * H);
    assert.deepEqual(lf.filas.map((x) => x.ms), ts);
    // un múltiple VIEJO (guardado entero en la clave del último sello) + individuales encima: leerFilas deduplica por sello
    const c2 = carpeta();
    try {
      await c2.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', ts[2]))), multi);
      for (const t of ts.slice(0, 2)) await c2.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', t))), Buffer.from(escribirResumen('torre-a', [filaSana(t)])));
      assert.deepEqual((await leerFilas(c2.almacen, 'torre-a', T0, T0 + 3 * H)).filas.map((x) => x.ms), ts);
    } finally { c2.borrar(); }
  } finally { c.borrar(); }
});

// ───────── #37-5: el log del receptor ─────────
test('v2 #37-5 el log del receptor no imprime el pathname ni ids: sólo método, ruta normalizada y estado · control: una ruta conocida sale tal cual (con 8de6c4d salía url.pathname)', async () => {
  const { default: handler, rutaParaLog } = await import('../receptor-netlify.mjs');
  assert.equal(rutaParaLog('/torre/v1/torre-secreta-77'), '/torre/v1/<otra>');
  assert.equal(rutaParaLog('/torre/v1/pendientes/'), '/torre/v1/pendientes');
  const guardado = { ...process.env };
  Object.assign(process.env, { TORRES_R2_CUENTA: 'c', TORRES_R2_ACCESS_KEY_ID: 'k', TORRES_R2_SECRET_ACCESS_KEY: 's', TORRES_R2_DEPOSITO: 'd' });
  const log = [], orig = console.log;
  console.log = (...a) => log.push(a.join(' '));
  try {
    const res = await handler(new Request('https://ejemplo.invalid/torre/v1/torre-secreta-77/latido.json?x=torre-secreta-77', { method: 'GET' }));
    assert.equal(res.status, 401);
    await handler(new Request('https://ejemplo.invalid/torre/v1/pendientes?desde_resumen=201812010000', { method: 'GET', headers: { 'x-torre': 'torre-secreta-77' } }));
  } finally {
    console.log = orig;
    for (const k of Object.keys(process.env)) if (!(k in guardado)) delete process.env[k];
  }
  assert.equal(log.length, 2);
  assert.ok(log.every((l) => !l.includes('secreta')), log.join('\n'));
  assert.match(log[0], /^torre-receptor GET \/torre\/v1\/<otra> 401$/);
  assert.match(log[1], /^torre-receptor GET \/torre\/v1\/pendientes 401$/);
});

// ───────── #38-2: torre callada → nunca «sin urgencias» ─────────
test('v2 #38-2 con la torre CALLADA, las fallas físicas van a «no evaluadas» y el resumen nunca dice «sin urgencias» · control: una torre sana sí (con aa5ace1 decía «sin urgencias»)', () => {
  const filas = serieSana(2, T0);
  const ahora = filas[filas.length - 1].ms + 5 * H;          // 5 h sin archivo, batería y gabinete bien → comunicación
  const r = evaluarTorre({ filas, ahoraMs: ahora, base: BASE, latido: null });
  assert.deepEqual(r.fallas.map((f) => `${f.codigo}:${f.severidad}`), ['callada:comunicacion']);
  assert.ok(r.noEvaluadas.length > 20 && r.noEvaluadas.some((x) => x.codigo === 'bateria') && r.noEvaluadas.every((x) => /callada|comunicación/.test(x.motivo)));
  const txt = lineasResumen([{ torre: 'torre-a', ...r }]).join('\n');
  assert.doesNotMatch(txt, /sin urgencias/);
  assert.match(txt, /CALLADA \(comunicacion\) · \d+ SIN EVALUAR \(no se pudo mirar nada\)/);
  assert.match(txt, /NO EVALUADAS[^\n]*las \d+ \(torre callada/);
  // CONTROL: una torre con TODO evaluado (desde v3, «sin urgencias» sólo si no queda nada sin evaluar)
  assert.match(lineasResumen([{ torre: 'torre-a', fallas: [], evaluadas: [], noEvaluadas: [] }]).join('\n'), /torre-a: sin urgencias/);
});

// ───────── observación: sólo credenciales del generador ─────────
test('v2 OBS sólo se aceptan credenciales DEL GENERADOR (formato hnt1 + verificación) · control: la generada entra (con 8de6c4d bastaba una cadena «variada»)', async () => {
  const c = carpeta();
  try {
    const azar43 = crypto.randomBytes(32).toString('base64url');
    const bueno = armarToken(crypto.randomBytes(32));
    const otraVerif = bueno.slice(0, -1) + (bueno.endsWith('A') ? 'B' : 'A');
    for (const t of [azar43, 'Pq7vX2nLm9RzT4wK8bYc3HdF6jGs1QeAuZo5', `hnt1.${azar43}.AAAAAAAA`, otraVerif, 'hnt1.' + 'a'.repeat(43) + '.' + 'x'.repeat(8)]) {
      assert.equal(tokenFuerte(t), false, t);
      const env = { ...entorno(), [nombreVariable('torre-a')]: hex(t) };
      const b = Buffer.from(escribirResumen('torre-a', [filaSana(T0)]));
      const r = await manejar({ ...post('torre-a', nombreResumen('torre-a', T0), b), headers: { 'x-torre': 'torre-a', authorization: 'Bearer ' + t, 'x-sha256': sha256(b) } }, { almacen: c.almacen, env, ahoraMs: T0 });
      assert.equal(r.status, 401, t);
    }
    const t = generarToken();
    assert.match(t, /^hnt1\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{8}$/);
    assert.ok(tokenFuerte(t) && tokenFuerte(bueno));
    const env = { ...entorno(), [nombreVariable('torre-a')]: hex(t) };
    const b = Buffer.from(escribirResumen('torre-a', [filaSana(T0)]));
    assert.equal((await manejar({ ...post('torre-a', nombreResumen('torre-a', T0), b), headers: { 'x-torre': 'torre-a', authorization: 'Bearer ' + t, 'x-sha256': sha256(b) } }, { almacen: c.almacen, env, ahoraMs: T0 })).status, 201);
  } finally { c.borrar(); }
});
