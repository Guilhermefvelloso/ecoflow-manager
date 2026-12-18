/* Busca de cidades feita pelo navegador, direto no geocoding do Open-Meteo.
   Mesmos limites, validação e formato de saída de findCities (backend/src/services/weather-client.js).
   Carregada pelo navegador (window.EcoFlowOpenMeteo) e pelos testes em Node (module.exports). */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EcoFlowOpenMeteo = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";
  const ENDPOINT = "https://geocoding-api.open-meteo.com/v1/search";
  const LIMIT = 5;
  const CACHE_MS = 3600000;
  const CACHE_MAX = 64;
  const TIMEOUT_MS = 8000;
  // Espera quando o provedor limita sem informar o prazo (igual ao backend) e teto para prazos absurdos.
  const DEFAULT_RETRY_SECONDS = 60;
  const MAX_RETRY_SECONDS = 86400;
  // Depois de uma falha de rede, CORS ou 5xx a chamada direta fica suspensa e a busca usa só o backend.
  const DIRECT_PAUSE_MS = 300000;

  function failure(status, retryAfter, message) {
    return Object.assign(new Error(message || "Busca de cidades indisponível."), { status, retryAfter });
  }
  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const isNumber = (value, min = -Infinity, max = Infinity) =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
  const isText = value => typeof value === "string" && value.trim().length > 0 && value.length <= 160 &&
    !/[\u0000-\u001f\u007f]/.test(value);
  const validCoordinates = (lat, lon) => isNumber(lat, -90, 90) && isNumber(lon, -180, 180);

  // Mesmas regras de /api/buscar-cidade/:nome?sugestoes=1: de 3 a 120 caracteres, sem controle nem < >.
  function normalizeTerm(value) {
    if (typeof value !== "string") return null;
    const term = value.trim().replace(/\s+/g, " ");
    return term.length >= 3 && term.length <= 120 && !/[\x00-\x1f\x7f<>]/.test(term) ? term : null;
  }

  // Equivalente a findCities: 404 sem resultados, 502 para qualquer item ou formato inválido.
  function parseCities(data, limit = LIMIT) {
    if (!isObject(data) || data.error) throw failure(502);
    if (data.results === undefined || (Array.isArray(data.results) && data.results.length === 0)) {
      throw Object.assign(failure(404, undefined, "Cidade não encontrada"), { noResults: true });
    }
    if (!Array.isArray(data.results)) throw failure(502);
    return data.results.slice(0, limit).map(city => {
      if (!isObject(city) || !isText(city.name) || !validCoordinates(city.latitude, city.longitude) ||
          (city.admin1 != null && !isText(city.admin1))) throw failure(502);
      const cidade = [city.name, city.admin1].filter(Boolean).map(value => value.trim()).join(", ");
      if (!isText(cidade)) throw failure(502);
      let timezone = null;
      if (typeof city.timezone === "string" && /^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+$|^UTC$/.test(city.timezone)) {
        try {
          new Intl.DateTimeFormat("pt-BR", { timeZone: city.timezone });
          timezone = city.timezone;
        } catch { /* Fuso desconhecido neste navegador: mantém o fuso da instalação. */ }
      }
      return { cidade, lat: city.latitude, lon: city.longitude, timezone,
        ...(isText(city.country) ? { country: city.country.trim() } : {}) };
    });
  }

  function retrySeconds(value, now) {
    if (typeof value !== "string" || !value.trim()) return DEFAULT_RETRY_SECONDS;
    const text = value.trim();
    const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - now) / 1000);
    return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, MAX_RETRY_SECONDS) : DEFAULT_RETRY_SECONDS;
  }

  // Coordenadas digitadas à mão têm precisão de ~100 m antes de sair do navegador.
  function roundCoordinate(value, digits = 3) {
    if (!Number.isFinite(value)) return value;
    const factor = 10 ** digits;
    const rounded = Math.round(value * factor) / factor;
    return rounded === 0 ? 0 : rounded;
  }

  // Só o que o visitante digitou à mão é arredondado; coordenadas confiáveis (cidade escolhida, instalação carregada) ficam como estão.
  function manualCoordinates(input, trusted) {
    const rounded = {};
    for (const key of ["latitude", "longitude"]) rounded[key] = trusted && input[key] === trusted[key] ? input[key] : roundCoordinate(input[key]);
    return rounded;
  }

  function createCitySearch({ fetch: send, fallback, now = () => Date.now(), setTimer, clearTimer } = {}) {
    const wait = setTimer || ((callback, delay) => root.setTimeout(callback, delay));
    const stop = clearTimer || (id => root.clearTimeout(id));
    const cache = new Map();
    let active = null, blockedUntil = 0, pausedUntil = 0;

    async function direct(term, signal) {
      active?.abort();
      const controller = new AbortController();
      active = controller;
      const onAbort = () => controller.abort();
      if (signal?.aborted) { active = null; throw Object.assign(new Error("Busca cancelada."), { name: "AbortError" }); }
      signal?.addEventListener?.("abort", onAbort, { once: true });
      const timer = wait(() => controller.abort(), TIMEOUT_MS);
      const url = ENDPOINT + "?" + new URLSearchParams({ name: term, count: String(LIMIT), language: "pt", format: "json" });
      try {
        let response;
        try {
          // Sem cabeçalhos próprios: um GET simples não dispara pré-verificação (preflight) de CORS.
          response = await send(url, { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer" });
        } catch {
          if (signal?.aborted || active !== controller) throw Object.assign(new Error("Busca cancelada."), { name: "AbortError" });
          throw failure(0);
        }
        if (response.status === 429) {
          const seconds = retrySeconds(response.headers?.get?.("retry-after"), now());
          blockedUntil = now() + seconds * 1000;
          throw failure(429, seconds);
        }
        if (!response.ok) throw failure(response.status || 0);
        let data;
        try { data = await response.json(); }
        catch {
          if (signal?.aborted || active !== controller) throw Object.assign(new Error("Busca cancelada."), { name: "AbortError" });
          throw failure(502);
        }
        return parseCities(data);
      } finally {
        stop(timer);
        signal?.removeEventListener?.("abort", onAbort);
        if (active === controller) active = null;
      }
    }

    async function search(value, { signal } = {}) {
      const term = normalizeTerm(value);
      if (!term) throw failure(400, undefined, "Informe pelo menos três caracteres.");
      const key = term.toLocaleLowerCase("pt-BR");
      const hit = cache.get(key);
      if (hit && hit.expires > now()) return hit.cities.map(city => ({ ...city }));
      if (now() < blockedUntil) throw failure(429, Math.ceil((blockedUntil - now()) / 1000));
      let cities;
      if (now() >= pausedUntil) {
        try { cities = await direct(term, signal); }
        catch (error) {
          // Cancelamento, "sem resultados" e limite do provedor seguem para quem chamou; o resto usa o backend.
          if (error.name === "AbortError" || error.noResults || error.status === 429) throw error;
          pausedUntil = now() + DIRECT_PAUSE_MS;
        }
      }
      if (!cities) {
        const result = await fallback(term, signal);
        cities = result?.data;
        if (!Array.isArray(cities)) throw failure(502);
      }
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key, { cities, expires: now() + CACHE_MS });
      return cities.map(city => ({ ...city }));
    }

    return { search, state: () => ({ blockedUntil, pausedUntil, cached: cache.size }) };
  }

  // Instância da aba: fetch do navegador e, como plano B, a rota do backend usada antes desta busca.
  let shared;
  function searchCities(term, options) {
    shared ??= createCitySearch({
      fetch: (url, init) => root.fetch(url, init),
      fallback: (name, signal) => root.EcoFlowAPI.requestJSON("/api/buscar-cidade/" + encodeURIComponent(name) + "?sugestoes=1", { signal }),
    });
    return shared.search(term, options);
  }

  return Object.freeze({ searchCities, createCitySearch, parseCities, normalizeTerm, roundCoordinate, manualCoordinates, retrySeconds });
});
