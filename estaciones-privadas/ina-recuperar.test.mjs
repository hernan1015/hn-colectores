// HN AGRO · volver a pedirle al INA: sin red (servidor falso) y sin R2 (almacén en memoria).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { recuperar, opciones, seriesUtiles, ventanaDe, claveRecuperada, PREF_REC, PAUSA_MS, TOPE_MAX } from './ina-recuperar.mjs';

const AHORA = Date.parse('2026-12-30T16:00:00Z');
const serie = (id, v, x = {}) => ({ id, var: { id: v }, procedimiento: { id: 1 }, date_range: { timeend: '2026-12-30T00:00:00Z' }, otro: 'x'.repeat(50),
  estacion: { id: 'prueba-' + id, nombre: 'P', pais: 'Argentina', public: true, geom: { coordinates: [-60, -30] } }, ...x });
const memoria = (obj = {}) => ({ obj, escritas: [], async leer(k) { return k in obj ? Buffer.from(obj[k]) : null; },
  async escribir(k, c, o = {}) { if (o.soloSiNoExiste && k in obj) return false; this.escritas.push([k, o]); obj[k] = c; return true; } });
/** Un INA falso con 2 tandas de series; `falla(n)` → un status para el pedido n. */
function ina({ falla = () => null, n = 200, vacio = false, vacia = 0 } = {}) {
  const urls = [];
  return { urls, fetchFn: async (url, op) => {
    urls.push(url); assert.equal(op.headers['User-Agent'], 'hn-colector/1.0');
    const st = falla(urls.length); if (st instanceof Error) throw st;
    const cuerpo = url.includes('/series?') ? JSON.stringify(Array.from({ length: n }, (_, i) => serie(i + 1, i % 2 ? 58 : 53)))
      : vacio || urls.length === vacia ? '[]' : JSON.stringify([{ series_id: 1, timestart: '2026-12-28T03:00:00Z', valor: '12' }]);
    return { status: st || 200, headers: { get: () => 'application/json' }, text: async () => cuerpo };
  } };
}
const base = (x) => { const pausas = []; return { pausas, ventana: 'noche', tope: 100, real: true, ahora: () => AHORA, dormir: async (ms) => { pausas.push(ms); }, ...x }; };

test('SECO por defecto: ni un pedido, ni una lectura, ni una escritura', async () => {
  assert.equal(opciones(['--dias', '2026-12-28'], AHORA).real, false);
  const no = () => { throw new Error('no'); };
  const r = await recuperar({ ...base(), real: false, dias: ['2026-12-28', '2026-12-29'], almacen: { leer: no, escribir: no }, fetchFn: no });
  assert.deepEqual([r.modo, r.pedidos, r.pedidos_estimados], ['seco', 0, 9]);
  const p = spawnSync(process.execPath, [fileURLToPath(new URL('./ina-recuperar.mjs', import.meta.url)), '--dias', '2026-12-28'], { encoding: 'utf8', env: { ...process.env, R2_ACCOUNT_ID: '' } });
  assert.equal(p.status, 0); assert.equal(JSON.parse(p.stdout).modo, 'seco');
});

test('real: el listado y 2 pedidos por noche, con pausa; guarda aparte, marcado, y sólo si no existe', async () => {
  const s = ina(), alm = memoria({ 'estaciones-internas/ina/2026-12-28/0311.json': 'la ronda' }), b = base();
  const r = await recuperar({ ...b, dias: ['2026-12-28', '2026-12-29'], almacen: alm, fetchFn: s.fetchFn });
  assert.deepEqual([r.ok, r.guardados, r.pendientes, r.pedidos, s.urls.length], [true, 2, 0, 5, 5]);
  assert.deepEqual(b.pausas, [PAUSA_MS, PAUSA_MS, PAUSA_MS, PAUSA_MS]);
  assert.ok(PAUSA_MS >= 5000);
  assert.match(s.urls[1], /timestart=2026-12-28T01:00:00Z&timeend=2026-12-28T07:30:00Z$/);
  assert.deepEqual(alm.escritas.map(([k, o]) => [k, o.soloSiNoExiste]), [[claveRecuperada('2026-12-28', 'noche'), true], [claveRecuperada('2026-12-29', 'noche'), true]]);
  assert.ok(alm.escritas.every(([k]) => k.startsWith(PREF_REC) && !k.startsWith('estaciones-internas/ina/')));
  assert.equal(alm.obj['estaciones-internas/ina/2026-12-28/0311.json'], 'la ronda');
  const o = JSON.parse(alm.obj[claveRecuperada('2026-12-28', 'noche')]);
  assert.deepEqual([o.recuperado, o.ventana, Object.keys(o.partes)], [true, { desde: '2026-12-28T01:00:00Z', hasta: '2026-12-28T07:30:00Z' }, ['series', 'obs_0', 'obs_1']]);
  assert.doesNotMatch(o.partes.series.cuerpo, /otro|date_range/);
  // repetir no pide nada
  const s2 = ina(); const r2 = await recuperar({ ...base(), dias: ['2026-12-28', '2026-12-29'], almacen: alm, fetchFn: s2.fetchFn });
  assert.deepEqual([r2.ok, r2.ya_estaban, s2.urls.length], [true, 2, 0]);
});

test('403, 429, 5xx o un error de red: frena TODO en ese pedido, sin reintentar, y no guarda el día a medias', async () => {
  for (const [st, motivo] of [[403, 'http 403'], [429, 'http 429'], [503, 'http 503'], [Object.assign(new Error('x'), { name: 'TimeoutError' }), 'timeout']]) {
    const s = ina({ falla: (n) => (n === 5 ? st : null) }), alm = memoria();
    const r = await recuperar({ ...base(), dias: ['2026-12-27', '2026-12-28', '2026-12-29'], almacen: alm, fetchFn: s.fetchFn });
    assert.deepEqual([r.ok, r.freno, r.guardados, r.pendientes, s.urls.length, alm.escritas.length], [false, motivo, 1, 2, 5, 1]);
  }
});

test('el tope corta antes de empezar un día que no entra entero', async () => {
  const s = ina(), alm = memoria();
  const r = await recuperar({ ...base({ tope: 4 }), dias: ['2026-12-28', '2026-12-29'], almacen: alm, fetchFn: s.fetchFn });
  assert.deepEqual([r.freno, r.guardados, r.pedidos, s.urls.length], ['tope_de_pedidos', 1, 3, 3]);
});

test('con la marca de cortes del INA puesta no arranca; un día sin observaciones no se guarda', async () => {
  const s = ina(), alm = memoria({ 'estaciones-internas/ina/_cortes.json': JSON.stringify({ seguidos: 3, actualizado: '2026-12-30T15:00:00Z' }) });
  const r = await recuperar({ ...base(), dias: ['2026-12-28'], almacen: alm, fetchFn: s.fetchFn });
  assert.deepEqual([r.ok, r.freno, s.urls.length], [false, 'ina_con_marca_de_cortes', 0]);
  const v = memoria(); const r2 = await recuperar({ ...base(), dias: ['2026-12-28'], almacen: v, fetchFn: ina({ vacio: true }).fetchFn });
  assert.deepEqual([r2.vacios, r2.guardados, v.escritas.length], [1, 0, 0]);
  // una sola tanda vacía: la noche quedó a medias; no se guarda, sigue pendiente y la siguiente continúa
  const m = memoria(); const r3 = await recuperar({ ...base(), dias: ['2026-12-28', '2026-12-29'], almacen: m, fetchFn: ina({ vacia: 3 }).fetchFn });
  assert.deepEqual([r3.incompletos, r3.vacios, r3.guardados, r3.pendientes, Object.keys(m.obj)], [1, 0, 1, 1, [claveRecuperada('2026-12-29', 'noche')]]);
});

test('las series: temperatura y humedad, argentinas, públicas, medidas y vivas en la ventana', () => {
  const d = ventanaDe('2026-12-28', 'noche').desde;
  const e = serie(9, 53).estacion;
  const ls = [serie(1, 53), serie(2, 58), serie(3, 1), serie(4, 53, { procedimiento: { id: 4 } }), serie(5, 53, { estacion: { ...e, pais: 'Brasil' } }),
    serie(6, 53, { estacion: { ...e, public: false } }), serie(7, 53, { date_range: { timeend: '2026-12-01T00:00:00Z' } })];
  assert.deepEqual(seriesUtiles(ls, d).map((s) => s.id), [1, 2]);
});

test('opciones: fechas de verdad, terminadas, y un tope razonable', () => {
  assert.deepEqual(opciones(['--dias', '2026-12-29, 2026-12-28,2026-12-28'], AHORA).dias, ['2026-12-28', '2026-12-29']);
  for (const a of [[], ['--dias', '2026-02-30'], ['--dias', 'x'], ['--dias', '2026-12-31'], ['--dias', '2026-12-28', '--tope', String(TOPE_MAX + 1)],
    ['--dias', '2026-12-28', '--ventana', 'toString'], ['--nada']]) assert.throws(() => opciones(a, AHORA), undefined, a.join(' '));
  assert.deepEqual(ventanaDe('2026-12-28', 'dia'), { desde: Date.parse('2026-12-28T03:00:00Z'), hasta: Date.parse('2026-12-29T03:00:00Z') });
});

test('el workflow: a mano, seco por defecto, las llaves de R2 sólo en real, y los días que trae pasan las opciones', () => {
  const y = fs.readFileSync(new URL('./ina-recuperar.workflow.yml.txt', import.meta.url), 'utf8');
  assert.match(y, /workflow_dispatch/); assert.doesNotMatch(y, /schedule:|workflow_run|cron/);
  assert.match(y, /options: \[seco, real\]\n +default: seco/);
  for (const l of y.split('\n').filter((x) => /secrets\./.test(x))) assert.match(l, /inputs\.modo == 'real' && secrets\.\w+ \|\| ''/);
  assert.doesNotMatch(y.slice(y.indexOf('run: |')), /\$\{\{/);           // los datos del formulario entran por env
  const dias = /default: '(2026[^']+)'/.exec(y)[1];
  assert.equal(opciones(['--dias', dias], AHORA).dias.length, 20);
});
