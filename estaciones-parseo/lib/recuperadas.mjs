// HN AGRO · estaciones-parseo · LAS LECTURAS RECUPERADAS: las que se le volvieron a pedir al INA días después
// (estaciones-privadas/ina-recuperar.mjs). Las lee SÓLO el diario; el parseo horario no las ve.
// LA REGLA DE LAS 12 H NO SE AFLOJA: sigue igual para toda ronda (calidad.mjs · motivoEdad). Está para la consola parada que
// repite su último dato, y acá ese riesgo no existe: el pedido nombra una ventana y sólo entra lo medido DENTRO de ella.
// Un archivo vale como recuperado sólo si está en el prefijo aparte Y lo declara, con una ventana de hasta 24 h ya terminada.
// Una lectura de ronda y una recuperada del mismo instante: queda la de la ronda, salvo que la recuperada traiga más variables.
import { PREF } from '../parsear.mjs';
import { limpiar } from './calidad.mjs';
import { instante } from './comun.mjs';

export const PREF_RECUPERADAS = `${PREF}ina-recuperado/`;
const CLAVE = /\/\d{4}-\d{2}-\d{2}\/(noche|dia)\.json$/;

export async function clavesRecuperadas(almacen, dia) {
  return (await almacen.listar(`${PREF_RECUPERADAS}${dia}/`)).filter((k) => CLAVE.test(k));
}

/** → las lecturas limpias y marcadas `recuperada`, o null si el archivo no vale. */
export function leerRecuperado(obj, f, descartadas = {}) {
  const leido = instante(obj?.leido), desde = instante(obj?.ventana?.desde), hasta = instante(obj?.ventana?.hasta);
  if (obj?.recuperado !== true || leido == null || desde == null || hasta == null || !(hasta > desde) || hasta - desde > 864e5 || hasta > leido) return null;
  const res = f.leer(obj, {});
  const edad = (l) => (!Number.isFinite(l.instante) ? 'sin_instante' : l.instante < desde || l.instante > hasta ? 'fuera_de_ventana' : null);
  const { lecturas } = limpiar(res.lecturas.filter((l) => l.tipo === 'instantanea'), leido, descartadas, edad);
  return { estaciones: res.estaciones, lecturas: lecturas.map((l) => ({ ...l, recuperada: true })) };
}
