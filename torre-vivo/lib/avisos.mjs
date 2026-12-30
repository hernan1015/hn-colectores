// HN AGRO · torre en vivo · LA INTERFAZ CON EL ROBOT DE AVISOS (hn-colectores #36, robot-avisos/). USO INTERNO.
// El pedido: la torre «entra en el mismo robot» de las estaciones. El robot de avisos ya tiene la máquina de incidentes
// (abre, avisa UNA vez, no repite, «resuelto» al cerrar, memoria en R2, un resumen por día). Acá no se duplica nada de eso:
// las fallas de la torre se le pasan como INCIDENTES EXTERNOS ya diagnosticados, con esta forma:
//   { clave: 'torre:<id>:<código>', tipo: 'externo', nombre, titulo, causa: 'fisico'|'comunicacion'|'datos',
//     severidad: 'urgente'|'visita'|'comunicacion', hallazgos: [texto], queHacer, queLlevar, avisar: bool, arregladoSolo: bool }
//   avisar = sólo las URGENTES (mail inmediato, una vez; «resuelto» al cerrar).
//   Las de VISITA y las de COMUNICACIÓN quedan abiertas sin mail: salen en el resumen diario (tareas para el técnico) y,
//   al cerrarse, en los cerrados del resumen («arreglado solo» las de comunicación).
// `evaluadas` = las claves que se pudieron mirar en esta vuelta: una clave evaluada que no está abierta se CIERRA; una
// que no se pudo mirar (la torre callada no deja ver su batería nueva) queda como estaba.
// El cambio del lado de #36 (aceptar `externos` en la vuelta y `extras` en el resumen) va en la rama feat/avisos-torre.
export const PREFIJO = 'torre:';
export const claveDe = (torre, codigo) => `${PREFIJO}${torre}:${codigo}`;

/** resultados = [{ torre, fallas, evaluadas }] (salida de fallas.evaluarTorre por torre). */
export function externosDeTorres(resultados) {
  const abiertas = [], evaluadas = [];
  for (const { torre, fallas, evaluadas: ev } of resultados) {
    for (const c of ev) evaluadas.push(claveDe(torre, c));
    for (const f of fallas) {
      abiertas.push({ clave: claveDe(torre, f.codigo), tipo: 'externo', torre, codigo: f.codigo, nombre: `Torre ${torre}: ${f.titulo}`, titulo: `Torre ${torre}: ${f.titulo}`,
        causa: f.tipo, severidad: f.severidad, hallazgos: f.evidencia, queHacer: f.queHacer + (f.queLlevar ? ` · LLEVAR: ${f.queLlevar}` : ''),
        queLlevar: f.queLlevar, avisar: f.severidad === 'urgente', arregladoSolo: f.severidad === 'comunicacion' });
    }
  }
  return { abiertas, evaluadas };
}

const pct = (q) => `FC ${q.FC} %, LE ${q.LE} %, H ${q.H} %`;
/** El rótulo del QC: «ayer» SÓLO si el día es ayer; si no, la fecha real del último día completo, o «ayer: sin datos». */
export function rotuloQc(q) {
  if (!q || !q.dia) return 'ayer: sin datos';
  if (q.esAyer) return `datos buenos ayer: ${pct(q)}`;
  return `ayer: sin datos completos (último día completo ${q.dia}: ${pct(q)})`;
}

/** Las líneas de la sección TORRES del resumen diario: por torre, estado, QC y la lista de tareas para la visita. */
export function lineasResumen(resultados, { qc = {} } = {}) {
  const p = ['TORRES DE FLUJO (lo urgente ya salió por mail; esto es para la próxima visita)'];
  for (const { torre, fallas, noEvaluadas = [], retenidas = [], ilegibles = 0, callada = false, listadoIncompleto = null } of resultados) {
    const q = qc[torre];
    // (v16) con el listado CORTADO no se dice nada de la torre más que eso: ni «sin urgencias» ni QC
    if (listadoIncompleto) {
      p.push(`· ${torre}: NO EVALUADA: ${listadoIncompleto}${retenidas.length ? ` · ${retenidas.length} sigue(n) abierta(s)` : ''} · QC: no calculado`);
      p.push(`  NO EVALUADAS (no se sabe si están bien): todas (${listadoIncompleto}: revisar el depósito)`);
      if (retenidas.length) p.push(`  SIGUE ABIERTA (sin recuperación demostrada): ${retenidas.map((x) => x.codigo).join(', ')}`);
      continue;
    }
    const urg = fallas.filter((f) => f.severidad === 'urgente'), vis = fallas.filter((f) => f.severidad === 'visita'), com = fallas.filter((f) => f.severidad === 'comunicacion');
    // revisión n3 v2 de Codex (#38-2): de una torre CALLADA nunca se dice «sin urgencias»: no se pudo mirar nada físico
    const fCallada = fallas.find((f) => f.codigo === 'callada' || f.codigo === 'perdida-datos');
    const estaCallada = callada || !!fCallada;
    const estadoT = estaCallada
      ? `CALLADA (${fCallada ? fCallada.severidad : '¿?'})${urg.length ? ` · ${urg.length} urgente(s) abierta(s)` : ''} · ${noEvaluadas.length || 'todo'} SIN EVALUAR (no se pudo mirar nada)`
      : urg.length || retenidas.length ? [urg.length && urg.length + ' urgente(s) abierta(s)', retenidas.length && retenidas.length + ' sigue(n) abierta(s): sin recuperación demostrada'].filter(Boolean).join(' · ')
        : noEvaluadas.length ? `nada urgente en lo evaluado, pero ${noEvaluadas.length} SIN EVALUAR` : 'sin urgencias';   // (fallas físicas y diagnósticos de datos; v8: las retenidas nunca son «nada urgente»)
    p.push(`· ${torre}: ${estadoT}${com.length && !estaCallada ? ' · comunicación cortada (se arregla sola)' : ''}` +
      (q !== undefined ? ` · ${rotuloQc(q)}` : ''));
    // revisión n3 de Codex (#37, bloqueante 3): lo que NO se pudo evaluar porque faltan sus columnas, dicho explícitamente
    if (estaCallada) p.push(`  NO EVALUADAS (no se sabe si están bien): ${noEvaluadas.length ? 'las ' + noEvaluadas.length : 'todas'} (torre callada: sin mediciones nuevas)`);
    else if (noEvaluadas.length) {
      const porMotivo = new Map();
      for (const x of noEvaluadas) { if (!porMotivo.has(x.motivo)) porMotivo.set(x.motivo, []); porMotivo.get(x.motivo).push(x.codigo); }
      p.push(`  NO EVALUADAS (no se sabe si están bien): ${[...porMotivo].map(([m, cs]) => `${cs.join(', ')} (${m})`).join('; ')}`);
    }
    if (retenidas.length && !estaCallada) p.push(`  SIGUE ABIERTA (sin recuperación demostrada): ${retenidas.map((x) => `${x.codigo} (${x.motivo.replace(/^sin recuperación demostrada: /, '')})`).join('; ')}`);
    if (ilegibles) p.push(`  ${ilegibles} archivo(s) ilegible(s) o sin mediciones en la ventana: no cuentan como dato`);
    if (vis.length) {
      p.push('  Tareas para el técnico:');
      for (const f of vis) p.push(`   - ${f.queHacer}${f.queLlevar ? ` (llevar: ${f.queLlevar})` : ''} — ${f.evidencia[0] || ''}`);
    }
  }
  return p;
}
