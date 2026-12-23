// HN AGRO · robot de avisos · TESTS (sin red, sin base, sin mail). node --test robot-avisos/test/robot.test.mjs
// Los controles negativos del pedido (local 2026-12-22_1313): hueco de ORIGEN → no relanza y clasifica «origen»; hueco
// NUESTRO → relanza y rellena; > 2 h → UN mail (no se repite; «resuelto» al volver); < 2 h → ningún mail; la Davis sola
// callada → sólo al resumen; el resumen diario con conteos. Y control-negativo.mjs rompe el código y exige rojo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluarAhora, ejecutarMandar, registrar, cargarMemoria, decidirCadena, ejecutarCadena } from '../robot-avisos.mjs';
import { leerMemoria, guardarMemoria, leerCache, claveResumen, claveDeCache, ARCHIVO_CACHE, CLAVE_R2 } from '../lib/memoria.mjs';
import { diagnosticar, msDeClaveR2 } from '../lib/diagnostico.mjs';
import { sondear, pedidor } from '../lib/sondas.mjs';
import { POR_ID } from '../lib/fuentes.mjs';
import { AHORA, AHORA_RESUMEN, H, MIN, lecturas, actionsFalso, almacenFalso, sondasFalsas, terminada, enCurso, nombreBarrido, marcaRonda, latidoDe } from './escenario.mjs';

const TMP = fs.mkdtempSync(path.join(process.env.ROBOT_TMP || os.tmpdir(), 'robot-avisos-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const correr = (o) =>evaluarAhora({ ahoraMs: AHORA, estadoPrev: null, ...o });
const tipos = (v) => v.mails.map((m) => m.tipo);
const K = claveDeCache('secreto-de-prueba');      // la clave de la caché (en Actions sale de R2_SECRET_ACCESS_KEY)

test('todo sano: ni mail, ni sondas, ni Actions', async () => {
  const sond = sondasFalsas(), act = actionsFalso();
  const v = await correr({ lecturas: lecturas(AHORA), deps: { sondear: sond, actions: act, almacen: almacenFalso() } });
  assert.deepEqual(v.mails, []);
  assert.deepEqual(sond.pedidas, []);
  assert.deepEqual(act.llamadas, []);
  assert.deepEqual(Object.keys(v.estadoSiNoSale.incidentes), []);
});

test('< 2 h sin dato: ningún incidente y ningún mail', async () => {
  const sond = sondasFalsas();
  const v = await correr({ lecturas: lecturas(AHORA, { siga: { ultimoDato: AHORA - 110 * MIN }, granizo: { barridos: [{ name: nombreBarrido(AHORA - 100 * MIN) }] } }), deps: { sondear: sond } });
  assert.deepEqual(v.mails, []);
  assert.deepEqual(sond.pedidas, []);
});

test('hueco de ORIGEN: no relanza, clasifica «origen», UN mail, no repite y «resuelto» al volver', async () => {
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [terminada(AHORA, { conclusion: 'failure' })] } });
  const sond = sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA - 3.2 * H } });
  const deps = { sondear: sond, actions: act, almacen: almacenFalso() };
  const v1 = await correr({ lecturas: lecturas(AHORA, { mendoza: { ultimoDato: AHORA - 3 * H } }), deps });
  assert.deepEqual(sond.pedidas, ['mendoza']);
  assert.equal(act.llamadas.filter((l) => l[0] === 'relanzar' || l[0] === 'cancelar').length, 0, 'origen: no se relanza nada');
  assert.equal(v1.estadoSiNoSale.incidentes['fuente:mendoza'].causa, 'origen');
  assert.deepEqual(tipos(v1), ['inmediato']);
  assert.match(v1.mails[0].asunto, /Mendoza/);
  assert.match(v1.mails[0].cuerpo, /ORIGEN/);
  // la vuelta siguiente (con lo que quedó si el mail salió): sin mail
  const t2 = AHORA + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2, { mendoza: { ultimoDato: AHORA - 3 * H } }), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps });
  assert.deepEqual(v2.mails, [], 'no repite');
  // vuelve el dato → «resuelto»
  const t3 = AHORA + 60 * MIN;
  const v3 = await evaluarAhora({ lecturas: lecturas(t3), estadoPrev: v2.estadoSiSale, ahoraMs: t3, deps });
  assert.deepEqual(tipos(v3), ['inmediato']);
  assert.match(v3.mails[0].asunto, /resuelto/i);
  assert.deepEqual(Object.keys(v3.estadoSiNoSale.incidentes), []);
});

test('hueco NUESTRO: relanza la ronda, espera una vuelta y, si volvió, no hay mail (arreglado solo)', async () => {
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [terminada(AHORA, { conclusion: 'failure' })] }, persistente: true });
  const sond = sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA - 10 * MIN } });
  const deps = { sondear: sond, actions: act, almacen: almacenFalso() };
  const v1 = await correr({ lecturas: lecturas(AHORA, { mendoza: { ultimoDato: AHORA - 3 * H } }), deps });
  const rel = act.llamadas.filter((l) => l[0] === 'relanzar');
  assert.deepEqual(rel.map((l) => l[1]), ['estaciones-privadas.yml']);
  const i = v1.estadoSiNoSale.incidentes['fuente:mendoza'];
  assert.equal(i.causa, 'nuestra');
  assert.ok(i.hallazgos.some((h) => /falló en el paso «Rondas»/.test(h)));
  assert.deepEqual(v1.mails, [], 'espera una vuelta antes de avisar');
  const t2 = AHORA + 30 * MIN;
  // [n3 · 3] la corrida nueva late (su run_id) después del relanzamiento: eso es lo que la verifica al cerrar
  const nueva = act.runs['estaciones-privadas.yml'].find((c) => c.status === 'in_progress');
  for (const [k, c] of Object.entries(latidoDe(AHORA + 5 * MIN, nueva.id))) await deps.almacen.escribir(k, c);
  const v2 = await evaluarAhora({ lecturas: lecturas(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps });
  assert.deepEqual(v2.mails, []);
  const h = v2.estadoSiNoSale.historial.find((x) => x.clave === 'fuente:mendoza');
  assert.equal(h.arreglado, true);
  assert.equal(h.avisado, false);
});

test('hueco NUESTRO del METAR: relanza y RELLENA (modo relleno desde el último dato)', async () => {
  const act = actionsFalso({ corridas: { 'metar.yml': [terminada(AHORA, { haceMin: 200 })] } });
  const ult = AHORA - 5 * H;
  const deps = { sondear: sondasFalsas({ metar: { estado: 'ok', ultimoMs: AHORA - 20 * MIN } }), actions: act, almacen: almacenFalso() };
  await correr({ lecturas: lecturas(AHORA, { metar: { ultimoDato: ult } }), deps });
  const rel = act.llamadas.filter((l) => l[0] === 'relanzar');
  assert.deepEqual(rel.map((l) => [l[1], l[2].modo]), [['metar.yml', 'real'], ['metar.yml', 'relleno']]);
  assert.equal(rel[1][2].desde, new Date(ult).toISOString().slice(0, 13));
});

test('R2 al día y la base no: relanza el PARSEO (no la ronda), con las horas del hueco', async () => {
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [enCurso(AHORA, 100)] } });
  const dia = new Date(AHORA - 3 * H).toISOString().slice(0, 10);
  const alm = almacenFalso({ [`estaciones-internas/siga/${dia}/1711.json`]: '{}', ...marcaRonda(AHORA - 49 * MIN) });   // la cadena viva deja su marca
  const deps = { sondear: sondasFalsas({ siga: { estado: 'ok', ultimoMs: AHORA - 15 * MIN } }), actions: act, almacen: alm };
  await correr({ lecturas: lecturas(AHORA, { siga: { ultimoDato: AHORA - 4 * H } }), deps });
  const rel = act.llamadas.filter((l) => l[0] === 'relanzar');
  assert.deepEqual(rel.map((l) => l[1]), ['estaciones-parseo.yml']);
  assert.deepEqual(rel[0][2], { modo: 'real', horas: '5' });
});

test('el freno de cortes puesto y la fuente ya contesta: lo levanta (destraba)', async () => {
  const marca = { seguidos: 3, actualizado: new Date(AHORA - 5 * H).toISOString(), frenada_desde: new Date(AHORA - 20 * H).toISOString() };
  const alm = almacenFalso({ 'estaciones-internas/mendoza/_cortes.json': JSON.stringify(marca), ...marcaRonda(AHORA - 49 * MIN) });
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [enCurso(AHORA, 100)] } });
  const deps = { sondear: sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA - 10 * MIN } }), actions: act, almacen: alm };
  const v = await correr({ lecturas: lecturas(AHORA, { mendoza: { ultimoDato: AHORA - 20 * H } }), deps });
  assert.equal(alm.escritos.length, 1);
  const nueva = JSON.parse(alm.escritos[0][1]);
  assert.equal(nueva.seguidos, 0);
  assert.equal(nueva.levantada_por, 'robot-avisos');
  assert.ok(v.eventos.some((e) => e.acciones.includes('levantar-marca')));
});

test('una vuelta trabada: la cancela y relanza', async () => {
  const act = actionsFalso({ corridas: { 'granizo-archivo.yml': [enCurso(AHORA, 90)] } });
  const deps = { sondear: sondasFalsas({ granizo: { estado: 'ok', ultimoMs: AHORA - 10 * MIN } }), actions: act, almacen: almacenFalso(), repoVisible: async () => true };
  await correr({ lecturas: lecturas(AHORA, { granizo: { barridos: [{ name: nombreBarrido(AHORA - 3 * H) }] } }), deps });
  assert.deepEqual(act.llamadas.filter((l) => ['cancelar', 'forzar', 'relanzar'].includes(l[0])).map((l) => l.slice(0, 2)), [['cancelar', 22], ['relanzar', 'granizo-archivo.yml']]);
});

test('arreglo que no alcanza: UN mail en la vuelta siguiente, con lo que hizo, y después no repite', async () => {
  const act = actionsFalso({ corridas: { 'colector.yml': [terminada(AHORA, { conclusion: 'failure' })] }, paso: 'Colectar' });
  const deps = { sondear: sondasFalsas({ radar: { estado: 'ok', ultimoMs: AHORA - 10 * MIN } }), actions: act, almacen: almacenFalso(), repoVisible: async () => true };
  const viejo = { radar: { lineas: ['RMA1/20261222100000'] } };
  const v1 = await correr({ lecturas: lecturas(AHORA, viejo), deps });
  assert.deepEqual(v1.mails, []);
  const t2 = AHORA + 30 * MIN, t3 = AHORA + 60 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2, viejo), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps });
  assert.deepEqual(tipos(v2), ['inmediato']);
  assert.match(v2.mails[0].cuerpo, /relancé la Action/);
  assert.match(v2.mails[0].cuerpo, /Relleno: el sitio guarda 3-6 h/);
  const v3 = await evaluarAhora({ lecturas: lecturas(t3, viejo), estadoPrev: v2.estadoSiSale, ahoraMs: t3, deps });
  // [n3 v8] el 2.º relanzamiento empieza limpio: si TAMBIÉN falla es una urgencia nueva → a lo sumo UN aviso URGENTE más
  assert.deepEqual(v3.mails, []);
  // el re-diagnóstico cada 2 h sigue, pero los arreglos tienen tope (MAX_INTENTOS). [n3 v8] El 2.º relanzamiento empieza
  // limpio: cuando se verifica que TAMBIÉN falló es una urgencia nueva → UN aviso URGENTE, y después nada más
  let prev = v3.estadoSiSale;
  const despues = [];
  for (const t of [AHORA + 3 * H, AHORA + 6 * H, AHORA + 9 * H]) {
    const v = await evaluarAhora({ lecturas: lecturas(t, viejo), estadoPrev: prev, ahoraMs: t, deps });
    despues.push(...v.mails);
    prev = v.estadoSiSale;
  }
  assert.equal(despues.length, 1);
  assert.match(despues[0].asunto, /URGENTE/);
  assert.equal(act.llamadas.filter((l) => l[0] === 'relanzar').length, 2, 'tope de intentos');
});

test('la Davis sola callada (estación de una red chica): ni incidente ni mail; va al resumen con su id', async () => {
  const callada = { sanluis: { estaciones: [{ id: '7', dias: 30, ultimo: AHORA_RESUMEN - 10 * MIN }, { id: '99', dias: 20, ultimo: AHORA_RESUMEN - 30 * H }] } };
  const v0 = await correr({ lecturas: lecturas(AHORA, { sanluis: { estaciones: [{ id: '99', dias: 20, ultimo: AHORA - 30 * H }] } }), deps: { sondear: sondasFalsas() } });
  assert.deepEqual(v0.mails, []);
  const v = await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN, callada), estadoPrev: null, ahoraMs: AHORA_RESUMEN, deps: { sondear: sondasFalsas() } });
  assert.deepEqual(tipos(v), ['resumen']);
  assert.match(v.mails[0].cuerpo, /San Luis: .*1 callada\(s\) más de 24 h: 99/);
});

test('el resumen diario: uno por día, con los conteos de granizo e incidentes', async () => {
  const ayerIni = Date.parse('2026-12-21T03:00:00Z');
  const barridos = [];
  for (let k = 0; k < 144; k++) if (k % 36 !== 5) barridos.push({ name: nombreBarrido(ayerIni + k * 600e3) });   // faltan 4
  barridos.push({ name: nombreBarrido(AHORA_RESUMEN - 10 * MIN) });
  const prev = { v: 2, incidentes: {}, resumenes: {}, historial: [
    { clave: 'fuente:siga', nombre: 'SIGA', desde: new Date(AHORA_RESUMEN - 10 * H).toISOString(), hasta: new Date(AHORA_RESUMEN - 9 * H).toISOString(), causa: 'nuestra', arreglado: true, avisado: false, acciones: ['relanzar'] },
    { clave: 'fuente:mendoza', nombre: 'Mendoza', desde: new Date(AHORA_RESUMEN - 8 * H).toISOString(), hasta: new Date(AHORA_RESUMEN - 5 * H).toISOString(), causa: 'origen', arreglado: false, avisado: true, acciones: [] },
  ] };
  const v = await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN, { granizo: { barridos } }), estadoPrev: prev, ahoraMs: AHORA_RESUMEN, deps: {} });
  assert.deepEqual(tipos(v), ['resumen']);
  assert.match(v.mails[0].asunto, /granizo 140\/144/);
  assert.match(v.mails[0].cuerpo, /2 corte\(s\) · 1 arreglado\(s\) solo\(s\) · 1 de origen · 0 abierto\(s\)/);
  assert.match(v.mails[0].cuerpo, /WeatherLink: 10 reportaron de ~10 habituales/);
  assert.deepEqual(v.conteos, { granizo: 140, incidentes: 2, solos: 1, origen: 1, abiertos: 0, calladas: 0 });
  const t2 = AHORA_RESUMEN + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2, { granizo: { barridos } }), estadoPrev: v.estadoSiSale, ahoraMs: t2, deps: {} });
  assert.deepEqual(v2.mails, [], 'el resumen sale una vez por día');
});

test('no puede leer el archivo de granizo: avisa recién en la 2.ª vuelta y dice si es el token', async () => {
  const deps = { sondear: sondasFalsas(), actions: actionsFalso(), almacen: almacenFalso(), repoVisible: async () => false };
  const v1 = await correr({ lecturas: lecturas(AHORA, { granizo: null }), deps });
  assert.deepEqual(v1.mails, []);
  const t2 = AHORA + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2, { granizo: null }), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps });
  assert.deepEqual(tipos(v2), ['inmediato']);
  assert.match(v2.mails[0].cuerpo, /renovar el secreto RADAR_TOKEN/);
});

test('ROBOT_ORIGEN_AL_RESUMEN: un incidente de origen CONFIRMADO (la fuente contestó sin dato nuevo) no manda mail', async () => {
  const deps = { sondear: sondasFalsas({ bcp: { estado: 'ok', ultimoMs: AHORA - 5.5 * H } }), actions: actionsFalso(), almacen: almacenFalso() };
  const v = await correr({ lecturas: lecturas(AHORA, { bcp: { ultimoDato: AHORA - 5 * H } }), deps, origenAlResumen: true });
  assert.deepEqual(v.mails, []);
  assert.equal(v.estadoSiNoSale.incidentes['fuente:bcp'].causa, 'origen');
});

// ── revisión n3 de Codex, bloqueante 1: una sonda que FALLA no confirma el origen
test('sonda 503 + Action fallida: NO es «origen»; relanza y, si no vuelve, aviso inmediato aunque ROBOT_ORIGEN_AL_RESUMEN=si', async () => {
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [terminada(AHORA, { conclusion: 'failure' })] } });
  const sond = sondasFalsas({ bcp: { estado: 'no-contesta', ultimoMs: null, http: 503 } });
  const deps = { sondear: sond, actions: act, almacen: almacenFalso() };
  const caida = { bcp: { ultimoDato: AHORA - 5 * H } };
  const v1 = await correr({ lecturas: lecturas(AHORA, caida), deps, origenAlResumen: true });
  const i = v1.estadoSiNoSale.incidentes['fuente:bcp'];
  assert.notEqual(i.causa, 'origen', 'una sonda caída no confirma el origen');
  assert.ok(i.hallazgos.some((h) => /no se pudo consultar la fuente/i.test(h)));
  assert.ok(i.hallazgos.some((h) => /Action fallida/.test(h)), 'sigue diagnosticando lo nuestro');
  assert.deepEqual(act.llamadas.filter((l) => l[0] === 'relanzar').map((l) => l[1]), ['estaciones-privadas.yml']);
  assert.deepEqual(v1.mails, [], 'espera una vuelta para ver si el arreglo anduvo');
  const t2 = AHORA + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2, caida), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps, origenAlResumen: true });
  assert.deepEqual(tipos(v2), ['inmediato']);
  assert.match(v2.mails[0].cuerpo, /Action fallida/);
  assert.match(v2.mails[0].cuerpo, /no se pudo consultar la fuente/i);
});

test('sonda caída y el relanzar falla: el aviso inmediato sale en la MISMA vuelta (ROBOT_ORIGEN_AL_RESUMEN=si)', async () => {
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [terminada(AHORA, { conclusion: 'failure' })] }, falla: true });
  const deps = { sondear: sondasFalsas({ eeaoc: { estado: 'no-contesta', ultimoMs: null, http: null } }), actions: act, almacen: almacenFalso() };
  const v = await correr({ lecturas: lecturas(AHORA, { eeaoc: { ultimoDato: AHORA - 4 * H } }), deps, origenAlResumen: true });
  assert.deepEqual(tipos(v), ['inmediato']);
  assert.match(v.mails[0].cuerpo, /Action fallida/);
  assert.match(v.mails[0].cuerpo, /No se pudo consultar la fuente \(sin respuesta o sin red\)/);
});

test('sonda caída y lo nuestro sano: causa «desconocida» (no origen), y el aviso sale con origenAlResumen', async () => {
  const act = actionsFalso({ corridas: { 'sipan-alto-valle.yml': [enCurso(AHORA, 20)] } });
  const deps = { sondear: sondasFalsas({ sipan: { estado: 'no-contesta', ultimoMs: null, http: 502 } }), actions: act, almacen: almacenFalso() };
  const v = await correr({ lecturas: lecturas(AHORA, { sipan: { ultimoDato: AHORA - 12 * H } }), deps, origenAlResumen: true });
  assert.equal(v.estadoSiNoSale.incidentes['fuente:sipan'].causa, 'desconocida');
  assert.deepEqual(tipos(v), ['inmediato']);
  assert.match(v.mails[0].cuerpo, /NO está confirmado que sea el origen/);
});

test('la fuente nos frena (403): no se relanza el colector (no insistir), pero se avisa', async () => {
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [terminada(AHORA, { conclusion: 'failure' })] } });
  const deps = { sondear: sondasFalsas({ bcp: { estado: 'no-contesta', ultimoMs: null, http: 403 } }), actions: act, almacen: almacenFalso() };
  const v = await correr({ lecturas: lecturas(AHORA, { bcp: { ultimoDato: AHORA - 5 * H } }), deps, origenAlResumen: true });
  assert.equal(act.llamadas.filter((l) => l[0] === 'relanzar').length, 0);
  assert.deepEqual(tipos(v), ['inmediato']);
  assert.match(v.mails[0].cuerpo, /nos frena \(HTTP 403\)/);
});

// ── revisión n3, bloqueante 2: el «resuelto» y cada mail se confirman al salir
test('«resuelto» que no sale: queda pendiente y se reintenta la vuelta siguiente; después no se repite', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'res-'));
  const deps = { sondear: sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA - 3.2 * H } }) };
  const v1 = await correr({ lecturas: lecturas(AHORA, { mendoza: { ultimoDato: AHORA - 3 * H } }), deps });
  await ejecutarMandar(v1, { enviar: async () => ({}), cfg: {}, dirEstado: dir, claveCache: K });
  const t2 = AHORA + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2), estadoPrev: leerCache(dir, K), ahoraMs: t2, deps });
  assert.match(v2.mails[0].asunto, /resuelto/i);
  await guardarMemoria({ dir, clave: K }, v2.estadoSiNoSale, t2);                  // lo que deja evaluar
  await assert.rejects(ejecutarMandar(v2, { enviar: async () => { throw new Error('smtp'); }, cfg: {}, dirEstado: dir, claveCache: K }));
  const t3 = AHORA + 60 * MIN;
  const v3 = await evaluarAhora({ lecturas: lecturas(t3), estadoPrev: leerCache(dir, K), ahoraMs: t3, deps });
  assert.deepEqual(tipos(v3), ['inmediato'], 'el «resuelto» se reintenta');
  assert.match(v3.mails[0].asunto, /resuelto: Mendoza/);
  await ejecutarMandar(v3, { enviar: async () => ({}), cfg: {}, dirEstado: dir, claveCache: K });
  const t4 = AHORA + 90 * MIN;
  const v4 = await evaluarAhora({ lecturas: lecturas(t4), estadoPrev: leerCache(dir, K), ahoraMs: t4, deps });
  assert.deepEqual(v4.mails, [], 'una vez entregado, no se repite');
});

test('mandar: si sale el inmediato y falla el resumen, el inmediato NO se repite y el resumen sí se reintenta', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'dos-'));
  const alm = almacenFalso();
  const deps = { sondear: sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA_RESUMEN - 3.2 * H } }) };
  const caida = { mendoza: { ultimoDato: AHORA_RESUMEN - 3 * H } };
  const v1 = await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN, caida), estadoPrev: null, ahoraMs: AHORA_RESUMEN, deps });
  assert.deepEqual(tipos(v1), ['inmediato', 'resumen']);
  const salieron = [];
  await assert.rejects(ejecutarMandar(v1, { enviar: async (m) => { if (/resumen/.test(m.asunto)) throw new Error('smtp'); salieron.push(m.asunto); }, cfg: {}, dirEstado: dir, almacen: alm, claveCache: K }));
  assert.equal(salieron.length, 1);
  const t2 = AHORA_RESUMEN + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2, caida), estadoPrev: (await leerMemoria({ almacen: alm, dir, clave: K })).estado, ahoraMs: t2, deps });
  assert.deepEqual(tipos(v2), ['resumen'], 'el inmediato ya salió: sólo se reintenta el resumen');
  await ejecutarMandar(v2, { enviar: async () => ({}), cfg: {}, dirEstado: dir, almacen: alm, claveCache: K });
  assert.ok(await alm.leer(claveResumen('2026-12-22')), 'la marca del resumen del día queda en R2 (aparte del estado)');
});

test('mandar: si no sale ningún mail, la memoria no cambia (nada se da por avisado)', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'nada-'));
  const ev = { ahora: new Date(AHORA).toISOString(), mails: [{ tipo: 'inmediato', asunto: 'a', cuerpo: 'b', efecto: { avisados: ['x'] } }], estadoSiNoSale: { v: 2, incidentes: { x: { avisado: null } } } };
  await assert.rejects(ejecutarMandar(ev, { enviar: async () => { throw new Error('smtp'); }, cfg: {}, dirEstado: dir, claveCache: K }));
  assert.equal(fs.existsSync(path.join(dir, ARCHIVO_CACHE)), false);
  const r = await ejecutarMandar(ev, { enviar: async () => ({ ok: true }), cfg: {}, dirEstado: dir, claveCache: K });
  assert.equal(r.enviados, 1);
  assert.equal(leerCache(dir, K).incidentes.x.avisado, ev.ahora);
});

// ── revisión n3, bloqueante 3: la memoria no depende sólo de la caché
async function incidenteAvisadoConTope() {
  // un incidente nuestro avisado y con los 2 intentos gastados, guardado en R2 y en la caché
  const act = actionsFalso({ corridas: { 'colector.yml': [terminada(AHORA, { conclusion: 'failure' })] } });
  const deps = { sondear: sondasFalsas({ radar: { estado: 'ok', ultimoMs: AHORA - 10 * MIN } }), actions: act, almacen: almacenFalso(), repoVisible: async () => true };
  const viejo = { radar: { lineas: ['RMA1/20261222100000'] } };
  let prev = null;
  for (const t of [AHORA, AHORA + 30 * MIN, AHORA + 3 * H]) prev = (await evaluarAhora({ lecturas: lecturas(t, viejo), estadoPrev: prev, ahoraMs: t, deps })).estadoSiSale;
  assert.equal(act.llamadas.filter((l) => l[0] === 'relanzar').length, 2);
  return { prev, viejo };
}

test('caché borrada con un incidente abierto: la memoria de R2 lo tiene → ni mail repetido ni arreglos de más', async () => {
  const { prev, viejo } = await incidenteAvisadoConTope();
  const alm = almacenFalso(), dir = fs.mkdtempSync(path.join(TMP, 'cache-'));
  await guardarMemoria({ almacen: alm, dir, clave: K }, prev, AHORA + 3 * H);
  fs.rmSync(dir, { recursive: true, force: true });                     // se perdió la caché de Actions
  const t = AHORA + 6 * H;
  const { memoria } = await cargarMemoria({ almacen: alm, dir, clave: K, ahoraMs: t });
  assert.equal(memoria.origen, 'r2');
  const act = actionsFalso({ corridas: { 'colector.yml': [terminada(t, { conclusion: 'failure' })] } });
  const v = await evaluarAhora({ lecturas: lecturas(t, viejo), estadoPrev: memoria.estado, memoria, ahoraMs: t,
    deps: { sondear: sondasFalsas({ radar: { estado: 'ok', ultimoMs: t - 10 * MIN } }), actions: act, almacen: almacenFalso(), repoVisible: async () => true } });
  assert.deepEqual(v.mails, [], 'no repite el aviso');
  assert.equal(act.llamadas.filter((l) => l[0] === 'relanzar' || l[0] === 'cancelar').length, 0, 'el tope de intentos sobrevive');
});

test('memoria: se usa la copia MÁS NUEVA (si R2 no se pudo escribir, la caché la cubre)', async () => {
  const alm = almacenFalso(), dir = fs.mkdtempSync(path.join(TMP, 'nueva-'));
  await guardarMemoria({ almacen: alm, dir, clave: K }, { v: 2, incidentes: { viejo: {} } }, AHORA);
  await guardarMemoria({ dir, clave: K }, { v: 2, incidentes: { nuevo: {} } }, AHORA + MIN);
  const m = await leerMemoria({ almacen: alm, dir, clave: K });
  assert.equal(m.origen, 'cache');
  assert.deepEqual(Object.keys(m.estado.incidentes), ['nuevo']);
});

test('R2 y caché perdidos: UN aviso «estado perdido, reconstruyo», sigue vigilando, y no repite el resumen ya mandado', async () => {
  const alm = almacenFalso({ [claveResumen('2026-12-22')]: '{"enviado":"x"}' }), dir = fs.mkdtempSync(path.join(TMP, 'perdido-'));
  const { memoria, resumenYaSalio } = await cargarMemoria({ almacen: alm, dir, clave: K, ahoraMs: AHORA_RESUMEN });
  assert.equal(memoria.origen, 'perdido');
  assert.equal(resumenYaSalio, true);
  const v1 = await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN), estadoPrev: memoria.estado, memoria, resumenYaSalio, ahoraMs: AHORA_RESUMEN, deps: {} });
  assert.deepEqual(tipos(v1), ['inmediato'], 'sin el resumen repetido');
  assert.match(v1.mails[0].cuerpo, /ESTADO PERDIDO, RECONSTRUYO/);
  await guardarMemoria({ almacen: alm, dir, clave: K }, v1.estadoSiNoSale, AHORA_RESUMEN);
  await ejecutarMandar(v1, { enviar: async () => ({}), cfg: {}, dirEstado: dir, almacen: alm, claveCache: K });
  const t2 = AHORA_RESUMEN + 30 * MIN;
  const c2 = await cargarMemoria({ almacen: alm, dir, clave: K, ahoraMs: t2 });
  assert.equal(c2.memoria.origen, 'r2');
  const v2 = await evaluarAhora({ lecturas: lecturas(t2), estadoPrev: c2.memoria.estado, memoria: c2.memoria, resumenYaSalio: c2.resumenYaSalio, ahoraMs: t2, deps: {} });
  assert.deepEqual(v2.mails, [], 'el aviso de memoria es único');
});

test('R2 ilegible y sin caché: avisa, pero no arregla nada (no se sabe cuántos intentos van)', async () => {
  const roto = { leer: async () => { throw new Error('R2 leer: HTTP 500'); }, escribir: async () => { throw new Error('x'); } };
  const { memoria } = await cargarMemoria({ almacen: roto, dir: path.join(TMP, 'no-existe-' + Date.now()), ahoraMs: AHORA });
  assert.equal(memoria.origen, 'ilegible');
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [terminada(AHORA, { conclusion: 'failure' })] } });
  const v = await evaluarAhora({ lecturas: lecturas(AHORA, { mendoza: { ultimoDato: AHORA - 3 * H } }), estadoPrev: null, memoria, ahoraMs: AHORA,
    deps: { sondear: sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA - 10 * MIN } }), actions: act, almacen: almacenFalso() } });
  assert.equal(act.llamadas.filter((l) => l[0] === 'relanzar').length, 0);
  assert.deepEqual(tipos(v), ['inmediato']);
  assert.match(v.mails[0].cuerpo, /ESTADO PERDIDO/);
  assert.match(v.mails[0].cuerpo, /No arreglé nada/);
});

// ── revisión n3 v2, bloqueante 1: la caché de Actions (repo PÚBLICO) no lleva nada legible
test('caché: el archivo que va a la caché no tiene ningún id de estación ni de red (va cifrado); sin la clave no se lee', async () => {
  const l = lecturas(AHORA, { mendoza: { ultimoDato: AHORA - 3 * H } }); l.estaciones.porRed.ina.estaciones = [{ id: '4567', dias: 30, ultimo: AHORA - 3 * H }];
  const v = await correr({ lecturas: l, deps: { sondear: sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA - 3.2 * H } }) }, claves: { ina: ['4567'] } });
  assert.ok(v.estadoSiNoSale.incidentes['estacion:ina:4567'] && v.estadoSiNoSale.incidentes['fuente:mendoza'], 'el estado SÍ lleva los ids');
  const alm = almacenFalso(), dir = fs.mkdtempSync(path.join(TMP, 'cifra-'));
  assert.equal((await guardarMemoria({ almacen: alm, dir, clave: K }, v.estadoSiNoSale, AHORA)).cache, 'ok');
  assert.deepEqual(fs.readdirSync(dir), [ARCHIVO_CACHE], 'en la carpeta de la caché hay sólo el archivo cifrado');
  const crudo = fs.readFileSync(path.join(dir, ARCHIVO_CACHE), 'utf8');
  // (frases largas y sin pasar a minúsculas: el base64 al azar no las arma por casualidad)
  for (const x of ['4567', 'estacion:ina', 'fuente:mendoza', 'Mendoza', '"incidentes"', '"pendientes"']) assert.ok(!crudo.includes(x), `la caché no lleva «${x}»`);
  assert.ok(String(await alm.leer(CLAVE_R2)).includes('4567'), 'R2 (privado) sí lleva el estado entero');
  assert.deepEqual(Object.keys(leerCache(dir, K).incidentes).sort(), Object.keys(v.estadoSiNoSale.incidentes).sort(), 'con la clave se recupera entero');
  assert.equal(leerCache(dir, claveDeCache('otra-clave')), null, 'con otra clave no se lee');
  assert.equal(leerCache(dir, null), null, 'sin clave no se lee');
  // sin clave no se escribe NADA en la caché (nunca en claro)
  const dir2 = fs.mkdtempSync(path.join(TMP, 'sinclave-'));
  assert.equal((await guardarMemoria({ dir: dir2 }, v.estadoSiNoSale, AHORA)).cache, 'sin-clave');
  assert.deepEqual(fs.readdirSync(dir2), []);
});

test('caché: una copia en claro o tocada (p. ej. plantada) no se lee: cuenta como «no hay caché»', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'plantada-'));
  fs.writeFileSync(path.join(dir, ARCHIVO_CACHE), JSON.stringify({ v: 2, incidentes: { x: {} }, guardado: new Date(AHORA).toISOString() }));
  assert.equal(leerCache(dir, K), null);
  await guardarMemoria({ dir, clave: K }, { v: 2, incidentes: { y: {} } }, AHORA);
  const o = JSON.parse(fs.readFileSync(path.join(dir, ARCHIVO_CACHE), 'utf8'));
  const d = Buffer.from(o.d, 'base64'); d[0] ^= 1; o.d = d.toString('base64');
  fs.writeFileSync(path.join(dir, ARCHIVO_CACHE), JSON.stringify(o));
  assert.equal(leerCache(dir, K), null, 'GCM: lo tocado no se acepta');
});

// ── la cadena cada media hora: freno tras FRENO_CADENA corridas seguidas con error
test('cadena: cuenta las corridas seguidas en rojo (4 → toca frenar); una verde corta la racha', () => {
  assert.deepEqual(decidirCadena({ previas: ['failure', 'failure'], actualFallo: false }), { frena: false, seguidas: 0 });
  assert.equal(decidirCadena({ previas: ['failure', 'failure'], actualFallo: true }).frena, false);
  assert.deepEqual(decidirCadena({ previas: ['failure', 'timed_out', 'failure', 'success'], actualFallo: true }), { frena: true, seguidas: 4 });
  assert.deepEqual(decidirCadena({ previas: ['failure', 'failure', 'failure', 'failure'], actualFallo: true }), { frena: true, seguidas: 5 });
  assert.equal(decidirCadena({ previas: ['failure', 'success', 'failure', 'failure'], actualFallo: true }).frena, false);
});

// ── revisión n3 v2, bloqueante 2: el freno se confirma recién cuando salió el aviso de freno
test('freno: SMTP falla en la 4.ª → NO frena y reintenta; vuelve SMTP → el aviso sale UNA vez y recién ahí frena', async () => {
  const alm = almacenFalso(), dir = fs.mkdtempSync(path.join(TMP, 'freno-'));
  const mem = { almacen: alm, dir, clave: K };
  const salieron = [];
  let smtp = false;
  const enviar = async (m) => { if (!smtp) throw new Error('smtp'); salieron.push(m.asunto); };
  const rojas = (k) => Array(k).fill('failure');
  // 3.ª roja: todavía no toca
  assert.deepEqual(await ejecutarCadena({ previas: rojas(2), actualFallo: true, enviar, mem, ahoraMs: AHORA }), { relanzar: true, aviso: 'no', seguidas: 3 });
  // 4.ª roja con SMTP caído: NO frena; el aviso queda pendiente en la memoria
  const c4 = await ejecutarCadena({ previas: rojas(3), actualFallo: true, enviar, mem, ahoraMs: AHORA + 30 * MIN });
  assert.deepEqual(c4, { relanzar: true, aviso: 'fallo', seguidas: 4 });
  assert.ok((await leerMemoria(mem)).estado.freno.pendiente, 'el aviso pendiente persiste');
  // la vuelta siguiente (evaluar) no borra el pendiente
  const ev = await evaluarAhora({ lecturas: lecturas(AHORA + 60 * MIN), estadoPrev: (await leerMemoria(mem)).estado, ahoraMs: AHORA + 60 * MIN, deps: {} });
  assert.ok(ev.estadoSiNoSale.freno && ev.estadoSiNoSale.freno.pendiente, 'evaluar conserva el freno pendiente');
  await guardarMemoria(mem, ev.estadoSiNoSale, AHORA + 60 * MIN);
  // 5.ª roja, SMTP sigue caído: sigue relanzando y reintenta
  assert.equal((await ejecutarCadena({ previas: rojas(4), actualFallo: true, enviar, mem, ahoraMs: AHORA + 61 * MIN })).relanzar, true);
  assert.equal(salieron.length, 0);
  // vuelve SMTP: 6.ª roja → sale el aviso y recién ahí frena
  smtp = true;
  assert.deepEqual(await ejecutarCadena({ previas: rojas(5), actualFallo: true, enviar, mem, ahoraMs: AHORA + 90 * MIN }), { relanzar: false, aviso: 'enviado', seguidas: 6 });
  assert.equal(salieron.length, 1);
  assert.ok((await leerMemoria(mem)).estado.freno.avisado);
  // una corrida roja más (un schedule): frenada, sin repetir el aviso
  assert.deepEqual(await ejecutarCadena({ previas: rojas(6), actualFallo: true, enviar, mem, ahoraMs: AHORA + 120 * MIN }), { relanzar: false, aviso: 'ya', seguidas: 7 });
  // aunque se pierda la caché, R2 lo tiene
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal((await ejecutarCadena({ previas: rojas(7), actualFallo: true, enviar, mem, ahoraMs: AHORA + 150 * MIN })).aviso, 'ya');
  assert.equal(salieron.length, 1, 'el aviso de freno sale una sola vez');
  // una verde la reanuda y borra el freno: el próximo freno vuelve a avisar
  assert.deepEqual(await ejecutarCadena({ previas: rojas(8), actualFallo: false, enviar, mem, ahoraMs: AHORA + 180 * MIN }), { relanzar: true, aviso: 'no', seguidas: 0 });
  assert.equal((await leerMemoria(mem)).estado.freno, undefined);
  assert.equal((await ejecutarCadena({ previas: ['failure', 'failure', 'failure', 'success'], actualFallo: true, enviar, mem, ahoraMs: AHORA + 300 * MIN })).aviso, 'enviado');
  assert.equal(salieron.length, 2);
});

test('freno: sin poder leer las corridas anteriores no se frena (mejor seguir vigilando)', async () => {
  const r = await ejecutarCadena({ previas: [], actualFallo: true, enviar: async () => { throw new Error('no debería'); }, mem: { almacen: almacenFalso(), dir: null, clave: K }, ahoraMs: AHORA });
  assert.deepEqual(r, { relanzar: true, aviso: 'no', seguidas: 1 });
});

test('una red que no se pudo leer conserva su incidente (no lo da por resuelto)', async () => {
  const deps = { sondear: sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA - 4 * H } }) };
  const v1 = await correr({ lecturas: lecturas(AHORA, { mendoza: { ultimoDato: AHORA - 3 * H } }), deps });
  const l = lecturas(AHORA + 30 * MIN); l.estaciones.porRed.mendoza.datos = null;
  const v2 = await evaluarAhora({ lecturas: l, estadoPrev: v1.estadoSiSale, ahoraMs: AHORA + 30 * MIN, deps });
  assert.ok(v2.estadoSiNoSale.incidentes['fuente:mendoza']);
  assert.deepEqual(v2.mails, []);
});

test('registro_procesos: una fila robot_avisos con los eventos y el latido viejo', async () => {
  const filas = [];
  const db = { q: async (sql, p) => { filas.push(p); return []; } };
  const r = await registrar(db, { eventos: [{ clave: 'fuente:siga', evento: 'abre', causa: 'nuestra', acciones: ['relanzar'] }], publico: { abiertos: ['fuente:siga'], mails: [] }, conteos: null }, { lecturaOk: true });
  assert.deepEqual(r, { robot_avisos: 'ok', vigia_estaciones: 'ok' });
  assert.equal(filas[0][0], 'robot_avisos');
  assert.match(filas[0][2], /"causa":"nuestra"/);
});

test('el registro público no lleva ids de estación (las claves de estación van contadas)', async () => {
  const v = await correr({ lecturas: lecturas(AHORA, { ina: { ultimoDato: AHORA - 30 * MIN } }), deps: {}, claves: { ina: ['4567'] } });
  // la estación clave 4567 no está en la lista de estaciones (porEstacion null para INA en el escenario) → no se evalúa
  assert.ok(!JSON.stringify(v.publico).includes('4567'));
  const l = lecturas(AHORA); l.estaciones.porRed.ina.estaciones = [{ id: '4567', dias: 30, ultimo: AHORA - 3 * H }];
  const v2 = await correr({ lecturas: l, deps: {}, claves: { ina: ['4567'] } });
  assert.ok(v2.estadoSiNoSale.incidentes['estacion:ina:4567'], 'la estación clave de más de 2 h es incidente');
  assert.ok(!JSON.stringify(v2.publico).includes('4567'));
  assert.ok(v2.publico.abiertos.includes('estacion:ina×1'));
});

// ── piezas sueltas
test('diagnosticar: el origen sin dato nuevo gana aunque la Action haya fallado', () => {
  const d = diagnosticar(POR_ID.eeaoc, { origen: { estado: 'ok', ultimoMs: AHORA - 5 * H }, corridas: [terminada(AHORA, { conclusion: 'failure' })] }, { nuestroMs: AHORA - 5 * H, ahoraMs: AHORA });
  assert.equal(d.causa, 'origen');
  assert.deepEqual(d.acciones, []);
});

test('msDeClaveR2: la carpeta es el día argentino (00-02 UTC es el día siguiente)', () => {
  assert.equal(msDeClaveR2('estaciones-internas/siga/2026-12-22/1711.json'), Date.parse('2026-12-22T17:11:00Z'));
  assert.equal(msDeClaveR2('estaciones-internas/weatherlink/2026-12-22/0111.jsonl'), Date.parse('2026-12-23T01:11:00Z'));
  assert.equal(msDeClaveR2('estaciones-internas/siga/_cortes.json'), null);
});

test('sondas: un 403 corta sin reintentar; Mendoza se lee con el parser del parseo', async () => {
  let n = 0;
  const r403 = await sondear('mendoza', { fetchFn: async () => { n++; return { status: 403, headers: { get: () => null }, text: async () => '' }; }, dormir: async () => {} });
  assert.equal(r403.estado, 'no-contesta');
  assert.equal(r403.http, 403);
  assert.equal(n, 1);
  const cuerpo = JSON.stringify([{ estacion: '9201', Nombre: 'X', lat: '-35', lng: '-61', fechaIngles: '2026-12-22 14:30:00', tempAire: '20', humedad: '50' }]);
  const ok = await sondear('mendoza', { fetchFn: async () => ({ status: 200, headers: { get: () => 'application/json' }, text: async () => cuerpo }), dormir: async () => {} });
  assert.equal(ok.estado, 'ok');
  assert.equal(ok.ultimoMs, Date.parse('2026-12-22T17:30:00Z'));
  assert.equal((await sondear('sipan', {})).estado, 'sin-sonda');
});

test('sondas: 4 s entre pedidos (el radar prueba hasta 3 turnos y corta en el primero que está)', async () => {
  const esperas = [], urls = [];
  const p = pedidor({ fetchFn: async (u) => { urls.push(u); return { status: 200, headers: { get: () => null }, text: async () => '' }; }, dormir: async (ms) => esperas.push(ms) });
  await p.pedir('a'); await p.pedir('b');
  assert.deepEqual(esperas, [4000]);
  const r = await sondear('radar', { ahoraMs: AHORA, fetchFn: async (u, o) => { urls.push([u, o.method]); return { status: urls.length > 3 ? 200 : 404, headers: { get: () => null } }; }, dormir: async () => {} });
  assert.equal(r.estado, 'ok');
  assert.ok(urls.slice(2).every(([, m]) => m === 'HEAD'));
});

test('[n3 v3] arreglo VERIFICADO (la Action corre) que no alcanza: igual hay UN mail en la vuelta siguiente (no espera dos veces)', async () => {
  const act = actionsFalso({ corridas: { 'colector.yml': [terminada(AHORA, { conclusion: 'failure' })] }, paso: 'Colectar', persistente: true });
  const deps = { sondear: sondasFalsas({ radar: { estado: 'ok', ultimoMs: AHORA - 10 * MIN } }), actions: act, almacen: almacenFalso(), repoVisible: async () => true };
  const viejo = { radar: { lineas: ['RMA1/20261222100000'] } };
  const v1 = await correr({ lecturas: lecturas(AHORA, viejo), deps });
  assert.deepEqual(v1.mails, []);
  const t2 = AHORA + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2, viejo), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps });
  assert.deepEqual(tipos(v2), ['inmediato']);
});
