// HN AGRO · estaciones privadas · el simulador de los tests de ronda.mjs (no es un test ni corre en producción).   [30/12/2026]
// Se carga ANTES que la ronda (node --import …/simulador.mjs ronda.mjs) y cambia, en ese proceso, el reloj y la red:
//   · el tiempo es virtual: cuando no queda nada por hacer se salta al próximo temporizador. Una ronda de 50 min tarda segundos;
//   · `fetch` nunca sale a internet: contestan servidores inventados, y R2 es un archivo. Un host desconocido da error;
//   · cada pedido queda anotado: { host, camino, ini, fin } en ms virtuales (fin = cuerpo leído o pedido abortado).
// SIM_ESTADO = un JSON con { ahora, r2, config }; al salir se reescribe con { ahora, r2, puts, pedidos, colgado }: el proceso que
// sigue arranca donde terminó éste. config: wl y siga (cuántas), ms: { host: demora }, corte: { host: { desde, status } },
// cuelga: { host: desde } (ese pedido no contesta más), r2Falla: 'texto de la clave', redirige: { host: url }.
import fs from 'node:fs';

const ARCHIVO = process.env.SIM_ESTADO;
const est = JSON.parse(fs.readFileSync(ARCHIVO, 'utf8'));
const cfg = { wl: 414, siga: 120, ms: {}, corte: {}, cuelga: {}, redirige: {}, ...est.config };
const r2 = est.r2 || {}, puts = [], pedidos = [], cuenta = {};
let ahora = est.ahora;

// ── el reloj
const RealDate = Date, inmediato = setImmediate, base = ahora;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(ahora); } static now() { return ahora; } };
performance.now = () => ahora - base;
const cola = new Map(); let n = 0, andando = false;
function bombear() {
  if (andando) return; andando = true;
  let quieto = 0;
  const paso = () => {
    if (++quieto < 4) return inmediato(paso);          // que se vacíen las promesas pendientes antes de mover el reloj
    quieto = 0;
    let id = null, t = null;
    for (const [k, v] of cola) if (t === null || v.t < t.t) { id = k; t = v; }
    if (!t) { andando = false; return undefined; }
    cola.delete(id); ahora = Math.max(ahora, t.t); t.f();
    return inmediato(paso);
  };
  inmediato(paso);
}
globalThis.setTimeout = (f, ms = 0, ...a) => { const id = ++n; cola.set(id, { t: ahora + ms, f: () => f(...a) }); bombear(); return id; };
globalThis.clearTimeout = (id) => { cola.delete(id); };
AbortSignal.timeout = (ms) => {
  const c = new AbortController();
  c.signal.plazo = globalThis.setTimeout(() => c.abort(new DOMException('plazo', 'TimeoutError')), ms);
  return c.signal;
};

// ── los servidores
const LAT = { 'www.weatherlink.com': 300, 'siga.inta.gob.ar': 400, 'app.weathercloud.net': 5000, 'alerta.ina.gob.ar': 5000 };
const json = (o) => [200, 'application/json', JSON.stringify(o)];
const iso = (ms) => new RealDate(ms).toISOString();
function contestar(host, u) {
  const camino = u.pathname + u.search;
  if (host === 'app.weathercloud.net') return json({ devices: [] });
  if (host === 'www.weatherlink.com') {
    if (u.pathname === '/map/data') return json(Array.from({ length: cfg.wl }, (_, i) => ({ id: 'prueba-' + i, lat: -34.5, lng: -60.5, tb: 1 })));
    return json({ lastTimestamp: Math.floor(ahora / 1000), temperature: '60', temperatureUnit: '&deg;F' });
  }
  if (host === 'siga.inta.gob.ar') {
    if (u.pathname === '/js/urlserver.js') return [200, 'text/javascript', "var URL_MYSQL_ESTACION_AUTOMATICA = 'lista.php';\nvar URL_MYSQL_DATO_HORARIO = 'serie.php?id=';\n"];
    if (u.pathname === '/lista.php') return json(Array.from({ length: cfg.siga }, (_, i) => ({ id: 9001 + i, latitud: -34.5, longitud: -60.5, ultimoRegistro: iso(ahora - 6e5) })));
    return json([{ fecha: iso(ahora - 6e5), temperatura: 20, humedad: 50 }]);
  }
  if (host === 'alerta.ina.gob.ar') return json(camino.includes('/series') ? Array.from({ length: 2700 }, (_, i) => ({ id: i + 1, var: { id: 53 } })) : []);
  if (['agromet.eeaoc.gob.ar', 'agrometeo.mendoza.gov.ar', 'clima.sanluis.gob.ar', 'info.bcp.org.ar', 'www.hidraulica.gob.ar', 'otro.invalid'].includes(host)) return json([]);
  return null;
}
globalThis.fetch = async (url, op = {}) => {
  const u = new URL(String(url)), host = u.hostname, senal = op.signal;
  const soltar = () => { if (senal && senal.plazo) clearTimeout(senal.plazo); };
  if (host.endsWith('.r2.cloudflarestorage.com')) {
    soltar();
    const k = decodeURIComponent(u.pathname).split('/').slice(2).join('/');
    if (op.method === 'PUT') {
      if (cfg.r2Falla && k.includes(cfg.r2Falla)) return new Response('', { status: 500 });
      r2[k] = Buffer.from(op.body).toString(); puts.push(k); return new Response('');
    }
    return k in r2 ? new Response(r2[k]) : new Response('', { status: 404 });
  }
  const c = contestar(host, u);
  if (!c) throw new TypeError('fetch failed');         // NINGÚN pedido sale a internet
  const p = { host, camino: u.pathname + u.search, ini: ahora, fin: null }; pedidos.push(p);
  const i = cuenta[host] = (cuenta[host] || 0) + 1;
  const cuelga = cfg.cuelga[host] != null && i >= cfg.cuelga[host];
  try {
    await new Promise((ok, mal) => {
      const id = cuelga ? null : globalThis.setTimeout(ok, cfg.ms[host] ?? LAT[host] ?? 1000);
      if (senal) senal.addEventListener('abort', () => { clearTimeout(id); mal(senal.reason); });
    });
  } finally { p.fin = ahora; soltar(); }
  const corte = cfg.corte[host];
  if (corte && i >= corte.desde) return new Response('', { status: corte.status });
  if (cfg.redirige[host] && i === 1) return new Response(null, { status: 302, headers: { location: cfg.redirige[host] } });
  return new Response(c[2], { status: c[0], headers: { 'content-type': c[1] } });
};
process.on('exit', (codigo) => fs.writeFileSync(ARCHIVO, JSON.stringify({ ahora, r2, puts, pedidos, colgado: codigo === 13 })));
