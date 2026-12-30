// node --test estaciones-privadas/heladas.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tocaHelada, horaAR, claveMini, UN_PEDIDO } from './heladas.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const utc = (s) => new Date(s);

test('la guarda: julio a las 5 ART toca; hoy (diciembre) NO; a las 10 ART no; la llave «no» la apaga', () => {
  assert.deepEqual(tocaHelada(utc('2027-07-15T08:00:00Z')), { toca: true, motivo: 'temporada_de_heladas' });   // 05:00 ART
  assert.equal(tocaHelada(utc('2026-12-01T06:00:00Z')).motivo, 'fuera_de_temporada');                           // ahora: no corre
  assert.equal(tocaHelada(utc('2027-07-15T13:00:00Z')).motivo, 'fuera_de_hora');                                 // 10:00 ART
  assert.equal(tocaHelada(utc('2027-07-15T08:00:00Z'), { ESTACIONES_HELADAS: 'no' }).motivo, 'llave_apagada');
  assert.equal(tocaHelada(utc('2027-07-15T08:00:00Z'), { ESTACIONES_HELADAS: 'si' }).toca, true);
});

test('los bordes en hora argentina: 0:00 entra, 8:59 entra, 9:00 no; el 1/5 a las 0:00 ART (30/4 21:00 UTC) ya es mayo', () => {
  assert.equal(tocaHelada(utc('2027-06-10T03:00:00Z')).toca, true);    // 00:00 ART
  assert.equal(tocaHelada(utc('2027-06-10T11:59:00Z')).toca, true);    // 08:59 ART
  assert.equal(tocaHelada(utc('2027-06-10T12:00:00Z')).toca, false);   // 09:00 ART
  assert.equal(tocaHelada(utc('2027-05-01T03:00:00Z')).toca, true);    // 1/5 00:00 ART
  assert.equal(tocaHelada(utc('2027-05-01T02:59:00Z')).toca, false);   // 30/4 23:59 ART (abril)
  assert.equal(tocaHelada(utc('2027-10-01T05:00:00Z')).toca, false);   // octubre
  // control negativo: con la hora UTC (sin restar 3 h) el 30/4 21:00 UTC ya parecería mayo y 23:59 ART parecería 02 h
  assert.equal(horaAR(utc('2027-05-01T02:59:00Z')).mes, 4);
  assert.notEqual(utc('2027-05-01T02:59:00Z').getUTCMonth() + 1, horaAR(utc('2027-05-01T02:59:00Z')).mes);
});

test('sólo redes de un pedido; la clave de R2 no pisa la de la ronda horaria (:11)', () => {
  assert.deepEqual([...UN_PEDIDO], ['siga', 'eeaoc', 'mendoza', 'sanluis', 'bcp']);
  for (const r of ['weatherlink', 'weathercloud', 'entrerios', 'ina']) assert.ok(!UN_PEDIDO.includes(r));
  assert.equal(claveMini('estaciones-internas/', 'siga', utc('2027-07-15T08:21:00Z')), 'estaciones-internas/siga/2027-07-15/0821.json');
  assert.notEqual(claveMini('p/', 'siga', utc('2027-07-15T08:21:00Z')), claveMini('p/', 'siga', utc('2027-07-15T08:11:00Z')));
});

/* El workflow nuevo va como estaciones-privadas.workflow.yml.txt: el token de pc-nanci no tiene el permiso «workflow» de GitHub.
   Local lo copia a .github/workflows/estaciones-privadas.yml. Desde ese momento el test de abajo exige que sean IGUALES. */
const TXT = path.join(RAIZ, 'estaciones-privadas/estaciones-privadas.workflow.yml.txt');
const REAL = path.join(RAIZ, '.github/workflows/estaciones-privadas.yml');

test('el workflow real: o es todavía el viejo (sin parseo en el lazo) o es IGUAL al .txt', () => {
  const real = fs.readFileSync(REAL, 'utf8');
  if (!real.includes('parsear 2')) return;               // todavía sin copiar
  let txt = fs.readFileSync(TXT, 'utf8');
  // [21/12] copia pendiente del respaldo cada hora: mientras el real siga con '11 */2', tiene que ser igual al .txt salvo eso
  if (real.includes("- cron: '11 */2 * * *'")) {
    txt = txt.replace(/^# \[21\/12\] El respaldo pasa de cada 2 h[^\n]*\n#[^\n]*\n/m, '').replace("- cron: '11 * * * *'", "- cron: '11 */2 * * *'");
  }
  // [30/12] copia pendiente de la llave del diario: mientras el real no la tenga, tiene que ser igual al .txt salvo esa línea
  if (!real.includes('ESTACIONES_DIARIO')) txt = txt.replace(/^ +ESTACIONES_DIARIO: [^\n]*\n/m, '');
  // [30/12] copia pendiente de `prox` desde el inicio y los 285 min: mientras el real siga con 5*3600, igual salvo eso
  if (real.includes('+ 5*3600 ))')) {
    txt = txt.replace(/^ *# \[30\/12\] 285 min[^\n]*\n/m, '').replace('285*60 ))', '5*3600 ))').replace(/^ *ini=\$\(date \+%s\)\n/m, '')
      .replace(/^ *# \[30\/12\] la próxima sale[^\n]*\n[^\n]*\n/m, '').replace('prox=$(( (ini/3600', 'ahora=$(date +%s); prox=$(( (ahora/3600')
      .replace('ahora=$(date +%s); t=$((', 't=$((');
  }
  assert.equal(real, txt);
});

test('el workflow: parseo después de CADA ronda horaria, la mini de heladas entre rondas, las dos con su llave', () => {
  const y = fs.readFileSync(TXT, 'utf8');
  const lazo = y.slice(y.indexOf('while [ $(date +%s) -lt $fin ]'));
  const iRonda = lazo.indexOf('node estaciones-privadas/ronda.mjs ||'), iParseo = lazo.indexOf('parsear 2');
  assert.ok(iRonda >= 0 && iParseo > iRonda, 'el parseo va después de la ronda, dentro del lazo');
  assert.ok(iParseo < lazo.indexOf('prox='), 'y antes de esperar la hora siguiente');
  assert.match(lazo, /ronda\.mjs --helada/);
  assert.match(y, /ESTACIONES_HELADAS: \$\{\{ vars\.ESTACIONES_HELADAS \}\}/);
  assert.match(y, /\[ "\$PARSEO_ON" = "si" \]/);
  assert.match(y, /npm ci --prefix estaciones-parseo/);
  assert.match(y, /sparse-checkout: \|[\s\S]*estaciones-parseo/);
  // control negativo: la forma de antes (sin parseo en el lazo) no pasaría este test
  const viejo = lazo.replace('parsear 2\n', '');
  assert.equal(viejo.indexOf('parsear 2'), -1);
});

test('ronda.mjs: el modo --helada usa la guarda y sólo las redes de un pedido (sin el datohorario del SIGA)', () => {
  const r = fs.readFileSync(path.join(RAIZ, 'estaciones-privadas/ronda.mjs'), 'utf8');
  const bloque = r.slice(r.indexOf("if (process.argv.includes('--helada'))"), r.indexOf('// Una ronda por hora UTC'));
  assert.match(bloque, /tocaHelada\(ahora, process\.env\)/);
  assert.match(bloque, /if \(!g\.toca\) \{.*process\.exit\(0\); \}/);
  assert.match(bloque, /await redes\(UN_PEDIDO, true\)/);
  assert.doesNotMatch(bloque, /weatherlink\(\)|weathercloud\(\)/);
  assert.match(r, /if \(!corte && !tope && red\.extra && !soloUnPedido\)/);
  assert.ok(r.indexOf("process.argv.includes('--helada')") < r.indexOf('const kHecha'), 'la mini no toca la marca de la hora');
});
