// node --test estaciones-privadas/ronda-paralela.test.mjs
// [30/12] EL SIGA Y WEATHERLINK A LA VEZ, con un pedido cada 4 s POR SERVIDOR. Corre ronda.mjs entero, en su proceso, con el reloj
// y los servidores de simulador.mjs (ningún pedido sale a internet), y mide los intervalos reales de cada servidor.
//   RONDA_RAIZ=<otra copia del repo> mide otra ronda.mjs (así salió la duración de antes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crearRitmo, rotar, PASO_MS, TANDA_MS, PAUSA_MS } from './ritmo.mjs';
import { leer as leerWl, abrir } from '../estaciones-parseo/fuentes/weatherlink.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = process.env.RONDA_RAIZ || path.join(DIR, '..');
const SIM = pathToFileURL(path.join(DIR, 'simulador.mjs')).href;
const WL = 'www.weatherlink.com', SIGA = 'siga.inta.gob.ar', MIN = 60e3;
const T = (s) => Date.parse(s);
const CON_SERIE = T('2026-01-10T12:11:00Z'), SIN_SERIE = T('2026-01-10T13:11:00Z');

/** Un proceso de ronda.mjs. `de` = el resultado anterior (sigue su reloj y su R2). */
function correr({ ahora, config = {}, de = null, args = [], raiz = RAIZ }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ronda-')), f = path.join(d, 'estado.json');
  try {
    fs.writeFileSync(f, JSON.stringify({ ahora: ahora ?? de.ahora, r2: de ? de.r2 : {}, config }));
    const r = spawnSync(process.execPath, ['--import', SIM, path.join(raiz, 'estaciones-privadas', 'ronda.mjs'), ...args], { encoding: 'utf8', timeout: 120000,
      env: { ...process.env, SIM_ESTADO: f, R2_ACCOUNT_ID: 'prueba', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x', R2_BUCKET: 'prueba' } });
    const e = JSON.parse(fs.readFileSync(f, 'utf8'));
    const de_ = (h) => e.pedidos.filter((p) => p.host === h);
    const claves = (pref) => Object.keys(e.r2).filter((k) => k.startsWith('estaciones-internas/' + pref));
    return { ...e, codigo: r.status, error: r.stderr, resumen: JSON.parse(r.stdout.trim().split('\n').pop() || 'null'), de: de_, claves,
      min: (e.ahora - (ahora ?? de.ahora)) / MIN,
      filasWl: () => claves('weatherlink/2026').flatMap((k) => e.r2[k].trim().split('\n').map((x) => JSON.parse(x))),
      partesSiga: () => { const k = claves('siga/2026'); return k.length ? Object.keys(JSON.parse(e.r2[k.at(-1)]).partes) : null; } };
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
}
/** Las faltas al ritmo de una lista de pedidos: dos a la vez en un servidor, o menos de 4 s entre el fin de uno y el que sigue. */
function faltas(pedidos) {
  const por = {}, mal = [];
  for (const p of pedidos) (por[p.host] ||= []).push(p);
  for (const [h, l] of Object.entries(por)) {
    l.sort((a, b) => a.ini - b.ini);
    for (let i = 1; i < l.length; i++) if (l[i].ini - l[i - 1].fin < PASO_MS) mal.push(`${h}: ${l[i].ini - l[i - 1].fin} ms`);
    // las tandas: nunca más de TANDA_MS (y un pedido) sin una pausa
    let t0 = l[0].ini;
    for (let i = 1; i < l.length; i++) { if (l[i].ini - l[i - 1].fin >= PAUSA_MS) t0 = l[i].ini; else if (l[i].ini - t0 > TANDA_MS + 2 * PASO_MS) { mal.push(`${h}: tanda sin pausa`); t0 = l[i].ini; } }
  }
  return mal;
}
function sana(r, nombre = '') {
  assert.equal(r.codigo, 0, nombre + ' ' + r.error);
  assert.equal(r.colgado, false);
  assert.deepEqual(faltas(r.pedidos), [], nombre);
  const marca = JSON.parse(r.r2[r.claves('_rondas/').at(-1)]);
  for (const k of marca.claves) if (r.puts.includes(k)) assert.equal(r.puts.filter((x) => x === k).length, 1, 'un solo PUT por archivo: ' + k);
  assert.ok(marca.resumen, 'la marca final está');
  return marca;
}

test('con la serie del SIGA: van a la vez, cada servidor a su ritmo, y WeatherLink se lee entera dentro del tope', () => {
  const r = correr({ ahora: CON_SERIE });
  const marca = sana(r);
  assert.equal(r.resumen.weatherlink.leidas, 414);
  assert.equal(r.resumen.weatherlink.tope, false);
  assert.equal(r.resumen.siga.horario.con_datos, 120);
  assert.ok(r.min < 46, r.min + ' min');
  const s = r.de(SIGA), w = r.de(WL);
  assert.ok(w.some((p) => p.ini > s[0].ini && p.fin < s.at(-1).fin), 'se solapan en el tiempo');
  assert.equal(marca.claves.filter((k) => /\/(siga|weatherlink)\//.test(k)).length, 2);
});

test('sin la serie, la ronda queda igual de sana', () => {
  const r = correr({ ahora: SIN_SERIE });
  sana(r);
  assert.equal(r.resumen.weatherlink.leidas, 414);
  assert.equal(r.resumen.siga.horario.pedidas, 0);
});

test('un 403 o un 429 frena sólo a ese servidor: ni un pedido más, y la otra guarda todo', () => {
  const a = correr({ ahora: CON_SERIE, config: { corte: { [WL]: { desde: 101, status: 403 } } } });
  sana(a);
  assert.equal(a.de(WL).length, 101);
  assert.equal(a.filasWl().length, 99);                                 // el índice y 99 estaciones
  assert.equal(a.partesSiga().length, 121);
  assert.equal(JSON.parse(a.r2['estaciones-internas/weatherlink/_cortes.json']).seguidos, 1);
  assert.equal(a.claves('siga/_cortes').length, 0);
  const b = correr({ ahora: CON_SERIE, config: { corte: { [SIGA]: { desde: 50, status: 429 } } } });
  sana(b);
  assert.equal(b.de(SIGA).length, 50);
  assert.equal(b.puts.filter((k) => k.endsWith('siga/_cortes.json')).length, 1, 'la marca del SIGA, una sola vez');
  assert.equal(b.partesSiga().length, 48);                              // lo que llegó entero: el listado y 47 series
  assert.equal(b.filasWl().length, 414);
});

test('si una falla (un pedido que no contesta, o R2 al guardar), la otra guarda lo suyo y la ronda termina bien', () => {
  const a = correr({ ahora: CON_SERIE, config: { cuelga: { [SIGA]: 30 } } });
  sana(a);
  assert.equal(a.resumen.siga, 'error timeout');
  assert.equal(a.partesSiga(), null, 'nada a medias');
  assert.equal(a.filasWl().length, 414);
  for (const [cae, queda] of [['siga/2026', 'weatherlink'], ['weatherlink/2026', 'siga'], ['weatherlink/indices', 'siga']]) {
    const r = correr({ ahora: CON_SERIE, config: { r2Falla: cae } });
    sana(r, cae);
    assert.equal(r.resumen[cae.split('/')[0]].startsWith('error'), true);
    assert.equal(r.claves(queda + '/2026').length, 1, cae);
  }
});

test('el tope de 50 min corta a las dos, aborta lo que está en vuelo y guarda lo que llegó entero', () => {
  const r = correr({ ahora: CON_SERIE, config: { ms: { [WL]: 9000, [SIGA]: 40000 } } });
  sana(r);
  assert.ok(r.min <= 50.2, r.min + ' min');
  const limite = CON_SERIE + 50 * MIN;
  for (const p of r.pedidos) assert.ok(p.ini < limite && p.fin <= limite, 'ningún pedido pasa el tope');
  assert.equal(r.resumen.weatherlink.tope, true);
  assert.deepEqual(r.resumen.tope, ['siga']);
  const filas = r.filasWl();
  assert.ok(filas.length > 100 && filas.length < 414);
  assert.equal(leerWl(abrir(r.r2[r.claves('weatherlink/2026')[0]])).lecturas.length, filas.length, 'el parseo las lee todas');
  assert.ok(r.partesSiga().length > 20 && r.partesSiga().length < 121);
  // los dos colgados justo antes del tope: tampoco se pasa ni queda una promesa suelta
  const c = correr({ ahora: CON_SERIE, config: { ms: { 'alerta.ina.gob.ar': 80000, 'www.hidraulica.gob.ar': 85000 }, cuelga: { [WL]: 2, [SIGA]: 3 } } });
  sana(c, 'colgados');
  assert.ok(c.min <= 50.2, c.min + ' min');
});

test('entre procesos: la mini de heladas y la ronda siguiente, pegadas a la anterior, tampoco adelantan un pedido', () => {
  const julio = T('2026-07-10T06:11:00Z');
  const cfg = { siga: 420, wl: 5 };                                      // el SIGA es lo último que pide la ronda
  const a = correr({ ahora: julio, config: cfg });
  const b = correr({ de: a, config: cfg, args: ['--helada'] });
  const c = correr({ de: b, config: cfg, args: ['--helada'] });
  assert.equal(b.resumen.helada, 'hecha');
  assert.ok(b.de(SIGA).length === 2 && c.de(SIGA).length === 2);
  assert.deepEqual(faltas([...a.pedidos, ...b.pedidos, ...c.pedidos]), []);
});

test('la rotación: con el tope cortando, no son siempre las mismas; en un día se leen todas; la lista no pierde a nadie', () => {
  const l = Array.from({ length: 414 }, (_, i) => i);
  const veces = Array(414).fill(0);
  for (let k = 0; k < 8; k++) { const r = rotar(l, CON_SERIE + k * 3 * 3600e3); assert.deepEqual([...r].sort((a, b) => a - b), l); for (const i of r.slice(374)) veces[i]++; }
  assert.ok(Math.max(...veces) <= 2, 'perdidas como mucho 2 veces de 8: ' + Math.max(...veces));
  assert.deepEqual(rotar([], CON_SERIE), []);
  const cfg = { ms: { [WL]: 1500 } };
  const falta = (r) => { const s = new Set(r.filasWl().map((x) => x.id)); return l.map((i) => 'prueba-' + i).filter((i) => !s.has(i)); };
  const a = falta(correr({ ahora: CON_SERIE, config: cfg })), b = falta(correr({ ahora: CON_SERIE + 3 * 3600e3, config: cfg }));
  assert.ok(a.length > 10 && b.length > 10, 'el escenario tiene que recortar');
  assert.deepEqual(a.filter((x) => b.includes(x)), []);
});

test('ritmo.mjs solo: pedidos amontonados al mismo servidor, redirecciones y mayúsculas hacen la misma cola', async () => {
  let t = 0; const reg = [];
  const r = crearRitmo({ ahora: () => t, dormir: async (ms) => { t += ms; }, fetchFn: async (url) => {
    const p = { host: new URL(url).hostname, ini: t }; reg.push(p); await null; t += 700; p.fin = t;
    return url.endsWith('/r') ? new Response(null, { status: 302, headers: { location: '/final' } }) : new Response('ok'); } });
  const x = await Promise.all(['https://a.invalid/1', 'https://A.invalid/2', 'http://a.invalid:8080/3', 'https://a.invalid/r'].map((u) => r.pedir(u)));
  assert.equal(await x[3].text(), 'ok');
  assert.equal(reg.length, 5);
  assert.deepEqual(faltas(reg), []);
});

test('no hay otra forma de pedir: ronda.mjs no usa fetch ni duerme por su cuenta', () => {
  const src = fs.readFileSync(path.join(DIR, 'ronda.mjs'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /\bfetch\b|setTimeout|node:https?|undici/);
  assert.equal((src.match(/crearRitmo\(/g) || []).length, 1, 'un solo ritmo por proceso');
});

test('control negativo: cada pieza, rota, se nota en lo medido', () => {
  const mutar = (archivo, de, a) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mut-'));
    for (const c of ['estaciones-privadas', 'sipan-alto-valle/lib']) fs.cpSync(path.join(DIR, '..', c), path.join(d, c), { recursive: true });
    const f = path.join(d, 'estaciones-privadas', archivo), s = fs.readFileSync(f, 'utf8');
    assert.ok(s.includes(de), 'el mutante no se aplicó: ' + de);
    fs.writeFileSync(f, s.replace(de, () => a));
    return d;
  };
  const con = (m, f) => { const raiz = mutar(...m); try { f(raiz); } finally { fs.rmSync(raiz, { recursive: true, force: true }); } };
  con(['ritmo.mjs', 'turno = s.fin + PASO_MS;', 'turno = s.fin + 3000;'], (raiz) => assert.ok(faltas(correr({ ahora: CON_SERIE, raiz }).pedidos).length > 100));
  con(['ritmo.mjs', 'turno += PAUSA_MS;', ''], (raiz) => assert.ok(faltas(correr({ ahora: CON_SERIE, raiz }).pedidos).some((x) => /tanda/.test(x))));
  // dos lecturas del SIGA a la vez, sin cola: se pisan; CON la cola, el mismo disparate queda en fila
  const dos = ["await Promise.all([redes(['siga']), weatherlink()]);", "await Promise.all([redes(['siga']), redes(['siga']), weatherlink()]);"];
  con(['ronda.mjs', ...dos], (raiz) => {
    assert.deepEqual(faltas(correr({ ahora: CON_SERIE, raiz }).pedidos), []);
    const f = path.join(raiz, 'estaciones-privadas', 'ritmo.mjs');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('const p = s.cola.then(() => uno(s, url, opciones));', 'const p = uno(s, url, opciones);'));
    assert.ok(faltas(correr({ ahora: CON_SERIE, raiz }).pedidos).length > 50);
  });
  // una detrás de la otra: vuelve a recortar WeatherLink
  con(['ronda.mjs', dos[0], "await redes(['siga']); await weatherlink();"], (raiz) => {
    const r = correr({ ahora: CON_SERIE, raiz });
    assert.ok(r.resumen.weatherlink.tope && r.resumen.weatherlink.leidas < 414);
  });
  // sin vaciar(), la mini que sigue adelanta su pedido
  con(['ritmo.mjs', 'await hasta(s.fin + PASO_MS); }));', '; }));'], (raiz) => {
    const cfg = { siga: 420, wl: 5 };
    const a = correr({ ahora: T('2026-07-10T06:11:00Z'), config: cfg, raiz }), b = correr({ de: a, config: cfg, args: ['--helada'], raiz });
    assert.ok(faltas([...a.pedidos, ...b.pedidos]).some((x) => x.startsWith(SIGA)));
  });
  // el corte sin memoria no se nota en un lazo que ya corta solo: se prueba en la cola
  con(['ritmo.mjs', 'limite - ahora())', 'Infinity)'], (raiz) => assert.ok(correr({ ahora: CON_SERIE, config: { ms: { [WL]: 25000 }, cuelga: { [SIGA]: 3 } }, raiz }).pedidos.some((p) => p.fin > CON_SERIE + 50 * MIN)));
});

test('la cola recuerda el corte: después de un 429 no sale ningún pedido más a ese servidor, y sí a los otros', async () => {
  let t = 0; const reg = [];
  const r = crearRitmo({ ahora: () => t, dormir: async (ms) => { t += ms; }, fetchFn: async (url) => { reg.push(url); return new Response('', { status: url.includes('//a.') ? 429 : 200 }); } });
  const x = await Promise.allSettled(['https://a.invalid/1', 'https://a.invalid/2', 'https://b.invalid/1'].map((u) => r.pedir(u)));
  assert.deepEqual(x.map((y) => y.value?.status ?? y.reason.codigo), [429, 'cortado', 200]);
  assert.deepEqual(reg, ['https://a.invalid/1', 'https://b.invalid/1']);
});
