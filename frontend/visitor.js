(() => {
  const key = "ecoflow.visit.v1";
  const simulationKey = "ecoflow.simulation.v1";
  // Último resultado bom da projeção, por configuração. Só nesta aba (sessionStorage) e só o que já veio da API.
  const lastKey = "ecoflow.visit.last.v1";
  const lastLimit = 3;
  const scenarios = Object.freeze({ ceu_limpo: "Ensolarado", nublado: "Nublado", falha_painel: "Falha no painel" });
  const validTime = value => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  let promise, result, lastError, ageTimer, retryUntil = 0, requestedKey;
  const numeric = ["latitude", "longitude", "performanceRatio", "tariffPerKwh", "investment"];

  function current() {
    try {
      const value = JSON.parse(sessionStorage.getItem(key));
      if (!value?.settings || !Number.isFinite(value.installedPowerW)) return null;
      const settings = value.settings;
      if (typeof settings.name !== "string" || typeof settings.timezone !== "string" ||
          numeric.some(field => !Number.isFinite(settings[field]))) return null;
      new Intl.DateTimeFormat("pt-BR", { timeZone: settings.timezone });
      return { ...settings, installedPowerW: value.installedPowerW };
    } catch { return null; }
  }

  function simulation() {
    try {
      const data = JSON.parse(sessionStorage.getItem(simulationKey));
      if (typeof data?.cenario !== "string" || !Object.hasOwn(scenarios, data.cenario) || !validTime(data.hora)) return null;
      return { cenario: data.cenario, hora: data.hora };
    } catch { return null; }
  }

  function selectSimulation(cenario, hora) {
    if (typeof cenario !== "string" || !Object.hasOwn(scenarios, cenario) || !validTime(hora)) {
      throw new Error("Cenário ou horário inválido.");
    }
    sessionStorage.setItem(simulationKey, JSON.stringify({ cenario, hora }));
    updateBanner();
  }

  function stopSimulation() {
    sessionStorage.removeItem(simulationKey);
    updateBanner();
  }

  function updateBanner() {
    const site = current();
    const banner = document.getElementById("visit-banner");
    if (!banner) return;
    const active = simulation();
    const details = banner.querySelector(".visit-simulation");
    const showSimulation = active && !document.getElementById("simulation-state");
    banner.hidden = !site && !showSimulation;
    details.hidden = !showSimulation;
    details.textContent = showSimulation
      ? "Simulação temporária — somente nesta sessão · " + scenarios[active.cenario] + " · " + active.hora : "";
    banner.querySelector(".visit-installation").hidden = !site;
    const restoreButton = banner.querySelector("button");
    if (restoreButton) restoreButton.hidden = !site;
    if (!site) return;
    banner.querySelector(".visit-location").textContent = site.name + " · " +
      (site.installedPowerW / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 4 }) + " kWp";
    document.getElementById("shell-site").textContent = site.name;
    window.EcoFlowSiteDate?.(site.timezone);
  }

  function reset() {
    clearTimeout(ageTimer);
    promise = result = lastError = requestedKey = undefined;
    retryUntil = 0;
    updateBanner();
  }

  function ageWeather() {
    clearTimeout(ageTimer);
    if (!result) return;
    const now = Date.now();
    const age = status => !status.stale && Date.parse(status.validUntil) <= now
      ? { ...status, stale: true, status: "delayed" } : status;
    const climate = age(result.meteorologia), forecast = age(result.previsao_meteorologia), solar = age(result.solar.meteorologia);
    const next = Math.min(...[climate, forecast, solar].filter(status => !status.stale).map(status => Date.parse(status.validUntil) || Infinity));
    if (Number.isFinite(next)) ageTimer = setTimeout(ageWeather, Math.max(0, next - now));
    if (climate === result.meteorologia && forecast === result.previsao_meteorologia && solar === result.solar.meteorologia) return;
    result = { ...result, meteorologia: climate, previsao_meteorologia: forecast,
      clima: result.clima && { ...result.clima, meteorologia: climate },
      solar: { ...result.solar, meteorologia: solar, stale: solar.stale,
        ...(solar.stale ? { current: null, monthlyProjectionKWh: null, projectionBasisDays: null } : {}) } };
    window.dispatchEvent(new Event("ecoflow-visit-aged"));
  }

  function apply(settings, official) {
    const installedPowerW = settings.panelCount == null ? official.installedPowerW : settings.panelCount * settings.panelPowerWp;
    sessionStorage.setItem(key, JSON.stringify({ settings, installedPowerW }));
    reset();
  }

  function restore() {
    sessionStorage.removeItem(simulationKey);
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(lastKey);
    reset();
  }

  // Chave curta derivada da configuração (coordenadas, fuso, composição e premissas), sem repeti-la no armazenamento.
  function fingerprint(input) {
    let h = 0x811c9dc5;
    for (const char of JSON.stringify(input)) { h ^= char.charCodeAt(0); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }

  function lastResults() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(lastKey));
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  }

  function remember(id, value) {
    if (!value?.clima || !value.solar) return;
    try {
      const saved = lastResults();
      delete saved[id];
      saved[id] = value;
      for (const old of Object.keys(saved).slice(0, -lastLimit)) delete saved[old];
      sessionStorage.setItem(lastKey, JSON.stringify(saved));
    } catch { /* Sem espaço na sessão: segue sem guardar. */ }
  }

  // A observação do clima orienta o rótulo "Dados de HH:MM" quando o dado envelhece.
  function withObservation(value) {
    const observedAt = value?.clima?.observedAt;
    if (!observedAt || !value.meteorologia || value.meteorologia.observedAt) return value;
    const climate = { ...value.meteorologia, observedAt };
    return { ...value, meteorologia: climate, clima: { ...value.clima, meteorologia: climate } };
  }

  // O servidor não respondeu: devolve o último resultado bom desta configuração, marcado como antigo.
  function outdated(previous, error) {
    const limited = error?.status === 502 && Number.isFinite(error.retryAfter) && error.retryAfter > 0;
    const retryAt = Number.isFinite(error?.retryAfter) && error.retryAfter > 0 ? new Date(Date.now() + error.retryAfter * 1000).toISOString() : null;
    const mark = status => ({ ...status, stale: true, validUntil: null, retryAt, status: limited ? "rate_limited" : "failed" });
    const value = withObservation(previous);
    const climate = mark(value.meteorologia), solar = mark(value.solar.meteorologia);
    return { ...value, meteorologia: climate, previsao_meteorologia: mark(value.previsao_meteorologia), servedFromSession: true,
      clima: value.clima && { ...value.clima, meteorologia: climate },
      solar: { ...value.solar, meteorologia: solar, stale: true, current: null, monthlyProjectionKWh: null, projectionBasisDays: null } };
  }

  function project(settings) {
    const { installedPowerW, ...input } = settings;
    const id = fingerprint(input);
    return window.EcoFlowAPI.requestJSON("/api/estimativas/personalizadas", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), timeoutMs: 90000,
    }).then(value => {
      const normalized = withObservation(value);
      remember(id, normalized);
      return normalized;
    }, error => {
      const previous = lastResults()[id];
      if (!previous?.solar?.meteorologia || !previous.meteorologia || !previous.previsao_meteorologia) throw error;
      return outdated(previous, error);
    });
  }

  function load(force = false) {
    const site = current();
    if (!site) return Promise.resolve(null);
    const { installedPowerW, ...settings } = site;
    const body = JSON.stringify(settings);
    if (requestedKey !== body) { reset(); requestedKey = body; }
    if (lastError && Date.now() < retryUntil) return Promise.reject(lastError);
    if (result && (!force || Date.now() < retryUntil)) return Promise.resolve(result);
    if (promise) return promise;
    const task = project(site).then(value => {
      if (promise === task) {
        result = value;
        lastError = undefined;
        retryUntil = Math.max(0, ...[value.meteorologia, value.previsao_meteorologia, value.solar.meteorologia]
          .filter(status => status.stale).map(status => Date.parse(status.retryAt) || 0));
        // Sem prazo do servidor, espera um pouco antes de insistir depois de servir o resultado guardado.
        if (value.servedFromSession) retryUntil = Math.max(retryUntil, Date.now() + 5000);
        ageWeather();
      }
      return value;
    }).catch(error => {
      if (promise === task) {
        lastError = error;
        retryUntil = Date.now() + (error.retryAfter || 5) * 1000;
      }
      throw error;
    }).finally(() => { if (promise === task) promise = undefined; });
    promise = task;
    return task;
  }

  window.EcoFlowVisit = Object.freeze({ current, apply, restore, load, project,
    scenarios, validTime, simulation, selectSimulation, stopSimulation,
    siteName: official => current()?.name || official, timezone: official => current()?.timezone || official });
  // Ao voltar pelo cache de navegação, a página pode ter sido congelada antes
  // de uma alteração em outra tela. F5 e navegação normal mantêm a sessão.
  const state = () => JSON.stringify([current(), simulation()]);
  let frozen;
  window.addEventListener("pagehide", () => { frozen = state(); });
  window.addEventListener("pageshow", event => {
    if (event.persisted && frozen !== state()) window.location.reload();
  });
  document.addEventListener("DOMContentLoaded", () => {
    const banner = document.createElement("aside");
    banner.id = "visit-banner";
    banner.hidden = true;
    banner.setAttribute("aria-label", "Configurações da sessão");
    const description = document.createElement("div"), label = document.createElement("strong");
    label.textContent = "Instalação personalizada — sessão temporária";
    const location = document.createElement("span");
    location.className = "visit-location";
    description.append(label, location);
    description.className = "visit-installation";
    const details = document.createElement("a");
    details.className = "visit-simulation";
    details.href = "index.html#power-title";
    banner.append(description, details);
    if (!document.getElementById("installation-restore")) {
      const restoreButton = document.createElement("button");
      restoreButton.className = "tab";
      restoreButton.type = "button";
      restoreButton.textContent = "Restaurar configuração oficial";
      restoreButton.addEventListener("click", () => { restore(); window.location.reload(); });
      banner.append(restoreButton);
    }
    const heading = document.querySelector("main h1")?.closest("header");
    heading?.after(banner);
    updateBanner();
  });
})();
