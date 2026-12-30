// HN AGRO · torre en vivo · EL SIMULADOR: dos torres sintéticas «en vivo» contra el receptor y el robot. USO INTERNO.
// Pedido del maker (canal 2026-12-22_1937):
//   · torre SANA: reproduce AR-CCa en vivo, con la red limpia. Tiene que pasar todos los días sin UN aviso (control negativo
//     del receptor y del robot de fallas).
//   · torre ENFERMA: la misma AR-CCa con cada falla metida a propósito, una por vez, con días sanos entre una y otra, más
//     duplicados y archivos rotos todo el tiempo. El robot tiene que encontrar CADA una con su nivel y dar «resuelto».
// Al final: el CAN sin huecos ni dobles (inventario contra lo esperado) y la tabla falla × detección.
//   node torre-vivo/simulador/simular.mjs [--ameriflux <ruta al CSV HH>] [--dias 30] [--crudo-seg 30] [--salida tabla.json]
// Sin --ameriflux usa la serie sintética (y lo dice).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { manejar } from '../lib/receptor.mjs';
import { almacenCarpetaConSubida } from '../lib/almacen.mjs';
import { nombreVariable, generarToken } from '../lib/credenciales.mjs';
import { faltantes } from '../lib/inventario.mjs';
import { ronda } from '../robot-torres.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { porDia } from '../lib/fallas.mjs';
import { leerAmeriflux, sintetica } from './fuente.mjs';
import { crearTorre } from './torre-sim.mjs';
import { MEDIA, H } from '../lib/formato.mjs';

const DIA = 24 * H;
export const INICIO_SOJA = Date.UTC(2018, 11, 1, 3, 0);      // 01/12/2018 00:00 ART: soja 2018/19 de AR-CCa

/** El calendario de fallas de la torre ENFERMA (días desde el inicio; horas locales). Con días sanos entre una y otra. */
export function calendario(t0) {
  const d = (dia, hora = 0) => t0 + dia * DIA + hora * H;
  return [
    { tipo: 'lente-sucia', desde: d(4), hasta: d(9), espera: ['lente-sucia'], nivel: 'visita' },
    { tipo: 'deriva-cero', desde: d(9, 12), hasta: d(14), espera: ['deriva-co2'], nivel: 'visita' },
    { tipo: 'sonico-inclinado', desde: d(14, 10), hasta: d(15, 10), espera: ['torre-inclinada'], nivel: 'urgente' },
    // el panel se desconecta: la batería baja ~0,2 V por día; sin arreglo se apagaría a los ~9,6 días
    { tipo: 'bateria-caida', desde: d(15, 12), hasta: d(21, 0), espera: ['bateria'], nivel: 'urgente', tambien: ['carga-solar', 'bateria-baja'], apagadoH: 9.6 * 24 },
    { tipo: 'agua-gabinete', desde: d(22, 6), hasta: d(23, 6), espera: ['gabinete-agua'], nivel: 'urgente', tambien: ['gabinete-humedo'] },
    { tipo: 'reloj-corrido', desde: d(23, 12), hasta: d(26, 12), espera: ['reloj-deriva'], nivel: 'visita' },
    { tipo: 'clavada-RH', desde: d(26, 18), hasta: d(27, 6), espera: ['clavada-RH'], nivel: 'visita' },
    { tipo: 'clavada-CO2', desde: d(27, 12), hasta: d(28, 0), espera: ['clavada-CO2'], nivel: 'urgente', tambien: ['deriva-co2'] },
    { tipo: 'corte-4g', nombre: 'corte de 4G corto (5 h)', desde: d(28, 8), hasta: d(28, 13), espera: ['callada'], nivel: 'comunicacion' },
    { tipo: 'corte-4g', nombre: 'corte de 4G largo (28 h)', desde: d(29, 12), hasta: d(30, 16), espera: ['callada'], nivel: 'urgente' },
    // dentro del corte largo la torre se reinicia y PIERDE SU COLA (el disco sigue): lo atrasado vuelve sólo por el pedido de pendientes
    { tipo: 'reinicio', desde: d(30, 10), hasta: d(30, 10.5), espera: [], nivel: null },
  ];
}

/** Lo que el robot SABE de afuera: la estación más cercana (por día) y la ET del satélite (escenas cada 8 días). */
function afueraDe(fuente) {
  const estaciones = porDia(fuente, { completos: true }).map((d) => ({ dia: d.dia, ta: d.filas.reduce((s, f) => s + (f.TA ?? 0), 0) / d.filas.length + 0.3, p: d.filas.reduce((s, f) => s + (f.P || 0), 0) }));
  const satelite = porDia(fuente, { completos: true }).filter((_, i) => i % 8 === 5).map((d) => ({ dia: d.dia, et: d.filas.reduce((s, f) => s + (f.LE ?? 0) * 1800, 0) / 2.45e6 * 1.1 }));
  return { estaciones, satelite };
}

export async function simular({ ameriflux = null, dias = 35, crudoSeg = 30, crudoHz = 20, t0 = INICIO_SOJA, dir = null, probRed = { duplicado: 0.05, roto: 0.03 } } = {}) {
  const fin = t0 + dias * DIA;
  const fuente = ameriflux ? leerAmeriflux(ameriflux, t0 - DIA, fin) : sintetica(t0 - DIA, fin);
  const carpeta = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'torre-sim-'));
  const almacen = almacenCarpetaConSubida(carpeta);
  const tokens = { 'sim-sana': generarToken(), 'sim-enferma': generarToken() };
  const cfgSim = { alta: new Date(t0).toISOString(), crudoHz, crudoSegundos: crudoSeg };      // el simulador genera horas de crudo REDUCIDAS (crudoSeg)
  const env = { TORRES_CONFIG: JSON.stringify({ 'sim-sana': cfgSim, 'sim-enferma': cfgSim }) };
  for (const [t, k] of Object.entries(tokens)) env[nombreVariable(t)] = crypto.createHash('sha256').update(k).digest('hex');
  const receptor = async (pedido, ms) => manejar(pedido, { almacen, env, ahoraMs: ms });
  receptor.subirFirmado = (url, buf, ms) => almacen.subirFirmado(url, buf, ms);

  const fallas = calendario(t0);
  const torres = [
    crearTorre({ id: 'sim-sana', token: tokens['sim-sana'], fuente, crudo: { hz: crudoHz, segundos: crudoSeg }, semilla: 11 }),
    crearTorre({ id: 'sim-enferma', token: tokens['sim-enferma'], fuente, fallas, crudo: { hz: crudoHz, segundos: crudoSeg }, semilla: 29, prob: probRed }),
  ];
  const afuera = { 'sim-sana': afueraDe(fuente), 'sim-enferma': afueraDe(fuente) };
  let memoria = {}, estado = null;
  const cache = new Map();
  const linea = [];            // los mails y las aperturas/cierres, en orden
  for (let ms = t0 + MEDIA; ms <= fin; ms += MEDIA) {
    for (const t of torres) { t.cerrar(ms); await t.enviar(ms, receptor); }
    const r = await ronda({ almacen, env, ahoraMs: ms + 5 * 60e3, memoria, cache, afuera });
    memoria = r.memoria;
    const prevInc = new Set(Object.keys((estado && estado.incidentes) || {}));
    const v = vueltaIncidentes(estado, r.externos, ms + 5 * 60e3);
    for (const k of Object.keys(v.estado.incidentes)) if (!prevInc.has(k)) linea.push({ ms, ev: 'abre', clave: k, severidad: v.estado.incidentes[k].severidad });
    for (const h of v.estado.historial.slice(((estado && estado.historial) || []).length)) linea.push({ ms, ev: 'cierra', clave: h.clave, severidad: h.peorSeveridad, avisado: !!h.avisado });
    for (const m of v.mails) linea.push({ ms, ev: m.tipo, clave: m.clave, severidad: m.severidad });
    estado = v.estado;
  }
  // el CAN al final: faltantes, dobles, sin-dato (con la última media hora ya mandada)
  const can = {};
  for (const t of torres) {
    const f = await faltantes(almacen, t.id, { desdeMs: t0, ahoraMs: fin + 10 * 60e3, crudo: crudoSeg > 0 });
    const claves = (await almacen.listar(`torres/${t.id}/`)).filter((k) => /\/(resumen|crudo)\//.test(k));
    can[t.id] = { esperados: f.esperados, presentes: f.presentes, faltan: f.faltan.length, parciales: f.parciales.length, sinDato: f.sinDato, dobles: claves.length - new Set(claves).size, archivos: claves.length, ...t.cuenta };
  }
  const tabla = armarTabla(fallas, linea, t0);
  const sana = linea.filter((l) => l.clave.startsWith('torre:sim-sana:'));
  const ajenasEnferma = linea.filter((l) => l.ev === 'abre' && l.clave.startsWith('torre:sim-enferma:') && !tabla.explicadas.has(l));
  if (!dir) fs.rmSync(carpeta, { recursive: true, force: true });
  return { fuente: ameriflux ? 'AmeriFlux FLUXNET HH real (AR-CCa)' : 'sintética (perfil diurno)', dias, desde: new Date(t0).toISOString(), can, tabla: tabla.filas,
    sana: { dias, avisos: sana.filter((l) => l.ev === 'aviso').length, incidentes: sana.filter((l) => l.ev === 'abre').length, detalle: sana.slice(0, 20) },
    enfermaNoExplicadas: ajenasEnferma.map((l) => ({ cuando: new Date(l.ms).toISOString(), clave: l.clave.split(':').pop(), severidad: l.severidad })), linea };
}

function armarTabla(fallas, linea, t0) {
  const explicadas = new Set();
  const filas = fallas.filter((f) => f.espera.length).map((f) => {
    const codigos = [...f.espera, ...(f.tambien || [])];
    // hasta 72 h después (las ventanas de 24-48 h tardan en limpiarse), o hasta la próxima falla que dé el mismo código
    const proxima = fallas.filter((g) => g !== f && g.desde > f.desde && g.espera.some((c) => codigos.includes(c))).map((g) => g.desde).sort((a, b) => a - b)[0] ?? Infinity;
    const enVentana = (l) => l.ms > f.desde && l.ms <= Math.min(f.hasta + 72 * H, proxima);
    const deEsta = linea.filter((l) => l.clave.startsWith('torre:sim-enferma:') && codigos.includes(l.clave.split(':').pop()) && enVentana(l));
    deEsta.filter((l) => l.ev === 'abre').forEach((l) => explicadas.add(l));
    const principal = deEsta.filter((l) => f.espera.includes(l.clave.split(':').pop()));
    const abre = principal.find((l) => l.ev === 'abre');
    const cierres = principal.filter((l) => l.ev === 'cierra');
    const peor = cierres.reduce((p, c) => (ORD[c.severidad] > ORD[p] ? c.severidad : p), abre ? abre.severidad : 'ninguno');
    const aviso = principal.find((l) => l.ev === 'aviso');
    const resuelto = peor === 'urgente' ? principal.some((l) => l.ev === 'resuelto' && l.ms >= f.hasta) : cierres.some((c) => c.ms >= f.hasta);
    const fin = principal.filter((l) => l.ev === 'cierra' && l.ms >= f.hasta)[0];
    const primeroUrg = principal.find((l) => (l.ev === 'aviso'));
    return { falla: f.nombre || f.tipo, esperado: f.nivel, obtenido: peor, deteccionH: abre ? Math.round((abre.ms - f.desde) / H * 10) / 10 : null,
      urgenteH: primeroUrg ? Math.round((primeroUrg.ms - f.desde) / H * 10) / 10 : null, resueltoH: fin ? Math.round((fin.ms - f.hasta) / H * 10) / 10 : null,
      margenApagadoH: f.apagadoH && primeroUrg ? Math.round(f.apagadoH - (primeroUrg.ms - f.desde) / H) : null, mails: deEsta.filter((l) => l.ev === 'aviso').length,
      resuelto, secundarias: [...new Set(deEsta.filter((l) => l.ev === 'abre' && !f.espera.includes(l.clave.split(':').pop())).map((l) => l.clave.split(':').pop() + ' (' + l.severidad + ')'))],
      ok: peor === f.nivel && resuelto && (f.nivel !== 'urgente' || deEsta.filter((l) => l.ev === 'aviso' && f.espera.includes(l.clave.split(':').pop())).length === 1) };
  });
  return { filas, explicadas };
}
const ORD = { ninguno: -1, comunicacion: 0, visita: 1, urgente: 2 };

function arg(n) { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; }
if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const t = Date.now();
  simular({ ameriflux: arg('--ameriflux'), t0: arg('--desde') ? Date.parse(arg('--desde')) : INICIO_SOJA, dias: Number(arg('--dias') || 35), crudoSeg: Number(arg('--crudo-seg') ?? 30) }).then((r) => {
    const { linea, ...sinLinea } = r;
    console.log(JSON.stringify(sinLinea, null, 1));
    console.log(`(${Math.round((Date.now() - t) / 1000)} s)`);
    const s = arg('--salida'); if (s) fs.writeFileSync(s, JSON.stringify(r, null, 1));
  }).catch((e) => { console.error(e); process.exit(1); });
}
