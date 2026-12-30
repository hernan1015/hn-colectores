// node --test estaciones-privadas/cadena.test.mjs
// [30/12 · informe estaciones-flojas] LA CADENA DE RONDAS: se corre EL BLOQUE `run:` del workflow tal cual está en el .yml.txt, en
// bash y con `-e` como GitHub, con un reloj de mentira: `date`, `sleep` y `node` son funciones que leen y adelantan un archivo.
// La ronda de mentira hace lo de ronda.mjs con la marca _rondas/<hora UTC>: si la hora ya está hecha, sale enseguida.
//   CADENA_WF=<archivo .yml> prueba otro workflow (el vivo de antes del arreglo da rojo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const WF = fs.readFileSync(process.env.CADENA_WF || path.join(DIR, 'estaciones-privadas.workflow.yml.txt'), 'utf8');
const BASH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'bash'].find((b) => b === 'bash' || fs.existsSync(b)) : 'bash';
const MIN = 60, HORA = 3600;
const LUNES = Date.parse('2026-01-05T00:00:00Z') / 1000;
const a = (h, m = 0, s = 0) => LUNES + h * HORA + m * MIN + s;

function bloque(wf) {
  const l = wf.replace(/\r/g, '').split('\n');
  const paso = l.findIndex((x) => /^ {6}- name: Rondas/.test(x));
  const i = l.findIndex((x, j) => j > paso && /^ {8}run: \|$/.test(x));
  const fin = l.findIndex((x, j) => j > i && x.trim() && !x.startsWith(' '.repeat(10)));
  assert.ok(paso > 0 && i > 0 && fin > i, 'el paso de las rondas');
  return l.slice(i + 1, fin).map((x) => x.slice(10)).join('\n');
}
const FALSOS = `
date() { local x; read -r x < reloj; echo "$x"; }
sleep() { local x; read -r x < reloj; echo $(( x + $1 )) > reloj; }
node() {
  local x h d; read -r x < reloj
  case "$*" in
    "estaciones-privadas/ronda.mjs")
      h=$(( x / 3600 ))
      if [ -e "hecha-$h" ]; then echo "ya $h $x $x" >> registro; echo $(( x + 1 )) > reloj; return 0; fi
      : > "hecha-$h"; read -r d < dura; [ -e "dura-$h" ] && read -r d < "dura-$h"
      echo $(( x + d )) > reloj; echo "ronda $h $x $(( x + d ))" >> registro ;;
    *--helada*) echo '{"helada":"no_toca"}' ;;
    *parsear.mjs*) echo $(( x + 60 )) > reloj ;;
  esac
}
`;
const ARRANQUE = 40, RELANZO = 30;   // segundos: checkout + npm ci, y lo que tarda en salir la corrida relanzada

/** Corridas encadenadas hasta `hasta`. dura = segundos de cada ronda; largas = { hora: segundos }. */
function cadena({ desde, hasta, dura, largas = {}, wf = WF, corridas = 99 }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cadena-'));
  try {
    fs.writeFileSync(path.join(d, 'dura'), dura + '\n');
    for (const [h, s] of Object.entries(largas)) fs.writeFileSync(path.join(d, 'dura-' + (LUNES / HORA + Number(h))), s + '\n');
    fs.writeFileSync(path.join(d, 'registro'), '');
    fs.writeFileSync(path.join(d, 'bloque.sh'), FALSOS + bloque(wf));
    const jobs = [];
    let t = desde;
    while (t < hasta && jobs.length < corridas) {
      fs.writeFileSync(path.join(d, 'reloj'), t + ARRANQUE + '\n');
      const r = spawnSync(BASH, ['-e', 'bloque.sh'], { cwd: d, encoding: 'utf8', timeout: 120000, env: { ...process.env, PARSEO_ON: 'si', PARSEO_PG_URL: 'x' } });
      assert.equal(r.status, 0, r.stderr);
      const fin = Number(fs.readFileSync(path.join(d, 'reloj'), 'utf8'));
      jobs.push({ ini: t, fin, min: (fin - t) / MIN });
      t = fin + RELANZO;
    }
    const reg = fs.readFileSync(path.join(d, 'registro'), 'utf8').trim().split('\n').map((x) => x.split(' '))
      .map(([que, h, i, f]) => ({ que, h: Number(h) - LUNES / HORA, ini: Number(i), fin: Number(f) }));
    return { jobs, reg, rondas: reg.filter((x) => x.que === 'ronda') };
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
}
const horas = (r) => r.rondas.map((x) => x.h);
const seguidas = (de, n) => Array.from({ length: n }, (_, i) => de + i);
const timeoutMin = (wf) => Number(/timeout-minutes: (\d+)/.exec(wf)[1]);

/** Lo que vale siempre: ninguna hora salteada ni repetida, de a una, y cada corrida entra en el timeout del job. */
function sana(r, desdeHora, nombre) {
  assert.deepEqual(horas(r), seguidas(desdeHora, r.rondas.length), nombre + ': todas las horas, una vez cada una');
  for (let i = 1; i < r.reg.length; i++) assert.ok(r.reg[i].ini >= r.reg[i - 1].fin, nombre + ': dos rondas a la vez');
  for (const j of r.jobs) assert.ok(j.min <= timeoutMin(WF), `${nombre}: una corrida de ${j.min.toFixed(1)} min pasa el timeout`);
}

test('ronda corta (6 min): una por hora, en el minuto 11', () => {
  const r = cadena({ desde: a(9, 10, 20), hasta: a(19), dura: 6 * MIN });
  sana(r, 9, 'corta');
  assert.ok(r.rondas.length >= 10);
  // salvo la primera de cada corrida, en el :11 exacto
  const primeras = new Set(r.jobs.map((j) => j.ini + ARRANQUE));
  for (const x of r.rondas) if (!primeras.has(x.ini)) assert.equal(x.ini % HORA, 11 * MIN);
});

test('ronda de 50 min que termina pasada la hora: no se saltea la siguiente (el caso de cada 3 h, y todas)', () => {
  const cada3 = Object.fromEntries([9, 12, 15, 18].map((h) => [h, 50 * MIN]));
  const r = cadena({ desde: a(8, 10, 20), hasta: a(20), dura: 43 * MIN, largas: cada3 });
  sana(r, 8, 'cada 3 h');
  assert.ok(r.rondas.length >= 12);
  assert.ok(r.rondas.some((x) => Math.floor(x.fin / HORA) > Math.floor(x.ini / HORA)), 'alguna ronda cruza la hora');
  sana(cadena({ desde: a(8, 10, 20), hasta: a(16), dura: 50 * MIN }), 8, 'todas de 50');
});

test('ronda de más de una hora (75 min): la siguiente arranca apenas termina, y después vuelve al :11', () => {
  const r = cadena({ desde: a(9, 10, 20), hasta: a(13), corridas: 1, dura: 20 * MIN, largas: { 9: 75 * MIN } });
  sana(r, 9, '75 min');
  assert.equal(r.rondas[1].ini, r.rondas[0].fin + 60, 'sin esperar más que el parseo');
  assert.equal(r.rondas[2].ini % HORA, 11 * MIN);
});

test('el fin de la cadena y el relanzamiento: arranque a cualquier minuto, sin huecos, sin repetir y sin pasar el timeout', () => {
  for (const [h, m] of [[9, 0], [9, 10], [9, 25], [9, 54]]) sana(cadena({ desde: a(h, m, 50), hasta: a(20), dura: 50 * MIN }), 9, `arranque ${h}:${m}`);
});

test('una corrida nueva que cae en una hora ya hecha no la repite y toma la próxima a los :11', () => {
  const r = cadena({ desde: a(9, 10, 20), hasta: a(20), dura: 10 * MIN });
  const ya = r.reg.filter((x) => x.que === 'ya');
  assert.ok(ya.length >= 1, 'el escenario tiene que pasar por una hora ya hecha');
  sana(r, 9, 'relanzada');
});

test('no corren dos cadenas a la vez: el grupo de concurrencia espera, no cancela', () => {
  assert.match(WF, /\nconcurrency:\n {2}group: colector-estaciones-privadas\n {2}cancel-in-progress: false\n/);
});

test('control negativo: cada pieza del arreglo, deshecha, rompe algo', () => {
  const con = (de, a_) => { const x = WF.replace(de, a_); assert.notEqual(x, WF, 'el mutante no se aplicó: ' + de); return x; };
  // prox desde que TERMINÓ (lo que corría): con rondas de 50 min hace una hora sí y una no
  const viejo = con('prox=$(( (ini/3600 + 1)*3600 + 11*60 ))', 'ahora=$(date +%s); prox=$(( (ahora/3600 + 1)*3600 + 11*60 ))');
  assert.deepEqual(horas(cadena({ desde: a(9, 10, 20), hasta: a(13), corridas: 1, dura: 50 * MIN, wf: viejo })).slice(0, 3), [9, 11, 13]);
  // 5 h en vez de 285 min: la última ronda arranca a las 4 h 59 y la corrida pasa los 350 min (GitHub la cancela)
  const cinco = con('285*60', '5*3600');
  assert.ok(cadena({ desde: a(9, 10, 50), hasta: a(13), corridas: 1, dura: 50 * MIN, wf: cinco }).jobs[0].min > timeoutMin(WF));
});
