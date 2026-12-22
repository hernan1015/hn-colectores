// Las torres de flujo dentro del robot de avisos (#36): sus incidentes entran como EXTERNOS ya diagnosticados.
// Correr: node --test robot-avisos/test/torres.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluarAhora } from '../robot-avisos.mjs';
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
