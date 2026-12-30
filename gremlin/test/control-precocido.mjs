// [r77] Control negativo CONTADO de test/precocido.test.mjs: rompe una cosa por vez en una copia de lib/ y exige rojo.
// Antes corre la copia SIN romper (tiene que pasar entera). Correr: node test/control-precocido.mjs  (dentro de gremlin/)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const F = 'precocido.mjs';
const MUTANTES = [
  ['la ruta sin el zoom', F, '`${RAIZ}/${prod}/${t}/${z}/${x}/${y}.png`', '`${RAIZ}/${prod}/${t}/${x}/${y}.png`'],
  ['x e y cruzados', F, '`${RAIZ}/${prod}/${t}/${z}/${x}/${y}.png`', '`${RAIZ}/${prod}/${t}/${z}/${y}/${x}.png`'],
  ['sólo hasta z4', F, 'export const Z_MIN = 3, Z_MAX = 5;', 'export const Z_MIN = 3, Z_MAX = 4;'],
  ['la llave ignorada', F, "if (llave !== 'si') {", 'if (false) {'],
  ['seco que baja igual', F, "if (modo === 'seco') {", 'if (false) {'],
  ['escribe la tesela a la que le faltó una nativa', F, 'if (rp.faltan > 0) { faltan++; continue; }', ''],
  ['incompleto marcado como completo', F, "const estado = faltan === 0 ? 'completo' : 'incompleto'", "const estado = 'completo'"],
  ['acepta nativas que no son PNG válidos', F, "const img = r.status === 200 && !motivoPngMalo(r.buf) ? decodificarPng(r.buf) : null;", 'const img = decodificarPng(r.buf) || (r.status === 200 ? { w: 678, h: 678, rgba: new Uint8Array(678 * 678 * 4) } : null);'],
  ['rehace los completos', F, "if (q && (q.estado === 'completo' || (q.intentos || 0) >= MAX_INTENTOS)) continue;", "if (q && (q.intentos || 0) >= MAX_INTENTOS) continue;"],
  ['sin tope de intentos', F, "if (q && (q.estado === 'completo' || (q.intentos || 0) >= MAX_INTENTOS)) continue;", "if (q && q.estado === 'completo') continue;"],
  ['del más viejo al más nuevo', F, 'cola.sort((a, b) => b.ms - a.ms ||', 'cola.sort((a, b) => a.ms - b.ms ||'],
  ['sin tope de pedidos', F, 'if (res.pedidos + plan.nativas.size > maxPedidos) {', 'if (false) {'],
  ['sin UA', F, "headers: { 'user-agent': UA, accept:", 'headers: { accept:'],
  ['no corta ante un 429', F, "if (r.status === 429 || r.status === 403) cortar = `SLIDER respondió ${r.status}`;\n      else ", ''],
  ['retención sin límite (no borra nunca)', F, "const viejos = Object.keys(e.ind.tiempos).filter((t) => !(tiempoMs(t) >= desde));", 'const viejos = [];'],
  ['la retención sin acotar', F, 'export const acotarRetencion = (v) => acotar(v, RETENCION_DEF_H, RETENCION_MIN_H, RETENCION_MAX_H);', 'export const acotarRetencion = (v) => Number(v) || RETENCION_DEF_H;'],
  ['retención de 12 h por defecto', F, 'RETENCION_DEF_H = 6,', 'RETENCION_DEF_H = 12,'],
  ['el visible de noche pide nativas', F, "if (PRODUCTOS[prod].diurno && enteraDeNoche(z, x, y, ms)) {", 'if (false) {'],
  ["el índice antes de las teselas",F,"    await enParalelo(aEscribir, PARALELO_ESCRITURA, async ({ s, png }) => {","    e.ind.tiempos[t] = { estado: 'completo', n: aEscribir.length, faltan: 0, intentos: 1 }; await almacen.escribir(claveIndice(prod), JSON.stringify(e.ind), { tipo: 'application/json' });\n    await enParalelo(aEscribir, PARALELO_ESCRITURA, async ({ s, png }) => {"],
  ['cita sin GREMLIN', F, "cita: prod === 'gremlin' ? CITA_GREMLIN + ' · ' + CITA : CITA,", 'cita: CITA,'],
  // [Codex n3-r77-colector] borrado diferido, retención contra SLIDER, índice estricto, la hora en el PNG, logs por categoría
  ['borra en la misma corrida en que sale del índice', F, 'if (!(ahoraMs - q.salio > ESPERA_BORRADO_MS)) continue;', ''],
  ['borra lo de borrar sin mirar si venció según SLIDER', F, 'if (!(tiempoMs(q.t) < desde) || e.ind.tiempos[q.t]) continue;', ''],
  ['el reloj contra SLIDER con 1 día de tolerancia', F, 'Math.abs(ahoraMs - masNuevoMs) <= DESFASE_MAX_MS', 'ahoraMs - masNuevoMs <= 86400000'],
  ['la retención contra el reloj local', F, 'const desde = (Number.isFinite(masNuevoMs) ? masNuevoMs : ahoraMs) - ret * HORA', 'const desde = ahoraMs - ret * HORA'],
  ['tiempos y borrar sin ser disjuntos', F, 'if (vistos.has(b.t) || Object.prototype.hasOwnProperty.call(j.tiempos, b.t)) return nuevo;', 'if (vistos.has(b.t)) return nuevo;'],
  ['borrar sin validar la forma', F, "if (!b || typeof b !== 'object' || !RE_T.test(String(b.t)) || !Number.isFinite(tiempoMs(b.t)) || !Number.isFinite(b.salio)) return nuevo;", 'if (!b) return nuevo;'],
  ['el PNG sin la etiqueta de su hora', F, 'const b = conEtiqueta(png, etiqueta(prod, t, s.z, s.x, s.y));', 'const b = png;'],
  ['la etiqueta con x e y cruzados', F, "export const etiqueta = (prod, t, z, x, y) => prod + '/' + t + '/' + z + '/' + x + '/' + y;", "export const etiqueta = (prod, t, z, x, y) => prod + '/' + t + '/' + z + '/' + y + '/' + x;"],
  ['el log con el mensaje del error', F, "return cat + (http ? ' http ' + http[1] : '');", "return cat + ' ' + m;"],
  // [r77 · reintento] los 5xx y la red de R2 se reintentan; un 4xx no; lo que no quedó no se publica; con el índice caído no se borra
  ['sin reintento', F, 'if (!reintentable(e) || i >= REINTENTO_ESPERAS_MS.length) throw e;', 'throw e;'],
  ['reintenta un 4xx', F, 'if (st != null) return st >= 500;', 'if (st != null) return st >= 400;'],
  ['sin jitter ni espera exponencial', F, 'const ms = Math.round(REINTENTO_ESPERAS_MS[i] * (0.75 + 0.5 * azar()));', 'const ms = 500;'],
  ['el reintento ignora el presupuesto', F, 'if (reloj() + ms > vence) throw e;', ''],
  ['DELETE sin reintento', F, '(k) => conReintento(() => almacen.borrar(k), reint).then(', '(k) => almacen.borrar(k).then('],
  ['publica el tiempo con teselas que no quedaron', F, 'no lo publico`);\n      continue;', 'no lo publico`);'],
  ['borra aunque falle el índice', F, 'if (noBorrar || cortarAlmacen) {', 'if (false) {'],
  ['sin tope de escrituras fallidas', F, 'if (res.escrituras_fallidas >= TOPE_ESCRITURAS_FALLIDAS) cortarAlmacen = true;', ''],
  ['el log del reintento con el mensaje', F, "log(`precocido: reintento:${categoriaError(e).replace(/^error:/, '')} (${i + 2}/${total})`);", 'log(`precocido: reintento:${e.message} (${i + 2}/${total})`);'],
  // [r2 · T1] el visible fuera del precocido; lo que quedó se drena
  ['band_02 de vuelta en el precocido', F, "export const PRODUCTOS_PRE = Object.freeze(['geocolor', 'gremlin']);", "export const PRODUCTOS_PRE = Object.freeze(['geocolor', 'band_02', 'gremlin']);"],
  ['los retirados no se drenan', F, '    est[prod] = { tiempos: [], retirado: true, ...r }; retiradosLeidos++;', '    retiradosLeidos++;'],
  ['drena los retirados sin el OK del maker', F, 'export const DRENAR_RETIRADOS = false;', 'export const DRENAR_RETIRADOS = true;'],
  ['el retirado sin la marca en el índice', F, '...(retirado ? { retirado: true } : {}),', ''],
  // [r2 · T2] z5 sólo en la caja de la Argentina y sus bordes; el borrado, con la geometría entera
  ['z5 sin la caja', F, '      if ((!caja || enCaja(z, x, y)) && !validarTesela(prod, z, x, y)', '      if (!validarTesela(prod, z, x, y)'],
  ['el borrado sólo con la caja', F, 'for (const [x, y] of teselasDe(prod, z, { caja: false })) out.push(claveTesela(prod, t, z, x, y));', 'for (const [x, y] of teselasDe(prod, z)) out.push(claveTesela(prod, t, z, x, y));'],
  ['la caja sin el borde', F, 'export const BORDE_TESELAS_Z5 = 1;', 'export const BORDE_TESELAS_Z5 = 0;'],
  ['la caja sin Misiones', F, 'este: -53.637383,', 'este: -57,'],
  ['la caja también en z4', F, 'if (z < Z_CAJA) return true;', 'if (z < Z_CAJA - 1) return true;'],
  ['el índice sin z_caja', F, '  z_caja: { [Z_CAJA]: cajaZ(Z_CAJA) },', ''],
  ['el índice sin la caja', F, '[Z_CAJA]: cajaZ(Z_CAJA), ', ''],
  // [r2 · T3] sólo medir las transparentes (se escriben igual), «ok» aparte de «con falla», sin contar dos veces
  ['transparente: la falla contada como ok', F, 'const ok = rp.faltan === 0 && s.nat.every((k) => imgs.has(k)), vacia', 'const ok = true, vacia'],
  ['transparente: deja de escribirlas', F, 'if (vacia) v[ok ? 2 : 3]++;\n      }', 'if (vacia) v[ok ? 2 : 3]++;\n        if (vacia) continue;\n      }'],
  ['transparente: el alfa mal mirado', F, 'for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 0) return false;', 'for (let i = 0; i < rgba.length; i += 4) if (rgba[i] !== 0) return false;'],
  ['transparente: no descuenta al rehacer', F, 'if (previo && previo.tr) acumularMedicion(acum, diaDeT(t), previo.tr, -1);', ''],
  ['transparente: la medición fuera del índice', F, ', tr: med };', ' };'],
  ['transparente: el acumulado sin recorte de días', F, '  for (const dia of Object.keys(out).sort().slice(0, -DIAS_MEDICION)) delete out[dia];', ''],
  // [r2 · T5] el contador del mes: cada PUT intentado, leído del índice anterior; aviso uno por mes; GREMLIN y GeoColor intactos
  ['contador: no cuenta los PUT', F, 'escribir: (...a) => { ops.a++; return crudo.escribir(...a); },', 'escribir: (...a) => crudo.escribir(...a),'],
  ['contador: sin el PUT del propio índice', F, 'e.ind.operaciones = contadorAhora(1);', 'e.ind.operaciones = contadorAhora(0);'],
  ['contador: arranca de cero cada corrida', F, 'const C = contadorInicial(contadores, ahoraMs)', 'const C = contadorInicial([], ahoraMs)'],
  ['contador: toma el menor del mes', F, 'const del = validos.filter((c) => c.mes === mes).sort((a, b) => b.clase_a - a.clase_a)[0];', 'const del = validos.filter((c) => c.mes === mes).sort((a, b) => a.clase_a - b.clase_a)[0];'],
  ['contador: un mail por corrida', F, 'if (alarma && avisoMes !== C.mes) {', 'if (alarma) {'],
  ['contador: anota el aviso aunque falle', F, "} catch (err) { log('precocido · aviso: el mail no salió ('", "} catch (err) { avisoMes = C.mes; log('precocido · aviso: el mail no salió ('"],
  ['contador: la alarma recorta GREMLIN', F, '    cola.push({ prod, t, ms });', "    if (!(alarma && prod === 'gremlin')) cola.push({ prod, t, ms });"],
  ['contador: sin el margen de otros', F, 'const otros = Math.round(margen30d * dias / 30);', 'const otros = 0;'],
  ['contador: el umbral en 1 M', F, 'export const UMBRAL_CLASE_A = 850000;', 'export const UMBRAL_CLASE_A = 1000000;'],
  ['contador: el aviso que salió sin anotar', F, 'if (avisoSinGuardar && !indiceEscrito && !cortarAlmacen) {', 'if (false) {'],
  ['contador: no lee el índice del producto que SLIDER no listó', F, '  for (const prod of productos) if (PRODUCTOS[prod] && !leidosJ.has(prod)) await leerIndiceJ(prod);', ''],
  ['contador: el cuerpo del índice armado una sola vez', F, '() => { e.ind.operaciones = contadorAhora(1); return JSON.stringify(e.ind); }', '(e.ind.operaciones = contadorAhora(1), JSON.stringify(e.ind))'],
  ['contador: el registro con el mensaje del mail', F, "log('precocido · aviso: el mail no salió (' + categoriaError(err) + ')')", "log('precocido · aviso: el mail no salió (' + err.message + ')')"],
  // [r2 · índice retirado] primero el drenado; el índice, sólo vacío y con su llave; el conteo; nada de los productos vigentes
  ['índice: la llave prendida por defecto', F, 'export const BORRAR_INDICE_RETIRADOS = false;', 'export const BORRAR_INDICE_RETIRADOS = true;'],
  ['índice: se borra aunque todavía nombre teselas', F, "    if (drenarRetirados !== true) continue;                 // [r2 · índice retirado]", "    if (borrarIndiceRetirados === true) { indicesDrenados.push(prod); continue; }\n    if (drenarRetirados !== true) continue;                 // [r2 · índice retirado]"],
  ['índice: sin el drenado igual se drena', F, "    if (drenarRetirados !== true) continue;                 // [r2 · índice retirado]", ''],
  ['índice: se borra sin la marca retirado', F, 'if (borrarIndiceRetirados === true && j.retirado === true) indicesDrenados.push(prod);', 'if (borrarIndiceRetirados) indicesDrenados.push(prod);'],
  ['índice: el DELETE sin reintento', F, '    const ok = await conReintento(() => almacen.borrar(claveIndice(prod)), reint).then(', '    const ok = await almacen.borrar(claveIndice(prod)).then('],
  ['índice: la falla del DELETE no sale en rojo', F, "    else { res.estado = 'borrado-con-fallas'; log(`precocido · drenado ${prod}: el índice", "    else { log(`precocido · drenado ${prod}: el índice"],
  ['índice: el conteo sin lo de borrar', F, 'const nombraIndice = (ind) => [...Object.keys(ind.tiempos), ...ind.borrar.map((x) => x.t)];', 'const nombraIndice = (ind) => [...Object.keys(ind.tiempos)];'],
  ['índice: el conteo con lo que sólo cambió en memoria', F, '    const quedan = e.guardado;', '    const quedan = nombraIndice(e.ind);'],
  ['índice: el conteo de la corrida sin contar', F, 'if (e.retirado) drenadas[prod] = (drenadas[prod] || 0) + claves.length - mal;', ''],
  ['índice: el drenado borra claves de otro producto', F, 'const claves = clavesTiempo(prod, q.t, Z_MIN, Math.max(zM, Number(e.ind.z_max) || Z_MAX));', "const claves = [...(e.retirado ? clavesTiempo('gremlin', '20261119044000', Z_MIN, Z_MAX).slice(0, 1) : []), ...clavesTiempo(prod, q.t, Z_MIN, Math.max(zM, Number(e.ind.z_max) || Z_MAX))];"],
  ['índice: drena con la alarma del mes', F, "    if (apagados.includes('drenar-retirados')) continue;   // [r2 · T5] no esencial", '    if (false) continue;   // [r2 · T5] no esencial'],
  ['la copia de la lib tocada', 'satelite-slider.copia.mjs', 'export const BORDE_GRADOS = 1;', 'export const BORDE_GRADOS = 2;'],
];
function correrCon(nombre, archivo, viejo, nuevo) {
  // [Codex n3-r77-colector · 4] la copia mutada va a una carpeta TEMPORAL fuera del repo (os.tmpdir()), nunca dentro
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mutante-precocido-'));
  fs.cpSync(path.join(RAIZ, 'lib'), path.join(dir, 'lib'), { recursive: true });
  if (archivo) {
    const p = path.join(dir, 'lib', archivo), txt = fs.readFileSync(p, 'utf8'), veces = txt.split(viejo).length - 1;
    if (veces !== 1) throw new Error(`mutante «${nombre}»: el texto aparece ${veces} veces (tiene que ser 1)`);
    fs.writeFileSync(p, txt.replace(viejo, nuevo));
  }
  const r = spawnSync(process.execPath, ['--test', path.join(RAIZ, 'test', 'precocido.test.mjs')], {
    cwd: RAIZ, encoding: 'utf8', env: { ...process.env, GREMLIN_LIB: pathToFileURL(path.join(dir, 'lib')).href + '/' },
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return { codigo: r.status, fallan: Number((r.stdout.match(/ℹ fail (\d+)/) || [])[1] || 0) };
}
const base = correrCon('sin romper', null);
if (base.codigo !== 0) { console.log(`la copia SIN romper falla (${base.fallan} tests): el control no vale`); process.exit(2); }
console.log('copia sin romper: pasa entera');
let detectados = 0;
// MUTANTES_FILTRO=<expresión> corre sólo los mutantes cuyo nombre la cumple (para controlar una tanda nueva sin correr los ~40)
const FILTRO = process.env.MUTANTES_FILTRO ? new RegExp(process.env.MUTANTES_FILTRO) : null;
const ELEGIDOS = FILTRO ? MUTANTES.filter(([n]) => FILTRO.test(n)) : MUTANTES;
for (const [nombre, archivo, viejo, nuevo] of ELEGIDOS) {
  const r = correrCon(nombre, archivo, viejo, nuevo); const ok = r.codigo !== 0; if (ok) detectados++;
  console.log(`${ok ? 'detectado ' : 'NO DETECTADO'} · ${nombre} · tests que fallan: ${r.fallan}`);
}
console.log(`\n${detectados} de ${ELEGIDOS.length} mutantes detectados${FILTRO ? ' (filtro: ' + FILTRO.source + ')' : ''}`);
process.exit(detectados === ELEGIDOS.length ? 0 : 1);
