// HN AGRO · vigía de estaciones · LAS REGLAS (puras: sin red, sin base, con el reloj inyectado). USO INTERNO.
// Pedido de local 2026-12-21_1040 (orden del maker: «esto ya pasó varias veces, no quiero que pase más»): Mendoza estuvo
// frenada del 18/12 al 21/12 por su marca de cortes y ningún vigía lo dijo.
//
// Por cada red (lib/redes.mjs) hay TRES condiciones, cada una es un EPISODIO con su clave `<tipo>:<red>`:
//   · sin-dato → no llegó un dato NUEVO en más de max(SIN_DATO_MIN_H, RONDAS_SIN_DATO × cadencia) horas;
//   · caida    → las estaciones que reportaron en las últimas 24 h son menos que la mediana de los 7 días anteriores
//                × (1 − CAIDA_MAX), con al menos CAIDA_MIN_ESTACIONES menos (o cero): con 5 estaciones, una sola menos
//                (−20 %) no avisa y dos (−40 %) sí; con 400, hacen falta más de 120 menos;
//     [30/12] la lluvia diaria va aparte (`diaria`, 48 h) y no entra en esa cuenta, salvo en una red que sólo informe eso;
//   · marca    → la marca de cortes de R2 (estaciones-privadas/cortes.mjs) está PUESTA hace más de MARCA_MAX_H horas.
// Y dos globales: sin-lectura:base y sin-lectura:r2 (el vigía no pudo leer; no es «sin dato»).
// [21/12 · pedido de local 1443: la 45 de SIPAN callada desde el 12/12 y ningún vigía lo dijo] POR ESTACIÓN, en las redes con
// `porEstacion` y en las estaciones clave: estacion:<red>:<id> → una estación HABITUAL (dato en al menos ACTIVA_DIAS_MIN de los
// últimos VENTANA_ESTACION_DIAS días) sin dato hace más de CALLADA_H horas. No se evalúa mientras la red entera tenga
// sin-dato o caída (eso ya lo dice el episodio de la red; si no, llegaría un aviso por cada estación). Una estación que deja
// de ser habitual (callada tanto que sale de la ventana) no se evalúa más: su episodio queda abierto tal cual, sin repetir.
//
// UN MAIL POR EPISODIO: el estado (qué episodios están abiertos y cuáles ya se avisaron) va de una corrida a la otra en la
// caché de Actions. Un episodio se avisa UNA vez; se cierra cuando la condición falta AUSENTE_PARA_CERRAR corridas seguidas
// (una hora, con el vigía cada 30 min), y si vuelve a pasar es un episodio nuevo y avisa otra vez. Si el mail no sale, el
// episodio queda sin avisar y la corrida siguiente lo reintenta («al menos una vez», como el respaldo de la 132).
// Una red que esta corrida no pudo evaluar (la base o R2 no contestaron) conserva sus episodios tal cual.
//
// EL RESUMEN DIARIO (junto al del granizo, de RESUMEN_DESDE_HORA_AR a RESUMEN_HASTA_HORA_AR ART): una línea por red con las
// estaciones de las últimas 24 h y ⚠ en las que tienen un episodio abierto. Una vez por día argentino.
import { marcaPuestaDesde } from '../../estaciones-privadas/cortes.mjs';

export const SIN_DATO_MIN_H = 6;
export const RONDAS_SIN_DATO = 3;
export const CAIDA_MAX = 0.30;
export const CAIDA_MIN_ESTACIONES = 2;
export const MARCA_MAX_H = 12;
export const RESUMEN_DESDE_HORA_AR = 9;
export const RESUMEN_HASTA_HORA_AR = 12;
export const AUSENTE_PARA_CERRAR = 2;
export const DIAS_RESUMEN_GUARDADOS = 7;
export const CALLADA_H = 24;
export const ACTIVA_DIAS_MIN = 5;
export const VENTANA_ESTACION_DIAS = 30;
const H = 3600e3;

export const umbralSinDatoH = (red) => Math.max(SIN_DATO_MIN_H, RONDAS_SIN_DATO * (Number(red.cadenciaH) || 1));
export const diaAR = (ms) => new Date(ms - 3 * H).toISOString().slice(0, 10);
export const horaAR = (ms) => new Date(ms - 3 * H).getUTCHours();
const fmtAR = (ms) => { const s = new Date(ms - 3 * H).toISOString(); return `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}`; };
const horas = (ms) => Math.round(ms / H);

export function mediana(xs) {
  const v = (xs || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * Una red. `lectura` = { datos: { ultimoDato (ms|null), n24, serie: [7 conteos] } | null (no se pudo leer),
 *                        marca: objeto | null (sin marca) | undefined (no se pudo leer R2 o la red no tiene marca) }.
 * Devuelve { id, nombre, n24, mediana, horasSinDato, umbralH, marcaHoras, condiciones: [...], evaluadas: [claves posibles] }.
 */
export function evaluarRed(red, lectura, ahoraMs) {
  const out = { id: red.id, nombre: red.nombre, n24: null, mediana: null, horasSinDato: null, umbralH: umbralSinDatoH(red), marcaHoras: null,
    condiciones: [], evaluadas: [], estacionesVigiladas: null, estacionesCalladas: null };
  const d = lectura && lectura.datos;
  if (d) {
    out.n24 = Number(d.n24) || 0;
    out.mediana = mediana(d.serie);
    out.ventanaH = d.soloDiaria ? 48 : 24;
    if (d.diaria && !d.soloDiaria) out.diaria = { n48: Number(d.diaria.n48) || 0, mediana: mediana(d.diaria.serie) };
    out.horasSinDato = d.ultimoDato == null ? null : horas(ahoraMs - d.ultimoDato);
    out.evaluadas.push('sin-dato:' + red.id, 'caida:' + red.id);
    if (d.ultimoDato == null || ahoraMs - d.ultimoDato > out.umbralH * H) {
      out.condiciones.push({ clave: 'sin-dato:' + red.id, tipo: 'sin-dato', red: red.id,
        titulo: d.ultimoDato == null ? `${red.nombre}: sin ningún dato en la ventana` : `${red.nombre}: sin dato nuevo hace ${out.horasSinDato} h`,
        detalle: d.ultimoDato == null
          ? `${red.nombre} no tiene ningún dato en lo que guarda la base (o R2). El umbral es ${out.umbralH} h.`
          : `El último dato nuevo de ${red.nombre} es del ${fmtAR(d.ultimoDato)} ART (hace ${out.horasSinDato} h; el umbral es ${out.umbralH} h).` });
    }
    const med = out.mediana;
    if (med != null && med >= 1 && out.n24 < med * (1 - CAIDA_MAX) && (med - out.n24 >= CAIDA_MIN_ESTACIONES || out.n24 === 0)) {
      const pct = Math.round((1 - out.n24 / med) * 100);
      out.condiciones.push({ clave: 'caida:' + red.id, tipo: 'caida', red: red.id,
        titulo: `${red.nombre}: ${out.n24} estaciones en ${out.ventanaH} h (mediana ${med}, −${pct} %)`,
        detalle: `En las últimas ${out.ventanaH} h reportaron ${out.n24} estaciones de ${red.nombre}; la mediana de los 7 días anteriores es ${med} (cae ${pct} %, el tope es ${Math.round(CAIDA_MAX * 100)} %).` });
    }
  }
  /* [30/12 · observación de Codex] a los 8 días sin lecturas la mediana también es cero y la caída se callaba, con la lluvia
     diaria llegando igual: mientras llegue sólo eso, la caída sigue abierta (la misma clave: no avisa dos veces) */
  if (d && out.n24 === 0 && !(out.mediana >= 1) && out.diaria && out.diaria.n48 > 0) {
    out.condiciones.push({ clave: 'caida:' + red.id, tipo: 'caida', red: red.id,
      titulo: `${red.nombre}: sólo llega la lluvia diaria (0 estaciones con otro dato en 24 h)`,
      detalle: `${red.nombre} no trae ninguna otra lectura hace más de una semana y la lluvia diaria sigue llegando (${out.diaria.n48} estaciones en 48 h). ` +
        'Si la red es así, se declara con soloLluviaDiaria en vigia-estaciones/lib/redes.mjs.' });
  }
  const est = lectura && lectura.estaciones;
  if (d && Array.isArray(est) && !out.condiciones.some((c) => c.tipo === 'sin-dato' || c.tipo === 'caida')) {
    out.estacionesVigiladas = 0; out.estacionesCalladas = 0;
    for (const e of est) {
      if (!e || !(Number(e.dias) >= ACTIVA_DIAS_MIN)) continue;            // nunca fue habitual (o ya salió de la ventana)
      const clave = `estacion:${red.id}:${e.id}`;
      out.evaluadas.push(clave); out.estacionesVigiladas++;
      if (e.ultimo != null && ahoraMs - e.ultimo <= CALLADA_H * H) continue;
      out.estacionesCalladas++;
      const hs = e.ultimo == null ? null : horas(ahoraMs - e.ultimo);
      out.condiciones.push({ clave, tipo: 'estacion', red: red.id, estacion: e.id,
        titulo: `${red.nombre}: la estación ${e.id} callada${hs == null ? '' : ' hace ' + hs + ' h'}`,
        detalle: `La estación ${e.id} de ${red.nombre} reportó en ${e.dias} de los últimos ${VENTANA_ESTACION_DIAS} días` +
          (e.ultimo == null ? '' : ` y su último dato es del ${fmtAR(e.ultimo)} ART (hace ${hs} h`) + `; el umbral es ${CALLADA_H} h)` +
          '. El resto de la red sigue llegando: es esta estación o su fuente, no la ronda.' });
    }
  }
  if (red.marca && lectura && lectura.marca !== undefined) {
    out.evaluadas.push('marca:' + red.id);
    const desde = marcaPuestaDesde(lectura.marca);
    if (desde !== null) {
      out.marcaHoras = Number.isFinite(desde) ? horas(ahoraMs - desde) : null;
      if (!Number.isFinite(desde) || ahoraMs - desde > MARCA_MAX_H * H) {
        out.condiciones.push({ clave: 'marca:' + red.id, tipo: 'marca', red: red.id,
          titulo: `${red.nombre}: marca de cortes puesta ${Number.isFinite(desde) ? 'hace ' + out.marcaHoras + ' h' : '(sin fecha)'}`,
          detalle: `La marca estaciones-internas/${red.id}/_cortes.json tiene ${lectura.marca.seguidos} rondas seguidas con corte` +
            (Number.isFinite(desde) ? ` y está puesta desde el ${fmtAR(desde)} ART` : ' y no tiene fecha') +
            `. Con la marca puesta la ronda no le pide nada a ${red.nombre}, salvo una prueba cada 6 h (cortes.mjs). ` +
            'Si la prueba sigue cortando, el servidor sigue dando 403/429/5xx: hay que mirarlo (no se reintenta a mano).' });
      }
    }
  }
  return out;
}

/** Todas las redes + las globales de lectura. `lecturas` = salida de lectura.mjs:leerTodo. */
export function evaluarTodo(redes, lecturas, ahoraMs) {
  const porRed = redes.map((r) => evaluarRed(r, lecturas.porRed && lecturas.porRed[r.id], ahoraMs));
  const condiciones = porRed.flatMap((r) => r.condiciones);
  const evaluadas = new Set(porRed.flatMap((r) => r.evaluadas));
  for (const [que, nombre] of [['base', 'la base (estaciones_lecturas / estaciones_obs)'], ['r2', 'R2 (las marcas de cortes y los índices del METAR)']]) {
    const est = lecturas[que];
    if (est == null) continue;                    // no se intentó (modo seco sin la llave): ni avisa ni cierra
    evaluadas.add('sin-lectura:' + que);
    if (est !== 'ok') condiciones.push({ clave: 'sin-lectura:' + que, tipo: 'sin-lectura', red: null,
      titulo: `el vigía no puede leer ${que === 'base' ? 'la base' : 'R2'}`,
      detalle: `No se pudo leer ${nombre}: ${String(est).replace(/[^A-Za-z0-9 _:.-]/g, '').slice(0, 60)}. Mientras dure, las reglas que dependen de eso no se evalúan.` });
  }
  return { porRed, condiciones, evaluadas: [...evaluadas] };
}

/** ¿Toca el resumen de hoy? */
export function tocaResumen(estadoPrev, ahoraMs) {
  const h = horaAR(ahoraMs);
  if (h < RESUMEN_DESDE_HORA_AR || h >= RESUMEN_HASTA_HORA_AR) return false;
  return !(estadoPrev && estadoPrev.resumenes && estadoPrev.resumenes[diaAR(ahoraMs)]);
}

const vacio = () => ({ v: 1, episodios: {}, resumenes: {} });

/**
 * El episodio de cada condición. Devuelve:
 *   nuevos         → las condiciones a avisar en esta corrida (abiertas y nunca avisadas, o cuyo mail no salió);
 *   cerrados       → las claves que se cierran (faltó la condición AUSENTE_PARA_CERRAR corridas seguidas);
 *   resumen        → true si en esta corrida va el resumen diario;
 *   estadoSiSale   → el estado a guardar si el mail salió; estadoSiNoSale → si no salió (o no había mail).
 */
export function decidir({ condiciones, evaluadas, estadoPrev, ahoraMs }) {
  const prev = estadoPrev && estadoPrev.v === 1 ? estadoPrev : vacio();
  const ahoraIso = new Date(ahoraMs).toISOString();
  const ep = {}, nuevos = [], cerrados = [];
  const activas = new Map(condiciones.map((c) => [c.clave, c]));
  for (const c of condiciones) {
    const p = prev.episodios[c.clave];
    ep[c.clave] = { desde: (p && p.desde) || ahoraIso, avisado: (p && p.avisado) || null, ausente: 0 };
    if (!ep[c.clave].avisado) nuevos.push(c);
  }
  const posibles = new Set(evaluadas || []);
  for (const [clave, p] of Object.entries(prev.episodios)) {
    if (activas.has(clave)) continue;
    if (!posibles.has(clave)) { ep[clave] = p; continue; }        // esta corrida no la pudo mirar: queda como estaba
    const ausente = (Number(p.ausente) || 0) + 1;
    if (ausente >= AUSENTE_PARA_CERRAR) { cerrados.push(clave); continue; }
    ep[clave] = { ...p, ausente };
  }
  const dia = diaAR(ahoraMs);
  const limite = diaAR(ahoraMs - DIAS_RESUMEN_GUARDADOS * 864e5);
  const resumenes = Object.fromEntries(Object.entries(prev.resumenes || {}).filter(([d]) => d >= limite));
  const resumen = tocaResumen(prev, ahoraMs);
  const estadoSiNoSale = { v: 1, episodios: ep, resumenes };
  const epSale = Object.fromEntries(Object.entries(ep).map(([k, v]) => [k, activas.has(k) && !v.avisado ? { ...v, avisado: ahoraIso } : v]));
  const estadoSiSale = { v: 1, episodios: epSale, resumenes: resumen ? { ...resumenes, [dia]: ahoraIso } : resumenes };
  return { nuevos, cerrados, resumen, estadoSiNoSale, estadoSiSale };
}

/** La línea del resumen: «WeatherLink 405 · SIGA 70 · … · Mendoza 0 ⚠». */
export function lineaResumen(porRed, abiertas) {
  return porRed.map((r) => `${r.nombre} ${r.n24 == null ? '¿?' : r.n24}${abiertas.some((k) => k.endsWith(':' + r.id) || k.startsWith('estacion:' + r.id + ':')) ? ' ⚠' : ''}`).join(' · ');
}

/** [30/12] « · lluvia diaria: 88 en 48 h (habituales 88)»; vacío si la red no trae lluvia diaria, o si es lo único que trae. */
export const textoDiaria = (r) => (r.diaria ? ` · lluvia diaria: ${r.diaria.n48} en 48 h${r.diaria.mediana != null ? ` (habituales ${r.diaria.mediana})` : ''}` : '');

/** El mail de la corrida (o null si no hay nada que mandar). */
export function armarMail({ ev, dec, ahoraMs }) {
  if (!dec.nuevos.length && !dec.resumen) return null;
  const abiertas = Object.keys(dec.estadoSiNoSale.episodios);
  const partes = [];
  if (dec.nuevos.length) {
    partes.push('AVISOS NUEVOS (uno por episodio; no se repiten mientras dure):', '');
    for (const c of dec.nuevos) partes.push('⚠ ' + c.titulo, '  ' + c.detalle, '  Clave: ' + c.clave, '');
  }
  const siguen = abiertas.filter((k) => !dec.nuevos.some((c) => c.clave === k));
  if (siguen.length) partes.push('Siguen abiertos (ya avisados): ' + siguen.join(', '), '');
  partes.push('Por red (estaciones en las últimas 24 h):', lineaResumen(ev.porRed, abiertas), '');
  for (const r of ev.porRed) {
    partes.push(`· ${r.nombre}: ${r.n24 == null ? 'sin lectura' : `${r.n24} en ${r.ventanaH} h`}` +
      (r.mediana != null ? `, mediana 7 días ${r.mediana}` : '') +
      textoDiaria(r) +
      (r.horasSinDato != null ? `, último dato hace ${r.horasSinDato} h (umbral ${r.umbralH} h)` : '') +
      (r.marcaHoras != null ? `, MARCA DE CORTES hace ${r.marcaHoras} h` : '') +
      (r.estacionesCalladas ? `, ${r.estacionesCalladas} de ${r.estacionesVigiladas} estaciones habituales calladas` : ''));
  }
  partes.push('', `Chequeo del ${fmtAR(ahoraMs)} ART · vigía vigia-estaciones (hn-colectores, GitHub Actions)`);
  const fecha = diaAR(ahoraMs);
  const dm = `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`;
  const asunto = dec.nuevos.length === 1 ? `⚠ HN AGRO estaciones: ${dec.nuevos[0].titulo}`
    : dec.nuevos.length > 1 ? `⚠ HN AGRO estaciones: ${dec.nuevos.length} avisos (${[...new Set(dec.nuevos.map((c) => c.red ? (ev.porRed.find((r) => r.id === c.red) || {}).nombre : 'sin lectura'))].join(', ')})`
      : `HN AGRO estaciones · resumen del ${dm} · ${lineaResumen(ev.porRed, abiertas)}`;
  return { asunto: asunto.slice(0, 200), cuerpo: partes.join('\n') };
}
