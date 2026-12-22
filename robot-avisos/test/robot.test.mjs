// HN AGRO · robot de avisos · TESTS (sin red, sin base, sin mail). node --test robot-avisos/test/robot.test.mjs
// Los controles negativos del pedido (local 2026-12-22_1313): hueco de ORIGEN → no relanza y clasifica «origen»; hueco
// NUESTRO → relanza y rellena; > 2 h → UN mail (no se repite; «resuelto» al volver); < 2 h → ningún mail; la Davis sola
// callada → sólo al resumen; el resumen diario con conteos. Y control-negativo.mjs rompe el código y exige rojo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluarAhora, ejecutarMandar, registrar } from '../robot-avisos.mjs';
import { diagnosticar, msDeClaveR2 } from '../lib/diagnostico.mjs';
import { sondear, pedidor } from '../lib/sondas.mjs';
import { POR_ID } from '../lib/fuentes.mjs';
import { AHORA, AHORA_RESUMEN, H, MIN, lecturas, actionsFalso, almacenFalso, sondasFalsas, terminada, enCurso, nombreBarrido } from './escenario.mjs';

const correr = (o) => evaluarAhora({ ahoraMs: AHORA, estadoPrev: null, ...o });
const tipos = (v) => v.mails.map((m) => m.tipo);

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
  const act = actionsFalso({ corridas: { 'estaciones-privadas.yml': [terminada(AHORA, { conclusion: 'failure' })] } });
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
  const alm = almacenFalso({ [`estaciones-internas/siga/${dia}/1711.json`]: '{}' });
  const deps = { sondear: sondasFalsas({ siga: { estado: 'ok', ultimoMs: AHORA - 15 * MIN } }), actions: act, almacen: alm };
  await correr({ lecturas: lecturas(AHORA, { siga: { ultimoDato: AHORA - 4 * H } }), deps });
  const rel = act.llamadas.filter((l) => l[0] === 'relanzar');
  assert.deepEqual(rel.map((l) => l[1]), ['estaciones-parseo.yml']);
  assert.deepEqual(rel[0][2], { modo: 'real', horas: '5' });
});

test('el freno de cortes puesto y la fuente ya contesta: lo levanta (destraba)', async () => {
  const marca = { seguidos: 3, actualizado: new Date(AHORA - 5 * H).toISOString(), frenada_desde: new Date(AHORA - 20 * H).toISOString() };
  const alm = almacenFalso({ 'estaciones-internas/mendoza/_cortes.json': JSON.stringify(marca) });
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
  assert.deepEqual(act.llamadas.filter((l) => l[0] !== 'corridas' && l[0] !== 'paso').map((l) => l.slice(0, 2)), [['cancelar', 22], ['relanzar', 'granizo-archivo.yml']]);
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
  assert.deepEqual(v3.mails, []);
  // el re-diagnóstico cada 2 h sigue, pero los arreglos tienen tope (MAX_INTENTOS) y no hay mail nuevo
  let prev = v3.estadoSiSale;
  for (const t of [AHORA + 3 * H, AHORA + 6 * H, AHORA + 9 * H]) {
    const v = await evaluarAhora({ lecturas: lecturas(t, viejo), estadoPrev: prev, ahoraMs: t, deps });
    assert.deepEqual(v.mails, []);
    prev = v.estadoSiSale;
  }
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

test('ROBOT_ORIGEN_AL_RESUMEN: un incidente de origen no manda mail (queda para el resumen)', async () => {
  const deps = { sondear: sondasFalsas({ bcp: { estado: 'no-contesta', ultimoMs: null, http: 503 } }), actions: actionsFalso(), almacen: almacenFalso() };
  const v = await correr({ lecturas: lecturas(AHORA, { bcp: { ultimoDato: AHORA - 5 * H } }), deps, origenAlResumen: true });
  assert.deepEqual(v.mails, []);
  assert.equal(v.estadoSiNoSale.incidentes['fuente:bcp'].causa, 'origen');
});

test('una red que no se pudo leer conserva su incidente (no lo da por resuelto)', async () => {
  const deps = { sondear: sondasFalsas({ mendoza: { estado: 'ok', ultimoMs: AHORA - 4 * H } }) };
  const v1 = await correr({ lecturas: lecturas(AHORA, { mendoza: { ultimoDato: AHORA - 3 * H } }), deps });
  const l = lecturas(AHORA + 30 * MIN); l.estaciones.porRed.mendoza.datos = null;
  const v2 = await evaluarAhora({ lecturas: l, estadoPrev: v1.estadoSiSale, ahoraMs: AHORA + 30 * MIN, deps });
  assert.ok(v2.estadoSiNoSale.incidentes['fuente:mendoza']);
  assert.deepEqual(v2.mails, []);
});

test('mandar: el estado con lo avisado se escribe SÓLO si salieron los mails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robot-avisos-'));
  const ev = { mails: [{ asunto: 'a', cuerpo: 'b' }], estadoSiSale: { v: 2, incidentes: { x: { avisado: 'y' } } } };
  await assert.rejects(ejecutarMandar(ev, { enviar: async () => { throw new Error('smtp'); }, cfg: {}, dirEstado: dir }));
  assert.equal(fs.existsSync(path.join(dir, 'estado.json')), false);
  const r = await ejecutarMandar(ev, { enviar: async () => ({ ok: true }), cfg: {}, dirEstado: dir });
  assert.equal(r.enviados, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'estado.json'), 'utf8')).incidentes.x.avisado, 'y');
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
