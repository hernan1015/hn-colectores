// node --test estaciones-pba/ronda.test.mjs    (sin red y sin R2: todo por parámetro)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { correrRonda, listaDePortada, elegir, enRojo, PASO_MS, UA, K_FRENO, K_ABIERTA, SITIO, MAX_VACIAS, claseSerie, esEstado, sensorDeRio } from './ronda.mjs';
import { NIVEL_INA } from '../estaciones-parseo/fuentes/simparh.mjs';

const est = (id, red) => ({ id, red, lat: -35, lon: -60, nombre: 'Prueba 1' });
const LISTA = [est('COMIREC-EMA-9001', 'COMIREC'), est('SNIH-9002', 'SNIH'), est('INA-9003', 'INA'), est('CEREAL-9004', 'CEREALES'), est('AMBIENTE-EMA-9005', 'AMBIENTE'), est('COMIREC-EMA-9001', 'COMIREC'), est('../x', 'COMIREC')];
const HTML = (l = LISTA) => `<script>\n    window.MAP_DATA_EMAS = ${JSON.stringify(l)};\n    window.URL_CACHE_GIS = "x";\n</script>`;
const RIO = [{ estado: 'online', fecha: '2026-01-10 12:00:00', metrica: 'nivel de río', nombre: 'Nivel de Río', valor: '1.5 m' }];
/** La serie bien formada del día que pide la URL (o del que se diga). */
const serie = (dia, datos = [1.2, 1.4]) => JSON.stringify([{ labels: datos.map((_, i) => `${dia} 0${i}:00`), datasets: [{ data: datos }] }]);
const diaDe = (url) => new URL(url).searchParams.get('fecha_inicio');
const resp = (cuerpo, tipo = 'application/json', status = 200) => new Response(cuerpo, { status, headers: { 'content-type': tipo } });
const memoria = () => { const m = new Map(); return { m, leer: async (k) => m.get(k) ?? null, escribir: async (k, v, { soloSiNoExiste } = {}) => { if (soloSiNoExiste && m.has(k)) return false; m.set(k, v); return true; } }; };

function mundo({ responder, inicio = '2026-01-10T15:10:00Z' } = {}) {
  const w = { t: Date.parse(inicio), urls: [], pausas: [], enCurso: 0, almacen: memoria() };
  w.correr = (o = {}) => correrRonda({ almacen: w.almacen, reloj: () => w.t, dormir: async (ms) => { w.pausas.push(ms); w.t += ms; },
    pedir: async (url, op) => {
      assert.equal(++w.enCurso, 1, 'un pedido por vez');
      await null; w.enCurso--;
      w.urls.push(url); assert.deepEqual(op.headers, { 'User-Agent': UA });
      return (responder && responder(url, w.urls.length)) || (url === SITIO + '/' ? resp(HTML(), 'text/html') : resp(url.includes('map-status') ? JSON.stringify(RIO) : serie(diaDe(url))));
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

/** El almacén, con las escrituras que cumplan `rompe(clave, cuerpo)` fallando como falla R2. */
const romper = (w, rompe) => { const e = w.almacen.escribir; w.almacen.escribir = async (k, v, o) => { if (rompe(k, String(v))) throw new Error('R2 escribir: HTTP 503'); return e(k, v, o); }; return () => { w.almacen.escribir = e; }; };
const abierta = (w) => JSON.parse(w.almacen.m.get(K_ABIERTA));

for (const st of [403, 429]) test(`${st} y R2 no deja guardar el freno: la ronda siguiente no pide nada y sale en rojo`, async () => {
  const w = mundo({ responder: (u, n) => (n === 3 ? resp('no', 'text/html', st) : null) });
  const arreglar = romper(w, (k) => k === K_FRENO);
  const r = await w.correr();
  assert.equal(r.freno_guardado, false);
  assert.ok(!w.almacen.m.has(K_FRENO));
  assert.equal(abierta(w).cerrada, false);
  arreglar(); w.t += 3600e3;                               // R2 ya anda
  const n = w.urls.length, s = await w.correr();
  assert.deepEqual(s, { ronda: 'frenada', motivo: 'ronda_sin_cerrar', pedidos: 0 });
  assert.ok(enRojo(s));
  w.t += 72 * 3600e3;
  assert.equal((await w.correr()).pedidos, 0);
  assert.equal(w.urls.length, n);
  // control: es la marca abierta la que frena; al borrarla a mano, vuelve a pedir
  w.almacen.m.delete(K_ABIERTA);
  await w.correr();
  assert.ok(w.urls.length > n);
});

test('R2 caído del todo después de un 403: tampoco vuelve a pedir', async () => {
  let caido = false;
  const w = mundo({ responder: (u, n) => { if (n !== 3) return null; caido = true; return resp('no', 'text/html', 403); } });
  romper(w, () => caido);
  await assert.rejects(w.correr());
  caido = false; w.t += 3600e3;
  assert.equal((await w.correr()).motivo, 'ronda_sin_cerrar');
  assert.equal(w.urls.length, 3);
});

test('403, y R2 rechaza el freno y el dato pero no la marca: el error no la cierra', async () => {
  const w = mundo({ responder: (u, n) => (n === 3 ? resp('no', 'text/html', 403) : null) });
  const arreglar = romper(w, (k) => k !== K_ABIERTA);
  w.almacen.m.set(K_ABIERTA, JSON.stringify({ cerrada: true }));
  const e = w.almacen.escribir;
  w.almacen.escribir = async (k, v, o) => (k.includes('_rondas-pba') ? true : e(k, v, o));
  await assert.rejects(w.correr());
  assert.equal(abierta(w).cerrada, false);
  arreglar(); w.t += 3600e3;
  assert.equal((await w.correr()).pedidos, 0);
  assert.equal(w.urls.length, 3);
});

test('si el freno sí se guardó, alcanza con borrar el freno', async () => {
  const w = mundo({ responder: (u, n) => (n === 3 ? resp('no', 'text/html', 403) : null) });
  assert.equal((await w.correr()).freno_guardado, true);
  assert.equal(abierta(w).cerrada, true);
  assert.ok(enRojo(await w.correr()));
});

test('un corte común NO deja frenado: timeouts, la portada caída o un dato que R2 rechaza se reintentan a la hora siguiente', async () => {
  let mal = true;
  const w = mundo({ responder: () => { if (mal) throw new Error('timeout'); return null; } });
  assert.equal((await w.correr()).ronda, 'cortada');
  mal = false; w.t += 3600e3;
  assert.equal((await w.correr()).ronda, 'completa');
  const z = mundo();
  const arreglar = romper(z, (k) => /simparh\/\d{4}-/.test(k));
  await assert.rejects(z.correr());
  assert.equal(abierta(z).cerrada, true);
  arreglar(); z.t += 3600e3;
  assert.equal((await z.correr()).ronda, 'completa');
});

test('el runner muere a mitad (o la marca está rota): la siguiente no pide, y avisa en rojo', async () => {
  for (const marca of [JSON.stringify({ desde: 'x', cerrada: false }), '{roto', '[]']) {
    const w = mundo();
    w.almacen.m.set(K_ABIERTA, marca);
    const r = await w.correr();
    assert.equal(r.motivo, 'ronda_sin_cerrar');
    assert.ok(enRojo(r));
    assert.equal(w.urls.length, 0);
  }
  assert.ok(!enRojo({ ronda: 'completa' }) && !enRojo({ ronda: 'ya_hecha' }));
});

test('si no se puede dejar la marca abierta, no sale ningún pedido', async () => {
  const w = mundo();
  romper(w, (k) => k === K_ABIERTA);
  await assert.rejects(w.correr());
  assert.equal(w.urls.length, 0);
});

test('la historia: si falla el ESTADO de una estación, el día queda abierto y después se pide sólo la de ella', async () => {
  let falla = true;
  const w = mundo({ responder: (u) => (falla && u.includes('map-status/AMBIENTE') ? resp('x', 'text/html', 500) : null) });
  const series = () => w.urls.filter((u) => u.includes('get-chart')).map((u) => new URL(u).searchParams.get('ema_id'));
  assert.equal((await w.correr()).historia, 'con_faltantes');
  assert.deepEqual(series(), ['COMIREC-EMA-9001']);
  w.t += 3600e3;                                           // sigue fallando: no se repite la que ya está
  assert.equal((await w.correr()).historia, 'con_faltantes');
  assert.deepEqual(series(), ['COMIREC-EMA-9001']);
  falla = false; w.t += 3600e3;
  assert.equal((await w.correr()).historia, 'completa');
  assert.deepEqual(series(), ['COMIREC-EMA-9001', 'AMBIENTE-EMA-9005']);
  w.t += 3600e3;                                           // control: con el día completo no se pide ninguna más
  assert.equal((await w.correr()).series, 0);
  assert.equal(series().length, 2);
});

const seriesDe = (w) => w.urls.filter((u) => u.includes('get-chart')).map((u) => new URL(u).searchParams.get('ema_id'));
const historia = (w) => JSON.parse(w.almacen.m.get('estaciones-internas/simparh/_historia/2026-01-09.json'));

test('un 200 que no es una serie es una falla: no cuenta como hecha y se vuelve a pedir', async () => {
  for (const mala of ['{roto', '{}', 'null', '[{}]', '[{"labels":["2026-01-09 00:00"],"datasets":[{"data":[]}]}]']) {
    let falla = true;
    const w = mundo({ responder: (u) => (falla && u.includes('ema_id=COMIREC') ? resp(mala) : null) });
    const r = await w.correr();
    assert.deepEqual([r.historia, r.series, r.fallas], ['con_faltantes', 1, 1], mala);
    assert.deepEqual(historia(w).hechas, ['AMBIENTE-EMA-9005']);
    falla = false; w.t += 3600e3;                          // control: cuando contesta bien, se completa pidiendo sólo ésa
    const s = await w.correr();
    assert.deepEqual([s.historia, s.series], ['completa', 1]);
    assert.deepEqual(seriesDe(w), ['COMIREC-EMA-9001', 'AMBIENTE-EMA-9005', 'COMIREC-EMA-9001']);
  }
});

test('una serie vacía, sin valores o de otro día no cuenta como hecha: se pide MAX_VACIAS veces y nunca queda «completa»', async () => {
  for (const vacia of ['[]', serie('2026-01-09', [null, null]), serie('2026-01-08'), serie('2026-01-09', [])]) {
    const w = mundo({ responder: (u) => (u.includes('ema_id=COMIREC') ? resp(vacia) : null) });
    const dichas = [];
    for (let i = 0; i < MAX_VACIAS + 2; i++) { dichas.push((await w.correr()).historia); w.t += 3600e3; }
    assert.deepEqual(dichas, [...Array(MAX_VACIAS - 1).fill('con_faltantes'), 'con_vacias', undefined, undefined]);
    assert.equal(seriesDe(w).filter((x) => x.startsWith('COMIREC')).length, MAX_VACIAS);
    assert.equal(seriesDe(w).filter((x) => x.startsWith('AMBIENTE')).length, 1);
    assert.deepEqual(historia(w).hechas, ['AMBIENTE-EMA-9005']);
    assert.ok(guardadas(w).every((k) => !JSON.parse(w.almacen.m.get(k)).partes['serie:COMIREC-EMA-9001']));
  }
});

test('la serie que tardó en llegar entra en la segunda vuelta', async () => {
  let tarde = true;
  const w = mundo({ responder: (u) => (tarde && u.includes('ema_id=COMIREC') ? resp('[]') : null) });
  assert.equal((await w.correr()).series_vacias, 1);
  tarde = false; w.t += 3600e3;
  const r = await w.correr();
  assert.deepEqual([r.historia, r.series, r.series_vacias], ['completa', 1, 0]);
});

test('un 200 que no es un estado es una falla: no se guarda y el día no se cierra', async () => {
  for (const malo of ['{roto', '{}', '[]', '[null]', '[{"x":1}]']) {
    const w = mundo({ responder: (u) => (u.includes('map-status/AMBIENTE') ? resp(malo) : null) });
    const r = await w.correr();
    assert.deepEqual([r.con_estado, r.fallas, r.historia], [1, 1, 'con_faltantes'], malo);
    assert.equal(JSON.parse(w.almacen.m.get(guardadas(w)[0])).partes['estado:AMBIENTE-EMA-9005'], undefined);
  }
  assert.ok(esEstado(JSON.stringify(RIO)));
  assert.equal(claseSerie(serie('2026-01-09', [0]), '2026-01-09'), 'buena');      // un 0 medido es un dato
});

test('del INA van sólo las que nadie más guarda, y se pide la serie medida, no los promedios', async () => {
  const [[n, medida]] = Object.entries(NIVEL_INA), id = 'INA-' + n;
  assert.deepEqual(elegir([est(id, 'INA'), est('INA-9003', 'INA'), est('SNIH-' + n, 'SNIH'), est('CEREAL-' + n, 'CEREALES')]).map((e) => e.id), [id]);
  const estado = JSON.stringify([{ ...RIO[0], metrica: '99999' }, { ...RIO[0], metrica: medida }]);
  assert.equal(sensorDeRio(estado, id).metrica, medida);
  assert.equal(sensorDeRio(estado, 'COMIREC-EMA-9001'), null);
  const w = mundo({ responder: (u) => (u === SITIO + '/' ? resp(HTML([est(id, 'INA')]), 'text/html') : u.includes('map-status') ? resp(estado) : null) });
  assert.equal((await w.correr()).series, 1);
  assert.equal(new URL(w.urls[2]).searchParams.get('sensor_info'), `0|${medida}|Nivel de Río`);
});

test('la historia: si la ronda que la trae no se pudo guardar, no se da por hecha', async () => {
  const w = mundo();
  const arreglar = romper(w, (k) => /simparh\/\d{4}-/.test(k));
  await assert.rejects(w.correr());
  arreglar(); w.t += 3600e3;
  assert.equal((await w.correr()).series, 2);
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
  const vivo = new URL('../.github/workflows/estaciones-pba.yml', import.meta.url);
  if (fs.existsSync(vivo)) assert.equal(fs.readFileSync(vivo, 'utf8').replace(/\r\n/g, '\n'), fs.readFileSync(new URL('./estaciones-pba.workflow.yml.txt', import.meta.url), 'utf8').replace(/\r\n/g, '\n'), 'instalado, tiene que ser igual al .txt');
});
