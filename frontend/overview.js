/* Presentation of /api/estimativas for Painel energético only. */
(() => {
  "use strict";
  const element = id => document.getElementById(id);
  const number = (value, digits = 2) => Number.isFinite(value)
    ? value.toLocaleString("pt-BR", {maximumFractionDigits:digits}) : "—";
  const hour = 3600000;
  const ns = "http://www.w3.org/2000/svg";
  function svgNode(name, attributes, label) {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (label !== undefined) node.textContent = label;
    return node;
  }

  // Keep every civil hour, including gaps and both occurrences of a repeated hour.
  function daySlots(data) {
    const day = data.days[0].date;
    const midnight = Date.parse(day + "T00:00:00Z");
    const date = new Intl.DateTimeFormat("en-CA", {timeZone:data.timezone,year:"numeric",month:"2-digit",day:"2-digit"});
    const clock = new Intl.DateTimeFormat("pt-BR", {timeZone:data.timezone,hour:"2-digit",minute:"2-digit"});
    const rows = new Map(data.hours.map(row => [Date.parse(row.endAt) - hour, row]));
    const slots = [];
    for (let start = midnight - 15 * hour; start < midnight + 38 * hour; start += hour) {
      if (date.format(start) !== day) continue;
      const row = rows.get(start), value = row?.energyKWh;
      slots.push({start, from:clock.format(start), to:clock.format(start + hour),
        value:Number.isFinite(value) ? value : null, power:Number.isFinite(row?.powerW) ? row.powerW / 1000 : null});
    }
    return slots;
  }

  // A monotone cubic through each contiguous group. Never bridge missing intervals.
  function smoothPath(points) {
    let path = "M" + points[0].x + " " + points[0].y;
    const slopes = points.slice(1).map((p, i) => (p.y - points[i].y) / (p.x - points[i].x));
    const tangent = i => {
      const left = slopes[i-1] ?? slopes[i], right = slopes[i] ?? left;
      return left * right > 0 ? 2 * left * right / (left + right) : 0;
    };
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1], b = points[i], dx = (b.x - a.x) / 3;
      path += " C" + [a.x + dx, a.y + dx * tangent(i-1), b.x - dx, b.y - dx * tangent(i), b.x, b.y].join(" ");
    }
    return path;
  }

  function hourlyChart() {
    const plot = element("curve-plot"), svg = element("curve-svg"), tooltip = element("curve-tooltip");
    const slider = element("curve-hour"), empty = element("curve-empty");
    const windowButton = element("curve-window");
    let allSlots = [], slots = [], selected = 0, selectedTime = null, points = [], baseline = 0, marker, guide;
    let peakIndex = -1, wholeDay = false;
    function select(index, user = false) {
      const slot = slots[index], point = points[index];
      if (!slot || !point) return;
      selected = index;
      if (user) selectedTime = slot.start;
      slider.value = String(index);
      const value = slot.value === null ? "sem cobertura" : number(slot.value, 3) + " kWh";
      slider.setAttribute("aria-valuetext", slot.from + "–" + slot.to + " · " + value);
      tooltip.textContent = slot.from + " · " + value;
      tooltip.hidden = false;
      tooltip.style.left = Math.max(tooltip.offsetWidth / 2, Math.min(plot.clientWidth - tooltip.offsetWidth / 2, point.x)) + "px";
      tooltip.style.top = Math.max(0, (point.y ?? baseline) - 34) + "px";
      guide.setAttribute("d", "M" + point.x + " " + (point.y ?? 15) + "V" + baseline);
      marker.setAttribute("visibility", slot.value === null ? "hidden" : "visible");
      marker.setAttribute("cx", point.x); marker.setAttribute("cy", point.y ?? baseline);
    }
    function paint() {
      const width = plot.clientWidth, height = plot.clientHeight;
      if (!width || !slots.some(slot => slot.value !== null)) {
        svg.replaceChildren(); slider.disabled = true; tooltip.hidden = true; return;
      }
      const left = 35, right = width - 17, top = 34;
      baseline = height - 23;
      const maximum = Math.max(...slots.map(slot => slot.value ?? 0));
      const scale = maximum > 0 ? 10 ** Math.floor(Math.log10(maximum)) : 1;
      const ceiling = Math.ceil(maximum / scale * 2) / 2 * scale || 1;
      points = slots.map((s, i) => ({x:left + i / (slots.length - 1) * (right-left),
        y:s.value === null ? null : baseline - s.value / ceiling * (baseline-top)}));
      svg.setAttribute("viewBox", "0 0 " + width + " " + height);
      const defs = svgNode("defs", {}), gradient = svgNode("linearGradient", {id:"hour-fill",x2:"0",y2:"1"});
      gradient.append(svgNode("stop", {offset:"0%","stop-color":"#f79b22","stop-opacity":".75"}),
        svgNode("stop",{offset:"100%","stop-color":"#f79b22","stop-opacity":".06"}));
      defs.append(gradient); svg.replaceChildren(defs);
      for (let tick = 0; tick <= 4; tick++) {
        const y = baseline - tick / 4 * (baseline-top);
        svg.append(svgNode("path",{d:"M"+left+" "+y+"H"+right,class:"axis-line"}),
          svgNode("text",{x:left-8,y:y+4,"text-anchor":"end",class:"axis-label"}, number(ceiling*tick/4)));
      }
      let group = [];
      function finishGroup() {
        if (!group.length) return;
        const line = smoothPath(group);
        svg.append(svgNode("path",{d:line+" L"+group.at(-1).x+" "+baseline+" H"+group[0].x+"Z",fill:"url(#hour-fill)"}),
          svgNode("path",{d:line,class:"hour-line"}));
        group = [];
      }
      points.forEach(point => { if (point.y === null) finishGroup(); else group.push(point); });
      finishGroup();
      const stride = Math.max(1, Math.ceil(slots.length / Math.max(3,Math.floor(width/50))));
      points.forEach((point, i) => {
        if (point.y !== null) svg.append(svgNode("circle",{cx:point.x,cy:point.y,r:2.8,class:"hour-dot"}));
        if (i % stride === 0) svg.append(svgNode("text",{x:point.x,y:height-4,"text-anchor":"middle",class:"axis-label"},slots[i].from.slice(0,2)+"h"));
      });
      guide = svgNode("path",{class:"hour-guide"});
      marker = svgNode("circle",{r:5,class:"hour-marker"});
      svg.append(guide,marker);
      slider.disabled = false; slider.max = String(slots.length - 1); select(selected);
    }
    slider.addEventListener("input", () => select(Number(slider.value),true));
    plot.addEventListener("pointermove", event => {
      if (slider.disabled || event.pointerType !== "mouse") return;
      const x = event.clientX - plot.getBoundingClientRect().left;
      const fraction = (x - points[0].x) / (points.at(-1).x - points[0].x);
      select(Math.min(points.length-1,Math.max(0,Math.round(fraction*(points.length-1)))),true);
    });
    if ("ResizeObserver" in window) new ResizeObserver(paint).observe(plot);
    else window.addEventListener("resize", paint);
    function showWindow() {
      let first = 0, last = allSlots.length - 1;
      // Only trim confirmed nighttime zeroes. A missing hour must stay visible.
      if (allSlots[peakIndex]?.value > 0) {
        while (first < last && allSlots[first].value === 0 && allSlots[first+1].value === 0) first++;
        while (last > first && allSlots[last].value === 0 && allSlots[last-1].value === 0) last--;
      }
      windowButton.hidden = last - first + 1 === allSlots.length;
      windowButton.setAttribute("aria-pressed", String(wholeDay));
      slots = wholeDay ? allSlots : allSlots.slice(first, last+1);
      const previous = slots.findIndex(slot => slot.start === selectedTime);
      selected = previous >= 0 ? previous : Math.max(0,peakIndex - (wholeDay ? 0 : first));
      empty.hidden = slots.some(slot => slot.value !== null);
      if (!empty.hidden) empty.textContent = "Aguardando estimativas horárias do Open-Meteo.";
      paint();
    }
    windowButton.onclick = () => { wholeDay = !wholeDay; showWindow(); };
    return (next, peak) => {
      allSlots = next;
      peakIndex = peak;
      showWindow();
    };
  }

  function renderWeek(days) {
    const chart = element("week-chart");
    const max = Math.max(0,...days.map(d=>Number.isFinite(d.energyKWh) ? d.energyKWh : 0));
    chart.replaceChildren();
    for (const day of days) {
      const column = document.createElement("div");
      const value = document.createElement("strong"), track = document.createElement("i"), label = document.createElement("span");
      const valid = Number.isFinite(day.energyKWh);
      value.textContent = valid ? number(day.energyKWh) : "—";
      label.textContent = day.date.slice(8,10)+"/"+day.date.slice(5,7);
      column.title = label.textContent + " · " + (valid ? number(day.energyKWh)+" kWh" : "Sem cobertura");
      track.style.setProperty("--height", valid && max > 0 ? day.energyKWh/max*100+"%" : "0%");
      column.append(value,track,label); chart.append(column);
    }
    if (!days.length) chart.textContent = "Nenhuma previsão diária disponível.";
  }

  document.addEventListener("DOMContentLoaded", () => {
    const toolbar = document.querySelector(".ef-tools");
    const connection = document.createElement("span");
    connection.id = "status-txt";
    connection.className = "dash-connection";
    connection.setAttribute("role","status");
    connection.textContent = "Conectando…";
    toolbar.prepend(connection);
    const updateChart = hourlyChart();
    const refreshButton = element("forecast-refresh");
    let previous, loading = false, followUp = false, nextRead = 0, geometryRevision;
    async function refresh(force = false) {
      if (loading) { followUp ||= force; return; }
      loading = true; refreshButton.disabled = true;
      try {
        const data = await window.EcoFlowSolar.load(force);
        if (data.settingsRevision < snapshotDashboard?.weather_revision?.[0]) return;
        const model = data.assumptions, day = data.days[0], slots = daySlots(data);
        document.querySelector(".overlook").dataset.weatherLoading = String(data.meteorologia?.status === "awaiting_compatible" && !data.generatedAt);
        const peak = slots.reduce((best,s,i) => s.value !== null && (best < 0 || s.value > slots[best].value) ? i : best,-1);
        element("forecast-total").textContent = number(day.energyKWh);
        const schedule = window.EcoFlowSolar.scheduleText(data.meteorologia, data.timezone, undefined, !data.generatedAt);
        element("forecast-notice").textContent = [
          ...schedule.slice(data.generatedAt ? 1 : 0),
          data.generatedAt && !Number.isFinite(day.energyKWh) ? "Cobertura insuficiente para o total de hoje." : "",
        ].filter(Boolean).join(" · ");
        const best = slots[peak];
        element("best-slot").textContent = best?.value > 0 ? best.from+"–"+best.to : "—";
        element("best-note").textContent = best?.value > 0 ? number(best.value)+" kWh no melhor intervalo disponível" : "Sem pico de geração estimado";
        element("previous-energy").textContent = number(data.monthlyKWh)+" kWh";
        const historicalDescription = element("previous-note");
        historicalDescription.textContent = data.temporary ? "Instalação personalizada sem histórico próprio."
          : (data.historyUsesPreviousSettings ? "Histórico · configuração anterior · " : "Estimativa histórica · ")+data.previousMonth.split("-").reverse().join("/");
        if (data.historyUsesPreviousSettings) {
          const details = document.createElement("a");
          details.href = "#model-details";
          details.textContent = "Ver localização e premissas";
          details.addEventListener("click", () => { element("model-details").querySelector("details").open = true; });
          historicalDescription.append(document.createElement("br"), details);
        }
        element("model-ratio").textContent = number(Number.isFinite(model.ratio) ? model.ratio*100 : null,1)+"%";
        element("model-ratio-bar").style.width = Number.isFinite(model.ratio) ? Math.min(100,Math.max(0,model.ratio*100))+"%" : "0";
        element("forecast-now").textContent = number(data.stale ? null : data.current?.powerW,0)+" W";
        element("forecast-savings").textContent = "R$ "+number(day.savings);
        const issued = data.generatedAt ? new Date(data.generatedAt).toLocaleString("pt-BR",{timeZone:data.timezone}) : "indisponível";
        element("forecast-issued").textContent = data.generatedAt ? schedule[0] || "Previsão atualizada em " + issued
          : data.meteorologia?.status === "awaiting_compatible" ? "Consultando irradiância…" : "Previsão indisponível";
        if (data.generatedAt) element("forecast-issued").dateTime = data.generatedAt;
        else element("forecast-issued").removeAttribute("datetime");
        element("compare-forecast").textContent = number(day.energyKWh) + " kWh";
        element("compare-forecast").dataset.date = day.date;
        element("compare-forecast").dataset.dayText = number(day.energyKWh) + " kWh";
        element("compare-forecast").dataset.available = String(Number.isFinite(day.energyKWh));
        if (snapshotDashboard) atualizarComparacao(snapshotDashboard);
        const orientation = model.tilt == null ? "plano horizontal" : "inclinação "+model.tilt+"°, azimute "+model.azimuth+"°";
        element("model-description").textContent = "Base de "+issued+" · "+data.timezone+". Potência nominal "+number(model.installedPowerW/1000)+" kWp, "+orientation+", desempenho "+element("model-ratio").textContent+" e tarifa de R$ "+number(data.tariffPerKwh)+"/kWh. Totais exigem cobertura integral.";
        const history = element("history-assumptions");
        history.hidden = !data.historyAssumptions?.length;
        if (!history.hidden) history.textContent = "Premissas do histórico: " + window.EcoFlowSolar.historyText(data.historyAssumptions);
        const table = element("forecast-intervals");
        table.replaceChildren(...slots.map(slot => {
          const row = document.createElement("tr");
          for (const label of [slot.from+"–"+slot.to, number(slot.value,3), number(slot.power,3)]) row.insertCell().textContent = label;
          return row;
        }));
        updateChart(slots,peak);
        if (data.meteorologia?.status === "awaiting_compatible" && !data.generatedAt) {
          element("curve-empty").textContent = "Carregando a curva solar para a instalação atual…";
        }
        renderWeek(data.days.slice(1)); previous = data;
      } catch {
        const message = previous ? "Falha ao atualizar · exibindo a última previsão recebida." : "Previsão indisponível. Tente atualizar a estimativa.";
        element("forecast-notice").textContent = message;
        if (!previous) {
          element("curve-empty").textContent = "Sem dados horários de geração.";
          element("week-chart").textContent = "Sem previsão disponível para os próximos dias.";
          element("model-description").textContent = message;
        }
      } finally {
        loading = false; refreshButton.disabled = false;
        nextRead = Date.now() + (previous?.meteorologia?.awaitingCompatible ? 5000 : 60000);
        if (followUp) { followUp = false; void refresh(true); }
      }
    }
    refreshButton.addEventListener("click", () => refresh(true));
    document.querySelector(".estimate-tag").addEventListener("click",()=>{element("model-details").querySelector("details").open=true;});
    refresh();
    window.addEventListener("ecoflow-visit-aged", () => refresh());
    window.addEventListener("ecoflow-weather", () => {
      const geometry = snapshotDashboard?.weather_revision?.[2];
      if (geometryRevision !== undefined && geometry !== geometryRevision) {
        for (const id of ["forecast-total", "forecast-now", "best-slot"]) element(id).textContent = "—";
        element("best-note").textContent = "";
        element("forecast-savings").textContent = "R$ —";
        element("forecast-issued").textContent = "Consultando irradiância…";
        element("forecast-issued").removeAttribute("datetime");
        element("forecast-notice").textContent = "";
        element("compare-forecast").dataset.available = "false";
        atualizarComparacao(snapshotDashboard);
        updateChart([], -1);
        element("curve-empty").textContent = "Carregando a curva solar para a instalação atual…";
        if (previous) renderWeek(previous.days.slice(1).map(day => ({ ...day, energyKWh: null })));
      }
      geometryRevision = geometry;
      void refresh(true);
    });
    setInterval(()=>{if (!window.EcoFlowVisit?.current() && !document.hidden && Date.now() >= nextRead) refresh();},5000);
  });
})();
