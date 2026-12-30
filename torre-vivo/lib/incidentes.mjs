// HN AGRO · torre en vivo · máquina de incidentes MÍNIMA, sólo para el simulador y los tests de esta carpeta. USO INTERNO.
// En producción la máquina es la del robot de avisos (#36): ésta copia sus reglas para poder medir la tabla falla ×
// detección sin depender de esa rama (la rama feat/avisos-torre corre lo mismo con la máquina de #36 y compara).
//   · una clave abierta que antes no estaba → incidente nuevo; si `avisar`, UN mail (nunca dos);
//   · una que ya estaba y ahora pide avisar (se agravó) → el mail sale ahora, una vez;
//   · una evaluada que ya no está abierta → se cierra; si se había avisado, sale «resuelto»;
//   · una que no se pudo evaluar queda como estaba.
export function vueltaIncidentes(prev, { abiertas, evaluadas }, ahoraMs) {
  const inc = { ...(prev && prev.incidentes) }, historial = [...((prev && prev.historial) || [])];
  const mails = [];
  const iso = new Date(ahoraMs).toISOString();
  const abiertasPorClave = new Map(abiertas.map((a) => [a.clave, a]));
  for (const a of abiertas) {
    const p = inc[a.clave];
    const i = p ? { ...p, severidad: a.severidad, titulo: a.titulo, avisarAhora: a.avisar } : { clave: a.clave, desde: iso, severidad: a.severidad, primeraSeveridad: a.severidad, titulo: a.titulo, avisado: null, arregladoSolo: a.arregladoSolo };
    if (a.avisar && !i.avisado) { i.avisado = iso; mails.push({ tipo: 'aviso', clave: a.clave, severidad: a.severidad, titulo: a.titulo, cuando: iso }); }
    i.peorSeveridad = peor(i.peorSeveridad || i.primeraSeveridad, a.severidad);
    inc[a.clave] = i;
  }
  const ev = new Set(evaluadas);
  for (const [clave, p] of Object.entries(inc)) {
    if (abiertasPorClave.has(clave) || !ev.has(clave)) continue;
    delete inc[clave];
    historial.push({ ...p, hasta: iso });
    if (p.avisado) mails.push({ tipo: 'resuelto', clave, titulo: p.titulo, cuando: iso });
  }
  return { estado: { incidentes: inc, historial }, mails };
}
const ORDEN = { comunicacion: 0, visita: 1, urgente: 2 };
const peor = (a, b) => (ORDEN[b] > ORDEN[a] ? b : a);
