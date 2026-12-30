// HN AGRO · estaciones-parseo · MUTANTES DEL DIARIO: rompe a propósito una regla por vez (en una COPIA en una carpeta
// temporal) y verifica que test/diario.test.mjs se dé cuenta. Se corre a mano, con PGlite:
//   HN_PGLITE=<…>/@electric-sql/pglite node estaciones-parseo/test/mutantes-diario.mjs [carpeta-temporal]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { RAIZ } from './ayuda.mjs';

const REPO = path.join(RAIZ, '..');
const MUTANTES = [
  // los tres que pidió el maker
  ['lib/diario.mjs', 'const delDia = lecturas.filter((l) => l.instante >= ini && l.instante < fin', 'const delDia = lecturas.filter((l) => l.instante >= ini - DIA_MS && l.instante < fin', 'RELLENAR un hueco con el día anterior'],
  ['lib/diario.mjs', "  if (!conDato.length && ll.lluvia_mm == null) return filaHueco(dia, paso);\n", '', 'un día sin dato no es hueco'],
  ['lib/diario.mjs', 'export const inicioLocal = (dia) => Date.parse(dia + \'T00:00:00Z\') + OFFSET_MS;', 'export const inicioLocal = (dia) => Date.parse(dia + \'T00:00:00Z\');', 'el día UTC en vez del local (inicio)'],
  ['lib/diario.mjs', 'export const minutoLocal = (ms) => Math.floor((((ms - OFFSET_MS) % DIA_MS)', 'export const minutoLocal = (ms) => Math.floor((((ms) % DIA_MS)', 'el día UTC en vez del local (minuto)'],
  ['lib/diario.mjs', '    else if (tieneAlgo(l)) s.add(diaArg(l.instante));', '    else if (tieneAlgo(l)) s.add(new Date(l.instante).toISOString().slice(0, 10));', 'el día UTC en vez del local (días con dato)'],
  ['lib/diario.mjs', '    if (!ok(l[campo])) continue;\n    const c = Math.floor', '    const c = Math.floor', 'CONTAR INVÁLIDOS como registros válidos'],
  // las demás reglas
  ['lib/diario.mjs', 'registros_validos: Math.min(t.size, esperados)', 'registros_validos: delDia.length', 'válidos = lecturas, no casillas'],
  ['lib/diario.mjs', 'lluvia_mm: redondear(Math.max(...acum.map((l) => l.lluvia_dia_mm)), 2)', 'lluvia_mm: redondear(acum.reduce((s, l) => s + l.lluvia_dia_mm, 0), 2)', 'el acumulado se suma en vez del mayor'],
  ['lib/diario.mjs', '      if (desde < hasta) continue;', '', 'registros que se pisan se suman'],
  ['lib/diario.mjs', 'diaArg(l.instante - DIA_MS) === dia', 'diaArg(l.instante) === dia', 'INA: el 9 a 9 al día del cierre'],
  ['lib/diario.mjs', 'const radOk = rad.size >= RAD_MIN * esperados;', 'const radOk = rad.size > 0;', 'radiación con menos del 90 %'],
  ['lib/diario.mjs', '    if (dia < primero || dia > ultimo) continue;\n', '', 'huecos antes del primer día'],
  ['lib/diario.mjs', 'lluvia_completa: ultima >= fin - 3600e3', 'lluvia_completa: true', 'el acumulado sin la última hora es completo'],
  ['lib/diario.mjs', 'const n0 = ini - 6 * 3600e3, n1 = ini + 9 * 3600e3;', 'const n0 = ini, n1 = ini + 9 * 3600e3;', 'la noche empieza a las 00'],
  ['diario.mjs', "for (const d of todos) if (d >= primero && d <= ultimo && !s.has(d)) {", 'for (const d of todos) if (!s.has(d)) {', 'huecos fuera del tramo con dato'],
  ['diario.mjs', "  if (!(await hayEsquema(db))) return", '  if (false) return', 'escribe sin la 0178'],
  ['diario.mjs', "export const FUENTES_DIARIO = Object.freeze(FUENTES.filter((f) => f.id !== 'weathercloud'));", 'export const FUENTES_DIARIO = FUENTES;', 'lee Weathercloud'],
  ['esquema/0178_estaciones_diario_PROPUESTA.sql', "      and coalesce(registros_validos, 0) = 0 and coalesce(lecturas_n, 0) = 0));", "      and true));", 'el CHECK del hueco'],
  ['esquema/0178_estaciones_diario_PROPUESTA.sql', "  nuevas constant text[] := array['WEATHERLINK_PUB', 'WEATHERCLOUD_PUB', 'SIGA_RT', 'EEAOC', 'DACC_MZA', 'REM_SL',\n                                  'BCP_RT', 'ER_HIDRAULICA', 'INA_ALERTA'];", "  nuevas constant text[] := array['WEATHERLINK_PUB'];", 'la política sin las redes nuevas'],
  // [30/12] lo que no vio su franja no se publica
  ['lib/diario.mjs', 'const minOk = madrugada.cubierta && dia70', 'const minOk = true', 'la mínima sin madrugada se publica'],
  ['lib/diario.mjs', 'maxOk = tarde.cubierta && dia70', 'maxOk = true', 'la máxima sin tarde se publica'],
  ['lib/diario.mjs', 'n >= Math.ceil(COBERTURA_MIN * de) && peor', 'peor', 'huecos alternados: sin mínimo de casillas'],
  ['lib/diario.mjs', ' && peor <= VACIAS_SEGUIDAS_MAX', '', 'dos horas seguidas vacías pasan'],
  ['lib/diario.mjs', "const dia70 = casillas(delDia, 'temp_c', pasoEst).size >= COBERTURA_MIN * casillasDia;", 'const dia70 = true;', 'medio día sin datos publica la mínima'],
  ['lib/diario.mjs', 'paso > MUESTREO_NOMINAL ? n === de : ', '', 'a la de cada 2 h no se le exige toda la franja'],
  ['lib/diario.mjs', 'pasos[Math.floor(pasos.length / 10)]', 'pasos[pasos.length >> 1]', 'el paso por la mediana: rondas perdidas pasan por estación espaciada'],
  ['lib/diario.mjs', 'if (ts.length < 9) return MUESTREO_NOMINAL;', 'if (ts.length < 2) return MUESTREO_NOMINAL;', 'paso inventado con pocas lecturas'],
  ['lib/diario.mjs', 'return Math.min(PASO_MAX, ', 'return Math.max(0, ', 'cada 6 h alcanza para una mínima'],
  ['lib/diario.mjs', 'parcial[nombre] = v; return null;', 'return null;', 'lo observado se pierde'],
  ['lib/diario.mjs', "nocheOk, 'tmin_noche_parcial_c'", "true, 'tmin_noche_parcial_c'", 'la mínima de la noche se publica siempre'],
  ['lib/diario.mjs', 'const nocheOk = madrugada.cubierta && anterior.cubierta && ', 'const nocheOk = madrugada.cubierta && true || ', 'la noche pide sólo la madrugada'],
  ['lib/diario.mjs', 'madrugada.cubierta && anterior.cubierta && cobertura(lecturas, ini, [ANTERIOR[0] - 24, MADRUGADA[1]], pasoEst).cubierta', 'madrugada.cubierta && anterior.cubierta', 'dos horas vacías a caballo de la medianoche pasan'],
  ['lib/diario.mjs', 'const nocheOk = madrugada.cubierta && anterior.cubierta', 'const nocheOk = madrugada.cubierta', 'la tarde-noche anterior con 4 de 6 pasa'],
  ['lib/diario.mjs', 'const de = Math.ceil((hasta - desde)', 'const de = Math.floor((hasta - desde)', 'la casilla de las 18 h queda afuera en las de cada 2 o 3 h'],
  ['lib/diario.mjs', 'const piso = visto.lluvia_completa === false;', 'const piso = false;', 'la lluvia incompleta se publica como el total del día'],
  ['lib/diario.mjs', 'lluvia_parcial_mm: visto.lluvia_mm, ', '', 'la lluvia observada se pierde'],
  ['lib/diario.mjs', "minOk && maxOk, 'temp_media_parcial_c'", "true, 'temp_media_parcial_c'", 'la media sin madrugada se publica'],
  // [30/12] reescribir un día
  ['diario.mjs', 'where o.origen = excluded.origen\n  and', 'where', 'pisa filas de otro escritor'],
  ['diario.mjs', "    and ${NO_PERDER.map((c) => `(o.${c} is null or excluded.${c} is not null)`).join(' and ')}\n", '', 'un día pierde una variable'],
  ['diario.mjs', "    and coalesce(excluded.horas_validas, 0) >= coalesce(o.horas_validas, 0)\n    and (o.muestreo_min is distinct from excluded.muestreo_min or coalesce(excluded.registros_validos, 0) >= coalesce(o.registros_validos, 0))\n", '', 'un día pierde horas'],
  ['diario.mjs', "\n      or ${NO_PERDER.map((c) => `(o.${c} is null and excluded.${c} is not null)`).join(' or ')}", '', 'la madrugada que llega con menos lecturas no corrige'],
  // [30/12] el tope y la llave
  ['lib/lanzar-diario.mjs', "hijo.kill('SIGKILL');", '', 'el tope no mata al diario'],
  ['lib/lanzar-diario.mjs', "env.ESTACIONES_DIARIO === 'si'", "env.ESTACIONES_DIARIO !== 'no'", 'prendido por defecto'],
  ['lib/lanzar-diario.mjs', 'return [hora + 10 * MIN, ', 'return [', 'el diario pisa la ronda de las hh:11'],
  ['lib/lanzar-diario.mjs', 'if (duro - ahora < minimo) return', 'if (false) return', 'arranca sin tiempo'],
  ['parsear.mjs', 'diarioPrendido() && ', '', 'el parseo ignora la llave'],
  ['diario.mjs', 'return [...fuentes.slice(k), ...fuentes.slice(0, k)];', 'return [...fuentes];', 'el orden no gira'],
  // [30/12] lo recuperado del INA
  ['lib/recuperadas.mjs', 'obj?.recuperado !== true || ', '', 'vale un archivo que no se declara recuperado'],
  ['lib/recuperadas.mjs', "l.instante < desde || l.instante > hasta ? 'fuera_de_ventana'", "false ? 'fuera_de_ventana'", 'entra lo que está fuera de la ventana pedida'],
  ['lib/recuperadas.mjs', 'hasta - desde > 864e5 || ', '', 'una ventana de cualquier largo'],
  ['lib/recuperadas.mjs', ' || hasta > leido', '', 'una ventana que no había terminado'],
  ['lib/calidad.mjs', 'const motivo = edad(l0, leidoMs);', 'const motivo = null;', 'la regla de las 12 h se afloja para todos'],
  ['lib/diario.mjs', '...(recuperadas ? { recuperadas } : {}), ', '', 'el día no dice que tiene lecturas recuperadas'],
  ['diario.mjs', 'if (!v || llenas(x) >= llenas(v)) lects.set(k, x);', 'if (!v || llenas(x) > llenas(v)) lects.set(k, x);', 'lo recuperado le gana a la ronda'],
  ['diario.mjs', 'for (const dia of f.recuperadas ? dias : [])', 'for (const dia of [])', 'el diario no lee lo recuperado'],
  // [30/12] las claves desde las marcas, el tiempo y los reintentos
  ['diario.mjs', "      if (ks) return { claves: ks, listados: 0 };\n", '', 'el LIST por fuente y día de antes'],
  ['diario.mjs', 'marcas && marcas.some((m) => m.marca !== null)', 'marcas', 'un día sin ninguna marca queda vacío en vez de listarse'],
  ['diario.mjs', 'leerMarcas(almacen, fin, 23)', 'leerMarcas(almacen, fin, 20)', 'faltan marcas del comienzo del día'],
  ['diario.mjs', 'const ini = inicioLocal(dia), fin = ini + 864e5 - 1;\n  if', 'const ini = Date.parse(dia), fin = ini + 864e5 - 1;\n  if', 'las claves del día UTC en vez del local'],
  ['diario.mjs', 'if (!(FUENTES_HELADAS.includes(fuente.id) && tocaTemporadaHeladas(ini, fin)))', 'if (true)', 'en temporada se pierden las mini-rondas de heladas'],
  ['diario.mjs', '    cache.set(dia, m);\n  }\n  return cache.get(dia);', '    return m;\n  }\n  return cache.get(dia);', 'las marcas se releen por cada fuente'],
  ['diario.mjs', "if (limite != null && reloj() >= limite) throw errorCon('sin_tiempo');", '', 'sin límite de tiempo'],
  ['diario.mjs', 'tanda[i % LECTURAS_A_LA_VEZ]', 'tanda[0]', 'la tanda mezcla las rondas'],
  ['diario.mjs', 'if (i >= INTENTOS || ', 'if (true || ', 'sin reintentos'],
];

const tmp = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'mutantes-diario-'));
let muertos = 0; const vivos = [];
for (const [i, [arch, de, a, que]] of MUTANTES.entries()) {
  const dest = path.join(tmp, 'm' + i);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(path.join(REPO, 'estaciones-parseo'), path.join(dest, 'estaciones-parseo'), { recursive: true });
  fs.cpSync(path.join(REPO, 'sipan-alto-valle', 'lib'), path.join(dest, 'sipan-alto-valle', 'lib'), { recursive: true });
  fs.cpSync(path.join(REPO, 'sipan-alto-valle', 'migracion'), path.join(dest, 'sipan-alto-valle', 'migracion'), { recursive: true });
  fs.mkdirSync(path.join(dest, 'estaciones-privadas'));
  fs.copyFileSync(path.join(REPO, 'estaciones-privadas', 'estaciones-privadas.workflow.yml.txt'), path.join(dest, 'estaciones-privadas', 'estaciones-privadas.workflow.yml.txt'));
  const p = path.join(dest, 'estaciones-parseo', arch);
  const t = fs.readFileSync(p, 'utf8');
  if (!t.includes(de)) { console.log(`?? ${i} no encontré el texto: ${que}`); vivos.push(que + ' (no aplicado)'); continue; }
  fs.writeFileSync(p, t.replace(de, () => a));
  const r = spawnSync(process.execPath, ['--test', 'test/diario.test.mjs', 'test/recuperadas.test.mjs'], { cwd: path.join(dest, 'estaciones-parseo'), env: process.env, encoding: 'utf8' });
  if (r.status !== 0) { muertos++; console.log(`muerto  ${i} ${que}`); } else { vivos.push(que); console.log(`VIVO    ${i} ${que}`); }
  fs.rmSync(dest, { recursive: true, force: true });
}
console.log(`\n${muertos}/${MUTANTES.length} muertos${vivos.length ? ' · vivos: ' + vivos.join(' | ') : ''}`);
if (vivos.length) process.exitCode = 1;
