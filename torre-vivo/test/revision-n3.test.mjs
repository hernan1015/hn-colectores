// Tests de la revisión n3 de Codex (NO ENTRA de #37 y los bloqueantes 2 y 4 de #38 que viven en torre-vivo).
// Cada test tiene su CONTROL NEGATIVO: con el código anterior a esta revisión, falla (anotado en cada uno).
// Correr: node --test torre-vivo/test/revision-n3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manejar, MAX_CRUDO } from '../lib/receptor.mjs';
import { escribirResumen, escribirCrudo, nombreResumen, nombreCrudo, sha256, leerNombre, claveDe, nombreOriginalSeguro, leerCrudo, COBERTURA_MIN } from '../lib/formato.mjs';
import { faltantes } from '../lib/inventario.mjs';
import { evaluarTorre, lineaDeBase } from '../lib/fallas.mjs';
import { externosDeTorres, lineasResumen } from '../lib/avisos.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { tokenFuerte, generarToken, nombreVariable } from '../lib/credenciales.mjs';
import { ronda, leerFilas } from '../robot-torres.mjs';
import { entorno, carpeta, cab, filaSana, serieSana, hex } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);             // 01/12/2018 00:00 ART
const resumen = (torre, finMs, extra) => Buffer.from(escribirResumen(torre, [filaSana(finMs, extra)]));
const post = (torre, nombre, buf, extraH = {}) => ({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre }, headers: cab(torre, { 'x-sha256': sha256(buf), ...extraH }), cuerpo: buf });
const get = (torre, query = {}) => ({ metodo: 'GET', ruta: '/torre/v1/pendientes', query, headers: cab(torre) });
/** Un crudo de `filas` muestras a `hz` (SEG = i/hz salvo que `seg` diga otra cosa; `fila(i)` puede tocar los valores). */
const crudo = (torre, ini, { filas = 36000, hz = 10, seg = (i) => i / hz, fila = null } = {}) => escribirCrudo(torre, ini, hz, Array.from({ length: filas }, (_, i) => {
  const v = [seg(i).toFixed(3), 1, 0, 0.01, 25, 16, 800, 0, 0, 96];
  return fila ? fila(v, i) : v;
}));

// ───────────────────────── #37 · bloqueante 1: path traversal ─────────────────────────
const CSV_SIMPLE = (hora) => Buffer.from(`hora,FC,LE,H,USTAR\n${hora},-4.2,130.5,70.1,0.31\n`);
const ATAQUES = ['../../../torre-b/latido.json', '..\\..\\..\\torre-b\\latido.json', '..%2F..%2F..%2Ftorre-b%2Flatido.json', '%2e%2e%2f%2e%2e%2ftorre-b%2flatido.json',
  '....//....//torre-b/latido.json', 'a/../../torre-b/latido.json', '/torres/torre-b/latido.json', 'C:\\torres\\torre-b\\latido.json', '..', 'tabla..dat', '.oculto',
  'nombre con espacio.dat', 'nul\u0000.dat', 'x'.repeat(101), '', 'ñandú.dat'];

test('#37-1 PATH TRAVERSAL: el nombre original se valida ANTES y nunca entra en una clave · control: un nombre sano entra (con el código viejo, `../../../torre-b/latido.json` pisaba el latido de la torre B)', async () => {
  const c = carpeta(); const env = entorno({ 'torre-a': { formato: 'csv-simple' } });
  try {
    // el latido de la torre B, que el ataque intentaba pisar
    await manejar({ metodo: 'POST', ruta: '/torre/v1/latido', headers: cab('torre-b', { 'x-hora-torre': String(T0) }), cuerpo: Buffer.from('{"v_bat":12.7}') }, { almacen: c.almacen, env, ahoraMs: T0 });
    const latidoB = await c.almacen.leer('torres/torre-b/latido.json');
    for (const [i, nombre] of ATAQUES.entries()) {
      const buf = CSV_SIMPLE(`2018-12-01 ${String(10 + (i % 10)).padStart(2, '0')}:00`);
      const res = await manejar(post('torre-a', nombre, buf), { almacen: c.almacen, env, ahoraMs: T0 + DIA });
      assert.equal(res.status, 400, `«${nombre}» tenía que rechazarse: ${JSON.stringify(res.cuerpo)}`);
      assert.equal(nombreOriginalSeguro(nombre), false, nombre);
    }
    assert.deepEqual(await c.almacen.leer('torres/torre-b/latido.json'), latidoB, 'el latido de la B quedó intacto');
    const todas = await c.almacen.listar('');
    assert.ok(todas.every((k) => k.startsWith('torres/torre-a/') || k === 'torres/torre-b/latido.json'), todas.join('\n'));
    assert.equal(todas.filter((k) => k.includes('/resumen/')).length, 0, 'ningún ataque dejó un resumen');
    // control: el nombre de datalogger sano entra, y la clave del original sólo lleva partes controladas (sello + sha)
    const ok = CSV_SIMPLE('2018-12-01 10:00');
    const res = await manejar(post('torre-a', 'TABLA_FLUX-001.dat', ok), { almacen: c.almacen, env, ahoraMs: T0 + DIA });
    assert.equal(res.status, 201, JSON.stringify(res.cuerpo));
    const orig = (await c.almacen.listar('torres/torre-a/original/')).filter((k) => k.endsWith('.orig'));
    assert.equal(orig.length, 1);
    assert.match(orig[0], /^torres\/torre-a\/original\/\d{4}-\d{2}-\d{2}\/\d{12}\.[0-9a-f]{12}\.orig$/);
    assert.ok(!orig[0].includes('TABLA'), 'el nombre original no entra en la clave');
    assert.ok(nombreOriginalSeguro('TABLA_FLUX-001.dat') && nombreOriginalSeguro('torre-a_crudo_201812010000.csv.gz') && nombreOriginalSeguro('x'.repeat(100)));
  } finally { c.borrar(); }
});

// ───────────────────────── #37 · bloqueante 2: crudo incompleto ─────────────────────────
test('#37-2 CRUDO INCOMPLETO: 40 muestras que declaran filas=40 entran como PARCIAL (202) y el inventario las cuenta como FALTANTE · control: la hora entera entra (201) y está presente (con el código viejo daba 201 y «presente»)', async () => {
  const c = carpeta(); const env = entorno({ 'torre-a': { alta: new Date(T0).toISOString() } });
  try {
    const ini = T0 + 10 * H, nc = nombreCrudo('torre-a', ini);
    const corto = crudo('torre-a', ini, { filas: 40, hz: 20 });
    const r1 = await manejar(post('torre-a', nc, corto), { almacen: c.almacen, env, ahoraMs: ini + 2 * H });
    assert.equal(r1.status, 202, JSON.stringify(r1.cuerpo));
    assert.equal(r1.cuerpo.parcial, true);
    assert.match(r1.cuerpo.motivo, /cubre el 0 %/);
    assert.equal(await c.almacen.leer(claveDe(leerNombre(nc))), null, 'no ocupa el lugar del crudo completo');
    const f = await faltantes(c.almacen, 'torre-a', { desdeMs: ini, ahoraMs: ini + H + 11 * 60e3 });
    assert.ok(f.faltan.includes(nc), 'el parcial sigue FALTANDO');
    assert.deepEqual(f.parciales, [nc]);
    const p = await manejar(get('torre-a'), { almacen: c.almacen, env, ahoraMs: ini + 2 * H });
    assert.ok(p.cuerpo.faltan.includes(nc) && p.cuerpo.parciales.includes(nc), JSON.stringify(p.cuerpo.parciales));
    // el mismo parcial otra vez: duplicado, no suma objetos
    assert.equal((await manejar(post('torre-a', nc, corto), { almacen: c.almacen, env, ahoraMs: ini + 2 * H })).cuerpo.duplicado, true);
    assert.equal((await c.almacen.listar('torres/torre-a/crudo-parcial/')).filter((k) => k.endsWith('.csv.gz')).length, 1);   // (v15: más su .sha)
    // control: llega el completo → 201 y deja de faltar
    const r2 = await manejar(post('torre-a', nc, crudo('torre-a', ini)), { almacen: c.almacen, env, ahoraMs: ini + 2 * H });
    assert.equal(r2.status, 201, JSON.stringify(r2.cuerpo));
    const f2 = await faltantes(c.almacen, 'torre-a', { desdeMs: ini, ahoraMs: ini + H + 11 * 60e3 });
    assert.ok(!f2.faltan.includes(nc) && !f2.parciales.length);
  } finally { c.borrar(); }
});

test('#37-2 COBERTURA real: tiempos apretados, hacia atrás, fuera de la hora o valores inválidos son PARCIAL; tolerancia documentada del 1 % · control: perder el 0,5 % está dentro', () => {
  const ini = T0, n = leerNombre(nombreCrudo('torre-a', ini));
  const caso = (op) => leerCrudo(crudo('torre-a', ini, op), n);
  assert.equal(COBERTURA_MIN, 0.99);
  // las 36 000 filas declaradas, pero todas en los primeros 36 s (SEG apretado): una ranura de 0,1 s cuenta una vez
  assert.equal(caso({ seg: (i) => i / 1000 }).parcial, true);
  // tiempos hacia atrás (la mitad)
  assert.equal(caso({ seg: (i) => (i % 2 ? (36000 - i) / 10 : i / 10) }).parcial, true);
  // tiempos fuera de la hora (todo corrido 1800 s)
  assert.equal(caso({ seg: (i) => 1800 + i / 10 }).parcial, true);
  // un 5 % de muestras con W = -9999 y otro 5 % con TS no numérico
  const r = caso({ fila: (v, i) => { if (i % 20 === 0) v[3] = -9999; if (i % 20 === 1) v[4] = 'NAN'; return v; } });
  assert.equal(r.parcial, true); assert.match(r.motivoParcial, /valores inválidos/);
  // hz distinto del declarado para la torre
  assert.equal(leerCrudo(crudo('torre-a', ini), n, { hz: 20 }).parcial, true);
  // se pierde el 2 % de las muestras (huecos): fuera de la tolerancia
  assert.equal(caso({ filas: 35280 }).parcial, true);
  // CONTROL: se pierde el 0,5 % (180 muestras al final): dentro de la tolerancia del 1 %
  const sano = caso({ filas: 35820 });
  assert.equal(sano.ok, true); assert.equal(sano.parcial, false, sano.motivoParcial);
  assert.equal(caso({}).parcial, false);
});

// ───────────────────────── #37 · bloqueante 3: falla abierta sin columnas ─────────────────────────
const BASE = lineaDeBase(serieSana(3, T0));
const evalua = (filas, abiertas = []) => { const ahora = filas[filas.length - 1].ms + 5 * 60e3; return evaluarTorre({ filas, ahoraMs: ahora, base: BASE, red: { co2Mediodia: 402 }, latido: { recibido: new Date(ahora).toISOString(), deriva_s: 0 }, abiertas }); };
const sinDiag = (desde) => (f, t) => { if (t > desde) { f.SIGNAL_IRGA = null; f.DIAG_IRGA_FRAC = null; f.DESCARTES_SONIC_FRAC = null; } };

test('#37-3 SIN COLUMNAS: si dejan de venir SIGNAL_IRGA, DIAG_IRGA_FRAC y DESCARTES_SONIC_FRAC, el analizador y el sónico ciegos quedan NO EVALUADOS (ni se cierran) y el resumen lo dice · control: con las columnas sanas, se cierran (con el código viejo se cerraban con «resuelto» falso)', () => {
  const filas = serieSana(6, T0, sinDiag(T0 + 6 * DIA - 3 * H));
  const r = evalua(filas, ['analizador-ciego', 'sonico-ciego']);
  for (const c of ['analizador-ciego', 'sonico-ciego']) {
    assert.ok(!r.evaluadas.includes(c), `${c} no puede figurar como evaluada`);
    assert.ok(r.noEvaluadas.some((x) => x.codigo === c && /faltan las columnas/.test(x.motivo)), JSON.stringify(r.noEvaluadas));
  }
  // en la máquina de incidentes: el analizador ciego avisado NO se cierra (no hay «resuelto» falso)
  const prev = { incidentes: { 'torre:torre-a:analizador-ciego': { clave: 'torre:torre-a:analizador-ciego', desde: 'x', severidad: 'urgente', primeraSeveridad: 'urgente', titulo: 't', avisado: 'x' } }, historial: [] };
  const v = vueltaIncidentes(prev, externosDeTorres([{ torre: 'torre-a', ...r }]), filas[filas.length - 1].ms);
  assert.ok(v.estado.incidentes['torre:torre-a:analizador-ciego'], 'sigue abierto');
  assert.ok(!v.mails.some((m) => m.tipo === 'resuelto'));
  const lineas = lineasResumen([{ torre: 'torre-a', ...r }]).join('\n');
  assert.match(lineas, /NO EVALUADAS[^\n]*analizador-ciego \(faltan las columnas SIGNAL_IRGA y DIAG_IRGA_FRAC\)/);
  // (v8) lo abierto que no se pudo mirar sigue abierto y el resumen lo dice: nunca «nada urgente» ni «sin urgencias»
  assert.match(lineas, /2 sigue\(n\) abierta\(s\): sin recuperación demostrada/);
  assert.doesNotMatch(lineas, /nada urgente|sin urgencias/);
  // CONTROL: las mismas horas con las columnas (sanas) → evaluadas, y el incidente se cierra con «resuelto»
  const sanas = serieSana(6, T0);
  const r2 = evalua(sanas, ['analizador-ciego']);
  assert.ok(r2.evaluadas.includes('analizador-ciego') && r2.evaluadas.includes('sonico-ciego'));
  assert.ok(!r2.noEvaluadas.some((x) => ['analizador-ciego', 'sonico-ciego'].includes(x.codigo)));   // (lo externo sin estación vecina sí queda)
  const v2 = vueltaIncidentes(prev, externosDeTorres([{ torre: 'torre-a', ...r2 }]), sanas[sanas.length - 1].ms);
  assert.ok(v2.mails.some((m) => m.tipo === 'resuelto'));
  assert.doesNotMatch(lineasResumen([{ torre: 'torre-a', ...r2 }]).join('\n'), /NO EVALUADAS[^\n]*(analizador|sonico)-ciego/);
});

test('#37-3 SIN COLUMNAS: una torre que nunca manda batería, gabinete, reloj ni carga no da esas fallas por sanas', () => {
  const filas = serieSana(6, T0, (f) => { f.V_BAT = null; f.I_CARGA = null; f.RH_GABINETE = null; f.T_GABINETE = null; f.DERIVA_RELOJ_S = null; });
  const ahora = filas[filas.length - 1].ms + 5 * 60e3;
  const r = evaluarTorre({ filas, ahoraMs: ahora, base: { ...BASE, cargaMax: 6 }, red: { co2Mediodia: 402 }, latido: null });
  for (const c of ['bateria', 'bateria-baja', 'carga-solar', 'gabinete-agua', 'gabinete-humedo', 'gabinete-calor', 'reloj', 'reloj-deriva']) {
    assert.ok(!r.evaluadas.includes(c), c);
    assert.ok(r.noEvaluadas.some((x) => x.codigo === c), c);
  }
  assert.deepEqual(r.fallas, [], 'tampoco inventa una falla (la carga solar sin columna no es «0 A»)');
});

// ───────────────────────── #37 · bloqueante 4: /pendientes sin ventana ni tope ciego ─────────────────────────
async function cargarResumenes(almacen, torre, desde, hasta, salvo = new Set()) {
  for (let t = desde + MEDIA; t <= hasta; t += MEDIA) if (!salvo.has(t)) await almacen.escribir(claveDe(leerNombre(nombreResumen(torre, t))), resumen(torre, t));
}

test('#37-4 PENDIENTES: un hueco de hace 49 h (y uno de hace 35 días) aparecen en el pedido POR DEFECTO, desde el alta · control: sin huecos, completo y vacío (con el código viejo, 48 h por defecto y 30 días de tope: no aparecían)', async () => {
  const c = carpeta();
  const ahora = T0 + 40 * DIA;
  const env = entorno({ 'torre-a': { crudo: false, alta: new Date(T0).toISOString() } });
  try {
    const h49 = ahora - 49 * H - (ahora % MEDIA), h35d = T0 + 5 * DIA;
    await cargarResumenes(c.almacen, 'torre-a', T0, ahora - 30 * 60e3, new Set([h49, h35d]));
    const p = await manejar(get('torre-a'), { almacen: c.almacen, env, ahoraMs: ahora });
    assert.equal(p.status, 200);
    assert.equal(p.cuerpo.completo, true, JSON.stringify(p.cuerpo.siguiente));
    assert.deepEqual(p.cuerpo.faltan.sort(), [nombreResumen('torre-a', h35d), nombreResumen('torre-a', h49)].sort());
    // el punto confirmado no pasa por encima del primer faltante: el segundo pedido los vuelve a dar
    const p2 = await manejar(get('torre-a'), { almacen: c.almacen, env, ahoraMs: ahora });
    assert.equal(p2.cuerpo.faltan.length, 2);
    // uno que la torre NO tiene se declara «sin dato»: deja de pedirse, y la cuenta del CAN (faltantes) lo saca también
    await manejar({ metodo: 'POST', ruta: '/torre/v1/sin-dato', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombres: [nombreResumen('torre-a', h35d)] })) }, { almacen: c.almacen, env, ahoraMs: ahora });
    const pSd = await manejar(get('torre-a'), { almacen: c.almacen, env, ahoraMs: ahora });
    assert.deepEqual(pSd.cuerpo.faltan, [nombreResumen('torre-a', h49)]); assert.equal(pSd.cuerpo.sin_dato >= 0, true);
    const fCan = await faltantes(c.almacen, 'torre-a', { desdeMs: T0, ahoraMs: ahora, crudo: false });
    assert.deepEqual(fCan.faltan, [nombreResumen('torre-a', h49)]); assert.equal(fCan.sinDato, 1);
    // CONTROL: llegan los dos → completo y vacío; el punto avanza hasta el final
    assert.equal((await manejar(post('torre-a', nombreResumen('torre-a', h49), resumen('torre-a', h49)), { almacen: c.almacen, env, ahoraMs: ahora })).status, 201);
    const p3 = await manejar(get('torre-a'), { almacen: c.almacen, env, ahoraMs: ahora });
    assert.equal(p3.cuerpo.completo, true); assert.deepEqual(p3.cuerpo.faltan, []);
    const punto = JSON.parse((await c.almacen.leer('torres/torre-a/inventario/resumen.json')).toString());
    assert.ok(punto.hastaMs >= ahora - 40 * 60e3, 'el punto confirmado llegó al final');
  } finally { c.borrar(); }
});

test('#37-4 PENDIENTES con TOPE operativo: dice «hay más» y NUNCA `faltan: []` si no miró todo; paginado por `siguiente` y por `limite` hasta encontrar el hueco', async () => {
  const c = carpeta();
  const ahora = T0 + 5 * DIA;
  const env = { ...entorno({ 'torre-a': { crudo: false, alta: new Date(T0).toISOString() } }), TORRES_PENDIENTES_DIAS_MAX: '1' };
  try {
    const hueco = T0 + 4 * DIA + 5 * H;
    await cargarResumenes(c.almacen, 'torre-a', T0, ahora - 30 * 60e3, new Set([hueco]));
    const p1 = await manejar(get('torre-a'), { almacen: c.almacen, env, ahoraMs: ahora });
    assert.equal(p1.cuerpo.completo, false); assert.equal(p1.cuerpo.hay_mas, true);
    assert.equal(p1.cuerpo.faltan, null, 'no miró todo: no puede decir «no falta nada»');
    assert.ok(p1.cuerpo.siguiente.resumen);
    // siguiendo `siguiente` se llega al hueco
    let q = { desde_resumen: p1.cuerpo.siguiente.resumen }, hallados = [], vueltas = 0, ult;
    do { ult = await manejar(get('torre-a', q), { almacen: c.almacen, env, ahoraMs: ahora }); hallados.push(...(ult.cuerpo.faltan || [])); q = { desde_resumen: ult.cuerpo.siguiente.resumen }; } while (ult.cuerpo.hay_mas && ++vueltas < 20);
    assert.deepEqual(hallados, [nombreResumen('torre-a', hueco)]);
    assert.equal(ult.cuerpo.completo, true);
    // `limite`: 5 huecos de a 2 por página
    const c2 = carpeta(); const env2 = entorno({ 'torre-a': { crudo: false, alta: new Date(T0).toISOString() } });
    try {
      const huecos = [1, 2, 3, 4, 5].map((k) => T0 + k * 2 * H);
      await cargarResumenes(c2.almacen, 'torre-a', T0, T0 + DIA, new Set(huecos));
      const pags = []; let qq = { limite: '2' }, r;
      do { r = await manejar(get('torre-a', qq), { almacen: c2.almacen, env: env2, ahoraMs: T0 + DIA + 20 * 60e3 }); pags.push(r.cuerpo.faltan); qq = { limite: '2', desde_resumen: r.cuerpo.siguiente.resumen }; } while (r.cuerpo.hay_mas && pags.length < 10);
      assert.deepEqual(pags.map((x) => x.length), [2, 2, 1]);
      assert.deepEqual(pags.flat(), huecos.map((t) => nombreResumen('torre-a', t)));
    } finally { c2.borrar(); }
  } finally { c.borrar(); }
});

// ───────────────────────── #37 · observaciones baratas ─────────────────────────
test('OBS · /confirmar verifica el tamaño REAL de lo subido (la URL firmada no lo ata) · control: el de tamaño normal entra', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const ini = T0, nc = nombreCrudo('torre-a', ini), cr = crudo('torre-a', ini);
    // (v12) el tamaño real se mide con HEAD (almacen.tamano), sin leer el cuerpo; el control pasa por /subida (lo declarado)
    const gordo = { ...c.almacen, tamano: async (k) => (k.includes('/entrada/') ? MAX_CRUDO + 1 : c.almacen.tamano(k)), leer: async (k) => { assert.ok(!k.includes('/entrada/'), 'leyó el cuerpo antes de medir'); return c.almacen.leer(k); }, borrar: async () => {} };
    const r = await manejar({ metodo: 'POST', ruta: '/torre/v1/confirmar', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombre: nc, sha256: sha256(cr) })) }, { almacen: gordo, env, ahoraMs: ini + 2 * H });
    assert.equal(r.status, 413);
    const sub = await manejar({ metodo: 'POST', ruta: '/torre/v1/subida', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombre: nc, sha256: sha256(cr), bytes: cr.length })) }, { almacen: c.almacen, env, ahoraMs: ini + 2 * H });
    await c.almacen.subirFirmado(sub.cuerpo.url, cr, ini + 2 * H);
    const ok = await manejar({ metodo: 'POST', ruta: '/torre/v1/confirmar', headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify({ nombre: nc, sha256: sha256(cr) })) }, { almacen: c.almacen, env, ahoraMs: ini + 2 * H });
    assert.equal(ok.status, 201);
  } finally { c.borrar(); }
});

test('OBS · credencial con entropía mínima: el receptor rechaza un token débil aunque su sha esté cargado · control: el generado entra', async () => {
  const c = carpeta();
  try {
    for (const debil of ['token-de-prueba-a-0123456789', 'a'.repeat(48), 'abababababababababababababababab12', 'abcdefghijklmnopqrstuvwxyz012345']) {
      assert.equal(tokenFuerte(debil), false, debil);
      const env = { ...entorno(), [nombreVariable('torre-a')]: hex(debil) };
      const b = resumen('torre-a', T0);
      const r = await manejar({ ...post('torre-a', nombreResumen('torre-a', T0), b), headers: { 'x-torre': 'torre-a', authorization: 'Bearer ' + debil, 'x-sha256': sha256(b) } }, { almacen: c.almacen, env, ahoraMs: T0 });
      assert.equal(r.status, 401, debil);
    }
    const t = generarToken();
    assert.ok(t.length >= 43 && tokenFuerte(t));
    const env = { ...entorno(), [nombreVariable('torre-a')]: hex(t) };
    const b = resumen('torre-a', T0);
    const r = await manejar({ ...post('torre-a', nombreResumen('torre-a', T0), b), headers: { 'x-torre': 'torre-a', authorization: 'Bearer ' + t, 'x-sha256': sha256(b) } }, { almacen: c.almacen, env, ahoraMs: T0 });
    assert.equal(r.status, 201);
  } finally { c.borrar(); }
});

test('OBS · dos subidas CONCURRENTES del mismo archivo: una escribe (201), la otra es duplicado (200), ningún conflicto · y del mismo nombre con otro contenido: una gana, la otra queda aparte (409)', async () => {
  const c = carpeta(); const env = entorno();
  try {
    const n = nombreResumen('torre-a', T0), b = resumen('torre-a', T0);
    const rs = await Promise.all([1, 2, 3, 4].map(() => manejar(post('torre-a', n, b), { almacen: c.almacen, env, ahoraMs: T0 })));
    assert.deepEqual(rs.map((x) => x.status).sort(), [200, 200, 200, 201]);
    assert.equal((await c.almacen.listar('torres/torre-a/resumen/')).length, 1);
    assert.equal((await c.almacen.listar('torres/torre-a/conflictos/')).length, 0);
    const n2 = nombreResumen('torre-a', T0 + MEDIA), x = resumen('torre-a', T0 + MEDIA), y = resumen('torre-a', T0 + MEDIA, { FC: -9 });
    const [rx, ry] = await Promise.all([manejar(post('torre-a', n2, x), { almacen: c.almacen, env, ahoraMs: T0 + H }), manejar(post('torre-a', n2, y), { almacen: c.almacen, env, ahoraMs: T0 + H })]);
    assert.deepEqual([rx.status, ry.status].sort(), [201, 409]);
    assert.equal((await c.almacen.listar('torres/torre-a/conflictos/')).length, 1);
  } finally { c.borrar(); }
});

// ───────────────────────── #38 · bloqueantes 2 y 4 (viven en la ronda de torre-vivo) ─────────────────────────
const envRonda = () => entorno({ 'torre-a': { alta: new Date(T0).toISOString() } });
async function cargarSerie(almacen, filas) { for (const f of filas) await almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', f.ms))), Buffer.from(escribirResumen('torre-a', [f]))); }

test('#38-2 «la torre habló» sólo con mediciones VÁLIDAS: objetos recientes ilegibles o sin mediciones no tapan una torre callada · control: con archivos válidos no está callada (con el código viejo, el nombre del objeto ilegible bastaba)', async () => {
  const c = carpeta();
  try {
    const filas = serieSana(1, T0);
    await cargarSerie(c.almacen, filas);
    const ult = filas[filas.length - 1].ms;
    // 3 h de objetos presentes pero ilegibles (basura) o legibles con TODO en -9999
    for (let t = ult + MEDIA, i = 0; t <= ult + 3 * H; t += MEDIA, i++) {
      const k = claveDe(leerNombre(nombreResumen('torre-a', t)));
      await c.almacen.escribir(k, i % 2 ? Buffer.from('basura\x00\x01') : Buffer.from(escribirResumen('torre-a', [{ TIMESTAMP_START: nombreResumen('torre-a', t - MEDIA).slice(16, 28), TIMESTAMP_END: nombreResumen('torre-a', t).slice(16, 28) }])));
    }
    const ahora = ult + 3 * H + 5 * 60e3;
    const lf = await leerFilas(c.almacen, 'torre-a', ahora - 6 * DIA, ahora);
    assert.equal(lf.ultimoMs, ult, 'el último dato VÁLIDO es el de hace 3 h');
    assert.equal(lf.ilegibles, 6);
    const r = await ronda({ almacen: c.almacen, env: envRonda(), ahoraMs: ahora, torres: ['torre-a'] });
    assert.ok(r.resultados[0].fallas.some((f) => f.codigo === 'callada'), JSON.stringify(r.resultados[0].fallas.map((f) => f.codigo)));
    assert.match(r.lineas.join('\n'), /6 archivo\(s\) ilegible\(s\) o sin mediciones/);
    // CONTROL: las mismas 3 h con archivos válidos → no está callada
    const c2 = carpeta();
    try {
      await cargarSerie(c2.almacen, serieSana(1.125, T0));
      const r2 = await ronda({ almacen: c2.almacen, env: envRonda(), ahoraMs: ahora, torres: ['torre-a'] });
      assert.ok(!r2.resultados[0].fallas.some((f) => f.codigo === 'callada'));
    } finally { c2.borrar(); }
  } finally { c.borrar(); }
});

test('#38-4 «datos buenos AYER» sólo si el día es ayer: si ayer está incompleto se rotula la fecha real · control: con ayer completo dice «ayer» (con el código viejo, el día más viejo salía como «ayer»)', async () => {
  const c = carpeta();
  try {
    // completos el 01/12 y el 02/12 (hora local); el 03/12 sólo hasta las 06:00; «ahora» = 04/12 10:00
    await cargarSerie(c.almacen, [...serieSana(2, T0), ...serieSana(0.25, T0 + 2 * DIA)]);
    const r = await ronda({ almacen: c.almacen, env: envRonda(), ahoraMs: T0 + 3 * DIA + 10 * H, torres: ['torre-a'] });
    const txt = r.lineas.join('\n');
    assert.doesNotMatch(txt, /datos buenos ayer/);
    assert.match(txt, /ayer: sin datos completos \(último día completo 2018-12-02: FC/);
    // sin ningún día completo: «ayer: sin datos»
    const c3 = carpeta();
    try {
      await cargarSerie(c3.almacen, serieSana(0.5, T0));
      const r3 = await ronda({ almacen: c3.almacen, env: envRonda(), ahoraMs: T0 + 2 * DIA, torres: ['torre-a'] });
      assert.match(r3.lineas.join('\n'), /ayer: sin datos/);
    } finally { c3.borrar(); }
    // CONTROL: con el 03/12 completo, «datos buenos ayer»
    const c2 = carpeta();
    try {
      await cargarSerie(c2.almacen, serieSana(3, T0));
      const r2 = await ronda({ almacen: c2.almacen, env: envRonda(), ahoraMs: T0 + 3 * DIA + 10 * H, torres: ['torre-a'] });
      assert.match(r2.lineas.join('\n'), /datos buenos ayer: FC \d/);
    } finally { c2.borrar(); }
  } finally { c.borrar(); }
});
