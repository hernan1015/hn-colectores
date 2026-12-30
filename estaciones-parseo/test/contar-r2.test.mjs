// HN AGRO · estaciones-parseo · el conteo de días guardados en R2 (contar-r2.mjs). Todo sintético, sin red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contar, contarRed } from '../contar-r2.mjs';
import { FUENTES } from '../fuentes/index.mjs';

const siga = FUENTES.find((f) => f.id === 'siga'), wl = FUENTES.find((f) => f.id === 'weatherlink');
const P = 'estaciones-internas/';
const v = { desde: '2026-01-08', hasta: '2026-01-11' };

test('cuenta días ARG con ronda, los que faltan y los incompletos; la mini-ronda no suma horas', () => {
  const ks = [];
  for (let h = 0; h < 24; h++) ks.push(`${P}siga/2026-01-08/${String((h + 3) % 24).padStart(2, '0')}11.json`);
  ks.push(`${P}siga/2026-01-08/0321.json`, `${P}siga/2026-01-10/0111.json`, `${P}siga/2026-01-07/1211.json`, `${P}siga/_cortes.json`);
  const r = contarRed(ks, siga, v);
  assert.deepEqual([r.primero, r.ultimo, r.dias, r.dias_con_dato, r.horas], ['2026-01-08', '2026-01-10', 4, 2, 25]);
  assert.deepEqual(r.dias_sin_dato, ['2026-01-09', '2026-01-11']);
  assert.deepEqual(r.dias_incompletos, { '2026-01-10': 1 });
});

test('CONTROL NEGATIVO: un día con sólo el índice de WeatherLink NO es un día con dato; ni una red se cuenta en otra', () => {
  const r = contarRed([`${P}weatherlink/indices/2026-01-09.json`, `${P}weatherlink/2026-01-10/1211.jsonl`, `${P}siga/2026-01-11/1211.json`], wl, v);
  assert.equal(r.dias_con_dato, 1);
  assert.deepEqual(r.dias_sin_dato, ['2026-01-08', '2026-01-09', '2026-01-11']);
  assert.equal(contarRed([], wl, v).primero, null);
});

test('un LIST por red y ningún GET', async () => {
  let n = 0;
  const r = await contar({ almacen: { listar: async () => { n++; return []; }, leer: () => { throw new Error('no se lee'); } }, ...v });
  assert.equal(n, FUENTES.length);
  assert.equal(Object.keys(r).length, FUENTES.length);
});
