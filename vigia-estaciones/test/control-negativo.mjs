// HN AGRO · vigía de estaciones · CONTROL NEGATIVO CONTADO: se rompe UNA regla por vez en una copia (carpeta temporal) y se
// corren ahí los tests; cada mutante tiene que hacer fallar al menos uno. Antes, la copia SIN tocar tiene que pasar entera.
// Correr desde la raíz del repo:   node vigia-estaciones/test/control-negativo.mjs
//   (con HN_PGLITE=<…>/node_modules/@electric-sql/pglite corre también los de la base y sus mutantes; sin él, esos se saltean)
//   VIGIA_TMP=<carpeta> para las temporales (por defecto, la del sistema).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HAY_PG = !!process.env.HN_PGLITE && fs.existsSync(path.join(process.env.HN_PGLITE, 'dist', 'index.js'));
const COPIAR = ['vigia-estaciones', 'estaciones-privadas', 'granizo-archivo', 'vigia', 'lib', 'estaciones-parseo', 'sipan-alto-valle'];
const T_PURO = ['vigia-estaciones/test/vigia-estaciones.test.mjs', 'vigia-estaciones/test/por-estacion.test.mjs'];   // [21/12] + por estación
const T_PG = 'vigia-estaciones/test/pglite.test.mjs';
const R = 'vigia-estaciones/lib/reglas.mjs', L = 'vigia-estaciones/lib/lectura.mjs', C = 'estaciones-privadas/cortes.mjs';
const RD = 'vigia-estaciones/lib/redes.mjs';
const W = 'vigia-estaciones/vigia-estaciones.workflow.yml.txt', V = 'vigia-estaciones/vigia-estaciones.mjs', S = 'vigia-estaciones/sql/PROPUESTA-vigia-estaciones.sql';

// [regla · qué rompe, archivo, buscar, reemplazo, ¿necesita PGlite?]
const MUTANTES = [
  ['sin-dato · el umbral ×10', R, 'ahoraMs - d.ultimoDato > out.umbralH * H', 'ahoraMs - d.ultimoDato > out.umbralH * 10 * H'],
  ['sin-dato · 1 ronda en vez de 3', R, 'export const RONDAS_SIN_DATO = 3;', 'export const RONDAS_SIN_DATO = 1;'],
  ['sin-dato · 12 h en vez de 6', R, 'export const SIN_DATO_MIN_H = 6;', 'export const SIN_DATO_MIN_H = 12;'],
  ['sin-dato · «nunca tuvo dato» no avisa', R, 'if (d.ultimoDato == null || ahoraMs - d.ultimoDato', 'if (d.ultimoDato != null && ahoraMs - d.ultimoDato'],
  ['sin-dato · la regla apagada', R, "out.condiciones.push({ clave: 'sin-dato:' + red.id", "void ({ clave: 'sin-dato:' + red.id"],
  ['caída · 50 % en vez de 30 %', R, 'export const CAIDA_MAX = 0.30;', 'export const CAIDA_MAX = 0.50;'],
  ['caída · 1 estación alcanza', R, 'export const CAIDA_MIN_ESTACIONES = 2;', 'export const CAIDA_MIN_ESTACIONES = 1;'],
  ['caída · a cero no avisa con poca mediana', R, ' || out.n24 === 0)) {', ')) {'],
  ['caída · promedio en vez de mediana', R, 'return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;', 'return v.reduce((a, b) => a + b, 0) / v.length;'],
  ['caída · la regla apagada', R, "out.condiciones.push({ clave: 'caida:' + red.id", "void ({ clave: 'caida:' + red.id"],
  ['marca · 72 h en vez de 12', R, 'export const MARCA_MAX_H = 12;', 'export const MARCA_MAX_H = 72;'],
  ['marca · sin fecha no avisa', R, 'if (!Number.isFinite(desde) || ahoraMs - desde', 'if (ahoraMs - desde'],
  ['marca · la regla apagada', R, "out.condiciones.push({ clave: 'marca:' + red.id", "void ({ clave: 'marca:' + red.id"],
  ['marca · se mide desde la última prueba', C, "for (const k of ['frenada_desde', 'actualizado', 'ultima_prueba'])", "for (const k of ['ultima_prueba', 'actualizado', 'frenada_desde'])"],
  ['marca · cortes.mjs no conserva frenada_desde', C, '(prev && prev.frenada_desde) || ', ''],
  ['sin-lectura · no avisa', R, "if (est !== 'ok') condiciones.push(", 'if (false) condiciones.push('],
  ['episodio · no recuerda lo avisado (repite)', R, 'if (!ep[c.clave].avisado) nuevos.push(c);', 'nuevos.push(c);'],
  ['episodio · cierra a la primera ausencia (flapea)', R, 'export const AUSENTE_PARA_CERRAR = 2;', 'export const AUSENTE_PARA_CERRAR = 1;'],
  ['episodio · nunca cierra (no re-arma)', R, 'if (ausente >= AUSENTE_PARA_CERRAR) { cerrados.push(clave); continue; }', ''],
  ['episodio · cierra lo que no pudo mirar', R, 'if (!posibles.has(clave)) { ep[clave] = p; continue; }', ''],
  ['episodio · el estado se guarda aunque el mail no salga', V, 'const r = await enviar({ ...cfg', 'escribirEstado(dirEstado, ev.dec.estadoSiSale); const r = await enviar({ ...cfg'],
  ['resumen · a cualquier hora', R, 'export const RESUMEN_DESDE_HORA_AR = 9;', 'export const RESUMEN_DESDE_HORA_AR = 0;'],
  ['resumen · se repite en el día', R, 'return !(estadoPrev && estadoPrev.resumenes && estadoPrev.resumenes[diaAR(ahoraMs)]);', 'return true;'],
  ['lectura · METAR cuenta los NIL', L, 'if (!o || o.nil) continue;', 'if (!o) continue;'],
  ['lectura · ventanas corridas un día', L, 'if (d === 0) out[id].n24 = Number(f.n) || 0; else out[id].serie[d - 1]', 'if (d === 0) out[id].n24 = Number(f.n) || 0; else out[id].serie[d]'],
  ['lectura · R2 lee de más (los crudos de cada ronda)', L, "if (r.marca) porRed[r.id].marca = await leerMarca(almacen, r.id);", "if (r.marca) { porRed[r.id].marca = await leerMarca(almacen, r.id); await almacen.leer('estaciones-internas/' + r.id + '/x.json'); }"],
  ['latido · no se anota', L, "await db.q('insert into public.registro_procesos", "void ('insert into public.registro_procesos"],
  ['workflow · cada 6 h', W, "- cron: '26,56 * * * *'", "- cron: '26 */6 * * *'"],
  ['workflow · sin la clave del SMTP', W, '          SATCHI_SMTP_PASS: ${{ secrets.SATCHI_SMTP_PASS }}\n', ''],
  ['workflow · apagado por defecto', W, "vars.VIGIA_ESTACIONES_ON != 'no'", "vars.VIGIA_ESTACIONES_ON == 'si'"],
  ['workflow · la cadena no se relanza', W, 'run: gh workflow run vigia-estaciones -R "$GITHUB_REPOSITORY" -f modo=real', 'run: echo sin relanzar'],
  ['workflow · la seca comparte el grupo de la cadena', W, "group: vigia-estaciones-${{ (github.event_name == 'workflow_dispatch' && inputs.modo != 'real') && 'seco' || 'real' }}", 'group: vigia-estaciones'],
  ['workflow · el turno cada hora en vez de cada 30 min', W, 't=$(( ((ahora - 1560) / 1800 + 1) * 1800 + 1560 ))', 't=$(( ((ahora - 1560) / 3600 + 1) * 3600 + 1560 ))'],
  ['base · la ventana de 12 h en vez de 24', L, 'floor(extract(epoch from (now() - instante)) / 86400)', 'floor(extract(epoch from (now() - instante)) / 43200)', true],
  ['base · SIPAN sin horas válidas cuenta', L, "where red = any($1::text[]) and coalesce(horas_validas, 0) > 0 and fecha >= ", "where red = any($1::text[]) and fecha >= ", true],
  // [21/12 · pedido de local 1527] SIPAN no mira leido_en (el colector re-escribe las filas viejas en cada corrida)
  ['base · SIPAN «24 h» vuelve a mirar leido_en', L, "and fecha >= ((now() at time zone 'UTC') - interval '3 hours')::date - 1\n group by red", "and leido_en > now() - interval '24 hours'\n group by red", true],
  ['base · SIPAN «último dato» vuelve a ser leido_en', L, "least(now(), max(((fecha + 1)::timestamp + interval '3 hours') at time zone 'UTC'))", 'max(leido_en)', true],
  // [21/12] por estación (pedido de local 1443)
  ['estación · el umbral 240 h en vez de 24', R, 'export const CALLADA_H = 24;', 'export const CALLADA_H = 240;'],
  ['estación · habitual con 1 día', R, 'export const ACTIVA_DIAS_MIN = 5;', 'export const ACTIVA_DIAS_MIN = 1;'],
  ['estación · se evalúa con la red caída (un aviso por estación)', R, "!out.condiciones.some((c) => c.tipo === 'sin-dato' || c.tipo === 'caida')", 'true'],
  ['estación · la regla apagada', R, "out.condiciones.push({ clave, tipo: 'estacion'", "void ({ clave, tipo: 'estacion'"],
  ['estación · SIPAN sin porEstacion (la 45 vuelve a callar)', RD, 'cadenciaH: 6, marca: false, porEstacion: true', 'cadenciaH: 6, marca: false'],
  ['estación · las claves entran en una red chica', RD, 'if (!r || r.porEstacion ||', 'if (!r ||'],
  ['estación · el registro público lleva el id', V, 'if (m) porRed[m[1]] = (porRed[m[1]] || 0) + 1; else', 'if (false) porRed[0] = 0; else'],
  ['estación · SIPAN: el último dato es el comienzo del día', L, 'return Number.isFinite(t) ? t + 864e5 : null;', 'return Number.isFinite(t) ? t : null;'],
  ['workflow · sin la variable de las estaciones clave', W, '          VIGIA_ESTACIONES_CLAVE: ${{ vars.VIGIA_ESTACIONES_CLAVE }}', '          OTRA: x'],
  ['workflow · no corre los tests por estación', W, ' vigia-estaciones/test/por-estacion.test.mjs', ''],
  ['base · por estación, SIPAN sin horas válidas cuenta', L, "where red = any($1::text[]) and coalesce(horas_validas, 0) > 0\n   and fecha >", "where red = any($1::text[])\n   and fecha >", true],
  ['base · por estación, cuenta filas en vez de días', L, "count(distinct floor(extract(epoch from (now() - instante)) / 86400))::int as dias, max(instante) as ultimo\n  from public.estaciones_lecturas\n where red = any", "count(*)::int as dias, max(instante) as ultimo\n  from public.estaciones_lecturas\n where red = any", true],
  ['base · la clave no filtra por estación', L, 'where red = $1 and estacion_id = any($2::text[])', 'where red = $1 and $2::text[] is not null', true],
  // [30/12] la lluvia diaria, aparte
  ['base · la lluvia diaria vuelve al conteo de 24 h', L, '   and not ${SOLO_LLUVIA_DIARIA}\n', '', true],
  ['base · una fila de 12Z con temperatura se toma por lluvia sola', L, "\n   and num_nonnulls(temp_c, hum_pct, lluvia_dia_mm, viento_ms, racha_ms, viento_dir_gr, presion_hpa) = 0)`", ')`', true],
  ['base · la lluvia diaria con ventana de 24 h', L, '24 * k + 48', '24 * k + 24', true],
  ['base · la red declarada de sólo lluvia diaria queda en cero', L, 'soloDiaria: true });', 'soloDiaria: true }, {n24: 0});', true],
  ['base · sin declarar, la lluvia diaria tapa una caída de verdad', L, 'lect.filter((x) => x.soloLluviaDiaria)', 'lect.filter((x) => out[x.id].diaria && !out[x.id].n24)', true],
  ['diaria · a los 8 días sin lecturas la caída se calla', R, '&& out.diaria.n48 > 0) {', '&& false) {'],
  ['diaria · el mail no la dice', R, '      textoDiaria(r) +\n', ''],
  ['SQL · la política no suma vigia_estaciones', S, "unnest(actual || array['vigia_estaciones'])", 'unnest(actual)', true],
];

const base = process.env.VIGIA_TMP || os.tmpdir();
function copia() {
  const d = fs.mkdtempSync(path.join(base, 'cn-vigia-est-'));
  for (const rel of COPIAR) fs.cpSync(path.join(RAIZ, rel), path.join(d, rel), { recursive: true, filter: (s) => !s.includes('node_modules') });
  return d;
}
function correr(d, pg) {
  const tests = [...T_PURO, ...(pg && HAY_PG ? [T_PG] : [])];
  let rojos = 0;
  for (const t of tests) {
    const r = spawnSync(process.execPath, ['--test', t], { cwd: d, encoding: 'utf8', env: { ...process.env, VIGIA_TMP: d }, timeout: 300000 });
    if (r.status !== 0) rojos++;
  }
  return rojos;
}

const limpia = copia();
const rojosBase = correr(limpia, true);
fs.rmSync(limpia, { recursive: true, force: true });
if (rojosBase) { console.log(`la copia SIN tocar dio ${rojosBase} archivo(s) en rojo: no se puede medir`); process.exit(1); }
console.log('copia sin tocar: verde' + (HAY_PG ? ' (con PGlite)' : ' (sin PGlite: los mutantes de la base se saltean)'));

let muertos = 0, vivos = 0, salteados = 0;
for (const [nombre, rel, buscar, poner, pg] of MUTANTES) {
  if (pg && !HAY_PG) { salteados++; console.log('  · salteado (sin PGlite):', nombre); continue; }
  const d = copia();
  const f = path.join(d, rel);
  const txt = fs.readFileSync(f, 'utf8');
  if (!txt.includes(buscar)) { console.log('  ✖ el mutante no aplica (¿cambió el código?):', nombre); vivos++; fs.rmSync(d, { recursive: true, force: true }); continue; }
  fs.writeFileSync(f, txt.replace(buscar, poner));
  const rojos = correr(d, pg);
  if (rojos) { muertos++; console.log('  ✔ muerto:', nombre); } else { vivos++; console.log('  ✖ VIVO:', nombre); }
  fs.rmSync(d, { recursive: true, force: true });
}
console.log(`mutantes: ${muertos} muertos, ${vivos} vivos, ${salteados} salteados, de ${MUTANTES.length}`);
process.exit(vivos ? 1 : 0);
