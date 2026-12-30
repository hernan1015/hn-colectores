// HN AGRO · los mutantes de ina-recuperar.mjs: cada cambio tiene que poner en rojo su test.
//   node estaciones-privadas/ina-recuperar.mutantes.mjs CARPETA_TEMPORAL
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const MUTANTES = [
  ['const o = { real: false,', 'const o = { real: true,', 'real por defecto'],
  ['if (!real) return', 'if (false) return', 'el seco pide igual'],
  ["if (x.status !== 200) throw freno('http ' + x.status);", '', 'no frena ante 403, 429 o 5xx'],
  ['throw freno(claseError(e)); }', "return { j: [], cuerpo: '[]', tipo: '', headers: {} }; }", 'un error de red no frena'],
  ['if (r.pedidos) await dormir(PAUSA_MS);', '', 'sin pausa'],
  ['if (r.pedidos + Math.ceil(series.length / POR_PEDIDO) > tope)', 'if (false)', 'el tope deja un día a medias'],
  ["export const PREF_REC = 'estaciones-internas/ina-recuperado/';", "export const PREF_REC = 'estaciones-internas/ina/';", 'escribe entre las rondas'],
  ['{ soloSiNoExiste: true }', '{}', 'puede pisar lo guardado'],
  ["estadoMarca(JSON.parse(marca.toString('utf8')), ahora()) !== 'libre'", 'false', 'ignora la marca de cortes'],
  ['if (await almacen.leer(claveRecuperada(d, ventana))) r.ya_estaban++; else', '', 'vuelve a pedir lo guardado'],
  ['if (!n) { r.vacios++; continue; }', '', 'guarda un día vacío'],
  ['if (tandaVacia) { r.incompletos++; continue; }', '', 'guarda una noche con una tanda vacía'],
  ['recuperado: true,', '', 'no se declara recuperado'],
  ['noche: [-120, 270]', 'noche: [0, 270]', 'la noche no trae las 23 h'],
  ["if (ventanaDe(d, o.ventana).hasta > ahora) throw", 'if (false) throw', 'pide un día que no terminó'],
];
const tmp = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'mutantes-ina-'));
let muertos = 0; const vivos = [];
for (const [i, [de, a, que]] of MUTANTES.entries()) {
  const dest = path.join(tmp, 'm' + i);
  fs.rmSync(dest, { recursive: true, force: true }); fs.mkdirSync(dest, { recursive: true });
  for (const f of ['ina-recuperar.mjs', 'ina-recuperar.test.mjs', 'ina-recuperar.workflow.yml.txt', 'cortes.mjs']) fs.copyFileSync(path.join(AQUI, f), path.join(dest, f));
  const p = path.join(dest, 'ina-recuperar.mjs'), t = fs.readFileSync(p, 'utf8');
  if (t.split(de).length !== 2) { vivos.push(que + ' (no aplicado)'); continue; }
  fs.writeFileSync(p, t.replace(de, () => a));
  const r = spawnSync(process.execPath, ['--test', 'ina-recuperar.test.mjs'], { cwd: dest, encoding: 'utf8' });
  if (r.status !== 0) muertos++; else vivos.push(que);
  fs.rmSync(dest, { recursive: true, force: true });
}
console.log(`${muertos}/${MUTANTES.length} muertos${vivos.length ? ' · vivos: ' + vivos.join(' | ') : ''}`);
if (vivos.length) process.exitCode = 1;
