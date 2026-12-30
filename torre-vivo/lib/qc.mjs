// HN AGRO · torre en vivo · CONTROL DE CALIDAD AUTOMÁTICO de cada media hora. USO INTERNO.
// Marca (no borra) cada flujo de la media hora. Los umbrales son PROVISORIOS: salen de la bibliografía y de los manuales
// públicos de los instrumentos, y se ajustan con la torre real (ver TORRE-EN-VIVO.md §5, con las citas).
//   lluvia          · lluvia en esta media hora o en la anterior: el analizador de camino abierto mide mal con la ventana
//                     mojada → FC y LE marcados (Aubinet, Vesala y Papale, eds., «Eddy Covariance», Springer 2012, cap. 4).
//   señal           · intensidad de señal del analizador < 80 % → FC y LE marcados (manuales de analizadores de camino
//                     abierto: la señal baja por suciedad o agua en la ventana).
//   viento de atrás · dirección dentro del sector a sotavento del mástil (configurable por torre; por defecto ±30° del
//                     opuesto al brazo) → todos los flujos marcados (Aubinet et al. 2012, cap. 4; Foken 2017).
//   noche sin turbulencia · de noche (SW_IN < 10 W m-2) con u* < 0,1 m s-1 → FC marcado (Papale et al. 2006,
//                     Biogeosciences 3:571; el umbral propio del sitio se calcula con el método del punto móvil).
//   estacionariedad / ITC · la bandera 0-1-2 de Mauder y Foken (2004) si la torre la manda: 2 → marcado.
//   rango físico    · fuera de lo plausible (Vickers y Mahrt 1997, J. Atmos. Ocean. Technol. 14:512) → marcado.
//   cierre del balance · POR DÍA: (H + LE) / (Rn − G) fuera de [0,6 ; 1,2] → el día marcado (Wilson et al. 2002, Agric.
//                     For. Meteorol. 113:223: el cierre medio de las torres de la red es ~0,8).
export const UMBRALES_QC = Object.freeze({
  provisorio: true,
  senalMinPct: 80,
  sectorAtrasMedioDeg: 30,
  ustarMin: 0.1,
  swNocheMax: 10,
  rango: { FC: [-50, 50], LE: [-100, 800], H: [-200, 700], USTAR: [0, 3] },
  cierre: [0.6, 1.2],
  cierreMinDisponibleMJ: 5,      // con menos energía disponible en el día, el cociente no dice nada (no se evalúa)
});

const dentroSector = (wd, [a, b]) => (a <= b ? wd >= a && wd <= b : wd >= a || wd <= b);

/** El sector de «atrás» de la torre: config [desde, hasta] en grados, o null (no se evalúa). */
export function sectorAtras(cfg) { return cfg && Array.isArray(cfg.sectorAtras) && cfg.sectorAtras.length === 2 ? cfg.sectorAtras : null; }

/**
 * QC de UNA media hora. `anterior` = la fila previa (para la lluvia). → { banderas: [texto], marcados: { FC, LE, H }, ok }
 */
export function qcMediaHora(f, { anterior = null, cfg = {}, u = UMBRALES_QC } = {}) {
  const banderas = [];
  const m = { FC: false, LE: false, H: false };
  const marca = (vars, b) => { banderas.push(b); for (const v of vars) m[v] = true; };
  if ((f.P || 0) > 0 || (anterior && (anterior.P || 0) > 0)) marca(['FC', 'LE'], 'lluvia');
  if (f.SIGNAL_IRGA != null && f.SIGNAL_IRGA < u.senalMinPct) marca(['FC', 'LE'], 'señal');
  const s = sectorAtras(cfg);
  if (s && f.WD != null && dentroSector(f.WD, s)) marca(['FC', 'LE', 'H'], 'viento de atrás');
  if (f.SW_IN != null && f.SW_IN < u.swNocheMax && f.USTAR != null && f.USTAR < u.ustarMin) marca(['FC'], 'noche sin turbulencia');
  if (f.FC_SSITC_TEST === 2) marca(['FC', 'LE', 'H'], 'estacionariedad/ITC');
  for (const [v, [a, b]] of Object.entries(u.rango)) if (f[v] != null && (f[v] < a || f[v] > b)) marca(v === 'USTAR' ? ['FC', 'LE', 'H'] : [v], `${v} fuera de rango`);
  for (const v of ['FC', 'LE', 'H']) if (f[v] == null) m[v] = true;
  return { banderas: [...new Set(banderas)], marcados: m, ok: !banderas.length };
}

/** Energía de un conjunto de medias horas, en MJ m-2 (W m-2 × 1800 s). */
const mj = (filas, v) => filas.reduce((s, f) => s + (f[v] == null ? 0 : f[v] * 1800e-6), 0);

/** El cierre del balance de UN día (filas del día). → { cierre, disponibleMJ, evaluado, ok } */
export function cierreDia(filas, u = UMBRALES_QC) {
  const comp = filas.filter((f) => f.H != null && f.LE != null && f.NETRAD != null && f.G != null);
  if (comp.length < filas.length * 0.8 || !comp.length) return { cierre: null, disponibleMJ: null, evaluado: false, ok: true };
  const disp = mj(comp, 'NETRAD') - mj(comp, 'G');
  const turb = mj(comp, 'H') + mj(comp, 'LE');
  if (disp < u.cierreMinDisponibleMJ) return { cierre: null, disponibleMJ: disp, evaluado: false, ok: true };
  const c = turb / disp;
  return { cierre: Math.round(c * 1000) / 1000, disponibleMJ: Math.round(disp * 10) / 10, evaluado: true, ok: c >= u.cierre[0] && c <= u.cierre[1] };
}

// I2 (revisión n3 v5 de Codex): la fila anterior sólo es contexto si es la media hora INMEDIATAMENTE anterior
// (el mismo criterio que `consecutivas` de fallas.mjs; acá sin importarlo para no hacer un ciclo de módulos)
const consecutivas = (a, b) => !!(a && b) && b.ms - a.ms === 1800e3;

/**
 * QC de una serie (ordenada): una entrada por media hora y el resumen del porcentaje de datos buenos.
 * `esperadas` (revisión n3 v3 de Codex, #37-3): las medias horas que DEBÍAN estar (48 en un día); las que faltan cuentan
 * como no buenas, así 44 buenas + 4 faltantes = 91,7 % y no 100 %.
 */
export function qcSerie(filas, cfg = {}, { esperadas = 0, anterior = null } = {}) {
  // `anterior` (revisión n3 v4 de Codex): la media hora INMEDIATAMENTE anterior a la serie, sólo como contexto (lluvia
  // previa): marca a la primera, pero no entra en el denominador
  const out = filas.map((f, i) => ({ ms: f.ms, ...qcMediaHora(f, { anterior: i ? (consecutivas(filas[i - 1], f) ? filas[i - 1] : null) : (consecutivas(anterior, f) ? anterior : null), cfg }) }));
  const n = Math.max(out.length, esperadas) || 1;
  const bueno = (v) => Math.round(out.filter((q) => !q.marcados[v]).length / n * 1000) / 10;
  const motivos = {};
  for (const q of out) for (const b of q.banderas) motivos[b] = (motivos[b] || 0) + 1;
  return { porMediaHora: out, buenosPct: { FC: bueno('FC'), LE: bueno('LE'), H: bueno('H') }, motivos };
}
