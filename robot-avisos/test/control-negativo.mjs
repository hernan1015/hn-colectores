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
const S = 'robot-avisos/lib/sondas.mjs', M = 'robot-avisos/robot-avisos.mjs', ME = 'robot-avisos/lib/memoria.mjs';

// [qué rompe, archivo, buscar, reemplazo]
const MUTANTES = [
  ['umbral · 6 h en vez de 2', F, 'export const UMBRAL_MIN_H = 2;', 'export const UMBRAL_MIN_H = 6;'],
  ['umbral · 1 h (avisa con < 2 h)', F, 'export const UMBRAL_MIN_H = 2;', 'export const UMBRAL_MIN_H = 1;'],
  ['origen · no mira la sonda (relanza igual)', D, "if (o.estado === 'ok') {\n    const nuevo", "if (false) {\n    const nuevo"],
  ['origen · cualquier dato del origen cuenta como nuevo', D, 'const nuevo = o.ultimoMs != null && o.ultimoMs > (nuestroMs == null ? 0 : nuestroMs) + MARGEN_ORIGEN_MIN * MIN;', 'const nuevo = o.ultimoMs != null;'],
  // revisión n3 · bloqueante 1: la sonda que falla no confirma el origen
  ['sonda caída · vuelve a contar como origen confirmado', D, 'hallazgos.push(`No se pudo consultar la fuente (', "return { causa: 'origen', hallazgos, acciones, queHacer: null }; hallazgos.push(`No se pudo consultar la fuente ("],
  ['sonda caída · origenAlResumen silencia también lo desconocido', RB, "origenAlResumen && i.causa === 'origen';", "origenAlResumen && (i.causa === 'origen' || i.causa === 'desconocida');"],
  ['sonda 403 · relanza igual (insiste con la fuente que frena)', D, 'const nosFrena = sinConsulta && (o.http === 403 || o.http === 429);', 'const nosFrena = false;'],
  ['arreglo · no relanza', D, "if (!queHacer) acciones.push({ tipo: 'relanzar', workflow: fuente.workflow, inputs: fuente.inputs });", ''],
  ['arreglo · no cancela la trabada', D, "acciones.push({ tipo: 'cancelar', run: enCurso.id });", ''],
  ['arreglo · no levanta el freno', D, "if (o.estado === 'ok') acciones.push({ tipo: 'levantar-marca' });", ''],
  ['arreglo · no relanza el parseo', D, "acciones.push({ tipo: 'parseo', horas });", ''],
  ['relleno · no pide el relleno', D, "acciones.push({ tipo: 'rellenar', workflow: fuente.workflow, inputs: { ...fuente.relleno, desde } });", ''],
  ['relleno · el METAR sin modo relleno', F, ", relleno: { modo: 'relleno' } }", ' }'],
  ['mail · repite en cada vuelta', RB, 'if (!i.avisado && !i.esperando', 'if (!i.esperando'],
  ['mail · no espera la verificación del arreglo', RB, 'if (!i.avisado && !i.esperando', 'if (!i.avisado'],
  ['mail · espera para siempre (nunca avisa tras el arreglo)', RB, ' && !(p && p.esperando);', ';'],
  ['mail · sin «resuelto»', RB, 'if (p.avisado) pendientes[clave] =', 'if (false) pendientes[clave] ='],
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
  ['mandar · da por avisado aunque el mail falle', M, 'catch { fallados.push(m.tipo); continue; }', 'catch { fallados.push(m.tipo); }'],
  // revisión n3 · bloqueante 2: cada mail se confirma por separado y el «resuelto» espera a salir
  ['resuelto · el pendiente se olvida si falló el envío', RB, 'for (const [k, r] of Object.entries(prev.pendientes || {})) pendientes[k] = r;', ''],
  ['resuelto · se da por entregado sin mandarlo', RB, 'for (const k of efecto.resueltos || []) delete e.pendientes[k];', ''],
  ['mandar · confirma todo junto al final (si falla el 2.º, repite el 1.º)', M,
    '    await guardarMemoria(mem, estado, cuando);\n    enviados.push(m.tipo);\n    if (m.efecto && m.efecto.resumen) await marcarResumen(almacen, m.efecto.resumen, cuando);\n  }\n',
    '    enviados.push(m.tipo);\n    if (m.efecto && m.efecto.resumen) await marcarResumen(almacen, m.efecto.resumen, cuando);\n  }\n  if (!fallados.length) await guardarMemoria(mem, estado, cuando);\n'],
  ['mandar · no marca el resumen del día en R2', M, 'if (m.efecto && m.efecto.resumen) await marcarResumen(', 'if (false) await marcarResumen('],
  // revisión n3 · bloqueante 3: la memoria no depende sólo de la caché
  ['memoria · sólo la caché (no lee R2)', ME, 'const b = await almacen.leer(CLAVE_R2);', 'const b = null;'],
  ['memoria · no escribe R2', ME, 'await almacen.escribir(CLAVE_R2, txt); ', ''],
  ['memoria · no elige la copia más nueva', ME, 'if (deR2 && (!deCache || ms(deR2) >= ms(deCache)))', 'if (deR2)'],
  ['memoria · estado perdido sin aviso', M, 'if (perdida && !estado.avisoMemoria) estado.avisoMemoria =', 'if (false) estado.avisoMemoria ='],
  ['memoria · el aviso de estado perdido se repite', RB, 'if (efecto.memoria) delete e.avisoMemoria;', ''],
  ['memoria · ignora la marca del resumen del día', M, 'if (tocaResumen(estado, ahoraMs) && !resumenYaSalio)', 'if (tocaResumen(estado, ahoraMs))'],
  ['memoria · ilegible arregla igual (pasa el tope)', M, "sinArreglos: !!memoria && memoria.origen === 'ilegible'", 'sinArreglos: false'],
  // la cadena cada media hora
  ['cadena · nunca se frena', M, 'return { frena: seguidas >= n, seguidas };', 'return { frena: false, seguidas };'],
  ['cadena · frena con 3 seguidas', M, 'return { frena: seguidas >= n, seguidas };', 'return { frena: seguidas >= n - 1, seguidas };'],
  // revisión n3 v2 · bloqueante 2: el freno se confirma sólo cuando salió el aviso
  ['freno · frena aunque el aviso falle (el código viejo)', M, "return { relanzar: true, aviso: 'fallo'", "return { relanzar: false, aviso: 'fallo'"],
  ['freno · el aviso pendiente no queda en la memoria', M, 'await guardarMemoria(mem, { ...estado, freno: { pendiente:', 'void ({ ...estado, freno: { pendiente:'],
  ['freno · no anota que el aviso salió (lo repite)', M, 'freno: { avisado: iso, seguidas: d.seguidas }', 'freno: { pendiente: iso, seguidas: d.seguidas }'],
  ['freno · avisa en cada corrida frenada', M, 'if (freno && freno.avisado) return', 'if (false) return'],
  ['freno · una verde no lo borra (el próximo freno no avisa)', M, 'if (freno && !actualFallo)', 'if (false)'],
  ['freno · evaluar pisa el freno de la memoria', RB, 'if (prev.freno) estado.freno = prev.freno;', ''],
  // revisión n3 v2 · bloqueante 1: la caché (repo público) no lleva nada legible
  ['caché · se escribe en claro (el código viejo)', ME, 'fs.writeFileSync(path.join(dir, ARCHIVO_CACHE), cifrar(txt, clave))', 'fs.writeFileSync(path.join(dir, ARCHIVO_CACHE), txt)'],
  ['caché · sin clave escribe igual', ME, 'if (dir && clave) { try {', 'if (dir) { try {'],
  ['caché · acepta una copia en claro (plantada)', ME, 'JSON.parse(descifrar(fs.readFileSync(path.join(dir, ARCHIVO_CACHE), \'utf8\'), clave))', 'JSON.parse(fs.readFileSync(path.join(dir, ARCHIVO_CACHE), \'utf8\'))'],

  // [r2 · 24/12] el último archivo desde las marcas _rondas: mismo resultado que el LIST
  ['r2 · no comprueba que el archivo anotado exista', D, "return b ? { ultimo: top.t } : { respaldo: 'archivo_anotado_falta' };", 'return { ultimo: top.t };'],
  ['r2 · una marca sin claves no manda al LIST', D, "if (marca === 'ilegible' || !Array.isArray(marca.claves)) return { respaldo: 'marca_sin_claves' };", "if (marca === 'ilegible' || !Array.isArray(marca.claves)) continue;"],
  ['r2 · sin ninguna marca da «nada» (no va al LIST)', D, "return alguna ? { ultimo: null } : { respaldo: 'sin_marcas' };", 'return { ultimo: null };'],
  ['r2 · ignora la temporada de heladas', D, "if (FUENTES_HELADAS.includes(fuente.id) && tocaTemporadaHeladas(desde, ahoraMs)) return { respaldo: 'heladas' };", ''],
  ['r2 · le cree a una clave de otra hora', D, "if (Math.floor(t / H) * H !== h) return { respaldo: 'marca_rara' };", ''],
  ['r2 · toma el primero de la hora, no el último', D, 'if (!top || t > top.t) top = { t, k };', 'if (!top || t < top.t) top = { t, k };'],
  ['r2 · no mira la hora de ahora', D, 'for (let h = Math.floor(ahoraMs / H) * H + H; h >= desde; h -= H)', 'for (let h = Math.floor(ahoraMs / H) * H - H; h >= desde; h -= H)'],
  ['r2 · no mira el día de ayer entero', D, 'for (let h = Math.floor(ahoraMs / H) * H + H; h >= desde; h -= H)', 'for (let h = Math.floor(ahoraMs / H) * H + H; h >= desde + 12 * H; h -= H)'],
  ['r2 · el GET que falla no manda al LIST', D, "catch { return { respaldo: 'marca_no_se_pudo_leer' }; }", 'catch { continue; }'],
  ['r2 · sin memo (cada red relee las marcas)', D, 'if (memo && memo.has(k)) return memo.get(k);', ''],
  ['r2 · la vuelta no comparte las marcas', RB, '...deps, memoMarcas, sondear:', '...deps, sondear:'],
  ['r2 · el registro sin los conteos', RB, "...(r2Ops ? { r2: r2Ops } : {})", ''],

  ['público · imprime los ids de estación', M, 'const publico = { abiertos: clavesPublicas(Object.keys(estado.incidentes))', 'const publico = { abiertos: Object.keys(estado.incidentes)'],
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
