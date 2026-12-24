// node --test estaciones-privadas/ronda-marca.test.mjs
// [r2 · 24/12] La ronda anota en la marca de la hora (_rondas/<hora>.json, que ya se escribía) las claves que guardó, y el
// parseo las toma de ahí con un GET en vez de LISTAR cada fuente. Este test mira ronda.mjs (es un script, no se importa)
// y que el parseo y la mini-ronda de heladas digan lo mismo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UN_PEDIDO, MESES, claveMini } from './heladas.mjs';
import { FUENTES_HELADAS, MESES_HELADAS, claveMarca, PREF, instanteDeClave } from '../estaciones-parseo/parsear.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RONDA = fs.readFileSync(path.join(RAIZ, 'estaciones-privadas/ronda.mjs'), 'utf8');

/** Las reglas sobre el texto de ronda.mjs: [] si está todo bien, o la lista de lo que falla. */
function revisar(src) {
  const mal = [];
  // 1) ningún dato de ronda (<PREF>…/${dia}/${hora}) se escribe directo: todos pasan por guardarRonda, que los anota
  if (/r2\.escribir\(`\$\{PREF\}[^`]*\$\{dia\}\/\$\{hora\}/.test(src)) mal.push('un dato de ronda se escribe sin anotarlo');
  const anotados = [...src.matchAll(/guardarRonda\(`\$\{PREF\}([^`]*)\$\{dia\}\/\$\{hora\}\.(jsonl?)`/g)].map((m) => m[1] + m[2]);
  for (const k of ['weathercloud/json', 'weatherlink/jsonl', '${red.id}/json']) if (!anotados.includes(k)) mal.push('falta anotar ' + k);
  // 2) guardarRonda anota ANTES de escribir (un PUT que falló pero llegó igual queda en la marca)
  const g = /async function guardarRonda\(clave, cuerpo, opciones\) \{([\s\S]*?)\n\}/.exec(src);
  if (!g) mal.push('no está guardarRonda');
  else {
    const i = g[1].indexOf('claves.push(clave)'), j = g[1].indexOf('await r2.escribir(clave, cuerpo, opciones)');
    if (i < 0 || j < 0 || i > j) mal.push('guardarRonda no anota antes de escribir');
  }
  // 3) la marca: al empezar SIN claves (= a medias para el parseo), al terminar CON las claves; sólo esas dos escrituras
  const marcas = [...src.matchAll(/await r2\.escribir\(kHecha, (.*)\);/g)].map((m) => m[1]);
  if (marcas.length !== 2) mal.push(`la marca se escribe ${marcas.length} veces (tienen que ser 2: sin PUT de más)`);
  else {
    if (/claves/.test(marcas[0])) mal.push('la marca de arranque trae claves');
    if (!/\bclaves\b/.test(marcas[1])) mal.push('la marca final no trae las claves');
  }
  if (!/const kHecha = `\$\{PREF\}_rondas\/\$\{ahora\.toISOString\(\)\.slice\(0, 13\)\}\.json`;/.test(src)) mal.push('la clave de la marca cambió');
  return mal;
}

test('ronda.mjs anota cada dato de ronda en la marca final, antes de escribirlo, y sin escrituras de más', () => {
  assert.deepEqual(revisar(RONDA), []);
});

test('control negativo: cada regla se da cuenta de su mutante', () => {
  const mutantes = [
    ['weathercloud directo', (s) => s.replace('await guardarRonda(`${PREF}weathercloud/', 'await r2.escribir(`${PREF}weathercloud/')],
    ['weatherlink directo', (s) => s.replace('await guardarRonda(`${PREF}weatherlink/', 'await r2.escribir(`${PREF}weatherlink/')],
    ['redes directo', (s) => s.replace('await guardarRonda(`${PREF}${red.id}/', 'await r2.escribir(`${PREF}${red.id}/')],
    ['anota después', (s) => s.replace('  claves.push(clave);\n  await r2.escribir(clave, cuerpo, opciones);', '  await r2.escribir(clave, cuerpo, opciones);\n  claves.push(clave);')],
    ['marca final sin claves', (s) => s.replace('JSON.stringify({ empezo: ahora.toISOString(), resumen, claves })', 'JSON.stringify({ empezo: ahora.toISOString(), resumen })')],
    ['un PUT de más a la marca', (s) => s.replace('await weathercloud();\n', 'await weathercloud();\nawait r2.escribir(kHecha, JSON.stringify({ claves }));\n')],
    ['la marca de arranque con claves', (s) => s.replace("await r2.escribir(kHecha, JSON.stringify({ empezo: ahora.toISOString() }));", 'await r2.escribir(kHecha, JSON.stringify({ empezo: ahora.toISOString(), claves }));')],
  ];
  for (const [nombre, mutar] of mutantes) {
    const m = mutar(RONDA);
    assert.notEqual(m, RONDA, `el mutante «${nombre}» no se aplicó`);
    assert.ok(revisar(m).length > 0, `no se detectó: ${nombre}`);
  }
});

test('el parseo y la ronda dicen lo mismo: la clave de la marca, las redes y los meses de la mini-ronda de heladas', () => {
  assert.deepEqual([...FUENTES_HELADAS].sort(), [...UN_PEDIDO].sort());
  assert.deepEqual([...MESES_HELADAS], [...MESES]);
  const d = new Date('2027-07-15T08:21:00Z');
  assert.equal(claveMarca(d.getTime()), `${PREF}_rondas/${d.toISOString().slice(0, 13)}.json`, 'la kHecha de ronda.mjs');
  // la clave de la mini-ronda la entiende el parseo (por eso alcanza con el LIST en temporada)
  assert.equal(instanteDeClave(claveMini(PREF, 'siga', d)), d.getTime());
});
