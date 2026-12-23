// HN AGRO · torre en vivo · simulador · LA TORRE (instrumentos, fallas, memoria local y envío). USO INTERNO.
// Cada media hora la torre: «mide» (la fila de la fuente + los diagnósticos, con las fallas activas), cierra el resumen,
// cada hora cierra el crudo sintético de alta frecuencia, guarda todo en su MEMORIA y empuja la COLA al receptor.
// Si la red no anda, la cola espera. Al volver la red (o una vez por hora) pide los PENDIENTES y reenvía lo atrasado;
// lo que no tiene en la memoria lo declara «sin dato».
import { escribirResumen, escribirCrudo, nombreResumen, nombreCrudo, sha256, MEDIA, H } from '../lib/formato.mjs';
import { MAX_DIRECTO } from '../lib/receptor.mjs';

// ---------- las FALLAS que se pueden inyectar (una función por falla: modifica la fila o el estado de la torre) ----------
const rampa = (ms, f, horasHasta) => Math.min(1, (ms - f.desde) / (horasHasta * H));
export const EFECTOS = {
  'lente-sucia': (fila, ms, f) => { fila.SIGNAL_IRGA = Math.min(fila.SIGNAL_IRGA, 96 - 24 * rampa(ms, f, 72)); },
  'deriva-cero': (fila, ms, f) => { fila.CO2 = fila.CO2 == null ? null : fila.CO2 + 15 * rampa(ms, f, 96); },
  'sonico-inclinado': (fila) => { fila.W_MEAN = fila.WS == null ? null : fila.WS * Math.tan((0.5 + 4) * Math.PI / 180) + fila._wRuido; },
  'bateria-caida': (fila, ms, f, est) => { est.panelDesconectado = true; },
  'agua-gabinete': (fila, ms, f) => { fila.RH_GABINETE = Math.min(97, 40 + 55 * rampa(ms, f, 1)); },
  'reloj-corrido': (fila, ms, f, est) => { est.derivaReloj = 4 * (ms - f.desde) / (24 * H); },
  // el RH se clava en un valor NO saturado: clavado en 100 % no se distingue de una niebla (limitación anotada en TORRE-EN-VIVO.md)
  'clavada-RH': (fila, ms, f, est) => { if (est.clavadaRH == null) est.clavadaRH = fila.RH != null && fila.RH < 99 ? fila.RH : 80.25; fila.RH = est.clavadaRH; },
  'clavada-CO2': (fila, ms, f, est) => { if (est.clavadaCO2 == null) est.clavadaCO2 = fila.CO2; fila.CO2 = est.clavadaCO2; },
};
/** Las fallas de RED (no tocan la medición: tocan el envío). */
export const RED = ['corte-4g', 'duplicados', 'rotos'];

function azar(semilla) { let s = semilla >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/**
 * Una torre simulada. opciones = { id, token, fuente: [filas], fallas: [{ tipo, desde, hasta }], crudo: { hz, segundos }, semilla,
 *   prob: { duplicado, roto } }   (fallas de red: tipo 'corte-4g' con desde/hasta; 'duplicados' y 'rotos' usan prob)
 */
export function crearTorre({ id, token, fuente, fallas = [], crudo = { hz: 20, segundos: 30 }, semilla = 1, prob = { duplicado: 0, roto: 0 } }) {
  const rnd = azar(semilla);
  const porMs = new Map(fuente.map((f) => [f.ms, f]));
  const memoria = new Map();           // nombre → bytes (el disco de la torre)
  const cola = new Set();              // nombres sin confirmar
  const est = { soc: 0.95, derivaReloj: 0, panelDesconectado: false, apagada: false, ultimaRedOk: true, ultimoPendientes: 0, clavadaRH: null, clavadaCO2: null };
  const cuenta = { enviados: 0, rechazos: 0, duplicadosEnviados: 0, cortesIntentos: 0, sinDato: 0, pedidosAtrasados: 0, reenviadosPorPendientes: 0 };
  const activa = (tipo, ms) => fallas.some((f) => f.tipo === tipo && ms > f.desde && ms <= f.hasta);
  const hayRed = (ms) => !fallas.some((f) => f.tipo === 'corte-4g' && ms > f.desde && ms <= f.hasta);

  function medir(ms) {
    const s = porMs.get(ms);
    if (!s) return null;
    const fila = { ...s, _wRuido: (rnd() - 0.5) * 0.01 };
    const lluvia = (s.P || 0) > 0;
    fila.W_MEAN = fila.WS == null ? null : fila.WS * Math.tan(0.5 * Math.PI / 180) + fila._wRuido;
    fila.SIGNAL_IRGA = lluvia ? 55 + 10 * rnd() : 95 + 2 * rnd();
    fila.DIAG_IRGA_FRAC = lluvia ? 0.2 : 0;
    fila.DESCARTES_SONIC_FRAC = lluvia ? 0.12 : 0.005 * rnd();
    fila.FC_SSITC_TEST = 0;
    fila.T_GABINETE = (s.TA ?? 20) + 4 + (s.SW_IN || 0) / 100;
    fila.RH_GABINETE = 28 + 4 * rnd();
    est.panelDesconectado = false;
    for (const f of fallas) if (EFECTOS[f.tipo] && ms > f.desde && ms <= f.hasta) EFECTOS[f.tipo](fila, ms, f, est);
    if (!fallas.some((f) => f.tipo === 'reloj-corrido' && ms > f.desde && ms <= f.hasta)) est.derivaReloj = 0.2 * (rnd() - 0.5);
    for (const k of ['clavadaRH', 'clavadaCO2']) if (!fallas.some((f) => 'clavada' + f.tipo.slice(8) === k && ms > f.desde && ms <= f.hasta)) est[k] = null;
    // energía: panel de ~300 W (pico ~18 A), consumo ~0,9 A, batería de 200 Ah (dimensionada para el invierno de AR-CCa)
    const carga = est.panelDesconectado ? 0 : Math.min(18, 18 * (s.SW_IN || 0) / 1000) * (est.soc >= 1 ? 0.15 : 1);
    est.soc = Math.max(0, Math.min(1, est.soc + (carga - 0.9) * 0.5 / 200));
    fila.I_CARGA = Math.round(carga * 100) / 100;
    fila.V_BAT = Math.round((11.3 + 1.6 * est.soc + (carga > 0.5 ? 0.4 : 0)) * 100) / 100;
    fila.DERIVA_RELOJ_S = Math.round(est.derivaReloj * 10) / 10;
    est.apagada = fila.V_BAT < 11.5;
    delete fila._wRuido;
    return fila;
  }

  /** El crudo sintético de una hora: w, T, q y c con las covarianzas que dan H, LE y FC del resumen. */
  function crudoDeHora(ini, filasHora) {
    const n = Math.round(crudo.hz * crudo.segundos);
    const rows = [];
    for (let k = 0; k < n; k++) {
      const f = filasHora[Math.min(filasHora.length - 1, Math.floor(k / n * filasHora.length))] || {};
      const us = Math.max(0.05, f.USTAR ?? 0.2), sw = 1.25 * us, su = 2.5 * us;
      const w = gauss(rnd) * sw;
      const ta = f.TA ?? 20, rho = 1.2;
      const kT = (f.H ?? 0) / (rho * 1005) / (sw * sw), kq = ((f.LE ?? 0) / 2.45e6 / 0.018 * 1000) / 41.6 / (sw * sw), kc = ((f.FC ?? 0) / 41.6) / (sw * sw);
      const ang = ((f.WD ?? 0) + 180) * Math.PI / 180;
      rows.push([(k / crudo.hz).toFixed(2), ((f.WS ?? 2) * Math.sin(ang) + gauss(rnd) * su).toFixed(3), ((f.WS ?? 2) * Math.cos(ang) + gauss(rnd) * su).toFixed(3), w.toFixed(3),
        (ta + kT * w + gauss(rnd) * 0.2).toFixed(3), ((f.CO2 ?? 400) * 0.0416 + kc * w + gauss(rnd) * 0.005).toFixed(4), ((f.H2O ?? 15) * 41.6 / 1000 * 1000 / 1000 + kq * w + gauss(rnd) * 0.01).toFixed(4),
        '0', '0', String(Math.round(f.SIGNAL_IRGA ?? 96))]);
    }
    return escribirCrudo(id, ini, crudo.hz, rows);
  }

  const filasHora = [];
  /** Una media hora de la torre (ms = fin). Genera y guarda; no envía. */
  function cerrar(ms) {
    if (fallas.some((f) => f.tipo === 'reinicio' && ms > f.desde && ms <= f.hasta)) cola.clear();   // se reinició: perdió la cola (la memoria en disco sigue)
    const fila = medir(ms);
    if (!fila || est.apagada) return;      // apagada: no mide (hueco REAL: lo declarará «sin dato»)
    const n = nombreResumen(id, ms);
    memoria.set(n, Buffer.from(escribirResumen(id, [{ ...fila, TIMESTAMP_START: sello12(ms - MEDIA), TIMESTAMP_END: sello12(ms) }])));
    cola.add(n);
    filasHora.push(fila);
    if (ms % H === 0 && crudo.segundos > 0) {
      const ini = ms - H, nc = nombreCrudo(id, ini);
      memoria.set(nc, crudoDeHora(ini, filasHora.splice(0)));
      cola.add(nc);
    }
  }

  /** Empuja la cola por `red` (la del simulador: puede cortar, duplicar o romper). */
  async function enviar(ms, receptor) {
    if (est.apagada) return;
    const red = hayRed(ms);
    if (!red) { cuenta.cortesIntentos++; est.ultimaRedOk = false; return; }
    const cab = { 'x-torre': id, authorization: 'Bearer ' + token, 'x-hora-torre': String(ms + est.derivaReloj * 1000) };
    const volvio = !est.ultimaRedOk;
    est.ultimaRedOk = true;
    await receptor({ metodo: 'POST', ruta: '/torre/v1/latido', headers: cab, cuerpo: Buffer.from(JSON.stringify({ cola: cola.size })) }, ms);
    if (volvio || ms - est.ultimoPendientes >= H) {
      est.ultimoPendientes = ms;
      // el inventario va PAGINADO desde el último punto confirmado: se sigue `siguiente` hasta `completo`
      let query = {};
      for (let pagina = 0; pagina < 50; pagina++) {
        const p = await receptor({ metodo: 'GET', ruta: '/torre/v1/pendientes', query, headers: cab }, ms);
        if (p.status !== 200) break;
        if (!pagina) cuenta.pedidosAtrasados++;
        const sinDato = [];
        for (const n of p.cuerpo.faltan || []) {
          // un PARCIAL ya mandado: la torre no tiene nada mejor que el que mandó → lo declara sin dato (hueco real, aparte)
          if (memoria.has(n) && !(p.cuerpo.parciales || []).includes(n)) { if (!cola.has(n)) cuenta.reenviadosPorPendientes++; cola.add(n); }
          else if (!esFuturo(n, ms) && !cola.has(n)) sinDato.push(n);
        }
        if (sinDato.length) { cuenta.sinDato += sinDato.length; await receptor({ metodo: 'POST', ruta: '/torre/v1/sin-dato', headers: cab, cuerpo: Buffer.from(JSON.stringify({ nombres: sinDato })) }, ms); }
        if (p.cuerpo.completo || !p.cuerpo.hay_mas) break;
        query = Object.fromEntries(Object.entries(p.cuerpo.siguiente || {}).filter(([, v]) => v).map(([k, v]) => ['desde_' + k, v]));   // incluye los «terminado»
      }
    }
    for (const n of [...cola].sort()) {
      const buf = memoria.get(n);
      let cuerpo = buf;
      if (prob.roto && rnd() < prob.roto) { cuerpo = Buffer.from(buf); cuerpo[Math.floor(rnd() * cuerpo.length)] ^= 0x20; }
      let res;
      if (buf.length > MAX_DIRECTO) {
        const s = await receptor({ metodo: 'POST', ruta: '/torre/v1/subida', headers: cab, cuerpo: Buffer.from(JSON.stringify({ nombre: n, sha256: sha256(buf), bytes: buf.length })) }, ms);
        if (s.status !== 200) continue;
        await receptor.subirFirmado(s.cuerpo.url, cuerpo, ms);
        res = await receptor({ metodo: 'POST', ruta: '/torre/v1/confirmar', headers: cab, cuerpo: Buffer.from(JSON.stringify({ nombre: n, sha256: sha256(buf) })) }, ms);
      } else res = await receptor({ metodo: 'POST', ruta: '/torre/v1/archivo', query: { nombre: n }, headers: { ...cab, 'x-sha256': sha256(buf) }, cuerpo }, ms);
      cuenta.enviados++;
      if (res.status === 422) { cuenta.rechazos++; continue; }                    // roto: queda en la cola
      if (res.status >= 500) continue;
      if (prob.duplicado && rnd() < prob.duplicado) { cuenta.duplicadosEnviados++; continue; }   // se perdió la respuesta: lo va a volver a mandar
      if (res.status === 200 || res.status === 201 || res.status === 202 || res.status === 409) { cola.delete(n); if (res.status === 202) cuenta.parciales = (cuenta.parciales || 0) + 1; }
    }
  }
  return { id, cerrar, enviar, memoria, cola, est, cuenta, activa };
}

const esFuturo = (n, ms) => { const m = /_(\d{12})\./.exec(n); if (!m) return false; const s = m[1]; const t = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12)); return t > ms - (n.includes('_crudo_') ? H : 0); };
const p2 = (n) => String(n).padStart(2, '0');
const sello12 = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}`; };
function gauss(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
