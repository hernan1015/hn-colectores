// HN AGRO · estaciones privadas · EL RITMO: una cola POR SERVIDOR.                                               [30/12/2026]
//
// Decisión del maker (30/12): el SIGA y WeatherLink se leen a la vez, con UN pedido cada 4 s POR SERVIDOR. Todos los pedidos de
// ronda.mjs (la horaria y la mini de heladas) pasan por acá: no hay otra forma de pedir (ronda-paralela.test.mjs lo controla).
//   · por servidor (el nombre del host) hay una sola cola: el pedido siguiente arranca PASO_MS después de que TERMINÓ el anterior,
//     cuerpo incluido. Nunca hay dos a la vez, pida quien pida (el listado, la serie, un reintento);
//   · las tandas de siempre, también por servidor: cada TANDA_MS de pedidos, PAUSA_MS más de descanso;
//   · una redirección es otro pedido: se sigue a mano y hace la cola del servidor adonde va;
//   · un 403, 429 o 5xx CORTA ese servidor hasta que termina el proceso ('cortado'); los demás siguen;
//   · el tope: pasado `topeMs` no sale ningún pedido más ('tope'), no se espera de gusto y el que está en vuelo se aborta;
//   · vaciar(): antes de salir, espera a que cada servidor cumpla su paso. Así el proceso que sigue en el mismo job (la mini de
//     heladas o la ronda siguiente) tampoco puede pedirle antes de tiempo.
// El reloj es monótono (performance.now): un ajuste de hora del runner no acorta el paso.
export const PASO_MS = 4000, TANDA_MS = 120000, PAUSA_MS = 30000;
const MAX_REDIRECCIONES = 5;
export const esCorteHttp = (status) => status === 403 || status === 429 || status >= 500;
const error = (codigo) => Object.assign(new Error(codigo), { codigo });

export function crearRitmo({ topeMs = Infinity, ahora = () => performance.now(), dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
  fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
  const limite = ahora() + topeMs;
  const servidores = new Map();
  const servidor = (url) => {
    const h = new URL(url).hostname;
    if (!servidores.has(h)) servidores.set(h, { cola: Promise.resolve(), fin: null, tanda0: null, cortado: false });
    return servidores.get(h);
  };
  const hasta = async (t) => { for (let f; (f = t - ahora()) > 0;) await dormir(Math.ceil(f)); };

  async function uno(s, url, { tiempoMs = 90000, ...opciones }) {
    if (s.cortado) throw error('cortado');
    const t = ahora();
    let turno = t;
    if (s.fin != null) {
      turno = s.fin + PASO_MS;
      if (t - s.fin >= PASO_MS + PAUSA_MS) s.tanda0 = null;                                     // ya descansó
      else if (t - s.tanda0 > TANDA_MS) { turno += PAUSA_MS; s.tanda0 = null; }
    }
    if (Math.max(turno, t) >= limite) throw error('tope');
    await hasta(turno);
    if (ahora() >= limite) throw error('tope');
    s.tanda0 ??= ahora();
    try {
      const plazo = Math.max(1, Math.ceil(Math.min(tiempoMs, limite - ahora())));
      const r = await fetchFn(url, { ...opciones, redirect: 'manual', signal: AbortSignal.timeout(plazo) });
      let cuerpo = '';
      if (esCorteHttp(r.status)) { s.cortado = true; try { await r.body?.cancel(); } catch { /* nada */ } }
      else cuerpo = await r.text();
      return { status: r.status, ok: r.ok, headers: r.headers, text: async () => cuerpo, json: async () => JSON.parse(cuerpo) };
    } catch (e) {
      throw ahora() >= limite ? error('tope') : e;
    } finally { s.fin = ahora(); }
  }

  function enCola(url, opciones) {
    const s = servidor(url);
    const p = s.cola.then(() => uno(s, url, opciones));
    s.cola = p.catch(() => {});
    return p;
  }

  return {
    /** Como fetch, con `tiempoMs` en vez de signal. Lanza 'tope' o 'cortado' (en e.codigo) sin haber pedido nada. */
    async pedir(url, opciones = {}) {
      let u = String(url), op = opciones;
      for (let i = 0; i <= MAX_REDIRECCIONES; i++) {
        const r = await enCola(u, op);
        const a = [301, 302, 303, 307, 308].includes(r.status) && r.headers.get('location');
        if (!a) return r;
        u = new URL(a, u).href;
        if (op.body != null && r.status < 307) { const { body, method, ...resto } = op; op = resto; }
      }
      throw error('redirecciones');
    },
    async vaciar() {
      await Promise.all([...servidores.values()].map(async (s) => { await s.cola; if (s.fin != null) await hasta(s.fin + PASO_MS); }));
    },
  };
}

/** La lista de WeatherLink empezando en otro lugar cada hora: si el tope la corta, no se pierden siempre las mismas (las del
 *  final). El orden no le importa al parseo (cada renglón lleva su id y su hora). */
export const PASO_ROTACION = 41;
export function rotar(lista, ahoraMs) {
  if (!lista.length) return [];
  const i = (Math.floor(ahoraMs / 3600e3) * PASO_ROTACION) % lista.length;
  return [...lista.slice(i), ...lista.slice(0, i)];
}
