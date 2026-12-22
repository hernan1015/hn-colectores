// HN AGRO · robot de avisos · CONTROL NEGATIVO CONTADO: se rompe UNA regla por vez en una copia (carpeta temporal) y se
// corren ahí los tests; cada mutante tiene que hacer fallar al menos uno. Antes, la copia SIN tocar tiene que pasar entera.
// Correr desde la raíz del repo:   node robot-avisos/test/control-negativo.mjs     (ROBOT_TMP=<carpeta> para las temporales)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const COPIAR = ['robot-avisos', 'vigia-estaciones', 'estaciones-privadas', 'granizo-archivo', 'vigia', 'lib', 'estaciones-parseo', 'sipan-alto-valle'];
const T = 'robot-avisos/test/robot.test.mjs';
const RB = 'robot-avisos/lib/robot.mjs', D = 'robot-avisos/lib/diagnostico.mjs', F = 'robot-avisos/lib/fuentes.mjs', RS = 'robot-avisos/lib/resumen.mjs';
const S = 'robot-avisos/lib/sondas.mjs', M = 'robot-avisos/robot-avisos.mjs';

// [qué rompe, archivo, buscar, reemplazo]
const MUTANTES = [
  ['umbral · 6 h en vez de 2', F, 'export const UMBRAL_MIN_H = 2;', 'export const UMBRAL_MIN_H = 6;'],
  ['umbral · 1 h (avisa con < 2 h)', F, 'export const UMBRAL_MIN_H = 2;', 'export const UMBRAL_MIN_H = 1;'],
  ['origen · no mira la sonda (relanza igual)', D, "if (o.estado === 'ok') {\n    const nuevo", "if (false) {\n    const nuevo"],
  ['origen · cualquier dato del origen cuenta como nuevo', D, 'const nuevo = o.ultimoMs != null && o.ultimoMs > (nuestroMs == null ? 0 : nuestroMs) + MARGEN_ORIGEN_MIN * MIN;', 'const nuevo = o.ultimoMs != null;'],
  ['origen · «no contesta» se toma como nuestro', D, "if (o.estado === 'no-contesta') {", "if (o.estado === 'nunca') {"],
  ['arreglo · no relanza', D, "if (!queHacer) acciones.push({ tipo: 'relanzar', workflow: fuente.workflow, inputs: fuente.inputs });", ''],
  ['arreglo · no cancela la trabada', D, "acciones.push({ tipo: 'cancelar', run: enCurso.id }, ", 'acciones.push('],
  ['arreglo · no levanta el freno', D, "if (o.estado === 'ok') acciones.push({ tipo: 'levantar-marca' });", ''],
  ['arreglo · no relanza el parseo', D, "acciones.push({ tipo: 'parseo', horas });", ''],
  ['relleno · no pide el relleno', D, "acciones.push({ tipo: 'rellenar', workflow: fuente.workflow, inputs: { ...fuente.relleno, desde } });", ''],
  ['relleno · el METAR sin modo relleno', F, ", relleno: { modo: 'relleno' } }", ' }'],
  ['mail · repite en cada vuelta', RB, 'if (!i.avisado && !i.esperando', 'if (!i.esperando'],
  ['mail · no espera la verificación del arreglo', RB, 'if (!i.avisado && !i.esperando', 'if (!i.avisado'],
  ['mail · espera para siempre (nunca avisa tras el arreglo)', RB, ' && !(p && p.esperando);', ';'],
  ['mail · sin «resuelto»', RB, 'if (p.avisado) resueltos.push(', 'if (false) resueltos.push('],
  ['mail · la lectura avisa en la 1.ª vuelta', RB, " && !(c.tipo === 'lectura' && !p)", ''],
  ['mail · origenAlResumen no silencia', RB, "const silencioOrigen = origenAlResumen && i.causa === 'origen';", 'const silencioOrigen = false;'],
  ['incidente · cierra la red que no se pudo leer', RB, 'if (!posibles.has(clave)) { inc[clave] = p; continue; }', ''],
  ['incidente · las estaciones clave no se miran', RB, 'abiertas.push({ clave, tipo: \'estacion\'', 'void ({ clave, tipo: \'estacion\''],
  ['tope · intentos sin límite', RB, 'if (d.acciones.length && i.intentos < MAX_INTENTOS && deps.actions)', 'if (d.acciones.length && deps.actions)'],
  ['resumen · dos por día', RS, '&& !(estado && estado.resumenes && estado.resumenes[diaAR(ahoraMs)])', ''],
  ['resumen · cuenta mal los arreglados solos', RS, 'cerrados.filter((h) => h.arreglado && !h.avisado).length', 'cerrados.filter((h) => h.arreglado).length + 1'],
  ['resumen · sin las calladas', RS, "(calladas.length ? ` · ${calladas.length} callada(s) más de 24 h: ${calladas.join(', ')}` : '')", "''"],
  ['sondas · reintenta / no corta con 403', S, 'const corta = (s) => s === 403 || s === 429 || s >= 500;', 'const corta = (s) => false;'],
  ['sondas · sin pausa entre pedidos', S, 'if (n++) await dormir(PASO_MS);', 'n++;'],
  ['mandar · guarda el estado aunque el mail falle', M, 'for (const m of ev.mails) { await enviar({ ...cfg, asunto: m.asunto, cuerpo: m.cuerpo }); n++; }', 'for (const m of ev.mails) { try { await enviar({ ...cfg, asunto: m.asunto, cuerpo: m.cuerpo }); } catch {} n++; }'],
  ['público · imprime los ids de estación', M, 'const publico = { abiertos: clavesPublicas(Object.keys(v.estadoSiNoSale.incidentes))', 'const publico = { abiertos: Object.keys(v.estadoSiNoSale.incidentes)'],
];

const base = process.env.ROBOT_TMP || os.tmpdir();
function copia() {
  const d = fs.mkdtempSync(path.join(base, 'cn-robot-'));
  for (const rel of COPIAR) fs.cpSync(path.join(RAIZ, rel), path.join(d, rel), { recursive: true, filter: (s) => !s.includes('node_modules') });
  return d;
}
const correr = (d) => spawnSync(process.execPath, ['--test', T], { cwd: d, encoding: 'utf8', timeout: 300000 }).status !== 0;

const limpia = copia();
const rojaBase = correr(limpia);
fs.rmSync(limpia, { recursive: true, force: true });
if (rojaBase) { console.log('la copia SIN tocar dio rojo: no se puede medir'); process.exit(1); }
console.log('copia sin tocar: verde');
let muertos = 0, vivos = 0;
for (const [nombre, rel, buscar, poner] of MUTANTES) {
  const d = copia();
  const f = path.join(d, rel);
  const txt = fs.readFileSync(f, 'utf8');
  if (!txt.includes(buscar)) { console.log('  ✖ el mutante no aplica (¿cambió el código?):', nombre); vivos++; fs.rmSync(d, { recursive: true, force: true }); continue; }
  fs.writeFileSync(f, txt.replace(buscar, poner));
  if (correr(d)) { muertos++; console.log('  ✔ muerto:', nombre); } else { vivos++; console.log('  ✖ VIVO:', nombre); }
  fs.rmSync(d, { recursive: true, force: true });
}
console.log(`mutantes: ${muertos} muertos, ${vivos} vivos, de ${MUTANTES.length}`);
process.exit(vivos ? 1 : 0);
