// Control negativo CONTADO de los arreglos del 21/12 (informe estaciones-r2-2112): se deshace UN arreglo por vez en una copia
// (carpeta temporal) y se corren ahí los tests; cada mutante tiene que hacer fallar al menos uno. Antes se corre la copia SIN
// tocar, que tiene que pasar entera. Los workflows «de main» salen del commit 13c133c (main del 21/12, antes de estos arreglos).
// Correr (desde la raíz del repo, con git): node estaciones-privadas/control-negativo.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MAIN = '13c133c';
const TESTS = ['cortes', 'siga-urlserver', 'entrerios', 'workflows'].map((t) => `estaciones-privadas/${t}.test.mjs`);
const COPIAR = ['estaciones-privadas', 'metar/metar.workflow.yml.txt', 'sipan-alto-valle/sipan-alto-valle.workflow.yml.txt'];
const deMain = (rel) => spawnSync('git', ['-C', RAIZ, 'show', `${MAIN}:${rel}`], { encoding: 'utf8' }).stdout;

// [nombre, archivo, buscar, reemplazo]  ·  reemplazo como función = el archivo entero
const MUTANTES = [
  ['2 · la regex del SIGA sin barras', 'estaciones-privadas/siga-horario.mjs',
    "/^\\s*var URL_MYSQL_DATO_HORARIO\\s*=\\s*'([^']+)'/m", "/^s*var URL_MYSQL_DATO_HORARIOs*=s*'([^']+)'/m"],
  ['2 · ronda.mjs con la regex vieja', 'estaciones-privadas/ronda.mjs',
    'const u = urlsSiga(await rc.text());',
    "const cfg = await rc.text(); const u = { ...urlsSiga(cfg), datoHorario: (cfg.match(/^s*var URL_MYSQL_DATO_HORARIOs*=s*'([^']+)'/m) || [])[1] || null };"],
  ['3 · SIPAN con el schedule de main', 'sipan-alto-valle/sipan-alto-valle.workflow.yml.txt', null, () => deMain('.github/workflows/sipan-alto-valle.yml')],
  ['3 · METAR con el schedule de main', 'metar/metar.workflow.yml.txt', null, () => deMain('metar/metar.workflow.yml.txt')],
  ['5 · respaldo cada 2 h (el .txt de main)', 'estaciones-privadas/estaciones-privadas.workflow.yml.txt', null, () => deMain('estaciones-privadas/estaciones-privadas.workflow.yml.txt')],
  ['6 · la clase del error vuelve a «error» a secas (función)', 'estaciones-privadas/cortes.mjs',
    "if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'timeout';", "return 'error';"],
  ['6 · ronda.mjs vuelve a «error» a secas', 'estaciones-privadas/ronda.mjs',
    "resumen[red.id] = 'error ' + claseError(e);", "resumen[red.id] = 'error';"],
  ['6 · la causa cruda (con URL) pasa al resumen', 'estaciones-privadas/cortes.mjs',
    "return CODIGO_OK.test(c) ? 'red ' + c : 'red';", "return 'red ' + (c || causa.message || '');"],
  ['7 · vuelve concordia', 'estaciones-privadas/entrerios.mjs', "'curuguay', 'feliciano'", "'curuguay', 'concordia', 'feliciano'"],
  ['1 · la marca no vence (frena para siempre)', 'estaciones-privadas/cortes.mjs',
    "return ahoraMs - ult >= PRUEBA_CADA_H * 3600e3 ? 'probar' : 'frenada';", "return 'frenada';"],
  ['1 · una prueba buena no levanta la marca', 'estaciones-privadas/cortes.mjs',
    "if (!seguidos) return { marca: { seguidos: 0 }, escribir: false };", "if (seguidos >= SEGUIDOS_FRENA) return { marca: prev, escribir: false };\n    if (!seguidos) return { marca: { seguidos: 0 }, escribir: false };"],
  ['1 · un error en la prueba no anota la hora (probaría cada hora)', 'estaciones-privadas/cortes.mjs',
    'if (seguidos >= SEGUIDOS_FRENA) return { marca: { ...prev, ultima_prueba: ahoraIso }, escribir: true };', ''],
  ['1 · ronda.mjs con la marca vieja', 'estaciones-privadas/ronda.mjs',
    "return est === 'frenada';", "return marcas[fuente] && marcas[fuente].seguidos >= 3;"],
];

function copia() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-estaciones-'));
  for (const rel of COPIAR) fs.cpSync(path.join(RAIZ, rel), path.join(d, rel), { recursive: true });
  return d;
}
function correr(d) {
  let rojos = 0;
  for (const t of TESTS) {   // un archivo por vez (correr la carpeta da falsos rojos)
    const r = spawnSync(process.execPath, ['--test', t], { cwd: d, encoding: 'utf8' });
    if (r.status !== 0) rojos++;
  }
  return rojos;
}

const base = copia();
const rojosBase = correr(base);
fs.rmSync(base, { recursive: true, force: true });
if (rojosBase) { console.error(`la copia SIN mutar tiene ${rojosBase} archivo(s) en rojo: arreglar antes`); process.exit(1); }
console.log('copia sin mutar: verde');

let vivos = 0;
for (const [nombre, rel, buscar, poner] of MUTANTES) {
  const d = copia();
  const f = path.join(d, rel);
  if (typeof poner === 'function') {
    const nuevo = poner();
    if (!nuevo) { console.error(`✗ ${nombre}: no se pudo leer la versión de main`); vivos++; continue; }
    fs.writeFileSync(f, nuevo);
  } else {
    const s = fs.readFileSync(f, 'utf8');
    if (!s.includes(buscar)) { console.error(`✗ ${nombre}: el texto a romper no está (¿cambió el código?)`); vivos++; fs.rmSync(d, { recursive: true, force: true }); continue; }
    fs.writeFileSync(f, s.replace(buscar, () => poner));
  }
  const rojos = correr(d);
  fs.rmSync(d, { recursive: true, force: true });
  console.log(`${rojos ? '✓ muerto ' : '✗ VIVO   '} ${nombre}${rojos ? ` (${rojos} archivo(s) en rojo)` : ''}`);
  if (!rojos) vivos++;
}
console.log(`${MUTANTES.length - vivos}/${MUTANTES.length} mutantes muertos`);
process.exit(vivos ? 1 : 0);
