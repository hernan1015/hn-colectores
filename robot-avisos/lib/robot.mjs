// HN AGRO · robot de avisos · LA VUELTA: qué está en hueco, qué se diagnostica, qué se arregla y qué mail sale. USO INTERNO.
// Reglas del pedido (local 2026-12-22_1313):
//   · INCIDENTE = una fuente sin dato nuevo hace más de su umbral (2 h; las de cadencia larga, cadencia + 1 h), o el robot
//     que no puede leer lo nuestro (base, R2, el archivo de granizo, el del radar), o una estación CLAVE de más de 2 h.
//   · Al abrirse, el robot DIAGNOSTICA y ARREGLA. Si hizo algo, espera UNA vuelta: si el dato volvió, no hay mail (queda
//     «arreglado solo» para el resumen). Si no volvió, o no había nada que hacer, sale UN mail con lo que encontró y lo que
//     hizo. No se repite mientras dure. Cuando vuelve el dato y se había avisado, sale un «resuelto» corto.
//   · Una estación sola callada (la Davis) NO es incidente: va al resumen diario (lo arma resumen.mjs).
//   · Con `origenAlResumen`, un incidente de causa ORIGEN CONFIRMADO (la fuente contestó y no tiene dato nuevo) no manda
//     mail: va al resumen (decide el maker; plan §6.1). Si la sonda no pudo consultar la fuente, la causa NO es «origen»
//     y el aviso sale igual (revisión n3, bloqueante 1).
//   · Los arreglos tienen tope: MAX_INTENTOS por incidente, y re-diagnóstico de los ya avisados cada REDIAG_H.
// Todo inyectado (lecturas, sondas, Actions, R2, reloj): los tests la corren sin red.
import { FUENTES, UMBRAL_MIN_H, TRABADA } from './fuentes.mjs';
import { juntarHechos, diagnosticar, ejecutar, TEXTO_ACCION, contextoArreglos, verificarArreglo } from './diagnostico.mjs';
import { leerNombre } from '../../granizo-archivo/lib/barrido.mjs';

export const MAX_INTENTOS = 2;
export const MAX_INDETERMINADAS = 3;
export const MAX_URGENCIAS = 50;      // [n3 v6] urgencias pendientes del resumen (las de más se cuentan)   // [n3 · 1] vueltas seguidas sin poder verificar un relanzamiento → aviso
export const REDIAG_H = 2;
export const HISTORIAL_DIAS = 3;
const POR_CLAVE = Object.fromEntries(FUENTES.map((f) => ['fuente:' + f.id, f]));
const H = 3600e3;
const hs = (ms) => Math.round(ms / H * 10) / 10;
export const fmtAR = (ms) => { const s = new Date(ms - 3 * H).toISOString(); return `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}`; };

/** El ms del scan de un barrido de granizo (nombre AAAAMMDDTHHMMZ.<estado>.json.gz); null si no es uno con scan. */
export function scanMs(nombre) {
  const n = leerNombre(nombre);
  if (!n || n.porPedido) return null;
  const h = n.hora;
  return { ms: Date.UTC(+h.slice(0, 4), +h.slice(4, 6) - 1, +h.slice(6, 8), +h.slice(9, 11), +h.slice(11, 13)), estado: n.estado };
}
/** El ms de una línea del manifiesto del radar («RMA1/20261222013000», hora ARGENTINA). */
export function slotMs(linea) {
  const m = /^[A-Z0-9]+\/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})\d{2}$/.exec(String(linea).trim());
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + 3 * H : null;
}

/**
 * Lo NUESTRO de cada fuente: { id: ms | null (sin dato) | undefined (no se pudo leer) }.
 * `lecturas` = { estaciones: salida de vigia-estaciones leerTodo, granizo: { barridos } | null, radar: { lineas } | null }.
 */
export function ultimosNuestros(lecturas) {
  const out = {};
  const est = lecturas.estaciones;
  for (const f of FUENTES.filter((x) => x.tipo === 'estaciones')) {
    const d = est && est.porRed && est.porRed[f.id] && est.porRed[f.id].datos;
    out[f.id] = d ? d.ultimoDato : undefined;
  }
  if (lecturas.granizo) {
    let m = null;
    for (const b of lecturas.granizo.barridos || []) { const s = scanMs(b.name); if (s && s.estado !== 'falla' && (m == null || s.ms > m)) m = s.ms; }
    out.granizo = m;
  } else out.granizo = undefined;
  if (lecturas.radar) {
    let m = null;
    for (const l of lecturas.radar.lineas || []) { const t = slotMs(l); if (t != null && (m == null || t > m)) m = t; }
    out.radar = m;
  } else out.radar = undefined;
  return out;
}

/** Las condiciones abiertas de esta vuelta y las claves que se pudieron evaluar. */
export function condiciones({ lecturas, ahoraMs, claves = {} }) {
  const nuestros = ultimosNuestros(lecturas);
  const abiertas = [], evaluadas = new Set();
  for (const f of FUENTES) {
    const ult = nuestros[f.id];
    if (ult === undefined) continue;
    evaluadas.add('fuente:' + f.id);
    if (ult == null || ahoraMs - ult > f.umbralH * H) abiertas.push({ clave: 'fuente:' + f.id, tipo: 'fuente', fuente: f, nuestroMs: ult });
  }
  const est = lecturas.estaciones || {};
  for (const [que, nombre] of [['base', 'la base de estaciones'], ['r2', 'R2 (marcas y METAR)']]) {
    if (est[que] == null) continue;
    evaluadas.add('lectura:' + que);
    if (est[que] !== 'ok') abiertas.push({ clave: 'lectura:' + que, tipo: 'lectura', nombre: `el robot no puede leer ${nombre}`, detalle: String(est[que]).slice(0, 60) });
  }
  for (const [que, nombre] of [['granizo', 'el archivo de granizo (hn-radar)'], ['radar', 'el archivo del radar (hn-radar)']]) {
    evaluadas.add('lectura:' + que);
    if (lecturas[que] == null) abiertas.push({ clave: 'lectura:' + que, tipo: 'lectura', nombre: `el robot no puede leer ${nombre}`, fuente: FUENTES.find((f) => f.id === que) });
  }
  // las estaciones CLAVE (VIGIA_ESTACIONES_CLAVE): más de 2 h sin dato, con la red viva (si la red entera cayó, ya avisa la red)
  for (const [red, ids] of Object.entries(claves)) {
    const lista = est.porRed && est.porRed[red] && est.porRed[red].estaciones;
    if (!Array.isArray(lista) || abiertas.some((c) => c.clave === 'fuente:' + red)) continue;
    for (const id of ids) {
      const e = lista.find((x) => x.id === String(id));
      const clave = `estacion:${red}:${id}`;
      evaluadas.add(clave);
      if (!e || e.ultimo == null || ahoraMs - e.ultimo > UMBRAL_MIN_H * H)
        abiertas.push({ clave, tipo: 'estacion', red, id: String(id), nombre: `la estación clave ${id} (${red})`, nuestroMs: e ? e.ultimo : null });
    }
  }
  return { abiertas, evaluadas: [...evaluadas], nuestros };
}

const titulo = (c, ahoraMs) => c.tipo === 'fuente'
  ? `${c.fuente.nombre}: ${c.nuestroMs == null ? 'sin dato' : hs(ahoraMs - c.nuestroMs) + ' h sin dato nuevo'}`
  : c.tipo === 'estacion' ? `${c.nombre}: ${c.nuestroMs == null ? 'sin dato' : hs(ahoraMs - c.nuestroMs) + ' h sin dato'}` : c.nombre;
const CAUSA = { origen: 'de ORIGEN (la fuente no tiene dato)', nuestra: 'NUESTRA', formato: 'cambio de formato de la fuente', desconocida: 'sin causa clara', lectura: 'el robot no puede leer', estacion: 'la estación o su fuente' };

/**
 * UNA VUELTA. deps = { sondear(id), actions, almacen, repoVisible } (cualquiera puede faltar: esa parte no se mira / no se hace).
 * → { estadoSiNoSale, estadoSiSale, avisos: [inc], resueltos: [inc], eventos: [{ clave, evento, causa, acciones }] }
 */
export async function vuelta({ lecturas, estadoPrev, ahoraMs, deps = {}, claves = {}, origenAlResumen = false, sinArreglos = false, trabada = TRABADA }) {
  const prev = estadoPrev && estadoPrev.v === 2 ? estadoPrev : { v: 2, incidentes: {}, historial: [], resumenes: {} };
  // [fix/robot-trabada] el contexto de arreglos de la vuelta: una sola cancelación / un solo relanzamiento por corrida aunque lo
  // pidan las 7 redes de la ronda, y el freno de cancelaciones por workflow (24 h, en la memoria). El sondeo del cancel espera
  // con deps.dormir (los tests lo inyectan en el Actions falso).
  const ctx = contextoArreglos({ cancelaciones: prev.cancelaciones, ahoraMs, cfg: trabada,
    dormir: deps.dormir || (deps.actions && deps.actions.dormir) || undefined });
  // «resuelto» PENDIENTE de aviso (revisión n3, bloqueante 2): un incidente avisado que se cerró queda acá hasta que el
  // «resuelto» salga de verdad (lo borra aplicarEfecto, en robot-avisos.mjs mandar). Si el envío falla, sigue acá.
  const pendientes = {};
  for (const [k, r] of Object.entries(prev.pendientes || {})) pendientes[k] = r;
  const { abiertas, evaluadas } = condiciones({ lecturas, ahoraMs, claves });
  const iso = new Date(ahoraMs).toISOString();
  const inc = {}, avisos = [], eventos = [], historial = [...(prev.historial || [])];
  // [n3 v5 · 1] cada urgencia es un EVENTO con fecha; queda hasta que el resumen de las 9 la lleve (aplicarEfecto la borra). Una
  // verificación exitosa posterior no la borra.
  const urgencias = [...(prev.urgencias || [])];

  for (const c of abiertas) {
    const p = prev.incidentes[c.clave];
    const i = p ? { ...p, acciones: [...(p.acciones || [])] } : { desde: iso, causa: null, hallazgos: [], acciones: [], queHacer: null, intentos: 0, avisado: null, esperando: false, ultimoDiag: null };
    i.titulo = titulo(c, ahoraMs);
    i.nombre = c.fuente ? c.fuente.nombre : c.nombre;
    const fuente = c.fuente;
    const toca = !p || p.esperando || ahoraMs - Date.parse(p.ultimoDiag || p.desde) >= REDIAG_H * H;
    let hizo = [];
    let verif = null;
    if (fuente && toca && (c.tipo === 'fuente' || c.tipo === 'lectura')) {
      const hechos = await juntarHechos(fuente, { ahoraMs, ...deps, sondear: c.tipo === 'fuente' ? deps.sondear : null, cache: ctx.lecturas });
      // [fix/robot-trabada] la vuelta siguiente a un relanzamiento: ¿la corrida nueva corre (no en cola) y dejó marca?
      if (p && p.verificar) {
        verif = verificarArreglo(p.verificar, hechos, { ahoraMs, trabadaMin: ctx.cfg.trabadaMin, trabadaMarcaMin: ctx.cfg.trabadaMarcaMin });
        if (verif.ok !== null) { i.verificar = null; i.verificado = verif.ok; i.indeterminadas = 0; }
        if (verif.ok === false) i.urgente = verif.motivo;
        else if (verif.ok) i.urgente = null;
        else {   // [n3 · 1] indeterminado: sigue abierto y se reintenta; tras MAX_INDETERMINADAS vueltas, aviso
          i.indeterminadas = (p.indeterminadas || 0) + 1;
          if (i.indeterminadas >= MAX_INDETERMINADAS) { i.urgente = `no pude verificar el relanzamiento en ${i.indeterminadas} vueltas (${verif.motivo})`; i.verificar = null; }
        }
      }
      const d = c.tipo === 'fuente' ? diagnosticar(fuente, hechos, { nuestroMs: c.nuestroMs, ahoraMs, trabadaMin: ctx.cfg.trabadaMin, trabadaMarcaMin: ctx.cfg.trabadaMarcaMin })
        : { causa: 'lectura', hallazgos: hechos.token === 'vencido' || hechos.token === 'sin-permiso' ? [`El RADAR_TOKEN ${hechos.token === 'vencido' ? 'está vencido o revocado' : 'no tiene permiso sobre hn-radar'}.`] : ['No se pudo leer hn-radar (¿la API de GitHub?).'],
          acciones: [], queHacer: hechos.token === 'vencido' || hechos.token === 'sin-permiso' ? 'renovar el secreto RADAR_TOKEN de hn-colectores (Settings → Secrets → Actions)' : null };
      i.causa = d.causa; i.hallazgos = d.hallazgos; i.queHacer = d.queHacer; i.ultimoDiag = iso;
      i.rellena = fuente.rellena; i.comoRellena = fuente.comoRellena;
      if (verif) i.hallazgos.unshift(verif.ok ? `Verifiqué el relanzamiento: ${verif.motivo}.` : verif.ok === false ? `El relanzamiento NO arregló: ${verif.motivo}.` : `No pude verificar el relanzamiento: ${verif.motivo}.`);
      if (d.acciones.length && sinArreglos) i.hallazgos.push('No arreglé nada: no pude leer mi memoria y no sé cuántos intentos van.');
      else if (d.acciones.length && i.intentos < MAX_INTENTOS && deps.actions) {
        hizo = await ejecutar(d.acciones, { actions: deps.actions, almacen: deps.almacen, fuente, ahoraMs, ctx });
        i.intentos++;
        i.acciones.push(...hizo.map((a) => ({ ...a, cuando: iso })));
        const rel = hizo.find((a) => a.tipo === 'relanzar' && a.ok);
        // [n3 v4 · 1] el resultado de una verificación anterior no acredita a este relanzamiento
        if (rel) { i.verificado = null; i.indeterminadas = 0; }
        if (rel) i.verificar = { workflow: fuente.workflow, desde: iso, run: rel.run ?? null, intento: rel.intento ?? null, trabada: (d.acciones.find((a) => a.tipo === 'cancelar') || {}).run ?? null, marca: !!fuente.marcaRonda };
        const can = hizo.find((a) => a.tipo === 'cancelar' && !a.ok);
        if (can) i.urgente = can.error === 'freno'
          ? `freno: ya cancelé ${ctx.cfg.maxDia} corrida(s) de ${fuente.workflow} en 24 h; no cancelo más y la cadena sigue trabada`
          : can.error === 'otro-workflow' ? `la corrida a cancelar no es de ${fuente.workflow}: no la toqué`
            : can.error === 'otro-intento' ? `la corrida trabada de ${fuente.workflow} se volvió a correr (otro intento): no la toqué y no relancé`
            : can.error === 'sin-intento' ? `no sé qué intento de la corrida de ${fuente.workflow} corre: no la cancelé ni relancé`
            : `no pude cancelar la corrida trabada de ${fuente.workflow} (${can.error}${can.forzada ? ', ni con force-cancel' : ''}); no relancé para no dejarla en cola detrás`;
      } else if (d.acciones.length && !deps.actions) i.hallazgos.push('El robot no tiene permiso de Actions para arreglarlo.');
      if (i.urgente && !i.hallazgos.some((h) => h.includes(i.urgente))) i.hallazgos.push(`URGENTE: ${i.urgente}.`);
    } else if (!p) {
      i.causa = c.tipo === 'lectura' ? 'lectura' : c.tipo === 'estacion' ? 'estacion' : 'desconocida';
      i.hallazgos = c.detalle ? [`Error: ${c.detalle}.`] : c.tipo === 'estacion' ? ['El resto de la red llega: es esta estación o su fuente.'] : [];
    }
    i.esperando = hizo.some((a) => a.ok) && !i.avisado && !(p && p.esperando) && !i.urgente;   // se espera UNA vuelta, no dos seguidas
    if (verif && verif.ok === null && i.verificar && !i.urgente) i.esperando = true;               // [n3 · 1] reintentar la verificación
    // [fix/robot-trabada] verificado (la corrida nueva corre y la ronda dejó marca) pero el dato todavía no llegó a la base
    // (ronda ~45 min + parseo): UNA espera más, una sola vez por incidente.
    if (verif && verif.ok && fuente && fuente.marcaRonda && !i.avisado && !p.esperaExtra && !i.esperando) { i.esperando = true; i.esperaExtra = true; }
    // ¿mail ahora? Nunca dos veces; no mientras se espera la verificación de un arreglo; la lectura recién en la 2.ª vuelta.
    // Lo URGENTE (el relanzamiento no arrancó, no se pudo cancelar, el freno de cancelaciones) sale aunque ya se haya avisado,
    // una vez por motivo.
    if (i.urgente && i.urgente !== (p && p.urgente)) {   // la misma urgencia de varias redes en la vuelta: UN evento con todas
      const motivo = String(i.urgente).slice(0, 200), ya = urgencias.find((u) => u.cuando === iso && u.motivo === motivo);
      if (ya) ya.nombre = ya.nombre + ', ' + (i.nombre || c.clave); else urgencias.push({ cuando: iso, nombre: i.nombre || c.clave, motivo });
    }
    const silencioOrigen = origenAlResumen && i.causa === 'origen';
    if (i.urgente) i.titulo = 'URGENTE · ' + i.titulo;
    const urgenteNuevo = !!i.urgente && i.urgenteAvisado !== i.urgente;
    if (((!i.avisado && !i.esperando && !silencioOrigen) || urgenteNuevo) && !(c.tipo === 'lectura' && !p)) avisos.push({ clave: c.clave, ...i });
    if (!p || hizo.length || verif) eventos.push({ clave: c.clave, evento: p ? (hizo.length ? 'arreglo' : 'verifica') : 'abre', causa: i.causa,
      acciones: [...(verif && verif.ok !== null ? ['verificar' + (verif.ok ? '' : ':falló')] : []), ...hizo.map((a) => a.tipo + (a.ok ? (a.encolada ? ':en-cola' : '') : ':falló'))] });
    inc[c.clave] = i;
  }

  const posibles = new Set(evaluadas);
  for (const [clave, p] of Object.entries(prev.incidentes)) {
    if (inc[clave]) continue;
    if (!posibles.has(clave)) { inc[clave] = p; continue; }        // esta vuelta no la pudo mirar: queda como estaba
    // [fix/robot-trabada] un relanzamiento que quedó EN COLA no es un arreglo, ni una cancelación sola. [n3 · 3] Tampoco un
    // relanzamiento visto corriendo: cuenta sólo VERIFICADO (si quedó pendiente, se verifica ahora, al cerrar). Lo URGENTE no.
    let verifCierre = null, urgenteCierre = null;
    if (p.verificar && !p.urgente) {
      const f = POR_CLAVE[clave];
      const vc = f && deps.actions ? verificarArreglo(p.verificar, await juntarHechos(f, { ahoraMs, actions: deps.actions, almacen: deps.almacen, cache: ctx.lecturas }), { ahoraMs, trabadaMin: ctx.cfg.trabadaMin, trabadaMarcaMin: ctx.cfg.trabadaMarcaMin })
        : { ok: null, motivo: 'no hay acceso a Actions para verificarlo' };
      verifCierre = vc.ok;
      // [n3 v7] al cerrar con verificación NO ok (falló o indeterminada): el motivo queda en el historial y como EVENTO urgente
      // (con los inmediatos apagados, el resumen de las 9 es el único aviso)
      if (vc.ok !== true) {
        urgenteCierre = (vc.ok === false ? 'el relanzamiento NO se verificó al cerrar: ' : 'no pude verificar el relanzamiento al cerrar: ') + vc.motivo;
        const motivo = String(urgenteCierre).slice(0, 200), ya = urgencias.find((u) => u.cuando === iso && u.motivo === motivo);
        if (ya) ya.nombre = ya.nombre + ', ' + (p.nombre || clave); else urgencias.push({ cuando: iso, nombre: p.nombre || clave, motivo });
      }
    }
    // [n3 v6] si hubo relanzamiento, cuenta SÓLO su verificación: una acción secundaria (p. ej. el parseo) no alcanza
    const huboRelanzar = (p.acciones || []).some((a) => a.tipo === 'relanzar' && a.ok);
    const arreglado = p.verificado === true || verifCierre === true
      || (!huboRelanzar && !p.urgente && (p.acciones || []).some((a) => a.ok && !a.encolada && a.tipo !== 'cancelar' && a.tipo !== 'relanzar'));
    const h = { clave, nombre: p.nombre, desde: p.desde, hasta: iso, causa: p.causa, arreglado, avisado: !!p.avisado, acciones: (p.acciones || []).filter((a) => a.ok).map((a) => a.tipo),
      ...(p.urgente || urgenteCierre ? { urgente: String(p.urgente || urgenteCierre).slice(0, 200) } : {}), ...((p.acciones || []).some((a) => !a.ok) ? { fallaron: (p.acciones || []).filter((a) => !a.ok).map((a) => a.tipo) } : {}) };
    historial.push(h);
    if (p.avisado) pendientes[clave] = { nombre: p.nombre, desde: p.desde, hasta: iso, causa: p.causa };
    eventos.push({ clave, evento: 'cierra', causa: p.causa, acciones: [], arreglado });
  }
  const resueltos = Object.entries(pendientes).map(([clave, r]) => ({ ...r, clave }));
  const limite = ahoraMs - HISTORIAL_DIAS * 24 * H;
  const hist = historial.filter((h) => Date.parse(h.hasta) >= limite);
  const estado = { v: 2, incidentes: inc, historial: hist, resumenes: prev.resumenes || {}, pendientes };
  if (urgencias.length) estado.urgencias = urgencias.slice(-MAX_URGENCIAS);
  // [n3 v6] pasado el tope no se descarta en silencio: el resumen dice cuántas se omitieron
  const omitidas = (prev.urgenciasOmitidas || 0) + Math.max(0, urgencias.length - MAX_URGENCIAS);
  if (omitidas) estado.urgenciasOmitidas = omitidas;
  if (prev.avisoMemoria) estado.avisoMemoria = prev.avisoMemoria;
  if (prev.freno) estado.freno = prev.freno;          // el freno de la cadena (lo maneja `cadena`): la vuelta no lo toca
  if (Object.keys(ctx.cancelaciones).length) estado.cancelaciones = ctx.cancelaciones;   // [fix/robot-trabada] el freno de cancelaciones
  return { estado, estadoSiNoSale: estado, avisos, resueltos, eventos };
}

/**
 * Lo que un mail confirma cuando SALE (revisión n3, bloqueante 2: cada mail se confirma por separado).
 * efecto = { avisados: [clave], resueltos: [clave], resumen: 'AAAA-MM-DD', memoria: true }
 */
export function aplicarEfecto(estado, efecto = {}, iso) {
  const e = { ...estado, incidentes: { ...(estado.incidentes || {}) }, pendientes: { ...(estado.pendientes || {}) }, resumenes: { ...(estado.resumenes || {}) } };
  for (const k of efecto.avisados || []) if (e.incidentes[k]) e.incidentes[k] = { ...e.incidentes[k], avisado: iso, ...(e.incidentes[k].urgente ? { urgenteAvisado: e.incidentes[k].urgente } : {}) };
  for (const k of efecto.resueltos || []) delete e.pendientes[k];
  if (efecto.resumen) {
    const corte = new Date(Date.parse(iso) - 7 * 24 * H - 3 * H).toISOString().slice(0, 10);
    e.resumenes = { ...Object.fromEntries(Object.entries(e.resumenes).filter(([d]) => d >= corte)), [efecto.resumen]: iso };
  }
  if (efecto.memoria) delete e.avisoMemoria;
  if (efecto.urgenciasHasta && e.urgencias) {   // [n3 v5 · 1] las que llevó el resumen
    e.urgencias = e.urgencias.filter((u) => u.cuando > efecto.urgenciasHasta);
    if (!e.urgencias.length) delete e.urgencias;
    delete e.urgenciasOmitidas;
  }
  return e;
}

/** EL MAIL INMEDIATO de la vuelta (avisos + resueltos), o null. Una línea de «qué hacer» que se entienda desde el celular. */
export function mailInmediato({ avisos, resueltos, ahoraMs, avisoMemoria = null }) {
  if (!avisos.length && !resueltos.length && !avisoMemoria) return null;
  const p = [];
  if (avisoMemoria) p.push(`⚠ ESTADO PERDIDO, RECONSTRUYO: el robot no encontró su memoria (${avisoMemoria.origen === 'ilegible' ? 'R2 no se pudo leer y no hay caché' : 'ni en R2 ni en la caché'}) el ${fmtAR(Date.parse(avisoMemoria.cuando))} ART.`,
    '  Los incidentes abiertos se vuelven a evaluar desde cero: puede llegar de nuevo un aviso ya mandado. QUÉ HAY QUE HACER: nada; si se repite, mirar R2 (robot-avisos/estado.json).', '');
  for (const a of avisos) {
    p.push('⚠ ' + a.titulo, `  Desde: ${fmtAR(Date.parse(a.desde))} ART · causa: ${CAUSA[a.causa] || a.causa}`);
    if (a.urgente) p.push('  ‼ URGENTE: ' + a.urgente);
    p.push('  QUÉ HAY QUE HACER: ' + (a.queHacer || (a.urgente ? 'mirar Actions → ' + ((a.verificar && a.verificar.workflow) || 'la Action de la fuente') + ': cancelar a mano la corrida colgada y relanzar' : null)
      || (a.causa === 'origen' ? 'nada: es de la fuente; se sigue vigilando y llega «resuelto» cuando vuelva' : 'nada por ahora; se sigue vigilando')));
    if (a.hallazgos && a.hallazgos.length) p.push('  Qué encontré:', ...a.hallazgos.map((h) => '   · ' + h));
    const detalle = (x) => !x.ok ? ' (FALLÓ)' : (x.forzada ? ' (con force-cancel)' : '') + (x.tipo === 'relanzar' && x.mandada === false ? ' (ya había una en cola: sigo ésa)' : '')
      + (x.encolada ? ' (QUEDÓ EN COLA: no cuenta como arreglo hasta verificarla)' : '');
    p.push('  Qué hice: ' + (a.acciones && a.acciones.length ? a.acciones.map((x) => (TEXTO_ACCION[x.tipo] || x.tipo) + detalle(x)).join('; ') : 'nada (no había nada que arreglar desde acá)'));
    if (a.comoRellena) p.push('  Relleno: ' + a.comoRellena);
    p.push('  Clave: ' + a.clave, '');
  }
  for (const r of resueltos) p.push(`✔ RESUELTO · ${r.nombre}: volvió el dato (incidente de ${fmtAR(Date.parse(r.desde))} a ${fmtAR(Date.parse(r.hasta))} ART)`, '');
  p.push(`Vuelta del ${fmtAR(ahoraMs)} ART · robot-avisos (hn-colectores, GitHub Actions). El resumen de todo va en el mail diario de las 9.`);
  const urg = avisos.some((a) => a.urgente) ? '‼ URGENTE · ' : '';
  const asunto0 = avisos.length === 1 && !resueltos.length ? '⚠ HN AGRO: ' + avisos[0].titulo
    : avisos.length ? `⚠ HN AGRO: ${avisos.length} incidente(s)${resueltos.length ? ' y ' + resueltos.length + ' resuelto(s)' : ''}`
      : resueltos.length === 1 ? '✔ HN AGRO resuelto: ' + resueltos[0].nombre : resueltos.length ? `✔ HN AGRO: ${resueltos.length} resueltos`
        : '⚠ HN AGRO: el robot de avisos perdió su estado y lo reconstruye';
  const asunto = avisos.length === 1 ? asunto0 : urg + asunto0;
  return { asunto: asunto.slice(0, 200), cuerpo: p.join('\n') };
}
