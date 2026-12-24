// HN AGRO · estaciones-parseo · [r2 · 24/12] las claves de las rondas salen de las marcas _rondas/<hora>.json (GET, clase B)
// y no de un LIST por fuente (clase A). Con el LIST de respaldo si una marca falta las claves, es ilegible o rara, y siempre
// para las redes de la mini-ronda de heladas en temporada. Sin red y sin base: un almacén en memoria que cuenta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clavesDeVentana, clavesDeMarcas, leerMarcas, claveMarca, tocaTemporadaHeladas, correr, PREF, PREF_RONDAS, FUENTES_HELADAS } from '../parsear.mjs';
import { FUENTES } from '../fuentes/index.mjs';

const fuente = (id) => FUENTES.find((f) => f.id === id);
const HORA = 3600e3;
const AHORA = Date.parse('2026-12-24T16:30:00Z');   // diciembre: fuera de la temporada de heladas

/** Almacén de sólo lectura en memoria (como lib/almacen.mjs · soloLectura): cuenta los GET y los LIST. */
function memoria(objetos = {}, { fallaLeer = null } = {}) {
  const n = { leer: 0, listar: 0 };
  return {
    n,
    leer: async (k) => { n.leer++; if (fallaLeer && fallaLeer(k)) throw new Error('R2 leer: HTTP 500'); return k in objetos ? Buffer.from(objetos[k]) : null; },
    listar: async (p) => { n.listar++; return Object.keys(objetos).filter((k) => k.startsWith(p)).sort(); },
  };
}
const diaArg = (ms) => new Date(ms - 3 * HORA).toISOString().slice(0, 10);
const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16).replace(':', '');
/** La clave que escribe la ronda (ronda.mjs): <PREF><id>/<día ARG>/<HHMM UTC>.json(l) */
const claveRonda = (id, ms) => `${PREF}${id}/${diaArg(ms)}/${hhmm(ms)}${id === 'weatherlink' ? '.jsonl' : '.json'}`;
const IDS = FUENTES.map((f) => f.id);

/** Rondas a las hh:11 de las últimas `n` horas, cada una con su marca FINAL (empezo, resumen, claves), como ronda.mjs. */
function conRondas(n, { ahora = AHORA, sinClaves = [], sinMarca = [] } = {}) {
  const obj = {};
  for (let i = 0; i < n; i++) {
    const h = Math.floor(ahora / HORA) * HORA - i * HORA;
    const t = h + 11 * 60e3;
    if (t > ahora) continue;
    const claves = IDS.map((id) => claveRonda(id, t));
    for (const k of claves) obj[k] = '{}';
    if (sinMarca.includes(i)) continue;
    const marca = { empezo: new Date(t).toISOString(), resumen: { minutos: 40 } };
    if (!sinClaves.includes(i)) marca.claves = claves;
    obj[claveMarca(h)] = JSON.stringify(marca);
  }
  return obj;
}

test('la marca: _rondas/<AAAA-MM-DDTHH UTC>.json, la misma clave que escribe ronda.mjs (kHecha)', () => {
  assert.equal(PREF_RONDAS, 'estaciones-internas/_rondas/');
  assert.equal(claveMarca(Date.parse('2026-12-24T16:00:00Z')), 'estaciones-internas/_rondas/2026-12-24T16.json');
  assert.equal(claveMarca(Date.parse('2026-12-24T16:59:59Z')), 'estaciones-internas/_rondas/2026-12-24T16.json');
});

test('con las marcas completas: las MISMAS claves que el LIST, para las 9 fuentes, sin ningún LIST', async () => {
  for (const horas of [1, 2, 8, 30]) {
    const obj = conRondas(horas + 2);
    const conMarcas = memoria(obj);
    const marcas = await leerMarcas(conMarcas, AHORA, horas);
    assert.equal(marcas.length, horas + 1, 'una marca por hora UTC de la ventana');
    for (const f of FUENTES) {
      const a = await clavesDeVentana(conMarcas, f, AHORA, horas, marcas);
      const b = await clavesDeVentana(memoria(obj), f, AHORA, horas);   // sin marcas: el LIST de siempre
      assert.equal(a.origen, 'marcas', f.id);
      assert.equal(b.origen, 'listado', f.id);
      assert.deepEqual(a.claves, b.claves, `${f.id}, ${horas} h`);
      assert.deepEqual(a.dias, b.dias);
      assert.ok(a.claves.length >= horas, `${f.id}: hay claves`);
    }
    assert.equal(conMarcas.n.listar, 0, 'ningún LIST');
    assert.equal(conMarcas.n.leer, horas + 1, 'sólo los GET de las marcas');
  }
});

test('la ventana manda: una clave de la marca fuera de (ahora − horas, ahora] no entra; tampoco una de otra fuente', async () => {
  const obj = conRondas(5);
  const marcas = await leerMarcas(memoria(obj), AHORA, 2);
  const { claves } = await clavesDeVentana(memoria(obj), fuente('siga'), AHORA, 2, marcas);
  assert.ok(claves.every(({ t }) => t > AHORA - 2 * HORA && t <= AHORA));
  assert.ok(claves.every(({ clave }) => clave.startsWith(`${PREF}siga/`)));
  assert.equal(claves.length, 2, 'las de las 15:11 y las 16:11 (la de las 14:11 queda afuera)');
});

test('una hora SIN marca no tuvo ronda: no aporta claves y no obliga al LIST', async () => {
  const obj = conRondas(3, { sinMarca: [1] });
  // la ronda escribe la marca ANTES de guardar nada: una hora sin marca no tiene claves (se borran las de esa hora)
  const h1 = Math.floor(AHORA / HORA) * HORA - HORA + 11 * 60e3;
  for (const id of IDS) delete obj[claveRonda(id, h1)];
  const alm = memoria(obj);
  const marcas = await leerMarcas(alm, AHORA, 2);
  const a = await clavesDeVentana(alm, fuente('bcp'), AHORA, 2, marcas);
  assert.equal(a.origen, 'marcas');
  assert.equal(a.claves.length, 1);
  assert.equal(alm.n.listar, 0);
  // pero si NINGUNA hora de la ventana tiene marca, va el LIST (la cadena parada, o una carpeta sin _rondas)
  const vacio = conRondas(3, { sinMarca: [0, 1, 2] });
  const alm2 = memoria(vacio);
  const b = await clavesDeVentana(alm2, fuente('bcp'), AHORA, 2, await leerMarcas(alm2, AHORA, 2));
  assert.equal(b.origen, 'listado_sin_marcas');
  assert.equal(b.claves.length, 2);
});

test('respaldo: una marca sin claves (vieja, de una ronda cortada o que sigue corriendo) → el LIST, con el mismo resultado', async () => {
  for (const i of [0, 1, 2]) {
    const obj = conRondas(4, { sinClaves: [i] });
    const alm = memoria(obj);
    const marcas = await leerMarcas(alm, AHORA, 2);
    const a = await clavesDeVentana(alm, fuente('weathercloud'), AHORA, 2, marcas);
    const b = await clavesDeVentana(memoria(obj), fuente('weathercloud'), AHORA, 2);
    assert.equal(a.origen, 'listado', `marca ${i} sin claves`);
    assert.ok(a.listados > 0);
    assert.deepEqual(a.claves, b.claves, 'no se pierde ninguna ronda');
  }
  // control negativo: sin la marca a medias, va por las marcas
  const alm = memoria(conRondas(4));
  const a = await clavesDeVentana(alm, fuente('weathercloud'), AHORA, 2, await leerMarcas(alm, AHORA, 2));
  assert.equal(a.origen, 'marcas');
});

test('respaldo: una marca ilegible, con claves que no son texto o con una clave de OTRA hora → el LIST', async () => {
  const h = Math.floor(AHORA / HORA) * HORA;
  const rara = (cambio) => { const obj = conRondas(3); const m = JSON.parse(obj[claveMarca(h)]); obj[claveMarca(h)] = cambio(m); return obj; };
  const casos = {
    ilegible: rara(() => '{no es json'),
    nula: rara(() => 'null'),
    'claves no lista': rara((m) => JSON.stringify({ ...m, claves: 'todas' })),
    'clave no texto': rara((m) => JSON.stringify({ ...m, claves: [...m.claves, 7] })),
    'clave de otra hora': rara((m) => JSON.stringify({ ...m, claves: [...m.claves, claveRonda('siga', h - 2 * HORA + 60e3)] })),
  };
  for (const [nombre, obj] of Object.entries(casos)) {
    const alm = memoria(obj);
    const a = await clavesDeVentana(alm, fuente('siga'), AHORA, 2, await leerMarcas(alm, AHORA, 2));
    assert.equal(a.origen, 'listado', nombre);
    assert.deepEqual(a.claves, (await clavesDeVentana(memoria(obj), fuente('siga'), AHORA, 2)).claves, nombre);
  }
  // control: clavesDeMarcas devuelve null en esos casos y una lista en el sano
  assert.equal(clavesDeMarcas([{ hora: h, marca: 'ilegible' }], fuente('siga'), AHORA - HORA, AHORA), null);
  assert.deepEqual(clavesDeMarcas([{ hora: h, marca: { claves: [] } }], fuente('siga'), AHORA - HORA, AHORA), []);
});

test('las mini-rondas de heladas (sin marca): en un mes de la temporada sus 5 redes van por el LIST; las otras, por las marcas', async () => {
  const JULIO = Date.parse('2027-07-15T10:30:00Z');
  const obj = conRondas(4, { ahora: JULIO });
  // una mini-ronda de las 08:21 UTC (05:21 ART) que no está en ninguna marca
  const mini = `${PREF}siga/2027-07-15/0821.json`;
  obj[mini] = '{}';
  const alm = memoria(obj);
  const marcas = await leerMarcas(alm, JULIO, 3);
  for (const f of FUENTES) {
    const a = await clavesDeVentana(alm, f, JULIO, 3, marcas);
    assert.equal(a.origen, FUENTES_HELADAS.includes(f.id) ? 'listado_heladas' : 'marcas', f.id);
  }
  const siga = await clavesDeVentana(alm, fuente('siga'), JULIO, 3, marcas);
  assert.ok(siga.claves.some((x) => x.clave === mini), 'la mini-ronda entra');
  // control negativo: sin la regla de la temporada, la mini-ronda se perdería
  assert.ok(!clavesDeMarcas(marcas, fuente('siga'), JULIO - 3 * HORA, JULIO).some((x) => x.clave === mini));
  // la temporada: mayo a septiembre, por el día argentino de cualquier punto de la ventana
  assert.equal(tocaTemporadaHeladas(Date.parse('2027-04-30T20:00:00Z'), Date.parse('2027-05-01T04:00:00Z')), true, 'toca el 1/5 ARG');
  assert.equal(tocaTemporadaHeladas(Date.parse('2027-04-30T10:00:00Z'), Date.parse('2027-04-30T20:00:00Z')), false);
  assert.equal(tocaTemporadaHeladas(Date.parse('2027-09-30T20:00:00Z'), Date.parse('2027-10-01T02:59:00Z')), true, '30/9 ARG todavía');
  assert.equal(tocaTemporadaHeladas(AHORA - 8 * HORA, AHORA), false, 'diciembre');
});

test('la corrida: lee las marcas UNA vez, cero LIST con marcas sanas, y en el resumen sólo cantidades y categorías', async () => {
  const db = { q: async () => [{ n: 0 }] };
  const obj = conRondas(10);
  for (const k of Object.keys(obj)) if (!k.startsWith(PREF_RONDAS)) delete obj[k];   // las rondas, ausentes: GET 404 → se saltean
  const alm = memoria(obj);
  const r = await correr({ almacen: alm, db, ahora: AHORA, horas: 8 });
  assert.equal(alm.n.listar, 0);
  assert.deepEqual(r.marcas, { horas: 9, con_claves: 9 });
  for (const f of FUENTES) { assert.equal(r.fuentes[f.id].origen, 'marcas'); assert.equal(r.fuentes[f.id].listados, 0); }
  // con R2 fallando al leer las marcas: todas por el LIST, y la corrida sigue
  const caida = memoria(obj, { fallaLeer: (k) => k.startsWith(PREF_RONDAS) });
  const r2 = await correr({ almacen: caida, db, ahora: AHORA, horas: 8 });
  assert.equal(r2.marcas, 'sin_leer');
  assert.ok(caida.n.listar >= FUENTES.length);
  for (const f of FUENTES) assert.equal(r2.fuentes[f.id].origen, 'listado');
  // control negativo: sin marcas (antes de este cambio), un LIST por fuente y día
  const sin = memoria({});
  const r3 = await correr({ almacen: sin, db, ahora: AHORA, horas: 8 });
  assert.equal(r3.marcas.con_claves, 0);
  assert.ok(sin.n.listar >= FUENTES.length);
  for (const f of FUENTES) assert.equal(r3.fuentes[f.id].origen, 'listado_sin_marcas');
});
