// Tests de la revisión n3 v13 de Codex (SEGURIDAD): el crudo se parsea línea por línea, sin un split global, con topes de
// filas (MAX_FILAS) y de largo de línea (MAX_LINEA); el resumen cuenta sus líneas antes de partirlo. Fallan con 74fd9e6.
// Correr: node --test torre-vivo/test/revision-n3-v13.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { manejar } from '../lib/receptor.mjs';
import * as F from '../lib/formato.mjs';
import { entorno, carpeta, cab } from './ayuda.mjs';

const { leerCrudo, leerResumen, nombreCrudo, sha256, COLUMNAS_CRUDO } = F;
// con 74fd9e6 no existen: así el control falla por la conducta, no por el import
const MAX_LINEA = F.MAX_LINEA ?? 256, MAX_FILAS = F.MAX_FILAS ?? 363600;
const T0 = Date.UTC(2018, 11, 1, 3, 0), H = 3600e3;
const CAB = (filas, hz = 10) => `# hn-torre crudo v1 torre=torre-a hz=${hz} filas=${filas} inicio=201812010300\n${COLUMNAS_CRUDO.join(',')}\n`;
// cuenta los split() sobre textos de más de 1 MB mientras corre fn (el parseo viejo partía todo el texto descomprimido)
function splitsGrandes(fn) {
  const orig = String.prototype.split; let n = 0;
  String.prototype.split = function (...a) { if (this.length > 1e6) n++; return orig.apply(this, a); };
  try { return { r: fn(), n }; } finally { String.prototype.split = orig; }
}

test('v13 MILLONES de saltos de línea dentro del tope (5 MB descomprimidos, unos KB de gzip): se corta en la primera fila vacía, sin split global', () => {
  const gz = zlib.gzipSync(Buffer.concat([Buffer.from(CAB(10)), Buffer.alloc(5e6, 0x0a)]), { level: 9 });
  assert.ok(gz.length < 64 * 1024);
  const { r, n } = splitsGrandes(() => leerCrudo(gz));
  assert.equal(r.ok, false);
  assert.match(r.motivo, /línea 3/);
  assert.equal(n, 0, 'partió el texto entero');
});

test('v13 CABECERA inválida con un cuerpo enorme: 422 apenas lee la primera línea, sin recorrer el resto', () => {
  const fila = '0.000,1,0,0.01,25,16,800,0,0,96\n';
  const gz = zlib.gzipSync(Buffer.concat([Buffer.from('esto no es una cabecera\n'), Buffer.from(fila.repeat(300000))]), { level: 9 });
  const { r, n } = splitsGrandes(() => leerCrudo(gz));
  assert.equal(r.ok, false);
  assert.match(r.motivo, /sin cabecera/);
  assert.equal(n, 0, 'partió el texto entero');
});

test('v13 línea LARGUÍSIMA (2 MB sin fin de línea en el medio): 422 por MAX_LINEA, sin pedir reenvío; también por /archivo', async () => {
  const gz = zlib.gzipSync(Buffer.concat([Buffer.from(CAB(1)), Buffer.alloc(2e6, 0x31), Buffer.from('\n')]), { level: 9 });
  const { r, n } = splitsGrandes(() => leerCrudo(gz));
  assert.equal(r.ok, false);
  assert.match(r.motivo, new RegExp(`pasa de ${MAX_LINEA} bytes`));
  assert.equal(r.definitivo, true);
  assert.equal(n, 0);
  const c = carpeta();
  try {
    const nc = nombreCrudo('torre-a', T0);
    const res = await manejar({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre: nc }, headers: cab('torre-a', { 'x-sha256': sha256(gz) }), cuerpo: gz }, { almacen: c.almacen, env: entorno(), ahoraMs: T0 + 2 * H });
    assert.equal(res.status, 422);
    assert.equal(res.cuerpo.reenviar, false);
  } finally { c.borrar(); }
});

test('v13 filas= por encima de MAX_FILAS (100 Hz × 3600 s + 1 %) se rechaza sin pedir reenvío · y más filas que las declaradas corta ahí', () => {
  const r = leerCrudo(zlib.gzipSync(Buffer.from(CAB(MAX_FILAS + 1, 100) + '0.000,1,0,0.01,25,16,800,0,0,96\n')));
  assert.equal(r.ok, false);
  assert.match(r.motivo, /MAX_FILAS/);
  assert.equal(r.definitivo, true);
  const fila = '0.000,1,0,0.01,25,16,800,0,0,96\n';
  const { r: r2, n } = splitsGrandes(() => leerCrudo(zlib.gzipSync(Buffer.from(CAB(2) + fila.repeat(60000)))));
  assert.match(r2.motivo, /dice 2, trae más/);
  assert.equal(n, 0);
});

test('v13 la cuenta del tope: la fila más larga posible a 100 Hz durante una hora entra en MAX_DESCOMPRIMIDO', () => {
  const larga = ['3599.999', ...Array(9).fill('-1.7976931348623157e+308')].join(',');
  assert.ok(larga.length < MAX_LINEA, `${larga.length} bytes`);
  assert.ok((F.MAX_DESCOMPRIMIDO ?? 0) >= (MAX_FILAS + 2) * (MAX_LINEA + 1), 'el tope no alcanza para un crudo válido de 100 Hz');
});

test('v13 RESUMEN con 4 millones de saltos de línea (cabe en /archivo): se rechaza contando bytes, sin split', () => {
  const buf = Buffer.concat([Buffer.from('# hn-torre resumen v1 torre=torre-a filas=1\n'), Buffer.alloc(4e6, 0x0a)]);
  const { r, n } = splitsGrandes(() => leerResumen(buf));
  assert.equal(r.ok, false);
  assert.match(r.motivo, /MAX_LINEAS_RESUMEN/);
  assert.equal(n, 0);
});
