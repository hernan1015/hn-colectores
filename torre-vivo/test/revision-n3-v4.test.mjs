// Tests de la revisión n3 v4 de Codex (4.ª vuelta: #37 NO ENTRA por 2, #38 por 1, el mismo patrón).
// Cada test tiene su CONTROL NEGATIVO: con el código de 047ba33 (y 7a8ceb1 en #38), falla.
// Correr: node --test torre-vivo/test/revision-n3-v4.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escribirResumen, nombreResumen, leerNombre, claveDe } from '../lib/formato.mjs';
import { evaluarTorre, lineaDeBase, COBERTURA } from '../lib/fallas.mjs';
import { externosDeTorres } from '../lib/avisos.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { ronda } from '../robot-torres.mjs';
import { entorno, carpeta, serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H;
const T0 = Date.UTC(2018, 11, 1, 3, 0);             // 01/12/2018 00:00 ART
const FIN = T0 + 6 * DIA;
const BASE = lineaDeBase(serieSana(3, T0));
const AYER = '2018-12-06';
const evalua = (filas, abiertas = []) => evaluarTorre({ filas, ahoraMs: FIN + 5 * 60e3, base: BASE, red: { co2Mediodia: 402 }, abiertas,
  latido: { recibido: new Date(FIN).toISOString(), deriva_s: 0 }, estaciones: [{ dia: AYER, ta: 22, p: 0 }] });
// la fila que conserva el único valor válido: dentro de la ventana de cada falla
const mediodiaLocal = (t) => { const h = new Date(t - 3 * H).getUTCHours(); return h >= 12 && h <= 17; };
const fila = { 'deriva-co2': (t) => t === FIN - 7 * H, 'incoherente-ta': (t) => t === T0 + 5 * DIA + 12 * H, 'pluviometro': (t) => t === T0 + 5 * DIA + 12 * H };
assert.ok(mediodiaLocal(FIN - 7 * H));

// ───────── 1) cobertura válida, una sola regla para todas: un test por falla ─────────
for (const [codigo, { cols, min }] of Object.entries(COBERTURA)) {
  test(`v4 cobertura · ${codigo}: hay filas pero UNA sola medición válida de ${cols.join('/')} → no evaluada (mín. ${min}) y la abierta no se cierra · control: con la serie entera, evaluada`, () => {
    const queda = fila[codigo] || ((t) => t === FIN);
    const filas = serieSana(6, T0, (f, t) => { if (!queda(t)) for (const c of cols) f[c] = null; });
    for (const c of cols) assert.equal(filas.filter((f) => f[c] != null).length, 1);
    const r = evalua(filas, [codigo]);
    assert.ok(!r.evaluadas.includes(codigo), `${codigo} no puede figurar evaluada`);
    const ne = r.noEvaluadas.find((x) => x.codigo === codigo);
    if (!r.fallas.some((f) => f.codigo === codigo)) assert.ok(ne && /menos de \d+ mediciones válidas|faltan las columnas/.test(ne.motivo), JSON.stringify(ne));
    const prev = { incidentes: { [`torre:torre-a:${codigo}`]: { clave: `torre:torre-a:${codigo}`, desde: 'x', severidad: 'urgente', primeraSeveridad: 'urgente', titulo: 't', avisado: 'x' } }, historial: [] };
    assert.ok(vueltaIncidentes(prev, externosDeTorres([{ torre: 'torre-a', ...r }]), FIN).estado.incidentes[`torre:torre-a:${codigo}`], 'sigue abierta');
    // CONTROL
    // (v7: el pluviómetro se da por recuperado sólo si registró lluvia)
    const sana = serieSana(6, T0, codigo === 'pluviometro' ? (f, t) => { if (t === T0 + 5 * DIA + 12 * H) f.P = 1; } : null);
    assert.ok(evalua(sana, [codigo]).evaluadas.includes(codigo), `${codigo} con la serie entera`);
  });
}

test('v4 cobertura · la tabla cubre todas las fallas con columnas propias (las de fuera tienen su regla documentada)', () => {
  const fuera = ['callada', 'perdida-datos', 'reloj', 'reloj-deriva', 'cierre-cae', 'incoherente-satelite'];
  for (const c of ['analizador-ciego', 'sonico-ciego', 'gabinete-agua', 'gabinete-calor', 'bateria', 'carga-solar', 'lente-sucia']) assert.ok(COBERTURA[c], c);
  for (const c of fuera) assert.ok(!COBERTURA[c], c);
  for (const { min } of Object.values(COBERTURA)) assert.ok(min >= 3);
});

// ───────── 2) QC de ayer con la media hora previa como contexto ─────────
test('v4 QC · lluvia en la última media hora del día previo: la primera de ayer no es buena (97,9 %), sin contar la previa · control: sin esa lluvia, 100 % (con 047ba33 daba 100 % igual)', async () => {
  const pct = async (conLluvia) => {
    const c = carpeta();
    try {
      const filas = serieSana(3, T0, (f, t) => { if (conLluvia && t === T0 + 2 * DIA) f.P = 1.2; });
      for (const f of filas) await c.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', f.ms))), Buffer.from(escribirResumen('torre-a', [f])));
      const r = await ronda({ almacen: c.almacen, env: entorno({ 'torre-a': { alta: new Date(T0).toISOString() } }), ahoraMs: T0 + 3 * DIA + 10 * H, torres: ['torre-a'] });
      return Number(/datos buenos ayer: FC [\d.]+ %, LE ([\d.]+) %/.exec(r.lineas.join('\n'))[1]);
    } finally { c.borrar(); }
  };
  assert.equal(await pct(true), 97.9);
  assert.equal(await pct(false), 100);
});
