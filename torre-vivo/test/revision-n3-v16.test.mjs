// Tests de la revisión n3 v16 de Codex: `esperados` cuenta sólo lo procesado en la página de /pendientes, y un listado
// CORTADO deja a la torre «no evaluada» en la ronda del robot (sin cerrar, sin «sin urgencias», sin QC). Fallan con
// a450748 (inventario) y con 84138fc (robot, que trae el mismo robot-torres.mjs).
// Correr: node --test torre-vivo/test/revision-n3-v16.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendientes } from '../lib/inventario.mjs';
import { ronda } from '../robot-torres.mjs';
import { entorno, carpeta } from './ayuda.mjs';

const H = 3600e3, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);

test('v16 /pendientes con 2 faltantes y limite=1: esperados cuenta 1 (lo procesado en la página), no 2', async () => {
  const c = carpeta();
  try {
    const p = await pendientes(c.almacen, 'torre-a', { ahoraMs: T0 + MEDIA + 2 * MEDIA + 10 * 60e3, crudo: false, altaMs: T0, limite: 1 });
    assert.equal(p.faltan.length, 1);
    assert.equal(p.hay_mas, true);
    assert.equal(p.esperados, 1, JSON.stringify(p));
  } finally { c.borrar(); }
});

test('v16 un LISTADO CORTADO en la ronda: la torre queda NO EVALUADA, su abierta sigue abierta y el resumen lo dice (ni «sin urgencias» ni QC)', async () => {
  const c = carpeta();
  try {
    const ahoraMs = T0 + 12 * H;
    for (let i = 0; i < 520; i++) await c.almacen.escribir(`torres/torre-a/resumen/2018-12-01/basura-${i}.csv`, Buffer.from('x'));
    const r = await ronda({ almacen: c.almacen, env: entorno(), ahoraMs, torres: ['torre-a'], memoria: { abiertas: { 'torre-a': ['bateria'] } } });
    const x = r.resultados.find((y) => y.torre === 'torre-a');
    assert.ok(x.listadoIncompleto, 'no marcó el listado incompleto');
    assert.deepEqual(x.evaluadas, []);
    assert.ok(r.memoria.abiertas['torre-a'].includes('bateria'), 'cerró la abierta con datos parciales');
    const txt = r.lineas.join('\n');
    assert.match(txt, /torre-a: NO EVALUADA: listado incompleto/);
    assert.doesNotMatch(txt, /sin urgencias|nada urgente/);
    assert.doesNotMatch(txt, /QC[^\n]*%/);
  } finally { c.borrar(); }
});
