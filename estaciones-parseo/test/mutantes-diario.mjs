// HN AGRO · estaciones-parseo · MUTANTES DEL DIARIO: rompe a propósito una regla por vez (en una COPIA en una carpeta
// temporal) y verifica que test/diario.test.mjs o test/recuperadas.test.mjs (o el test que diga el mutante) se dé cuenta. SOLO=eeaoc: sólo los de ese test. Se corre a mano, con PGlite:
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
  ['diario.mjs', "Object.freeze(FUENTES.filter((f) => f.id !== 'weathercloud')", 'Object.freeze(FUENTES', 'lee Weathercloud'],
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
  // [30/12] la EEAOC: la suma de las últimas 24 h
  ...[
    ['fuentes/eeaoc.mjs', 'hum_pct: numero(x.hum_af), lluvia_dia_mm: null,', 'hum_pct: numero(x.hum_af), lluvia_dia_mm: mm24,', 'EEAOC: como antes, en lluvia_dia_mm (el máximo del día)'],
    ['lib/diario.mjs', "lluvia_mm: redondear(m.mm, 2), lluvia_origen", "lluvia_mm: Math.max(...lecturas.filter((l) => lluvia24h(l) != null && diaArg(l.instante) === dia).map(lluvia24h)), lluvia_origen", 'EEAOC: el máximo de la suma en vez del cierre'],
    ['lib/diario.mjs', 'if (mm == null || Math.abs(min) > CIERRE_24H_MIN) continue;', 'if (mm == null) continue;', 'EEAOC: sin tolerancia'],
    ['lib/diario.mjs', 'if (mm == null || Math.abs(min) > CIERRE_24H_MIN) continue;', 'if (mm == null || min >= 0 || min < -CIERRE_24H_MIN) continue;', 'EEAOC: sólo de este lado de la medianoche'],
    ['lib/diario.mjs', 'Math.abs(min) < Math.abs(mejor.min)', 'Math.abs(min) > Math.abs(mejor.min)', 'EEAOC: la más lejana'],
    ['lib/diario.mjs', "  if (!lecturas.some((l) => l.instante >= ini && l.instante < fin && tieneAlgo(l))) return null;\n", '', 'EEAOC: la suma cierra un día que nadie vio'],
    ['lib/diario.mjs', " && ll.hora_corte === '09:00' ? 1 : 0", ' ? 1 : 0', 'EEAOC: una lectura de más'],
    ['lib/guardar.mjs', ", ${t}.crudo -> '${LLUVIA_24H.campo}')", ')', 'EEAOC: la lectura vieja no se corrige al releerse'],
    ['lib/calidad.mjs', 'lluvia24h(out) == null || !POSIBLE.lluvia_dia_mm(v)', 'false', 'EEAOC: una suma imposible pasa'],
    ['lib/calidad.mjs', ' + (lluvia24h(l) != null ? 1 : 0);', ';', 'EEAOC: la repetida sin lluvia pisa a la que la trae'],
    ['diario.mjs', ', motivoEdad, sirve);', ');', 'EEAOC: se pierde la estación que sólo mide lluvia'],
    ['diario.mjs', '  if (ac.claves.has(clave)) return;\n', '', 'futuras: los márgenes cuentan dos veces'],
    ['sql/eeaoc-lluvia-24h-2-corregir.sql', "     where red = 'EEAOC' and lluvia_dia_mm is not null\n", '     where lluvia_dia_mm is not null\n', 'SQL: toca otras redes'],
    ['sql/eeaoc-lluvia-24h-2-corregir.sql', '       and num_nonnulls(temp_c, hum_pct, lluvia_mm, viento_ms, racha_ms, viento_dir_gr, presion_hpa) > 0\n', '', 'SQL: choca con el_algo'],
    ['sql/eeaoc-lluvia-24h-2-corregir.sql', '  if conflictos > 0 then', '  if false then', 'SQL: pisa otro valor que ya estaba en crudo'],
    ['sql/eeaoc-lluvia-24h-1-contar.sql', "is distinct from to_jsonb(lluvia_dia_mm))     as en_conflicto", "is null)     as en_conflicto", 'SQL: el conteo no informa el conflicto'],
  ].map((m) => [...m, ['test/eeaoc-24h.test.mjs']]),
  // [30/12] las dos cosas juntas: limpiar() recibe la edad (INA recuperado) y qué lectura sirve (EEAOC)
  ...[
    ['diario.mjs', 'r.descartadas, motivoEdad, sirve)', 'r.descartadas, motivoEdad)', 'juntas: el diario pierde la estación que sólo trae la suma de 24 h'],
    ['diario.mjs', 'r.descartadas, motivoEdad, sirve)', 'r.descartadas, () => null, sirve)', 'juntas: las rondas de la EEAOC sin la regla de las 12 h'],
    ['lib/recuperadas.mjs', 'leido, descartadas, edad)', 'leido, descartadas)', 'juntas: lo recuperado del INA cae por viejo'],
    ['lib/diario.mjs', '...(recuperadas ? { recuperadas } : {}), ', '...{ recuperadas }, ', 'juntas: la EEAOC queda marcada con recuperadas'],
  ].map((m) => [...m, ['test/eeaoc-ina-juntas.test.mjs']]),
];

const tmp = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'mutantes-diario-'));
/** La copia donde se rompe la regla: lo que estos tests leen del repo. */
function copiar(dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(path.join(REPO, 'estaciones-parseo'), path.join(dest, 'estaciones-parseo'), { recursive: true });
  fs.cpSync(path.join(REPO, 'sipan-alto-valle', 'lib'), path.join(dest, 'sipan-alto-valle', 'lib'), { recursive: true });
  fs.cpSync(path.join(REPO, 'sipan-alto-valle', 'migracion'), path.join(dest, 'sipan-alto-valle', 'migracion'), { recursive: true });
  fs.mkdirSync(path.join(dest, 'estaciones-privadas'));
  fs.copyFileSync(path.join(REPO, 'estaciones-privadas', 'estaciones-privadas.workflow.yml.txt'), path.join(dest, 'estaciones-privadas', 'estaciones-privadas.workflow.yml.txt'));
}
/* la copia SIN tocar tiene que pasar entera: si no, todo mutante «muere» sin que nadie haya mirado su regla */
{
  const dest = path.join(tmp, 'sana');
  copiar(dest);
  const r = spawnSync(process.execPath, ['--test', 'test/diario.test.mjs', 'test/recuperadas.test.mjs', 'test/eeaoc-24h.test.mjs', 'test/eeaoc-ina-juntas.test.mjs'], { cwd: path.join(dest, 'estaciones-parseo'), env: process.env, encoding: 'utf8' });
  if (r.status !== 0) { console.error('la copia sin tocar ya falla: no se puede medir nada\n' + r.stdout.slice(-3000)); process.exit(2); }
  fs.rmSync(dest, { recursive: true, force: true });
  console.log('copia sin tocar: verde');
}
let muertos = 0; const vivos = [];
for (const [i, [arch, de, a, que, pruebas = ['test/diario.test.mjs', 'test/recuperadas.test.mjs']]] of MUTANTES.entries()) {
  if (process.env.SOLO && !pruebas.some((p) => p.includes(process.env.SOLO))) continue;
  const dest = path.join(tmp, 'm' + i);
  copiar(dest);
  const p = path.join(dest, 'estaciones-parseo', arch);
  const t = fs.readFileSync(p, 'utf8');
  if (!t.includes(de)) { console.log(`?? ${i} no encontré el texto: ${que}`); vivos.push(que + ' (no aplicado)'); continue; }
  fs.writeFileSync(p, t.replace(de, () => a));
  const r = spawnSync(process.execPath, ['--test', ...pruebas], { cwd: path.join(dest, 'estaciones-parseo'), env: process.env, encoding: 'utf8' });
  if (r.status !== 0) { muertos++; console.log(`muerto  ${i} ${que}`); } else { vivos.push(que); console.log(`VIVO    ${i} ${que}`); }
  fs.rmSync(dest, { recursive: true, force: true });
}
console.log(`\n${muertos}/${MUTANTES.length} muertos${vivos.length ? ' · vivos: ' + vivos.join(' | ') : ''}`);
if (vivos.length) process.exitCode = 1;
