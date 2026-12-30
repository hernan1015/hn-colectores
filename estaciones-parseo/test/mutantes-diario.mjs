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
  ['diario.mjs', "  and (o.hueco or coalesce(excluded.lecturas_n, 0) >= coalesce(o.lecturas_n, 0))\n", '', 'un hueco pisa un día con dato'],
  ['diario.mjs', 'where o.origen = excluded.origen\n  and', 'where', 'pisa filas de otro escritor'],
  ['diario.mjs', "  if (!(await hayEsquema(db))) return", '  if (false) return', 'escribe sin la 0178'],
  ['diario.mjs', "export const FUENTES_DIARIO = Object.freeze(FUENTES.filter((f) => f.id !== 'weathercloud'));", 'export const FUENTES_DIARIO = FUENTES;', 'lee Weathercloud'],
  ['esquema/0178_estaciones_diario_PROPUESTA.sql', "      and coalesce(registros_validos, 0) = 0 and coalesce(lecturas_n, 0) = 0));", "      and true));", 'el CHECK del hueco'],
  ['esquema/0178_estaciones_diario_PROPUESTA.sql', "  nuevas constant text[] := array['WEATHERLINK_PUB', 'WEATHERCLOUD_PUB', 'SIGA_RT', 'EEAOC', 'DACC_MZA', 'REM_SL',\n                                  'BCP_RT', 'ER_HIDRAULICA', 'INA_ALERTA'];", "  nuevas constant text[] := array['WEATHERLINK_PUB'];", 'la política sin las redes nuevas'],
  ['parsear.mjs', "process.env.ESTACIONES_DIARIO !== 'no'", "true", 'el diario sin llave de apagado'],
  ['lib/diario.mjs', 'MADRUGADA_SIN_DATO_MAX = 1', 'MADRUGADA_SIN_DATO_MAX = 9', 'la mínima sin madrugada pasa por completa'],
  ['lib/diario.mjs', 'MADRUGADA_SIN_DATO_MAX = 1', 'MADRUGADA_SIN_DATO_MAX = 0', 'una ronda salteada invalida la mínima'],
  ['lib/diario.mjs', "casillas(lecturas, 'temp_c', 60)", "casillas(lecturas, 'hum_pct', 60)", 'la madrugada se mide con otra variable'],
  ['lib/diario.mjs', 'horas++; seguidas = 0;', 'horas++;', 'las horas sueltas se suman como seguidas'],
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
  ['parsear.mjs', ', limite: limiteDiario(o.ahora)', '', 'el diario puede cruzar la hora y comerse una ronda'],
];

const tmp = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'mutantes-diario-'));
let muertos = 0; const vivos = [];
for (const [i, [arch, de, a, que]] of MUTANTES.entries()) {
  const dest = path.join(tmp, 'm' + i);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(path.join(REPO, 'estaciones-parseo'), path.join(dest, 'estaciones-parseo'), { recursive: true });
  fs.cpSync(path.join(REPO, 'sipan-alto-valle', 'lib'), path.join(dest, 'sipan-alto-valle', 'lib'), { recursive: true });
  fs.cpSync(path.join(REPO, 'sipan-alto-valle', 'migracion'), path.join(dest, 'sipan-alto-valle', 'migracion'), { recursive: true });
  const p = path.join(dest, 'estaciones-parseo', arch);
  const t = fs.readFileSync(p, 'utf8');
  if (!t.includes(de)) { console.log(`?? ${i} no encontré el texto: ${que}`); vivos.push(que + ' (no aplicado)'); continue; }
  fs.writeFileSync(p, t.replace(de, a));
  const r = spawnSync(process.execPath, ['--test', 'test/diario.test.mjs'], { cwd: path.join(dest, 'estaciones-parseo'), env: process.env, encoding: 'utf8' });
  if (r.status !== 0) { muertos++; console.log(`muerto  ${i} ${que}`); } else { vivos.push(que); console.log(`VIVO    ${i} ${que}`); }
  fs.rmSync(dest, { recursive: true, force: true });
}
console.log(`\n${muertos}/${MUTANTES.length} muertos${vivos.length ? ' · vivos: ' + vivos.join(' | ') : ''}`);
if (vivos.length) process.exitCode = 1;
