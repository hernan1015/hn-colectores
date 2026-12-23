// node --test conae-sondas/test/conae.test.mjs        (sin red: fetch falso y almacén de carpeta en un temporal propio)
// Las fixtures son un RECORTE de respuestas reales de la CONAE del 22/12/2026 (tabla_mediciones y download_csv_sitio):
// la forma, los formatos de fecha y los valores son los reales (también los dos imposibles de sensores «activos»: −31,7 °C y
// humedad −0,03); los nombres de sitio, los rid, los números de serie y las coordenadas se REEMPLAZARON («Sitio Prueba N»,
// 9001…, una grilla inventada): el repo es público y en el código no van nombres de personas ni de establecimientos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { controlar, leerTabla, sensoresParaSerie, leerSerieCsv, instanteUtc, estadoConae, RANGO } from '../lib/qc.mjs';
import { contar, frescuraRed, estadoNuevo, lineaResumen } from '../lib/estado.mjs';
import { correr, soloCantidades, urlSerie, UA, URL_TABLA, PREF, PREF_SERIE, TOPE_PEDIDOS } from '../colector.mjs';
import { almacenCarpeta } from '../../sipan-alto-valle/lib/almacen.mjs';
import { instanteDeClave } from '../../estaciones-parseo/parsear.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TABLA = fs.readFileSync(path.join(DIR, 'fixtures', 'tabla-recorte.json'), 'utf8');
const SERIE = fs.readFileSync(path.join(DIR, 'fixtures', 'serie-recorte.csv'), 'utf8');
const H = 3600e3;
const LEIDO = Date.parse('2026-12-22T12:00:00Z');          // 09:00 ART
const NOCHE = Date.parse('2026-12-22T07:00:00Z');          // 04:00 ART: antes de la serie
const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'conae-sondas-'));

// ── ① el QC ──
test('① QC: los bordes de cada rango caen de los dos lados', () => {
  const t0 = LEIDO - H;
  const ok = (o) => controlar({ instante: t0, ...o }, LEIDO);
  assert.equal(ok({ temp_suelo_c: -15 }).temp_suelo_c, -15);
  assert.deepEqual(ok({ temp_suelo_c: -15.1 }).marcas, ['temp_suelo_imposible']);
  assert.equal(ok({ temp_suelo_c: 60 }).temp_suelo_c, 60);
  assert.deepEqual(ok({ temp_suelo_c: 60.1 }).marcas, ['temp_suelo_imposible']);
  assert.equal(ok({ hum_vol: 0 }).hum_vol, 0);                       // un 0 medido sigue siendo 0
  assert.deepEqual(ok({ hum_vol: -0.001 }).marcas, ['hum_vol_imposible']);
  assert.equal(ok({ hum_vol: 0.6 }).hum_vol, 0.6);
  assert.deepEqual(ok({ hum_vol: 0.61 }).marcas, ['hum_vol_imposible']);
  assert.deepEqual(ok({ ce: -0.04 }).marcas, ['ce_imposible']);
  assert.deepEqual(RANGO.temp_suelo_c, [-15, 60]);
  assert.deepEqual(RANGO.hum_vol, [0, 0.6]);
});

test('① QC: el imposible va a crudo y NUNCA al campo; la lectura entera deja de ser útil', () => {
  const q = controlar({ instante: LEIDO - H, temp_suelo_c: -31.7, hum_vol: 0.26, ce: 0.04 }, LEIDO);
  assert.equal(q.temp_suelo_c, null);
  assert.equal(q.crudo.temp_suelo_c, -31.7);
  assert.equal(q.hum_vol, 0.26);                       // se conserva para mostrarla, pero…
  assert.equal(q.util, false);                         // …la lectura no se usa (la sonda corrige la humedad con su T)
  const sana = controlar({ instante: LEIDO - H, temp_suelo_c: 26.9, hum_vol: 0.2, ce: 0.02 }, LEIDO);   // control negativo
  assert.equal(sana.util, true);
  assert.deepEqual(sana.marcas, []);
});

test('① QC: falta no es 0; hora sin forma o adelantada no se cree', () => {
  const nada = controlar({ instante: LEIDO - H, temp_suelo_c: null, hum_vol: '', ce: undefined }, LEIDO);
  assert.equal(nada.hum_vol, null);
  assert.deepEqual(nada.marcas, []);
  assert.equal(nada.util, false);                      // sin ninguna variable: no es útil
  assert.deepEqual(controlar({ instante: NaN, hum_vol: 0.2 }, LEIDO).marcas, ['sin_instante']);
  const fut = controlar({ instante: LEIDO + 16 * 60e3, hum_vol: 0.2 }, LEIDO);
  assert.deepEqual(fut.marcas, ['hora_futura']);
  assert.equal(fut.util, false);
  assert.equal(controlar({ instante: LEIDO + 14 * 60e3, hum_vol: 0.2 }, LEIDO).util, true);   // 14 min: se tolera
  assert.deepEqual(controlar({ instante: LEIDO, hum_vol: 'abc' }, LEIDO).marcas, ['hum_vol_imposible']);
});

test('① la hora de la CONAE es UTC (la serie la marca +00:00; la tabla da el mismo instante sin zona)', () => {
  assert.equal(instanteUtc('2026-12-22 02:30'), Date.parse('2026-12-22T02:30:00Z'));
  assert.equal(instanteUtc('2026-12-22 02:30:15+00:00'), Date.parse('2026-12-22T02:30:15Z'));
  assert.ok(Number.isNaN(instanteUtc('22/12/2026 02:30')));
  assert.ok(Number.isNaN(instanteUtc('2026-12-22 02:30-03:00')));    // otra zona: no se adivina
  assert.ok(Number.isNaN(instanteUtc('2026-13-01 00:00')));
});

test('① el estado CONAE se traduce sin adivinar', () => {
  assert.equal(estadoConae('Activo', true), 'activo');
  assert.equal(estadoConae('En espera', true), 'espera');
  assert.equal(estadoConae('Inactivo', true), 'inactivo');
  assert.equal(estadoConae('Desinstalado', false), 'desinstalado');
  assert.equal(estadoConae('Activo', false), 'desinstalado');         // desinstalado manda
  assert.equal(estadoConae('Calibrando', true), 'otro');
});

// ── ② la tabla ──
test('② la tabla recortada: estados, imposibles marcados y útiles', () => {
  const { sensores, formato } = leerTabla(TABLA, LEIDO);
  assert.equal(formato, 'ok');
  assert.equal(sensores.length, 8);
  const por = (rid) => sensores.find((s) => s.rid === rid);
  assert.deepEqual(por(9003).marcas, ['temp_suelo_imposible']);
  assert.equal(por(9003).util, false);
  assert.deepEqual(por(9004).marcas, ['hum_vol_imposible']);
  assert.deepEqual(por(9006).marcas, ['ce_imposible']);
  assert.deepEqual(por(9007).marcas, ['hum_vol_imposible']);
  assert.equal(por(9008).hum_vol, null);
  assert.deepEqual(por(9008).marcas, []);
  assert.equal(por(9001).instante, '2026-12-22T02:30:00.000Z');
  const c = contar(sensores);
  assert.deepEqual(c.por_estado, { activo: 4, espera: 1, inactivo: 1, desinstalado: 2 });
  assert.equal(c.imposibles, 4);
  assert.equal(c.activos_utiles, 2);
  assert.equal(c.activos_imposibles, 2);
  // la más nueva ÚTIL de un activo es la de las 02:30: la de las 06:00 (−31,7 °C) no cuenta
  assert.equal(new Date(c.ultima_util_ms).toISOString(), '2026-12-22T02:30:00.000Z');
});

test('② la tabla con otra forma no se lee como vacía-y-tranquila', () => {
  assert.equal(leerTabla('<html>mantenimiento</html>', LEIDO).formato, 'no_es_json');
  assert.equal(leerTabla('{"datos": []}', LEIDO).formato, 'formato_cambiado');
  assert.equal(leerTabla('{"rows": [{"id": 1}]}', LEIDO).formato, 'formato_cambiado');
});

test('② la serie se pide sólo a los activos, una vez por sitio y profundidad', () => {
  const { sensores } = leerTabla(TABLA, LEIDO);
  const l = sensoresParaSerie(sensores);
  assert.deepEqual(l.map((s) => s.rid), [9001, 9002, 9003, 9004]);
  const dup = sensoresParaSerie([...sensores, { ...sensores[0], rid: 9999 }]);
  assert.equal(dup.length, 4);
});

test('② la serie CSV: instantes UTC, QC y crudo', () => {
  const s = leerSerieCsv(SERIE, LEIDO);
  assert.equal(s.formato, 'ok');
  assert.equal(s.lecturas.length, 6);
  assert.ok(s.lecturas.every((x) => x.util));
  assert.equal(s.lecturas[0].instante, '2026-12-19T16:30:15.000Z');
  assert.equal(s.lecturas[0].hum_vol, 0.237);
  assert.equal(s.lecturas[0].temp_suelo_c, 23.7);
  const mala = leerSerieCsv(SERIE + '2026-12-20 03:00:15+00:00,-0.03,38.2,0\n', LEIDO);   // control negativo
  assert.deepEqual(mala.lecturas.at(-1).marcas, ['hum_vol_imposible']);
  assert.equal(mala.lecturas.at(-1).util, false);
  assert.equal(leerSerieCsv('a,b\n1,2', LEIDO).formato, 'formato_cambiado');
  assert.equal(leerSerieCsv('', LEIDO).formato, 'vacia');
});

// ── ③ el estado propio de la red ──
test('③ frescura de la red: bordes de 26 h y 72 h, y sin tabla', () => {
  const f = (edadH, tablaH = 0) => frescuraRed({ ultima_util_ms: LEIDO - edadH * H, tablaOkMs: LEIDO - tablaH * H }, LEIDO);
  assert.equal(f(25.99), 'al_dia');
  assert.equal(f(26), 'atrasada');
  assert.equal(f(71.99), 'atrasada');
  assert.equal(f(72), 'callada');
  assert.equal(f(1, 3.01), 'sin_tabla');               // la tabla no se lee hace más de 3 h: no se dice «al día»
  assert.equal(frescuraRed({ ultima_util_ms: null, tablaOkMs: LEIDO }, LEIDO), 'callada');
  assert.equal(frescuraRed({ ultima_util_ms: LEIDO, tablaOkMs: NaN }, LEIDO), 'sin_tabla');
});

test('③ la línea del resumen de las 9: sólo cantidades, sin sitios', () => {
  const { sensores } = leerTabla(TABLA, LEIDO);
  const e = estadoNuevo(null, { ahoraMs: LEIDO, tabla: { ok: true, conteo: contar(sensores), firma: 'x' } });
  const l = lineaResumen(e, LEIDO + 2 * H);
  assert.match(l, /^CONAE \(sondas de suelo\): al día · tabla leída hace 2 h · la lectura útil más nueva de un activo tiene 12 h/);
  assert.match(l, /4 activos, 1 en espera, 1 inactivos, 2 desinstalados/);
  assert.match(l, /2 activo\(s\) con lecturas imposibles \(marcadas, no se usan\)/);
  assert.doesNotMatch(l, /Prueba|-3\d\./);
  assert.match(lineaResumen(null, LEIDO), /sin estado todavía/);
});

// ── ④ la corrida, sin red ──
function fetchFalso(guion = {}) {
  const pedidos = [];
  const fn = async (url, op) => {
    pedidos.push({ url, ua: op.headers['User-Agent'] });
    const esTabla = url === URL_TABLA;
    const st = (esTabla ? guion.tabla : guion.serie)?.(pedidos.length) ?? 200;
    const cuerpo = esTabla ? TABLA : SERIE;
    return new Response(st === 200 ? cuerpo : 'x', { status: st, headers: { 'content-type': esTabla ? 'application/json' : 'text/csv' } });
  };
  return { fn, pedidos };
}
const sinPausa = () => { const d = { n: 0, ms: [] }; d.fn = async (ms) => { d.n++; d.ms.push(ms); }; return d; };

test('④ de noche: UN pedido (la tabla), la ronda con la forma del parseo y el estado; sin serie', async () => {
  const dir = temporal(); const al = almacenCarpeta(dir); const F = fetchFalso(); const D = sinPausa();
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: D.fn, ahora: NOCHE });
  assert.equal(F.pedidos.length, 1);
  assert.equal(D.n, 0);
  assert.equal(r.serie, undefined);
  const claves = await al.listar(PREF);
  const ronda = claves.find((k) => /\d{4}\.json$/.test(k));
  assert.equal(ronda, 'estaciones-internas/conae/2026-12-22/0700.json');
  assert.equal(instanteDeClave(ronda), NOCHE);                       // el parseo la ubica en su ventana
  const obj = JSON.parse((await al.leer(ronda)).toString());
  assert.equal(obj.partes.tabla.cuerpo, TABLA);
  assert.match(obj.atribucion, /©CONAE/);
  const e = JSON.parse((await al.leer(PREF + '_estado.json')).toString());
  assert.equal(e.frescura, 'al_dia');
  assert.deepEqual(e.tabla.por_estado, { activo: 4, espera: 1, inactivo: 1, desinstalado: 2 });
  // la misma tabla una hora después NO se vuelve a escribir (firma igual)…
  await correr({ almacen: al, fetchFn: F.fn, dormir: D.fn, ahora: NOCHE + H / 2 });
  assert.equal((await al.listar(PREF)).filter((k) => /\d{4}\.json$/.test(k)).length, 1);
  // …salvo que la última escrita tenga 6 h o más (el parseo mira 8 h)
  await correr({ almacen: al, fetchFn: F.fn, dormir: D.fn, ahora: NOCHE + 6 * H, sinSerie: true });
  assert.equal((await al.listar(PREF)).filter((k) => /\d{4}\.json$/.test(k)).length, 2);
});

test('④ a la mañana: la serie de los activos, de a uno, con pausa ≥ 2 s y UA genérico; una sola vez por día', async () => {
  const dir = temporal(); const al = almacenCarpeta(dir); const F = fetchFalso(); const D = sinPausa();
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: D.fn, ahora: LEIDO });
  assert.equal(F.pedidos.length, 5);                                  // la tabla + 4 activos
  assert.equal(D.n, 4);
  assert.ok(D.ms.every((ms) => ms >= 2000));
  assert.ok(F.pedidos.every((p) => p.ua === UA));
  assert.doesNotMatch(UA, /@|mozilla|chrome|hn/i);                     // genérico: sin nombres, mails ni disfraz de navegador
  assert.equal(F.pedidos[1].url, urlSerie('Sitio Prueba 1', 5, '2026-12-20', '2026-12-22'));
  assert.match(F.pedidos[1].url, /columns=Fecha,Humedad,Temperatura,Conductividad%20Electrica$/);
  assert.equal(r.serie.con_serie, 4);
  assert.equal(r.serie.filas, 24);
  const s = JSON.parse((await al.leer(PREF_SERIE + '2026-12-22.json')).toString());
  assert.equal(s.sensores.length, 4);
  assert.match(s.atribucion, /©CONAE/);
  const F2 = fetchFalso();
  await correr({ almacen: al, fetchFn: F2.fn, dormir: D.fn, ahora: LEIDO + H });
  assert.equal(F2.pedidos.length, 1);                                 // la serie de hoy ya está: sólo la tabla
});

test('④ tope de pedidos por corrida', async () => {
  const al = almacenCarpeta(temporal()); const F = fetchFalso();
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO, tope: 3 });
  assert.equal(F.pedidos.length, 3);
  assert.equal(r.serie.recortada, true);
  assert.ok(TOPE_PEDIDOS <= 30);
});

test('④ 403 en la tabla: se corta en el acto; a la 3.ª corrida seguida, frenada (0 pedidos); a las 6 h, UN pedido de prueba', async () => {
  const al = almacenCarpeta(temporal()); const D = sinPausa();
  for (let i = 0; i < 3; i++) {
    const F = fetchFalso({ tabla: () => 403 });
    const r = await correr({ almacen: al, fetchFn: F.fn, dormir: D.fn, ahora: NOCHE + i * H });
    assert.equal(F.pedidos.length, 1);
    assert.equal(r.tabla, 'corte');
    assert.equal(r.cortes_seguidos, i + 1);
  }
  const F = fetchFalso();
  assert.equal((await correr({ almacen: al, fetchFn: F.fn, dormir: D.fn, ahora: NOCHE + 3 * H })).tabla, 'frenada');
  assert.equal(F.pedidos.length, 0);
  const e = JSON.parse((await al.leer(PREF + '_estado.json')).toString());
  assert.equal(e.frescura, 'sin_tabla');                              // nunca se leyó bien: no figura «al día»
  const Fp = fetchFalso({ tabla: () => 403 });
  await correr({ almacen: al, fetchFn: Fp.fn, dormir: D.fn, ahora: NOCHE + 2 * H + 6 * H });
  assert.equal(Fp.pedidos.length, 1);                                 // la prueba: un pedido, y sigue frenada
});

test('④ 5xx repetidos en la serie: al 2.º seguido se corta y la serie no se da por hecha', async () => {
  const al = almacenCarpeta(temporal()); const F = fetchFalso({ serie: () => 503 });
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO });
  assert.equal(F.pedidos.length, 3);                                  // tabla + 2 series con 503
  assert.equal(r.serie.corte, 'corte');
  const s = JSON.parse((await al.leer(PREF_SERIE + '2026-12-22.json')).toString());   // no hecha: queda qué falta (n3 v2)
  assert.equal(s.completa, false);
  assert.equal(s.faltan.length, 4);
  assert.equal(s.sensores.length, 0);
  const F2 = fetchFalso({ serie: (n) => (n === 2 ? 503 : 200) });     // control negativo: un 5xx suelto no corta
  const al2 = almacenCarpeta(temporal());
  const r2 = await correr({ almacen: al2, fetchFn: F2.fn, dormir: sinPausa().fn, ahora: LEIDO });
  assert.equal(r2.serie.corte, null);
  assert.equal(r2.serie.fallidos, 1);
  assert.equal(r2.serie.con_serie, 3);
});

test('④ el resumen que va al log público: sólo cantidades (sin sitios, coordenadas ni URLs)', async () => {
  const al = almacenCarpeta(temporal());
  const r = await correr({ almacen: al, fetchFn: fetchFalso().fn, dormir: sinPausa().fn, ahora: LEIDO });
  const txt = JSON.stringify(soloCantidades(r));
  assert.doesNotMatch(txt, /Prueba|-3\d\.\d|http|conae\.gov/);
  assert.throws(() => soloCantidades({ sitio: 'Sitio Prueba 1' }));
  assert.throws(() => soloCantidades({ lat: '-33.510' }));
  assert.throws(() => soloCantidades({ url: 'https://x' }));
  assert.throws(() => soloCantidades({ sitios: ['a'] }));
});

// ── ⑤ el workflow (va como .yml.txt: el token de pc-nanci no tiene el permiso «workflow») ──
test('⑤ el workflow: cada hora, con llave, sin imprimir secretos y con lo justo del repo', () => {
  const t = fs.readFileSync(path.join(DIR, 'conae-sondas.workflow.yml.txt'), 'utf8');
  assert.match(t, /^name: colector-conae-sondas$/m);
  assert.match(t, /- cron: '37 \* \* \* \*'/);
  assert.match(t, /workflow_dispatch:/);
  assert.match(t, /if: \$\{\{ vars\.CONAE_SONDAS_ON == 'si' \}\}/);
  assert.match(t, /contents: read/);
  assert.doesNotMatch(t, /echo .*secrets|set -x/);
  for (const d of ['conae-sondas', 'estaciones-privadas', 'sipan-alto-valle/lib', 'estaciones-parseo']) assert.match(t, new RegExp('^\\s+' + d + '$', 'm'));
  assert.ok(!fs.existsSync(path.join(DIR, '..', '.github', 'workflows', 'conae-sondas.yml')));   // lo instala el maker
});

// ── ⑥ arreglos de la revisión n3 de Codex (NO ENTRA de c0426f2) ──
const leerSerieDia = async (al) => JSON.parse((await al.leer(PREF_SERIE + '2026-12-22.json')).toString());

test('⑥ un 5xx aislado en la serie: NO queda terminada; la próxima corrida pide SÓLO el que falta', async () => {
  const al = almacenCarpeta(temporal());
  const F = fetchFalso({ serie: (n) => (n === 3 ? 503 : 200) });     // el 2.º sensor falla, los demás andan
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO });
  assert.equal(r.serie.fallidos, 1);
  const s = await leerSerieDia(al);
  assert.equal(s.completa, false);
  assert.equal(s.faltan.length, 1);
  assert.equal(s.sensores.length, 3);
  const falta = s.faltan[0];
  const F2 = fetchFalso();
  const r2 = await correr({ almacen: al, fetchFn: F2.fn, dormir: sinPausa().fn, ahora: LEIDO + H });
  assert.equal(F2.pedidos.length, 2);                                  // la tabla + el que faltaba
  assert.equal(F2.pedidos[1].url, urlSerie(falta.sitio, falta.prof_cm, s.desde, s.hasta));
  assert.equal(r2.serie.pendientes, 1);
  const s2 = await leerSerieDia(al);
  assert.equal(s2.completa, true);
  assert.deepEqual(s2.faltan, []);
  assert.equal(s2.sensores.length, 4);
  const F3 = fetchFalso();
  await correr({ almacen: al, fetchFn: F3.fn, dormir: sinPausa().fn, ahora: LEIDO + 2 * H });
  assert.equal(F3.pedidos.length, 1);                                  // ahora sí está terminada
});

test('⑥ el tope de 30 recorta la serie: los que quedan se piden después, sin pasar el tope', async () => {
  const al = almacenCarpeta(temporal());
  const F = fetchFalso();
  await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO, tope: 3 });
  const s = await leerSerieDia(al);
  assert.equal(s.completa, false);
  assert.equal(s.sensores.length, 2);
  assert.equal(s.faltan.length, 2);
  const F2 = fetchFalso();
  await correr({ almacen: al, fetchFn: F2.fn, dormir: sinPausa().fn, ahora: LEIDO + H, tope: 2 });
  assert.equal(F2.pedidos.length, 2);                                  // tabla + 1: respeta el tope
  assert.equal((await leerSerieDia(al)).faltan.length, 1);
  const F3 = fetchFalso();
  await correr({ almacen: al, fetchFn: F3.fn, dormir: sinPausa().fn, ahora: LEIDO + 2 * H, tope: 3 });
  assert.equal(F3.pedidos.length, 2);
  const s3 = await leerSerieDia(al);
  assert.equal(s3.completa, true);
  assert.equal(new Set(s3.sensores.map((x) => x.sitio + '|' + x.prof_cm)).size, 4);
});

test('⑥ lineaResumen recalcula la frescura con ahoraMs (nunca la guardada)', () => {
  const e = estadoNuevo(null, { ahoraMs: LEIDO, tabla: { ok: true, firma: 'f', conteo: contar(leerTabla(TABLA, LEIDO).sensores) } });
  assert.equal(e.frescura, 'al_dia');
  assert.match(lineaResumen(e, LEIDO + H), /^CONAE \(sondas de suelo\): al día/);
  assert.match(lineaResumen(e, LEIDO + 4 * H), /^CONAE \(sondas de suelo\): sin tabla/);   // el colector dejó de correr
  const viejo = { ...e, tabla: { ...e.tabla, ultima_ok: new Date(LEIDO + 40 * H).toISOString() } };
  assert.match(lineaResumen(viejo, LEIDO + 41 * H), /: (atrasada|callada)/);
  assert.match(lineaResumen({ ...e, frescura: 'al_dia', tabla: { ...e.tabla, ultima_util: null } }, LEIDO), /: callada/);
});

test('⑥ los cortes de la serie se acumulan aparte: la tabla con 200 no los borra; a la 3.ª, la serie frena', async () => {
  const al = almacenCarpeta(temporal());
  for (let i = 0; i < 3; i++) {
    const F = fetchFalso({ serie: () => 429 });
    const r = await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO + i * H });
    assert.equal(F.pedidos.length, 2);                                 // la tabla + el primer 429
    assert.equal(r.serie.cortes_seguidos, i + 1);
  }
  const m = JSON.parse((await al.leer(PREF + '_cortes-serie.json')).toString());
  assert.equal(m.seguidos, 3);
  assert.equal(await al.leer(PREF + '_cortes.json'), null);           // la tabla está sana: su marca, limpia
  const F = fetchFalso();
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO + 3 * H });
  assert.equal(F.pedidos.length, 1);                                   // sólo la tabla: la serie está frenada
  assert.equal(r.serie_estado, 'frenada');
  // a las 6 h de la última prueba: UN pedido de serie, y si contesta bien la marca se levanta
  const Fp = fetchFalso();
  const rp = await correr({ almacen: al, fetchFn: Fp.fn, dormir: sinPausa().fn, ahora: LEIDO + 2 * H + 6 * H });
  assert.equal(Fp.pedidos.length, 2);                                  // tabla + UNA serie de prueba
  assert.equal(rp.serie.prueba_marca, true);
  assert.equal(JSON.parse((await al.leer(PREF + '_cortes-serie.json')).toString()).seguidos, 0);
});

test('⑥ prueba de la marca de la tabla: la corrida hace UN pedido y nada más, aunque la tabla conteste bien', async () => {
  const al = almacenCarpeta(temporal());
  for (let i = 0; i < 3; i++) await correr({ almacen: al, fetchFn: fetchFalso({ tabla: () => 403 }).fn, dormir: sinPausa().fn, ahora: LEIDO + i * H });
  const F = fetchFalso();
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO + 2 * H + 6 * H });
  assert.equal(F.pedidos.length, 1);
  assert.equal(r.prueba_marca, true);
  assert.equal(r.serie, undefined);
  assert.equal(JSON.parse((await al.leer(PREF + '_cortes.json')).toString()).seguidos, 0);   // levantada
  const F2 = fetchFalso();
  await correr({ almacen: al, fetchFn: F2.fn, dormir: sinPausa().fn, ahora: LEIDO + 9 * H });
  assert.equal(F2.pedidos.length, 5);                                  // la siguiente ya es normal
});

test('⑥ instanteUtc: un día que no existe en el mes no se normaliza al mes siguiente', () => {
  assert.ok(Number.isNaN(instanteUtc('2026-02-31 10:00')));
  assert.ok(Number.isNaN(instanteUtc('2026-04-31 10:00')));
  assert.ok(Number.isNaN(instanteUtc('2027-02-29 10:00')));
  assert.equal(instanteUtc('2028-02-29 10:00'), Date.UTC(2028, 1, 29, 10));
  assert.equal(instanteUtc('2026-12-31 23:59'), Date.UTC(2026, 11, 31, 23, 59));
});

test('⑥ la CE sola no hace útil una lectura (igual que el mapa, hn-agro#160): hace falta humedad o temperatura', () => {
  const t0 = LEIDO - H;
  assert.equal(controlar({ instante: t0, ce: 0.05 }, LEIDO).util, false);
  assert.equal(controlar({ instante: t0, ce: 0.05, hum_vol: 0.2 }, LEIDO).util, true);
  assert.equal(controlar({ instante: t0, ce: 0.05, temp_suelo_c: 20 }, LEIDO).util, true);
});

// ── ⑦ segunda vuelta de Codex (n3 v2) ──
const MANTENIMIENTO = '<!doctype html><html><body><h1>Sitio en mantenimiento</h1></body></html>';
function fetchGuion(respuestaSerie) {
  const pedidos = [];
  const fn = async (url) => {
    pedidos.push(url);
    if (url === URL_TABLA) return new Response(TABLA, { status: 200, headers: { 'content-type': 'application/json' } });
    const [st, cuerpo] = respuestaSerie(pedidos.length);
    return new Response(cuerpo, { status: st, headers: { 'content-type': 'text/html' } });
  };
  return { fn, pedidos };
}

test('⑦ una página de mantenimiento con 200 NO es una serie recibida: el sensor queda en faltan', async () => {
  const al = almacenCarpeta(temporal());
  const F = fetchGuion((n) => (n === 2 ? [200, MANTENIMIENTO] : [200, SERIE]));   // el 1.er sensor recibe la página
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO });
  const s = await leerSerieDia(al);
  assert.equal(s.completa, false);
  assert.equal(s.faltan.length, 1);
  assert.equal(s.sensores.length, 3);
  assert.ok(s.sensores.every((x) => x.formato === 'ok'));
  assert.equal(r.serie.formato_invalido, 1);
  // y una respuesta vacía con 200, igual
  const al2 = almacenCarpeta(temporal());
  await correr({ almacen: al2, fetchFn: fetchGuion(() => [200, '']).fn, dormir: sinPausa().fn, ahora: LEIDO });
  const s2 = await leerSerieDia(al2);
  assert.equal(s2.completa, false);
  assert.equal(s2.faltan.length, 4);
  assert.equal(s2.sensores.length, 0);
});

test('⑦ el 2.º 5xx seguido corta EN ESE MISMO pedido, aunque sea el último pendiente; la corrida no queda ok', async () => {
  const al = almacenCarpeta(temporal());
  // 1.ª corrida: los 2 primeros bien, el 3.º y 4.º fallan con 5xx → el 4.º es el último y ahí llega el corte
  const F = fetchGuion((n) => (n >= 4 ? [503, 'x'] : [200, SERIE]));
  const r = await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO });
  assert.equal(F.pedidos.length, 5);
  assert.equal(r.serie.corte, 'corte');
  assert.equal(r.serie.cortes_seguidos, 1);
  assert.equal(JSON.parse((await al.leer(PREF + '_cortes-serie.json')).toString()).seguidos, 1);
  const s = await leerSerieDia(al);
  assert.equal(s.completa, false);
  assert.equal(s.faltan.length, 2);
});

test('⑦ si ningún pedido de la serie anda, se guarda igual qué falta', async () => {
  const al = almacenCarpeta(temporal());
  await correr({ almacen: al, fetchFn: fetchGuion(() => [404, 'no']).fn, dormir: sinPausa().fn, ahora: LEIDO });
  const s = await leerSerieDia(al);
  assert.equal(s.completa, false);
  assert.equal(s.faltan.length, 4);
  assert.equal(s.sensores.length, 0);
});

// ── ⑧ tercera vuelta de Codex (n3 v3) ──
test('⑧ un CSV con encabezado válido y CERO filas es «sin_filas»: el sensor queda en faltan con su motivo', async () => {
  const CAB = SERIE.split(/\r?\n/)[0] + '\n';
  assert.equal(leerSerieCsv(CAB, LEIDO).formato, 'sin_filas');
  const al = almacenCarpeta(temporal());
  const F = fetchGuion((n) => (n === 5 ? [200, CAB] : [200, SERIE]));   // el ÚLTIMO pendiente llega sin filas
  await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO });
  const s = await leerSerieDia(al);
  assert.equal(s.completa, false);
  assert.equal(s.faltan.length, 1);
  assert.equal(s.faltan[0].motivo, 'sin_filas');
  assert.equal(s.sensores.length, 3);
  // los otros motivos también quedan anotados
  const al2 = almacenCarpeta(temporal());
  await correr({ almacen: al2, fetchFn: fetchGuion((n) => (n === 2 ? [200, MANTENIMIENTO] : n === 3 ? [404, 'no'] : [200, SERIE])).fn,
    dormir: sinPausa().fn, ahora: LEIDO });
  assert.deepEqual((await leerSerieDia(al2)).faltan.map((x) => x.motivo).sort(), ['formato_cambiado', 'http 404']);
});

test('⑧ una tabla con rows: [] no es «ok»: la corrida es «tabla_vacia» y el estado previo queda', async () => {
  assert.equal(leerTabla('{"rows":[]}', LEIDO).formato, 'tabla_vacia');
  const al = almacenCarpeta(temporal());
  await correr({ almacen: al, fetchFn: fetchFalso().fn, dormir: sinPausa().fn, ahora: NOCHE });
  const antes = JSON.parse((await al.leer(PREF + '_estado.json')).toString());
  const vacia = async (url) => new Response(url === URL_TABLA ? '{"rows":[]}' : SERIE, { status: 200 });
  const r = await correr({ almacen: al, fetchFn: vacia, dormir: sinPausa().fn, ahora: LEIDO });
  assert.equal(r.tabla, 'tabla_vacia');
  assert.equal(r.serie, undefined);
  const e = JSON.parse((await al.leer(PREF + '_estado.json')).toString());
  assert.equal(e.tabla.error, 'tabla_vacia');
  assert.equal(e.tabla.ultima_ok, antes.tabla.ultima_ok);              // no se borra lo que ya sabíamos
  assert.deepEqual(e.tabla.por_estado, antes.tabla.por_estado);
  assert.equal(e.tabla.sensores, antes.tabla.sensores);
  assert.equal((await al.listar(PREF)).filter((k) => /\d{4}\.json$/.test(k)).length, 1);   // no se escribe una ronda vacía
});

// ── ⑨ cuarta vuelta de Codex (n3 v4): un sensor sale de `faltan` SÓLO con ≥1 lectura útil ──
test('⑨ regla inversa: sólo una serie con ≥1 lectura útil saca al sensor de faltan; todo lo demás queda con su motivo', async () => {
  const cab = SERIE.split(/\r?\n/)[0];
  const cols = cab.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
  const fila = (o) => cols.map((k) => (k === 'Fecha' ? '2026-12-22 10:00:00+00:00' : k === 'Humedad' ? (o.h ?? '')
    : k === 'Temperatura' ? (o.t ?? '') : k === 'Conductividad Electrica' ? (o.ce ?? '') : '')).join(',');
  const casos = [
    ['sin filas', cab + '\n', 'sin_filas'],
    ['filas con fecha y mediciones vacías', cab + '\n' + fila({}) + '\n' + fila({}) + '\n', 'sin_lecturas_utiles'],
    ['sólo CE', cab + '\n' + fila({ ce: 0.05 }) + '\n', 'sin_lecturas_utiles'],
    ['todo imposible', cab + '\n' + fila({ t: -31.7 }) + '\n' + fila({ h: -0.03 }) + '\n', 'sin_lecturas_utiles'],
    ['formato raro', '<html>mantenimiento</html>', 'formato_cambiado'],
    ['hora adelantada', cab + '\n' + fila({ t: 20, h: 0.2 }).replace('2026-12-22 10:00', '2026-12-23 10:00') + '\n', 'sin_lecturas_utiles'],
    ['control: una lectura útil (sólo humedad)', cab + '\n' + fila({}) + '\n' + fila({ h: 0.21 }) + '\n', null],
    ['control: una lectura útil (sólo temperatura)', cab + '\n' + fila({ t: 22.4 }) + '\n', null],
  ];
  for (const [nombre, cuerpo, motivo] of casos) {
    const al = almacenCarpeta(temporal());
    const F = fetchGuion((n) => (n === 5 ? [200, cuerpo] : [200, SERIE]));    // el caso le toca al ÚLTIMO pendiente
    await correr({ almacen: al, fetchFn: F.fn, dormir: sinPausa().fn, ahora: LEIDO });
    const s = await leerSerieDia(al);
    if (motivo) {
      assert.equal(s.completa, false, nombre);
      assert.deepEqual(s.faltan.map((x) => x.motivo), [motivo], nombre);
      assert.equal(s.sensores.length, 3, nombre);
    } else {
      assert.equal(s.completa, true, nombre);
      assert.deepEqual(s.faltan, [], nombre);
      assert.equal(s.sensores.length, 4, nombre);
    }
  }
});

test('⑨ lineaResumen dice «serie de hoy» sólo si la serie es de hoy (fecha AR); si no, la nombra con su fecha', () => {
  const base = estadoNuevo(null, { ahoraMs: LEIDO, tabla: { ok: true, firma: 'f', conteo: contar(leerTabla(TABLA, LEIDO).sensores) },
    serie: { dia: '2026-12-22', completa: false, faltan: 2 } });
  assert.match(lineaResumen(base, LEIDO + H), /la serie de hoy está incompleta \(faltan 2\)/);
  // el 23/12 a las 00:30 ART la serie guardada es la del 22: no es «de hoy»
  const otroDia = Date.parse('2026-12-23T03:30:00Z');
  const l = lineaResumen({ ...base, tabla: { ...base.tabla, ultima_ok: new Date(otroDia).toISOString() } }, otroDia);
  assert.doesNotMatch(l, /serie de hoy/);
  assert.match(l, /la serie del 2026-12-22 quedó incompleta \(faltan 2\)/);
  // a las 23:30 ART del 22 (02:30 UTC del 23) sigue siendo «de hoy»: cuenta la fecha AR, no la UTC
  const tarde = Date.parse('2026-12-23T02:30:00Z');
  assert.match(lineaResumen({ ...base, tabla: { ...base.tabla, ultima_ok: new Date(tarde).toISOString() } }, tarde), /serie de hoy/);
});

// ── ⑩ no saturar: como mucho 2 pedidos de serie por sensor y por día (fecha AR) ──
test('⑩ un sensor con todo imposible se pide 2 veces en el día y no más; la serie no queda completa', async () => {
  const cab = SERIE.split(/\r?\n/)[0];
  const ROTO = cab + '\n2026-12-22 10:00:00+00:00,-0.03,-31.7,0.1\n';
  const al = almacenCarpeta(temporal());
  const urlRoto = urlSerie('Sitio Prueba 1', 5, 'D', 'H').split('&start=')[0];   // el sensor roto, cualquier ventana de días
  let pedidosRoto = 0;
  const fn = async (url) => {
    if (url === URL_TABLA) return new Response(TABLA, { status: 200 });
    if (url.startsWith(urlRoto + '&start=')) { pedidosRoto++; return new Response(ROTO, { status: 200 }); }
    return new Response(SERIE, { status: 200 });
  };
  for (let i = 0; i < 6; i++) await correr({ almacen: al, fetchFn: fn, dormir: sinPausa().fn, ahora: LEIDO + i * H });
  assert.equal(pedidosRoto, 2);
  const s = await leerSerieDia(al);
  assert.equal(s.completa, false);
  assert.equal(s.faltan.length, 1);
  assert.equal(s.faltan[0].motivo, 'sin_lectura_util_hoy');
  assert.equal(s.faltan[0].reintentos_agotados, true);
  assert.equal(s.faltan[0].intentos, 2);
  assert.equal(s.sensores.length, 3);
  // al día siguiente (fecha AR) se vuelve a pedir
  await correr({ almacen: al, fetchFn: fn, dormir: sinPausa().fn, ahora: LEIDO + 24 * H });
  assert.equal(pedidosRoto, 3);
});
