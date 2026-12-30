// HN AGRO · estaciones-parseo · MUTANTES: rompe a propósito una regla por vez (en una COPIA en una carpeta temporal) y
// verifica que algún test se dé cuenta. No es un test de `npm test`: se corre a mano, con PGlite:
//   HN_PGLITE=<…>/@electric-sql/pglite node estaciones-parseo/test/mutantes.mjs [carpeta-temporal]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { RAIZ } from './ayuda.mjs';

const REPO = path.join(RAIZ, '..');
const MUTANTES = [
  ['lib/calidad.mjs', 'HORAS_INSTANTANEA = 12', 'HORAS_INSTANTANEA = 13', 'la regla de las 12 h'],
  ['lib/calidad.mjs', 'DIAS_REGISTRO = 8', 'DIAS_REGISTRO = 30', 'el tope de 8 días de los registros'],
  ['lib/calidad.mjs', 'FUTURO_MS = 15 * 60e3', 'FUTURO_MS = 120 * 60e3', 'el tope del futuro'],
  ['lib/calidad.mjs', 'temp_c: (x) => x > -40 && x < 50', 'temp_c: (x) => x > -40 && x <= 50', '50 °C es imposible'],
  ['lib/calidad.mjs', 'hum_pct: (x) => x > 0 && x <= 100', 'hum_pct: (x) => x >= 0 && x <= 255', 'HR 0 y 255 son imposibles'],
  ['lib/calidad.mjs', "if (!vale(l)) { sumar(descartadas, 'sin_variables'); continue; }", '', 'sin variables no entra'],
  ['lib/calidad.mjs', 'out.crudo[k] = typeof v', 'out.crudo.x = typeof v', 'el imposible queda en crudo'],
  ['lib/calidad.mjs', 'const base = { i: l.instante, m: l.marcas, c: l.crudo, p: l.lluvia_periodo_min ?? null };', 'const base = { i: l.instante, n: Math.random() };', 'la firma es estable'],
  ['lib/comun.mjs', "if (!Number.isFinite(n) || n <= -999 || centinelas.includes(n)) return null;", 'if (!Number.isFinite(n)) return 0;', 'NULL nunca es 0'],
  ['lib/comun.mjs', "if (!/^[-+]?\\d+(\\.\\d+)?$/.test(t)) return null;", "if (!/^[-+]?\\d+(\\.\\d+)?$/.test(t)) return 0;", 'un vacío no es 0'],
  ['lib/guardar.mjs', 'where s.parseo_firma is distinct from excluded.parseo_firma', '', 'la estación sólo se reescribe si cambió'],
  ['lib/guardar.mjs', 'where l.firma is distinct from excluded.firma and', 'where', 'la lectura sólo se reescribe si cambió'],
  ['lib/guardar.mjs', "const dup = await db.q('select public.estaciones_marcar_duplicados(2) as n', [], 'duplicadas');", "const dup = [{ n: 0 }];", 'las duplicadas se marcan'],
  ['parsear.mjs', "if (!/^[a-z][a-z0-9_:.]{0,39}$/.test(o))", 'if (false)', 'el log sólo lleva categorías'],
  ['parsear.mjs', 'if (h < 3) t += 864e5;', '', 'la clave de 00 a 02 UTC'],
  ['lib/guardar.mjs', '  from jsonb_to_recordset(($2::text)::jsonb) as x(estacion_id text, instante', '  from jsonb_to_recordset($2::jsonb) as x(estacion_id text, instante', '[22023] las lecturas van como texto'],
  ['lib/guardar.mjs', "values ($1, $2, ($3::text)::jsonb)", "values ($1, $2, $3::jsonb)", '[22023] el resumen va como texto'],
  ['fuentes/entrerios.mjs', '      t = cols.map((c, k) => l.slice(k ? cols[k - 1].fin : 0, c.fin).trim());', '      rotos++; continue;', 'Entre Ríos: el campo vacío se lee por posición'],
  ['fuentes/entrerios.mjs', "hh = (hh % 12) + (h[3] === 'p' ? 12 : 0);", '', 'Entre Ríos: la hora en 12 h'],
  ['fuentes/siga.mjs', "if (x.localidad === 'loc_prueba') {", "if (x.visible === false || x.localidad === 'loc_prueba') {", 'SIGA: «visible» no descarta'],
  ['fuentes/eeaoc.mjs', "OBLIGATORIAS.some((k) => !vistas[k])", "OBLIGATORIAS.some((k) => !(k in a[0]))", 'EEAOC: las claves en todas las estaciones'],
  ['lib/almacen.mjs', 'Object.freeze({ tipo: a.tipo, leer: (k) => a.leer(k), listar: (p) => a.listar(p) })', 'a', 'el almacén es de sólo lectura'],
  ['fuentes/weatherlink.mjs', 'temp: { F: fAc, C: (x) => x },', 'temp: { F: (x) => x, C: (x) => x },', 'WeatherLink °F → °C'],
  ['fuentes/weatherlink.mjs', "if (!f) { crudo[v] = x; return null; }", 'if (!f) return x;', 'WeatherLink: sin unidad no se convierte'],
  ['fuentes/bcp.mjs', '? kmhAms(v) :', '? v :', 'BCP km/h → m/s'],
  ['fuentes/bcp.mjs', 'radiacion = radV; else crudo.radiacion = radV;', 'radiacion = radV; else radiacion = radV;', 'BCP: la radiación sin «W/m» va a crudo'],
  ['lib/calidad.mjs', 'v < 0 || v > RADIACION.max', 'v < 0', 'la radiación de más de 1.500 W/m² es imposible'],
  ['lib/guardar.mjs', 'const crudo = !rad && r != null ?', 'const crudo = false ?', 'sin la 0174 la radiación va a crudo'],
  ['fuentes/entrerios.mjs', "'temp. ext.': 'temp'", "'temp. m?x.': 'temp'", 'Entre Ríos: la columna por la cabecera'],
  ['fuentes/ina.mjs', 'fin - ini !== 864e5', 'false', 'INA: la lluvia diaria es de 24 h'],
  ['fuentes/sanluis.mjs', "if (subred === 'PRONO') { sumar(descartadas, 'pronostico'); continue; }", '', 'San Luis: los PRONO afuera'],
  ['fuentes/weathercloud.mjs', 'if (!formato.verificado || p.id == null)', 'if (p.id == null && false)', 'Weathercloud sin verificar no guarda'],
  ['esquema/0161_estaciones_parseo_unificada_COPIA.sql', "      new.mostrar := false;\n      new.duplicado_de_red := null;", "      new.duplicado_de_red := null;", 'el colector no puede mostrar (insert)'],
  ['esquema/0161_estaciones_parseo_unificada_COPIA.sql', '      new.mostrar := old.mostrar;', '      null;', 'el colector no puede mostrar (update)'],
  ['esquema/0161_estaciones_parseo_unificada_COPIA.sql', "check (not mostrar or red not in ('WEATHERLINK_PUB', 'WEATHERCLOUD_PUB', 'INTA_SIPAN_AV'))\n);", "check (true)\n);", 'WeatherLink no se puede mostrar'],
  ['esquema/0161_estaciones_parseo_unificada_COPIA.sql', "constraint el_temp      check (temp_c is null or (temp_c > -40 and temp_c < 50)),", '', 'la base frena los 50 °C'],
  ['esquema/0161_estaciones_parseo_unificada_COPIA.sql', '       and b.lat between a.lat - radio / 110.0 and a.lat + radio / 110.0\n       and b.lon between a.lon - radio / 60.0 and a.lon + radio / 60.0\n     where public.estaciones_distancia_km(a.lat, a.lon, b.lat, b.lon) < radio', '     where true', 'duplicadas: sólo a < 2 km'],
  ['esquema/0161_estaciones_parseo_unificada_COPIA.sql', '    where x.d <= p_radio_km', '    where true', 'la vista: sólo a ≤ 25 km'],
  // [r2 · 24/12] las claves desde las marcas _rondas/<hora>.json, con el LIST de respaldo
  ['parsear.mjs', "!Array.isArray(marca.claves)) return null;", "!Array.isArray(marca.claves)) continue;", 'una marca sin claves manda al LIST'],
  ['parsear.mjs', "if (typeof k !== 'string') return null;", "if (typeof k !== 'string') continue;", 'una clave que no es texto manda al LIST'],
  ['parsear.mjs', 'if (Math.floor(t / HORA_MS) * HORA_MS !== hora) return null;', '', 'una clave de otra hora manda al LIST'],
  ['parsear.mjs', 'if (t > desde && t <= ahoraMs) vistas.set(k, t);', 'vistas.set(k, t);', 'la ventana también con las marcas'],
  ['parsear.mjs', 'if (!k.startsWith(pref) || !ext.test(k)) continue;', 'if (!ext.test(k)) continue;', 'sólo las claves de la fuente'],
  ['parsear.mjs', 'const heladas = FUENTES_HELADAS.includes(fuente.id) && tocaTemporadaHeladas(desde, ahoraMs);', 'const heladas = false;', 'las mini-rondas de heladas van por el LIST'],
  ['parsear.mjs', 'export const MESES_HELADAS = Object.freeze([5, 6, 7, 8, 9]);', 'export const MESES_HELADAS = Object.freeze([6, 7, 8]);', 'la temporada de heladas: mayo a septiembre'],
  ['parsear.mjs', 'const sinMarcas = !marcas || marcas.every((m) => m.marca === null);', 'const sinMarcas = !marcas;', 'sin ninguna marca, el LIST'],
  ['parsear.mjs', "if (!marca || typeof marca !== 'object' || Array.isArray(marca)) marca = 'ilegible';", '', 'una marca que no es objeto es ilegible'],
  ['parsear.mjs', 'try { marcas = await leerMarcas(almacen, ahora, horas, [...prefs][0]); } catch { marcas = null; }', 'marcas = await leerMarcas(almacen, ahora, horas, [...prefs][0]);', 'si fallan las marcas, el LIST'],
];

const tmp = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'mutantes-parseo-'));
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
  const r = spawnSync(process.execPath, ['--test', 'test/*.test.mjs'], { cwd: path.join(dest, 'estaciones-parseo'), env: process.env, encoding: 'utf8' });
  if (r.status !== 0) { console.error('la copia sin tocar ya falla: no se puede medir nada\n' + r.stdout.slice(-3000)); process.exit(2); }
  fs.rmSync(dest, { recursive: true, force: true });
  console.log('copia sin tocar: verde');
}
let muertos = 0; const vivos = [];
for (const [i, [arch, de, a, que]] of MUTANTES.entries()) {
  const dest = path.join(tmp, 'm' + i);
  copiar(dest);
  const p = path.join(dest, 'estaciones-parseo', arch);
  const t = fs.readFileSync(p, 'utf8');
  if (!t.includes(de)) { console.log(`?? ${i} no encontré el texto: ${que}`); vivos.push(que + ' (no aplicado)'); continue; }
  fs.writeFileSync(p, t.replace(de, a));
  const r = spawnSync(process.execPath, ['--test', 'test/*.test.mjs'], { cwd: path.join(dest, 'estaciones-parseo'), env: process.env, encoding: 'utf8' });
  if (r.status !== 0) { muertos++; console.log(`muerto  ${i} ${que}`); } else { vivos.push(que); console.log(`VIVO    ${i} ${que}`); }
  fs.rmSync(dest, { recursive: true, force: true });
}
console.log(`\n${muertos}/${MUTANTES.length} muertos${vivos.length ? ' · vivos: ' + vivos.join(' | ') : ''}`);
if (vivos.length) process.exitCode = 1;
