// HN AGRO · robot de avisos · EL CLIENTE DE ACTIONS (sólo hn-colectores, con el GITHUB_TOKEN de la corrida). USO INTERNO.
// Lee las corridas de un workflow y el paso que falló; relanza (workflow_dispatch) y cancela una corrida trabada.
// El GITHUB_TOKEN necesita `actions: write` (como la cadena de vigia-estaciones). Nunca se imprime el token ni la respuesta.
export const API = 'https://api.github.com';

export function clienteActions({ token, repo, fetchFn = globalThis.fetch, ref = 'main' } = {}) {
  if (!token || !repo) return null;
  const H = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'hn-colectores-robot-avisos' };
  async function pedir(metodo, ruta, cuerpo) {
    const r = await fetchFn(API + ruta, { method: metodo, headers: { ...H, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw Object.assign(new Error('GitHub ' + r.status), { http: r.status });
    return r.status === 204 || r.status === 202 ? null : r.json();
  }
  return {
    /** Las últimas corridas: [{ id, status, conclusion, event, creada (ms), actualizada (ms) }], la más nueva primero. */
    async corridas(workflow, n = 10) {
      const j = await pedir('GET', `/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=${n}`);
      return ((j && j.workflow_runs) || []).map((x) => ({ id: x.id, status: x.status, conclusion: x.conclusion, event: x.event, intento: x.run_attempt ?? null,
        creada: Date.parse(x.run_started_at || x.created_at), actualizada: Date.parse(x.updated_at) }));
    },
    /** El nombre del primer paso que falló (o null). Sólo el NOMBRE: el log puede traer datos. */
    async pasoFallido(runId) {
      const j = await pedir('GET', `/repos/${repo}/actions/runs/${runId}/jobs`);
      for (const job of (j && j.jobs) || []) for (const s of job.steps || []) if (s.conclusion === 'failure') return String(s.name).slice(0, 80);
      return null;
    },
    async relanzar(workflow, inputs = {}) { await pedir('POST', `/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, { ref, inputs }); return true; },
    async cancelar(runId) { await pedir('POST', `/repos/${repo}/actions/runs/${runId}/cancel`); return true; },
    /** [fix/robot-trabada] UNA corrida por id: { id, intento (run_attempt), status, conclusion, workflow (el archivo: «estaciones-privadas.yml»), creada }. */
    async corrida(runId) {
      const x = await pedir('GET', `/repos/${repo}/actions/runs/${runId}`);
      return x && { id: x.id, intento: x.run_attempt ?? null, status: x.status, conclusion: x.conclusion, workflow: String(x.path || '').split('@')[0].split('/').pop(),
        creada: Date.parse(x.run_started_at || x.created_at) };
    },
    /** [fix/robot-trabada] force-cancel: para el runner colgado que no atiende el cancel común (misma API, `actions: write`). */
    async forzarCancelacion(runId) { await pedir('POST', `/repos/${repo}/actions/runs/${runId}/force-cancel`); return true; },
  };
}
