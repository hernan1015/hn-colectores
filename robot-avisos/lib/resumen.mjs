// HN AGRO · robot de avisos · EL RESUMEN DIARIO (uno por día, entre las 09 y las 12 ART): SATCHI + estaciones. USO INTERNO.
// Reemplaza los resúmenes de granizo-frescura y de vigia-estaciones (y sus mails sueltos). Lleva:
//   · el granizo de AYER (día argentino): cuántos turnos de 10 min tienen un barrido bueno de 144, y cuáles faltan;
//   · el radar de AYER: las imágenes por radar, de 144;
//   · cada red: las estaciones que reportaron en 24 h contra las habituales (la mediana de 7 días) y las calladas (con id:
//     el mail es privado; el registro público nunca las lleva);
//   · los incidentes de las últimas 24 h: «N cortes: X arreglados solos, Y de origen, Z otros» y los abiertos.
import { evaluarTodo } from '../../vigia-estaciones/lib/reglas.mjs';
import { REDES } from '../../vigia-estaciones/lib/redes.mjs';
import { scanMs, slotMs, fmtAR } from './robot.mjs';
import { TEXTO_ACCION } from './diagnostico.mjs';

export const DESDE_HORA_AR = 9, HASTA_HORA_AR = 12, TURNOS = 144;
const H = 3600e3, DIEZ = 600e3;
export const diaAR = (ms) => new Date(ms - 3 * H).toISOString().slice(0, 10);
const horaAR = (ms) => new Date(ms - 3 * H).getUTCHours();

export function tocaResumen(estado, ahoraMs) {
  const h = horaAR(ahoraMs);
  return h >= DESDE_HORA_AR && h < HASTA_HORA_AR && !(estado && estado.resumenes && estado.resumenes[diaAR(ahoraMs)]);
}

/** El día argentino anterior: [inicio, fin) en ms UTC y su fecha. */
export function ayer(ahoraMs) {
  const hoy = diaAR(ahoraMs);
  const fin = Date.parse(hoy + 'T03:00:00Z');
  return { dia: diaAR(fin - H), inicio: fin - 24 * H, fin };
}

export function granizoDeAyer(barridos, ahoraMs) {
  if (!barridos) return null;
  const { dia, inicio, fin } = ayer(ahoraMs);
  const buenos = new Set();
  let alguno = 0;
  for (const b of barridos) {
    const s = scanMs(b.name);
    if (!s || s.ms < inicio || s.ms >= fin) continue;
    alguno++;
    if (s.estado === 'buena') buenos.add(Math.floor(s.ms / DIEZ));
  }
  const faltan = [];
  for (let t = inicio; t < fin; t += DIEZ) if (!buenos.has(t / DIEZ)) faltan.push(fmtAR(t).slice(6));
  return { dia, buenos: buenos.size, faltan, alguno };
}

export function radarDeAyer(lineas, ahoraMs) {
  if (!lineas) return null;
  const { dia, inicio, fin } = ayer(ahoraMs);
  const por = {};
  for (const l of lineas) { const t = slotMs(l); if (t == null || t < inicio || t >= fin) continue; const r = String(l).split('/')[0]; por[r] = (por[r] || 0) + 1; }
  return { dia, por };
}

/** El mail del resumen. `lecturas` como en robot.vuelta; `estado` = el estado DESPUÉS de la vuelta. */
export function armarResumen({ lecturas, estado, ahoraMs, claves = {}, inmediatos = true }) {
  const p = [];
  const g = granizoDeAyer(lecturas.granizo && lecturas.granizo.barridos, ahoraMs);
  const r = radarDeAyer(lecturas.radar && lecturas.radar.lineas, ahoraMs);
  const { dia } = ayer(ahoraMs);
  const dm = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  p.push(`SATCHI (día ${dm})`);
  p.push(g ? `· Granizo: ${g.buenos} de ${TURNOS} barridos completos${g.faltan.length ? ` · faltaron ${g.faltan.length}: ${g.faltan.slice(0, 30).join(', ')}${g.faltan.length > 30 ? ' …' : ''}` : ''}` : '· Granizo: no se pudo leer el archivo');
  p.push(r ? `· Radar: ${Object.keys(r.por).length ? Object.entries(r.por).sort().map(([k, n]) => `${k} ${n}`).join(' · ') + ` (de ${TURNOS} cada uno)` : 'ninguna imagen guardada'}` : '· Radar: no se pudo leer el archivo');
  p.push('', 'ESTACIONES (últimas 24 h; habituales = la mediana de los 7 días anteriores)');
  const est = lecturas.estaciones;
  const ev = est ? evaluarTodo(REDES, est, ahoraMs) : null;
  const calladasTot = [];
  if (ev) for (const x of ev.porRed) {
    const calladas = x.condiciones.filter((c) => c.tipo === 'estacion').map((c) => c.estacion);
    calladasTot.push(...calladas.map((id) => `${x.nombre} ${id}`));
    p.push(`· ${x.nombre}: ${x.n24 == null ? 'sin lectura' : `${x.n24} reportaron`}${x.mediana != null ? ` de ~${x.mediana} habituales` : ''}` +
      (x.horasSinDato != null ? ` · último dato hace ${x.horasSinDato} h` : '') + (x.marcaHoras != null ? ` · FRENO de cortes hace ${x.marcaHoras} h` : '') +
      (calladas.length ? ` · ${calladas.length} callada(s) más de 24 h: ${calladas.join(', ')}` : ''));
  } else p.push('· no se pudo leer la base');
  // incidentes de las últimas 24 h
  const desde = ahoraMs - 24 * H;
  const cerrados = (estado.historial || []).filter((h) => Date.parse(h.hasta) >= desde);
  const abiertos = Object.entries(estado.incidentes || {});
  const solos = cerrados.filter((h) => h.arreglado && !h.avisado).length;
  const origen = cerrados.filter((h) => h.causa === 'origen').length + abiertos.filter(([, i]) => i.causa === 'origen').length;
  const total = cerrados.length + abiertos.length;
  // [fix/robot-trabada] lo URGENTE (no se soltó la cancelación, el relanzamiento no se pudo verificar, quedó en cola…) va
  // ARRIBA del resumen: con los inmediatos apagados, éste es el único aviso
  // [n3 v5 · 1] las urgencias son EVENTOS guardados hasta este resumen (aunque después se hayan arreglado); más las abiertas
  // de antes de los eventos
  const ev0 = estado.urgencias || [];
  const urgentes = [...ev0.map((u) => `${fmtAR(Date.parse(u.cuando))} · ${u.nombre}: ${u.motivo}`),
    ...abiertos.filter(([, i]) => i.urgente && !ev0.some((u) => u.motivo === String(i.urgente).slice(0, 200))).map(([k, i]) => `${i.nombre || k} (abierto): ${i.urgente}`),
    ...cerrados.filter((h) => h.urgente && !ev0.some((u) => u.motivo === h.urgente)).map((h) => `${h.nombre || h.clave} (cerrado ${fmtAR(Date.parse(h.hasta))}): ${h.urgente}`)];   // [n3 v8 · c]
  const omitidas = estado.urgenciasOmitidas || 0;
  if (urgentes.length || omitidas) p.unshift(`‼ URGENTE (${urgentes.length + omitidas}):`, ...(omitidas ? [`· ${omitidas} urgencia(s) anterior(es) omitida(s) (pasaron el tope de la memoria)`] : []), ...urgentes.map((u) => '· ' + u), '');
  if (estado.avisoMemoria) p.push('', `El robot perdió su memoria (${estado.avisoMemoria.origen}) el ${fmtAR(Date.parse(estado.avisoMemoria.cuando))} y la reconstruyó.`);
  const hizo = (xs) => xs.map((a) => TEXTO_ACCION[a] || a).join(', ');
  p.push('', `INCIDENTES (24 h): ${total} corte(s) · ${solos} arreglado(s) solo(s) · ${origen} de origen · ${abiertos.length} abierto(s)`);
  for (const h of cerrados) p.push(`· ${h.nombre || h.clave}: ${fmtAR(Date.parse(h.desde))} → ${fmtAR(Date.parse(h.hasta))} · ${h.causa || '¿?'}${h.acciones && h.acciones.length ? ' · el robot: ' + hizo(h.acciones) : ''}${h.fallaron && h.fallaron.length ? ' · NO pudo: ' + hizo(h.fallaron) : ''} · ${h.arreglado ? 'arreglado' : 'NO arreglado por el robot'}`);
  for (const [k, i] of abiertos) {
    const ok = (i.acciones || []).filter((a) => a.ok).map((a) => a.tipo), no = (i.acciones || []).filter((a) => !a.ok).map((a) => a.tipo);
    p.push(`· ABIERTO ${i.nombre || k}: desde ${fmtAR(Date.parse(i.desde))} · ${i.causa || '¿?'}${ok.length ? ' · el robot: ' + hizo(ok) : ''}${no.length ? ' · NO pudo: ' + hizo(no) : ''}${i.urgente ? ' · ‼ URGENTE: ' + i.urgente : ''}${i.queHacer ? ' · hacer: ' + i.queHacer : ''}`);
  }
  p.push('', `Resumen del ${fmtAR(ahoraMs)} ART · robot-avisos (hn-colectores). ${inmediatos ? 'Mail inmediato sólo con más de 2 h sin dato en el radar, el archivo de granizo, una red entera o una estación clave.' : 'Sin mails inmediatos (decisión del 22/12): éste es el único aviso del día; ROBOT_INMEDIATOS=si los vuelve a prender.'}`);
  const asunto = `${urgentes.length || omitidas ? '‼ URGENTE · ' : ''}HN AGRO · resumen del ${dm} · granizo ${g ? g.buenos + '/' + TURNOS : '¿?'} · ${ev ? ev.porRed.map((x) => `${x.nombre} ${x.n24 ?? '¿?'}`).join(' · ') : 'estaciones ¿?'}` +
    ` · ${total} corte(s)${calladasTot.length ? ` · ${calladasTot.length} callada(s)` : ''}`;
  return { asunto: asunto.slice(0, 200), cuerpo: p.join('\n'), conteos: { granizo: g ? g.buenos : null, incidentes: total, solos, origen, abiertos: abiertos.length, calladas: calladasTot.length } };
}
