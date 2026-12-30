// node --test vigia-estaciones/test/vigia-estaciones.test.mjs   (sin red, sin base: todo de mentira; lo corre el workflow)
// El control negativo de cada regla está en vigia-estaciones/test/control-negativo.mjs (mutantes: cada uno tiene que dar rojo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REDES, POR_ID } from '../lib/redes.mjs';
import { evaluarRed, evaluarTodo, decidir, armarMail, mediana, umbralSinDatoH, tocaResumen, lineaResumen,
  CAIDA_MAX, MARCA_MAX_H, AUSENTE_PARA_CERRAR } from '../lib/reglas.mjs';
import { leerTodo, leerMetar, registrarLatido, PROCESO_LATIDO } from '../lib/lectura.mjs';
import { evaluarAhora, ejecutarMandar, leerEstado } from '../vigia-estaciones.mjs';
import { evaluarFrescura } from '../../granizo-archivo/lib/frescura.mjs';
import { marcaNueva } from '../../estaciones-privadas/cortes.mjs';
import { AHORA, H, lecturasSanas, mendozaEnCero, MARCA_MENDOZA, baseFalsa, r2Falso, SANAS } from './escenario.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const claves = (conds) => conds.map((c) => c.clave).sort();
const MZA = POR_ID.mendoza;
const tmp = () => fs.mkdtempSync(path.join(process.env.VIGIA_TMP || os.tmpdir(), 'vigia-est-'));

/* ── EL CONTROL NEGATIVO DEL PEDIDO: Mendoza en cero 3 días ─────────────────────────────────────────────────────────── */

/** Un archivo de granizo SANO: un barrido bueno cada 10 min en las últimas 40 h (guardado 7 min después del scan). */
function granizoSano(ahoraMs) {
  const out = [];
  for (let t = Math.floor((ahoraMs - 40 * H) / 600e3) * 600e3; t <= ahoraMs - 10 * 60e3; t += 600e3) {
    const s = new Date(t).toISOString();
    out.push({ name: `${s.slice(0, 4)}${s.slice(5, 7)}${s.slice(8, 10)}T${s.slice(11, 13)}${s.slice(14, 16)}Z.buena.json.gz`, created_at: new Date(t + 7 * 60e3).toISOString() });
  }
  return out;
}

test('CONTROL NEGATIVO · Mendoza en cero 3 días: el vigía de HOY calla (rojo) y el nuevo avisa (verde)', async () => {
  // HOY: el único vigía de colectores con mail es granizo-frescura. Con el granizo sano no dice nada, y no mira estaciones.
  const hoy = evaluarFrescura({ ahoraMs: AHORA, barridos: granizoSano(AHORA), pedidos: [] });
  assert.equal(hoy.avisar, false, 'el vigía de hoy no avisa nada');
  assert.doesNotMatch(JSON.stringify(hoy), /mendoza|DACC_MZA|estaciones/i, 'y nada de lo que dice es de estaciones');
  for (const f of ['granizo-archivo/vigia-frescura.mjs', 'granizo-archivo/lib/frescura.mjs', 'vigia/vigia-satchi.mjs', 'vigia/opera-frescura.mjs']) {
    assert.doesNotMatch(fs.readFileSync(path.join(RAIZ, f), 'utf8'), /estaciones_lecturas|estaciones_obs|_cortes\.json|DACC_MZA/, f + ' no lee estaciones');
  }
  const avisaHoy = hoy.avisar && /mendoza/i.test(hoy.detalle || '');
  assert.equal(avisaHoy, false, 'ROJO esperado: el vigía de hoy no ve a Mendoza');

  // EL NUEVO, con la base y R2 de mentira (las mismas consultas que en producción):
  const lect = lecturasSanas(AHORA, { mendoza: mendozaEnCero() });
  const v = await evaluarAhora({ db: baseFalsa({ lecturas: lect }), almacen: r2Falso({ marcas: { mendoza: MARCA_MENDOZA } }), ahoraMs: AHORA });
  assert.deepEqual(v.dec.nuevos.map((c) => c.clave).sort(), ['caida:mendoza', 'marca:mendoza', 'sin-dato:mendoza'], 'VERDE: avisa las tres de Mendoza y nada más');
  assert.ok(v.mail, 'hay mail');
  assert.match(v.mail.asunto, /3 avisos \(Mendoza\)/);
  assert.match(v.mail.cuerpo, /Mendoza 0 ⚠/);
  assert.match(v.mail.cuerpo, /WeatherLink 405 · SIGA 70 · INA 370/);
  assert.match(v.mail.cuerpo, /hace 69 h/);
});

/* ── LAS REGLAS, UNA POR UNA (con su borde) ─────────────────────────────────────────────────────────────────────────── */

test('sin dato: más de max(6 h, 3 rondas) sin dato nuevo; el borde exacto no avisa', () => {
  assert.equal(umbralSinDatoH(MZA), 6);
  assert.equal(umbralSinDatoH(POR_ID.sipan), 18);         // SIPAN cada 6 h: 3 rondas = 18 h
  assert.equal(umbralSinDatoH(POR_ID.metar), 6);
  const con = (horas) => evaluarRed(MZA, { datos: { ultimoDato: AHORA - horas * H, n24: 58, serie: Array(7).fill(58) }, marca: null }, AHORA);
  assert.deepEqual(claves(con(6).condiciones), []);
  assert.deepEqual(claves(con(6.1).condiciones), ['sin-dato:mendoza']);
  assert.deepEqual(claves(con(5).condiciones), []);
  const sipan = (horas) => evaluarRed(POR_ID.sipan, { datos: { ultimoDato: AHORA - horas * H, n24: 5, serie: Array(7).fill(5) } }, AHORA);
  assert.deepEqual(claves(sipan(17).condiciones), []);
  assert.deepEqual(claves(sipan(19).condiciones), ['sin-dato:sipan']);
  // nunca tuvo dato en la ventana: también es «sin dato»
  assert.deepEqual(claves(evaluarRed(MZA, { datos: { ultimoDato: null, n24: 0, serie: Array(7).fill(0) }, marca: null }, AHORA).condiciones), ['sin-dato:mendoza']);
});

test('caída: más del 30 % contra la mediana de 7 días, con al menos 2 estaciones menos (o cero)', () => {
  assert.equal(CAIDA_MAX, 0.3);
  const con = (red, n24, med) => claves(evaluarRed(red, { datos: { ultimoDato: AHORA - H, n24, serie: Array(7).fill(med) }, marca: null }, AHORA).condiciones);
  assert.deepEqual(con(MZA, 41, 58), []);                 // −29 %
  assert.deepEqual(con(MZA, 40, 58), ['caida:mendoza']);   // −31 %
  assert.deepEqual(con(POR_ID.weatherlink, 284, 405), []);   // −29,9 %
  assert.deepEqual(con(POR_ID.weatherlink, 283, 405), ['caida:weatherlink']);
  assert.deepEqual(con(POR_ID.entrerios, 4, 5), []);      // una sola menos de 5 (−20 %)
  assert.deepEqual(con(POR_ID.entrerios, 3, 5), ['caida:entrerios']);   // dos menos (−40 %)
  assert.deepEqual(con(POR_ID.entrerios, 2, 3), []);      // −33 %, pero una sola estación menos: no
  assert.deepEqual(con(POR_ID.entrerios, 0, 1), ['caida:entrerios']);   // a cero siempre avisa
  assert.deepEqual(con(POR_ID.entrerios, 0, 0), []);      // mediana 0: no hay contra qué caer
  assert.equal(mediana([0, 0, 58, 58, 58, 58, 58]), 58);
  assert.equal(mediana([1, 2, 3, 4]), 2.5);
  assert.equal(mediana([]), null);
});

test('marca de cortes: puesta hace más de 12 h avisa; menos, o sin marca, no; la fecha sale de frenada_desde', () => {
  assert.equal(MARCA_MAX_H, 12);
  const con = (marca) => claves(evaluarRed(MZA, { datos: null, marca }, AHORA).condiciones);
  const hace = (h) => new Date(AHORA - h * H).toISOString();
  assert.deepEqual(con(null), []);
  assert.deepEqual(con({ seguidos: 2, actualizado: hace(40) }), []);                 // no está puesta (2 < 3)
  assert.deepEqual(con({ seguidos: 3, actualizado: hace(11) }), []);
  assert.deepEqual(con({ seguidos: 3, actualizado: hace(13) }), ['marca:mendoza']);
  // con las pruebas cada 6 h `actualizado` se mueve; manda `frenada_desde`
  assert.deepEqual(con({ seguidos: 9, frenada_desde: hace(30), actualizado: hace(1), ultima_prueba: hace(1) }), ['marca:mendoza']);
  assert.deepEqual(con({ seguidos: 3 }), ['marca:mendoza']);                         // puesta y sin fecha: avisa
  assert.deepEqual(con(undefined), []);                                              // R2 no se pudo leer: no se evalúa
});

test('cortes.mjs guarda frenada_desde al ponerse la marca y lo conserva en las pruebas fallidas', () => {
  const t = (h) => new Date(AHORA + h * H).toISOString();
  let m = null;
  m = marcaNueva(m, 'corte', t(0)).marca; assert.equal(m.frenada_desde, undefined);
  m = marcaNueva(m, 'corte', t(1)).marca; assert.equal(m.frenada_desde, undefined);
  m = marcaNueva(m, 'corte', t(2)).marca; assert.equal(m.frenada_desde, t(2));     // la 3.ª: queda puesta
  m = marcaNueva(m, 'corte', t(8)).marca; assert.equal(m.frenada_desde, t(2));     // prueba fallida: no se mueve
  m = marcaNueva(m, 'corte', t(14)).marca; assert.equal(m.frenada_desde, t(2));    // ni en la segunda
  m = marcaNueva(m, 'error', t(18)).marca; assert.equal(m.frenada_desde, t(2));
  assert.equal(marcaNueva(m, 'ok', t(20)).marca.frenada_desde, undefined);         // levantada: se va
  // una marca vieja (sin el campo), como la de Mendoza: toma su `actualizado` en la primera prueba fallida
  assert.equal(marcaNueva(MARCA_MENDOZA, 'corte', t(0)).marca.frenada_desde, MARCA_MENDOZA.actualizado);
});

test('sin lectura: la base o R2 que no contestan avisan como «sin-lectura» y no se confunden con «sin dato»', async () => {
  const v = await evaluarAhora({ db: baseFalsa({ falla: 'ECONNRESET' }), almacen: r2Falso({ falla: true }), ahoraMs: AHORA });
  assert.deepEqual(v.dec.nuevos.map((c) => c.clave).sort(), ['sin-lectura:base', 'sin-lectura:r2']);
  assert.equal(v.porRed.every((r) => r.condiciones.length === 0), true);
  // sin la llave (modo seco local): ni avisa ni cierra
  const s = await evaluarAhora({ db: null, almacen: null, ahoraMs: AHORA });
  assert.deepEqual(s.dec.nuevos, []);
});

/* ── LA LECTURA ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('la lectura: las consultas a la base y, en R2, sólo las 8 marcas y los 9 índices del METAR', async () => {
  const r2 = r2Falso({ marcas: { mendoza: MARCA_MENDOZA } });
  const l = await leerTodo({ db: baseFalsa(), almacen: r2, ahoraMs: AHORA });
  assert.equal(l.base, 'ok'); assert.equal(l.r2, 'ok');
  assert.equal(l.porRed.weatherlink.datos.n24, 405);
  assert.deepEqual(l.porRed.weatherlink.datos.serie, Array(7).fill(405));
  assert.deepEqual(l.porRed.mendoza.datos.serie, Array(7).fill(58));
  assert.deepEqual(l.porRed.sipan.datos.serie, Array(7).fill(5));
  assert.equal(l.porRed.metar.datos.n24, 52);
  assert.deepEqual(l.porRed.metar.datos.serie, Array(7).fill(52));
  assert.equal(l.porRed.metar.datos.ultimoDato, AHORA);
  assert.deepEqual(l.porRed.mendoza.marca, MARCA_MENDOZA);
  assert.equal(l.porRed.siga.marca, null);
  assert.equal(r2.leidas.filter((k) => k.endsWith('_cortes.json')).length, 8);
  assert.equal(r2.leidas.filter((k) => k.startsWith('metar/')).length, 9);
  assert.equal(r2.leidas.length, 17);
});

test('METAR: parado hace 7 h avisa «sin dato»; los NIL no cuentan como dato', async () => {
  const r2 = r2Falso({ metarHasta: AHORA - 7 * H });
  const d = await leerMetar(r2, AHORA);
  assert.equal(d.ultimoDato, AHORA - 7 * H);
  assert.deepEqual(claves(evaluarRed(POR_ID.metar, { datos: d }, AHORA).condiciones), ['sin-dato:metar']);
  const dia = new Date(AHORA).toISOString().slice(0, 10);
  const k = `metar/${dia.slice(0, 4)}/${dia.slice(5, 7)}/${dia.slice(8, 10)}/indice.json`;
  const ind = JSON.parse(r2.objetos.get(k).toString());
  ind.obs.x = { estacion: 'SA1', hora: new Date(AHORA - H).toISOString(), nil: true };
  r2.objetos.set(k, Buffer.from(JSON.stringify(ind)));
  assert.equal((await leerMetar(r2, AHORA)).ultimoDato, AHORA - 7 * H);
});

/* ── EL EPISODIO: un mail por episodio ──────────────────────────────────────────────────────────────────────────────── */

const cond = (clave) => ({ clave, tipo: clave.split(':')[0], red: clave.split(':')[1], titulo: clave, detalle: clave });
const todas = REDES.flatMap((r) => ['sin-dato:', 'caida:', 'marca:'].map((p) => p + r.id));

test('un episodio se avisa UNA vez; si el mail no sale se reintenta; se cierra tras 2 corridas sin la condición y re-arma', () => {
  const c = [cond('sin-dato:mendoza')];
  let d = decidir({ condiciones: c, evaluadas: todas, estadoPrev: null, ahoraMs: AHORA });
  assert.deepEqual(d.nuevos.map((x) => x.clave), ['sin-dato:mendoza']);
  // el mail NO salió: la corrida siguiente lo vuelve a intentar
  d = decidir({ condiciones: c, evaluadas: todas, estadoPrev: d.estadoSiNoSale, ahoraMs: AHORA + 0.5 * H });
  assert.deepEqual(d.nuevos.map((x) => x.clave), ['sin-dato:mendoza']);
  // salió: mientras dure no se repite
  let e = d.estadoSiSale;
  for (let i = 1; i <= 10; i++) {
    d = decidir({ condiciones: c, evaluadas: todas, estadoPrev: e, ahoraMs: AHORA + i * H });
    assert.deepEqual(d.nuevos, []); e = d.estadoSiNoSale;
  }
  // una corrida sin la condición: sigue abierto (no flapea)
  d = decidir({ condiciones: [], evaluadas: todas, estadoPrev: e, ahoraMs: AHORA + 11 * H });
  assert.deepEqual(d.cerrados, []); e = d.estadoSiNoSale;
  d = decidir({ condiciones: c, evaluadas: todas, estadoPrev: e, ahoraMs: AHORA + 11.5 * H });
  assert.deepEqual(d.nuevos, [], 'volvió antes de cerrar: es el mismo episodio');
  e = d.estadoSiNoSale;
  for (let i = 0; i < AUSENTE_PARA_CERRAR; i++) { d = decidir({ condiciones: [], evaluadas: todas, estadoPrev: e, ahoraMs: AHORA + (12 + i) * H }); e = d.estadoSiNoSale; }
  assert.deepEqual(d.cerrados, ['sin-dato:mendoza']);
  d = decidir({ condiciones: c, evaluadas: todas, estadoPrev: e, ahoraMs: AHORA + 20 * H });
  assert.deepEqual(d.nuevos.map((x) => x.clave), ['sin-dato:mendoza'], 'episodio NUEVO: avisa otra vez');
});

test('una red que esta corrida no pudo mirar conserva su episodio (no se cierra por no leer)', () => {
  const d0 = decidir({ condiciones: [cond('marca:mendoza')], evaluadas: todas, estadoPrev: null, ahoraMs: AHORA });
  let e = d0.estadoSiSale;
  for (let i = 1; i <= 5; i++) e = decidir({ condiciones: [], evaluadas: todas.filter((k) => !k.startsWith('marca:')), estadoPrev: e, ahoraMs: AHORA + i * H }).estadoSiNoSale;
  assert.ok(e.episodios['marca:mendoza'] && e.episodios['marca:mendoza'].avisado);
  assert.deepEqual(decidir({ condiciones: [cond('marca:mendoza')], evaluadas: todas, estadoPrev: e, ahoraMs: AHORA + 6 * H }).nuevos, []);
});

/* ── EL RESUMEN DIARIO ──────────────────────────────────────────────────────────────────────────────────────────────── */

test('resumen diario: de 09 a 12 ART, una vez por día, con la línea por red y ⚠', async () => {
  const sano = { db: baseFalsa(), almacen: r2Falso() };
  const a = await evaluarAhora({ ...sano, ahoraMs: Date.parse('2026-12-21T11:56:00Z') });   // 08:56 ART
  assert.equal(a.mail, null);
  const b = await evaluarAhora({ ...sano, ahoraMs: Date.parse('2026-12-21T12:26:00Z') });   // 09:26 ART
  assert.ok(b.mail);
  assert.equal(b.mail.asunto, 'HN AGRO estaciones · resumen del 21/12 · WeatherLink 405 · SIGA 70 · INA 370 · San Luis 57 · EEAOC 37 · BCP 27 · Entre Ríos 5 · Mendoza 58 · SIPAN 5 · METAR 52');
  const c = await evaluarAhora({ ...sano, ahoraMs: Date.parse('2026-12-21T12:56:00Z'), estadoPrev: b.dec.estadoSiSale });
  assert.equal(c.mail, null, 'ya salió hoy');
  const d = await evaluarAhora({ ...sano, ahoraMs: Date.parse('2026-12-21T12:56:00Z'), estadoPrev: b.dec.estadoSiNoSale });
  assert.ok(d.mail, 'si el mail no salió, se reintenta');
  const e = await evaluarAhora({ ...sano, ahoraMs: Date.parse('2026-12-21T15:26:00Z'), estadoPrev: b.dec.estadoSiNoSale });
  assert.equal(e.mail, null, 'a las 12:26 ART ya no');
  assert.equal(tocaResumen(null, Date.parse('2026-12-22T12:00:00Z')), true);
  assert.equal(lineaResumen([{ id: 'mendoza', nombre: 'Mendoza', n24: 0 }, { id: 'siga', nombre: 'SIGA', n24: null }], ['marca:mendoza']), 'Mendoza 0 ⚠ · SIGA ¿?');
});

/* ── EL FLUJO: evaluar → mandar (estado sólo si salió) y el latido ──────────────────────────────────────────────────── */

test('mandar: el estado con los episodios avisados se escribe SÓLO si el mail salió', async () => {
  const lect = lecturasSanas(AHORA, { mendoza: mendozaEnCero() });
  const v = JSON.parse(JSON.stringify(await evaluarAhora({ db: baseFalsa({ lecturas: lect }), almacen: r2Falso({ marcas: { mendoza: MARCA_MENDOZA } }), ahoraMs: AHORA })));
  const dir = tmp();
  await assert.rejects(ejecutarMandar(v, { enviar: async () => { throw new Error('SMTP 535'); }, cfg: {}, dirEstado: dir }));
  assert.equal(leerEstado(dir), null);
  const enviados = [];
  const r = await ejecutarMandar(v, { enviar: async (m) => { enviados.push(m); return { destinatarios: 1 }; }, cfg: { host: 'h' }, dirEstado: dir });
  assert.equal(r.enviado, true);
  assert.equal(enviados.length, 1);
  assert.ok(leerEstado(dir).episodios['marca:mendoza'].avisado);
  // la corrida siguiente con ese estado: nada nuevo
  const v2 = await evaluarAhora({ db: baseFalsa({ lecturas: lect }), almacen: r2Falso({ marcas: { mendoza: MARCA_MENDOZA } }), ahoraMs: AHORA + 0.5 * H, estadoPrev: leerEstado(dir) });
  assert.equal(v2.mail, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('el latido: una fila en registro_procesos (sólo cantidades); si falla, no corta', async () => {
  const db = baseFalsa();
  const v = await evaluarAhora({ db, almacen: r2Falso(), ahoraMs: AHORA });
  assert.deepEqual(await registrarLatido(db, { ok: true, resumen: v.resumen }), { registrado: true });
  assert.equal(db.latidos[0].proceso, PROCESO_LATIDO);
  assert.equal(db.latidos[0].resumen.redes.weatherlink.n24, 405);
  assert.doesNotMatch(JSON.stringify(db.latidos[0].resumen), /SA\d|estacion_id|https?:/);
  const r = await registrarLatido({ q: async () => { throw Object.assign(new Error('x'), { codigo: '42501' }); } }, { ok: true, resumen: {} });
  assert.deepEqual(r, { registrado: false, motivo: '42501' });
});

/* ── EL WORKFLOW (.txt) ─────────────────────────────────────────────────────────────────────────────────────────────── */

test('el workflow: cada 30 min, prendido por defecto, los secretos del granizo, tests antes, estado en caché', () => {
  const t = fs.readFileSync(path.join(RAIZ, 'vigia-estaciones', 'vigia-estaciones.workflow.yml.txt'), 'utf8');
  const activo = t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.match(activo, /^\s+- cron: '26,56 \* \* \* \*'/m);
  // [21/12] la condición del TRABAJO (los pasos de la cadena también dicen != 'no': no alcanza con encontrarla en cualquier lado)
  assert.match(activo, /^    if: \$\{\{ github\.event_name == 'workflow_dispatch' \|\| vars\.VIGIA_ESTACIONES_ON != 'no' \}\}$/m);
  for (const s of ['SATCHI_SMTP_HOST', 'SATCHI_SMTP_PORT', 'SATCHI_SMTP_USER', 'SATCHI_SMTP_PASS', 'SATCHI_VIGIA_DESTINO', 'SIPAN_PG_URL', 'R2_ACCOUNT_ID', 'R2_BUCKET']) {
    assert.match(activo, new RegExp('secrets\\.' + s + '\\b'), s);
  }
  assert.match(activo, /node --test vigia-estaciones\/test\/vigia-estaciones\.test\.mjs/);
  assert.match(activo, /restore-keys: vigia-estaciones-estado-/);
  assert.match(activo, /actions\/cache\/save@v4/);
  assert.match(activo, /permissions:\n\s+contents: read/);
  assert.doesNotMatch(activo, /contents: write/);
});

test('[21/12] la cadena: la corrida real se relanza en el próximo :26/:56; la seca, en su grupo y sin relanzar', () => {
  const t = fs.readFileSync(path.join(RAIZ, 'vigia-estaciones', 'vigia-estaciones.workflow.yml.txt'), 'utf8');
  const activo = t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.match(activo, /permissions:\n\s+contents: read\n\s+actions: write/);
  assert.match(activo, /run: gh workflow run vigia-estaciones -R "\$GITHUB_REPOSITORY" -f modo=real/);
  // los dos pasos nuevos: con always() (también si la evaluación falla), sólo la real y respetando el apagado
  const pasos = activo.split(/\n      - /).filter((p) => /^name: (Esperar el próximo turno|Relanzar la cadena)/.test(p));
  assert.equal(pasos.length, 2);
  for (const p of pasos) assert.match(p, /if: \$\{\{ always\(\) && vars\.VIGIA_ESTACIONES_ON != 'no' && \(github\.event_name == 'schedule' \|\| inputs\.modo == 'real'\) \}\}/);
  assert.ok(activo.indexOf('name: Esperar el próximo turno') < activo.indexOf('name: Relanzar la cadena'));
  assert.ok(activo.indexOf('actions/cache/save@v4') < activo.indexOf('name: Relanzar la cadena'), 'el estado se guarda antes de relanzar');
  // la seca, en otro grupo: no reemplaza la pendiente de la cadena
  assert.match(activo, /group: vigia-estaciones-\$\{\{ \(github\.event_name == 'workflow_dispatch' && inputs\.modo != 'real'\) && 'seco' \|\| 'real' \}\}/);
  const tope = Number((/timeout-minutes: (\d+)/.exec(activo) || [])[1]);
  assert.ok(tope >= 35 && tope <= 60, 'tope ' + tope);
  // la cuenta del turno, la MISMA del YAML: siempre el próximo :26 o :56, a no más de 30 min
  const m = /t=\$\(\( \(\(ahora - (\d+)\) \/ (\d+) \+ 1\) \* (\d+) \+ (\d+) \)\)/.exec(activo);
  assert.ok(m, 'la cuenta del turno');
  const [, a0, p, p2, a1] = m.map(Number);
  const turno = (ahora) => (Math.floor((ahora - a0) / p) + 1) * p2 + a1;
  const base = Date.UTC(2026, 11, 21, 16, 0, 0) / 1000;
  for (const [min, seg, esperado] of [[0, 0, 26], [25, 59, 26], [26, 0, 56], [26, 40, 56], [40, 0, 56], [56, 0, 86], [59, 0, 86]]) {
    const ahora = base + min * 60 + seg, t = turno(ahora);
    assert.equal((t - base) / 60, esperado, min + ':' + seg);
    assert.ok(t > ahora && t - ahora <= 1800);
  }
});

/* [30/12] LA LLUVIA DIARIA, APARTE: el INA de las 9 ART (285 vivas + 88 de lluvia diaria) */
test('[30/12] lluvia diaria: el mail y el latido la dicen aparte; no entra en la caída; la red de sólo lluvia dice 48 h', async () => {
  const l = lecturasSanas(AHORA);
  l.porRed.ina.datos = { ultimoDato: AHORA - H, n24: 285, serie: Array(7).fill(285), diaria: { n48: 88, serie: Array(6).fill(88) } };
  const v = await evaluarAhora({ db: baseFalsa({ lecturas: l }), almacen: r2Falso(), ahoraMs: AHORA });
  assert.match(v.mail.cuerpo, /INA: 285 en 24 h, mediana 7 días 285 · lluvia diaria: 88 en 48 h \(habituales 88\)/);
  assert.equal(v.resumen.redes.ina.diaria48, 88);
  assert.ok(!('diaria48' in v.resumen.redes.siga));
  assert.deepEqual(v.dec.nuevos, []);
  const solo = evaluarRed(POR_ID.ina, { datos: { ultimoDato: AHORA - H, n24: 10, serie: Array(6).fill(88), soloDiaria: true, diaria: { n48: 10, serie: Array(6).fill(88) } }, marca: null }, AHORA);
  assert.match(solo.condiciones[0].titulo, /10 estaciones en 48 h/);
  assert.equal(solo.diaria, undefined);
});

test('[30/12] la red que perdió las lecturas y sigue con la lluvia diaria: la caída queda abierta también después de 8 días, sin repetirse', () => {
  let estado = null; const avisos = [], cerrados = [];
  for (let dia = 0; dia <= 14; dia++) {                       // día 0: el primero sin ninguna lectura
    const t = AHORA + dia * 24 * H, serie = Array.from({ length: 7 }, (_, i) => (i + 1 > dia ? 285 : 0));
    const l = lecturasSanas(t, { ina: { datos: { ultimoDato: t - H, n24: 0, serie, diaria: { n48: 88, serie: Array(6).fill(88) } }, marca: null, estaciones: null } });
    for (const k of [0, 1]) {                                   // dos corridas por día: alcanza para cerrar un episodio
      const ev = evaluarTodo(REDES, l, t + k * H / 2);
      const dec = decidir({ ...ev, estadoPrev: estado, ahoraMs: t + k * H / 2 });
      avisos.push(...dec.nuevos.map((c) => c.clave)); cerrados.push(...dec.cerrados); estado = dec.estadoSiSale;
    }
    assert.ok(estado.episodios['caida:ina'], 'día ' + dia);
  }
  assert.deepEqual(avisos, ['caida:ina']); assert.deepEqual(cerrados, []);
});
