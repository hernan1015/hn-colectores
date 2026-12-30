// Tests de la revisión n3 v17 de Codex: los CONTADORES de /sin-dato cuentan lo efectivamente escrito (reintento → 0,
// repetido en el pedido → 1), y una torre con el listado CORTADO no actualiza su línea de base ni entra en la referencia
// de CO₂ de las demás. Fallan con 9041c45 (receptor y robot; a3b26a5 trae el mismo torre-vivo).
// Correr: node --test torre-vivo/test/revision-n3-v17.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manejar } from '../lib/receptor.mjs';
import { escribirResumen, nombreResumen, leerNombre, claveDe } from '../lib/formato.mjs';
import { lineaDeBase } from '../lib/fallas.mjs';
import { ronda } from '../robot-torres.mjs';
import { entorno, carpeta, cab, serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const post = (ruta, cuerpo) => ({ metodo: 'POST', ruta, headers: cab('torre-a'), cuerpo: Buffer.from(JSON.stringify(cuerpo)) });
const nombre = nombreResumen('torre-a', T0 + 1800e3);

test('v17 /sin-dato: el mismo nombre dos veces en el pedido anota 1; el reintento anota 0 y dice ya_existian 1', async () => {
  const c = carpeta();
  try {
    const AHORA = T0 + 2 * DIA;
    const r1 = await manejar(post('/torre/v1/sin-dato', { nombres: [nombre, nombre] }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA });
    assert.equal(r1.status, 200);
    const b1 = r1.cuerpo;
    assert.equal(b1.anotados, 1, JSON.stringify(b1));
    assert.equal(b1.ya_existian, 0, JSON.stringify(b1));            // el repetido no «ya existía»: es el mismo pedido
    assert.equal(b1.repetidos, 1, JSON.stringify(b1));
    const r2 = await manejar(post('/torre/v1/sin-dato', { nombres: [nombre] }), { almacen: c.almacen, env: entorno(), ahoraMs: AHORA });
    const b2 = r2.cuerpo;
    assert.equal(b2.anotados, 0, JSON.stringify(b2));
    assert.equal(b2.ya_existian, 1, JSON.stringify(b2));
    assert.equal((await c.almacen.listar('torres/torre-a/sin-dato/')).length, 1);
  } finally { c.borrar(); }
});

async function sembrar(c, torre, filas) {
  for (const f of filas) await c.almacen.escribir(claveDe(leerNombre(nombreResumen(torre, f.ms))), Buffer.from(escribirResumen(torre, [f])));
}
const basura = async (c, torre, dia) => { for (let i = 0; i < 520; i++) await c.almacen.escribir(`torres/${torre}/resumen/${dia}/basura-${i}.csv`, Buffer.from('x')); };

test('v17 listado CORTADO: la torre NO arma su línea de base con filas parciales', async () => {
  const c = carpeta();
  try {
    await sembrar(c, 'torre-a', serieSana(4, T0));
    await basura(c, 'torre-a', '2018-12-04');
    const r = await ronda({ almacen: c.almacen, env: entorno({ 'torre-a': { alta: new Date(T0).toISOString() } }), ahoraMs: T0 + 4 * DIA + 10 * H, torres: ['torre-a'], memoria: {} });
    assert.ok(r.resultados[0].listadoIncompleto, 'no marcó el listado incompleto');
    assert.equal(r.memoria.bases['torre-a'], undefined, 'armó la línea de base con un listado cortado');
  } finally { c.borrar(); }
});

test('v17 listado CORTADO en torre-a: no entra en la referencia de CO₂ de torre-b (deriva-co2 queda no evaluada, sin falla)', async () => {
  const c = carpeta();
  try {
    const desde = T0, ahoraMs = T0 + 4 * DIA + 15 * 60e3;
    const sanaB = serieSana(4, desde);
    const base = lineaDeBase(sanaB.filter((f) => f.ms <= desde + 3 * DIA));
    await sembrar(c, 'torre-a', serieSana(4, desde));                                     // CO₂ normal…
    await basura(c, 'torre-a', '2018-12-04');                                             // …pero el listado se corta
    await sembrar(c, 'torre-b', serieSana(4, desde, (f, t) => { if (t > ahoraMs - 2 * DIA) f.CO2 += 60; }));   // torre-b se corrió +60
    const env = entorno({ 'torre-a': { alta: new Date(T0).toISOString() }, 'torre-b': { alta: new Date(T0).toISOString() } });
    const r = await ronda({ almacen: c.almacen, env, ahoraMs, torres: ['torre-a', 'torre-b'], memoria: { bases: { 'torre-b': base } } });
    const b = r.resultados.find((y) => y.torre === 'torre-b');
    const codigos = (xs) => (xs || []).map((x) => (typeof x === 'string' ? x : x.codigo));
    assert.ok(!codigos(b.fallas).includes('deriva-co2'), 'usó el CO₂ de una torre con el listado cortado como referencia: ' + JSON.stringify(codigos(b.fallas)));
    assert.ok(codigos(b.noEvaluadas).includes('deriva-co2'), 'deriva-co2 debería quedar no evaluada (sin red): ' + JSON.stringify(b.noEvaluadas));
  } finally { c.borrar(); }
});
