// Control negativo CONTADO de torre-vivo: se rompe UNA regla por vez en una copia (carpeta temporal) y se corren ahí los
// tests que la cubren; cada mutante tiene que hacer fallar al menos uno. Antes se corre la copia SIN tocar: tiene que pasar.
// Correr (desde la raíz del repo): node torre-vivo/test/control-negativo.mjs        (~5 min: el simulador tarda)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const T = (n) => `torre-vivo/test/${n}.test.mjs`;
const RAPIDOS = ['receptor', 'qc', 'fallas', 'revision-n3', 'revision-n3-v2', 'revision-n3-v3', 'revision-n3-v4', 'revision-n3-v5', 'revision-n3-v6', 'revision-n3-v7', 'revision-n3-v8', 'revision-n3-v9', 'revision-n3-v10', 'revision-n3-v11', 'revision-n3-v12', 'revision-n3-v13', 'revision-n3-v14', 'revision-n3-v15', 'revision-n3-v16', 'revision-n3-v17', 'propiedades-fallas'].map(T);
const SIM = [T('simulador')];

// [nombre, archivo, buscar, reemplazo, tests]
const MUTANTES = [
  ['receptor · no controla el checksum', 'torre-vivo/lib/receptor.mjs', 'if (sha256(buf) !== shaDeclarado) {', 'if (false) {', RAPIDOS],
  ['receptor · escribe aunque exista (pisa duplicados)', 'torre-vivo/lib/receptor.mjs', '{ soloSiNoExiste: true, tipo:', '{ soloSiNoExiste: false, tipo:', RAPIDOS],
  ['receptor · acepta archivos de otra torre', 'torre-vivo/lib/receptor.mjs', "if (n.torre !== torre) return r(403", "if (false) return r(403", RAPIDOS],
  ['credencial · no compara el token', 'torre-vivo/lib/credenciales.mjs', 'if (!crypto.timingSafeEqual(a, b))', 'if (false)', RAPIDOS],
  ['formato · no cuenta las filas del crudo', 'torre-vivo/lib/formato.mjs', "if (leidas !== n) return { ok: false", "if (false) return { ok: false", RAPIDOS],
  ['inventario · ignora los «sin dato» (la cuenta del CAN)', 'torre-vivo/lib/inventario.mjs', 'else if (sd.has(sello(t))) out.sinDato++;\n      else { out.faltan.push(', 'else { out.faltan.push(', RAPIDOS],
  ['inventario · ignora los «sin dato» (los pendientes)', 'torre-vivo/lib/inventario.mjs', 'else if (sd.has(sello(t))) out.sinDato++;          // hueco real', '// hueco real', RAPIDOS],
  ['qc · sin la regla de lluvia', 'torre-vivo/lib/qc.mjs', "marca(['FC', 'LE'], 'lluvia');", ';', RAPIDOS],
  ['fallas · la comunicación cortada llama a un humano', 'torre-vivo/lib/fallas.mjs', "fallas.push(falla('callada', 'comunicacion', 'comunicacion',", "fallas.push(falla('callada', 'urgente', 'comunicacion',", RAPIDOS],
  ['fallas · sin lente sucia', 'torre-vivo/lib/fallas.mjs', 'senal24 < u.senalSuciaPct)', 'senal24 < 0)', RAPIDOS],
  ['fallas · las banderas con lluvia cuentan', 'torre-vivo/lib/fallas.mjs', 'secas6 = u6.filter((f) => !llovio(filas, f.ms, 3));', 'secas6 = u6;', RAPIDOS],
  ['fallas · sin torre inclinada', 'torre-vivo/lib/fallas.mjs', 'Math.abs(incl - base.inclinacionDeg) > u.inclinacionDeg)', 'false)', RAPIDOS],
  ['fallas · sin proyección de batería', 'torre-vivo/lib/fallas.mjs', 'const dias = [dV, dRUrg]', 'const dias = []', RAPIDOS],
  ['fallas · sin histéresis de batería', 'torre-vivo/lib/fallas.mjs', "abiertas.has('bateria') ? u.bateriaCierreDias : u.bateriaUrgenteDias", 'u.bateriaUrgenteDias', [...SIM, T('revision-n3-v7')]],
  ['fallas · sin agua en el gabinete', 'torre-vivo/lib/fallas.mjs', 'rh2 > u.gabineteAguaRh)', 'rh2 > 999)', RAPIDOS],
  ['fallas · el reloj no se mira', 'torre-vivo/lib/fallas.mjs', 'Math.abs(deriva) > u.relojVisitaS)', 'false)', RAPIDOS],
  ['fallas · RH saturado cuenta como clavado', 'torre-vivo/lib/fallas.mjs', "if (v === 'RH' && xs[0] >= 99.5) {", 'if (false) {', RAPIDOS],
  ['fallas · lo no evaluable se da por sano (cierra)', 'torre-vivo/lib/fallas.mjs', 'const evaluadas = CODIGOS.filter((c) => (detectados.has(c) && !noEval.has(c) && !subsumidas.has(c)) || recuperadas.has(c));', 'const evaluadas = [...CODIGOS];', RAPIDOS],
  ['incidentes · el aviso se repite', 'torre-vivo/lib/incidentes.mjs', 'if (a.avisar && !i.avisado) {', 'if (a.avisar) {', RAPIDOS],
  ['incidentes · lo no evaluado se cierra', 'torre-vivo/lib/incidentes.mjs', 'if (abiertasPorClave.has(clave) || !ev.has(clave)) continue;', 'if (abiertasPorClave.has(clave)) continue;', RAPIDOS],
  // revisión n3 de Codex (NO ENTRA de #37 y bloqueantes 2 y 4 de #38)
  ['receptor · no valida el nombre original (path traversal)', 'torre-vivo/lib/receptor.mjs', 'if (!nombreOriginalSeguro(nombre)) {', 'if (false) {', RAPIDOS],
  ['formato · el nombre con «..» pasa', 'torre-vivo/lib/formato.mjs', "return !nombre.includes('..');", 'return true;', RAPIDOS],
  ['formato · el crudo que no cubre la hora cuenta como completo', 'torre-vivo/lib/formato.mjs', 'const parcial = otroHz || cobertura < COBERTURA_MIN;', 'const parcial = false;', RAPIDOS],
  ['formato · los tiempos hacia atrás cuentan', 'torre-vivo/lib/formato.mjs', 'if (!(seg > antSeg)) { atras++; continue; }', '', RAPIDOS],
  ['fallas · sin sus columnas se da por evaluada (cierra)', 'torre-vivo/lib/fallas.mjs', 'if (fs.length && !cero.length && !pocas.length) return true;', 'return true;', RAPIDOS],
  ['inventario · «faltan: []» aunque no miró todo', 'torre-vivo/lib/inventario.mjs', 'if (!out.completo && !out.faltan.length) out.faltan = null;', '', RAPIDOS],
  ['inventario · el punto pasa por encima del faltante', 'torre-vivo/lib/inventario.mjs', "const nuevo = primerFaltante != null ? (tipo === 'resumen' ? primerFaltante - MEDIA : primerFaltante) : ultimoMirado;", 'const nuevo = ultimoMirado;', RAPIDOS],
  ['inventario · sin tope operativo avisado (corta callado)', 'torre-vivo/lib/inventario.mjs', 'if (faltaMirar) { out.completo = false;', 'if (false) { out.completo = false;', RAPIDOS],
  ['receptor · /confirmar no mira el tamaño real', 'torre-vivo/lib/receptor.mjs', 'if (tam > MAX_CRUDO) {', 'if (false) {', RAPIDOS],
  ['credencial · acepta tokens débiles', 'torre-vivo/lib/credenciales.mjs', 'if (!tokenFuerte(m[1])) return', 'if (false) return', RAPIDOS],
  ['ronda · un objeto ilegible cuenta como «la torre habló»', 'torre-vivo/robot-torres.mjs', 'if (!fs) { ilegibles++; continue; }', 'if (!fs) { if (ultimoMs == null || n.ms > ultimoMs) ultimoMs = n.ms; continue; }', RAPIDOS],
  ['ronda · el último día completo sale como «ayer»', 'torre-vivo/robot-torres.mjs', 'esAyer: !!deAyer', 'esAyer: true', RAPIDOS],
  ['torre · no pide los atrasados al volver', 'torre-vivo/simulador/torre-sim.mjs', 'if (volvio || ms - est.ultimoPendientes >= H) {', 'if (false) {', SIM],
  // revisión n3 v2 de Codex
  ['v2 #37-1 · null explícito cae a la última fila', 'torre-vivo/lib/fallas.mjs', "Object.prototype.hasOwnProperty.call(e, 'ultimoArchivoMs') ? e.ultimoArchivoMs : (filas.length", "(e.ultimoArchivoMs ?? null) != null ? e.ultimoArchivoMs : (filas.length", RAPIDOS],
  ['v2 #37-2 · basta UNA de las columnas', 'torre-vivo/lib/fallas.mjs', 'if (fs.length && !cero.length && !pocas.length) return true;', 'if (fs.length && cero.length < cols.length && !pocas.length) return true;', RAPIDOS],
  ['v2 #37-2 · batería sin V_BAT en el último dato', 'torre-vivo/lib/fallas.mjs', "if (!Number.isFinite(ult.V_BAT)) for (const c of ['bateria', 'bateria-baja'])", "if (ult.V_BAT === undefined) for (const c of ['bateria', 'bateria-baja'])", RAPIDOS],
  ['v2 #37-2 · batería sin datos para proyectar', 'torre-vivo/lib/fallas.mjs', 'if (proyCruda.motivo) for', 'if (false) for', RAPIDOS],
  ['v2 #37-3 · el tipo terminado vuelve a empezar', 'torre-vivo/lib/inventario.mjs', "if (cursor && cursor[tipo] === TERMINADO) { out.siguiente[tipo] = TERMINADO; continue; }", '', RAPIDOS],
  ['v2 #37-3 · no marca «terminado»', 'torre-vivo/lib/inventario.mjs', '    else out.siguiente[tipo] = TERMINADO;', '', RAPIDOS],
  ['v2 #37-4 · el múltiple se guarda entero', 'torre-vivo/lib/receptor.mjs', "if (n.tipo === 'resumen' && v.filas.length > 1) return", 'if (false) return', RAPIDOS],
  ['v2 #37-4 · leerFilas no deduplica', 'torre-vivo/robot-torres.mjs', 'const unicas = [...porSello.values()].sort((a, b) => a.ms - b.ms);', 'const unicas = filas;', RAPIDOS],
  ['v2 #37-5 · el log lleva el pathname', 'torre-vivo/receptor-netlify.mjs', 'rutaParaLog(url.pathname), res.status', 'url.pathname, res.status', RAPIDOS],
  ['v2 #38-2 · callada sin no evaluadas', 'torre-vivo/lib/fallas.mjs', 'noEvaluadas: CODIGOS.filter((c) => c !== detectado)', 'noEvaluadas: [].filter((c) => c !== detectado)', RAPIDOS],
  ['v2 #38-2 · callada dice «sin urgencias»', 'torre-vivo/lib/avisos.mjs', 'const estaCallada = callada || !!fCallada;', 'const estaCallada = false;', RAPIDOS],
  ['v2 OBS · token sin verificación', 'torre-vivo/lib/credenciales.mjs', 'if (!m || verificacion(m[1]) !== m[2]) return false;', 'if (!m) return false;', RAPIDOS],
  // revisión n3 v3 de Codex
  ['v3 #37-1 · el analizador cierra con un solo valor', 'torre-vivo/lib/fallas.mjs', "'analizador-ciego': { cols: ['SIGNAL_IRGA', 'DIAG_IRGA_FRAC'], min: 3,", "'analizador-ciego': { cols: ['SIGNAL_IRGA', 'DIAG_IRGA_FRAC'], min: 1,", RAPIDOS],
  ['v3 #37-2 · la ronda ciega borra la abierta', 'torre-vivo/robot-torres.mjs', 'const siguen = antes.filter((c) => !x.evaluadas.includes(c));', 'const siguen = [];', RAPIDOS],
  ['v3 #37-3 · QC sobre las recibidas', 'torre-vivo/lib/qc.mjs', 'const n = Math.max(out.length, esperadas) || 1;', 'const n = out.length || 1;', RAPIDOS],
  ['v3 #38 · noEvaluadas sólo con columnas faltantes', 'torre-vivo/lib/fallas.mjs', 'CODIGOS.filter((c) => noEval.has(c) && !abiertasAhora.has(c) && !subsumidas.has(c))', 'CODIGOS.filter((c) => sinColumnas.has(c) && !abiertasAhora.has(c) && !subsumidas.has(c))', RAPIDOS],
  ['v3 #38 · con no evaluadas dice «sin urgencias»', 'torre-vivo/lib/avisos.mjs', "noEvaluadas.length ? `nada urgente en lo evaluado", "false ? `nada urgente en lo evaluado", RAPIDOS],
  // revisión n3 v4 de Codex: una sola regla de cobertura (alcanza con que una cuente filas en vez de válidas para que muera)
  ['v4 cobertura · cuenta filas, no mediciones válidas', 'torre-vivo/lib/fallas.mjs', 'const validas = (fs, c) => fs.filter((f) => f[c] != null && Number.isFinite(f[c])).length;', 'const validas = (fs, c) => (fs.some((f) => f[c] != null) ? fs.length : 0);', RAPIDOS],
  ['v4 cobertura · sónico ciego con 1 válida', 'torre-vivo/lib/fallas.mjs', "'sonico-ciego': { cols: ['DESCARTES_SONIC_FRAC'], min: 3,", "'sonico-ciego': { cols: ['DESCARTES_SONIC_FRAC'], min: 1,", RAPIDOS],
  ['v4 cobertura · gabinete-agua con 1 válida', 'torre-vivo/lib/fallas.mjs', "'gabinete-agua': { cols: ['RH_GABINETE'], min: 3,", "'gabinete-agua': { cols: ['RH_GABINETE'], min: 1,", RAPIDOS],
  ['v4 cobertura · gabinete-calor sin cobertura', 'torre-vivo/lib/fallas.mjs', 'cubre(\'gabinete-calor\', u24);', '', RAPIDOS],
  ['v4 cobertura · pluviómetro con 1 válida', 'torre-vivo/lib/fallas.mjs', "'pluviometro': { cols: ['P'], min: 40,", "'pluviometro': { cols: ['P'], min: 1,", RAPIDOS],
  ['v4 QC · sin la media hora previa', 'torre-vivo/lib/qc.mjs', '(consecutivas(anterior, f) ? anterior : null)', 'null', RAPIDOS],
  ['v4 QC · la previa entra al denominador', 'torre-vivo/robot-torres.mjs', "{ esperadas: 48, anterior: filas.find(", "{ esperadas: 48, anterior: null && filas.find(", RAPIDOS],
  // revisión n3 v5 de Codex: un mutante por invariante (los matan los tests dirigidos y las propiedades al azar)
  ['v5 I1 · el menor no se mira al escalar (else if)', 'torre-vivo/lib/fallas.mjs', "const pushMenor = (mayor, f) => { if (!fallas.some((x) => x.codigo === mayor) || abiertas.has(f.codigo)) fallas.push(f); else subsumidas.add(f.codigo); };", "const pushMenor = (mayor, f) => { if (!fallas.some((x) => x.codigo === mayor)) fallas.push(f); };", RAPIDOS],
  ['v5 I1 · RH saturada da clavada-RH por ausente', 'torre-vivo/lib/fallas.mjs', "{ noEval.add('clavada-RH'); sinColumnas.set('clavada-RH', 'RH saturada (niebla o rocío): no se puede saber'); continue; }", 'continue;', RAPIDOS],
  ['v5 I2 · QC con contexto de una fila que no es la anterior', 'torre-vivo/lib/qc.mjs', 'anterior: i ? (consecutivas(filas[i - 1], f) ? filas[i - 1] : null)', 'anterior: i ? filas[i - 1]', RAPIDOS],
  ['v5 I2 · clavada con huecos', 'torre-vivo/lib/fallas.mjs', 'const ventanaOk = ventanaLlena && continua(ventana);', 'const ventanaOk = ventanaLlena;', RAPIDOS],
  ['v5 I2 · clavada con NaN', 'torre-vivo/lib/fallas.mjs', 'ventana.some((f) => !Number.isFinite(f[v]))', 'ventana.some((f) => f[v] == null)', RAPIDOS],
  ['v5 I2 · ruido con tríos no seguidos', 'torre-vivo/lib/fallas.mjs', 'if (!consecutivas(uR[i - 1], uR[i]) || !consecutivas(uR[i], uR[i + 1]) || ![a, b, c].every(Number.isFinite)) { racha = 0; saltosSeg = 0; limpios = 0; continue; }', 'if (![a, b, c].every(Number.isFinite)) { racha = 0; saltosSeg = 0; limpios = 0; continue; }', RAPIDOS],
  ['v5 I2 · lluvia previa sólo con mediciones', 'torre-vivo/robot-torres.mjs', '(conMedicion(f) || Number.isFinite(f.P))', 'conMedicion(f)', RAPIDOS],
  ['v5 I3 · cualquier carga anula la proyección', 'torre-vivo/lib/fallas.mjs', 'filas.some((f) => f.ms > proyCruda.msUltimoMinimo && f.ms <= ahoraMs && cargaNormal(f))', 'filas.some((f) => f.ms > ahoraMs - 72 * H && f.ms <= ahoraMs && cargaNormal(f))', RAPIDOS],
  ['v5 I4 · LE faltante cuenta como cero', 'torre-vivo/lib/fallas.mjs', 'if (val.length < 44) return null;', '', RAPIDOS],
  // revisión n3 v6 de Codex
  ['v6 (a) · el cambio de estado de comunicación cierra el otro', 'torre-vivo/lib/fallas.mjs', 'evaluadas: [detectado], callada: true', "evaluadas: ['callada', 'perdida-datos'], callada: true", RAPIDOS],
  ['v6 (a) · se recupera sin latido', 'torre-vivo/lib/fallas.mjs', "if (!latidoOk) for (const c of ['callada', 'perdida-datos'])", "if (false) for (const c of ['callada', 'perdida-datos'])", RAPIDOS],
  ['v6 (b) · las filas de sólo P no entran al QC del día', 'torre-vivo/robot-torres.mjs', "diaLocal(f.ms - 1) === d && (conMedicion(f) || Number.isFinite(f.P))", "diaLocal(f.ms - 1) === d && conMedicion(f)", RAPIDOS],
  ['v6 (c) · ruido suma tríos de segmentos distintos', 'torre-vivo/lib/fallas.mjs', 'racha++; trios = Math.max(trios, racha);', 'racha++; trios++;', RAPIDOS],
  ['v6 (d) · la carga sola anula la proyección', 'torre-vivo/lib/fallas.mjs', 'const tensionRecupera = bateriaSana({ u, ult, u24 }) === true;', 'const tensionRecupera = true;', RAPIDOS],
  ['v6 (e) · cierre-cae con el último día lluvioso', 'torre-vivo/lib/fallas.mjs', "noEval.add('cierre-cae'); sinColumnas.set('cierre-cae', 'el último día completo fue lluvioso o sin cierre medible: no hay evidencia');", '', RAPIDOS],
  ['v6 propiedades · NaN en el último V_BAT', 'torre-vivo/lib/fallas.mjs', "if (!Number.isFinite(ult.V_BAT)) for (const c of ['bateria', 'bateria-baja'])", "if (ult.V_BAT == null) for (const c of ['bateria', 'bateria-baja'])", RAPIDOS],
  ['v6 propiedades · NaN como deriva del reloj', 'torre-vivo/lib/fallas.mjs', 'const deriva = Number.isFinite(derivaCruda) ? derivaCruda : null;', 'const deriva = derivaCruda ?? null;', RAPIDOS],
  // revisión n3 v7 de Codex: el cierre sólo con un predicado explícito de recuperación
  ['v7 · «no se detecta» alcanza para cerrar', 'torre-vivo/lib/fallas.mjs', 'if (r === true) recuperadas.add(c);', 'recuperadas.add(c);', RAPIDOS],
  ['v7 (1) · la batería se recupera sin el mínimo de 24 h', 'torre-vivo/lib/fallas.mjs', 'if (v24.length < 12 || Math.min(...v24) < x.u.bateriaCierreMinV)', 'if (false)', RAPIDOS],
  ['v7 (1) · la batería se recupera sin la última tensión', 'torre-vivo/lib/fallas.mjs', 'if (!fin(x.ult.V_BAT) || x.ult.V_BAT < x.u.bateriaCierreV)', 'if (!fin(x.ult.V_BAT))', RAPIDOS],
  ['v7 (2) · el latido ilegible es «sin latido»', 'torre-vivo/robot-torres.mjs', "catch { lat = { error: 'no se pudo leer latido.json' }; }", 'catch { lat = null; }', RAPIDOS],
  ['v7 (2) · la comunicación se recupera con el latido ilegible (y la guarda de latido)', 'torre-vivo/lib/fallas.mjs', "if (x.latido && x.latido.error) return 'no se pudo leer el latido';", '', RAPIDOS, [['torre-vivo/lib/fallas.mjs', "if (!latidoOk) for (const c of ['callada', 'perdida-datos'])", "if (!latidoOk && !(e.latido && e.latido.error)) for (const c of ['callada', 'perdida-datos'])"]]],
  ['v7 (3) · la detección del ruido suma segmentos', 'torre-vivo/lib/fallas.mjs', '{ saltosSeg++; saltos = Math.max(saltos, saltosSeg); limpios = 0; }', '{ saltosSeg++; saltos++; limpios = 0; }', RAPIDOS],
  ['v7 · ruido se recupera sin tríos limpios', 'torre-vivo/lib/fallas.mjs', 'else { limpios++; limpiosMax = Math.max(limpiosMax, limpios); }', 'else { limpios++; limpiosMax = 99; }', RAPIDOS],
  ['v7 propiedades · días completos con filas de sólo lluvia', 'torre-vivo/lib/fallas.mjs', 'd.filas.filter((f) => MED_COLS.some((c) => Number.isFinite(f[c]))).length >= 44', 'd.filas.length >= 44', RAPIDOS],
  ['v7 · el pluviómetro se recupera sin lluvia', 'torre-vivo/lib/fallas.mjs', "'pluviometro': (x) => si(x.ayerD && x.ayerD.filas.some((f) => fin(f.P) && f.P > 0)", "'pluviometro': (x) => si(x.ayerD", RAPIDOS],
  ['v7 · cierre-cae se recupera fuera de la banda', 'torre-vivo/lib/fallas.mjs', '&& d.cierre <= UMBRALES_QC.cierre[1])', ')', RAPIDOS],
  // revisión n3 v8 de Codex: la misma exigencia para abrir que para no cerrar; las retenidas en el resumen
  ['v8 · sin incidente abierto la carga breve anula la proyección', 'torre-vivo/lib/fallas.mjs', 'const tensionRecupera = bateriaSana({ u, ult, u24 }) === true;', "const tensionRecupera = !abiertas.has('bateria') || bateriaSana({ u, ult, u24 }) === true;", RAPIDOS],
  ['v8 · el resumen calla las retenidas', 'torre-vivo/lib/avisos.mjs', ': urg.length || retenidas.length ?', ': urg.length ?', RAPIDOS],
  ['v8 · la ronda no devuelve las retenidas', 'torre-vivo/lib/fallas.mjs', '  return { fallas, evaluadas, retenidas, incluidas', '  return { fallas, evaluadas, retenidas: [], incluidas', RAPIDOS],
  // revisión n3 v9 de Codex: pendiente robusta sin exigir monotonía
  ['v9 · la meseta anula la proyección (monotonía)', 'torre-vivo/lib/fallas.mjs', 'const mVentana = pendienteTheilSen(minimos, xs);', 'const mVentana = minimos.every((x, i) => !i || x < minimos[i - 1]) ? pendienteTheilSen(minimos, xs) : 0;', RAPIDOS],
  ['v9 · sin umbral de pendiente mínima', 'torre-vivo/lib/fallas.mjs', '(m <= u.bateriaPendienteVdia ?', '(m < 0 ?', RAPIDOS],
  ['v10 · Theil-Sen por posición del arreglo, no por día real', 'torre-vivo/lib/fallas.mjs', 'const mVentana = pendienteTheilSen(minimos, xs);', 'const mVentana = pendienteTheilSen(minimos);', RAPIDOS],
  ['v10 · Theil-Sen ignora las x', 'torre-vivo/lib/fallas.mjs', 'for (let j = i + 1; j < ys.length; j++) if (xs[j] !== xs[i]) ps.push((ys[j] - ys[i]) / (xs[j] - xs[i]));', 'for (let j = i + 1; j < ys.length; j++) ps.push((ys[j] - ys[i]) / (j - i));', RAPIDOS],
  ['v10 · sin la pendiente de los últimos 3 días', 'torre-vivo/lib/fallas.mjs', 'const dias = [dV, dRUrg]', 'const dias = [dV]', RAPIDOS],
  ['v10 · la de 3 días no exige días consecutivos', 'torre-vivo/lib/fallas.mjs', 'xs[n - 1] - xs[n - 3] === 2', 'true', RAPIDOS],
  // (v10) «la de 3 días también para la visita» es EQUIVALENTE: sólo cambia algo si esa pendiente llega al corte en < 3 días, y ahí ya sale la urgencia
  ['v10 · menos de 3 días: null sin motivo', 'torre-vivo/lib/fallas.mjs', 'if (!sinColumnas.has(c) && proyCruda.motivo) sinColumnas.set(c, proyCruda.motivo);', '', RAPIDOS],
  ['v11 · proyecta desde el último mínimo completo (viejo)', 'torre-vivo/lib/fallas.mjs', 'Math.max(0, (partida - u.bateriaCorteV) / -m)', 'Math.max(0, (minimos[minimos.length - 1] - u.bateriaCorteV) / -m)', RAPIDOS],
  ['v11 · la partida exige la ventana completa', 'torre-vivo/lib/fallas.mjs', 'const partida = recientes.length ?', 'const partida = recientes.length >= 12 ?', RAPIDOS],
  ['v11 · sin lecturas en 24 h: null sin motivo', 'torre-vivo/lib/fallas.mjs', 'if (partida == null) return { ...nada, motivo: \'sin lecturas de V_BAT en las últimas 24 h: no hay desde dónde proyectar\' };', 'if (partida == null) return nada;', RAPIDOS],
  ['v12 · la URL de R2 no firma el Content-Length', 'torre-vivo/lib/almacen.mjs', 'vence, headers: { \'content-length\': bytes } }).url;', 'vence }).url;', RAPIDOS],
  ['v12 · /confirmar no compara con lo declarado', 'torre-vivo/lib/receptor.mjs', 'if (tam !== decl.bytes) {', 'if (false) {', RAPIDOS],
  ['v12 · /confirmar lee el cuerpo para medir', 'torre-vivo/lib/receptor.mjs', 'const tam = await almacen.tamano(kEntrada);', 'const tam = (await almacen.leer(kEntrada))?.length ?? null;', RAPIDOS],
  ['v12 · gzip sin tope de salida', 'torre-vivo/lib/formato.mjs', 'zlib.gunzipSync(buf, { maxOutputLength: MAX_DESCOMPRIMIDO })', 'zlib.gunzipSync(buf)', RAPIDOS],
  ['v12 · la bomba se pide reenviar', 'torre-vivo/lib/receptor.mjs', 'reenviar: !v.definitivo', 'reenviar: true', RAPIDOS],
  ['v13 · sin tope de largo de línea', 'torre-vivo/lib/formato.mjs', 'if (fin - pos > MAX_LINEA) return LARGA;', '', RAPIDOS],
  ['v13 · sin tope de filas', 'torre-vivo/lib/formato.mjs', 'if (n > MAX_FILAS) return', 'if (false) return', RAPIDOS],
  ['v13 · no corta al pasar las filas declaradas', 'torre-vivo/lib/formato.mjs', 'if (leidas === n) return', 'if (false) return', RAPIDOS],
  ['v13 · tope de 64 MiB (no alcanza a 100 Hz)', 'torre-vivo/lib/formato.mjs', 'export const MAX_DESCOMPRIMIDO = 96 * 1024 * 1024;', 'export const MAX_DESCOMPRIMIDO = 64 * 1024 * 1024;', RAPIDOS],
  ['v13 · el resumen no cuenta sus líneas', 'torre-vivo/lib/formato.mjs', 'if (++saltos > MAX_LINEAS_RESUMEN)', 'if (false)', RAPIDOS],
  ['v13 · el tope de línea pide reenvío', 'torre-vivo/lib/formato.mjs', '({ ok: false, definitivo: true, motivo: `la línea', '({ ok: false, motivo: `la línea', RAPIDOS],
  ['v14 · «¿queda algo?» arma los períodos', 'torre-vivo/lib/inventario.mjs', '(tope < hasta && hayEsperado(tipo, ultimoMirado, hasta))', '(tope < hasta && esperados(tipo, ultimoMirado, hasta).length > 0)', RAPIDOS],
  ['v14 · el cursor no mira la cota', 'torre-vivo/lib/receptor.mjs', 'if (ms < cotaInferior(altaDe(cfg), ahoraMs)) return r(422', 'if (false) return r(422', RAPIDOS],
  ['v14 · el archivo no mira la cota', 'torre-vivo/lib/receptor.mjs', 'if (n.ms + DIA_MS < cotaInferior(altaDe(cfg), ahoraMs)) return', 'if (false) return', RAPIDOS],
  ['v14 · /sin-dato sin tope de nombres', 'torre-vivo/lib/receptor.mjs', 'if (lista.length > MAX_SIN_DATO) return', 'if (false) return', RAPIDOS],
  ['v14 · /sin-dato anota cualquier fecha', 'torre-vivo/lib/receptor.mjs', 'n.torre === torre && n.ms >= cota && n.ms <= ahoraMs', 'n.torre === torre', RAPIDOS],
  ['v14 · sin tope de cuerpo JSON', 'torre-vivo/lib/receptor.mjs', 'if (ruta !== \'/torre/v1/archivo\' && cuerpo.length > MAX_JSON) return', 'if (false) return', RAPIDOS],
  ['v14 · el resumen no mide sus líneas', 'torre-vivo/lib/formato.mjs', 'if (i - ant - 1 > MAX_LINEA_RESUMEN) return', 'if (false) return', RAPIDOS],
  ['v14 · el resumen sin tope de filas', 'torre-vivo/lib/formato.mjs', 'if (n > MAX_FILAS_RESUMEN) return', 'if (false) return', RAPIDOS],
  ['v14 · csv-simple parte sin topes', 'torre-vivo/adaptadores/index.mjs', 'const t = topes(buf, 1); if (t) return t;', '', RAPIDOS],
  ['v14 · la falla del adaptador pide reenvío', 'torre-vivo/lib/receptor.mjs', 'reenviar: !c.definitivo', 'reenviar: true', RAPIDOS],
  ['v14 · Netlify lee el cuerpo entero', 'torre-vivo/receptor-netlify.mjs', 'if (n > max) { try', 'if (false) { try', RAPIDOS],
  ['v14 · sin tope de días por pedido', 'torre-vivo/lib/inventario.mjs', 'const dMax = Math.min(DIAS_MAX_PEDIDO_TOPE, ', 'const dMax = (', RAPIDOS],
  ['v14 · /pendientes arranca antes de la cota', 'torre-vivo/lib/inventario.mjs', 'if (!conCursor) desde = Math.max(desde, cotaInferior(altaMs, ahoraMs));', '', RAPIDOS],
  ['v15 · parcial con el sha en la clave', 'torre-vivo/lib/receptor.mjs', 'const kp = `torres/${torre}/crudo-parcial/${diaUTC(n.ms)}/${n.sello}.csv.gz`', 'const kp = `torres/${torre}/crudo-parcial/${diaUTC(n.ms)}/${n.sello}.${shaC.slice(0, 12)}.csv.gz`', RAPIDOS],
  ['v15 · el parcial repetido no es duplicado', 'torre-vivo/lib/receptor.mjs', 'const nuevoP = !(shaPrevio && shaPrevio.toString() === shaC);', 'const nuevoP = true;', RAPIDOS],
  ['v15 · listado sin tope', 'torre-vivo/lib/inventario.mjs', 'const ks = await almacen.listar(prefijo, { max: max + 1 });', 'const ks = await almacen.listar(prefijo);', RAPIDOS],
  ['v15 · el listado cortado no se avisa', 'torre-vivo/lib/inventario.mjs', 'if (inc.length) { out.completo = false;', 'if (false) { out.completo = false;', RAPIDOS],
  ['v15 · R2 ignora el tope', 'torre-vivo/lib/almacen.mjs', 'if (!(Number.isInteger(max) && max > 0)) return listarTodo(prefijo);', 'return listarTodo(prefijo);', RAPIDOS],
  ['v15 · sin tope de subidas vivas', 'torre-vivo/lib/receptor.mjs', 'if (!yaEsta && vivas >= MAX_SUBIDAS_PENDIENTES) return', 'if (false) return', RAPIDOS],
  ['v15 · las subidas vencidas no se borran', 'torre-vivo/lib/receptor.mjs', 'if (venceMs + MARGEN_SUBIDA_S * 1000 < ahoraMs) {', 'if (false) {', RAPIDOS],
  ['v15 · /confirmar no limpia las vencidas', 'torre-vivo/lib/receptor.mjs', 'await limpiarSubidas(almacen, torre, ahoraMs);     // (v15)', '// (v15)', RAPIDOS],
  ['v15 · la cota es el alta aunque sea vieja', 'torre-vivo/lib/inventario.mjs', 'Math.max(Number.isFinite(altaMs) ? altaMs : -Infinity, ahoraMs - DIAS_HISTORIA_MAX * 24 * H)', '(Number.isFinite(altaMs) ? altaMs : ahoraMs - DIAS_HISTORIA_MAX * 24 * H)', RAPIDOS],
  ['v15 · la cota sólo en la última fila', 'torre-vivo/lib/receptor.mjs', 'if (viejas) { await anotarRechazo', 'if (false) { await anotarRechazo', RAPIDOS],
  ['v16 · esperados cuenta antes del corte', 'torre-vivo/lib/inventario.mjs', '      if (falta && n >= lim) { cortado = true; break; }  // (v16) ANTES de contar: esperados = sólo lo procesado en esta página\n      out.esperados++;', '      out.esperados++;\n      if (falta && n >= lim) { cortado = true; break; }', RAPIDOS],
  ['v16 · el robot evalúa con el listado cortado', 'torre-vivo/robot-torres.mjs', '    if (listadoIncompleto.length) {', '    if (false) {', RAPIDOS],
  ['v16 · el resumen no dice «listado incompleto»', 'torre-vivo/lib/avisos.mjs', '    if (listadoIncompleto) {\n      p.push', '    if (false) {\n      p.push', RAPIDOS],
  ["v17 · /sin-dato no deduplica", "torre-vivo/lib/receptor.mjs", "const ns = [...new Map(validos.map((n) => [`${n.tipo}/${n.sello}`, n])).values()];", "const ns = validos;", RAPIDOS],
  ["v17 · /sin-dato cuenta lo pedido, no lo escrito", "torre-vivo/lib/receptor.mjs", "{ soloSiNoExiste: true })) anotados++;", "{ soloSiNoExiste: true }) || true) anotados++;", RAPIDOS],
  ["v17 · el robot arma la base con el listado cortado", "torre-vivo/robot-torres.mjs", "if (!listadoIncompleto.length && (!b ||", "if (true && (!b ||", RAPIDOS],
  ["v17 · la torre cortada entra en la referencia de CO₂", "torre-vivo/robot-torres.mjs", "t !== torre && !datos[t].listadoIncompleto.length)", "t !== torre)", RAPIDOS],
  ['v9 · pendiente por los extremos (sin la mediana)', 'torre-vivo/lib/fallas.mjs', '  return ps.length % 2 ? ps[m] : (ps[m - 1] + ps[m]) / 2;', '  return (ys[ys.length - 1] - ys[0]) / (ys.length - 1);', RAPIDOS],
];

const COPIAR = ['torre-vivo', 'sipan-alto-valle/lib'];
function copia() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'torre-cn-'));
  for (const rel of COPIAR) fs.cpSync(path.join(RAIZ, rel), path.join(d, rel), { recursive: true });
  return d;
}
function correr(d, tests) {
  const r = spawnSync(process.execPath, ['--test', ...tests], { cwd: d, encoding: 'utf8' });
  const m = /# fail (\d+)/.exec(r.stdout || '') || /ℹ fail (\d+)/.exec(r.stdout || '');
  return m ? Number(m[1]) : (r.status ? 1 : 0);
}

const base = copia();
const rojosBase = correr(base, [...RAPIDOS, ...SIM]);
fs.rmSync(base, { recursive: true, force: true });
if (rojosBase) { console.error(`la copia SIN mutar tiene ${rojosBase} test(s) en rojo: arreglar antes`); process.exit(1); }
console.log('copia sin mutar: verde');

let vivos = 0;
// (v7) un mutante puede romper VARIOS lugares a la vez (6.º elemento: [[archivo, buscar, poner], ...]): con dos capas que
// protegen lo mismo (la guarda de cobertura y el predicado de RECUPERACION), romper una sola no cambia los cierres
for (const [nombre, rel, buscar, poner, tests, mas = []] of MUTANTES) {
  const d = copia();
  let falta = false;
  for (const [r, b, q] of [[rel, buscar, poner], ...mas]) {
    const f = path.join(d, r);
    const s = fs.readFileSync(f, 'utf8');
    if (!s.includes(b)) { falta = true; break; }
    fs.writeFileSync(f, s.replace(b, () => q));
  }
  if (falta) { console.error(`✗ ${nombre}: el texto a romper no está (¿cambió el código?)`); vivos++; fs.rmSync(d, { recursive: true, force: true }); continue; }
  const rojos = correr(d, tests);
  fs.rmSync(d, { recursive: true, force: true });
  console.log(`${rojos ? '✓ muerto ' : '✗ VIVO   '} ${nombre}${rojos ? ` (${rojos} test(s) en rojo)` : ''}`);
  if (!rojos) vivos++;
}
console.log(`${MUTANTES.length - vivos}/${MUTANTES.length} mutantes muertos`);
process.exit(vivos ? 1 : 0);
