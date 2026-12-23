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
const T = 'robot-avisos/test/robot.test.mjs', T2 = 'robot-avisos/test/trabada.test.mjs', T3 = 'estaciones-privadas/latido.test.mjs';
const LA = 'estaciones-privadas/latido.mjs', RO = 'estaciones-privadas/ronda.mjs', RA = 'robot-avisos/robot-avisos.mjs';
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
  ['arreglo · no cancela la trabada', D, "acciones.push({ tipo: 'cancelar', run: enCurso.id, intento: enCurso.intento ?? null, workflow: fuente.workflow });", ''],
  ['arreglo · no levanta el freno', D, "if (o.estado === 'ok') acciones.push({ tipo: 'levantar-marca' });", ''],
  ['arreglo · no relanza el parseo', D, "acciones.push({ tipo: 'parseo', horas });", ''],
  ['relleno · no pide el relleno', D, "acciones.push({ tipo: 'rellenar', workflow: fuente.workflow, inputs: { ...fuente.relleno, desde } });", ''],
  ['relleno · el METAR sin modo relleno', F, ", relleno: { modo: 'relleno' } }", ' }'],
  ['mail · repite en cada vuelta', RB, 'if (((!i.avisado && !i.esperando', 'if (((!i.esperando'],
  ['mail · no espera la verificación del arreglo', RB, 'if (((!i.avisado && !i.esperando', 'if (((!i.avisado'],
  ['mail · espera para siempre (nunca avisa tras el arreglo)', RB, ' && !(p && p.esperando) && !i.urgente;', ' && !i.urgente;'],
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

  // [fix/robot-trabada] la cadena viva sin marca _rondas/ está trabada; el relanzamiento en cola no es un arreglo
  ['trabada · sólo el tope (no mira la marca: el código viejo)', D, 'const sinMarca = enCurso &&', 'const sinMarca = false && enCurso &&'],
  ['trabada · no lee la marca de ronda', D, 'if (almacen && fuente.marcaRonda) {', 'if (false) {'],
  ['trabada · umbral sin margen (corta con señal fresca)', D, 'ahoraMs - vida.ms > vida.umbralMin * MIN);', 'ahoraMs - vida.ms > 0);'],
  ['trabada · corta con R2 ilegible', D, 'if (hechos.latidoMs === undefined || hechos.ultimaRondaMs === undefined) return null;', ''],
  ['trabada · corta una recién arrancada', D, '&& viva > vida.umbralMin && (', '&& ('],
  // [v2] la marca sola no es señal de vida: una cadena sana se saltea una hora (el 22/12 real)
  ['vida · sólo la marca, con 70 min (el 9cd5f29)', D, "cual: 'marca de ronda', umbralMin: trabadaMarcaMin", "cual: 'marca de ronda', umbralMin: trabadaMin"],
  ['vida · ignora el latido', D, "if (latidoDe(hechos, c)) return { ms: hechos.latidoMs, cual: 'latido'", "if (false) return { ms: hechos.latidoMs, cual: 'latido'"],
  ['vida · no lee el latido', D, 'if (almacen && fuente.latido) {', 'if (false) {'],
  // [n3 · 2] el latido vale sólo para SU corrida
  ['vida · cualquier latido cuenta (el c218df7)', D, 'hechos.latidoMs != null && c && hechos.latidoRun != null && String(hechos.latidoRun) === String(c.id)', 'hechos.latidoMs != null'],
  ['vida · no mira el intento (re-run)', D, '&& (hechos.latidoIntento == null || c.intento == null || String(hechos.latidoIntento) === String(c.intento))', ''],
  ['ronda · el latido sin la corrida', LA, 'run: corrida.run, intento: corrida.intento', 'run: null, intento: null'],
  ['ronda · la marca sin la corrida', RO, 'await r2.escribir(kHecha, JSON.stringify({ empezo: ahora.toISOString(), run: corrida.run, intento: corrida.intento }));', 'await r2.escribir(kHecha, JSON.stringify({ empezo: ahora.toISOString() }));'],
  ['ronda · la marca sin el intento', RO, 'run: corrida.run, intento: corrida.intento, resumen }));', 'run: corrida.run, resumen }));'],
  ['config · la marca sin piso de 125', F, 'TRABADA.trabadaMarcaMin, 125)', 'TRABADA.trabadaMarcaMin, 1)'],
  ['ronda · la hora está hecha con sólo la marca (el WeatherLink del 22/12)', LA, 'return !!(m && m.resumen);', 'return true;'],
  ['ronda · ronda.mjs vuelve a «existe = hecha»', RO, 'if (horaHecha(previa))', 'if (previa)'],
  ['ronda · el latido sin tope de 2 min', LA, 'if (!forzar && t - ult < cadaMs) return false;', ''],
  ['ronda · las heladas no laten', RO, "  await latir('helada', true);", ''],
  ['ronda · el latido que falla corta la ronda', LA, 'try { await escribir(CLAVE_LATIDO, cuerpo); return true; } catch { return false; }', 'await escribir(CLAVE_LATIDO, cuerpo); return true;'],
  // [n3 · 4] la escritura del latido tiene tope
  ['ronda · el latido sin tope de tiempo (el c218df7)', LA, 'const r = await Promise.race([escrito, tope]);', 'const r = await escrito;'],
  ['trabada · cada red lee de nuevo (sin caché de la vuelta)', D, 'if (!cache) return f();', 'return f();'],
  ['cancelar · sin force-cancel', D, 'await actions.forzarCancelacion(run);', ''],
  ['cancelar · no espera los N min antes del force', D, 'Math.max(1, Math.ceil(ctx.cfg.esperaMin * 60e3 / SONDEO_MS))', '1'],
  ['cancelar · no mira de qué workflow es', D, 'if (!c || c.workflow !== workflow)', 'if (!c)'],
  ['cancelar · sin freno por día', D, "if (hechas.length >= ctx.cfg.maxDia) return { ok: false, error: 'freno' };", ''],
  ['cancelar · el freno no olvida las de más de 24 h', D, '.filter((x) => Date.parse(x) >= limite)', '.filter(() => true)'],
  ['relanzar · relanza aunque la trabada siga viva', D, "if (!c || !c.ok) return { ok: false, error: 'trabada-sigue' };", ''],
  ['relanzar · en cola cuenta como arrancada', D, 'encolada: !corre };', 'encolada: false };'],
  ['relanzar · manda otra aunque ya haya una en cola', D, 'if (!otras.length) { await actions.relanzar(', 'if (true) { await actions.relanzar('],
  ['verificar · no verifica (da por arreglado)', RB, 'if (p && p.verificar) {', 'if (false) {'],
  // [n3 · 1 y 3] la verificación: indeterminada sin leer, y sólo con señal PROPIA y POSTERIOR
  ['verificar · R2 ilegible da ok (el c218df7)', D, "return { ok: null, motivo: 'la señal de vida de la ronda no se pudo leer (R2)' };", "return { ok: true, motivo: 'x' };"],
  ['verificar · acepta la señal de otra corrida', D, 'deEsa(hechos.latidoRun, hechos.latidoIntento) && hechos.latidoMs', 'true && hechos.latidoMs'],
  ['verificar · acepta la marca de otra corrida', D, 'deEsa(hechos.marcaRun, hechos.marcaIntento) && hechos.ultimaRondaMs', 'true && hechos.ultimaRondaMs'],
  ['verificar · acepta la señal previa al relanzamiento', D, 'hechos.latidoMs > desde)', 'hechos.latidoMs >= desde - 2 * MIN)'],
  // [n3 v3] la MISMA corrida e intento, sin tolerancia, y sólo success
  ['verificar · la marca previa al relanzamiento (tolerancia)', D, 'hechos.ultimaRondaMs > desde)', 'hechos.ultimaRondaMs >= desde - 2 * MIN)'],
  ['verificar · la cola cuenta como corriendo', D, 'if (EN_COLA.has(seg.status)) return', 'if (false) return'],
  ['verificar · acredita a cualquier viva (el dc14b69)', D, 'const seg = v.run != null ? cs.find((c) => String(c.id) === String(v.run))', 'const seg = v.run != null ? (cs.find((c) => c.status === \'in_progress\' && c.id !== v.trabada) || cs.find((c) => String(c.id) === String(v.run)))'],
  ['verificar · terminada con failure verifica (el dc14b69)', D, "if (seg.status === 'completed' && seg.conclusion !== 'success')", 'if (false)'],
  ['verificar · sin id: cualquier corrida, aunque sea anterior', D, 'c.id !== v.trabada && c.creada >= desde)', 'c.id !== v.trabada)'],
  ['latido · la colgada no frena la siguiente (pisa)', LA, '    if (colgadaDesde != null) return false;', ''],
  ['latido · la colgada se suelta a los cadaMs (el 49d07cf: dos en vuelo)', LA, '    if (colgadaDesde != null) return false;', '    if (colgadaDesde != null && t - colgadaDesde < cadaMs) return false;'],
  ['latido · no vuelve a latir cuando la colgada termina', LA, 'if (colgadaDesde === t) colgadaDesde = null;', ''],
  // [n3 v4] el verificado anterior no acredita al relanzamiento nuevo; el intento SEGUIDO se compara
  ['v4 · no compara el intento seguido', D, 'if (String(seguido) !== String(seg.intento)) return', 'if (false) return'],
  ['v4 · sigue el intento que se ve (el 49d07cf)', D, 'const seguido = v.run != null ? v.intento : 1;', 'const seguido = seg.intento;'],
  ['v4 · sin intento conocido verifica', D, 'if (seguido == null || seg.intento == null) return', 'if (false) return'],
  ['v4 · señal sin intento anotado vale', D, 'String(r) === run && n != null && String(n) === intento;', 'String(r) === run && (n == null || String(n) === intento);'],
  // decisión del maker (22/12): sin inmediatos salvo ROBOT_INMEDIATOS=si; lo URGENTE al resumen de las 9
  // [n3 v5] urgencias como eventos; cancelar sólo el mismo intento; sin id, el intento 1
  ['v5 · las urgencias no se guardan como eventos', RB, 'if (urgencias.length) estado.urgencias = urgencias.slice(-MAX_URGENCIAS);', ''],
  ['v5 · el resumen no borra las urgencias que llevó', RB, 'e.urgencias = e.urgencias.filter((u) => u.cuando > efecto.urgenciasHasta);', ''],
  ['v5 · el resumen no mira los eventos (el 857df60)', RS, 'const ev0 = estado.urgencias || [];', 'const ev0 = [];'],
  ['v5 · cancela otro intento', D, "if (String(c.intento) !== String(intento)) return { ok: false, error: 'otro-intento' };", ''],
  ['v5 · cancela sin intento', D, "if (intento == null || c.intento == null) return { ok: false, error: 'sin-intento' };", ''],
  ['v5 · la cancelación no lleva el intento', D, 'ctx, ahoraMs, a.intento)) };', 'ctx, ahoraMs, 1)) };'],
  ['v5 · corrida() sin el intento', 'robot-avisos/lib/actions.mjs', 'return x && { id: x.id, intento: x.run_attempt ?? null,', 'return x && { id: x.id, intento: 1,'],
  ['v5 · sin id sigue el intento que se ve (el 857df60)', D, 'const seguido = v.run != null ? v.intento : 1;', 'const seguido = v.run != null ? v.intento : seg.intento;'],
  // [n3 v6] con relanzamiento, sólo su verificación cuenta; el tope de urgencias se cuenta
  ['v6 · las urgencias de más se descartan en silencio', RB, 'if (omitidas) estado.urgenciasOmitidas = omitidas;', ''],
  ['v6 · el resumen no dice las omitidas', RS, '...(omitidas ? [', '...(false ? ['],
  ['v6 · las omitidas no se borran al salir el resumen', RB, '    delete e.urgenciasOmitidas;\n', ''],
  // [n3 v7] cerrar con verificación no ok deja motivo y evento
  ['v7 · al cerrar no crea el evento urgente (el bcb380c)', RB, 'if (vc.ok !== true) {', 'if (false) {'],
  ['v7 · al cerrar el indeterminado no avisa', RB, 'if (vc.ok !== true) {', 'if (vc.ok === false) {'],
  ['v7 · al cerrar sin el motivo en el historial', RB, '...(urgenteCierre || p.urgente ? { urgente: String(urgenteCierre || p.urgente)', '...(p.urgente ? { urgente: String(p.urgente)'],
  ['v7 · un evento por red (7 iguales)', RB, 'if (ya) { if (!ya.nombre.split(\x27, \x27).includes(nombre)) ya.nombre += \x27, \x27 + nombre; } else urgencias.push', 'urgencias.push'],
  // [n3 v8] la regla única del cierre
  ['v8 · a: el relanzamiento no limpia la urgencia vieja', RB, 'i.indeterminadas = 0; i.urgente = null; }', 'i.indeterminadas = 0; }'],
  ['v8 · b: al cerrar no verifica si hay urgencia (el ef11cef)', RB, '    if (p.verificar) {   // [n3 v8 · b]', '    if (p.verificar && !p.urgente) {   // [n3 v8 · b]'],
  ['v8 · arreglado con un verificado viejo aunque haya verificar pendiente', RB, 'const arreglado = p.verificar ? verifCierre === true\n      :', 'const arreglado = p.verificado === true || verifCierre === true ||'],
  ['v8 · c: el resumen no lista lo urgente de los cerrados', RS, '...cerrados.filter((h) => h.urgente && !ev0.some((u) => u.motivo === h.urgente))', '...[].filter((h) => h.urgente && !ev0.some((u) => u.motivo === h.urgente))'],
  ['v8 · la verificación fallida (abierto) no crea evento', RB, 'if (verif.ok === false) i.urgente = evento(i.nombre || c.clave, verif.motivo);', 'if (verif.ok === false) i.urgente = verif.motivo;'],
  ['v8 · la cancelación fallida no crea evento', RB, 'if (can) i.urgente = evento(i.nombre || c.clave, ', 'if (can) i.urgente = ((n, m) => m)(i.nombre || c.clave, '],
  ['v8 · el cierre no crea evento', RB, '        evento(p.nombre || clave, urgenteCierre);\n', ''],
  ['inmediatos · salen aunque estén apagados', RA, 'if (inm && inmediatos) mails.push', 'if (inm) mails.push'],
  ['inmediatos · nunca salen (ni con si)', RA, 'if (inm && inmediatos) mails.push', 'if (false) mails.push'],
  ['inmediatos · el filtro de mandar no filtra', RA, "ev.mails = ev.mails.filter((m) => m.tipo !== 'inmediato');", ''],
  ['inmediatos · el filtro saca también el resumen', RA, "ev.mails = ev.mails.filter((m) => m.tipo !== 'inmediato');", 'ev.mails = [];'],
  ['inmediatos · cualquier valor los prende', RA, "env.ROBOT_INMEDIATOS === 'si'", '!!env.ROBOT_INMEDIATOS'],
  ['resumen · sin lo URGENTE arriba', RS, "if (urgentes.length || omitidas) p.unshift(", 'if (false) p.unshift('],
  ['resumen · el asunto sin URGENTE', RS, "${urgentes.length || omitidas ? '‼ URGENTE · ' : ''}HN AGRO", 'HN AGRO'],
  ['resumen · sin lo que NO pudo', RS, "${no.length ? ' · NO pudo: ' + hizo(no) : ''}", ''],
  ['resumen · el pie promete inmediatos', RS, '${inmediatos ? ', '${true ? '],
  ['verificar · sin señal propia da ok', D, 'return { ok: false, motivo: `la corrida nueva de ${v.workflow} está viva pero no dio señal de vida propia', 'return { ok: true, motivo: `la corrida nueva de ${v.workflow} está viva pero no dio señal de vida propia'],
  ['indeterminado · no reintenta (no espera)', RB, 'if (verif && verif.ok === null && i.verificar && !i.urgente) i.esperando = true;', ''],
  ['indeterminado · nunca avisa', RB, 'if (i.indeterminadas >= MAX_INDETERMINADAS) {', 'if (false) {'],
  ['indeterminado · borra la verificación pendiente', RB, "else {   // [n3 · 1] indeterminado", "else { i.verificar = null;   // [n3 · 1] indeterminado"],
  ['arreglado · no verifica al cerrar', RB, 'const vc = f && deps.actions ? verificarArreglo(', 'const vc = false ? verificarArreglo('],
  ['verificar · la colgada viva no cuenta', D, 'if (v.trabada != null && cs.some(', 'if (false && cs.some('],
  ['urgente · espera en silencio igual', RB, '&& !(p && p.esperando) && !i.urgente;', '&& !(p && p.esperando);'],
  ['urgente · sin URGENTE en el asunto de varios', RB, 'avisos.length === 1 ? asunto0 : urg + asunto0', 'asunto0'],
  ['espera extra · no espera la ronda verificada', RB, '{ i.esperando = true; i.esperaExtra = true; }', '{ i.esperaExtra = true; }'],
  ['config · sin piso de 65 min', F, 'Math.max(min, x)', 'x'],

  ['público · imprime los ids de estación', M, 'const publico = { abiertos: clavesPublicas(Object.keys(estado.incidentes))', 'const publico = { abiertos: Object.keys(estado.incidentes)'],
];

const base = process.env.ROBOT_TMP || os.tmpdir();
function copia() {
  const d = fs.mkdtempSync(path.join(base, 'cn-robot-'));
  for (const rel of COPIAR) fs.cpSync(path.join(RAIZ, rel), path.join(d, rel), { recursive: true, filter: (s) => !s.includes('node_modules') });
  return d;
}
const correr = (d) => spawnSync(process.execPath, ['--test', '--test-timeout=20000', T, T2, T3], { cwd: d, encoding: 'utf8', timeout: 300000 }).status !== 0;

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
