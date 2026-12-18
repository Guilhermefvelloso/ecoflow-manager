(() => {
  const byId = id => document.getElementById("installation-" + id);
  const write = (id, text) => { byId(id).textContent = text; };
  const form = byId("form"), fields = form.elements;
  const save = form.querySelector('[type="submit"]');
  const discard = byId("discard"), reload = byId("reload"), advanced = byId("advanced");
  const dialog = byId("auth"), authForm = byId("auth-form");
  const confirmSave = authForm.querySelector('[type="submit"]');
  const cancel = byId("auth-cancel"), keyField = byId("admin-key");
  const adminOpen = byId("admin-open"), adminSave = byId("admin-save"), adminClose = byId("admin-close");
  const restore = byId("restore"), visit = window.EcoFlowVisit;
  const search = byId("city-search"), results = byId("city-results"), locationText = byId("location").querySelector("span");
  const bearings = [...form.querySelectorAll("[data-azimuth]")];
  const panels = byId("panels"), bearing = byId("bearing");
  const nominal = [...fields.powerOption.options].map(option => Number(option.value)).filter(Boolean);
  const named = ["name", "timezone"];
  const numbers = ["latitude", "longitude", "panelCount", "tiltDeg", "azimuthDeg", "tariffPerKwh", "investment"];
  const labels = {
    name: "Nome", timezone: "Fuso horário", latitude: "Latitude", longitude: "Longitude",
    panelCount: "Quantidade de placas", panelPowerWp: "Potência por placa", installedPowerW: "Potência total",
    tiltDeg: "Inclinação", azimuthDeg: "Azimute", performanceRatio: "Fator de desempenho",
    tariffPerKwh: "Tarifa", investment: "Valor investido"
  };
  const br = (value, digits = 2, minimumFractionDigits = 0) => value.toLocaleString("pt-BR", {
    maximumFractionDigits: digits, minimumFractionDigits
  });
  const money = (value, digits = 2) => "R$ " + br(value, digits, 2);
  const power = value => Number.isFinite(value) ? br(value, 4) + " Wp · " + br(value / 1000, 4, 2) + " kWp" : "—";
  let official, saved, baseline, dirty = false, busy = false, conflict = false;
  let adminSession, adminTimer;
  let saveNotice = false, searchTimer, lookup, searchBackoff = 0, cityTimezoneMissing = false;
  // Coordenadas que não foram digitadas à mão: da cidade escolhida (como o provedor devolve) ou da instalação carregada.
  let trustedCoordinates = null;
  const cityCache = new Map();
  const number = field => field.value === "" ? null : field.valueAsNumber;
  const warnBeforeLeaving = event => { event.preventDefault(); event.returnValue = ""; };

  function values() {
    const input = Object.fromEntries(named.map(key => [key, fields[key].value.trim()]));
    for (const key of numbers) input[key] = number(fields[key]);
    input.panelPowerWp = fields.powerOption.value === "custom" ? number(fields.panelPowerWp) : numberFromOption();
    input.performanceRatio = (number(fields.performanceRatio) ?? 85) / 100;
    return input;
  }

  // Antes de sair do navegador, coordenadas digitadas à mão ficam com 3 casas decimais (cerca de 100 m).
  function visitorValues() {
    return { ...values(), ...window.EcoFlowOpenMeteo.manualCoordinates(values(), trustedCoordinates) };
  }

  function numberFromOption() {
    return fields.powerOption.value === "" ? null : Number(fields.powerOption.value);
  }

  function setDirty(next) {
    if (next === dirty) return;
    dirty = next;
    if (dirty) addEventListener("beforeunload", warnBeforeLeaving);
    else removeEventListener("beforeunload", warnBeforeLeaving);
  }

  function render() {
    const draft = values();
    const custom = fields.powerOption.value === "custom";
    byId("custom-power").hidden = !custom;
    fields.panelPowerWp.disabled = !custom;
    fields.panelPowerWp.required = custom;
    fields.name.setCustomValidity(draft.name ? "" : "Informe o nome público da instalação.");
    let timezoneError = "";
    if (draft.timezone) {
      try { new Intl.DateTimeFormat("pt-BR", { timeZone: draft.timezone }); }
      catch { timezoneError = "Informe um fuso horário IANA válido."; }
    }
    fields.timezone.setCustomValidity(timezoneError);
    fields.panelCount.setCustomValidity((draft.panelCount === null) === (draft.panelPowerWp === null) ? ""
      : "Informe a quantidade e a potência por placa juntas.");
    fields.azimuthDeg.setCustomValidity((draft.tiltDeg === null) === (draft.azimuthDeg === null) ? ""
      : "Informe a inclinação e o azimute juntos, ou mantenha ambos desconhecidos.");
    const validNumber = (key, field = fields[key]) => field.validity.valid && Number.isFinite(draft[key]);
    const count = validNumber("panelCount") ? draft.panelCount : null;
    const unit = validNumber("panelPowerWp", custom ? fields.panelPowerWp : fields.powerOption) ? draft.panelPowerWp : null;
    const unknown = !custom && draft.panelCount === null && draft.panelPowerWp === null && !fields.panelCount.validity.badInput;
    const total = count !== null && unit !== null ? count * unit : unknown ? saved?.installedPowerW : null;
    const tilt = validNumber("tiltDeg") ? draft.tiltDeg : null;
    const azimuth = Number.isFinite(draft.azimuthDeg) && draft.azimuthDeg >= -180 && draft.azimuthDeg <= 180
      ? draft.azimuthDeg : null;
    const badInput = [...form.querySelectorAll("input")].some(input => input.validity.badInput);
    setDirty(Boolean(saved && (baseline !== JSON.stringify(draft) || badInput || (custom && unit === null))));
    if (dirty && saveNotice) {
      saveNotice = false;
      byId("feedback").replaceChildren();
    }

    const ratio = fields.performanceRatio.validity.valid && Number.isFinite(draft.performanceRatio) ? draft.performanceRatio * 100 : null;
    write("basic-total", power(total));
    write("power-note", unknown && saved ? "Potência cadastrada, com composição desconhecida." : "Quantidade × potência nominal por placa.");
    write("model-ratio", ratio === null ? "Desempenho —" : `Desempenho ${br(ratio)}%`);
    write("losses", ratio === null ? "Perdas estimadas —" : `Perdas estimadas ${br(100 - ratio)}%`);
    form.querySelector(".performance-track").style.setProperty("--performance", `${ratio ?? 0}%`);
    locationText.textContent = Number.isFinite(draft.latitude) && Number.isFinite(draft.longitude)
      ? `Latitude ${br(draft.latitude, 6)}°, longitude ${br(draft.longitude, 6)}° · ${draft.timezone || "fuso não informado"}.` +
        (cityTimezoneMissing ? " O provedor não informou o fuso desta cidade. Confira o fuso mantido na configuração avançada." : "")
      : "As coordenadas aparecerão aqui após a seleção da cidade.";

    write("unit", unit === null ? "Não cadastrada" : br(unit, 4) + " Wp");
    write("total", power(total));
    write("tilt", tilt === null ? "Não cadastrada" : br(tilt) + "°");
    const cardinal = bearings.find(button => Number(button.dataset.azimuth) === (azimuth === -180 ? 180 : azimuth));
    write("azimuth", azimuth === null ? "Não cadastrada" : (cardinal ? cardinal.textContent : "Personalizado") + " · " + br(azimuth) + "°");
    for (const button of bearings) button.setAttribute("aria-pressed", String(button === cardinal));
    const approx = tilt === null && azimuth === null ? " · Irradiância horizontal" : "";
    write("preview-note", !saved ? "Aguardando dados cadastrados."
      : dirty ? "Prévia · alterações ainda não aplicadas ao Painel energético."
        : (visit.current() ? "Configuração temporária aplicada" : "Configuração oficial") + approx);
    byId("preview-note").classList.toggle("is-pending", dirty);

    const shown = Math.min(count ?? 0, 24);
    write("scene-note", count === null ? "Informe a quantidade de placas para visualizar o arranjo."
      : shown < count ? `Exibição resumida de ${br(count, 0)} placas.`
      : `Arranjo ilustrativo · ${count} ${count === 1 ? "placa" : "placas"}`);
    panels.style.setProperty("--panel-tilt", `${tilt ?? 0}deg`);
    panels.style.setProperty("--panel-bearing", `${azimuth ?? 0}deg`);
    panels.style.setProperty("--panel-columns", Math.ceil(Math.sqrt(shown)) || 1);
    const angle = form.querySelector(".installation-angle");
    angle.classList.toggle("is-unknown", tilt === null);
    angle.style.setProperty("--installation-tilt", `${-(tilt ?? 0)}deg`);
    bearing.hidden = azimuth === null;
    bearing.style.setProperty("--bearing", `${(azimuth ?? 0) + 180}deg`);
    if (panels.childElementCount !== shown) panels.replaceChildren(...Array.from({ length: shown }, () => document.createElement("span")));

    save.disabled = !saved || busy || !dirty;
    discard.disabled = !saved || busy || !dirty;
    restore.disabled = !official || busy || (!visit.current() && !visit.simulation() && !dirty);
    const authorized = Boolean(adminSession && adminSession.expires > Date.now());
    adminOpen.hidden = authorized;
    adminOpen.disabled = !official || busy;
    byId("admin-actions").hidden = byId("admin-warning").hidden = !authorized;
    adminClose.disabled = busy;
    adminSave.disabled = !authorized || busy || conflict || !official || Object.keys(draft).every(key => draft[key] === official[key]);
    write("access-status", authorized ? "Acesso administrativo autorizado" : visit.current() ? "Configuração temporária ativa" : "Visitante");
    write("saved-label", visit.current() ? "Configuração temporária" : "Configuração oficial");
  }

  function clearSearch() {
    clearTimeout(searchTimer);
    lookup?.abort();
    lookup = null;
    search.value = "";
    results.replaceChildren();
    results.hidden = true;
    const status = byId("city-status");
    status.textContent = "";
    search.removeAttribute("aria-busy");
  }

  function fill(site) {
    saved = site;
    conflict = false;
    cityTimezoneMissing = false;
    clearSearch();
    for (const key of [...named, ...numbers]) fields[key].value = site[key] ?? "";
    trustedCoordinates = { latitude: site.latitude, longitude: site.longitude };
    fields.powerOption.value = site.panelPowerWp == null ? ""
      : nominal.includes(site.panelPowerWp) ? String(site.panelPowerWp) : "custom";
    fields.panelPowerWp.value = site.panelPowerWp ?? "";
    fields.performanceRatio.value = Number((site.performanceRatio * 100).toPrecision(12));
    baseline = JSON.stringify(values());
    write("power", br(site.installedPowerW / 1000, 4, 2) + " kWp");
    write("performance", br(site.performanceRatio * 100) + "%");
    write("count", site.panelCount === null ? "Desconhecida" : br(site.panelCount, 0));
    write("tariff", money(site.tariffPerKwh, 4) + "/kWh");
    document.getElementById("shell-site").textContent = site.name;
    window.EcoFlowSiteDate?.(site.timezone);
  }

  function lock(active) {
    busy = active;
    for (const fieldset of form.querySelectorAll("fieldset")) fieldset.disabled = active || !saved;
    render();
  }

  async function load() {
    if (busy || (dirty && !window.confirm("Recarregar a configuração cadastrada e descartar as alterações pendentes?"))) return;
    reload.hidden = true;
    saveNotice = false;
    write("feedback", "Consultando a instalação…");
    lock(true);
    try {
      const result = await window.EcoFlowAPI.requestJSON("/api/instalacoes");
      official = result.data[0];
      fill(visit.current() ?? official);
      write("feedback", "");
    } catch {
      reload.hidden = false;
      write("feedback", "Não foi possível carregar a instalação.");
    } finally { lock(false); }
  }

  function showCities(cities) {
    const items = cities.map(city => {
      const item = document.createElement("li"), button = document.createElement("button");
      button.type = "button";
      button.className = "tab";
      button.textContent = city.cidade;
      button.addEventListener("click", () => {
        clearSearch();
        fields.name.value = city.cidade;
        fields.latitude.value = city.lat;
        fields.longitude.value = city.lon;
        trustedCoordinates = { latitude: city.lat, longitude: city.lon };
        cityTimezoneMissing = !city.timezone;
        if (city.timezone) fields.timezone.value = city.timezone;
        write("city-status", "Cidade selecionada. Confira os dados antes de aplicar.");
        search.focus();
        render();
      });
      item.append(button);
      return item;
    });
    results.replaceChildren(...items);
    results.hidden = items.length === 0;
    write("city-status", items.length ? "Selecione uma das cidades encontradas." : "Nenhuma cidade encontrada.");
  }

  async function suggest(query, cacheKey) {
    const cached = cityCache.get(cacheKey);
    if (cached?.expires > Date.now()) { showCities(cached.cities); return; }
    if (Date.now() < searchBackoff) {
      write("city-status", "A busca está temporariamente limitada. Aguarde e tente novamente.");
      return;
    }
    const controller = new AbortController();
    lookup = controller;
    search.setAttribute("aria-busy", "true");
    write("city-status", "Buscando cidades…");
    try {
      // Direto no Open-Meteo pelo navegador; se falhar por rede, CORS ou 5xx, usa a rota do backend.
      const data = await window.EcoFlowOpenMeteo.searchCities(query, { signal: controller.signal });
      if (lookup !== controller) return;
      if (cityCache.size >= 24) cityCache.delete(cityCache.keys().next().value);
      cityCache.set(cacheKey, { cities: data, expires: Date.now() + 300000 });
      showCities(data);
    } catch (error) {
      if (error.retryAfter) searchBackoff = Math.max(searchBackoff, Date.now() + error.retryAfter * 1000);
      if (lookup !== controller) return;
      if (error.status === 404) showCities([]);
      else write("city-status", error.status === 429 || error.retryAfter
        ? "A busca está temporariamente limitada. Aguarde e tente novamente."
        : "Busca indisponível. Tente novamente ou use as coordenadas na configuração avançada.");
    } finally {
      if (lookup === controller) {
        lookup = null;
        search.removeAttribute("aria-busy");
      }
    }
  }

  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    lookup?.abort();
    lookup = null;
    results.hidden = true;
    results.replaceChildren();
    search.removeAttribute("aria-busy");
    write("city-status", "");
    const query = search.value.trim().replace(/\s+/g, " ");
    if (query.length >= 3) searchTimer = setTimeout(() => suggest(query, query.toLocaleLowerCase("pt-BR")), 400);
  });
  search.addEventListener("keydown", event => {
    if (event.key === "Enter") event.preventDefault();
    if (event.key === "ArrowDown" && !results.hidden) {
      event.preventDefault();
      results.querySelector("button")?.focus();
    }
  });
  results.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      results.hidden = true;
      search.focus();
    }
  });

  for (const button of bearings) button.addEventListener("click", () => {
    fields.azimuthDeg.value = button.dataset.azimuth;
    render();
  });
  byId("unknown").addEventListener("click", () => {
    fields.tiltDeg.value = fields.azimuthDeg.value = "";
    render();
  });
  form.addEventListener("input", render);
  form.addEventListener("change", render);
  fields.powerOption.addEventListener("change", () => {
    if (fields.powerOption.value === "custom") fields.panelPowerWp.focus();
  });
  fields.timezone.addEventListener("input", () => { cityTimezoneMissing = false; render(); });
  reload.addEventListener("click", load);
  discard.addEventListener("click", () => {
    const needsReload = conflict;
    fill(saved);
    conflict = needsReload;
    render();
    (needsReload ? reload : fields.panelCount).focus();
  });

  function reportSaved(before, next) {
    const target = byId("feedback");
    const heading = document.createElement("strong");
    heading.textContent = "Configuração salva com sucesso!";
    const changes = document.createElement("ul");
    for (const [key, title] of Object.entries(labels)) {
      if (before[key] === next[key]) continue;
      const item = document.createElement("li");
      const value = next[key];
      const formatted = {
        panelPowerWp: () => br(value, 4) + " Wp", installedPowerW: () => power(value),
        latitude: () => br(value, 6) + "°", longitude: () => br(value, 6) + "°",
        tiltDeg: () => br(value) + "°", azimuthDeg: () => br(value) + "°",
        performanceRatio: () => br(value * 100) + "%", tariffPerKwh: () => money(value, 4) + "/kWh",
        investment: () => money(value)
      };
      item.textContent = title + " · " + (value == null ? "Desconhecido" : formatted[key]?.() ?? value);
      changes.append(item);
    }
    target.replaceChildren(heading, changes);
    if (next.geometryChangedAt !== before.geometryChangedAt) {
      const weather = document.createElement("p");
      weather.textContent = "Configuração salva. Atualizando os dados meteorológicos da nova instalação. O Painel energético será atualizado quando houver uma base compatível.";
      target.append(weather);
    } else if (next.weatherChangedAt !== before.weatherChangedAt) {
      const weather = document.createElement("p");
      weather.textContent = "Configuração salva. Atualizando os dados meteorológicos da nova instalação.";
      target.append(weather);
    }
    saveNotice = true;
    target.tabIndex = -1;
    target.scrollIntoView({ block: "nearest" });
    target.focus({ preventScroll: true });
  }

  function authError(error) {
    if (error.status === 401 || error.status === 403) return "Chave administrativa incorreta. Nenhuma alteração foi salva.";
    if (error.status === 409) return "Outra alteração foi salva. Feche esta janela e recarregue a configuração antes de tentar novamente.";
    if (error.status === 400 || error.status === 422) return "Os parâmetros foram rejeitados. Feche esta janela e revise os valores informados.";
    if (error.status === 429) return "Muitas tentativas. Aguarde " + (error.retryAfter ?? 60) + " s.";
    if (!error.status) return "Sem confirmação do servidor. Confira a configuração cadastrada antes de tentar novamente.";
    return "O servidor não confirmou a gravação. Confira a configuração cadastrada e tente novamente.";
  }

  function validateDraft() {
    const invalid = form.querySelector(":invalid:not(form):not(fieldset)");
    if (invalid && advanced.contains(invalid)) advanced.open = true;
    return form.reportValidity();
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (save.disabled || !validateDraft()) return;
    try {
      visit.apply(visitorValues(), official);
      fill(visit.current());
      render();
      write("feedback", "Configuração temporária aplicada. Consultando as estimativas…");
      const applied = saved;
      visit.load().then(result => {
        if (saved !== applied || dirty) return;
        const status = result.solar.meteorologia;
        const notice = window.EcoFlowSolar?.scheduleText(status, result.solar.timezone);
        write("feedback", ["Configuração temporária aplicada.", ...(notice ?? [])].join(" "));
      }).catch(() => {
        if (saved === applied && !dirty) write("feedback", "Configuração temporária aplicada. As estimativas podem ser consultadas no Painel energético.");
      });
    } catch { write("feedback", "Não foi possível gravar a configuração temporária nesta sessão do navegador."); }
  });

  restore.addEventListener("click", () => {
    try {
      visit.restore();
      fill(official);
      render();
      write("feedback", "Configuração oficial restaurada nesta sessão.");
    } catch { write("feedback", "Não foi possível restaurar a configuração nesta sessão."); }
  });

  function endAdmin(message, revoke = false) {
    const previous = adminSession;
    clearTimeout(adminTimer);
    adminSession = null;
    render();
    if (message) write("feedback", message);
    if (revoke && previous) void window.EcoFlowAPI.requestJSON("/api/admin/instalacao/sessao", {
      method: "DELETE", headers: { "X-Installation-Session": previous.token }, keepalive: true,
    }).catch(() => {});
  }

  adminOpen.addEventListener("click", () => {
    write("auth-error", "");
    keyField.value = "";
    dialog.showModal();
  });
  adminClose.addEventListener("click", () => endAdmin("Acesso administrativo encerrado.", true));
  window.addEventListener("pagehide", () => { if (adminSession) endAdmin("", true); });

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    keyField.value = "";
    write("auth-error", "");
    if (conflict) reload.focus();
  });
  authForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || !dialog.open || !keyField.value.trim()) return;
    const headers = { "X-Admin-Key": keyField.value.trim() };
    keyField.value = "";
    write("auth-error", "");
    lock(true);
    confirmSave.disabled = cancel.disabled = keyField.disabled = true;
    confirmSave.textContent = "Autorizando…";
    try {
      const { token, expiresInSeconds } = await window.EcoFlowAPI.requestJSON("/api/admin/instalacao/sessao", { method: "POST", headers });
      adminSession = { token, expires: Date.now() + expiresInSeconds * 1000 };
      adminTimer = setTimeout(() => endAdmin("Acesso administrativo expirado. Autorize novamente para salvar a instalação oficial."), expiresInSeconds * 1000);
      dialog.close();
      write("feedback", "Acesso autorizado por cinco minutos nesta página.");
    } catch (error) {
      write("auth-error", authError(error));
    } finally {
      delete headers["X-Admin-Key"];
      cancel.disabled = keyField.disabled = confirmSave.disabled = false;
      confirmSave.textContent = "Autorizar acesso";
      lock(false);
      if (dialog.open) keyField.focus();
    }
  });

  adminSave.addEventListener("click", async () => {
    if (adminSave.disabled || !validateDraft() || !window.confirm(byId("admin-warning").textContent + " Confirma o salvamento?")) return;
    const input = { ...values(), settingsRevision: official.settingsRevision };
    const previous = official;
    const headers = { "Content-Type": "application/json", "X-Installation-Session": adminSession.token };
    lock(true);
    try {
      const { data } = await window.EcoFlowAPI.requestJSON("/api/instalacoes", { method: "PUT", headers, body: JSON.stringify(input) });
      const confirmed = data?.[0];
      if (confirmed?.id !== official.id || confirmed.settingsRevision !== input.settingsRevision + 1) {
        throw new Error("Resposta de gravação sem confirmação da instalação.");
      }
      official = confirmed;
      try { visit.restore(); } catch { /* The official write was already confirmed. */ }
      fill(confirmed);
      reload.hidden = true;
      reportSaved(previous, confirmed);
    } catch (error) {
      conflict = error.status === 409;
      reload.hidden = !(conflict || !error.status || error.status >= 500);
      if (error.status === 401) endAdmin("Acesso administrativo expirado. Autorize novamente para salvar a instalação oficial.");
      else write("feedback", authError(error));
    } finally {
      delete headers["X-Installation-Session"];
      lock(false);
    }
  });
  void load();
})();
