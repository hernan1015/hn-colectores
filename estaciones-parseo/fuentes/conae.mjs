// HN AGRO · estaciones-parseo · CONAE, Red Telemétrica de Humedad y Temperatura del Suelo (SAOCOM) → red CONAE_SH.
// Datos PÚBLICOS de la CONAE (confirmado al maker el 22/12/2026): siempre se cita «CONAE». La ronda la escribe
// conae-sondas/colector.mjs (estaciones-internas/conae/<día>/<HHMM>.json, parte «tabla»: la última lectura de cada SENSOR).
//
// CÓMO ENTRA A LA BASE (sin tocar las tablas):
//   · UNA ESTACIÓN POR SITIO (un sitio tiene sondas a 5, 10, 20, 50 y 100 cm). estacion_id = el nombre del sitio en minúscula,
//     sin tildes y con guiones (estable: la CONAE no publica un id de sitio). Las coordenadas, las del mejor sensor
//     (activo > en espera > inactivo > desinstalado, y el más nuevo).
//   · NINGUNA FILA EN estaciones_lecturas: esa tabla es de la atmósfera (temp_c es la del AIRE y la usan las heladas, la ET y
//     el selector de fuentes). Una T de suelo ahí sería un número equivocado. Los sensores, con su última lectura YA
//     CONTROLADA (qc.mjs: los imposibles en null con su marca y el valor en crudo), van en metadatos.conae.
//   · activa = el sitio tiene algún sensor instalado (activo, en espera o inactivo según la CONAE). Sólo desinstalados → false.
// Va APARTE de FUENTES (fuentes/index.mjs): se pide con `--fuentes conae` y necesita la migración XXXX (la red en la política del rol; número a asignar).
import { parte, sumar } from '../lib/comun.mjs';
import { leerTabla, ATRIBUCION } from '../../conae-sondas/lib/qc.mjs';

export const RED = 'CONAE_SH';
const ORDEN = { activo: 0, espera: 1, inactivo: 2, otro: 3, desinstalado: 4 };
const vacio = (motivo) => ({ red: RED, estaciones: [], lecturas: [], descartadas: { [motivo]: 1 } });

/** El id estable del sitio: minúscula, sin tildes, con guiones, ≤ 64. */
export function idSitio(nombre) {
  const s = String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return s ? 's-' + s : null;
}

const ms = (x) => { const t = Date.parse(x || ''); return Number.isFinite(t) ? t : 0; };
const mejor = (a, b) => (ORDEN[a.estado] - ORDEN[b.estado]) || (ms(b.instante) - ms(a.instante)) || (a.rid - b.rid);

export function leer(obj) {
  const c = parte(obj, 'tabla');
  if (c == null) return vacio('sin_parte');
  const leido = Date.parse(obj?.leido || '');
  const { sensores, formato } = leerTabla(c, Number.isFinite(leido) ? leido : NaN);
  if (formato !== 'ok') return vacio(formato);
  const porSitio = new Map(), descartadas = {};
  for (const s of sensores) {
    const id = idSitio(s.sitio);
    if (!id) { sumar(descartadas, 'sin_sitio'); continue; }
    if (!porSitio.has(id)) porSitio.set(id, []);
    porSitio.get(id).push(s);
  }
  const estaciones = [];
  for (const [id, lista] of porSitio) {
    const orden = lista.slice().sort(mejor);
    const ref = orden.find((s) => s.lat != null && s.lon != null);
    if (!ref) { sumar(descartadas, 'sin_coordenadas'); continue; }
    const instalados = orden.filter((s) => s.estado !== 'desinstalado');
    const mostrar = (instalados.length ? instalados : orden.slice(0, 1)).sort((a, b) => (a.prof_cm ?? 999) - (b.prof_cm ?? 999) || mejor(a, b));
    estaciones.push({
      estacion_id: id, nombre: ref.sitio, lat: ref.lat, lon: ref.lon,
      fuente_ubicacion: 'CONAE, tabla_mediciones', precision_ubicacion: 'declarada por la red',
      activa: instalados.length > 0,
      metadatos: { fuente: 'CONAE', permiso: 'publico_citar', atribucion: ATRIBUCION,
        conae: {
          estado: orden[0].estado,
          leido: Number.isFinite(leido) ? new Date(leido).toISOString() : null,
          desinstalados: orden.length - instalados.length,
          sensores: mostrar.slice(0, 12).map((s) => ({ rid: s.rid, prof_cm: s.prof_cm, estado: s.estado, instante: s.instante,
            temp_suelo_c: s.temp_suelo_c, hum_vol: s.hum_vol, ce: s.ce, marcas: s.marcas, crudo: s.crudo, util: s.util })),
        } },
    });
  }
  return { red: RED, estaciones, lecturas: [], descartadas };
}

export default { id: 'conae', red: RED, leer };
