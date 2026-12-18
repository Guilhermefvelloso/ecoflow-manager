/* Estimativas da instalação. Esta consulta nunca altera a origem da telemetria. */
(() => {
  let cached, pending, refreshed = 0;
  async function load(force = false) {
    if (window.EcoFlowVisit?.current()) return (await window.EcoFlowVisit.load(force)).solar;
    const due = Date.parse(cached?.meteorologia?.nextScheduledAt);
    const retry = Date.parse(cached?.meteorologia?.retryAt);
    const now = Date.now();
    const cadence = cached?.meteorologia?.awaitingCompatible && (!retry || retry <= now) ? 5000 : 60000;
    if (!pending && (force || !cached || now - refreshed >= cadence ||
        [due, retry].some(time => time > refreshed && time <= now))) {
      pending=window.EcoFlowAPI.requestJSON("/api/estimativas").then(result=>{
        if(result.source!=="estimated" || !Array.isArray(result.days)) throw Error("Resposta solar inválida");
        cached=result; refreshed=Date.now(); return result;
      }).finally(()=>{pending=null;});
    }
    return pending || cached;
  }
  function scheduleText(status, timezone, updated = "Previsão atualizada", compact = false) {
    if (!status) return [];
    const time = value => new Intl.DateTimeFormat("pt-BR", {
      timeZone: timezone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(new Date(value));
    // Dado antigo: informa a idade do que está na tela ("Dados de 14:30", ou "Dados de 17/12 às 14:30" se for de outro dia).
    const age = value => {
      const day = at => new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(at);
      const clock = new Intl.DateTimeFormat("pt-BR", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(value));
      return "Dados de " + (day(new Date(value)) === day(new Date()) ? clock : new Intl.DateTimeFormat("pt-BR", {
        timeZone: timezone, day: "2-digit", month: "2-digit" }).format(new Date(value)) + " às " + clock);
    };
    const labels = {
      rate_limited: "Limite temporário do Open-Meteo",
      public_limited: "Limite diário de consultas públicas atingido",
      failed: "Falha na atualização",
      delayed: "Atualização atrasada",
      unavailable: "Dados ainda indisponíveis",
      awaiting_compatible: "Atualizando a base meteorológica da instalação",
    };
    return [
      status.fetchedAt ? (status.stale ? age(status.observedAt ?? status.fetchedAt) : updated + " em " + time(status.fetchedAt)) : "",
      status.nextScheduledAt && !(compact && status.retryAt) ? "Próxima atualização programada: " + time(status.nextScheduledAt) : "",
      labels[status.status],
      status.awaitingCompatible && status.status !== "awaiting_compatible" && !compact ? "Aguardando dados da localização ou orientação atual" : "",
      status.retryAt ? "Nova tentativa a partir de " + time(status.retryAt) : "",
    ].filter(Boolean);
  }
  const historyText = assumptions => assumptions.map(a => {
    const angle = a.tilt == null ? "plano horizontal" : `inclinação ${fmt(a.tilt)}°, azimute ${fmt(a.azimuth)}°`;
    return `${fmt(a.installedPowerW / 1000)} kWp · ${fmt(a.ratio * 100)}% · ${angle} · ${fmt(a.latitude, 4)}°, ${fmt(a.longitude, 4)}°`;
  }).join(" / ");
  window.EcoFlowSolar={load, scheduleText, historyText};
  const fmt=(v,n=2)=>Number.isFinite(v)?v.toLocaleString("pt-BR",{maximumFractionDigits:n}):"—";
  function exportForecast(data, format) {
    const header = ["Data", "Origem", "Energia (kWh)", "Economia projetada (BRL)", "Fuso", "Provedor", "Consulta UTC", "Base antiga", "Natureza", "kWp nominal", "Desempenho", "Irradiância utilizada"];
    const rows = data.days.slice(1).map(d => [d.date, "estimated", d.energyKWh, d.savings, data.timezone,
      data.assumptions.provider, data.generatedAt, data.stale ? "sim" : "não", "forecast", data.assumptions.installedPowerW / 1000, data.assumptions.ratio, data.assumptions.radiation]);
    if (data.temporary) {
      header.push("Instalação", "Latitude", "Longitude");
      for (const row of rows) row.push("sessão temporária", data.assumptions.latitude, data.assumptions.longitude);
    }
    const name = "ecoflow_previsao_" + data.days[0].date;
    if (format === "CSV") {
      const csv = [header, ...rows].map(row => row.join(";")).join("\r\n");
      const url = URL.createObjectURL(new Blob(["\uFEFF", csv], {type:"text/csv;charset=utf-8"}));
      const link = document.createElement("a");
      link.href = url;
      link.download = name + ".csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
    const doc = new window.jspdf.jsPDF();
    doc.setFontSize(17);
    doc.text("EcoFlow | Previsão fotovoltaica", 16, 22);
    doc.setFontSize(10);
    doc.text(["Origem: estimated | Dados: Open-Meteo | " + data.timezone,
      "Consulta: " + data.generatedAt + (data.stale ? " (base antiga)" : ""),
      fmt(data.assumptions.installedPowerW / 1000) + " kWp | Desempenho: " + fmt(data.assumptions.ratio * 100) + "%",
      "Tarifa: R$ " + fmt(data.tariffPerKwh) + " / kWh",
      ...(data.temporary ? ["Sessão temporária | " + data.assumptions.latitude + "°, " + data.assumptions.longitude + "°"] : [])], 16, 35);
    rows.forEach(([date, , energy, savings], i) =>
      doc.text(date + "     " + (energy == null ? "Cobertura insuficiente" : fmt(energy) + " kWh     R$ " + fmt(savings)), 16, 70 + i * 9));
    doc.save(name + ".pdf");
  }
  function initForecastExport(panel) {
    const status = panel.querySelector('[role="status"]');
    const reload = panel.querySelector(".forecast-reload");
    const buttons = panel.querySelectorAll("[data-format]");
    let data;
    for (const button of buttons) button.onclick = () => exportForecast(data,button.dataset.format);
    async function refresh(force) {
      reload.disabled = true;
      try {
        data = await load(force);
        const days = data.days.slice(1);
        const valid = days.some(day => Number.isFinite(day.energyKWh));
        for (const button of buttons) button.disabled = !valid || (button.dataset.format === "PDF" && !window.jspdf?.jsPDF);
        status.textContent = valid ? days[0].date.split("-").reverse().join("/") + " a " + days.at(-1).date.split("-").reverse().join("/") +
          " · Open-Meteo · " + data.timezone + (data.stale ? " · base antiga" : "") : "Cobertura insuficiente para exportar a previsão.";
      } catch {
        status.textContent = data ? "Falha ao atualizar. A última consulta continua disponível." : "Previsão indisponível. Tente atualizar.";
      } finally { reload.disabled = false; }
    }
    reload.onclick = () => refresh(true);
    const disclosure = panel.closest("details");
    disclosure.addEventListener("toggle", () => { if (disclosure.open && !reload.disabled) refresh(false); });
    window.addEventListener("ecoflow-visit-aged", () => { if (disclosure.open && !reload.disabled) refresh(false); });
  }
  document.addEventListener("DOMContentLoaded",()=>{
    const forecastExport = document.getElementById("forecast-export");
    if (forecastExport) initForecastExport(forecastExport);
    const panel=document.getElementById("solar-outlook");
    if(!panel) return;
    panel.innerHTML='<div class="solar-head"><h2>Potencial solar hoje</h2><span>Estimativa · Open-Meteo</span></div><div class="solar-total"><strong>—</strong> kWh</div><div class="solar-profile" hidden><div class="profile-heading"><b>Potência média horária</b><output class="profile-reading"></output></div><div class="profile-bars" aria-hidden="true"></div><input type="range" min="0" step="1" class="profile-cursor" aria-label="Consultar intervalo horário"><small class="profile-scale"></small></div><div class="solar-values"></div><p class="solar-method" role="status">Consultando irradiância…</p><details><summary>Previsão de sete dias</summary><div class="solar-days"></div></details><div class="solar-actions"><a href="https://open-meteo.com/" rel="external">Dados por Open-Meteo</a><button type="button">Atualizar estimativa</button></div>';
    const status=panel.querySelector(".solar-method"), action=panel.querySelector("button");
    const assumptions = document.createElement("details");
    assumptions.className = "solar-assumptions";
    assumptions.open = true;
    const assumptionsTitle = document.createElement("summary");
    assumptionsTitle.textContent = "Premissas e atualização";
    status.before(assumptions);
    assumptions.append(assumptionsTitle, status);
    const daysList = panel.querySelector(".solar-days");
    daysList.textContent = "Consultando a previsão da instalação…";
    const bars = panel.querySelector(".profile-bars");
    const cursor = panel.querySelector(".profile-cursor");
    const reading = panel.querySelector(".profile-reading");
    let intervals = [];
    let inspectedStart = null;
    function selectHour(index, inspected = false) {
      const slot = intervals[index];
      if (!slot) return;
      if (inspected) inspectedStart = slot.start;
      cursor.value = String(index);
      reading.textContent = slot.label;
      cursor.setAttribute("aria-valuetext", slot.label);
      Array.from(bars.children).forEach((bar, i) => bar.classList.toggle("selected", i === index));
    }
    cursor.oninput = () => selectHour(Number(cursor.value), true);
    bars.onpointermove = e => {
      const index = Array.from(bars.children).indexOf(e.target);
      if (index >= 0) selectHour(index, true);
    };
    function drawProfile(data) {
      const hour = 3600000;
      const hours = (data.hours || []).filter(row => Number.isFinite(row.powerW) && Number.isFinite(Date.parse(row.endAt)));
      const byStart = new Map(hours.map(row => [Date.parse(row.endAt) - hour, row]));
      const date = data.days[0].date;
      const civil = new Intl.DateTimeFormat("en-CA", {timeZone:data.timezone, year:"numeric",month:"2-digit",day:"2-digit"});
      const time = new Intl.DateTimeFormat("pt-BR", {timeZone:data.timezone,hour:"2-digit",minute:"2-digit"});
      const midnight = Date.parse(date + "T00:00:00Z");
      intervals = [];
      const peak = Math.max(0, ...hours.map(h => h.powerW));
      const fragment = document.createDocumentFragment();
      for (let t = midnight - 15 * hour; t < midnight + 38 * hour; t += hour) {
        if (civil.format(t) !== date) continue;
        const row = byStart.get(t), bar = document.createElement("i");
        const value = row ? fmt(row.powerW / 1000, 3) + " kW" : "sem cobertura";
        const label = time.format(t) + "–" + time.format(t + hour) + " · " + value;
        intervals.push({ start:t, label });
        bar.title = label;
        bar.className = row ? "sample" : "gap";
        bar.style.setProperty("--level", (row && peak ? 100 * row.powerW / peak : 0) + "%");
        fragment.appendChild(bar);
      }
      bars.replaceChildren(fragment);
      cursor.max = String(intervals.length - 1);
      const now = Date.now();
      const inspected = intervals.findIndex(s => s.start === inspectedStart);
      if (inspected < 0) inspectedStart = null;
      selectHour(inspected >= 0 ? inspected : Math.max(0, intervals.findIndex(s => s.start <= now && now < s.start + hour)));
      panel.querySelector(".profile-scale").textContent = time.format(intervals[0].start) + " — " + time.format(intervals.at(-1).start + hour) + " · " + data.timezone;
      panel.querySelector(".solar-profile").hidden = !hours.length;
    }

    let displayed;
    let compareDates;
    if (panel.hasAttribute("data-compare")) {
      const compare = document.createElement("details");
      compare.className = "forecast-compare";
      compare.innerHTML = '<summary>Comparar dois dias previstos</summary><div><label>Dia de referência <select></select></label><label>Comparar com <select></select></label></div><p role="status"></p>';
      panel.querySelector(".solar-actions").before(compare);
      const [base, target] = compare.querySelectorAll("select");
      function difference() {
        const day = id => displayed.days.find(d => d.date === id);
        const a = day(base.value), b = day(target.value);
        const output = compare.querySelector("p");
        if (!Number.isFinite(a?.energyKWh) || !Number.isFinite(b?.energyKWh)) {
          output.textContent = "Cobertura insuficiente para comparar esses dias."; return;
        }
        const delta = b.energyKWh - a.energyKWh;
        output.textContent = fmt(a.energyKWh) + " → " + fmt(b.energyKWh) + " kWh · diferença estimada de " +
          (delta > 0 ? "+" : "") + fmt(delta) + " kWh · " + displayed.timezone + ".";
      }
      compare.onchange = difference;
      compareDates = days => {
        for (const [i, field] of [base, target].entries()) {
          const previous = field.value;
          field.replaceChildren(...days.map(d => new Option(d.date.split("-").reverse().join("/"), d.date)));
          field.value = days.some(d => d.date === previous) ? previous : days[i]?.date || "";
        }
        difference();
      };
    }
    function row(parent,label,value) {
      const box=document.createElement("div"), title=document.createElement("span"), val=document.createElement("strong");
      title.textContent=label; val.textContent=value; box.append(title,val);parent.appendChild(box);
    }
    async function refresh(force = false) {
      action.disabled=true;
      try {
        const data=await load(force);
        if (data.stale || !data.generatedAt) assumptions.open = true;
        else if (!displayed) assumptions.open = false;
        assumptionsTitle.textContent = data.stale ? "Premissas e atualização · base antiga" : "Premissas e atualização";
        displayed=data;
        compareDates?.(data.days.slice(1));
        const metrics=panel.querySelector(".solar-values"); metrics.replaceChildren();
        row(metrics,"Potência média nesta hora",fmt(data.current?.powerW,0)+" W");
        panel.querySelector(".solar-total strong").textContent = fmt(data.days[0]?.energyKWh);
        drawProfile(data);
        row(metrics,"Economia projetada hoje","R$ "+fmt(data.days[0]?.savings));
        row(metrics,data.temporary ? "Histórico da sessão" : (data.historyUsesPreviousSettings ? "Histórico · configuração anterior · " : "Estimativa histórica · ")+data.previousMonth,
          data.temporary ? "Sem histórico próprio" : fmt(data.monthlyKWh)+" kWh");
        if (data.historyAssumptions?.length) row(metrics, "Premissas do histórico", historyText(data.historyAssumptions));
        daysList.replaceChildren();
        const forecastDays = data.days.slice(1);
        if (!forecastDays.length) daysList.textContent = "Nenhum dia de previsão disponível.";
        forecastDays.forEach(d=>row(daysList,d.date.split("-").reverse().join("/"),fmt(d.energyKWh)+" kWh"));
        const a=data.assumptions;
        status.textContent=[...scheduleText(data.meteorologia,data.timezone), "Fonte: Open-Meteo"].join(" · ")+". "+
          fmt(a.installedPowerW/1000)+" kWp · desempenho "+fmt(a.ratio*100,0)+"% · "+(a.tilt==null?"plano horizontal":"inclinação "+a.tilt+"°, azimute "+a.azimuth+"°")+". Tarifa R$ "+fmt(data.tariffPerKwh)+"/kWh. Totais exigem cobertura integral.";
      } catch {
        assumptions.open = true;
        if (!displayed) daysList.textContent = "Previsão indisponível. Tente atualizar a estimativa.";
        status.textContent = displayed ? "Falha na atualização. Exibindo a consulta anterior." : "Estimativa indisponível. Verifique a conexão e tente novamente.";
      }
      finally {action.disabled=false;}
    }
    action.onclick=()=>refresh(true);refresh();
    window.addEventListener("ecoflow-visit-aged", () => refresh());
    let nextRead = Date.now() + 60000;
    setInterval(()=>{
      if (window.EcoFlowVisit?.current() || document.hidden || (!displayed?.meteorologia?.awaitingCompatible && Date.now() < nextRead)) return;
      nextRead = Date.now() + 60000;
      refresh();
    },5000);
  });
})();
