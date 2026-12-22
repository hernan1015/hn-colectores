// HN AGRO · torre en vivo · VOLUMEN MEDIDO del crudo y del resumen (para TORRE-EN-VIVO.md §3). USO INTERNO.
// Arma UNA HORA ENTERA de crudo sintético a 10 y a 20 Hz con la torre simulada (10 columnas: SEG, U, V, W, TS, CO2, H2O,
// DIAG_SONIC, DIAG_IRGA, SIGNAL) y mide: texto sin comprimir, gzip -6 (el del formato) y gzip -9; y el binario equivalente
// (float32 por canal) sin y con gzip. El ruido sintético es blanco: comprime PEOR que la turbulencia real (que tiene
// autocorrelación), así que lo comprimido es una cota de arriba.
//   node torre-vivo/simulador/volumen.mjs
import zlib from 'node:zlib';
import { crearTorre } from './torre-sim.mjs';
import { sintetica } from './fuente.mjs';
import { escribirResumen } from '../lib/formato.mjs';

const H = 3600e3;
const MES_DIAS = 30.44;
export function medir({ hz, segundos = 3600 }) {
  const t0 = Date.UTC(2018, 11, 15, 15, 0);                  // mediodía de verano: la hora más «movida»
  const fuente = sintetica(t0 - 2 * H, t0 + 2 * H);
  const torre = crearTorre({ id: 'sim-vol', token: 'x', fuente, crudo: { hz, segundos }, semilla: 7 });
  torre.cerrar(t0 + 1800e3); torre.cerrar(t0 + H);
  const gz = [...torre.memoria.entries()].find(([n]) => n.includes('_crudo_'))[1];
  const txt = zlib.gunzipSync(gz);
  const filas = txt.toString().split('\n').slice(2).filter(Boolean);
  const bin = Buffer.alloc(filas.length * 10 * 4);
  filas.forEach((l, i) => l.split(',').forEach((v, j) => bin.writeFloatLE(Number(v), (i * 10 + j) * 4)));
  return { hz, filas: filas.length, texto: txt.length, gzip6: gz.length, gzip9: zlib.gzipSync(txt, { level: 9 }).length,
    binario: bin.length, binarioGzip: zlib.gzipSync(bin, { level: 6 }).length };
}

if (import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const mb = (b) => Math.round(b / 1e6 * 100) / 100, gb = (b) => Math.round(b / 1e9 * 100) / 100;
  for (const hz of [10, 20]) {
    const m = medir({ hz });
    const mes = (b) => gb(b * 24 * MES_DIAS);
    console.log(`${hz} Hz · ${m.filas} filas/h · por hora: texto ${mb(m.texto)} MB, gzip-6 ${mb(m.gzip6)} MB, gzip-9 ${mb(m.gzip9)} MB, binario ${mb(m.binario)} MB, binario+gzip ${mb(m.binarioGzip)} MB`);
    console.log(`   por mes (${MES_DIAS} d): texto ${mes(m.texto)} GB, gzip-6 ${mes(m.gzip6)} GB, binario ${mes(m.binario)} GB, binario+gzip ${mes(m.binarioGzip)} GB`);
  }
  const t = Date.UTC(2018, 11, 15, 15, 0);
  const r = Buffer.from(escribirResumen('torre-xx', [{ ...sintetica(t - 1800e3, t)[0], TIMESTAMP_START: '201812151430', TIMESTAMP_END: '201812151500', SIGNAL_IRGA: 96, V_BAT: 13.1 }]));
  console.log(`resumen 30 min: ${r.length} B por archivo; por mes ${Math.round(r.length * 48 * MES_DIAS / 1e3)} kB (${48 * MES_DIAS | 0} archivos)`);
}
