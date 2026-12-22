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

/** Las líneas de la sección TORRES del resumen diario: por torre, estado, QC y la lista de tareas para la visita. */
export function lineasResumen(resultados, { qc = {} } = {}) {
  const p = ['TORRES DE FLUJO (lo urgente ya salió por mail; esto es para la próxima visita)'];
  for (const { torre, fallas } of resultados) {
    const q = qc[torre];
    const urg = fallas.filter((f) => f.severidad === 'urgente'), vis = fallas.filter((f) => f.severidad === 'visita'), com = fallas.filter((f) => f.severidad === 'comunicacion');
    p.push(`· ${torre}: ${urg.length ? urg.length + ' urgente(s) abierta(s)' : 'sin urgencias'}${com.length ? ' · comunicación cortada (se arregla sola)' : ''}` +
      (q ? ` · datos buenos ayer: FC ${q.FC} %, LE ${q.LE} %, H ${q.H} %` : ''));
    if (vis.length) {
      p.push('  Tareas para el técnico:');
      for (const f of vis) p.push(`   - ${f.queHacer}${f.queLlevar ? ` (llevar: ${f.queLlevar})` : ''} — ${f.evidencia[0] || ''}`);
    }
  }
  return p;
}
