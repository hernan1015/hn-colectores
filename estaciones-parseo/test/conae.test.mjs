// HN AGRO · estaciones-parseo · la fuente CONAE (red CONAE_SH) contra su fixture SINTÉTICA (la forma real de la tabla de la
// CONAE; ids 9001…, «Prueba N», coordenadas redondas dentro de la caja inventada).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ronda, RAIZ } from './ayuda.mjs';
import conae, { idSitio, RED } from '../fuentes/conae.mjs';
import { FUENTES, REDES } from '../fuentes/index.mjs';

const r = conae.leer(ronda('conae/2026-01-10/1511.json'));
const est = (n) => r.estaciones.find((e) => e.nombre === 'Prueba ' + n);

test('CONAE: una estación por SITIO, con los sensores instalados en metadatos.conae', () => {
  assert.equal(r.red, RED);
  assert.equal(RED, 'CONAE_SH');
  assert.equal(r.estaciones.length, 4);                    // la de lat 12,5 queda afuera (no es de la Argentina)
  assert.deepEqual(r.descartadas, { sin_coordenadas: 1 });
  const e1 = est(1);
  assert.equal(e1.estacion_id, 's-prueba-1');
  assert.equal(e1.activa, true);
  assert.equal(e1.metadatos.conae.estado, 'activo');
  assert.equal(e1.metadatos.conae.desinstalados, 1);
  assert.deepEqual(e1.metadatos.conae.sensores.map((s) => s.prof_cm), [5, 50]);   // el desinstalado no se lista
  assert.match(e1.metadatos.atribucion, /©CONAE/);
});

test('CONAE: NINGUNA lectura a estaciones_lecturas (es suelo, no aire: temp_c es la del aire)', () => {
  assert.deepEqual(r.lecturas, []);
});

test('CONAE: el imposible queda marcado, en null, con el crudo, y la lectura no es útil', () => {
  const [s] = est(2).metadatos.conae.sensores;
  assert.equal(s.temp_suelo_c, null);
  assert.deepEqual(s.marcas, ['temp_suelo_imposible']);
  assert.equal(s.crudo.temp_suelo_c, -31.7);
  assert.equal(s.util, false);
  assert.deepEqual(est(3).metadatos.conae.sensores[0].marcas, ['ce_imposible']);
  assert.equal(est(1).metadatos.conae.sensores[0].util, true);     // control negativo
});

test('CONAE: un sitio sólo con desinstalados es activa = false y muestra su último sensor', () => {
  const e4 = est(4);
  assert.equal(e4.activa, false);
  assert.equal(e4.metadatos.conae.estado, 'desinstalado');
  assert.equal(e4.metadatos.conae.sensores.length, 1);
  assert.deepEqual(e4.metadatos.conae.sensores[0].marcas, ['hum_vol_imposible']);
});

test('CONAE: el id del sitio es estable y entra en ID_OK', () => {
  assert.equal(idSitio('  Ensayo Ñandú – Lote 12 '), 's-ensayo-nandu-lote-12');
  assert.equal(idSitio(''), null);
  assert.match(idSitio('x'.repeat(200)), /^[A-Za-z0-9_.-]{1,64}$/);
});

test('CONAE: otra forma de la tabla no da estaciones (y se anota el motivo)', () => {
  assert.deepEqual(conae.leer({ partes: { tabla: { status: 200, cuerpo: '<html>' } } }).descartadas, { no_es_json: 1 });
  assert.deepEqual(conae.leer({ partes: {} }).descartadas, { sin_parte: 1 });
});

test('CONAE va APARTE de FUENTES: la cadena de estaciones-privadas no la importa (no baja conae-sondas/)', () => {
  assert.ok(!FUENTES.some((f) => f.id === 'conae'));
  assert.ok(!REDES.includes('CONAE_SH'));
  const idx = fs.readFileSync(path.join(RAIZ, 'fuentes', 'index.mjs'), 'utf8');
  assert.doesNotMatch(idx, /conae/);
  const p = fs.readFileSync(path.join(RAIZ, 'parsear.mjs'), 'utf8');
  assert.match(p, /await import\('\.\/fuentes\/conae\.mjs'\)/);
});

test('CONAE: la red está en la política del rol de la 0178 (propuesta)', () => {
  const sql = fs.readFileSync(path.join(RAIZ, 'esquema', '0178_estaciones_conae_sh_PROPUESTA_COPIA.sql'), 'utf8');
  const nuevas = /nuevas constant text\[\] := array\[([^\]]+)\]/.exec(sql)[1];
  assert.ok(nuevas.includes("'CONAE_SH'"));
  assert.match(sql, /insert into public\.estaciones_redes[\s\S]*'CONAE_SH'/);
});
