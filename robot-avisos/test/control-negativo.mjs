// HN AGRO · robot de avisos · CONTROL NEGATIVO CONTADO: se rompe UNA regla por vez en una copia (carpeta temporal) y se
// corren ahí los tests; cada mutante tiene que hacer fallar al menos uno. Antes, la copia SIN tocar tiene que pasar entera.
// Correr desde la raíz del repo:   node robot-avisos/test/control-negativo.mjs     (ROBOT_TMP=<carpeta> para las temporales)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const COPIAR = ['robot-avisos', 'vigia-estaciones', 'estaciones-privadas', 'granizo-archivo', 'vigia', 'lib', 'estaciones-parseo', 'sipan-alto-valle', 'torre-vivo'];
const T = ['robot-avisos/test/robot.test.mjs', 'robot-avisos/test/torres.test.mjs'];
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

  // revisión n3 de Codex (#38): el registro sin ids, y la ronda de torres que no corrió dicha en el resumen
  ['registro · con los ids de torres y estaciones (el código viejo)', M, 'eventos: eventosParaRegistro(ev.eventos, claveAlias)', 'eventos: ev.eventos'],
  ['registro · el alias es el id (reversible)', M, "(clave ? crypto.createHmac('sha256', clave).update(String(id)).digest('hex').slice(0, 12) : '*')", 'String(id)'],
  ['torres · la ronda que no corrió no se dice en el resumen', M, ': torresMotivo ? [lineaTorresNoEvaluadas(torresMotivo)] : [];', ': [];'],
  ['torres · sin credenciales, sin motivo', M, "return { torres: null, motivo: 'faltan las credenciales TORRES_R2_*' };", 'return { torres: null, motivo: null };'],
  // revisión n3 v2 de Codex (#38-2): la torre callada no se informa como «sin urgencias»
  ['torres v2 · callada dice «sin urgencias»', 'torre-vivo/lib/avisos.mjs', 'const estaCallada = callada || !!fCallada;', 'const estaCallada = false;'],
  ['torres v2 · callada sin no evaluadas', 'torre-vivo/lib/fallas.mjs', 'noEvaluadas: CODIGOS.filter((c) => c !== detectado)', 'noEvaluadas: [].filter((c) => c !== detectado)'],
  // revisión n3 v3 de Codex (#38): lo no evaluado por datos insuficientes también se dice
  ['torres v3 · noEvaluadas sólo con columnas faltantes', 'torre-vivo/lib/fallas.mjs', 'CODIGOS.filter((c) => noEval.has(c) && !abiertasAhora.has(c) && !subsumidas.has(c))', 'CODIGOS.filter((c) => sinColumnas.has(c) && !abiertasAhora.has(c) && !subsumidas.has(c))'],
  ['torres v3 · con no evaluadas dice «sin urgencias»', 'torre-vivo/lib/avisos.mjs', "noEvaluadas.length ? `nada urgente en lo evaluado", "false ? `nada urgente en lo evaluado"],
  // revisión n3 v4 de Codex (#38): cobertura válida antes de dar por evaluada (y cerrar) una urgencia física
  ['torres v4 · cuenta filas, no mediciones válidas', 'torre-vivo/lib/fallas.mjs', 'const validas = (fs, c) => fs.filter((f) => f[c] != null && Number.isFinite(f[c])).length;', 'const validas = (fs, c) => (fs.some((f) => f[c] != null) ? fs.length : 0);'],
  ['torres v4 · sónico ciego con 1 válida', 'torre-vivo/lib/fallas.mjs', "'sonico-ciego': { cols: ['DESCARTES_SONIC_FRAC'], min: 3,", "'sonico-ciego': { cols: ['DESCARTES_SONIC_FRAC'], min: 1,"],
  ['torres v4 · gabinete-agua con 1 válida', 'torre-vivo/lib/fallas.mjs', "'gabinete-agua': { cols: ['RH_GABINETE'], min: 3,", "'gabinete-agua': { cols: ['RH_GABINETE'], min: 1,"],
  // revisión n3 v5 de Codex (#38, I1): el escalamiento no cierra el código menor presente
  ['torres v5 · el menor no se mira al escalar (else if) y se da por recuperado', 'torre-vivo/lib/fallas.mjs', "const pushMenor = (mayor, f) => { if (!fallas.some((x) => x.codigo === mayor) || abiertas.has(f.codigo)) fallas.push(f); else subsumidas.add(f.codigo); };", "const pushMenor = (mayor, f) => { if (!fallas.some((x) => x.codigo === mayor)) fallas.push(f); };", [['torre-vivo/lib/fallas.mjs', "  'sonico-descartes': (x) =>", "  'sonico-descartes': () => true, 'x-sonico-descartes': (x) =>"]]],
  ['público · imprime los ids de estación', M, 'const publico = { abiertos: clavesPublicas(Object.keys(estado.incidentes))', 'const publico = { abiertos: Object.keys(estado.incidentes)'],
  // revisión n3 v6 de Codex (#38): la batería no se resuelve sin recuperación; cierre-cae no se resuelve tras un día lluvioso
  ['torres v6 · la carga sola resuelve la batería y sin tensión de vuelta', 'torre-vivo/lib/fallas.mjs', 'const tensionRecupera = bateriaSana({ u, ult, u24 }) === true;', 'const tensionRecupera = true;', [['torre-vivo/lib/fallas.mjs', "  'bateria': bateriaSana,", "  'bateria': () => true,"]]],
  ['torres v6 · cierre-cae se resuelve tras un día lluvioso', 'torre-vivo/lib/fallas.mjs', "noEval.add('cierre-cae'); sinColumnas.set('cierre-cae', 'el último día completo fue lluvioso o sin cierre medible: no hay evidencia');", ''],
  // revisión n3 v7 de Codex (#38): la batería estabilizada baja no se resuelve; la ronda conoce los incidentes abiertos del robot
  ['torres v7 · «no se detecta» alcanza para cerrar', 'torre-vivo/lib/fallas.mjs', 'if (r === true) recuperadas.add(c);', 'recuperadas.add(c);'],
  ['torres v7 · la batería se resuelve sin recuperación', 'torre-vivo/lib/fallas.mjs', "  'bateria': bateriaSana,", "  'bateria': () => true,"],
  ['torres v7 · la ronda no recibe los incidentes del robot', 'robot-avisos/robot-avisos.mjs', "    abiertas[x[1]] = [...new Set([...(abiertas[x[1]] || []), x[2]])];", ''],
];

const base = process.env.ROBOT_TMP || os.tmpdir();
function copia() {
  const d = fs.mkdtempSync(path.join(base, 'cn-robot-'));
  for (const rel of COPIAR) fs.cpSync(path.join(RAIZ, rel), path.join(d, rel), { recursive: true, filter: (s) => !s.includes('node_modules') });
  return d;
}
const correr = (d) => spawnSync(process.execPath, ['--test', ...T], { cwd: d, encoding: 'utf8', timeout: 300000 }).status !== 0;

const limpia = copia();
const rojaBase = correr(limpia);
fs.rmSync(limpia, { recursive: true, force: true });
if (rojaBase) { console.log('la copia SIN tocar dio rojo: no se puede medir'); process.exit(1); }
console.log('copia sin tocar: verde');
let muertos = 0, vivos = 0;
// (v7) un mutante puede romper varios lugares (5.º elemento: [[archivo, buscar, poner], ...]): con dos capas que protegen
// lo mismo (la detección y el predicado de RECUPERACION de torre-vivo), romper una sola no cambia lo que resuelve el robot
for (const [nombre, rel, buscar, poner, mas = []] of MUTANTES) {
  const d = copia();
  let falta = false;
  for (const [r, b, q] of [[rel, buscar, poner], ...mas]) {
    const f = path.join(d, r);
    const txt = fs.readFileSync(f, 'utf8');
    if (!txt.includes(b)) { falta = true; break; }
    fs.writeFileSync(f, txt.replace(b, () => q));
  }
  if (falta) { console.log('  ✖ el mutante no aplica (¿cambió el código?):', nombre); vivos++; fs.rmSync(d, { recursive: true, force: true }); continue; }
  if (correr(d)) { muertos++; console.log('  ✔ muerto:', nombre); } else { vivos++; console.log('  ✖ VIVO:', nombre); }
  fs.rmSync(d, { recursive: true, force: true });
}
console.log(`mutantes: ${muertos} muertos, ${vivos} vivos, de ${MUTANTES.length}`);
process.exit(vivos ? 1 : 0);
