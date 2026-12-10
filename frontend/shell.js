(() => {
  "use strict";
  const root = document.documentElement;
  const mobile = matchMedia("(max-width: 780px)");
  const compact = matchMedia("(max-width: 1150px)");
  const systemLight = matchMedia("(prefers-color-scheme: light)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const pages = [
    ["index.html", "Painel energético", "overview"], ["geracao.html", "Geração", "zap"],
    ["paineis.html", "Painéis e dispositivos", "panels"], ["previsao.html", "Clima e previsão", "weather"],
    ["economia.html", "Economia", "savings"], ["relatorios.html", "Relatórios", "report"],
    ["configuracoes.html", "Minha instalação", "homeSolar"]
  ];
  const page = pages.find(([file]) => location.pathname.endsWith("/" + file)) || pages[0];
  // Preserve bookmarks from the earlier single-dashboard navigation.
  const moved = page[0] === "index.html" ? {
    "#history-title":"geracao.html#history-title", "#energy-title":"economia.html",
    "#panel-title":"paineis.html"
  } : page[0] === "relatorios.html" ? {"#scenario-title":"economia.html#scenario-title"} : {};
  if (moved[location.hash]) location.replace(moved[location.hash]);
  function preference(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function save(key, value) { try { localStorage.setItem(key, value); } catch {} }
  function theme() { return preference("tema") || (systemLight.matches ? "light" : "dark"); }
  function rail() { return preference("ecoflow-rail") || (compact.matches ? "closed" : "open"); }
  root.dataset.theme = theme();
  root.dataset.rail = rail();
  function followSystemTheme(refresh) {
    systemLight.addEventListener("change", () => {
      if (preference("tema")) return;
      root.dataset.theme = theme();
      refresh?.();
    });
  }
  const chartColors = {
    genChart: ({green}) => [{borderColor:green, backgroundColor:green}],
    performanceChart: ({green}) => [{backgroundColor:green}],
    painelBarChart: ({green}) => [{backgroundColor:green}],
    painelPieChart: ({green,gold,red,neutral}) => [{backgroundColor:[green,gold,red,neutral]}],
    geracaoMensalChart: ({green,blue,gold,violet}, datasets) => datasets.map((_, index) => {
      const color = [green,blue,gold,violet][index % 4];
      return {borderColor:color, backgroundColor:color};
    }),
    roiChart: ({green,red}) => [{borderColor:red}, {borderColor:green, backgroundColor:green + "16"}]
  };
  const originalChartColors = new WeakMap();
  function applyChartColors(chart, token) {
    const colors = chartColors[chart.canvas.id];
    if (!colors) return;
    const datasets = chart.data.datasets;
    if (root.dataset.theme !== "light") {
      for (const dataset of datasets) {
        Object.assign(dataset, originalChartColors.get(dataset));
        originalChartColors.delete(dataset);
      }
      return;
    }
    const palette = {
      green: token("--verde"), blue: token("--blue"), gold: token("--chart-gold"),
      red: token("--red"), violet: token("--chart-violet"), neutral: token("--chart-neutral")
    };
    colors(palette, datasets).forEach((color, index) => {
      const dataset = datasets[index];
      if (!dataset) return;
      if (!originalChartColors.has(dataset)) {
        originalChartColors.set(dataset, Object.fromEntries(Object.keys(color).map(key => [key, dataset[key]])));
      }
      Object.assign(dataset, color);
    });
  }
  const icon = name => '<svg class="icon" aria-hidden="true" focusable="false"><use href="icons.svg#' + name + '"/></svg>';
  function nav(items) {
    return items.map(([file, label, glyph]) => '<a href="' + file + '" title="' + label + '"' +
      (file === page[0] ? ' aria-current="page"' : '') + '>' + icon(glyph) + '<span>' + label + '</span></a>').join("");
  }
  document.addEventListener("DOMContentLoaded", () => {
    const shell = document.getElementById("app-shell");
    if (!shell) {
      followSystemTheme();
      return;
    }
    shell.innerHTML = '<a class="ef-skip" href="#conteudo">Pular para o conteúdo</a>' +
      '<aside class="ef-sidebar" id="ef-nav" aria-label="Navegação principal"><div class="ef-brandrow"><a class="ef-brand" href="apresentacao.html" aria-label="EcoFlow Manager — apresentação">' +
      '<b>' + icon("brand") + '</b><span>EcoFlow<small>Manager <em>4.0</em></small></span></a><button class="ef-close ef-iconbtn" aria-label="Fechar menu">' + icon("close") + '</button></div>' +
      '<nav><p>Monitoramento solar</p>' + nav(pages) + '</nav>' +
      '<div class="ef-bottom">' +
      '<button class="ef-preferences" type="button" title="Preferências" aria-haspopup="dialog" aria-controls="ef-preferences-dialog">' + icon("preferences") + '<span>Preferências</span></button>' +
      '<button class="ef-collapse" aria-controls="ef-nav">' + icon("collapse") + '<span>Recolher menu</span></button></div></aside>' +
      '<div class="ef-overlay" hidden></div><header class="ef-bar"><button class="ef-open ef-iconbtn" aria-label="Abrir navegação" aria-controls="ef-nav" aria-expanded="false">' + icon("menu") + '</button>' +
      '<div class="ef-crumb">' + icon("pin") + '<span id="shell-site">Instalação solar</span><time></time></div>' +
      '<div class="ef-tools"><button class="ef-iconbtn" id="theme-toggle"></button></div></header>' +
      '<dialog id="ef-preferences-dialog" aria-labelledby="ef-preferences-title"><form id="interface-settings" method="dialog">' +
      '<header><h2 id="ef-preferences-title">Preferências</h2><button class="ef-iconbtn" type="submit" aria-label="Fechar preferências">' + icon("close") + '</button></header>' +
      '<label>Aparência<select name="appearance" autofocus><option value="">Automático</option><option value="light">Claro</option><option value="dark">Escuro</option></select></label>' +
      '<label>Menu no desktop<select name="navigation"><option value="">Adaptar à tela</option><option value="open">Expandido</option><option value="closed">Recolhido</option></select></label>' +
      '<label>Som dos alertas<select name="sound"><option value="off">Desativado</option><option value="on">Ativado</option></select></label>' +
      '<p id="preference-feedback" role="status"></p></form></dialog>';
    const el = selector => shell.querySelector(selector);
    const drawer = el(".ef-sidebar"), opener = el(".ef-open"), closer = el(".ef-close");
    const collapse = el(".ef-collapse"), themeButton = el("#theme-toggle");
    const preferences = el(".ef-preferences"), preferencesDialog = el("#ef-preferences-dialog");
    const settings = el("#interface-settings");
    const { appearance, navigation, sound } = settings.elements;
    const alertSound = document.getElementById("alert-sound");
    function showSiteDate(timeZone) {
      const date = new Date();
      const time = el("time");
      const isoDate = date.toLocaleDateString("en-CA", {timeZone});
      if (time.dateTime !== isoDate || time.title !== timeZone) {
        time.dateTime = isoDate;
        time.title = timeZone;
        time.textContent = date.toLocaleDateString("pt-BR", {timeZone,day:"numeric",month:"short",year:"numeric"});
      }
    }
    window.EcoFlowSiteDate = showSiteDate;
    showSiteDate("America/Sao_Paulo");
    function refreshTheme() {
      const light = root.dataset.theme === "light";
      appearance.value = preference("tema") || "";
      themeButton.innerHTML = icon(light ? "moon" : "sun");
      themeButton.title = light ? "Ativar tema escuro" : "Ativar tema claro";
      themeButton.setAttribute("aria-label", themeButton.title);
      Object.values(window.Chart?.instances || {}).forEach(chart => chart.update("none"));
    }
    if (window.Chart?.register) {
      Chart.defaults.font.family = 'Manrope, "Segoe UI", system-ui, sans-serif';
      Chart.defaults.animation.duration = reduced.matches ? 0 : 420;
      Chart.defaults.animation.easing = "easeOutQuart";
      Chart.defaults.locale = "pt-BR";
      Chart.defaults.plugins.tooltip.padding = 10;
      Chart.defaults.plugins.tooltip.cornerRadius = 8;
      Chart.register({id:"ecoflowTheme", beforeUpdate(chart) {
        const style = getComputedStyle(root);
        const token = name => style.getPropertyValue(name).trim();
        const options = chart.options, label = token("--text2");
        const estimated = ["geracaoHoraChart", "climaGeracaoChart"].includes(chart.canvas.id);
        applyChartColors(chart, token);
        if (estimated) chart.data.datasets.forEach(dataset => {
          dataset.borderColor = token("--amber");
          dataset.backgroundColor = root.dataset.theme === "light" ? token("--chart-gold") : token("--amber") + "aa";
          dataset.hoverBackgroundColor = token("--amber");
          dataset.borderRadius = 5;
        });
        for (const axis of Object.values(options.scales || {})) {
          if (axis.axis === "y" && chart.data.datasets.every(dataset => dataset.data.every(v => v == null || (typeof v === "number" && v >= 0)))) axis.beginAtZero = true;
          if (axis.ticks) axis.ticks.color = label;
          if (axis.title) axis.title.color = label;
          if (axis.grid) axis.grid.color = token("--grid");
        }
        if (options.plugins.legend?.labels) options.plugins.legend.labels.color = label;
        if (options.plugins.tooltip) {
          const tooltip = options.plugins.tooltip;
          tooltip.backgroundColor = token("--text");
          tooltip.titleColor = tooltip.bodyColor = token("--bg");
        }
      }});
    }
    refreshTheme();
    reduced.addEventListener("change", () => {
      if (window.Chart?.defaults) Chart.defaults.animation.duration = reduced.matches ? 0 : 420;
      if (reduced.matches) Object.values(window.Chart?.instances || {}).forEach(chart => chart.stop());
      refreshTheme();
    });
    themeButton.onclick = () => {
      root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
      save("tema", root.dataset.theme);
      refreshTheme();
    };
    followSystemTheme(refreshTheme);
    function syncRail() {
      root.dataset.rail = rail();
      navigation.value = preference("ecoflow-rail") || "";
      collapse.title = rail() === "open" ? "Recolher menu" : "Expandir menu";
      collapse.querySelector("span").textContent = collapse.title;
      collapse.setAttribute("aria-label", collapse.title);
      collapse.setAttribute("aria-expanded", String(rail() === "open"));
    }
    syncRail();
    function syncSound() {
      sound.value = preference("ecoflow-alert-sound") === "on" ? "on" : "off";
      if (alertSound) alertSound.checked = sound.value === "on";
    }
    syncSound();
    alertSound?.addEventListener("change", () => { save("ecoflow-alert-sound", alertSound.checked ? "on" : "off"); syncSound(); });
    settings.onchange = event => {
      const field = event.target;
      if (field === appearance) { save("tema", field.value); root.dataset.theme = theme(); refreshTheme(); }
      if (field === navigation) { save("ecoflow-rail", field.value); syncRail(); }
      if (field === sound) { save("ecoflow-alert-sound", field.value); syncSound(); }
      el("#preference-feedback").textContent = "Preferências aplicadas.";
    };
    preferences.onclick = () => {
      if (mobile.matches) setDrawer(false);
      el("#preference-feedback").textContent = "";
      preferencesDialog.showModal();
    };
    preferencesDialog.addEventListener("close", () => (mobile.matches ? opener : preferences).focus());
    addEventListener("storage", event => {
      if (event.key === "tema" || event.key === null) { root.dataset.theme = theme(); refreshTheme(); }
      if (event.key === "ecoflow-rail" || event.key === null) syncRail();
      if (event.key === "ecoflow-alert-sound" || event.key === null) syncSound();
    });
    collapse.onclick = () => { save("ecoflow-rail", rail() === "open" ? "closed" : "open"); syncRail(); };
    compact.addEventListener("change", syncRail);
    function setDrawer(open) {
      const wasOpen = root.classList.contains("ef-drawer-open");
      root.classList.toggle("ef-drawer-open", open);
      opener.setAttribute("aria-expanded", String(open));
      el(".ef-overlay").hidden = !open;
      drawer.inert = mobile.matches && !open;
      document.getElementById("conteudo").inert = open;
      el(".ef-bar").inert = open;
      const chat = document.getElementById("chat-btn");
      if (chat) chat.inert = open;
      if (open) { drawer.setAttribute("role","dialog"); drawer.setAttribute("aria-modal","true"); closer.focus(); }
      else { drawer.removeAttribute("role"); drawer.removeAttribute("aria-modal"); if (wasOpen) (mobile.matches ? opener : collapse).focus(); }
    }
    opener.onclick = () => setDrawer(true);
    closer.onclick = el(".ef-overlay").onclick = () => setDrawer(false);
    mobile.addEventListener("change", () => setDrawer(false));
    drawer.querySelector("nav").addEventListener("click", event => {
      if (mobile.matches && event.target.closest("a")) setDrawer(false);
    });
    setDrawer(false);
    drawer.addEventListener("keydown", event => {
      if (!root.classList.contains("ef-drawer-open")) return;
      if (event.key === "Escape") { event.preventDefault(); setDrawer(false); }
      if (event.key !== "Tab") return;
      const items = Array.from(drawer.querySelectorAll("a,button")).filter(item => item.getClientRects().length);
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
      if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
    });
  });
})();
