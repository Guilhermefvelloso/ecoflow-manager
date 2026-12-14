// Cliente compartilhado da API. Credenciais existem apenas na requisição autorizada.
(function(global) {
  "use strict";
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(global.location.hostname);
  const baseURL = (global.ECOFLOW_BACKEND || (local
    ? `http://${global.location.hostname}:3001`
    : "")).replace(/\/$/, "");
  if (!baseURL) throw new Error("Configure a origem pública da API no build do frontend.");

  async function requestJSON(path, options = {}) {
    const { timeoutMs = local ? 15000 : 90000, ...request } = options;
    const controller = new AbortController();
    const timeout = global.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const signal = request.signal ? AbortSignal.any([controller.signal, request.signal]) : controller.signal;
      const response = await global.fetch(baseURL + path, { ...request, signal });
      if (!response.ok) {
        const error = new Error("Não foi possível concluir a solicitação à API.");
        error.status = response.status;
        error.retryAfter = Number(response.headers?.get?.("Retry-After")) || null;
        throw error;
      }
      return response.status === 204 ? null : await response.json();
    } finally {
      global.clearTimeout(timeout);
    }
  }

  global.EcoFlowAPI = Object.freeze({ baseURL, requestJSON });
})(window);
