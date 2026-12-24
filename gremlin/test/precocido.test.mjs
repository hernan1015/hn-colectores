// [r77] Tests del colector de teselas PRECOCIDAS (lib/precocido.mjs). Sin red: SLIDER de mentira y almacén en carpeta temporal.
// GREMLIN_LIB apunta a la copia mutada de lib/ cuando corre el control negativo (test/control-precocido.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ALM, sliderFalso, carpetaTemporal, sinEspera, callado, tiemposHasta } from './falsos.mjs';

const LIB = process.env.GREMLIN_LIB || new URL('../lib/', import.meta.url).href;
const P = await import(LIB + 'precocido.mjs');
const SS = await import(LIB + 'satelite-slider.copia.mjs');
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = path.resolve(AQUI, '..', '..');

const AHORA = Date.parse('2026-11-18T22:50:00Z');
const T = tiemposHasta(Date.parse('2026-11-18T22:30:00Z'), 6);   // 21:40 … 22:30 (segundos 00: sirven para los 3 productos en el falso)
const correr = (o) => P.correr({ ahoraMs: AHORA, llave: 'si', pausaMs: 0, esperar: sinEspera, log: callado, productos: ['gremlin'], ...o });
const pngs = (dir) => { const out = []; const r = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) r(p); else if (p.endsWith('.png')) out.push(path.relative(dir, p).split(path.sep).join('/')); } }; r(dir); return out.sort(); };
const leerIndice = (dir, prod) => JSON.parse(fs.readFileSync(path.join(dir, 'slider', prod, 'indice.json'), 'utf8'));
const porTiempo = P.teselasDe('gremlin', 3).length + P.teselasDe('gremlin', 4).length + P.teselasDe('gremlin', 5).length;
// [r2 · T2] lo que se BORRA es la geometría entera (106: también las z5 de afuera de la caja que escribió la versión anterior)
const porTiempoEntero = [3, 4, 5].reduce((a, z) => a + P.teselasDe('gremlin', z, { caja: false }).length, 0);
// [r2 · T2] las nativas de GREMLIN por tiempo: zs 0 (1), zs 1 (4) y zs 2 (las de la caja de z5)
const natPorTiempo = P.planTiempo('gremlin', T.at(-1)).nativas.size;
// [r2 · T3] la medición de un tiempo con las nativas opacas del SLIDER falso: ninguna transparente
const TR_OPACO = { 3: [9, 0, 0, 0], 4: [25, 0, 0, 0], 5: [35, 0, 0, 0] };

test('la copia de la lib del relevo es textual (sha256 de hn-agro netlify/functions/lib/satelite-slider.mjs @ af3412df)', () => {
  const b = fs.readFileSync(new URL('satelite-slider.copia.mjs', LIB));
  assert.equal(crypto.createHash('sha256').update(b).digest('hex'), '8ee5d250cbe1652289d259aafa9d69cd78b6895649cf42396600c8cdf98ca593');
});

test('la geometría [r2 · T2]: z3 y z4 del recorte entero, z5 sólo en la caja de la Argentina: 69 teselas por tiempo y producto (9 + 25 + 35)', () => {
  assert.deepEqual([3, 4, 5].map((z) => P.teselasDe('geocolor', z).length), [9, 25, 35]);
  assert.deepEqual([3, 4, 5].map((z) => P.teselasDe('geocolor', z, { caja: false }).length), [9, 25, 72]);
  assert.equal(porTiempo, 69); assert.equal(porTiempoEntero, 106); assert.equal(natPorTiempo, 1 + 4 + 6);
  assert.equal(P.Z_MIN, 3); assert.equal(P.Z_MAX, 5);
  assert.equal(P.claveTesela('geocolor', '20261118223021', 5, 10, 18), 'slider/geocolor/20261118223021/5/10/18.png');
  assert.equal(P.claveIndice('band_02'), 'slider/band_02/indice.json');
});

test('llave apagada: ni un pedido ni una lectura', async () => {
  for (const llave of [undefined, '', 'no', 'SI', 'true']) {
    const s = sliderFalso({ tiempos: T }); let lecturas = 0;
    const alm = { leer: async () => { lecturas++; return null; }, escribir: async () => { throw new Error('no'); }, borrar: async () => {} };
    const r = await correr({ almacen: alm, fetchFn: s.fetchFn, llave });
    assert.equal(r.estado, 'apagado'); assert.equal(s.pedidos.length, 0); assert.equal(lecturas, 0);
  }
});

test('seco: sólo latest_times, nada escrito', async () => {
  const dir = carpetaTemporal(), s = sliderFalso({ tiempos: T });
  const r = await correr({ almacen: ALM.almacenCarpeta(dir), fetchFn: s.fetchFn, modo: 'seco', productos: ['gremlin', 'geocolor'] });
  assert.equal(r.estado, 'seco'); assert.equal(s.teselasPedidas().length, 0); assert.equal(s.pedidos.length, 2);
  assert.equal(r.pendientes, 12); assert.equal(pngs(dir).length, 0);
});

test('real: las teselas en slider/{producto}/{tiempo}/{z}/{x}/{y}.png, PNG válidos de 256, iguales a los del relevo, y el índice', async () => {
  const dir = carpetaTemporal(), s = sliderFalso({ tiempos: T.slice(-1) });
  const r = await correr({ almacen: ALM.almacenCarpeta(dir), fetchFn: s.fetchFn });
  const t = T.at(-1);
  assert.equal(r.completos, 1); assert.equal(r.teselas, porTiempo);
  const l = pngs(dir); assert.equal(l.length, porTiempo);
  assert.ok(l.every((k) => new RegExp('^slider/gremlin/' + t + '/[345]/\\d+/\\d+\\.png$').test(k)));
  const b = fs.readFileSync(path.join(dir, 'slider/gremlin', t, '5/10/18.png'));
  assert.equal(SS.motivoPngMalo(b), null); const img = SS.decodificarPng(b); assert.equal(img.w, 256); assert.equal(img.h, 256);
  const delColector = s.pedidos.slice();
  // la misma tesela, con la cuenta del relevo
  const { zs, lista } = SS.nativasDe('gremlin', 5, 10, 18), m = new Map();
  for (const q of lista) { const resp = await s.fetchFn('https://slider.cira.colostate.edu/' + SS.rutaNativa('gremlin', t, zs, q.f, q.c)); m.set(q.f + '_' + q.c, SS.decodificarPng(Buffer.from(await resp.arrayBuffer()))); }
  const cruda = Buffer.from(SS.codificarPng(256, 256, SS.reproyectar('gremlin', t, 5, 10, 18, m).rgba));
  assert.ok(P.conEtiqueta(cruda, 'gremlin/' + t + '/5/10/18').equals(b), 'los píxeles del relevo, con la etiqueta de su hora');
  assert.ok(b.includes(Buffer.from('tEXthn-slider\0gremlin/' + t + '/5/10/18', 'latin1')), 'la etiqueta: producto/tiempo/z/x/y');
  const ind = leerIndice(dir, 'gremlin');
  assert.equal(ind.v, 1); assert.equal(ind.z_min, 3); assert.equal(ind.z_max, 5); assert.equal(ind.ruta, 'slider/gremlin/{tiempo}/{z}/{x}/{y}.png');
  assert.equal(ind.cita, 'GREMLIN (CIRA) · GOES-19 · NOAA · imágenes CIRA/RAMMB SLIDER');
  assert.deepEqual(ind.tiempos[t], { estado: 'completo', n: porTiempo, faltan: 0, intentos: 1, z: [3, 5], tr: TR_OPACO });
  // UA en todos, y sólo las nativas que hacen falta (zs 0, 1 y 2)
  assert.ok(delColector.every((p) => p.ua === 'hn-colector/1.0'));
  const nat = delColector.filter((p) => p.url.endsWith('.png'));
  assert.equal(nat.length, natPorTiempo);
  assert.ok(nat.every((p) => /\/0[012]\/\d{3}_\d{3}\.png$/.test(p.url)));
});

test('el orden: cada vez que se escribe el índice, las teselas de cada tiempo que nombra ya están', async () => {
  const dir = carpetaTemporal(), base = ALM.almacenCarpeta(dir), malos = [];
  const alm = { ...base, escribir: async (k, b, o) => {
    if (k.endsWith('indice.json')) { const j = JSON.parse(b); for (const [t, q] of Object.entries(j.tiempos || {})) { const hay = pngs(dir).filter((x) => x.includes('/' + t + '/')).length; if (hay < (q.n || 0)) malos.push(t + ': ' + hay + ' de ' + q.n); } }
    return base.escribir(k, b, o);
  } };
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn });
  assert.deepEqual(malos, []);
});

test('idempotente: la segunda corrida no pide nativas ni escribe', async () => {
  const dir = carpetaTemporal(), s = sliderFalso({ tiempos: T.slice(-1) }), alm = ALM.almacenCarpeta(dir);
  await correr({ almacen: alm, fetchFn: s.fetchFn });
  const n0 = s.teselasPedidas().length;
  const r = await correr({ almacen: alm, fetchFn: s.fetchFn });
  assert.equal(s.teselasPedidas().length, n0); assert.equal(r.guardados, 0); assert.equal(r.pendientes, 0);
});

test('del más nuevo al más viejo, intercalando productos, y el tope de pedidos', async () => {
  const dir = carpetaTemporal(), s = sliderFalso({ tiempos: T });
  const tope = 2 + natPorTiempo * 2 + 5;   // entran los dos más nuevos (uno por producto), no un tercero
  const r = await correr({ almacen: ALM.almacenCarpeta(dir), fetchFn: s.fetchFn, productos: ['gremlin', 'geocolor'], tope });
  assert.ok(r.pedidos <= tope);
  assert.equal(r.guardados, 2);
  assert.ok(leerIndice(dir, 'gremlin').tiempos[T.at(-1)]); assert.ok(leerIndice(dir, 'geocolor').tiempos[T.at(-1)]);
  assert.equal(Object.keys(leerIndice(dir, 'gremlin').tiempos).length, 1);
  assert.equal(P.acotarTope('5'), P.TOPE_MIN); assert.equal(P.acotarTope('9999'), P.TOPE_MAX); assert.equal(P.acotarTope('x'), P.TOPE_DEFECTO);
});

test('una nativa que falta: sus teselas NO se escriben, el tiempo queda incompleto y la corrida siguiente lo completa', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir); let romper = true;
  const s = sliderFalso({ tiempos: T.slice(-1), tesela: (t, f, c, n) => (romper && f === 2 && c === 1 ? { status: 404 } : null) });
  const r = await correr({ almacen: alm, fetchFn: s.fetchFn });
  assert.equal(r.incompletos, 1); assert.ok(r.teselas_faltantes > 0); assert.equal(r.nativas_malas, 1);
  const q = leerIndice(dir, 'gremlin').tiempos[T.at(-1)];
  assert.equal(q.estado, 'incompleto'); assert.equal(q.faltan, r.teselas_faltantes); assert.equal(q.n + q.faltan, porTiempo);
  assert.equal(pngs(dir).length, porTiempo - r.teselas_faltantes);
  romper = false;
  const r2 = await correr({ almacen: alm, fetchFn: s.fetchFn });
  assert.equal(r2.completos, 1); assert.equal(pngs(dir).length, porTiempo);
  assert.equal(leerIndice(dir, 'gremlin').tiempos[T.at(-1)].intentos, 2);
});

test('una nativa que no es un PNG válido cuenta como faltante (nunca se reproyecta basura)', async () => {
  const dir = carpetaTemporal();
  const s = sliderFalso({ tiempos: T.slice(-1), tesela: (t, f, c) => (f === 0 ? { cuerpo: '<html>hola</html>', status: 200, tipo: 'text/html' } : null) });
  const r = await correr({ almacen: ALM.almacenCarpeta(dir), fetchFn: s.fetchFn });
  assert.equal(r.incompletos, 1); assert.ok(r.nativas_malas >= 1);
  assert.ok(!pngs(dir).some((k) => /\/3\/\d+\/\d+\.png$/.test(k)));   // el z3 usa la nativa de zs 0
});

test('los intentos tienen tope (4) y fuera de la retención no se pide nada', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir);
  const s = sliderFalso({ tiempos: T.slice(-1), tesela: (t, f) => (f === 0 ? { status: 404 } : null) });
  for (let i = 0; i < 5; i++) await correr({ almacen: alm, fetchFn: s.fetchFn });
  assert.equal(leerIndice(dir, 'gremlin').tiempos[T.at(-1)].intentos, 4);
  /* la retención se mide contra SLIDER: con el más nuevo a las 22:30, lo de 8 h antes queda afuera */
  const viejo = sliderFalso({ tiempos: [...tiemposHasta(AHORA - 8 * 3600e3, 3), T.at(-1)] });
  const r = await correr({ almacen: ALM.almacenCarpeta(carpetaTemporal()), fetchFn: viejo.fetchFn });
  assert.equal(r.pendientes, 1); assert.equal(viejo.teselasPedidas().length, natPorTiempo);
});

test('un 429 corta la corrida', async () => {
  const s = sliderFalso({ tiempos: T.slice(-2), tesela: () => ({ status: 429 }) });
  const r = await correr({ almacen: ALM.almacenCarpeta(carpetaTemporal()), fetchFn: s.fetchFn });
  assert.equal(r.estado, 'cortada'); assert.equal(s.teselasPedidas().length, 1);
});

/* [Codex n3-r77-colector · 1] EL BORRADO DIFERIDO: lo vencido sale del índice en una corrida y sus teselas se borran en una POSTERIOR */
const nuevoSlider = (hhmm) => sliderFalso({ tiempos: [tiemposHasta(Date.parse('2026-11-19T' + hhmm + ':00Z'), 1)[0]], tesela: () => ({ status: 404 }) });
test('la retención DIFERIDA: sale del índice en una corrida, se borra recién en la siguiente (a 10 min), y todo', async () => {
  const dir = carpetaTemporal(), base = ALM.almacenCarpeta(dir), orden = [];
  const alm = { ...base, escribir: async (k, b, o) => { if (k.endsWith('indice.json')) orden.push(['indice', JSON.parse(b)]); return base.escribir(k, b, o); }, borrar: async (k) => { orden.push(['borrar', k]); return base.borrar(k); } };
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, retencionH: 6 });
  assert.equal(pngs(dir).length, 2 * porTiempo);
  // 05:05: SLIDER va por las 04:40 (vencen los dos: 6 h antes de las 04:40 son las 22:40). Salen del índice; NO se borra nada todavía
  orden.length = 0;
  const r1 = await correr({ almacen: alm, fetchFn: nuevoSlider('04:40').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T05:05:00Z') });
  assert.equal(r1.sacados, 2); assert.equal(r1.borrados, 0);
  assert.equal(orden.filter((x) => x[0] === 'borrar').length, 0);
  const ind = leerIndice(dir, 'gremlin');
  assert.ok(!ind.tiempos[T.at(-1)] && !ind.tiempos[T.at(-2)]);
  assert.deepEqual(ind.borrar.map((x) => x.t).sort(), T.slice(-2).sort());
  assert.ok(ind.borrar.every((x) => x.salio === Date.parse('2026-11-19T05:05:00Z')));
  assert.equal(pngs(dir).length, 2 * porTiempo, 'las teselas siguen: un índice viejo en caché todavía puede nombrarlas');
  // 2 min después: tampoco (todavía no pasó la espera)
  const r2 = await correr({ almacen: alm, fetchFn: nuevoSlider('04:40').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T05:07:00Z') });
  assert.equal(r2.borrados, 0);
  // la corrida siguiente (10 min): ahora sí, todo
  const r3 = await correr({ almacen: alm, fetchFn: nuevoSlider('04:50').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T05:15:00Z') });
  assert.equal(r3.borrados, 2 * porTiempoEntero);   // [r2 · T2] se borra la geometría entera (un DELETE de una clave que no está es gratis)
  assert.equal(pngs(dir).filter((k) => k.includes(T.at(-1)) || k.includes(T.at(-2))).length, 0);
  assert.deepEqual(leerIndice(dir, 'gremlin').borrar, []);
});

test('[Codex · 2] contra SLIDER: con el reloj 12 h adelantado (o 2 h atrasado) no se saca ni se borra nada', async () => {
  for (const desfase of [12 * 3600e3, -2 * 3600e3]) {
    const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir);
    await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, retencionH: 6 });
    const r = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, retencionH: 6, ahoraMs: AHORA + desfase });
    assert.equal(r.sacados, 0); assert.equal(r.borrados, 0);
    assert.equal(pngs(dir).length, 2 * porTiempo);
    assert.ok(leerIndice(dir, 'gremlin').tiempos[T.at(-1)]);
  }
});

test('[Codex · 2] el reloj saltado 12 h NO se saltea la espera del borrado diferido (con ±1 h contra SLIDER no se borra)', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir);
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, retencionH: 6 });
  await correr({ almacen: alm, fetchFn: nuevoSlider('04:40').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T05:05:00Z') });
  assert.equal(leerIndice(dir, 'gremlin').borrar.length, 2);
  // 2 min después de verdad, pero el reloj dice 12 h más: no se borra (el índice viejo puede seguir en caché)
  const r = await correr({ almacen: alm, fetchFn: nuevoSlider('04:40').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T17:07:00Z') });
  assert.equal(r.borrados, 0); assert.equal(pngs(dir).length, 2 * porTiempo);
});

test('[Codex · 2] la retención se mide contra SLIDER, no contra el reloj: con el reloj 55 min adelante, lo de hace 5 h 45 min se queda', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir), viejo = tiemposHasta(Date.parse('2026-11-18T16:45:00Z'), 1)[0];
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: [viejo, T.at(-1)] }).fetchFn, retencionH: 6 });
  assert.ok(leerIndice(dir, 'gremlin').tiempos[viejo]);
  const r = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: [viejo, T.at(-1)] }).fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-18T23:25:00Z') });
  assert.equal(r.sacados, 0); assert.ok(leerIndice(dir, 'gremlin').tiempos[viejo]);
});

test('[Codex · 1 y 2] el índice estricto: tiempos y borrar disjuntos, borrar con forma; si no valida, no se borra nada', () => {
  const ok = { v: 1, producto: 'gremlin', tiempos: { [T[0]]: { estado: 'completo' } }, borrar: [{ t: T[1], salio: 1 }] };
  assert.equal(P.indiceDe(ok, 'gremlin').roto, false);
  const malos = [
    { ...ok, borrar: [{ t: T[0], salio: 1 }] },                           // el mismo tiempo en los dos
    { ...ok, borrar: [T[1]] },                                             // sin la hora de salida
    { ...ok, borrar: [{ t: '../../otra', salio: 1 }] },                    // sin forma de tiempo
    { ...ok, borrar: [{ t: T[1], salio: 1 }, { t: T[1], salio: 2 }] },     // repetido
    { ...ok, borrar: [{ t: T[1], salio: 'ayer' }] },
    { ...ok, tiempos: { malo: {} } },
    { ...ok, borrar: {} },
    { ...ok, producto: 'geocolor' },
  ];
  for (const m of malos) assert.equal(P.indiceDe(m, 'gremlin').roto, true, JSON.stringify(m));
});

test('[Codex · 2] con un índice que no valida (o una entrada de borrar no vencida según SLIDER) no se borra nada', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir);
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, retencionH: 6 });
  // a) el índice dice «borrar» un tiempo que también está en «tiempos»: no valida
  const ind = leerIndice(dir, 'gremlin');
  fs.writeFileSync(path.join(dir, 'slider/gremlin/indice.json'), JSON.stringify({ ...ind, borrar: [{ t: T.at(-1), salio: 0 }] }));
  const r = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, retencionH: 6, ahoraMs: AHORA + 600e3 });
  assert.equal(r.borrados, 0); assert.equal(pngs(dir).length, 2 * porTiempo);
  // b) un «borrar» con forma, fuera de «tiempos», pero NO vencido según SLIDER: no se borra
  const { [T.at(-2)]: _q, ...resto } = ind.tiempos;
  fs.writeFileSync(path.join(dir, 'slider/gremlin/indice.json'), JSON.stringify({ ...ind, tiempos: resto, borrar: [{ t: T.at(-2), salio: 0 }] }));
  const r2 = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-1), tesela: () => ({ status: 404 }) }).fetchFn, retencionH: 6, ahoraMs: AHORA + 600e3 });
  assert.equal(r2.borrados, 0); assert.equal(pngs(dir).filter((k) => k.includes(T.at(-2))).length, porTiempo);
});

test('retención 12 h: a las 6 h y 15 min no se borra nada; con el reloj adelantado, tampoco', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir);
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, retencionH: 12 });
  const s2 = sliderFalso({ tiempos: [tiemposHasta(Date.parse('2026-11-19T04:40:00Z'), 1)[0]], tesela: () => ({ status: 404 }) });
  const r = await correr({ almacen: alm, fetchFn: s2.fetchFn, retencionH: 12, ahoraMs: AHORA + 6.25 * 3600e3 });
  assert.equal(r.sacados, 0); assert.equal(pngs(dir).length, porTiempo);
  const s3 = sliderFalso({ tiempos: T.slice(-1) });
  const r3 = await correr({ almacen: alm, fetchFn: s3.fetchFn, retencionH: 6, ahoraMs: AHORA + 3 * 86400e3 });
  assert.equal(r3.sacados, 0); assert.equal(pngs(dir).length, porTiempo);
  assert.equal(P.acotarRetencion('12'), 12); assert.equal(P.acotarRetencion('100'), 24); assert.equal(P.acotarRetencion(''), 6);
});

test('el visible de noche: tesela transparente sin pedir nativas para ella', async () => {
  const dir = carpetaTemporal(), noche = ['20261119033000'];   // 00:30 ART: noche en casi todo el recorte
  const s = sliderFalso({ tiempos: noche });
  const r = await correr({ almacen: ALM.almacenCarpeta(dir), fetchFn: s.fetchFn, productos: ['band_02'], ahoraMs: Date.parse('2026-11-19T03:50:00Z') });
  assert.ok(r.teselas_noche > 50, 'casi todas de noche: ' + r.teselas_noche); assert.ok(s.teselasPedidas().length < natPorTiempo); assert.equal(r.completos, 1);
  assert.equal(pngs(dir).length, porTiempo);
  const img = SS.decodificarPng(fs.readFileSync(path.join(dir, 'slider/band_02', noche[0], '5/10/18.png')));
  assert.ok(img.rgba.every((v, i) => i % 4 !== 3 || v === 0));
});

test('[Codex · 3] el registro es PÚBLICO: un error del almacén con URL firmada, cabeceras y secretos cortos sale como CATEGORÍA, sin nada de eso', async () => {
  const { principal } = await import(new URL('../precocido.mjs', import.meta.url).href);
  const SECRETOS = ['X-Amz-Signature=deadbeef', 'cuentaX.r2.cloudflarestorage.com', 'AKIDcorto', 's3cr', 'Credential=', 'authorization'];
  const mensaje = 'fetch failed https://cuentaX.r2.cloudflarestorage.com/dep/slider/gremlin/indice.json?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIDcorto authorization: AWS4-HMAC-SHA256 Credential=AKIDcorto/s3cr';
  const casos = [
    // el cliente R2 de verdad, con un fetch que falla con todo eso adentro (red)
    ALM.almacenR2({ cuenta: 'cuentaX', clave: 'AKIDcorto', secreto: 's3cr', deposito: 'dep', fetchFn: async () => { throw new TypeError(mensaje); } }),
    // un 403 del depósito (el cliente arma «R2 leer: HTTP 403»), y un error cualquiera con el mensaje sucio
    ALM.almacenR2({ cuenta: 'cuentaX', clave: 'AKIDcorto', secreto: 's3cr', deposito: 'dep', fetchFn: async () => new Response('<Error>AKIDcorto s3cr</Error>', { status: 403 }) }),
    { leer: async () => { throw new Error(mensaje + ' HTTP 500'); }, escribir: async () => {}, borrar: async () => {} },
  ];
  const vistos = [];
  for (const almacen of casos) {
    const lineas = [];
    const cod = await principal({ env: { PRECOCIDO_ON: 'si' }, almacen, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, log: (x) => lineas.push(String(x)), logError: (x) => lineas.push(String(x)) });
    assert.equal(cod, 1);
    const todo = lineas.join('\n');
    for (const sec of SECRETOS) assert.ok(!todo.includes(sec), 'el log trae «' + sec + '»: ' + todo);
    const f = lineas.find((l) => l.startsWith('precocido: falló'));
    assert.match(f, /^precocido: falló \(error:(almacen|red|interno)( http \d{3})?\)$/);
    vistos.push(f);
  }
  assert.deepEqual(vistos, ['precocido: falló (error:almacen)', 'precocido: falló (error:almacen http 403)', 'precocido: falló (error:almacen http 500)']);
  assert.equal(P.categoriaError(new TypeError('x https://a?b')), 'error:red');
  assert.equal(P.categoriaError(new Error('lo que sea s3cr')), 'error:interno');
});

test('el registro es PÚBLICO: el script no imprime ninguna llave, y sin llave no hace nada', () => {
  const env = { ...process.env, R2_OPERA_CUENTA: 'cuentaSECRETA0123456789abcdef0123', R2_OPERA_ACCESS_KEY_ID: 'idSECRETO', R2_OPERA_SECRET_ACCESS_KEY: 'secretoSECRETO', PRECOCIDO_ON: '' };
  delete env.PUBLICO_CARPETA;
  const r = spawnSync(process.execPath, [path.join(RAIZ_REPO, 'gremlin', 'precocido.mjs')], { env, encoding: 'utf8', timeout: 30000 });
  const todo = r.stdout + r.stderr;
  assert.match(todo, /llave apagada/);
  for (const s of ['cuentaSECRETA', 'idSECRETO', 'secretoSECRETO']) assert.ok(!todo.includes(s));
});

test('el workflow: nace apagado, a mano corre en seco, usa las llaves del depósito público y no imprime secretos', () => {
  const y = fs.readFileSync(path.join(RAIZ_REPO, 'gremlin', 'precocido.workflow.yml.txt'), 'utf8');
  assert.match(y, /vars\.PRECOCIDO_ON == 'si'/);
  assert.match(y, /default: seco/);
  for (const s of ['R2_OPERA_CUENTA', 'R2_OPERA_ACCESS_KEY_ID', 'R2_OPERA_SECRET_ACCESS_KEY']) assert.match(y, new RegExp('secrets\\.' + s));
  assert.ok(!/echo .*secrets/.test(y));
  assert.match(y, /node gremlin\/precocido\.mjs/);
});

/* [r77 · reintento] R2 FALSO: el cliente R2 de verdad (almacen.mjs) contra un fetch de mentira con un Map; `regla(metodo, clave, n)`
 * decide (n = cuántas veces se pidió esa clave con ese método): null = anda, un número = ese HTTP, 'red' = fetch que falla. */
function r2Falso(regla = () => null) {
  const datos = new Map(), veces = new Map(), pedidos = [];
  const fetchFn = async (url, o = {}) => {
    const clave = decodeURIComponent(new URL(url).pathname.replace(/^\/dep\/?/, '')), metodo = o.method || 'GET';
    const id = metodo + ' ' + clave, n = (veces.get(id) || 0) + 1; veces.set(id, n); pedidos.push(id);
    const r = regla(metodo, clave, n);
    if (r === 'red') throw new TypeError('fetch failed https://cuentaX.r2.cloudflarestorage.com/dep/' + clave + '?X-Amz-Signature=deadbeef');
    if (r) return new Response('<Error><Code>InternalError</Code> AKIDcorto s3cr</Error>', { status: r });
    if (metodo === 'PUT') { datos.set(clave, Buffer.from(o.body)); return new Response('', { status: 200 }); }
    if (metodo === 'DELETE') { datos.delete(clave); return new Response(null, { status: 204 }); }
    return datos.has(clave) ? new Response(datos.get(clave), { status: 200 }) : new Response('no', { status: 404 });
  };
  const almacen = ALM.almacenR2({ cuenta: 'cuentaX', clave: 'AKIDcorto', secreto: 's3cr', deposito: 'dep', fetchFn });
  return { almacen, datos, veces, pedidos, intentos: (m, k) => veces.get(m + ' ' + k) || 0,
    teselas: () => [...datos.keys()].filter((k) => k.endsWith('.png')), indice: (p = 'gremlin') => datos.has('slider/' + p + '/indice.json') ? JSON.parse(datos.get('slider/' + p + '/indice.json').toString('utf8')) : null };
}

test('[reintento] un 500 intermitente de R2 se reintenta y el tiempo queda completo', async () => {
  const f = r2Falso((m, k, n) => (m === 'PUT' && n <= (k.endsWith('indice.json') ? 2 : (k.length % 3)) ? 500 : null));
  const lineas = [];
  const r = await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, log: (x) => lineas.push(x) });
  assert.equal(r.completos, 1); assert.equal(r.escrituras_fallidas, 0); assert.equal(r.sin_publicar, 0);
  assert.ok(r.reintentos > 0); assert.equal(f.teselas().length, porTiempo);
  assert.equal(f.intentos('PUT', 'slider/gremlin/indice.json'), 3);
  assert.deepEqual(f.indice().tiempos[T.at(-1)], { estado: 'completo', n: porTiempo, faltan: 0, intentos: 1, z: [3, 5], tr: TR_OPACO });
  assert.ok(lineas.some((l) => l === 'precocido: reintento:almacen http 500 (2/4)'));
  assert.ok(lineas.at(-1).includes(r.reintentos + ' reintentos · 0 escrituras fallidas'));
});

test('[reintento] la espera: exponencial con jitter (0,5 · 1,5 · 4 s ± 25 %), 4 intentos, y nunca más allá del presupuesto', async () => {
  for (const [azar, esperadas] of [[0, [375, 1125, 3000]], [1, [625, 1875, 5000]], [0.5, [500, 1500, 4000]]]) {
    const esperas = []; let n = 0;
    await assert.rejects(P.conReintento(async () => { n++; throw new Error('R2 escribir: HTTP 503'); }, { esperar: async (ms) => { esperas.push(ms); }, log: callado, azar: () => azar }));
    assert.equal(n, 4); assert.deepEqual(esperas, esperadas);
  }
  // el presupuesto: con 1 s de margen se hace el primer reintento (500 ms) pero no el segundo (1,5 s)
  let reloj = 0, n = 0;
  await assert.rejects(P.conReintento(async () => { n++; throw new TypeError('fetch failed'); }, { esperar: async (ms) => { reloj += ms; }, log: callado, reloj: () => reloj, vence: 1000, azar: () => 0.5 }));
  assert.equal(n, 2);
  // y la corrida entera: con el presupuesto ya gastado, no empieza ningún tiempo
  const s = sliderFalso({ tiempos: T.slice(-2) });
  const r = await correr({ almacen: ALM.almacenCarpeta(carpetaTemporal()), fetchFn: s.fetchFn, presupuestoMs: -1 });
  assert.equal(r.guardados, 0); assert.equal(s.teselasPedidas().length, 0);
  assert.equal(P.reintentable(new Error('R2 escribir: HTTP 500')), true); assert.equal(P.reintentable(new Error('R2 borrar: HTTP 502')), true);
  assert.equal(P.reintentable(new TypeError('fetch failed')), true); assert.equal(P.reintentable(Object.assign(new Error('x'), { name: 'TimeoutError' })), true);
  for (const st of [400, 403, 404, 409, 412, 429]) assert.equal(P.reintentable(new Error('R2 escribir: HTTP ' + st)), false, String(st));
  assert.equal(P.reintentable(Object.assign(new Error('EACCES'), { code: 'EACCES' })), false);
});

test('[reintento] 500 persistentes en UNA tesela: el tiempo NO se publica (ni gasta un intento), la corrida sigue con el siguiente', async () => {
  const mala = P.claveTesela('gremlin', T.at(-1), 5, 10, 18);
  let romper = true;
  const f = r2Falso((m, k) => (romper && m === 'PUT' && k === mala ? 500 : null));
  const e = await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn }).then(() => null, (x) => x);
  assert.ok(e, 'la corrida termina en rojo (para que se vea)'); assert.equal(P.categoriaError(e), 'error:almacen escritura-con-fallas');
  assert.equal(f.intentos('PUT', mala), 4, '4 intentos y no más');
  const r = e.resumen;
  assert.equal(r.escrituras_fallidas, 1); assert.equal(r.sin_publicar, 1); assert.equal(r.completos, 1); assert.equal(r.guardados, 1);
  const ind = f.indice();
  assert.equal(ind.tiempos[T.at(-1)], undefined, 'el tiempo con la tesela que no quedó no figura en el índice');
  assert.equal(ind.tiempos[T.at(-2)].estado, 'completo', 'el siguiente se hizo igual');
  // la próxima corrida, con R2 sano, lo rehace como primer intento
  romper = false;
  const r2 = await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn });
  assert.equal(r2.completos, 1); assert.deepEqual(f.indice().tiempos[T.at(-1)], { estado: 'completo', n: porTiempo, faltan: 0, intentos: 1, z: [3, 5], tr: TR_OPACO });
});

test('[reintento] con 20 escrituras fallidas en la corrida se corta (error:almacen tope-de-fallas) y no se empieza otro tiempo', async () => {
  const f = r2Falso((m) => (m === 'PUT' ? 'red' : null)), s = sliderFalso({ tiempos: T.slice(-3) });
  const e = await correr({ almacen: f.almacen, fetchFn: s.fetchFn }).then(() => null, (x) => x);
  assert.equal(P.TOPE_ESCRITURAS_FALLIDAS, 20);
  assert.equal(P.categoriaError(e), 'error:almacen tope-de-fallas');
  assert.ok(e.resumen.escrituras_fallidas >= 20 && e.resumen.escrituras_fallidas < 20 + P.PARALELO_ESCRITURA, String(e.resumen.escrituras_fallidas));
  assert.equal(e.resumen.guardados, 0); assert.equal(s.teselasPedidas().length, natPorTiempo, 'sólo las nativas del primer tiempo');
  assert.ok(f.pedidos.filter((p) => p.startsWith('PUT')).length <= 4 * (20 + P.PARALELO_ESCRITURA));
  assert.equal(f.indice(), null);
});

test('[reintento] un 403 (o un 400) de R2 NO se reintenta y corta la corrida, como antes', async () => {
  for (const st of [403, 400]) {
    const f = r2Falso((m) => (m === 'PUT' ? st : null)), s = sliderFalso({ tiempos: T.slice(-2) });
    const e = await correr({ almacen: f.almacen, fetchFn: s.fetchFn }).then(() => null, (x) => x);
    assert.ok(e); assert.equal(P.categoriaError(e), 'error:almacen http ' + st);
    const puts = f.pedidos.filter((p) => p.startsWith('PUT'));
    assert.ok(puts.length >= 1 && puts.length <= P.PARALELO_ESCRITURA); assert.equal(new Set(puts).size, puts.length, 'ninguna clave dos veces');
    assert.equal(f.indice(), null); assert.equal(s.teselasPedidas().length, natPorTiempo);
  }
});

test('[reintento] el índice que falla hasta el final: no se borra nada en esa corrida', async () => {
  let indiceRoto = false;
  const f = r2Falso((m, k) => (indiceRoto && m === 'PUT' && k.endsWith('indice.json') ? 503 : null));
  await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, retencionH: 6 });
  await correr({ almacen: f.almacen, fetchFn: nuevoSlider('04:40').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T05:05:00Z') });
  assert.equal(f.indice().borrar.length, 2); assert.equal(f.teselas().length, 2 * porTiempo);
  const antes = f.intentos('PUT', 'slider/gremlin/indice.json');
  indiceRoto = true;
  const e = await correr({ almacen: f.almacen, fetchFn: nuevoSlider('04:50').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T05:15:00Z') }).then(() => null, (x) => x);
  assert.ok(e); assert.equal(P.categoriaError(e), 'error:almacen escritura-con-fallas');
  assert.equal(e.resumen.indices_fallidos, 1); assert.equal(e.resumen.borrados, 0);
  assert.equal(f.pedidos.filter((p) => p.startsWith('DELETE')).length, 0, 'ni un DELETE');
  assert.equal(f.teselas().length, 2 * porTiempo); assert.equal(f.indice().borrar.length, 2);
  assert.equal(f.intentos('PUT', 'slider/gremlin/indice.json') - antes, 4, 'el índice: 4 intentos');
});

test('[reintento] un DELETE con 500 o error de red intermitente se reintenta y el borrado diferido termina', async () => {
  const f = r2Falso((m, k, n) => (m === 'DELETE' && n === 1 ? (k.length % 2 ? 500 : 'red') : null));
  await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, retencionH: 6 });
  await correr({ almacen: f.almacen, fetchFn: nuevoSlider('04:40').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T05:05:00Z') });
  const r = await correr({ almacen: f.almacen, fetchFn: nuevoSlider('04:50').fetchFn, retencionH: 6, ahoraMs: Date.parse('2026-11-19T05:15:00Z') });
  assert.equal(r.borrados, 2 * porTiempoEntero); assert.equal(r.reintentos, 2 * porTiempoEntero); assert.equal(f.teselas().length, 0);
  assert.deepEqual(f.indice().borrar, []);
});

test('[reintento] el registro: «reintento:almacen http 500 (n/4)» o «reintento:red (n/4)», el total, y NUNCA el mensaje', async () => {
  const { principal } = await import(new URL('../precocido.mjs', import.meta.url).href);
  const SECRETOS = ['X-Amz-Signature', 'deadbeef', 'cuentaX', 'AKIDcorto', 's3cr', 'InternalError', 'fetch failed', 'slider/gremlin/'];
  for (const modo of [500, 'red']) {
    const f = r2Falso((m) => (m === 'PUT' ? modo : null)), lineas = [];
    const cod = await principal({ env: { PRECOCIDO_ON: 'si' }, almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, log: (x) => lineas.push(String(x)), logError: (x) => lineas.push(String(x)) });
    assert.equal(cod, 1);
    const todo = lineas.join('\n');
    for (const sec of SECRETOS) assert.ok(!todo.includes(sec), 'el log trae «' + sec + '»');
    const re = lineas.filter((l) => l.includes('reintento:'));
    assert.ok(re.length > 0);
    for (const l of re) assert.match(l, modo === 'red' ? /^precocido: reintento:(almacen|red) \([234]\/4\)$/ : /^precocido: reintento:almacen http 500 \([234]\/4\)$/);
    assert.ok(lineas.some((l) => / \d+ reintentos · \d+ escrituras fallidas/.test(l)));
    assert.equal(lineas.at(-1), 'precocido: falló (error:almacen tope-de-fallas)');
  }
});

/* [r2 · T1 · 24/12] EL VISIBLE (band_02) SALE DEL PRECOCIDO: ni pedidos a SLIDER ni teselas nuevas; lo que quedó se drena y listo */
test('[r2 · T1] band_02 fuera: los productos son GeoColor y GREMLIN; una corrida con los de siempre no pide ni escribe nada de band_02', async () => {
  assert.deepEqual([...P.PRODUCTOS_PRE], ['geocolor', 'gremlin']);
  assert.deepEqual([...P.PRODUCTOS_RETIRADOS], ['band_02']);
  const dir = carpetaTemporal(), s = sliderFalso({ tiempos: T.slice(-1) }), escritas = [];
  const base = ALM.almacenCarpeta(dir), alm = { ...base, escribir: async (k, b, o) => { escritas.push(k); return base.escribir(k, b, o); } };
  const r = await correr({ almacen: alm, fetchFn: s.fetchFn, productos: P.PRODUCTOS_PRE });
  assert.equal(r.completos, 2);
  assert.equal(s.pedidos.filter((p) => p.url.includes('band_02')).length, 0, 'ni latest_times ni nativas de band_02');
  assert.equal(escritas.filter((k) => k.includes('band_02')).length, 0, 'ninguna clave de band_02');
  assert.ok(escritas.some((k) => k.startsWith('slider/geocolor/')) && escritas.some((k) => k.startsWith('slider/gremlin/')));
});

test('[r2 · T1] CON EL OK (drenarRetirados) lo que quedó de band_02 se DRENA con la retención diferida (sin pedirle nada a SLIDER) y después no se escribe más', async () => {
  const dir = carpetaTemporal(), base = ALM.almacenCarpeta(dir), escritas = [];
  const alm = { ...base, escribir: async (k, b, o) => { escritas.push(k); return base.escribir(k, b, o); } };
  // el estado de antes: un tiempo de band_02 precocido (como lo dejaba la versión vieja)
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, productos: ['band_02'], retirados: [] });
  const viejas = pngs(dir).filter((k) => k.startsWith('slider/band_02/')).length;
  assert.ok(viejas > 0);
  // 05:05: vence (6 h contra SLIDER, que va por las 04:40): sale del índice de band_02, que queda «retirado»; no se borra todavía
  const s1 = nuevoSlider('04:40');
  const r1 = await correr({ almacen: alm, fetchFn: s1.fetchFn, productos: P.PRODUCTOS_PRE, drenarRetirados: true, ahoraMs: Date.parse('2026-11-19T05:05:00Z') });
  assert.equal(s1.pedidos.filter((p) => p.url.includes('band_02')).length, 0);
  const i1 = leerIndice(dir, 'band_02');
  assert.equal(i1.retirado, true); assert.deepEqual(i1.tiempos, {}); assert.deepEqual(i1.borrar.map((x) => x.t), [T.at(-1)]);
  assert.equal(r1.borrados, 0);
  // 05:15: se borran sus teselas
  const r2 = await correr({ almacen: alm, fetchFn: nuevoSlider('04:50').fetchFn, productos: P.PRODUCTOS_PRE, drenarRetirados: true, ahoraMs: Date.parse('2026-11-19T05:15:00Z') });
  assert.ok(r2.borrados >= viejas);
  assert.equal(pngs(dir).filter((k) => k.startsWith('slider/band_02/')).length, 0, 'ninguna tesela de band_02');
  assert.deepEqual(leerIndice(dir, 'band_02').borrar, []);
  // 05:25 en adelante: drenado, ni una escritura más de band_02
  escritas.length = 0;
  await correr({ almacen: alm, fetchFn: nuevoSlider('05:00').fetchFn, productos: P.PRODUCTOS_PRE, drenarRetirados: true, ahoraMs: Date.parse('2026-11-19T05:25:00Z') });
  assert.equal(escritas.filter((k) => k.includes('band_02')).length, 0);
});

/* [r2 · T2 · 24/12] z5 SÓLO EN LA CAJA DE LA ARGENTINA (con Malvinas) MÁS UNA TESELA Z5 DE BORDE; z3 y z4, todo el recorte */
const tz = (lon, lat, z) => { const r = lat * Math.PI / 180, n = 2 ** z; return [Math.floor((lon + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)]; };
// los extremos del contorno (Georef/IGN; los vértices que fijan la caja) y las esquinas de Malvinas
const EXTREMOS = { norte_jujuy: [-66.220983, -21.780857], sur_cabo_san_pio: [-66.547554, -55.063507], este_misiones: [-53.637383, -26.249682],
  oeste_santa_cruz: [-73.566589, -50.020386], malvinas_no: [-61.458897, -50.996547], malvinas_se: [-57.686973, -52.919994] };
test('[r2 · T2] la caja: cada extremo de la Argentina (y Malvinas) con su tesela z5 y las 8 vecinas adentro; la constante y su escala', () => {
  assert.deepEqual(P.cajaZ(5), { x0: 8, x1: 12, y0: 16, y1: 22 });
  assert.deepEqual(P.cajaZ(6), { x0: 16, x1: 25, y0: 32, y1: 45 });
  assert.equal(P.Z_CAJA, 5); assert.equal(P.BORDE_TESELAS_Z5, 1);
  for (const [nom, [lon, lat]] of Object.entries(EXTREMOS)) {
    assert.ok(lon >= P.ARGENTINA.oeste && lon <= P.ARGENTINA.este && lat >= P.ARGENTINA.sur && lat <= P.ARGENTINA.norte, nom + ' dentro de ARGENTINA');
    const [x, y] = tz(lon, lat, 5);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) assert.ok(P.enCaja(5, x + dx, y + dy), nom + ' y su borde: ' + (x + dx) + '/' + (y + dy));
  }
  // un paso más afuera del borde ya no (la caja no es todo el recorte)
  assert.ok(!P.enCaja(5, 7, 18) && !P.enCaja(5, 13, 18) && !P.enCaja(5, 10, 15));
  assert.ok(P.enCaja(3, 0, 0) && P.enCaja(4, 0, 0), 'z3 y z4: sin caja');
  for (const p of ['geocolor', 'gremlin']) {
    assert.deepEqual(P.teselasDe(p, 3), P.teselasDe(p, 3, { caja: false })); assert.deepEqual(P.teselasDe(p, 4), P.teselasDe(p, 4, { caja: false }));
    assert.ok(P.teselasDe(p, 5).every(([x, y]) => P.enCaja(5, x, y)));
    assert.equal(P.teselasDe(p, 5, { caja: false }).filter(([x, y]) => P.enCaja(5, x, y)).length, 35, 'ninguna z5 de la caja se pierde');
  }
});

test('[r2 · T2] una corrida real: z5 sólo de la caja, z3 y z4 enteros, y el índice dice la caja', async () => {
  const dir = carpetaTemporal(), s = sliderFalso({ tiempos: T.slice(-1) });
  const r = await correr({ almacen: ALM.almacenCarpeta(dir), fetchFn: s.fetchFn, productos: ['geocolor'] });
  assert.equal(r.completos, 1); assert.equal(r.teselas, 69);
  const z5 = pngs(dir).filter((k) => /\/5\/\d+\/\d+\.png$/.test(k)).map((k) => k.split('/').slice(-2).map((v) => parseInt(v, 10)));
  assert.equal(z5.length, 35); assert.ok(z5.every(([x, y]) => x >= 8 && x <= 12 && y >= 16 && y <= 22));
  assert.equal(pngs(dir).filter((k) => /\/[34]\/\d+\/\d+\.png$/.test(k)).length, 9 + 25);
  const ind = leerIndice(dir, 'geocolor');
  assert.equal(ind.caja.desde_z, 5); assert.deepEqual(ind.caja['5'], { x0: 8, x1: 12, y0: 16, y1: 22 });
  assert.deepEqual(ind.caja.argentina, { ...P.ARGENTINA }); assert.equal(ind.z_max, 5);
  assert.deepEqual(ind.z_caja, { 5: { x0: 8, x1: 12, y0: 16, y1: 22 } }, 'el campo que lee el relevo de hn-agro');
  assert.deepEqual(ind.tiempos[T.at(-1)], { ...ind.tiempos[T.at(-1)], estado: 'completo', n: 69, faltan: 0 }, 'completo con las 69 de adentro');
});

test('[r2 · T2] el borrado se lleva también las z5 de afuera de la caja que escribió la versión anterior', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir);
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn });
  // lo que dejaba la versión anterior: las 72 z5 del recorte entero
  const t = T.at(-1), afuera = P.teselasDe('gremlin', 5, { caja: false }).filter(([x, y]) => !P.enCaja(5, x, y));
  assert.equal(afuera.length, 72 - 35);
  for (const [x, y] of afuera) await alm.escribir(P.claveTesela('gremlin', t, 5, x, y), Buffer.from('vieja'));
  assert.equal(pngs(dir).length, porTiempoEntero);
  await correr({ almacen: alm, fetchFn: nuevoSlider('04:40').fetchFn, ahoraMs: Date.parse('2026-11-19T05:05:00Z') });
  await correr({ almacen: alm, fetchFn: nuevoSlider('04:50').fetchFn, ahoraMs: Date.parse('2026-11-19T05:15:00Z') });
  assert.equal(pngs(dir).filter((k) => k.includes('/' + t + '/')).length, 0, 'ni una del tiempo vencido, de adentro o de afuera de la caja');
});

/* [r2 · T3 · 24/12] SÓLO MEDIR LAS TRANSPARENTES (alfa 0 en todo), por producto y zoom, «ok» (todas las nativas) o «con falla»; se escriben igual */
const nativaVacia = Buffer.from(SS.codificarPng(678, 678, new Uint8Array(678 * 678 * 4)));   // una nativa de SLIDER toda transparente
test('[r2 · T3] todaTransparente: alfa 0 en todos los píxeles; un solo píxel con alfa ya no', () => {
  const a = new Uint8Array(256 * 256 * 4);
  assert.equal(P.todaTransparente(a), true);
  a[3 + 4 * 1000] = 1; assert.equal(P.todaTransparente(a), false);
  const b = new Uint8Array(256 * 256 * 4).fill(255); for (let i = 3; i < b.length; i += 4) b[i] = 0;
  assert.equal(P.todaTransparente(b), true, 'el color no importa, sólo el alfa');
});

test('[r2 · T3] una corrida con nativas transparentes: todas cuentan como transparentes «ok», en el registro y en el índice, y SE ESCRIBEN IGUAL', async () => {
  const dir = carpetaTemporal(), logs = [], s = sliderFalso({ tiempos: T.slice(-1), tesela: () => nativaVacia });
  const r = await correr({ almacen: ALM.almacenCarpeta(dir), fetchFn: s.fetchFn, log: (l) => logs.push(String(l)) });
  assert.equal(r.completos, 1); assert.equal(pngs(dir).length, porTiempo, 'todavía se escriben todas');
  assert.deepEqual(r.transparentes.gremlin, { 3: [9, 0, 9, 0], 4: [25, 0, 25, 0], 5: [35, 0, 35, 0] });
  const ind = leerIndice(dir, 'gremlin'), t = T.at(-1), dia = t.slice(0, 4) + '-' + t.slice(4, 6) + '-' + t.slice(6, 8);
  assert.deepEqual(ind.tiempos[t].tr, { 3: [9, 0, 9, 0], 4: [25, 0, 25, 0], 5: [35, 0, 35, 0] });
  assert.deepEqual(ind.transparentes, { [dia]: { tiempos: 1, z: { 3: [9, 0, 9, 0], 4: [25, 0, 25, 0], 5: [35, 0, 35, 0] } } });
  const l = logs.find((x) => x.startsWith('precocido · transparentes gremlin:'));
  assert.equal(l, 'precocido · transparentes gremlin: z3 9/9 ok · 0/0 con falla · z4 25/25 ok · 0/0 con falla · z5 35/35 ok · 0/0 con falla');
  assert.ok(/^[^A-Za-z]*precocido · transparentes gremlin:[ 0-9/·zokncfal]*$/.test(l), 'sólo números');
});

test('[r2 · T3] con nativas de verdad (opacas) no hay transparentes; con una nativa que falta, sus teselas van a «con falla», nunca a «ok»', async () => {
  const dir = carpetaTemporal();
  const r = await correr({ almacen: ALM.almacenCarpeta(dir), fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn });
  assert.deepEqual(Object.values(r.transparentes.gremlin).map((v) => v[2] + v[3]), [0, 0, 0]);
  // nativas transparentes y UNA que falta (404): las teselas que la usaban son «con falla» (y transparentes); ninguna «ok» de más
  const dir2 = carpetaTemporal();
  const s = sliderFalso({ tiempos: T.slice(-1), tesela: (t, f, c) => (f === 2 && c === 1 ? { status: 404 } : nativaVacia) });
  const r2 = await correr({ almacen: ALM.almacenCarpeta(dir2), fetchFn: s.fetchFn });
  const m = r2.transparentes.gremlin, conFalla = Object.values(m).reduce((a, v) => a + v[1], 0);
  assert.equal(conFalla, r2.teselas_faltantes); assert.ok(conFalla > 0);
  for (const v of Object.values(m)) { assert.equal(v[2], v[0] - v[1], 'las ok son todas transparentes'); assert.equal(v[3], v[1], 'las con falla, también, pero aparte'); }
});

test('[r2 · T3] un tiempo que se rehace no se cuenta dos veces en el acumulado del día; el acumulado valida y guarda 14 días', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir); let romper = true;
  const s = sliderFalso({ tiempos: T.slice(-1), tesela: (t, f, c) => (romper && f === 2 && c === 1 ? { status: 404 } : nativaVacia) });
  await correr({ almacen: alm, fetchFn: s.fetchFn });
  romper = false;
  await correr({ almacen: alm, fetchFn: s.fetchFn });
  const ind = leerIndice(dir, 'gremlin'), d = Object.values(ind.transparentes);
  assert.equal(d.length, 1); assert.equal(d[0].tiempos, 1);
  assert.deepEqual(d[0].z, { 3: [9, 0, 9, 0], 4: [25, 0, 25, 0], 5: [35, 0, 35, 0] });
  // validación: algo raro → de cero; más de 14 días → los últimos 14
  assert.deepEqual(P.medicionDe({ '2026-12-01': { tiempos: -1, z: {} } }), {});
  assert.deepEqual(P.medicionDe({ 'x': { tiempos: 1, z: {} } }), {});
  const muchos = {}; for (let i = 1; i <= 20; i++) muchos['2026-12-' + String(i).padStart(2, '0')] = { tiempos: 1, z: { 3: [1, 0, 1, 0] } };
  const k = Object.keys(P.medicionDe(muchos)); assert.equal(k.length, 14); assert.equal(k[0], '2026-12-07');
});

test('[r2 · T1] con las llaves APAGADAS lo que quedó de band_02 NO SE TOCA: ni se lee su índice, ni se borra una tesela', async () => {
  const OFF = { drenarRetirados: false, borrarIndiceRetirados: false };   /* [24/12] las llaves ya vienen prendidas (OK del maker): el apagado se pasa explícito */
  const dir = carpetaTemporal(), base = ALM.almacenCarpeta(dir), toques = [];
  await correr({ almacen: base, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, productos: ['band_02'], retirados: [] });
  const antes = pngs(dir).filter((k) => k.startsWith('slider/band_02/')), indAntes = JSON.stringify(leerIndice(dir, 'band_02'));
  const alm = { ...base, leer: async (k) => { toques.push('leer ' + k); return base.leer(k); }, escribir: async (k, b, o) => { toques.push('escribir ' + k); return base.escribir(k, b, o); }, borrar: async (k) => { toques.push('borrar ' + k); return base.borrar(k); } };
  for (const [hhmm, ahora] of [['04:40', '05:05'], ['04:50', '05:15'], ['05:00', '05:25']])
    await correr({ almacen: alm, fetchFn: nuevoSlider(hhmm).fetchFn, productos: P.PRODUCTOS_PRE, ahoraMs: Date.parse('2026-11-19T' + ahora + ':00Z'), ...OFF });
  assert.equal(toques.filter((x) => x.includes('band_02')).length, 0);
  assert.deepEqual(pngs(dir).filter((k) => k.startsWith('slider/band_02/')), antes);
  assert.equal(JSON.stringify(leerIndice(dir, 'band_02')), indAntes);
});

/* [r2 · T5 · 24/12] EL CONTADOR DEL MES: clase A del precocido (cada intento de PUT), en el índice que ya se escribe, leído del anterior */
const contarPut = (base) => { const c = { put: 0 }; return { c, alm: { ...base, escribir: async (...a) => { c.put++; return base.escribir(...a); } } }; };
const opsDe = (dir) => ['geocolor', 'gremlin', 'band_02'].map((p) => { try { return leerIndice(dir, p).operaciones; } catch { return null; } }).filter(Boolean);
const mayor = (dir) => opsDe(dir).sort((a, b) => b.clase_a - a.clase_a)[0];
test('[r2 · T5] proyectar: acumulado + ritmo × horas que faltan, más el margen de otros prorrateado; sin 24 h, el ritmo del mes anterior', () => {
  const dic10 = Date.parse('2026-12-11T00:00:00Z'), c = { mes: '2026-12', clase_a: 240000, clase_b: 0, desde: Date.parse('2026-12-01T00:00:00Z'), ritmo_previo_h: null };
  const p = P.proyectar(c, dic10, 193000);
  assert.equal(p.base, 'mes'); assert.equal(p.ritmo_h, 1000); assert.equal(p.precocido, 240000 + 1000 * 21 * 24);
  assert.equal(p.otros, Math.round(193000 * 31 / 30)); assert.equal(p.total, p.precocido + p.otros);
  const nuevo = { ...c, clase_a: 500, desde: dic10 - 3600e3, ritmo_previo_h: 800 };
  const q = P.proyectar(nuevo, dic10, 193000); assert.equal(q.base, 'mes-anterior'); assert.equal(q.precocido, 500 + 800 * 21 * 24);
  const r = P.proyectar({ ...nuevo, ritmo_previo_h: null }, dic10, 0); assert.equal(r.base, 'sin-datos'); assert.equal(r.total, 500);
  assert.equal(P.acotarMargen('x'), P.MARGEN_OTROS_30D); assert.equal(P.acotarMargen('-5'), 0); assert.equal(P.acotarMargen('99999999'), P.MARGEN_MAX);
  assert.equal(P.UMBRAL_CLASE_A, 850000); assert.equal(P.MARGEN_OTROS_30D, 193000);
});

test('[r2 · T5] contadorInicial: el MAYOR del mes; con sólo el mes anterior, empieza de cero con su ritmo; lo inválido no cuenta', () => {
  const ahora = Date.parse('2026-12-05T12:00:00Z'), d = Date.parse('2026-12-01T00:00:00Z');
  const c = P.contadorInicial([{ v: 1, mes: '2026-12', clase_a: 10, clase_b: 1, desde: d }, { v: 1, mes: '2026-12', clase_a: 30, clase_b: 2, desde: d }, null, { v: 1, mes: '2026-12', clase_a: -1, clase_b: 0, desde: d }], ahora);
  assert.equal(c.clase_a, 30); assert.equal(c.desde, d);
  const nov = { v: 1, mes: '2026-11', clase_a: 720000, clase_b: 0, desde: Date.parse('2026-11-01T00:00:00Z') };
  const c2 = P.contadorInicial([nov], ahora);
  assert.equal(c2.mes, '2026-12'); assert.equal(c2.clase_a, 0); assert.equal(c2.desde, ahora); assert.equal(c2.ritmo_previo_h, 720000 / (30 * 24));
  assert.equal(P.contadorDe({ ...nov, mes: '2026-13' }, ahora), null);
  assert.equal(P.contadorDe({ ...nov, desde: ahora + 7200e3, mes: '2026-12' }, ahora), null, 'desde en el futuro');
  assert.equal(P.contadorDe({ ...nov, mes: '2026-12' }, ahora), null, 'desde de otro mes');
});

test('[r2 · T5] el índice lleva el acumulado del mes = TODOS los PUT intentados (teselas e índices), y sobrevive al reinicio', async () => {
  const dir = carpetaTemporal(), { c, alm } = contarPut(ALM.almacenCarpeta(dir));
  const r1 = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2, -1) }).fetchFn, productos: P.PRODUCTOS_PRE });
  assert.equal(mayor(dir).clase_a, c.put); assert.equal(r1.clase_a_corrida, c.put); assert.equal(c.put, 2 * (porTiempo + 1));
  assert.equal(mayor(dir).mes, '2026-11'); assert.equal(mayor(dir).v, 1);
  // otra corrida (otro proceso: lo único que sabe es el índice) con un tiempo nuevo
  const r2 = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, productos: P.PRODUCTOS_PRE, ahoraMs: AHORA + 600e3 });
  assert.equal(mayor(dir).clase_a, c.put); assert.equal(r2.clase_a_mes, c.put);
  assert.ok(mayor(dir).clase_b > 0, 'las lecturas, aparte');
});

test('[r2 · T5] los reintentos cuentan: con 500 intermitentes, el contador = los PUT que llegaron a R2', async () => {
  const f = r2Falso((m, k, n) => (m === 'PUT' && k.endsWith('/5/10/18.png') && n === 1 ? 500 : null));
  const r = await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn });
  const puts = f.pedidos.filter((p) => p.startsWith('PUT')).length;
  assert.ok(r.reintentos >= 1); assert.equal(f.indice().operaciones.clase_a, puts); assert.equal(puts, porTiempo + 1 + 1);
});

test('[r2 · T5] cambio de mes: el contador vuelve a cero y guarda el ritmo del mes anterior', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir);
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn });
  const ind = leerIndice(dir, 'gremlin'); ind.operaciones = { v: 1, mes: '2026-10', clase_a: 744000, clase_b: 0, desde: Date.parse('2026-10-01T00:00:00Z') };
  fs.writeFileSync(path.join(dir, 'slider/gremlin/indice.json'), JSON.stringify(ind));
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, ahoraMs: AHORA + 600e3 });
  const o = leerIndice(dir, 'gremlin').operaciones;
  assert.equal(o.mes, '2026-11'); assert.equal(o.clase_a, porTiempo + 1); assert.equal(o.ritmo_previo_h, 744000 / (31 * 24));
});

/** deja en el índice de gremlin un contador del mes con `clase_a` desde el 1/11 (la proyección del 18/11 22:50 escala ×1,62) */
const plantarContador = (dir, clase_a, extra = {}) => {
  const ind = leerIndice(dir, 'gremlin'); ind.operaciones = { v: 1, mes: '2026-11', clase_a, clase_b: 0, desde: Date.parse('2026-11-01T00:00:00Z'), ...extra };
  fs.writeFileSync(path.join(dir, 'slider/gremlin/indice.json'), JSON.stringify(ind));
};
test('[r2 · T5] la alarma: UN mail por mes con números, los no esenciales apagados (el drenado), y GREMLIN y GeoColor IGUAL que sin alarma', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir), mails = [], logs = [];
  // un band_02 retirado con un tiempo por drenar
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-3, -2) }).fetchFn, productos: ['band_02', 'gremlin'], retirados: [] });
  plantarContador(dir, 600000);
  const avisar = async (m) => { mails.push(m); };
  const b0 = JSON.stringify(leerIndice(dir, 'band_02'));
  const r = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, productos: P.PRODUCTOS_PRE, drenarRetirados: true, avisar, log: (l) => logs.push(String(l)), ahoraMs: Date.parse('2026-11-19T05:05:00Z') });
  assert.equal(r.alarma, true); assert.deepEqual(r.apagados, ['drenar-retirados']);
  assert.equal(mails.length, 1); assert.match(mails[0].asunto, /2026-11 pasa de 850000/);
  assert.match(mails[0].cuerpo, /NO es el total real de la cuenta/); assert.match(mails[0].cuerpo, /GREMLIN y GeoColor siguen cada 10 min/);
  assert.match(mails[0].cuerpo, /drenar-retirados/);
  assert.equal(JSON.stringify(leerIndice(dir, 'band_02')), b0, 'el drenado (no esencial) quedó apagado');
  assert.equal(mayor(dir).aviso_mes, '2026-11'); assert.equal(mayor(dir).alarma, true);
  assert.ok(logs.some((l) => /alarma SÍ · apagado: drenar-retirados/.test(l)));
  // GREMLIN y GeoColor: lo mismo que sin alarma (los dos tiempos nuevos, todas las teselas)
  const dir2 = carpetaTemporal();
  const r0 = await correr({ almacen: ALM.almacenCarpeta(dir2), fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, productos: P.PRODUCTOS_PRE, ahoraMs: Date.parse('2026-11-19T05:05:00Z') });
  assert.equal(r0.alarma, false);
  assert.equal(r.teselas, r0.teselas); assert.equal(r.guardados, r0.guardados); assert.equal(r.nativas, r0.nativas);
  // la corrida siguiente: no repite el mail
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, productos: P.PRODUCTOS_PRE, avisar, ahoraMs: Date.parse('2026-11-19T05:15:00Z') });
  assert.equal(mails.length, 1);
});

test('[r2 · T5] sin alarma no hay mail ni apagado; un mail que falla no se anota y se reintenta; si ningún índice se escribía, UN PUT lo anota', async () => {
  const dir = carpetaTemporal(), alm = ALM.almacenCarpeta(dir), mails = [];
  await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn });
  plantarContador(dir, 100000);
  const r = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T.slice(-2) }).fetchFn, avisar: async (m) => { mails.push(m); }, ahoraMs: AHORA + 600e3 });
  assert.equal(r.alarma, false); assert.deepEqual(r.apagados, []); assert.equal(mails.length, 0);
  plantarContador(dir, 600000);
  const logs = [];
  // con un tiempo NUEVO (el índice SE escribe en esta corrida): el aviso que no salió igual no se anota
  const T3 = tiemposHasta(Date.parse('2026-11-18T22:40:00Z'), 3);
  const rf = await correr({ almacen: alm, fetchFn: sliderFalso({ tiempos: T3 }).fetchFn, avisar: async () => { throw new Error('SMTP 535 usuario@x clave'); }, log: (l) => logs.push(String(l)), ahoraMs: AHORA + 600e3 });
  assert.equal(rf.guardados, 1, 'el índice se escribió');
  assert.ok(!leerIndice(dir, 'gremlin').operaciones.aviso_mes, 'el aviso que no salió no se anota');
  assert.ok(logs.some((l) => l === 'precocido · aviso: el mail no salió (error:interno)'), 'sin el mensaje');
  assert.ok(!logs.some((l) => /usuario@x|clave|535/.test(l)));
  // nada nuevo que escribir (idempotente) pero el mail sale: un PUT del índice para anotarlo
  const { c, alm: alm2 } = contarPut(alm);
  await correr({ almacen: alm2, fetchFn: sliderFalso({ tiempos: T3 }).fetchFn, avisar: async (m) => { mails.push(m); }, ahoraMs: AHORA + 600e3 });
  assert.equal(mails.length, 1); assert.equal(c.put, 1); assert.equal(leerIndice(dir, 'gremlin').operaciones.aviso_mes, '2026-11');
});

test('[r2 · T5] nunca un esencial en la lista de no esenciales; la lista de la constante', async () => {
  assert.deepEqual([...P.TRABAJOS_NO_ESENCIALES], ['drenar-retirados']);
  assert.ok(!P.TRABAJOS_NO_ESENCIALES.some((t) => ['geocolor', 'gremlin'].includes(t)));
  await assert.rejects(correr({ almacen: ALM.almacenCarpeta(carpetaTemporal()), fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, noEsenciales: ['gremlin'] }), /esencial/);
});

test('[r2 · T5] principal: sin SMTP en el entorno, el aviso no sale y el registro dice sólo la categoría; el workflow trae el SMTP del vigía', async () => {
  const { principal } = await import(new URL('../precocido.mjs', import.meta.url).href);
  const dir = carpetaTemporal(), logs = [];
  await P.correr({ almacen: ALM.almacenCarpeta(dir), ahoraMs: AHORA, llave: 'si', pausaMs: 0, esperar: sinEspera, log: callado, productos: ['gremlin'], fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn });
  plantarContador(dir, 600000);
  const real = Date.now; Date.now = () => AHORA + 600e3;
  try {
    await principal({ env: { PRECOCIDO_ON: 'si', PUBLICO_CARPETA: dir, TOPE: '20' }, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, log: (l) => logs.push(String(l)), logError: (l) => logs.push(String(l)) });
  } finally { Date.now = real; }
  assert.ok(logs.some((l) => l === 'precocido · aviso: el mail no salió (error:interno sin-smtp)'), logs.filter((l) => /aviso/.test(l)).join(' | '));
  const y = fs.readFileSync(path.join(RAIZ_REPO, 'gremlin', 'precocido.workflow.yml.txt'), 'utf8');
  for (const s of ['SATCHI_SMTP_HOST', 'SATCHI_SMTP_PORT', 'SATCHI_SMTP_USER', 'SATCHI_SMTP_PASS', 'SATCHI_SMTP_FROM', 'SATCHI_VIGIA_DESTINO']) assert.match(y, new RegExp('secrets\\.' + s));
  assert.match(y, /vigia\/lib/); assert.match(y, /PRECOCIDO_MARGEN_OTROS_30D/);
});

/* [r2 · T5 · Codex n3-r2-contador-mes v1] los dos números que se perdían */
test('[r2 · T5] si SLIDER no lista el producto que tenía el contador MAYOR, igual se lee su índice y no se pierde nada', async () => {
  const dir = carpetaTemporal(), base = ALM.almacenCarpeta(dir);
  await correr({ almacen: base, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, productos: P.PRODUCTOS_PRE });
  // gremlin con 1000, geocolor con 900 (del mismo mes)
  for (const [p, n] of [['gremlin', 1000], ['geocolor', 900]]) {
    const ind = leerIndice(dir, p); ind.operaciones = { ...ind.operaciones, clase_a: n };
    fs.writeFileSync(path.join(dir, 'slider', p, 'indice.json'), JSON.stringify(ind));
  }
  const { c, alm } = contarPut(base), s = sliderFalso({ tiempos: T.slice(-2) });
  const sinGremlin = async (url, o) => (url.includes('/gremlin/latest_times') ? new Response('no', { status: 500 }) : s.fetchFn(url, o));
  const r = await correr({ almacen: alm, fetchFn: sinGremlin, productos: P.PRODUCTOS_PRE, ahoraMs: AHORA + 600e3 });
  assert.equal(r.productos_caidos, 1); assert.ok(c.put > 0);
  assert.equal(mayor(dir).clase_a, 1000 + c.put, 'el mayor (el de GREMLIN) más los PUT de la corrida');
});

test('[r2 · T5] el índice que se reintenta lleva el contador con TODOS sus intentos', async () => {
  const f = r2Falso((m, k, n) => (m === 'PUT' && k.endsWith('indice.json') && n === 1 ? 500 : null));
  const r = await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn });
  const puts = f.pedidos.filter((p) => p.startsWith('PUT')).length;
  assert.equal(r.reintentos, 1); assert.equal(puts, porTiempo + 2);
  assert.equal(f.indice().operaciones.clase_a, puts, 'el índice que quedó cuenta su intento fallido y el bueno');
});

/* [r2 · índice retirado · 24/12] EL ORDEN QUE NO DEJA NADA HUÉRFANO (pedidos de local 2026-12-24_1533 y _1541): primero el drenado borra las
   teselas guiándose por el índice viejo; recién con el índice vacío, BORRAR_INDICE_RETIRADOS lo borra (un DELETE). Las dos llaves, en false. */
/** el estado que dejó la versión vieja: un tiempo de band_02 precocido, con su índice; y un almacén que anota cada operación */
const conBand02Viejo = async () => {
  const dir = carpetaTemporal(), base = ALM.almacenCarpeta(dir);
  await correr({ almacen: base, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, productos: ['band_02'], retirados: [] });
  const teselas = pngs(dir).filter((k) => k.startsWith('slider/band_02/'));
  assert.ok(teselas.length > 0); assert.equal(Object.keys(leerIndice(dir, 'band_02').tiempos).length, 1);
  const toques = [];
  const alm = { ...base,
    leer: async (k) => { toques.push('GET ' + k); return base.leer(k); },
    escribir: async (k, b, o) => { toques.push('PUT ' + k); return base.escribir(k, b, o); },
    borrar: async (k) => { toques.push('DELETE ' + k); return base.borrar(k); } };
  return { dir, base, alm, teselas, toques, de: (m, p = 'band_02') => toques.filter((x) => x.startsWith(m + ' slider/' + p + '/')) };
};
const existeIndice = (dir, prod) => fs.existsSync(path.join(dir, 'slider', prod, 'indice.json'));
const enHora = (hhmm) => Date.parse('2026-11-19T' + hhmm + ':00Z');
const corrida = (alm, sl, ahora, o = {}) => correr({ almacen: alm, fetchFn: (typeof sl === 'string' ? nuevoSlider(sl) : sl).fetchFn, productos: P.PRODUCTOS_PRE, ahoraMs: enHora(ahora), ...o });
const AMBAS = { drenarRetirados: true, borrarIndiceRetirados: true };

test('[r2 · índice retirado] las dos llaves PRENDIDAS: confirmación del maker en el chat de pc-nanci, 24/12/2026 (exactamente true)', () => {
  assert.equal(P.DRENAR_RETIRADOS, true);
  assert.equal(P.BORRAR_INDICE_RETIRADOS, true);
});

test('[r2 · índice retirado] la llave del índice SIN el drenado: un índice que todavía nombra teselas NO se borra ni se reescribe (nada huérfano)', async () => {
  const b = await conBand02Viejo(), antes = fs.readFileSync(path.join(b.dir, 'slider', 'band_02', 'indice.json'), 'utf8');
  for (const [hhmm, ahora] of [['04:40', '05:05'], ['04:50', '05:15'], ['05:00', '05:25']]) await corrida(b.alm, hhmm, ahora, { drenarRetirados: false, borrarIndiceRetirados: true });
  assert.deepEqual(b.de('DELETE'), []); assert.deepEqual(b.de('PUT'), []);
  assert.equal(fs.readFileSync(path.join(b.dir, 'slider', 'band_02', 'indice.json'), 'utf8'), antes);
  assert.deepEqual(pngs(b.dir).filter((k) => k.startsWith('slider/band_02/')), b.teselas);
  // un valor que no es exactamente true tampoco la prende (ni con el índice ya drenado)
  const i = leerIndice(b.dir, 'band_02'); i.tiempos = {}; i.borrar = []; i.retirado = true;
  fs.writeFileSync(path.join(b.dir, 'slider', 'band_02', 'indice.json'), JSON.stringify(i));
  for (const v of ['si', 'true', 1]) await corrida(b.alm, '05:10', '05:35', { drenarRetirados: true, borrarIndiceRetirados: v });
  assert.equal(existeIndice(b.dir, 'band_02'), true);
});

test('[r2 · índice retirado] EL DRENAJE COMPLETO hasta el índice final: tiempos a `borrar`, teselas borradas, índice vacío, índice borrado, y después nada', async () => {
  const b = await conBand02Viejo(), logs = [], tViejo = Object.keys(leerIndice(b.dir, 'band_02').tiempos)[0];
  const lg = { log: (l) => logs.push(String(l)) }, n = b.teselas.length, porT = P.clavesTiempo('band_02', tViejo).length;
  // 1) 05:05: el tiempo vencido pasa a `borrar`; el índice ya no ofrece nada al relevo; no se borra ninguna tesela todavía
  const r1 = await corrida(b.alm, '04:40', '05:05', { ...AMBAS, ...lg });
  let i = leerIndice(b.dir, 'band_02');
  assert.equal(i.retirado, true); assert.deepEqual(i.tiempos, {}); assert.deepEqual(i.borrar.map((x) => x.t), [tViejo]);
  assert.equal(r1.borrados, 0); assert.deepEqual(r1.drenado.band_02, { borradas: 0, quedan_tiempos: 1, quedan_teselas: porT });
  assert.ok(logs.includes(`precocido · drenado band_02: 0 teselas borradas en la corrida · quedan 1 tiempos (${porT} teselas)`), logs.join('\n'));
  assert.equal(pngs(b.dir).filter((k) => k.startsWith('slider/band_02/')).length, n);
  // 2) 05:15: se borran sus teselas; el índice queda vacío (y todavía existe)
  logs.length = 0;
  const r2 = await corrida(b.alm, '04:50', '05:15', { ...AMBAS, ...lg });
  assert.equal(pngs(b.dir).filter((k) => k.startsWith('slider/band_02/')).length, 0, 'ninguna tesela de band_02');
  i = leerIndice(b.dir, 'band_02');
  assert.equal(i.retirado, true); assert.deepEqual(i.tiempos, {}); assert.deepEqual(i.borrar, []);
  assert.deepEqual(r2.drenado.band_02, { borradas: porT, quedan_tiempos: 0, quedan_teselas: 0 });
  assert.ok(logs.includes(`precocido · drenado band_02: ${porT} teselas borradas en la corrida · quedan 0 tiempos (0 teselas)`), logs.join('\n'));
  assert.equal(r2.indices_borrados, 0, 'el índice se borra recién en la corrida siguiente, ya leído vacío');
  // 3) 05:25: el índice vacío se borra con UN DELETE; ni un PUT de band_02
  logs.length = 0; b.toques.length = 0;
  const r3 = await corrida(b.alm, '05:00', '05:25', { ...AMBAS, ...lg });
  assert.equal(r3.indices_borrados, 1); assert.equal(existeIndice(b.dir, 'band_02'), false);
  assert.deepEqual(b.de('DELETE'), ['DELETE slider/band_02/indice.json']); assert.deepEqual(b.de('PUT'), []);
  assert.ok(logs.includes('precocido · drenado band_02: terminado · quedan 0 tiempos (0 teselas) · índice borrado'), logs.join('\n'));
  // 4) 05:35 en adelante: sólo el GET (no está), ni un DELETE ni un PUT
  b.toques.length = 0;
  const r4 = await corrida(b.alm, '05:10', '05:35', AMBAS);
  assert.equal(r4.indices_borrados, 0);
  assert.deepEqual(b.toques.filter((x) => x.includes('band_02')), ['GET slider/band_02/indice.json']);
});

test('[r2 · índice retirado] sin la llave del índice, el drenado deja el índice final vacío con `retirado: true` y no lo vuelve a escribir', async () => {
  const b = await conBand02Viejo(), logs = [];
  await corrida(b.alm, '04:40', '05:05', { drenarRetirados: true, borrarIndiceRetirados: false });
  await corrida(b.alm, '04:50', '05:15', { drenarRetirados: true, borrarIndiceRetirados: false });
  b.toques.length = 0;
  await corrida(b.alm, '05:00', '05:25', { drenarRetirados: true, borrarIndiceRetirados: false, log: (l) => logs.push(String(l)) });
  assert.deepEqual(b.de('DELETE'), []); assert.deepEqual(b.de('PUT'), []);
  const i = leerIndice(b.dir, 'band_02'); assert.equal(i.retirado, true); assert.deepEqual(i.tiempos, {}); assert.deepEqual(i.borrar, []);
  assert.ok(logs.includes('precocido · drenado band_02: terminado · quedan 0 tiempos (0 teselas)'));
});

test('[r2 · índice retirado] 37 tiempos (~3.900 teselas): el tope de 3.000 DELETE por corrida lo reparte en 2 corridas de borrado; 4 corridas en total con el índice', async () => {
  const dir = carpetaTemporal(), base = ALM.almacenCarpeta(dir);
  await correr({ almacen: base, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, productos: ['band_02'], retirados: [] });
  // el índice de la versión vieja con 37 tiempos (de 16:30 a 22:30 del 18/11), todos completos
  const viejos = tiemposHasta(Date.parse('2026-11-18T22:30:00Z'), 37), i0 = leerIndice(dir, 'band_02');
  i0.tiempos = Object.fromEntries(viejos.map((t) => [t, { estado: 'completo', n: 69, faltan: 0, intentos: 1, z: [3, 5] }]));
  fs.writeFileSync(path.join(dir, 'slider', 'band_02', 'indice.json'), JSON.stringify(i0));
  const porT = P.clavesTiempo('band_02', viejos[0]).length, enT = Math.floor(P.TOPE_BORRADOS / porT);
  assert.equal(porT, 106); assert.equal(enT, 28);
  const d = [];
  for (const [hhmm, ahora] of [['04:40', '05:05'], ['04:50', '05:15'], ['05:00', '05:25'], ['05:10', '05:35']]) d.push((await corrida(base, hhmm, ahora, AMBAS)));
  assert.deepEqual(d[0].drenado.band_02, { borradas: 0, quedan_tiempos: 37, quedan_teselas: 37 * 106 });
  assert.deepEqual(d[1].drenado.band_02, { borradas: enT * 106, quedan_tiempos: 37 - enT, quedan_teselas: (37 - enT) * 106 });
  assert.deepEqual(d[2].drenado.band_02, { borradas: (37 - enT) * 106, quedan_tiempos: 0, quedan_teselas: 0 });
  assert.equal(d[3].indices_borrados, 1); assert.equal(existeIndice(dir, 'band_02'), false);
  assert.equal(pngs(dir).filter((k) => k.startsWith('slider/band_02/')).length, 0);
});

test('[r2 · índice retirado] el drenado NUNCA borra una tesela de GeoColor ni de GREMLIN (con las dos en la retención y band_02 drenándose al lado)', async () => {
  const b = await conBand02Viejo(), t0440 = tiemposHasta(enHora('04:40'), 1)[0];
  // el índice viejo de band_02 nombra, además, otro tiempo vencido en `borrar`
  const i0 = leerIndice(b.dir, 'band_02'); i0.borrar = [{ t: tiemposHasta(Date.parse('2026-11-18T20:00:00Z'), 1)[0], salio: enHora('04:00') }];
  fs.writeFileSync(path.join(b.dir, 'slider', 'band_02', 'indice.json'), JSON.stringify(i0));
  const s = sliderFalso({ tiempos: [t0440] });
  await corrida(b.alm, s, '05:05', AMBAS);
  const activas = pngs(b.dir).filter((k) => k.startsWith('slider/geocolor/') || k.startsWith('slider/gremlin/'));
  assert.ok(activas.some((k) => k.startsWith('slider/geocolor/')) && activas.some((k) => k.startsWith('slider/gremlin/')));
  for (const ahora of ['05:15', '05:25', '05:35', '05:45']) await corrida(b.alm, sliderFalso({ tiempos: [t0440] }), ahora, AMBAS);
  assert.equal(existeIndice(b.dir, 'band_02'), false, 'terminó el drenado y el índice');
  const borradas = b.toques.filter((x) => x.startsWith('DELETE '));
  assert.ok(borradas.length > 0);
  assert.deepEqual(borradas.filter((x) => !x.startsWith('DELETE slider/band_02/')), [], 'sólo claves de band_02');
  assert.deepEqual(pngs(b.dir).filter((k) => k.startsWith('slider/geocolor/') || k.startsWith('slider/gremlin/')), activas);
  assert.equal(pngs(b.dir).filter((k) => k.startsWith('slider/band_02/')).length, 0);
});

test('[r2 · índice retirado] en seco no se borra nada; con la alarma del mes, el drenado se apaga y el índice que nombra teselas sigue', async () => {
  const b = await conBand02Viejo();
  await corrida(b.alm, '04:40', '05:05', { ...AMBAS, modo: 'seco' });
  assert.deepEqual(b.de('DELETE'), []); assert.deepEqual(b.de('PUT'), []);
  await corrida(b.alm, '04:40', '05:05', { ...AMBAS, umbral: 0 });   // la proyección pasa del umbral: apagado drenar-retirados
  assert.deepEqual(b.de('DELETE'), []); assert.deepEqual(b.de('PUT'), []);
  assert.equal(Object.keys(leerIndice(b.dir, 'band_02').tiempos).length, 1);
});

test('[r2 · índice retirado] el DELETE del índice con R2 en 500: se reintenta, la corrida sale en rojo, el índice sigue; la próxima lo borra. Un 403 corta', async () => {
  for (const cod of [500, 403]) {
    let falla = true;
    const f = r2Falso((m, k) => (falla && m === 'DELETE' && k === 'slider/band_02/indice.json' ? cod : null));
    await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, productos: ['band_02'], retirados: [] });
    await corrida(f.almacen, '04:40', '05:05', AMBAS); await corrida(f.almacen, '04:50', '05:15', AMBAS);   // drenado
    await assert.rejects(corrida(f.almacen, '05:00', '05:25', AMBAS));
    const dels = f.pedidos.filter((p) => p === 'DELETE slider/band_02/indice.json').length;
    assert.equal(dels, cod === 500 ? P.REINTENTO_ESPERAS_MS.length + 1 : 1);
    assert.ok(f.pedidos.filter((p) => p === 'GET slider/band_02/indice.json').length > 0);
    falla = false;
    const r = await corrida(f.almacen, '05:10', '05:35', AMBAS);
    assert.equal(r.indices_borrados, 1);
  }
});

test('[r2 · índice retirado · Codex v1] si falla el PUT del índice después de borrar las teselas, el conteo dice lo que nombra el índice QUE QUEDÓ', async () => {
  let fallar = false;
  const f = r2Falso((m, k) => (fallar && m === 'PUT' && k === 'slider/band_02/indice.json' ? 500 : null));
  await correr({ almacen: f.almacen, fetchFn: sliderFalso({ tiempos: T.slice(-1) }).fetchFn, productos: ['band_02'], retirados: [] });
  await corrida(f.almacen, '04:40', '05:05', AMBAS);                      // el tiempo pasa a `borrar`
  fallar = true;
  const logs = [];
  let resumen = null;
  await assert.rejects(corrida(f.almacen, '04:50', '05:15', { ...AMBAS, log: (l) => logs.push(String(l)) }), (e) => { resumen = e.resumen; return true; });
  const porT = P.clavesTiempo('band_02', T.at(-1)).length;
  assert.deepEqual(resumen.drenado.band_02, { borradas: porT, quedan_tiempos: 1, quedan_teselas: porT });
  assert.ok(logs.includes(`precocido · drenado band_02: ${porT} teselas borradas en la corrida · quedan 1 tiempos (${porT} teselas)`), logs.join('\n'));
  // la próxima, con R2 sano: vuelve a borrar (DELETE gratis), escribe el índice vacío y recién ahí quedan 0
  fallar = false;
  const r = await corrida(f.almacen, '05:00', '05:25', AMBAS);
  assert.deepEqual(r.drenado.band_02, { borradas: porT, quedan_tiempos: 0, quedan_teselas: 0 });
  assert.equal(r.indices_borrados, 0);
  const r2 = await corrida(f.almacen, '05:10', '05:35', AMBAS);
  assert.equal(r2.indices_borrados, 1);
});
