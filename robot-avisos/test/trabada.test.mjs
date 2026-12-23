// HN AGRO · robot de avisos · LA CADENA TRABADA (fix/robot-trabada, pedido de local 2026-12-22_2038). Sin red.
// El caso real del 22/12: la corrida de estaciones-privadas llevaba 4,5 h «viva» (in_progress), sin dejar la marca
// `_rondas/` desde hacía > 2 h y lejos del timeout (350 min; el tope del robot era 360). El robot NO la canceló, y un
// relanzamiento que queda en cola detrás de una corrida viva no puede contar como arreglo.
//   node --test robot-avisos/test/trabada.test.mjs
// Con el código de main (antes del arreglo) estos tests FALLAN: ver «control negativo» en el PR.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluarAhora, filtrarInmediatos } from '../robot-avisos.mjs';
import { diagnosticar, verificarArreglo, cancelarTrabada, contextoArreglos } from '../lib/diagnostico.mjs';
import { POR_ID, configTrabada, TRABADA } from '../lib/fuentes.mjs';
import { H, MIN, lecturas, actionsFalso, almacenFalso, sondasFalsas, marcaRonda, latidoDe } from './escenario.mjs';
import { latidor } from '../../estaciones-privadas/latido.mjs';

const T0 = Date.parse('2026-12-22T23:30:00Z');                 // 20:30 ART, la vuelta del caso
const RUN = 51143393545;                                         // la corrida colgada (arrancó 19:01:32Z)
const WF = 'estaciones-privadas.yml';
const REDES7 = ['siga', 'ina', 'sanluis', 'eeaoc', 'bcp', 'entrerios', 'mendoza'];
const colgada = () => ({ id: RUN, intento: 1, status: 'in_progress', conclusion: null, event: 'workflow_dispatch', creada: Date.parse('2026-12-22T19:01:32Z'), actualizada: T0 });
const enHueco = (t, ult = Date.parse('2026-12-22T21:11:00Z')) => lecturas(t, Object.fromEntries(REDES7.map((r) => [r, { ultimoDato: ult }])));
const ultimaMarca = Date.parse('2026-12-22T21:11:00Z');         // > 2 h antes de T0
const sanas = sondasFalsas();                                     // sin sonda: se mira sólo lo nuestro
const llam = (act, ...tipos) => act.llamadas.filter((l) => tipos.includes(l[0]));
const inc = (v, red = 'siga') => v.estadoSiNoSale.incidentes['fuente:' + red];

test('EL CASO del 22/12: viva 4,5 h y sin marca hace > 2 h → la CANCELA (por id, una vez) y recién después relanza', async () => {
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const alm = almacenFalso(marcaRonda(ultimaMarca));
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: alm } });
  const orden = llam(act, 'cancelar', 'forzar', 'relanzar').map((l) => l.slice(0, 2));
  assert.deepEqual(orden, [['cancelar', RUN], ['relanzar', WF]], 'una sola cancelación (las 7 redes comparten la corrida) y el relanzamiento DESPUÉS');
  assert.equal(act.runs[WF].find((c) => c.id === RUN).status, 'completed');
  const nueva = act.runs[WF].find((c) => c.id !== RUN);
  assert.equal(nueva.status, 'in_progress', 'la nueva arrancó: no quedó en cola detrás de la colgada');
  const i = inc(v);
  assert.ok(i.hallazgos.some((h) => /TRABADA: viva hace 268 min, pero sin marca de ronda desde hace 139 min/.test(h)), i.hallazgos.join(' | '));
  assert.ok(i.verificar && i.verificar.trabada === RUN, 'queda para verificar en la vuelta siguiente');
  assert.deepEqual(v.mails, [], 'arregló: espera una vuelta');
  // vuelta siguiente: la nueva corre y la ronda dejó marca → verificado; el dato todavía no llegó (ronda + parseo) → UNA espera más
  const t2 = T0 + 30 * MIN;
  for (const [k, c] of Object.entries({ ...marcaRonda(T0 + MIN, nueva.id), ...latidoDe(T0 + 25 * MIN, nueva.id) })) await alm.escribir(k, c);
  const v2 = await evaluarAhora({ lecturas: enHueco(t2), estadoPrev: v.estadoSiSale, ahoraMs: t2, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.equal(inc(v2).verificado, true);
  assert.ok(inc(v2).hallazgos[0].startsWith('Verifiqué el relanzamiento'));
  assert.deepEqual(v2.mails, []);
  assert.equal(llam(act, 'cancelar', 'forzar').length, 1, 'la nueva, que deja marca, no se cancela');
  // vuelve el dato: cerrado como arreglado solo, sin mail
  const t3 = T0 + 60 * MIN;
  const v3 = await evaluarAhora({ lecturas: lecturas(t3), estadoPrev: v2.estadoSiSale, ahoraMs: t3, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.deepEqual(v3.mails, []);
  assert.equal(v3.estadoSiNoSale.historial.find((h) => h.clave === 'fuente:siga').arreglado, true);
  // el registro público no lleva el id de la corrida
  assert.ok(!JSON.stringify(v.publico).includes(String(RUN)));
});

test('runner colgado: el cancel común no la suelta → force-cancel a los N min; si tampoco, NO relanza y avisa URGENTE ya', async () => {
  // (a) force-cancel la suelta
  const a = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, cancela: 'forzada', ahora: T0 });
  let dormidas = 0; a.dormir = async () => { dormidas++; };
  await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: a, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.deepEqual(llam(a, 'cancelar', 'forzar', 'relanzar').map((l) => l[0]), ['cancelar', 'forzar', 'relanzar']);
  assert.ok(dormidas >= Math.ceil(TRABADA.esperaMin * 60 / 15), 'espera los N min antes del force-cancel');
  // (b) nada la suelta
  const b = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, cancela: 'no', ahora: T0 });
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: b, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.equal(llam(b, 'relanzar').length, 0, 'no relanza: quedaría en cola detrás de la colgada');
  assert.equal(v.mails.length, 1, 'aviso en la MISMA vuelta');
  assert.match(v.mails[0].asunto, /URGENTE/);
  assert.match(v.mails[0].cuerpo, /no pude cancelar la corrida trabada .*ni con force-cancel/);
});

test('el relanzamiento queda EN COLA (queued): no cuenta como arreglo; la vuelta siguiente lo verifica y ESCALA', async () => {
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, nuevaEnCola: true, ahora: T0 });
  const alm = almacenFalso(marcaRonda(ultimaMarca));
  const deps = { sondear: sanas, actions: act, almacen: alm };
  const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps });
  assert.deepEqual(llam(act, 'cancelar', 'relanzar').map((l) => l[0]), ['cancelar', 'relanzar']);
  const rel = inc(v1).acciones.find((a) => a.tipo === 'relanzar');
  assert.equal(rel.encolada, true, 'quedó en cola');
  assert.ok(inc(v1).verificar, 'el incidente sigue abierto y espera verificación');
  const t2 = T0 + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: enHueco(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps });
  assert.equal(v2.mails.length, 1);
  assert.match(v2.mails[0].asunto, /URGENTE/);
  assert.match(v2.mails[0].cuerpo, /sigue EN COLA/);
  assert.equal(inc(v2).verificado, false);
  // aunque después vuelva el dato (p. ej. alguien la destrabó a mano), NO queda como «arreglado solo»
  const t3 = T0 + 60 * MIN;
  const v3 = await evaluarAhora({ lecturas: lecturas(t3), estadoPrev: v2.estadoSiSale, ahoraMs: t3, deps });
  assert.equal(v3.estadoSiNoSale.historial.find((h) => h.clave === 'fuente:siga').arreglado, false);
});

test('el relanzamiento en cola detrás de la VIVA (la colgada no soltó): verificar lo da por NO arreglado', () => {
  const r = verificarArreglo({ workflow: WF, intento: 1, desde: new Date(T0).toISOString(), trabada: RUN, marca: true },
    { corridas: [{ id: 9, intento: 1, status: 'queued', creada: T0 }, colgada()], ultimaRondaMs: ultimaMarca }, { ahoraMs: T0 + 30 * MIN });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /SIGUE VIVA/);
  const r2 = verificarArreglo({ workflow: WF, intento: 1, desde: new Date(T0).toISOString(), trabada: RUN, marca: true },
    { corridas: [{ id: 9, intento: 1, status: 'in_progress', creada: T0 }, { ...colgada(), status: 'completed', conclusion: 'cancelled' }], ultimaRondaMs: ultimaMarca, marcaRun: String(RUN), marcaIntento: '1', latidoMs: null }, { ahoraMs: T0 + 30 * MIN });
  assert.equal(r2.ok, false, 'corre pero no dio señal de vida');
  assert.match(r2.motivo, /no dio señal de vida/);
  const r3 = verificarArreglo({ workflow: WF, intento: 1, desde: new Date(T0).toISOString(), trabada: RUN, marca: true },
    { corridas: [{ id: 9, intento: 1, status: 'in_progress', creada: T0 }], ultimaRondaMs: ultimaMarca, latidoMs: T0 + 25 * MIN, latidoRun: '9', latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN });
  assert.equal(r3.ok, true, 'con latido fresco, aunque la marca de la hora sea vieja');
});

test('una cadena viva que SÍ deja marcas NO se cancela (aunque lleve 4,5 h y haya hueco)', async () => {
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: almacenFalso(marcaRonda(T0 - 19 * MIN)) } });
  assert.equal(llam(act, 'cancelar', 'forzar').length, 0);
  assert.equal(act.runs[WF][0].status, 'in_progress');
  // con latido: justo en el umbral (70 min) no; a los 71, sí
  const d = diagnosticar(POR_ID.siga, { corridas: [colgada()], ultimaRondaMs: T0 - 3 * H, latidoMs: T0 - 70 * MIN, latidoRun: String(RUN), latidoIntento: '1', origen: null }, { nuestroMs: T0 - 3 * H, ahoraMs: T0 });
  assert.ok(!d.acciones.some((a) => a.tipo === 'cancelar'));
  const d2 = diagnosticar(POR_ID.siga, { corridas: [colgada()], ultimaRondaMs: T0 - 3 * H, latidoMs: T0 - 71 * MIN, latidoRun: String(RUN), latidoIntento: '1', origen: null }, { nuestroMs: T0 - 3 * H, ahoraMs: T0 });
  assert.ok(d2.acciones.some((a) => a.tipo === 'cancelar' && a.run === RUN));
  // sin latido (la ronda vieja): la marca, con 135 min (contempla la hora salteada)
  const d3 = diagnosticar(POR_ID.siga, { corridas: [colgada()], ultimaRondaMs: T0 - 135 * MIN, latidoMs: null, origen: null }, { nuestroMs: T0 - 3 * H, ahoraMs: T0 });
  assert.ok(!d3.acciones.some((a) => a.tipo === 'cancelar'));
});

test('sin poder leer las marcas (R2 caído) no se corta por las marcas; una recién arrancada tampoco', async () => {
  const roto = { ...almacenFalso(), listar: async () => { throw new Error('r2'); } };
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: roto } });
  assert.equal(llam(act, 'cancelar', 'forzar').length, 0);
  const recien = { ...colgada(), creada: T0 - 30 * MIN };
  const d = diagnosticar(POR_ID.siga, { corridas: [recien], ultimaRondaMs: ultimaMarca, latidoMs: T0 - 100 * MIN, origen: null }, { nuestroMs: T0 - 3 * H, ahoraMs: T0 });
  assert.ok(!d.acciones.some((a) => a.tipo === 'cancelar'), 'viva hace 30 min: todavía no le tocó dejar marca');
});

test('seguro: sólo ESA corrida y de ESE workflow; con el freno de K por día no cancela y avisa URGENTE', async () => {
  // otra corrida de otro workflow en el mismo id: no se toca
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  act.runs[WF][0].workflow = 'robot-avisos.yml';
  const ctx = contextoArreglos({ ahoraMs: T0, dormir: async () => {} });
  assert.deepEqual(await cancelarTrabada(act, RUN, WF, ctx, T0), { ok: false, error: 'otro-workflow' });
  assert.equal(llam(act, 'cancelar', 'forzar').length, 0);
  // el freno: 3 en las últimas 24 h → no cancela; una de hace 25 h no cuenta
  const prev = { v: 2, incidentes: {}, historial: [], resumenes: {}, cancelaciones: { [WF]: [T0 - 25 * H, T0 - 5 * H, T0 - 3 * H, T0 - H].map((t) => new Date(t).toISOString()) } };
  const b = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: prev, ahoraMs: T0, deps: { sondear: sanas, actions: b, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.equal(llam(b, 'cancelar', 'forzar', 'relanzar').length, 0);
  assert.match(v.mails[0].asunto, /URGENTE/);
  assert.match(v.mails[0].cuerpo, /freno: ya cancelé 3/);
  assert.equal(v.estadoSiNoSale.cancelaciones[WF].length, 3, 'la de hace 25 h se descarta');
  // con 2 en 24 h, sí cancela y lo anota
  const prev2 = { ...prev, cancelaciones: { [WF]: [T0 - 5 * H, T0 - 3 * H].map((t) => new Date(t).toISOString()) } };
  const c = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const v2 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: prev2, ahoraMs: T0, deps: { sondear: sanas, actions: c, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.equal(llam(c, 'cancelar').length, 1);
  assert.equal(v2.estadoSiNoSale.cancelaciones[WF].length, 3);
});

test('si ya hay otra corrida en cola (el cron, o el «Relanzar la cadena» de la cancelada), no se manda otra: se sigue ésa', async () => {
  const pend = { id: 51146209062, status: 'pending', conclusion: null, event: 'schedule', creada: Date.parse('2026-12-22T19:14:22Z'), actualizada: T0 };
  const act = actionsFalso({ corridas: { [WF]: [pend, colgada()] }, persistente: true, ahora: T0 });
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.deepEqual(llam(act, 'cancelar', 'relanzar').map((l) => l[0]), ['cancelar']);
  assert.equal(act.runs[WF].find((c) => c.id === pend.id).status, 'in_progress', 'la que estaba en cola arrancó');
  const rel = inc(v).acciones.find((a) => a.tipo === 'relanzar');
  assert.equal(rel.mandada, false);
  assert.equal(rel.encolada, false);
});

test('configTrabada: las variables del repo, con defaults y un piso de 65 min', () => {
  assert.deepEqual(configTrabada({}), { trabadaMin: 70, trabadaMarcaMin: 135, esperaMin: 3, maxDia: 3 });
  assert.deepEqual(configTrabada({ ROBOT_TRABADA_MIN: '90', ROBOT_TRABADA_MARCA_MIN: '150', ROBOT_CANCEL_ESPERA_MIN: '5', ROBOT_CANCEL_MAX_DIA: '2' }), { trabadaMin: 90, trabadaMarcaMin: 150, esperaMin: 5, maxDia: 2 });
  assert.equal(configTrabada({ ROBOT_TRABADA_MARCA_MIN: '70' }).trabadaMarcaMin, 125, 'la marca sola nunca con menos de 2 rondas');
  assert.equal(configTrabada({ ROBOT_TRABADA_MIN: '20' }).trabadaMin, 65);
  assert.equal(configTrabada({ ROBOT_TRABADA_MIN: 'x' }).trabadaMin, 70);
});

test('pasado el tope (camino viejo): si la cancelada no suelta, el relanzamiento en cola NO se da por arreglado (main: esperaba en silencio)', async () => {
  const vieja = { ...colgada(), creada: T0 - 400 * MIN };          // más que topeMin (360)
  const act = actionsFalso({ corridas: { [WF]: [vieja] }, persistente: true, cancela: 'no', ahora: T0 });
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.equal(llam(act, 'relanzar').length, 0, 'no deja un relanzamiento en cola detrás de la viva');
  assert.equal(inc(v).esperando, false, 'no espera en silencio: no hubo arreglo');
  assert.equal(v.mails.length, 1);
  assert.match(v.mails[0].asunto, /URGENTE/);
});

test('EL CASO tal cual: relanzamiento en cola y alguien la destraba a mano antes de verificar → NO es «arreglado solo»', async () => {
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, nuevaEnCola: true, ahora: T0 });
  const deps = { sondear: sanas, actions: act, almacen: almacenFalso(marcaRonda(ultimaMarca)) };
  const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps });
  assert.equal(inc(v1).acciones.find((a) => a.tipo === 'relanzar').encolada, true);
  const t2 = T0 + 30 * MIN;                                       // local la canceló a mano: el dato volvió
  const v2 = await evaluarAhora({ lecturas: lecturas(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps });
  const h = v2.estadoSiNoSale.historial.find((x) => x.clave === 'fuente:siga');
  assert.equal(h.arreglado, false, 'un relanzamiento en cola no es un arreglo');
});

test('lo URGENTE no espera aunque otra acción de la vuelta haya salido bien (p. ej. el parseo)', async () => {
  const prev = { v: 2, incidentes: {}, historial: [], resumenes: {}, cancelaciones: { [WF]: [T0 - 5 * H, T0 - 3 * H, T0 - H].map((t) => new Date(t).toISOString()) } };
  const dia = new Date(T0 - 3 * H).toISOString().slice(0, 10);
  const alm = almacenFalso({ ...marcaRonda(ultimaMarca), [`estaciones-internas/siga/${dia}/2311.json`]: '{}' });   // R2 al día → parseo
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: prev, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.ok(inc(v).acciones.some((a) => a.tipo === 'parseo' && a.ok), 'el parseo salió');
  assert.equal(inc(v).esperando, false);
  assert.ok(v.mails.length && /URGENTE/.test(v.mails[0].asunto));
});

// ── [fix/robot-trabada, v2] EL 22/12 REAL: la cadena NO estaba colgada. Rondas de 43-50 min; tras una de 50, el lazo se
// saltea la hora siguiente: marcas a las 19:01, 20:11, 21:11 y la próxima recién a las 23:11 (sin la de 22Z).
const latido = (ms, run = RUN) => latidoDe(ms, run);   // [n3 · 2] de la corrida viva, salvo que se diga otra
const marcas2212 = (hasta) => Object.assign({}, ...['2026-12-22T19:01:32Z', '2026-12-22T20:11:00Z', '2026-12-22T21:11:00Z', '2026-12-22T23:11:00Z']
  .map(Date.parse).filter((t) => t <= hasta).map(marcaRonda));
const sanaDesde = Date.parse('2026-12-22T19:01:32Z');
const enHuecoViejo = (t) => enHueco(t, Date.parse('2026-12-22T20:11:00Z'));

test('el 22/12 REAL: cadena SANA que se saltea la hora 22Z (rondas de 50 min) → NO se cancela, con o sin latido', async () => {
  for (const t of ['2026-12-22T22:26:00Z', '2026-12-22T22:56:00Z', '2026-12-22T23:26:00Z'].map(Date.parse)) {
    // la ronda de hoy (sin latido): sólo marcas, umbral largo
    const a = actionsFalso({ corridas: { [WF]: [{ ...colgada(), creada: sanaDesde }] }, persistente: true, ahora: t });
    const va = await evaluarAhora({ lecturas: enHuecoViejo(t), estadoPrev: null, ahoraMs: t, deps: { sondear: sanas, actions: a, almacen: almacenFalso(marcas2212(t)) } });
    assert.ok(inc(va), 'hay incidente: el robot la diagnostica');
    assert.ok(llam(a, 'corridas').length, 'y mira las corridas');
    assert.equal(llam(a, 'cancelar', 'forzar').length, 0, 'sin latido, ' + new Date(t).toISOString());
    // con el latido de la ronda nueva: las heladas laten cada 10 min entre rondas
    const b = actionsFalso({ corridas: { [WF]: [{ ...colgada(), creada: sanaDesde }] }, persistente: true, ahora: t });
    await evaluarAhora({ lecturas: enHuecoViejo(t), estadoPrev: null, ahoraMs: t, deps: { sondear: sanas, actions: b, almacen: almacenFalso({ ...marcas2212(t), ...latido(t - 5 * MIN) }) } });
    assert.equal(llam(b, 'cancelar', 'forzar').length, 0, 'con latido, ' + new Date(t).toISOString());
  }
});

test('con latido fresco no se corta aunque la marca de la hora tenga más de 135 min', async () => {
  const a = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: a, almacen: almacenFalso({ ...marcaRonda(T0 - 140 * MIN), ...latido(T0 - 4 * MIN) }) } });
  assert.equal(llam(a, 'cancelar', 'forzar').length, 0);
});

test('la trabada de VERDAD (sin progreso: latido de hace 80 min) se sigue cancelando', async () => {
  const a = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: a, almacen: almacenFalso({ ...marcaRonda(T0 - 120 * MIN), ...latido(T0 - 80 * MIN) }) } });
  assert.deepEqual(llam(a, 'cancelar', 'relanzar').map((l) => l[0]), ['cancelar', 'relanzar']);
  assert.ok(inc(v).hallazgos.some((h) => /sin latido desde hace 80 min \(umbral 70\)/.test(h)), inc(v).hallazgos.join(' | '));
});

// ── [n3 de Codex sobre c218df7]
test('n3 · 2: un latido RESIDUAL de otra corrida no activa los 70 min: la vieja sin latido, en el salto sano del 22/12, NO se corta', async () => {
  const t = Date.parse('2026-12-22T22:56:00Z');                      // marca de 21:11: 105 min (salto sano de la hora 22Z)
  const a = actionsFalso({ corridas: { [WF]: [{ ...colgada(), creada: sanaDesde }] }, persistente: true, ahora: t });
  const alm = almacenFalso({ ...marcas2212(t), ...latido(Date.parse('2026-12-22T18:40:00Z'), 51088257611) });   // de la corrida anterior
  const v = await evaluarAhora({ lecturas: enHuecoViejo(t), estadoPrev: null, ahoraMs: t, deps: { sondear: sanas, actions: a, almacen: alm } });
  assert.ok(inc(v), 'hay incidente');
  assert.equal(llam(a, 'cancelar', 'forzar').length, 0);
  // y con el intento distinto de la MISMA corrida (re-run), tampoco cuenta como suyo
  const d = diagnosticar(POR_ID.siga, { corridas: [{ ...colgada(), intento: 2 }], ultimaRondaMs: t - 105 * MIN, latidoMs: t - 80 * MIN, latidoRun: String(RUN), latidoIntento: '1', origen: null }, { nuestroMs: t - 3 * H, ahoraMs: t });
  assert.ok(!d.acciones.some((x) => x.tipo === 'cancelar'));
});

test('n3 · 1: R2 ilegible al verificar → INDETERMINADO (ni ok ni verificado), se reintenta y a la 3.ª vuelta avisa', async () => {
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const alm = almacenFalso(marcaRonda(ultimaMarca));
  const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.ok(inc(v1).verificar);
  const roto = { ...alm, listar: async () => { throw new Error('r2'); }, leer: async () => { throw new Error('r2'); } };
  let prev = v1.estadoSiSale;
  for (const [k, t] of [[1, T0 + 30 * MIN], [2, T0 + 60 * MIN]]) {
    const v = await evaluarAhora({ lecturas: enHueco(t), estadoPrev: prev, ahoraMs: t, deps: { sondear: sanas, actions: act, almacen: roto } });
    assert.notEqual(inc(v).verificado, true, 'nunca verificado sin leer la señal');
    assert.ok(inc(v).verificar, 'sigue pendiente');
    assert.equal(inc(v).esperando, true, 'se reintenta la vuelta siguiente');
    assert.equal(inc(v).indeterminadas, k);
    assert.deepEqual(v.mails, []);
    prev = v.estadoSiSale;
  }
  const t3 = T0 + 90 * MIN;
  const v3 = await evaluarAhora({ lecturas: enHueco(t3), estadoPrev: prev, ahoraMs: t3, deps: { sondear: sanas, actions: act, almacen: roto } });
  assert.equal(v3.mails.length, 1);
  assert.match(v3.mails[0].cuerpo, /no pude verificar el relanzamiento en 3 vueltas/);
  // y si vuelve el dato con la verificación indeterminada, NO es «arreglado solo»
  const v4 = await evaluarAhora({ lecturas: lecturas(T0 + 30 * MIN), estadoPrev: v1.estadoSiSale, ahoraMs: T0 + 30 * MIN, deps: { sondear: sanas, actions: act, almacen: roto } });
  assert.equal(v4.estadoSiNoSale.historial.find((h) => h.clave === 'fuente:siga').arreglado, false);
});

test('n3 · 3: la señal tiene que ser POSTERIOR al relanzamiento y DE LA CORRIDA NUEVA; la marca de la cancelada no acredita', () => {
  const v = { workflow: WF, intento: 1, desde: new Date(T0).toISOString(), run: 9, trabada: RUN, marca: true };
  const cs = [{ id: 9, intento: 1, status: 'in_progress', creada: T0 }, { ...colgada(), status: 'completed', conclusion: 'cancelled' }];
  // marca fresca (20 min) pero de la corrida cancelada, y previa al relanzamiento
  assert.equal(verificarArreglo(v, { corridas: cs, ultimaRondaMs: T0 - 20 * MIN, marcaRun: String(RUN), marcaIntento: '1', latidoMs: T0 - 15 * MIN, latidoRun: String(RUN), latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN }).ok, false);
  // latido de la nueva pero de ANTES del relanzamiento: tampoco
  assert.equal(verificarArreglo(v, { corridas: cs, ultimaRondaMs: T0 - 20 * MIN, marcaRun: String(RUN), marcaIntento: '1', latidoMs: T0 - 10 * MIN, latidoRun: '9', latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN }).ok, false);
  // señal POSTERIOR al relanzamiento pero de OTRA corrida (la cancelada, que late al morir, o una ajena): no acredita
  assert.equal(verificarArreglo(v, { corridas: cs, ultimaRondaMs: T0 - 20 * MIN, marcaRun: String(RUN), marcaIntento: '1', latidoMs: T0 + 5 * MIN, latidoRun: String(RUN), latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN }).ok, false);
  assert.equal(verificarArreglo(v, { corridas: cs, ultimaRondaMs: T0 + 3 * MIN, marcaRun: '51146209062', marcaIntento: '1', latidoMs: null }, { ahoraMs: T0 + 30 * MIN }).ok, false);
  // marca de la nueva después del relanzamiento: sí
  assert.equal(verificarArreglo(v, { corridas: cs, ultimaRondaMs: T0 + 2 * MIN, marcaRun: '9', marcaIntento: '1', latidoMs: null }, { ahoraMs: T0 + 30 * MIN }).ok, true);
});

test('n3 · 3: un relanzamiento visto corriendo NO es arreglo por sí solo: si el dato vuelve sin señal de la nueva, no es «arreglado solo»', async () => {
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const alm = almacenFalso(marcaRonda(ultimaMarca, RUN));
  const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.equal(inc(v1).acciones.find((a) => a.tipo === 'relanzar').encolada, false, 'la nueva arrancó');
  const t2 = T0 + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.equal(v2.estadoSiNoSale.historial.find((h) => h.clave === 'fuente:siga').arreglado, false);
});

test('n3 · 4: una escritura del latido que no termina nunca no frena la ronda (tope de tiempo)', async () => {
  const latir = latidor(() => new Promise(() => {}), { topeMs: 30 });
  const t0 = Date.now();
  assert.equal(await latir('empieza', true), false);
  assert.ok(Date.now() - t0 < 2000);
  // el latido lleva la corrida
  let cuerpo = null;
  const l2 = latidor(async (k, c) => { cuerpo = JSON.parse(c); }, { corrida: { run: '51198782917', intento: '1' } });
  await l2('helada', true);
  assert.equal(cuerpo.run, '51198782917');
  assert.equal(cuerpo.intento, '1');
});

// ── [n3 v3 de Codex sobre dc14b69]
test('n3 v3 · 1: se sigue A, A late y termina, arranca B → el latido de A NO acredita a B', () => {
  const v = { workflow: WF, intento: 1, desde: new Date(T0).toISOString(), run: 9, trabada: RUN, marca: true };
  const cs = [{ id: 10, intento: 1, status: 'in_progress', creada: T0 + 20 * MIN }, { id: 9, intento: 1, status: 'completed', conclusion: 'cancelled', creada: T0 }];
  const r = verificarArreglo(v, { corridas: cs, ultimaRondaMs: T0 + MIN, marcaRun: '9', marcaIntento: '1', latidoMs: T0 + 15 * MIN, latidoRun: '9', latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN });
  assert.equal(r.ok, false);
  // y sin id seguido: se verifica la primera nueva (B), no cualquier viva con la señal de otra
  const r2 = verificarArreglo({ ...v, run: null }, { corridas: [{ id: 10, intento: 1, status: 'in_progress', creada: T0 + 20 * MIN }], ultimaRondaMs: T0 + MIN, marcaRun: '9', marcaIntento: '1', latidoMs: T0 + 15 * MIN, latidoRun: '9', latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN });
  assert.equal(r2.ok, false);
  // sin id seguido y la única viva es ANTERIOR a la decisión: no se la toma como «la nueva»
  assert.equal(verificarArreglo({ ...v, run: null }, { corridas: [{ id: 8, intento: 1, status: 'in_progress', creada: T0 - 40 * MIN }], ultimaRondaMs: T0 + MIN, marcaRun: '8', marcaIntento: '1', latidoMs: T0 + 15 * MIN, latidoRun: '8', latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN }).ok, false);
  // la seguida (A) terminó BIEN con señal propia posterior: eso verifica A (no se mira a B)
  const r3 = verificarArreglo(v, { corridas: [{ id: 10, intento: 1, status: 'in_progress', creada: T0 + 20 * MIN }, { id: 9, intento: 1, status: 'completed', conclusion: 'success', creada: T0 }], ultimaRondaMs: T0 + MIN, marcaRun: '9', marcaIntento: '1', latidoMs: T0 + 15 * MIN, latidoRun: '9', latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN });
  assert.equal(r3.ok, true);
  assert.match(r3.motivo, /terminó bien/);
});

test('n3 v3 · 2: la señal tiene que ser ESTRICTAMENTE posterior a la decisión y del MISMO intento', () => {
  const v = { workflow: WF, intento: 1, desde: new Date(T0).toISOString(), run: 9, trabada: RUN, marca: true };
  const cs = [{ id: 9, intento: 1, status: 'in_progress', creada: T0 - 20 * MIN }];
  const h = (x) => ({ corridas: cs, ultimaRondaMs: T0 - 19 * MIN, marcaRun: '9', marcaIntento: '1', latidoMs: null, ...x });
  const ok = (x, cs0 = cs, v0 = v) => verificarArreglo(v0, { ...h(x), corridas: cs0 }, { ahoraMs: T0 + 30 * MIN }).ok;
  // la que ya estaba viva y se decidió seguir: su latido de 1 min ANTES de la decisión no la acredita, ni el de la decisión misma
  assert.equal(ok({ latidoMs: T0 - MIN, latidoRun: '9', latidoIntento: '1' }), false);
  assert.equal(ok({ latidoMs: T0, latidoRun: '9', latidoIntento: '1' }), false, 'igual a la decisión tampoco');
  // marca de la misma corrida e intento 1 min ANTES de la decisión: no
  assert.equal(ok({ ultimaRondaMs: T0 - MIN }), false);
  // señal posterior del mismo run pero de OTRO intento, o sin intento anotado: no
  assert.equal(ok({ latidoMs: T0 + 5 * MIN, latidoRun: '9', latidoIntento: '2' }), false);
  assert.equal(ok({ latidoMs: T0 + 5 * MIN, latidoRun: '9', latidoIntento: null }), false);
  // la del intento seguido, posterior: sí (por latido y por marca)
  assert.equal(ok({ latidoMs: T0 + 5 * MIN, latidoRun: '9', latidoIntento: '1' }), true);
  assert.equal(ok({ ultimaRondaMs: T0 + MIN }), true);
});

test('n3 v4 · 2: un RE-RUN (intento 2) exitoso no verifica la acción sobre el intento 1; sin intento conocido, indeterminado', () => {
  const v = { workflow: WF, intento: 1, desde: new Date(T0).toISOString(), run: 9, trabada: RUN, marca: true };
  const rerun = [{ id: 9, intento: 2, status: 'in_progress', creada: T0 - 20 * MIN }];
  const senal2 = { ultimaRondaMs: T0 + MIN, marcaRun: '9', marcaIntento: '2', latidoMs: T0 + 5 * MIN, latidoRun: '9', latidoIntento: '2' };
  assert.notEqual(verificarArreglo(v, { corridas: rerun, ...senal2 }, { ahoraMs: T0 + 30 * MIN }).ok, true);
  const corta = { workflow: 'parseo.yml', intento: 1, desde: new Date(T0).toISOString(), run: 77, trabada: null, marca: false };
  assert.notEqual(verificarArreglo(corta, { corridas: [{ id: 77, intento: 2, status: 'completed', conclusion: 'success', creada: T0 + MIN }] }, { ahoraMs: T0 + 30 * MIN }).ok, true);
  // sin intento conocido (el seguido o el visto): indeterminado
  assert.equal(verificarArreglo({ ...corta, intento: null }, { corridas: [{ id: 77, intento: 1, status: 'completed', conclusion: 'success', creada: T0 + MIN }] }, { ahoraMs: T0 + 30 * MIN }).ok, null);
  assert.equal(verificarArreglo(corta, { corridas: [{ id: 77, status: 'completed', conclusion: 'success', creada: T0 + MIN }] }, { ahoraMs: T0 + 30 * MIN }).ok, null);
  assert.equal(verificarArreglo({ ...corta, intento: null }, { corridas: [{ id: 77, intento: null, status: 'completed', conclusion: 'success', creada: T0 + MIN }] }, { ahoraMs: T0 + 30 * MIN }).ok, null, 'ninguno de los dos');
  assert.equal(verificarArreglo(corta, { corridas: [{ id: 77, intento: 1, status: 'completed', conclusion: 'success', creada: T0 + MIN }] }, { ahoraMs: T0 + 30 * MIN }).ok, true);
});

test('n3 v4 · 1: una verificación ANTERIOR no acredita un relanzamiento nuevo: si al cerrar no se puede verificar, no es «arreglado solo»', async () => {
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const alm = almacenFalso(marcaRonda(ultimaMarca, RUN));
  const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, deps: { sondear: sanas, actions: act, almacen: alm } });
  const nueva = act.runs[WF].find((c) => c.status === 'in_progress' && c.id !== RUN);
  // la nueva late: la vuelta siguiente la VERIFICA
  for (const [k, c] of Object.entries(latidoDe(T0 + 10 * MIN, nueva.id))) await alm.escribir(k, c);
  const t2 = T0 + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: enHueco(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.equal(inc(v2).verificado, true);
  // más tarde la cadena se cae y el robot relanza OTRA vez: el «verificado» anterior se borra
  nueva.status = 'completed'; nueva.conclusion = 'failure';
  const t3 = T0 + 3 * H;
  const v3 = await evaluarAhora({ lecturas: enHueco(t3), estadoPrev: v2.estadoSiSale, ahoraMs: t3, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.ok(inc(v3).verificar, 'hay un relanzamiento nuevo por verificar');
  assert.notEqual(inc(v3).verificado, true);
  // vuelve el dato con R2 ilegible: el relanzamiento nuevo no se pudo verificar → NO «arreglado solo»
  const roto = { ...alm, listar: async () => { throw new Error('r2'); }, leer: async () => { throw new Error('r2'); } };
  const t4 = t3 + 30 * MIN;
  const v4 = await evaluarAhora({ lecturas: lecturas(t4), estadoPrev: v3.estadoSiSale, ahoraMs: t4, deps: { sondear: sanas, actions: act, almacen: roto } });
  assert.equal(v4.estadoSiNoSale.historial.find((x) => x.clave === 'fuente:siga').arreglado, false);
});

test('n3 v3 · 3: una Action corta que terminó con failure NO verifica (y no cuenta como arreglo)', () => {
  const v = { workflow: 'parseo.yml', intento: 1, desde: new Date(T0).toISOString(), run: 77, trabada: null, marca: false };
  const r = verificarArreglo(v, { corridas: [{ id: 77, intento: 1, status: 'completed', conclusion: 'failure', creada: T0 + MIN }] }, { ahoraMs: T0 + 30 * MIN });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /failure/);
  assert.equal(verificarArreglo(v, { corridas: [{ id: 77, intento: 1, status: 'completed', conclusion: 'success', creada: T0 + MIN }] }, { ahoraMs: T0 + 30 * MIN }).ok, true);
  // la cadena (con marca) terminada con failure, aunque haya dejado señal propia: tampoco
  assert.equal(verificarArreglo({ ...v, workflow: WF, marca: true }, { corridas: [{ id: 77, intento: 1, status: 'completed', conclusion: 'failure', creada: T0 + MIN }], ultimaRondaMs: T0 + 2 * MIN, marcaRun: '77', marcaIntento: '1', latidoMs: T0 + 3 * MIN, latidoRun: '77', latidoIntento: '1' }, { ahoraMs: T0 + 30 * MIN }).ok, false);
});

// ── decisión del maker (22/12): sin inmediatos; lo URGENTE va al resumen de las 9
test('inmediatos APAGADOS: lo URGENTE (no se soltó la cancelación) no sale como inmediato; con ROBOT_INMEDIATOS=si, sí', async () => {
  const correrUna = async (inmediatos) => {
    const b = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, cancela: 'no', ahora: T0 });
    return evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, inmediatos, deps: { sondear: sanas, actions: b, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  };
  const apagado = await correrUna(false);
  assert.ok(inc(apagado).urgente, 'es URGENTE');
  assert.ok(apagado.estadoSiSale.urgencias.some((u) => /no pude cancelar/.test(u.motivo)), 'la cancelación fallida queda como EVENTO');
  assert.deepEqual(apagado.mails.map((m) => m.tipo), []);
  const prendido = await correrUna(true);                       // control negativo: con «si» el inmediato sale
  assert.deepEqual(prendido.mails.map((m) => m.tipo), ['inmediato']);
  assert.match(prendido.mails[0].asunto, /URGENTE/);
  // y el filtro de mandar (el de main): sin «si» saca los inmediatos, con «si» los deja; el resumen pasa siempre
  const ev = () => ({ mails: [{ tipo: 'inmediato' }, { tipo: 'resumen' }] });
  assert.deepEqual(filtrarInmediatos(ev(), {}).mails.map((m) => m.tipo), ['resumen']);
  assert.deepEqual(filtrarInmediatos(ev(), { ROBOT_INMEDIATOS: 'no' }).mails.map((m) => m.tipo), ['resumen']);
  assert.deepEqual(filtrarInmediatos(ev(), { ROBOT_INMEDIATOS: 'si' }).mails.map((m) => m.tipo), ['inmediato', 'resumen']);
});

test('inmediatos APAGADOS: el resumen de las 9 lista lo URGENTE arriba y qué hizo el robot y qué NO pudo', async () => {
  const b = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, cancela: 'no', ahora: T0 });
  const deps = { sondear: sanas, actions: b, almacen: almacenFalso(marcaRonda(ultimaMarca)) };
  const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, inmediatos: false, deps });
  const t9 = Date.parse('2026-12-23T12:10:00Z');                 // 09:10 ART
  const v2 = await evaluarAhora({ lecturas: enHueco(t9), estadoPrev: v1.estadoSiSale, ahoraMs: t9, inmediatos: false, deps });
  assert.deepEqual(v2.mails.map((m) => m.tipo), ['resumen'], 'un solo aviso: el resumen');
  const r = v2.mails[0];
  assert.match(r.asunto, /^‼ URGENTE · /);
  assert.match(r.cuerpo, /^‼ URGENTE \(\d+\):/);
  assert.match(r.cuerpo, /no pude cancelar/i);
  assert.match(r.cuerpo, /NO pudo: cancelé la vuelta trabada/);
  assert.match(r.cuerpo, /Sin mails inmediatos/);
});

// ── [n3 v5 de Codex sobre 857df60]
test('n3 v5 · 2: la cancelación exige el MISMO intento diagnosticado: un re-run sano (mismo id, otro intento) no se toca', async () => {
  const ctx = () => contextoArreglos({ ahoraMs: T0, dormir: async () => {} });
  const act = actionsFalso({ corridas: { [WF]: [{ ...colgada(), intento: 2 }] }, persistente: true, ahora: T0 });
  assert.deepEqual(await cancelarTrabada(act, RUN, WF, ctx(), T0, 1), { ok: false, error: 'otro-intento' });
  // sin intento (ni el diagnosticado ni el releído): no cancela
  assert.deepEqual(await cancelarTrabada(act, RUN, WF, ctx(), T0, null), { ok: false, error: 'sin-intento' });
  const sinIntento = actionsFalso({ corridas: { [WF]: [{ ...colgada(), intento: null }] }, persistente: true, ahora: T0 });
  sinIntento.corrida = async (id) => { const c = sinIntento.runs[WF].find((x) => x.id === id); return c && { ...c, intento: null }; };
  assert.deepEqual(await cancelarTrabada(sinIntento, RUN, WF, ctx(), T0, 1), { ok: false, error: 'sin-intento' });
  assert.equal(llam(act, 'cancelar', 'forzar').length + llam(sinIntento, 'cancelar', 'forzar').length, 0);
  // el mismo intento sí se cancela
  const igual = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  assert.equal((await cancelarTrabada(igual, RUN, WF, ctx(), T0, 1)).ok, true);
  // en la vuelta: el diagnóstico vio el intento 1, al releer ya va por el 2 → no cancela, no relanza, y es URGENTE (al resumen)
  const rr = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const orig = rr.corrida.bind(rr);
  rr.corrida = async (id) => { const c = await orig(id); return c && { ...c, intento: 2 }; };
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, inmediatos: false, deps: { sondear: sanas, actions: rr, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.equal(llam(rr, 'cancelar', 'forzar', 'relanzar').length, 0);
  assert.match(inc(v).urgente, /otro intento/);
  // el diagnosticado en el intento 3 y releído en el 3: ése sí se cancela (la acción lleva el intento que se vio)
  const i3 = actionsFalso({ corridas: { [WF]: [{ ...colgada(), intento: 3 }] }, persistente: true, ahora: T0 });
  await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, inmediatos: false, deps: { sondear: sanas, actions: i3, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.deepEqual(llam(i3, 'cancelar').map((l) => l[1]), [RUN]);
});

test('n3 v5 · 3: sin id seguido, la primera creada desde la decisión tiene que estar en el intento 1 (su re-run no la verifica)', () => {
  const v = { workflow: WF, intento: null, desde: new Date(T0).toISOString(), run: null, trabada: RUN, marca: true };
  const senal = (n) => ({ ultimaRondaMs: T0 + MIN, marcaRun: '10', marcaIntento: String(n), latidoMs: T0 + 5 * MIN, latidoRun: '10', latidoIntento: String(n) });
  assert.equal(verificarArreglo(v, { corridas: [{ id: 10, intento: 2, status: 'in_progress', creada: T0 + MIN }], ...senal(2) }, { ahoraMs: T0 + 30 * MIN }).ok, null);
  assert.equal(verificarArreglo(v, { corridas: [{ id: 10, intento: 1, status: 'in_progress', creada: T0 + MIN }], ...senal(1) }, { ahoraMs: T0 + 30 * MIN }).ok, true);
  const corta = { workflow: 'parseo.yml', intento: null, desde: new Date(T0).toISOString(), run: null, trabada: null, marca: false };
  assert.equal(verificarArreglo(corta, { corridas: [{ id: 77, intento: 2, status: 'completed', conclusion: 'success', creada: T0 + MIN }] }, { ahoraMs: T0 + 30 * MIN }).ok, null);
});

test('n3 v5 · 1: una urgencia queda como EVENTO hasta el resumen de las 9, aunque una verificación posterior la arregle', async () => {
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const alm = almacenFalso(marcaRonda(ultimaMarca, RUN));
  const deps = { sondear: sanas, actions: act, almacen: alm };
  const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, inmediatos: false, deps });
  // la vuelta siguiente: la nueva no dio señal propia → verificación FALLIDA (urgente)
  const t2 = T0 + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: enHueco(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, inmediatos: false, deps });
  assert.ok(inc(v2).urgente, 'la verificación falló');
  assert.equal(v2.estadoSiSale.urgencias.length, 1);
  // la nueva late después: la próxima verificación pasa y el urgente del incidente se borra… pero el EVENTO queda
  const nueva = act.runs[WF].find((c) => c.status === 'in_progress' && c.id !== RUN);
  for (const [k, c] of Object.entries(latidoDe(t2 + 10 * MIN, nueva.id))) await alm.escribir(k, c);
  let prev = v2.estadoSiSale;
  for (const t of [T0 + 3 * H, T0 + 3.5 * H]) {
    for (const [k, c] of Object.entries(latidoDe(t + 5 * MIN, nueva.id))) await alm.escribir(k, c);   // la nueva late (también tras el 2.º relanzamiento)
    const v = await evaluarAhora({ lecturas: enHueco(t), estadoPrev: prev, ahoraMs: t, inmediatos: false, deps }); prev = v.estadoSiSale;
  }
  assert.ok(prev.urgencias && prev.urgencias.length >= 1, 'el evento sigue');
  // el resumen de las 9 la lista y, al salir, la borra
  const t9 = Date.parse('2026-12-23T12:10:00Z');
  const v9 = await evaluarAhora({ lecturas: lecturas(t9), estadoPrev: prev, ahoraMs: t9, inmediatos: false, deps });
  const r = v9.mails.find((m) => m.tipo === 'resumen');
  assert.match(r.asunto, /^‼ URGENTE · /);
  assert.match(r.cuerpo, /no dio señal de vida propia/);
  assert.equal(v9.estadoSiSale.urgencias, undefined, 'el resumen que salió las lleva');
  assert.ok(v9.estadoSiNoSale.urgencias.length >= 1, 'si el resumen no sale, quedan');
});

test('n3 v5 · 2: el cliente de Actions trae el intento (run_attempt) en la lista y en la corrida por id (sin red)', async () => {
  const { clienteActions } = await import('../lib/actions.mjs');
  const x = { id: 5, run_attempt: 2, status: 'in_progress', conclusion: null, event: 'schedule', path: '.github/workflows/estaciones-privadas.yml@refs/heads/main', run_started_at: '2026-12-22T19:01:32Z', updated_at: '2026-12-22T23:00:00Z' };
  const fetchFn = async (url) => ({ ok: true, status: 200, json: async () => (/\/runs\/5$/.test(url) ? x : { workflow_runs: [x] }) });
  const cli = clienteActions({ token: 't', repo: 'o/r', fetchFn });
  assert.equal((await cli.corrida(5)).intento, 2);
  assert.equal((await cli.corrida(5)).workflow, 'estaciones-privadas.yml');
  assert.equal((await cli.corridas('estaciones-privadas.yml'))[0].intento, 2);
});

// ── [n3 v6 de Codex sobre f2b7085]
test('n3 v6: cancelar + relanzar + parseo ok: si el relanzamiento no se verificó, el parseo NO lo vuelve «arreglado»', async () => {
  const dia = new Date(T0 - 3 * H).toISOString().slice(0, 10);
  const alm = almacenFalso({ ...marcaRonda(ultimaMarca, RUN), [`estaciones-internas/siga/${dia}/2311.json`]: '{}' });   // R2 al día → parseo
  const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const deps = { sondear: sanas, actions: act, almacen: alm };
  const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, inmediatos: false, deps });
  const tipos = inc(v1).acciones.filter((a) => a.ok).map((a) => a.tipo);
  for (const t of ['cancelar', 'relanzar', 'parseo']) assert.ok(tipos.includes(t), t);
  // vuelve el dato y R2 no se puede leer: la verificación queda indeterminada → no «arreglado»
  const roto = { ...alm, listar: async () => { throw new Error('r2'); }, leer: async () => { throw new Error('r2'); } };
  const t2 = T0 + 30 * MIN;
  const v2 = await evaluarAhora({ lecturas: lecturas(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, inmediatos: false, deps: { ...deps, almacen: roto } });
  assert.equal(v2.estadoSiNoSale.historial.find((h) => h.clave === 'fuente:siga').arreglado, false);
  // y con la verificación FALLIDA (la nueva sin señal propia), tampoco
  const v3 = await evaluarAhora({ lecturas: lecturas(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, inmediatos: false, deps });
  assert.equal(v3.estadoSiNoSale.historial.find((h) => h.clave === 'fuente:siga').arreglado, false);
});

test('n3 v6: pasado el tope de urgencias pendientes no se descartan en silencio: el resumen dice cuántas se omitieron', async () => {
  const { MAX_URGENCIAS } = await import('../lib/robot.mjs');
  const viejas = Array.from({ length: MAX_URGENCIAS + 3 }, (_, k) => ({ cuando: new Date(T0 - (100 - k) * MIN).toISOString(), nombre: 'x', motivo: 'm' + k }));
  const b = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, ahora: T0 });
  const v = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: { v: 2, incidentes: {}, historial: [], resumenes: {}, urgencias: viejas }, ahoraMs: T0, inmediatos: false, deps: { sondear: sanas, actions: b, almacen: almacenFalso(marcaRonda(ultimaMarca)) } });
  assert.equal(v.estadoSiNoSale.urgencias.length, MAX_URGENCIAS);
  assert.equal(v.estadoSiNoSale.urgenciasOmitidas, 3);
  const t9 = Date.parse('2026-12-23T12:10:00Z');
  const v9 = await evaluarAhora({ lecturas: lecturas(t9), estadoPrev: v.estadoSiNoSale, ahoraMs: t9, inmediatos: false, deps: { sondear: sanas, actions: b, almacen: almacenFalso() } });
  const r = v9.mails.find((m) => m.tipo === 'resumen');
  const om = Number((/· (\d+) urgencia\(s\) anterior\(es\) omitida\(s\)/.exec(r.cuerpo) || [])[1]);
  assert.ok(om >= 3, 'dice cuántas se omitieron');
  assert.equal(v9.estadoSiSale.urgenciasOmitidas, undefined, 'el resumen que salió las da por contadas');
});

// ── [n3 v7 de Codex sobre bcb380c]
test('n3 v7: al CERRAR con verificación fallida (la nueva en cola) o indeterminada (R2): motivo en el historial, evento urgente y el resumen de las 9 lo lista', async () => {
  const caso = async (deps2, nuevaEnCola = true) => {
    const act = actionsFalso({ corridas: { [WF]: [colgada()] }, persistente: true, nuevaEnCola, ahora: T0 });
    const alm = almacenFalso(marcaRonda(ultimaMarca, RUN));
    const v1 = await evaluarAhora({ lecturas: enHueco(T0), estadoPrev: null, ahoraMs: T0, inmediatos: false, deps: { sondear: sanas, actions: act, almacen: alm } });
    assert.ok(inc(v1).verificar, 'quedó un relanzamiento por verificar');
    const t2 = T0 + 30 * MIN;                       // vuelve el dato: el incidente se cierra y se verifica al cerrar
    const v2 = await evaluarAhora({ lecturas: lecturas(t2), estadoPrev: v1.estadoSiSale, ahoraMs: t2, inmediatos: false, deps: { sondear: sanas, actions: act, almacen: deps2 ? deps2(alm) : alm } });
    const h = v2.estadoSiNoSale.historial.find((x) => x.clave === 'fuente:siga');
    assert.equal(h.arreglado, false);
    const t9 = Date.parse('2026-12-23T12:10:00Z');
    const v9 = await evaluarAhora({ lecturas: lecturas(t9), estadoPrev: v2.estadoSiSale, ahoraMs: t9, inmediatos: false, deps: { sondear: sanas, actions: act, almacen: alm } });
    return { h, urg: v2.estadoSiSale.urgencias || [], resumen: v9.mails.find((m) => m.tipo === 'resumen') };
  };
  const enCola = await caso(null);
  assert.match(enCola.h.urgente, /NO se verificó al cerrar: .*EN COLA/);
  assert.equal(enCola.urg.filter((u) => /NO se verificó al cerrar/.test(u.motivo)).length, 1, 'UN evento para las 7 redes');
  assert.match(enCola.resumen.asunto, /^‼ URGENTE · /);
  assert.match(enCola.resumen.cuerpo, /NO se verificó al cerrar/);
  const roto = await caso((alm) => ({ ...alm, listar: async () => { throw new Error('r2'); }, leer: async () => { throw new Error('r2'); } }), false);
  assert.match(roto.h.urgente, /no pude verificar el relanzamiento al cerrar/);
  assert.match(roto.resumen.cuerpo, /no pude verificar el relanzamiento al cerrar/);
});

// ── [n3 v8 de Codex sobre ef11cef] la regla única del cierre, en TABLA
test('n3 v8 · TABLA: urgencia previa × verificación (ok/false/indeterminada) × cierre antes/después del resumen → toda no-ok llega al resumen y nada no verificado es «arreglado»', async () => {
  const desde = T0, NUEVA = 9;
  const vieja = 'urgencia VIEJA de un relanzamiento anterior';
  for (const previa of [false, true]) for (const res of ['ok', 'false', 'null']) for (const cuando of ['antes', 'despues']) {
    const nom = `previa=${previa} verif=${res} cierre=${cuando}`;
    const corre = { id: NUEVA, intento: 1, status: res === 'false' ? 'queued' : 'in_progress', creada: desde + MIN };
    const act = actionsFalso({ corridas: { [WF]: [corre, { ...colgada(), status: 'completed', conclusion: 'cancelled' }] }, persistente: true, ahora: desde });
    const sano = almacenFalso({ ...marcaRonda(desde + MIN, NUEVA), ...latidoDe(desde + 5 * MIN, NUEVA) });
    const alm = res === 'null' ? { ...sano, listar: async () => { throw new Error('r2'); }, leer: async () => { throw new Error('r2'); } } : sano;
    const p = { desde: new Date(T0 - 3 * H).toISOString(), nombre: 'SIGA', causa: 'nuestra', hallazgos: [], queHacer: null, intentos: 1, avisado: null, esperando: true, ultimoDiag: new Date(desde).toISOString(),
      acciones: [{ tipo: 'cancelar', ok: true, run: RUN }, { tipo: 'relanzar', ok: true, run: NUEVA }, { tipo: 'parseo', ok: true }],
      verificar: { workflow: WF, desde: new Date(desde).toISOString(), run: NUEVA, intento: 1, trabada: RUN, marca: true },
      ...(previa ? { urgente: vieja, verificado: true } : {}) };   // previa: también un «verificado» viejo (estado de antes)
    // «después del resumen»: el de hoy ya salió y consumió los eventos; «antes»: los eventos siguen pendientes
    const dia1 = '2026-12-23', tCierre = cuando === 'antes' ? Date.parse('2026-12-23T02:00:00Z') : Date.parse('2026-12-23T13:00:00Z');
    const prev = { v: 2, incidentes: { 'fuente:siga': p }, historial: [], resumenes: cuando === 'despues' ? { [dia1]: '2026-12-23T12:10:00Z' } : {},
      ...(previa && cuando === 'antes' ? { urgencias: [{ cuando: new Date(desde - H).toISOString(), nombre: 'SIGA', motivo: vieja }] } : {}) };
    const deps = { sondear: sanas, actions: act, almacen: alm };
    const vc = await evaluarAhora({ lecturas: lecturas(tCierre), estadoPrev: prev, ahoraMs: tCierre, inmediatos: false, deps });
    const h = vc.estadoSiNoSale.historial.find((x) => x.clave === 'fuente:siga');
    assert.ok(h, nom + ': se cerró');
    assert.equal(h.arreglado, res === 'ok', nom + ': arreglado sólo si se verificó');
    const t9 = Date.parse(cuando === 'antes' ? '2026-12-23T12:10:00Z' : '2026-12-24T12:10:00Z');
    const v9 = await evaluarAhora({ lecturas: lecturas(t9), estadoPrev: vc.estadoSiSale, ahoraMs: t9, inmediatos: false, deps: { sondear: sanas, actions: act, almacen: sano } });
    const r = v9.mails.find((m) => m.tipo === 'resumen');
    assert.ok(r, nom + ': salió el resumen');
    if (res === 'ok') assert.doesNotMatch(r.cuerpo, /al cerrar/, nom);
    else {
      assert.match(r.cuerpo, res === 'false' ? /NO se verificó al cerrar/ : /no pude verificar el relanzamiento al cerrar/, nom + ': la no-ok llega al resumen');
      assert.match(r.asunto, /^‼ URGENTE · /, nom);
    }
  }
});

test('n3 v8 · c: el resumen lista lo URGENTE de los cerrados en 24 h aunque no haya evento (p. ej. memoria de antes)', async () => {
  const { armarResumen } = await import('../lib/resumen.mjs');
  const t9 = Date.parse('2026-12-23T12:10:00Z');
  const r = armarResumen({ lecturas: lecturas(t9), estado: { incidentes: {}, historial: [{ clave: 'fuente:siga', nombre: 'SIGA', desde: new Date(t9 - 10 * H).toISOString(), hasta: new Date(t9 - 5 * H).toISOString(), causa: 'nuestra', arreglado: false, urgente: 'quedó en cola al cerrar' }] }, ahoraMs: t9, inmediatos: false });
  assert.match(r.cuerpo, /‼ URGENTE \(1\):\n· SIGA \(cerrado [^)]*\): quedó en cola al cerrar/);
  assert.match(r.asunto, /^‼ URGENTE · /);
});

test('n3 v5/v8: el EVENTO de una urgencia vieja llega al resumen aunque el incidente se haya cerrado VERIFICADO (sin urgente)', async () => {
  const NUEVA = 9, desde = T0;
  const act = actionsFalso({ corridas: { [WF]: [{ id: NUEVA, intento: 1, status: 'in_progress', creada: desde + MIN }] }, persistente: true, ahora: desde });
  const alm = almacenFalso({ ...marcaRonda(desde + MIN, NUEVA), ...latidoDe(desde + 5 * MIN, NUEVA) });
  const p = { desde: new Date(T0 - 3 * H).toISOString(), nombre: 'SIGA', causa: 'nuestra', hallazgos: [], intentos: 2, acciones: [{ tipo: 'relanzar', ok: true, run: NUEVA }],
    verificar: { workflow: WF, desde: new Date(desde).toISOString(), run: NUEVA, intento: 1, trabada: null, marca: true } };
  const prev = { v: 2, incidentes: { 'fuente:siga': p }, historial: [], resumenes: {}, urgencias: [{ cuando: new Date(T0 - H).toISOString(), nombre: 'SIGA', motivo: 'la VIEJA: no dio señal' }] };
  const t1 = Date.parse('2026-12-23T02:00:00Z');
  const v1 = await evaluarAhora({ lecturas: lecturas(t1), estadoPrev: prev, ahoraMs: t1, inmediatos: false, deps: { sondear: sanas, actions: act, almacen: alm } });
  const h = v1.estadoSiNoSale.historial.find((x) => x.clave === 'fuente:siga');
  assert.equal(h.arreglado, true);
  assert.equal(h.urgente, undefined);
  const t9 = Date.parse('2026-12-23T12:10:00Z');
  const v9 = await evaluarAhora({ lecturas: lecturas(t9), estadoPrev: v1.estadoSiSale, ahoraMs: t9, inmediatos: false, deps: { sondear: sanas, actions: act, almacen: alm } });
  assert.match(v9.mails.find((m) => m.tipo === 'resumen').cuerpo, /la VIEJA: no dio señal/);
});
