// Arma la ronda SINTÉTICA del visor SIMPARH: la FORMA es la de las respuestas reales del 30/12/2026; ids, nombres, coordenadas
// y valores son inventados (el repo es público). Las respuestas reales están fuera del repo: ver test/simparh.test.mjs.
import fs from 'node:fs';
const est = (id, red, k, tipos) => ({ cuenca: 'Sin Definir', db_id: 'X' + id, id, lat: -34 - k / 10, lon: -60 - k / 10, nombre: 'Prueba ' + k, partido: 'Prueba', proyecto: red, red, status: 'online', tipos_estacion: tipos });
const s = (metrica, nombre, valor, fecha = '2026-01-10 12:00:00', estado = 'online') => ({ estado, fecha, metrica, nombre, valor });
const L = 'lluvia acumulada', LN = 'Lluvia Acum. (Hoy)', R = 'nivel de río', RN = 'Nivel de Río', N = 'nivel de aguas subterráneas', NN = 'Nivel de Aguas Subterráneas';
const T = 'temperatura del aire', TN = 'Temperatura del Aire';
const p = (x, extra = {}) => ({ status: 200, tipo: 'application/json', cuerpo: JSON.stringify(x), ...extra });
const partes = {
  estaciones: p([est('COMIREC-EMA-9001', 'COMIREC', 1, ['limnigrafica', 'meteorologica']), est('FDX-EMA-9002', 'SIMATH', 2, ['limnigrafica']),
    est('IHREDA-EMA-9003', 'IHREDA', 3, ['freatimetrica', 'meteorologica']), est('VARELA-FV_9004', 'VARELA', 4, ['meteorologica', 'limnigrafica']),
    est('SIMATH-EMA-9005', 'SIMATH', 5, ['limnigrafica'])]),
  'estado:COMIREC-EMA-9001': p([s('velocidad del viento', 'Velocidad del Viento', '36.0 km/h'), s('presión atmosférica', 'Presión Atmosférica', '1010.04 hPa'),
    s('dirección del viento', 'Dirección del Viento', '180.0 °'), s('humedad', 'Humedad', '60.0 %'), s(R, RN, '1.5 m'), s(L, LN, '0.0 mm'), s(T, TN, '20.0 °C'), s('radiación solar', 'Radiación Solar', '500.0 W/m²')]),
  'estado:FDX-EMA-9002': p([s(R, RN, '50.1234 m', '2026-01-10 11:00:07')]),
  // el sensor no transmitió hoy y el visor dice 0.0 mm; la napa negativa; la humedad en fracción; un sensor viejo
  'estado:IHREDA-EMA-9003': p([s(L, LN, '0.0 mm', '2026-01-09 23:50:00'), s(N, NN, '-2.5 m'), s('humedad', 'Humedad', '0.29 %'), s(T, TN, '21.0 °C'), s('presión atmosférica', 'Presión Atmosférica', '600.0 hPa'),
    s('velocidad del viento', 'Velocidad del Viento', '1.8 km/h', '2026-01-06 20:00:00', 'offline')]),
  'estado:VARELA-FV_9004': p([s('nivelagua', 'Nivel Prueba', '0.0 m', '10/01/2026 12:03'), s('temperatura', TN, '18.2 ºC', '10/01/2026 12:03'), s('sensaciontermica', 'Sensación Térmica', '18.2 ºC', '10/01/2026 12:03'),
    s('vientorafaga', 'Ráfaga de Viento', '72.0 km/h', '10/01/2026 12:03'), s('precipitaciondiaria', LN, '1.2 mm', '10/01/2026 12:03'), s('precipitacionmes', 'Lluvia Mensual', '71.1 mm', '10/01/2026 12:03')]),
  'serie:COMIREC-EMA-9001': p([{ chart_type: 'line', datasets: [{ label: RN, data: [1.2, null, 1.4] }], labels: ['2026-01-09 00:00', '2026-01-09 00:10', '2026-01-09 23:50'], options: {} }], { dia: '2026-01-09' }),
  'serie:FDX-EMA-9002': p([], { dia: '2026-01-09' }),
};
fs.writeFileSync(new URL('./ronda.json', import.meta.url), JSON.stringify({ leido: '2026-01-10T15:10:00.000Z', partes }, null, 1) + '\n');
