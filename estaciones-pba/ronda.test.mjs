// node --test estaciones-pba/ronda.test.mjs    (sin red y sin R2: todo por parámetro)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { correrRonda, listaDePortada, elegir, PASO_MS, UA, K_FRENO, SITIO } from './ronda.mjs';

const est = (id, red) => ({ id, red, lat: -35, lon: -60, nombre: 'Prueba 1' });
const LISTA = [est('COMIREC-EMA-9001', 'COMIREC'), est('SNIH-9002', 'SNIH'), est('INA-9003', 'INA'), est('CEREAL-9004', 'CEREALES'), est('AMBIENTE-EMA-9005', 'AMBIENTE'), est('COMIREC-EMA-9001', 'COMIREC'), est('../x', 'COMIREC')];
const HTML = (l = LISTA) => `<script>\n    window.MAP_DATA_EMAS = ${JSON.stringify(l)};\n    window.URL_CACHE_GIS = "x";\n</script>`;
const RIO = [{ estado: 'online', fecha: '2026-01-10 12:00:00', metrica: 'nivel de río', nombre: 'Nivel de Río', valor: '1.5 m' }];
const resp = (cuerpo, tipo = 'application/json', status = 200) => new Response(cuerpo, { status, headers: { 'content-type': tipo } });
const memoria = () => { const m = new Map(); return { m, leer: async (k) => m.get(k) ?? null, escribir: async (k, v, { soloSiNoExiste } = {}) => { if (soloSiNoExiste && m.has(k)) return false; m.set(k, v); return true; } }; };

function mundo({ responder, inicio = '2026-01-10T15:10:00Z' } = {}) {
  const w = { t: Date.parse(inicio), urls: [], pausas: [], enCurso: 0, almacen: memoria() };
  w.correr = (o = {}) => correrRonda({ almacen: w.almacen, reloj: () => w.t, dormir: async (ms) => { w.pausas.push(ms); w.t += ms; },
    pedir: async (url, op) => {
      assert.equal(++w.enCurso, 1, 'un pedido por vez');
      await null; w.enCurso--;
      w.urls.push(url); assert.deepEqual(op.headers, { 'User-Agent': UA });
      return (responder && responder(url, w.urls.length)) || (url === SITIO + '/' ? resp(HTML(), 'text/html') : resp(url.includes('map-status') ? JSON.stringify(RIO) : '[]'));
    }, ...o });
  return w;
}
const guardadas = (w) => [...w.almacen.m.keys()].filter((k) => /simparh\/\d{4}-/.test(k));

test('la lista sale de la portada; no se piden las redes que ya bajamos, ni repetidas, ni ids raros', () => {
  assert.equal(listaDePortada(HTML()).length, 7);
  assert.equal(listaDePortada('<html></html>'), null);
  assert.equal(listaDePortada('window.MAP_DATA_EMAS = [{roto];\n'), null);
  assert.deepEqual(elegir(LISTA).map((e) => e.id), ['COMIREC-EMA-9001', 'AMBIENTE-EMA-9005']);
});

test('una ronda: portada + estados + serie de ayer, de a un pedido, con pausa de al menos 3 s y sin nombres nuestros', async () => {
  const w = mundo();
  const r = await w.correr();
  assert.equal(r.ronda, 'completa');
  assert.equal(r.pedidos, 5);
  assert.ok(PASO_MS >= 3000);
  assert.deepEqual(w.pausas, [PASO_MS, PASO_MS, PASO_MS, PASO_MS]);
  assert.doesNotMatch(UA, /hn|agro|satchi|@|Mozilla/i);
  assert.match(w.urls[3], /fecha_inicio=2026-01-09&fecha_fin=2026-01-09/);
  assert.deepEqual(guardadas(w), ['estaciones-internas/simparh/2026-01-10/1510.json']);
  assert.equal(JSON.parse(w.almacen.m.get(guardadas(w)[0])).leido, new Date(w.t).toISOString());
});

test('una vuelta por hora como mucho; en la siguiente, la serie de ayer no se repite', async () => {
  const w = mundo();
  await w.correr();
  const n = w.urls.length;
  assert.deepEqual(await w.correr(), { ronda: 'ya_hecha', pedidos: 0 });
  assert.equal(w.urls.length, n);
  w.t += 3600e3;
  assert.equal((await w.correr()).pedidos, 3);
});

test('antes de las 6 h no se pide la serie de ayer', async () => {
  const r = await mundo({ inicio: '2026-01-10T04:41:00Z' }).correr();
  assert.equal(r.series, 0);
});

for (const st of [403, 429]) test(`${st}: se frena en ese pedido y no se vuelve a pedir nada, ni en las horas siguientes`, async () => {
  const w = mundo({ responder: (u, n) => (n === 3 ? resp('no', 'text/html', st) : null) });
  const r = await w.correr();
  assert.equal(r.ronda, 'freno');
  assert.equal(r.motivo, 'http_' + st);
  assert.equal(w.urls.length, 3);
  assert.ok(w.almacen.m.has(K_FRENO));
  assert.equal(guardadas(w).length, 1);                    // lo que ya había traído se guarda
  w.t += 48 * 3600e3;
  assert.deepEqual(await w.correr(), { ronda: 'frenada', pedidos: 0 });
  assert.equal(w.urls.length, 3);
  // control: sin el freno, sí pide
  w.almacen.m.delete(K_FRENO);
  await w.correr();
  assert.ok(w.urls.length > 3);
});

test('si la serie de una estación falla, el día no se da por hecho y se vuelve a pedir', async () => {
  let falla = true;
  const w = mundo({ responder: (u) => (falla && u.includes('get-chart') ? resp('x', 'text/html', 500) : null) });
  assert.equal((await w.correr()).historia, 'con_faltantes');
  falla = false; w.t += 3600e3;
  assert.equal((await w.correr()).historia, 'completa');
});

test('cinco fallas seguidas cortan la ronda; la portada cambiada o caída no guarda nada', async () => {
  const muchas = Array.from({ length: 20 }, (_, i) => est('COMIREC-EMA-90' + i, 'COMIREC'));
  const w = mundo({ responder: (u) => (u === SITIO + '/' ? resp(HTML(muchas), 'text/html') : resp('x', 'text/html', 500)) });
  const r = await w.correr();
  assert.deepEqual([r.ronda, r.motivo, r.pedidos], ['cortada', 'fallas_seguidas', 6]);
  assert.equal(guardadas(w).length, 0);
  const p = mundo({ responder: () => resp('<html>otra</html>', 'text/html') });
  assert.equal((await p.correr()).motivo, 'portada_cambiada');
  assert.equal(p.urls.length, 1);
});

test('el resumen no lleva nombres, ids ni direcciones (el registro es público)', async () => {
  assert.doesNotMatch(JSON.stringify(await mundo().correr()), /EMA|http|Prueba|-35/);
});

test('el workflow: con la llave apagada no corre, una por hora, y los secretos de escritura no llegan al parseo', () => {
  const t = fs.readFileSync(new URL('./estaciones-pba.workflow.yml.txt', import.meta.url), 'utf8');
  assert.match(t, /\n {4}if: \$\{\{ vars\.ESTACIONES_PBA_ON == 'si' \}\}\n/);
  assert.deepEqual([...t.matchAll(/- cron: '([^']+)'/g)].map((m) => m[1]), ['41 * * * *']);
  assert.match(t, /permissions:\n {2}contents: read\n/);
  const parseo = t.slice(t.indexOf('- name: Parseo'));
  assert.doesNotMatch(parseo, /secrets\.R2_(ACCESS|SECRET)/);
  assert.match(parseo, /ESTACIONES_PARSEO_ON == 'si'/);
  assert.ok(!fs.existsSync(new URL('../.github/workflows/estaciones-pba.yml', import.meta.url)), 'no está instalado: lo instala local');
});
