// Las torres de flujo dentro del robot de avisos (#36): sus incidentes entran como EXTERNOS ya diagnosticados.
// Correr: node --test robot-avisos/test/torres.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluarAhora, registrar, rondaDeTorres, claveDeAlias, clavePrivada, memoriaDeTorres } from '../robot-avisos.mjs';
import { clavesPublicas } from '../../vigia-estaciones/vigia-estaciones.mjs';
import { externosDeTorres, lineasResumen } from '../../torre-vivo/lib/avisos.mjs';
import { CODIGOS } from '../../torre-vivo/lib/fallas.mjs';
import { AHORA, AHORA_RESUMEN, H, lecturas } from './escenario.mjs';

const falla = (codigo, severidad, tipo = 'fisico') => ({ codigo, severidad, tipo, titulo: `torre-a: ${codigo}`, queHacer: 'hacer algo', queLlevar: 'algo', evidencia: ['dato'] });
const torres = (fallas, evaluadas = CODIGOS) => {
  const r = [{ torre: 'torre-a', fallas, evaluadas }];
  return { externos: externosDeTorres(r), lineas: lineasResumen(r), memoria: { bases: { 'torre-a': { co2Mediodia: 402 } } } };
};
const vuelta = (t, prev, tor) => evaluarAhora({ lecturas: lecturas(t), estadoPrev: prev, ahoraMs: t, torres: tor });
const inmediato = (v) => v.mails.find((m) => m.tipo === 'inmediato');

test('CONTROL: sin torres la vuelta es la de siempre; torres sanas no agregan incidentes ni mails', async () => {
  const sin = await evaluarAhora({ lecturas: lecturas(AHORA), estadoPrev: null, ahoraMs: AHORA });
  const sanas = await vuelta(AHORA, null, torres([]));
  assert.deepEqual(Object.keys(sanas.estadoSiSale.incidentes), Object.keys(sin.estadoSiSale.incidentes));
  assert.deepEqual(sanas.mails.map((m) => m.tipo), sin.mails.map((m) => m.tipo));
});

test('URGENTE: un mail, no se repite, y «resuelto» al cerrar', async () => {
  const v1 = await vuelta(AHORA, null, torres([falla('gabinete-agua', 'urgente')]));
  const m1 = inmediato(v1);
  assert.ok(m1 && /gabinete-agua/.test(m1.asunto) && /FÍSICA/.test(m1.cuerpo) && /LLEVAR/.test(m1.cuerpo), m1 && m1.cuerpo);
  const v2 = await vuelta(AHORA + 0.5 * H, v1.estadoSiSale, torres([falla('gabinete-agua', 'urgente')]));
  assert.equal(inmediato(v2), undefined, 'no repite');
  const v3 = await vuelta(AHORA + H, v2.estadoSiSale, torres([]));
  assert.match(inmediato(v3).asunto, /resuelto/);
  assert.equal(Object.keys(v3.estadoSiSale.incidentes).filter((k) => k.startsWith('torre:')).length, 0);
});

test('VISITA y COMUNICACIÓN: sin mail, al resumen; la comunicación se cierra «arreglada sola»; si escala a urgente, mail una vez', async () => {
  const v1 = await vuelta(AHORA, null, torres([falla('lente-sucia', 'visita'), falla('callada', 'comunicacion', 'comunicacion')]));
  assert.equal(inmediato(v1), undefined);
  assert.equal(Object.keys(v1.estadoSiSale.incidentes).filter((k) => k.startsWith('torre:')).length, 2);
  const v2 = await vuelta(AHORA + 0.5 * H, v1.estadoSiSale, torres([falla('lente-sucia', 'visita'), falla('callada', 'urgente', 'comunicacion')]));
  assert.match(inmediato(v2).asunto, /callada/);
  assert.ok(v2.eventos.some((e) => e.evento === 'escala'));
  const v3 = await vuelta(AHORA + H, v2.estadoSiSale, torres([falla('lente-sucia', 'visita'), falla('callada', 'comunicacion', 'comunicacion')]));
  assert.equal(inmediato(v3), undefined, 'bajar de nivel no vuelve a mandar');
  // el resumen de la mañana lleva la sección de las torres con la tarea
  const vr = await vuelta(AHORA_RESUMEN, null, torres([falla('lente-sucia', 'visita')]));
  const res = vr.mails.find((m) => m.tipo === 'resumen');
  assert.ok(res && /TORRES/.test(res.cuerpo) && /hacer algo/.test(res.cuerpo), res && res.cuerpo);
  // la comunicación que vuelve se cierra como arreglada sola
  const v4 = await vuelta(AHORA + 1.5 * H, v1.estadoSiSale, torres([falla('lente-sucia', 'visita')]));
  const h = v4.estadoSiSale.historial.find((x) => x.clave.endsWith(':callada'));
  assert.ok(h && h.arreglado && !h.avisado);
});

test('lo NO evaluado queda como estaba (la torre callada no cierra la lente sucia)', async () => {
  const v1 = await vuelta(AHORA, null, torres([falla('lente-sucia', 'visita')]));
  const v2 = await vuelta(AHORA + 0.5 * H, v1.estadoSiSale, torres([falla('callada', 'comunicacion', 'comunicacion')], ['callada', 'perdida-datos']));
  assert.ok(Object.keys(v2.estadoSiSale.incidentes).some((k) => k.endsWith(':lente-sucia')));
});

test('la memoria de las torres queda en el estado; el registro público no muestra ids de torres', async () => {
  const v = await vuelta(AHORA, null, torres([falla('gabinete-agua', 'urgente')]));
  assert.deepEqual(v.estadoSiSale.torres, { bases: { 'torre-a': { co2Mediodia: 402 } } });
  const v2 = await evaluarAhora({ lecturas: lecturas(AHORA + H), estadoPrev: v.estadoSiSale, ahoraMs: AHORA + H });
  assert.ok(v2.estadoSiSale.torres, 'sin ronda de torres (falló la lectura) la memoria se conserva');
  assert.ok(!JSON.stringify(v.publico).includes('torre-a'), JSON.stringify(v.publico));
  assert.deepEqual(clavesPublicas(['torre:torre-a:gabinete-agua', 'torre:torre-b:gabinete-agua', 'radar']), ['radar', 'torre:gabinete-agua×2']);
});

// ───────── revisión n3 de Codex (#38). Cada test con su control negativo: con el código anterior, falla. ─────────
const CLAVE_ALIAS = claveDeAlias('secreto-de-prueba-del-robot');
const filasDe = async (v, claveAlias) => { const filas = []; const db = { q: async (sql, p) => { filas.push(p); return []; } }; await registrar(db, v, { lecturaOk: true, claveAlias }); return filas; };

test('#38-1 registro_procesos NO recibe ids de torres ni de estaciones: alias estable y no reversible · control: las claves de fuente quedan igual (con el código viejo iba «torre:torre-a:…»)', async () => {
  const l = lecturas(AHORA); l.estaciones.porRed.ina.estaciones = [{ id: '4567', dias: 30, ultimo: AHORA - 3 * H }];
  const v = await evaluarAhora({ lecturas: l, estadoPrev: null, ahoraMs: AHORA, claves: { ina: ['4567'] }, torres: torres([falla('gabinete-agua', 'urgente')]) });
  assert.ok(v.eventos.some((e) => e.clave === 'torre:torre-a:gabinete-agua') && v.eventos.some((e) => e.clave === 'estacion:ina:4567'), 'el escenario abre las dos');
  const filas = await filasDe(v, CLAVE_ALIAS);
  const fila = filas.find((f) => f[0] === 'robot_avisos')[2];
  assert.ok(!fila.includes('torre-a'), fila);
  assert.ok(!fila.includes('4567'), fila);
  const ev = JSON.parse(fila).eventos;
  const alias = ev.find((e) => e.clave.startsWith('torre:')).clave;
  assert.match(alias, /^torre:[0-9a-f]{12}:gabinete-agua$/);
  assert.ok(ev.some((e) => /^estacion:ina:[0-9a-f]{12}$/.test(e.clave)));
  // estable entre vueltas (se puede seguir un incidente) y distinto por torre; sin la clave del robot, tapado del todo
  assert.equal(JSON.parse((await filasDe(v, CLAVE_ALIAS))[0][2]).eventos.find((e) => e.clave.startsWith('torre:')).clave, alias);
  assert.notEqual(clavePrivada('torre:torre-b:gabinete-agua', CLAVE_ALIAS), alias);
  assert.equal(clavePrivada('torre:torre-a:gabinete-agua', null), 'torre:*:gabinete-agua');
  assert.ok(!(await filasDe(v, null))[0][2].includes('torre-a'));
  // CONTROL: las claves sin id (fuentes, lecturas) no cambian
  assert.equal(clavePrivada('fuente:siga', CLAVE_ALIAS), 'fuente:siga');
  assert.equal(clavePrivada('lectura:base', CLAVE_ALIAS), 'lectura:base');
});

test('#38-3 si la ronda de torres NO corrió, el resumen dice «torres: no evaluadas (motivo)» · control: con la ronda, la sección normal (con el código viejo, el resumen callaba)', async () => {
  const env = { TORRES_ON: 'si' };
  const casos = [
    [{}, null, /TORRES_ON apagado/],
    [env, async () => ({ ronda: async () => ({}), almacenDeEntorno: () => null }), /faltan las credenciales TORRES_R2_\*/],
    [env, async () => ({ ronda: async () => { throw Object.assign(new Error('x'), { codigo: 'r2_403' }); }, almacenDeEntorno: () => ({}) }), /error en la ronda: r2_403/],
    [env, async () => { throw new Error('import'); }, /error en la ronda/],
  ];
  for (const [e, cargar, re] of casos) {
    const { torres: t, motivo } = await rondaDeTorres({ env: e, memoria: null, ahoraMs: AHORA_RESUMEN, cargar });
    assert.equal(t, null); assert.match(motivo, re);
    const v = await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN), estadoPrev: null, ahoraMs: AHORA_RESUMEN, torres: t, torresMotivo: motivo });
    const res = v.mails.find((m) => m.tipo === 'resumen');
    assert.ok(res, 'a esta hora sale el resumen');
    assert.match(res.cuerpo, /TORRES DE FLUJO: no evaluadas \(/);
    assert.match(res.cuerpo, re);
    assert.match(v.publico.torres, /^no evaluadas: /);
  }
  // la memoria y los incidentes abiertos de las torres quedan como estaban (no se cierran por no evaluar)
  const v1 = await vuelta(AHORA, null, torres([falla('lente-sucia', 'visita')]));
  const v2 = await evaluarAhora({ lecturas: lecturas(AHORA + H), estadoPrev: v1.estadoSiSale, ahoraMs: AHORA + H, torres: null, torresMotivo: 'TORRES_ON apagado' });
  assert.ok(Object.keys(v2.estadoSiSale.incidentes).some((k) => k.endsWith(':lente-sucia')));
  // CONTROL: la ronda corre → la sección de siempre, sin «no evaluadas»
  const ok = await rondaDeTorres({ env, memoria: null, ahoraMs: AHORA_RESUMEN, cargar: async () => ({ ronda: async () => torres([]), almacenDeEntorno: () => ({}) }) });
  assert.equal(ok.motivo, null);
  const v = await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN), estadoPrev: null, ahoraMs: AHORA_RESUMEN, torres: ok.torres, torresMotivo: ok.motivo });
  const res = v.mails.find((m) => m.tipo === 'resumen');
  assert.match(res.cuerpo, /TORRES DE FLUJO \(lo urgente/);
  assert.doesNotMatch(res.cuerpo, /no evaluadas/);
  assert.equal(v.publico.torres, 'evaluadas');
});

// ───────── revisión n3 v2 de Codex (#38-2): torre callada → nunca «sin urgencias» en el resumen ─────────
test('#38-2 v2 con la torre CALLADA (evaluación real), el resumen del robot dice «CALLADA» y «no evaluadas», nunca «sin urgencias» · control: una torre sana dice «sin urgencias» (con aa5ace1 la callada también)', async () => {
  const { evaluarTorre } = await import('../../torre-vivo/lib/fallas.mjs');
  const fila = (ms) => ({ ms, CO2: 400, H2O: 12, TA: 20, RH: 60, PA: 100, WS: 3, W_MEAN: 0, V_BAT: 13, SIGNAL_IRGA: 95, DIAG_IRGA_FRAC: 0, DESCARTES_SONIC_FRAC: 0, T_GABINETE: 30, RH_GABINETE: 30 });
  const filas = []; for (let t = AHORA_RESUMEN - 30 * H; t <= AHORA_RESUMEN - 5 * H; t += H / 2) filas.push(fila(t));
  const r = evaluarTorre({ filas, ahoraMs: AHORA_RESUMEN, base: {}, latido: null });
  assert.ok(r.fallas.some((f) => f.codigo === 'callada'));
  assert.ok(r.noEvaluadas.length > 20, 'las fallas físicas van a no evaluadas');
  const res = (await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN), estadoPrev: null, ahoraMs: AHORA_RESUMEN,
    torres: { externos: externosDeTorres([{ torre: 'torre-a', ...r }]), lineas: lineasResumen([{ torre: 'torre-a', ...r }]), memoria: {} } })).mails.find((m) => m.tipo === 'resumen');
  const seccion = res.cuerpo.slice(res.cuerpo.indexOf('TORRES DE FLUJO'));
  assert.doesNotMatch(seccion, /sin urgencias/);
  assert.match(seccion, /torre-a: CALLADA/);
  assert.match(seccion, /NO EVALUADAS[^\n]*torre callada/);
  // CONTROL: torre sana
  const sana = (await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN), estadoPrev: null, ahoraMs: AHORA_RESUMEN, torres: torres([]) })).mails.find((m) => m.tipo === 'resumen');
  assert.match(sana.cuerpo, /torre-a: sin urgencias/);
});

// ───────── revisión n3 v3 de Codex (#38): la torre que vuelve con una sola fila ─────────
test('#38 v3 la torre que vuelve con UNA sola fila (no callada): el resumen del robot nombra lo no evaluado con su motivo y nunca dice «sin urgencias» · control: todo evaluado dice «sin urgencias» (con 95c10ea decía «sin urgencias»)', async () => {
  const { evaluarTorre } = await import('../../torre-vivo/lib/fallas.mjs');
  const f = { ms: AHORA_RESUMEN - 10 * 60e3, CO2: 400, H2O: 12, TA: 20, RH: 60, PA: 100, WS: 3, W_MEAN: 0, V_BAT: 13, SIGNAL_IRGA: 95, DIAG_IRGA_FRAC: 0, DESCARTES_SONIC_FRAC: 0, T_GABINETE: 30, RH_GABINETE: 30, I_CARGA: 1, DERIVA_RELOJ_S: 0 };
  const r = evaluarTorre({ filas: [f], ahoraMs: AHORA_RESUMEN, base: {}, latido: null });
  assert.ok(!r.fallas.some((x) => x.codigo === 'callada'));
  for (const c of ['analizador-ciego', 'sonico-ciego', 'gabinete-agua']) assert.ok(r.noEvaluadas.some((x) => x.codigo === c && x.motivo), c);
  // y TODO lo no evaluado (también lo que no es por columnas: sin base, sin datos externos, pocos días)
  for (const c of CODIGOS) if (!r.evaluadas.includes(c) && !r.fallas.some((x) => x.codigo === c)) assert.ok(r.noEvaluadas.some((x) => x.codigo === c), c);
  const res = (await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN), estadoPrev: null, ahoraMs: AHORA_RESUMEN,
    torres: { externos: externosDeTorres([{ torre: 'torre-a', ...r }]), lineas: lineasResumen([{ torre: 'torre-a', ...r }]), memoria: {} } })).mails.find((m) => m.tipo === 'resumen');
  const seccion = res.cuerpo.slice(res.cuerpo.indexOf('TORRES DE FLUJO'));
  assert.doesNotMatch(seccion, /sin urgencias/);
  assert.match(seccion, /SIN EVALUAR/);
  assert.match(seccion, /NO EVALUADAS[^\n]*analizador-ciego/);
  // CONTROL
  const sana = (await evaluarAhora({ lecturas: lecturas(AHORA_RESUMEN), estadoPrev: null, ahoraMs: AHORA_RESUMEN, torres: torres([]) })).mails.find((m) => m.tipo === 'resumen');
  assert.match(sana.cuerpo, /torre-a: sin urgencias/);
});

// ───────── revisión n3 v4 de Codex (#38): una urgencia física con UNA sola medición válida no se da por evaluada ─────────
test('#38 v4 sónico ciego y agua en el gabinete abiertos: con 3 filas recientes y UNA sola medición válida, el robot NO los resuelve y el resumen los nombra sin evaluar · control: con las 3 válidas, se resuelven (con 7a8ceb1 se cerraban)', async () => {
  const { evaluarTorre } = await import('../../torre-vivo/lib/fallas.mjs');
  const fila = (ms, extra = {}) => ({ ms, CO2: 400, H2O: 12, TA: 20, RH: 60, PA: 100, WS: 3, W_MEAN: 0, V_BAT: 13, SIGNAL_IRGA: 95, DIAG_IRGA_FRAC: 0, DESCARTES_SONIC_FRAC: 0, T_GABINETE: 30, RH_GABINETE: 30, DERIVA_RELOJ_S: 0, P: 0, ...extra });
  const t = AHORA_RESUMEN;
  const evalua = (sinDato) => evaluarTorre({ filas: [1.5, 1, 0.5].map((h, i) => fila(t - h * H, i < 2 && sinDato ? { DESCARTES_SONIC_FRAC: null, RH_GABINETE: null } : {})), ahoraMs: t, base: {}, latido: null, abiertas: ['sonico-ciego', 'gabinete-agua'] });
  const prev = (await vuelta(AHORA, null, torres([falla('sonico-ciego', 'urgente'), falla('gabinete-agua', 'urgente')]))).estadoSiSale;
  const r = evalua(true);
  for (const c of ['sonico-ciego', 'gabinete-agua']) {
    assert.ok(!r.evaluadas.includes(c), c);
    assert.ok(r.noEvaluadas.some((x) => x.codigo === c && /menos de 3 mediciones válidas/.test(x.motivo)), c);
  }
  const v = await evaluarAhora({ lecturas: lecturas(t), estadoPrev: prev, ahoraMs: t, torres: { externos: externosDeTorres([{ torre: 'torre-a', ...r }]), lineas: lineasResumen([{ torre: 'torre-a', ...r }]), memoria: {} } });
  for (const c of ['sonico-ciego', 'gabinete-agua']) assert.ok(Object.keys(v.estadoSiSale.incidentes).some((k) => k.endsWith(':' + c)), `${c} sigue abierto`);
  assert.ok(!v.mails.some((m) => m.tipo === 'resuelto'));
  const res = v.mails.find((m) => m.tipo === 'resumen');
  assert.match(res.cuerpo.slice(res.cuerpo.indexOf('TORRES DE FLUJO')), /NO EVALUADAS[^\n]*sonico-ciego/);
  // CONTROL: con las 3 válidas, se evalúan y se resuelven
  const r2 = evalua(false);
  const v2 = await evaluarAhora({ lecturas: lecturas(t), estadoPrev: prev, ahoraMs: t, torres: { externos: externosDeTorres([{ torre: 'torre-a', ...r2 }]), lineas: lineasResumen([{ torre: 'torre-a', ...r2 }]), memoria: {} } });
  for (const c of ['sonico-ciego', 'gabinete-agua']) assert.ok(!Object.keys(v2.estadoSiSale.incidentes).some((k) => k.endsWith(':' + c)), `${c} se cierra`);
});

// ───────── revisión n3 v5 de Codex (#38, I1): al escalar, el código menor no se resuelve si sigue presente ─────────
test('#38 v5 sonico-descartes abierto escala a sonico-ciego: el robot NO resuelve sonico-descartes (sigue presente) · control: arreglado, se resuelve (con 1d58e1b se cerraba por el else if)', async () => {
  const { evaluarTorre } = await import('../../torre-vivo/lib/fallas.mjs');
  const t = AHORA_RESUMEN;
  const serie = (descartes) => { const fs = []; for (let k = 47; k >= 0; k--) { const ms = t - 10 * 60e3 - k * H / 2; fs.push({ ms, CO2: 400, H2O: 12, TA: 20, RH: 60, PA: 100, WS: 3, W_MEAN: 0, V_BAT: 13, SIGNAL_IRGA: 95, DIAG_IRGA_FRAC: 0, DESCARTES_SONIC_FRAC: descartes(ms), T_GABINETE: 30, RH_GABINETE: 30, DERIVA_RELOJ_S: 0, P: 0 }); } return fs; };
  const evalua = (descartes) => evaluarTorre({ filas: serie(descartes), ahoraMs: t, base: {}, latido: null, abiertas: ['sonico-descartes'] });
  const prev = (await vuelta(AHORA, null, torres([falla('sonico-descartes', 'visita')]))).estadoSiSale;
  const conTorre = (r) => evaluarAhora({ lecturas: lecturas(t), estadoPrev: prev, ahoraMs: t, torres: { externos: externosDeTorres([{ torre: 'torre-a', ...r }]), lineas: lineasResumen([{ torre: 'torre-a', ...r }]), memoria: {} } });
  const r = evalua((ms) => (ms > t - 2 * H ? 0.9 : 0.3));
  assert.ok(r.fallas.some((f) => f.codigo === 'sonico-ciego'));
  const v = await conTorre(r);
  assert.ok(Object.keys(v.estadoSiSale.incidentes).some((k) => k.endsWith(':sonico-descartes')), 'sonico-descartes sigue abierto');
  assert.ok(!v.mails.some((m) => m.tipo === 'resuelto'));
  // CONTROL: arreglado, se resuelve
  const v2 = await conTorre(evalua(() => 0));
  assert.ok(!Object.keys(v2.estadoSiSale.incidentes).some((k) => k.endsWith(':sonico-descartes')));
});

// ───────── revisión n3 v6 de Codex ─────────
const conEvaluacion = async (codigo, sev, r, t) => {
  const prev = (await vuelta(AHORA, null, torres([falla(codigo, sev)]))).estadoSiSale;
  return evaluarAhora({ lecturas: lecturas(t), estadoPrev: prev, ahoraMs: t, torres: { externos: externosDeTorres([{ torre: 'torre-a', ...r }]), lineas: lineasResumen([{ torre: 'torre-a', ...r }]), memoria: {} } });
};
const abierto = (v, codigo) => Object.keys(v.estadoSiSale.incidentes).some((k) => k.endsWith(`:${codigo}`));

test('#38 v6 batería urgente abierta y una carga transitoria con 11,9 V: el robot NO la resuelve ni manda «resuelto» · control: con la tensión de vuelta en 12,5 V, sí (con ba1272c la carga sola la resolvía)', async () => {
  const { evaluarTorre, lineaDeBase } = await import('../../torre-vivo/lib/fallas.mjs');
  const { serieSana } = await import('../../torre-vivo/test/ayuda.mjs');
  const t = AHORA_RESUMEN, DIA = 24 * H, desde = t - 30 * 60e3 - 6 * DIA, fin = t - 30 * 60e3;
  const base = { ...lineaDeBase(serieSana(3, desde)), cargaMax: 6 };
  // (v7: el control con la tensión de vuelta un día entero; la recuperación pide también el mínimo de 24 h)
  const serie = (vFinal, horas = 1) => serieSana(6, desde, (f, x) => { f.V_BAT = x > fin - horas * H ? vFinal : 11.9 + 0.1 * (fin - H - x) / DIA; f.I_CARGA = x > fin - horas * H ? 6 : 0; });
  const evalua = (vFinal, horas) => evaluarTorre({ filas: serie(vFinal, horas), ahoraMs: t, base, red: { co2Mediodia: 402 }, latido: null, abiertas: ['bateria'] });
  const v = await conEvaluacion('bateria', 'urgente', evalua(11.92), t);
  assert.ok(abierto(v, 'bateria'), 'la batería sigue abierta');
  const resuelve = (x) => x.mails.some((m) => (m.efecto?.resueltos || []).some((k) => k.endsWith(':bateria')));
  assert.ok(!resuelve(v), 'sin «resuelto»');
  const v2 = await conEvaluacion('bateria', 'urgente', evalua(12.5, 25), t);
  assert.ok(!abierto(v2, 'bateria'));
  assert.ok(resuelve(v2), 'control: «resuelto»');
});

test('#38 v6 cierre-cae abierta y el último día completo fue lluvioso: el robot NO la resuelve y el resumen la nombra no evaluada · control: el último día seco, se resuelve (con ba1272c se cerraba con cierres viejos)', async () => {
  const { evaluarTorre, lineaDeBase } = await import('../../torre-vivo/lib/fallas.mjs');
  const { serieSana } = await import('../../torre-vivo/test/ayuda.mjs');
  const t = AHORA_RESUMEN, DIA = 24 * H, desde = t - 30 * 60e3 - 9 * DIA;
  const base = lineaDeBase(serieSana(3, desde));
  const lluvia = Date.parse('2026-12-21T15:00:00Z');
  const evalua = (llueve) => evaluarTorre({ filas: serieSana(9, desde, (f, x) => { if (llueve && x > lluvia && x <= lluvia + 3 * H) f.P = 1; }), ahoraMs: t, base, red: { co2Mediodia: 402 }, latido: null, abiertas: ['cierre-cae'] });
  const r = evalua(true);
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'cierre-cae'));
  const v = await conEvaluacion('cierre-cae', 'visita', r, t);
  assert.ok(abierto(v, 'cierre-cae'), 'cierre-cae sigue abierta');
  assert.match(lineasResumen([{ torre: 'torre-a', ...r }]).join('\n'), /cierre-cae[^\n]*lluvioso|lluvioso[^\n]*cierre/i);
  const v2 = await conEvaluacion('cierre-cae', 'visita', evalua(false), t);
  assert.ok(!abierto(v2, 'cierre-cae'));
});

// ───────── revisión n3 v7 de Codex ─────────
test('#38 v7 batería urgente abierta y estabilizada BAJA (mínimos 12,2 → 12,1 → 11,9 → 11,9 V, sin carga, última 11,9 V): el robot NO la resuelve ni manda «resuelto» · control: con la tensión de vuelta un día entero, sí (con a587b44 se resolvía porque dejaba de proyectarse)', async () => {
  const { evaluarTorre, lineaDeBase } = await import('../../torre-vivo/lib/fallas.mjs');
  const { serieSana } = await import('../../torre-vivo/test/ayuda.mjs');
  const t = AHORA_RESUMEN, DIA = 24 * H, desde = t - 30 * 60e3 - 6 * DIA, fin = t - 30 * 60e3;
  const base = { ...lineaDeBase(serieSana(3, desde)), cargaMax: 6 };
  const minimo = (x) => [11.9, 11.9, 11.9, 11.9, 12.2, 12.4][Math.min(Math.floor((fin - x) / DIA), 5)];   // (v9: con Theil-Sen la caída con meseta se proyecta; acá quedó plana en 11,9 V)
  const evalua = (vuelve) => evaluarTorre({ filas: serieSana(6, desde, (f, x) => { f.V_BAT = vuelve && x > fin - 25 * H ? 12.6 : minimo(x); f.I_CARGA = vuelve && x > fin - 25 * H ? 6 : 0; }),
    ahoraMs: t, base, red: { co2Mediodia: 402 }, latido: null, abiertas: ['bateria'] });
  const r = evalua(false);
  assert.ok(!r.fallas.some((f) => f.codigo === 'bateria'), 'no se detecta: 11,9 V y sin proyección');
  const v = await conEvaluacion('bateria', 'urgente', r, t);
  const resuelve = (x) => x.mails.some((m) => (m.efecto?.resueltos || []).some((k) => k.endsWith(':bateria')));
  assert.ok(abierto(v, 'bateria'), 'sigue abierta');
  assert.ok(!resuelve(v));
  assert.match(lineasResumen([{ torre: 'torre-a', ...r }]).join('\n'), /sin recuperación demostrada/);
  const v2 = await conEvaluacion('bateria', 'urgente', evalua(true), t);
  assert.ok(!abierto(v2, 'bateria'));
  assert.ok(resuelve(v2));
});

test('#38 v7 la ronda de torres recibe como abiertos los incidentes de torre que el robot tiene abiertos, aunque su propia memoria no los tenga · control: sin incidentes, sólo los suyos', async () => {
  const estado = { incidentes: { 'torre:torre-a:bateria': {}, 'estacion:x:caida': {} }, torres: { bases: { 'torre-a': { x: 1 } }, abiertas: { 'torre-a': ['lente-sucia'] } } };
  assert.deepEqual(memoriaDeTorres(estado).abiertas, { 'torre-a': ['lente-sucia', 'bateria'] });
  assert.deepEqual(memoriaDeTorres(estado).bases, { 'torre-a': { x: 1 } });
  let recibida = null;
  await rondaDeTorres({ env: { TORRES_ON: 'si' }, memoria: { estado }, ahoraMs: AHORA, cargar: async () => ({ almacenDeEntorno: () => ({}), ronda: async ({ memoria }) => { recibida = memoria; return { externos: { abiertas: [], evaluadas: [] }, lineas: [], memoria }; } }) });
  assert.deepEqual(recibida.abiertas['torre-a'].sort(), ['bateria', 'lente-sucia']);
  assert.deepEqual(memoriaDeTorres({ torres: { abiertas: { 'torre-a': ['lente-sucia'] } } }).abiertas, { 'torre-a': ['lente-sucia'] });
});
