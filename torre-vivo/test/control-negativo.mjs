// Control negativo CONTADO de torre-vivo: se rompe UNA regla por vez en una copia (carpeta temporal) y se corren ahí los
// tests que la cubren; cada mutante tiene que hacer fallar al menos uno. Antes se corre la copia SIN tocar: tiene que pasar.
// Correr (desde la raíz del repo): node torre-vivo/test/control-negativo.mjs        (~5 min: el simulador tarda)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const T = (n) => `torre-vivo/test/${n}.test.mjs`;
const RAPIDOS = ['receptor', 'qc', 'fallas'].map(T);
const SIM = [T('simulador')];

// [nombre, archivo, buscar, reemplazo, tests]
const MUTANTES = [
  ['receptor · no controla el checksum', 'torre-vivo/lib/receptor.mjs', 'if (sha256(buf) !== shaDeclarado) {', 'if (false) {', RAPIDOS],
  ['receptor · escribe aunque exista (pisa duplicados)', 'torre-vivo/lib/receptor.mjs', '{ soloSiNoExiste: true, tipo:', '{ soloSiNoExiste: false, tipo:', RAPIDOS],
  ['receptor · acepta archivos de otra torre', 'torre-vivo/lib/receptor.mjs', "if (n.torre !== torre) return r(403", "if (false) return r(403", RAPIDOS],
  ['credencial · no compara el token', 'torre-vivo/lib/credenciales.mjs', 'if (!crypto.timingSafeEqual(a, b))', 'if (false)', RAPIDOS],
  ['formato · no cuenta las filas del crudo', 'torre-vivo/lib/formato.mjs', "if (lineas.length - 2 !== n) return { ok: false", "if (false) return { ok: false", RAPIDOS],
  ['inventario · ignora los «sin dato»', 'torre-vivo/lib/inventario.mjs', 'else if (sd.has(sello(t))) out.sinDato++;', '', RAPIDOS],
  ['qc · sin la regla de lluvia', 'torre-vivo/lib/qc.mjs', "marca(['FC', 'LE'], 'lluvia');", ';', RAPIDOS],
  ['fallas · la comunicación cortada llama a un humano', 'torre-vivo/lib/fallas.mjs', "fallas.push(falla('callada', 'comunicacion', 'comunicacion',", "fallas.push(falla('callada', 'urgente', 'comunicacion',", RAPIDOS],
  ['fallas · sin lente sucia', 'torre-vivo/lib/fallas.mjs', 'senal24 < u.senalSuciaPct)', 'senal24 < 0)', RAPIDOS],
  ['fallas · las banderas con lluvia cuentan', 'torre-vivo/lib/fallas.mjs', 'const secas6 = u6.filter((f) => !llovio(filas, f.ms, 3));', 'const secas6 = u6;', RAPIDOS],
  ['fallas · sin torre inclinada', 'torre-vivo/lib/fallas.mjs', 'Math.abs(incl - base.inclinacionDeg) > u.inclinacionDeg)', 'false)', RAPIDOS],
  ['fallas · sin proyección de batería', 'torre-vivo/lib/fallas.mjs', 'if (m > u.bateriaPendienteVdia || !bajando) return { dias: null, minimos };', 'return { dias: null, minimos };', RAPIDOS],
  ['fallas · sin histéresis de batería', 'torre-vivo/lib/fallas.mjs', "abiertas.has('bateria') ? u.bateriaCierreDias : u.bateriaUrgenteDias", 'u.bateriaUrgenteDias', SIM],
  ['fallas · sin agua en el gabinete', 'torre-vivo/lib/fallas.mjs', 'rh2 > u.gabineteAguaRh)', 'rh2 > 999)', RAPIDOS],
  ['fallas · el reloj no se mira', 'torre-vivo/lib/fallas.mjs', 'Math.abs(deriva) > u.relojVisitaS)', 'false)', RAPIDOS],
  ['fallas · RH saturado cuenta como clavado', 'torre-vivo/lib/fallas.mjs', "if (v === 'RH' && xs[0] >= 99.5) continue;", '', RAPIDOS],
  ['fallas · lo no evaluable se da por sano (cierra)', 'torre-vivo/lib/fallas.mjs', 'const evaluadas = CODIGOS.filter((c) => !noEval.has(c));', 'const evaluadas = [...CODIGOS];', RAPIDOS],
  ['incidentes · el aviso se repite', 'torre-vivo/lib/incidentes.mjs', 'if (a.avisar && !i.avisado) {', 'if (a.avisar) {', RAPIDOS],
  ['incidentes · lo no evaluado se cierra', 'torre-vivo/lib/incidentes.mjs', 'if (abiertasPorClave.has(clave) || !ev.has(clave)) continue;', 'if (abiertasPorClave.has(clave)) continue;', RAPIDOS],
  ['torre · no pide los atrasados al volver', 'torre-vivo/simulador/torre-sim.mjs', 'if (volvio || ms - est.ultimoPendientes >= H) {', 'if (false) {', SIM],
];

const COPIAR = ['torre-vivo', 'sipan-alto-valle/lib'];
function copia() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'torre-cn-'));
  for (const rel of COPIAR) fs.cpSync(path.join(RAIZ, rel), path.join(d, rel), { recursive: true });
  return d;
}
function correr(d, tests) {
  const r = spawnSync(process.execPath, ['--test', ...tests], { cwd: d, encoding: 'utf8' });
  const m = /# fail (\d+)/.exec(r.stdout || '') || /ℹ fail (\d+)/.exec(r.stdout || '');
  return m ? Number(m[1]) : (r.status ? 1 : 0);
}

const base = copia();
const rojosBase = correr(base, [...RAPIDOS, ...SIM]);
fs.rmSync(base, { recursive: true, force: true });
if (rojosBase) { console.error(`la copia SIN mutar tiene ${rojosBase} test(s) en rojo: arreglar antes`); process.exit(1); }
console.log('copia sin mutar: verde');

let vivos = 0;
for (const [nombre, rel, buscar, poner, tests] of MUTANTES) {
  const d = copia();
  const f = path.join(d, rel);
  const s = fs.readFileSync(f, 'utf8');
  if (!s.includes(buscar)) { console.error(`✗ ${nombre}: el texto a romper no está (¿cambió el código?)`); vivos++; fs.rmSync(d, { recursive: true, force: true }); continue; }
  fs.writeFileSync(f, s.replace(buscar, () => poner));
  const rojos = correr(d, tests);
  fs.rmSync(d, { recursive: true, force: true });
  console.log(`${rojos ? '✓ muerto ' : '✗ VIVO   '} ${nombre}${rojos ? ` (${rojos} test(s) en rojo)` : ''}`);
  if (!rojos) vivos++;
}
console.log(`${MUTANTES.length - vivos}/${MUTANTES.length} mutantes muertos`);
process.exit(vivos ? 1 : 0);
