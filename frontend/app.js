// ═══════════════════════════════════════════════════════
// EcoFlow Manager — app.js unificado
// Detecta a página atual e inicializa o módulo correto
// ═══════════════════════════════════════════════════════

const BACKEND     = "https://ecoflow-manager.onrender.com";
const climaIcones = {
  "01d":"☀️","01n":"🌙","02d":"⛅","02n":"⛅",
  "03d":"☁️","03n":"☁️","04d":"☁️","04n":"☁️",
  "09d":"🌧️","09n":"🌧️","10d":"🌦️","10n":"🌦️",
  "11d":"⛈️","11n":"⛈️","13d":"❄️","13n":"❄️",
  "50d":"🌫️","50n":"🌫️"
};

// ── Detecção de página ────────────────────────────────
const pagina = window.location.pathname.split("/").pop() || "index.html";

// ── Inicialização ─────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
  initTema();
  initSidebar();

  if (pagina === "index.html" || pagina === "")  initDashboard();
  if (pagina === "paineis.html")                 initPaineis();
  if (pagina === "previsao.html")                initPrevisao();
  if (pagina === "relatorios.html")              initRelatorios();
});

// ══════════════════════════════════════════════════════
// TEMA
// ══════════════════════════════════════════════════════
function initTema() {
  const btn = document.getElementById("theme-toggle");
  if (!btn) return;
  let temaAtual = localStorage.getItem("tema") || "dark";
  document.documentElement.setAttribute("data-theme", temaAtual);
  btn.textContent = temaAtual === "dark" ? "☀️" : "🌙";
  btn.addEventListener("click", () => {
    temaAtual = temaAtual === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", temaAtual);
    localStorage.setItem("tema", temaAtual);
    btn.textContent = temaAtual === "dark" ? "☀️" : "🌙";
  });
}

// ══════════════════════════════════════════════════════
// SIDEBAR
// ══════════════════════════════════════════════════════
function initSidebar() {
  // Fecha ao pressionar ESC
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") fecharSidebar();
  });
}

function toggleSidebar() {
  const sidebar = document.getElementById("sidebar");
  const overlay = document.getElementById("sidebar-overlay");
  const btn     = document.getElementById("btn-sidebar");
  if (!sidebar) return;
  const aberta = sidebar.classList.toggle("aberta");
  overlay.classList.toggle("visivel", aberta);
  btn.textContent = aberta ? "✕" : "☰";
}

function fecharSidebar() {
  const sidebar = document.getElementById("sidebar");
  const overlay = document.getElementById("sidebar-overlay");
  const btn     = document.getElementById("btn-sidebar");
  if (!sidebar) return;
  sidebar.classList.remove("aberta");
  overlay.classList.remove("visivel");
  btn.textContent = "☰";
}

// ══════════════════════════════════════════════════════
// DASHBOARD (index.html)
// ══════════════════════════════════════════════════════
function initDashboard() {
  const socket    = io(BACKEND);
  const statusTxt = document.getElementById("status-txt");

  socket.on("connect",     () => { statusTxt.textContent = "Sistema online"; statusTxt.style.color = "var(--verde)"; });
  socket.on("disconnect",  () => { statusTxt.textContent = "Desconectado";   statusTxt.style.color = "var(--red)"; });
  socket.on("atualizacao", (d)  => atualizarDashboard(d));

  setTimeout(() => {
    if (statusTxt.textContent === "Conectando...") {
      fetch(`${BACKEND}/api/dados`).then(r=>r.json()).then(atualizarDashboard)
      .catch(()=>{ statusTxt.textContent = "Backend offline"; statusTxt.style.color = "var(--red)"; });
    }
  }, 3000);

  buildChart("hoje");
  atualizarGauge(0);
}

// ── Animação numérica ──
function animarNumero(el, destino, casas = 0) {
  if (!el) return;
  const atual  = parseFloat(el.dataset.valor || 0);
  const dur    = 600;
  const inicio = performance.now();
  function step(now) {
    const t    = Math.min((now - inicio) / dur, 1);
    const ease = 1 - Math.pow(1 - t, 3);
    const val  = atual + (destino - atual) * ease;
    el.textContent = val.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
    if (t < 1) requestAnimationFrame(step);
    else el.dataset.valor = destino;
  }
  requestAnimationFrame(step);
}

function atualizarDashboard(d) {
  animarNumero(document.getElementById("m-pot"),  d.potencia, 0);
  animarNumero(document.getElementById("m-gen"),  d.energia_hoje, 1);
  animarNumero(document.getElementById("m-mes"),  d.energia_mes, 0);
  animarNumero(document.getElementById("m-eco"),  Math.round(d.energia_mes * d.custo_kwh), 2);
  animarNumero(document.getElementById("m-co2"),  Math.round(d.energia_mes * 0.475), 0);
  animarNumero(document.getElementById("m-temp"), d.temperatura_painel, 1);

  const metaPot = d.potencia_instalada || 2800;
  document.getElementById("bar-pot").style.width = Math.min(100, Math.round(d.potencia / metaPot * 100)) + "%";
  document.getElementById("bar-gen").style.width = Math.min(100, Math.round(d.energia_hoje / 14 * 100)) + "%";
  document.getElementById("bar-eff").style.width = d.eficiencia + "%";

  const pctGen = Math.round((d.energia_hoje / 14) * 100);
  const dGen   = document.getElementById("d-gen");
  dGen.textContent = `${pctGen}% da meta diária`;
  dGen.className   = "metric-delta " + (pctGen >= 80 ? "up" : pctGen < 50 ? "down" : "warn");

  document.getElementById("d-pot").textContent = d.potencia > 2000 ? "↑ Boa geração" : d.potencia > 1000 ? "→ Geração parcial" : "↓ Geração baixa";
  document.getElementById("d-pot").className   = "metric-delta " + (d.potencia > 2000 ? "up" : d.potencia > 1000 ? "warn" : "down");
  document.getElementById("d-temp").textContent = d.temperatura_painel > 60 ? "⚠️ Acima do ideal" : d.temperatura_painel > 45 ? "→ Normal" : "↓ Temperatura baixa";

  document.getElementById("v-val").textContent = d.tensao.toFixed(1) + " V";
  document.getElementById("i-val").textContent = d.corrente.toFixed(2) + " A";

  const hora = new Date().getHours();
  if (hora < 6 || hora >= 19) {
    document.getElementById("eff-pct").textContent = "🌙";
    document.getElementById("eff-pct").style.fontSize = "28px";
    const lbl = document.getElementById("eff-pct").nextElementSibling;
    if (lbl) lbl.textContent = "standby noturno";
  } else {
    document.getElementById("eff-pct").textContent = d.eficiencia + "%";
    document.getElementById("eff-pct").style.fontSize = "30px";
    document.getElementById("eff-pct").style.color = d.eficiencia >= 70 ? "var(--verde)" : d.eficiencia >= 40 ? "var(--amber)" : "var(--red)";
    const lbl = document.getElementById("eff-pct").nextElementSibling;
    if (lbl) lbl.textContent = "eficiência";
  }

  if (d.clima)   atualizarClimaDash(d.clima);
  if (d.previsao) atualizarPrevisaoDash(d.previsao);
  if (d.paineis)  atualizarPaineis(d.paineis);
  if (d.alertas)  atualizarAlertas(d.alertas);
  atualizarGauge(d.eficiencia);
}

function atualizarClimaDash(c) {
  if (!c) return;
  document.getElementById("clima-icon").textContent    = climaIcones[c.icone] || "🌤️";
  document.getElementById("clima-temp").textContent    = `${c.temperatura}°C`;
  document.getElementById("clima-desc").textContent    = c.descricao;
  document.getElementById("clima-umidade").textContent = `💧 ${c.umidade}%`;
  document.getElementById("clima-vento").textContent   = `🌬️ ${c.vento} km/h`;
  document.getElementById("clima-nuvens").textContent  = `☁️ ${c.nebulosidade}%`;
  const pct   = Math.round(c.fator_geracao * 100);
  const badge = document.getElementById("fator-badge");
  badge.textContent = `⚡ ${pct}% geração`;
  badge.className   = "fator-badge " + (pct >= 80 ? "fator-alto" : pct >= 50 ? "fator-medio" : "fator-baixo");
  document.getElementById("clima-bar-fill").style.width      = pct + "%";
  document.getElementById("clima-bar-fill").style.background = pct >= 80 ? "var(--verde)" : pct >= 50 ? "var(--amber)" : "var(--red)";
  document.getElementById("clima-bar-pct").textContent       = `Fator solar: ${pct}%`;
}

function atualizarPrevisaoDash(prev) {
  if (!prev || !prev.length) return;
  const grid = document.getElementById("forecast-grid");
  if (!grid) return;
  grid.innerHTML = prev.slice(0,3).map(d => {
    const icone = climaIcones[d.icone] || "🌤️";
    const cor   = d.fator_geracao >= 0.8 ? "var(--verde)" : d.fator_geracao >= 0.5 ? "var(--amber)" : "var(--red)";
    const pct   = Math.round(d.fator_geracao * 100);
    return `
      <div class="forecast-card">
        <div class="fc-dia">${d.dia}</div>
        <div class="fc-data">${d.data}</div>
        <div class="fc-icon">${icone}</div>
        <div class="fc-desc">${d.descricao}</div>
        <div class="fc-temp"><span class="max">${d.temp_max}°</span> / <span class="min">${d.temp_min}°</span></div>
        ${d.chuva > 0 ? `<div style="font-size:10px;color:var(--blue);margin-top:4px">🌧 ${d.chuva}mm</div>` : ""}
        <div class="fc-ger" style="color:${cor}">${d.geracao_est} kWh est.</div>
        <div class="fc-bar"><div class="fc-bar-fill" style="width:${pct}%;background:${cor}"></div></div>
      </div>`;
  }).join("");
}

function atualizarPaineis(paineis) {
  const grid = document.getElementById("panel-grid");
  if (!grid) return;
  grid.innerHTML = paineis.map(p => `
    <div class="panel-cell ${p.status}">
      <div class="panel-id">${p.id}</div>
      <div class="panel-pct">${p.eficiencia}%</div>
      <div class="panel-w">${p.potencia}W</div>
    </div>`).join("");
}

let ultimoNivelAlerta = "ok";
function tocarSomAlerta() {
  try {
    const ctx  = new (window.AudioContext || window.webkitAudioContext)();
    const osc  = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.frequency.value = 880; osc.type = "sine";
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.start(); osc.stop(ctx.currentTime + 0.3);
  } catch(e) {}
}

function atualizarAlertas(alertas) {
  const temErro = alertas.some(a => a.tipo === "erro" || a.tipo === "warn");
  if (temErro && ultimoNivelAlerta === "ok") tocarSomAlerta();
  ultimoNivelAlerta = temErro ? "alerta" : "ok";
  const el = document.getElementById("alert-list");
  if (!el) return;
  el.innerHTML = alertas.map(a => `
    <div class="alert-item">
      <div class="alert-dot ${a.tipo}"></div>
      <div><div class="alert-msg">${a.msg}</div><div class="alert-time">${a.hora}</div></div>
    </div>`).join("");
}

// Gráfico de geração
const dadosHist = {
  hoje:   { labels:["6h","7h","8h","9h","10h","11h","12h","13h","14h","15h","16h","17h","18h"], real:[0,.1,.4,.9,1.6,2.2,2.5,2.6,2.4,2.0,1.5,.8,.2], estimado:[0,.1,.5,1.0,1.7,2.3,2.6,2.7,2.5,2.1,1.6,.9,.2] },
  semana: { labels:["Seg","Ter","Qua","Qui","Sex","Sáb","Dom"], real:[10.2,11.8,9.5,12.1,11.2,13.0,8.7], estimado:[11,11.5,11,11,11,12.5,10] },
  mes:    { labels:Array.from({length:17},(_,i)=>`${i+1}`), real:[11,13,10,12,9,14,11,12,13,10,11,14,12,11,10,13,11], estimado:Array(17).fill(12) }
};

let genChart;
function buildChart(p) {
  const { labels, real, estimado } = dadosHist[p];
  if (genChart) genChart.destroy();
  genChart = new Chart(document.getElementById("genChart"), {
    type:"line",
    data:{ labels, datasets:[
      { label:"Real", data:real, borderColor:"#00D084", backgroundColor:"rgba(0,208,132,0.08)", fill:true, tension:0.4, pointRadius:3, borderWidth:2 },
      { label:"Estimado", data:estimado, borderColor:"rgba(255,184,48,0.6)", backgroundColor:"transparent", borderDash:[5,4], tension:0.4, pointRadius:0, borderWidth:1.5 }
    ]},
    options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
      scales:{ x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}} }
    }
  });
}

function setView(p, btn) {
  document.querySelectorAll(".tab").forEach(b=>b.classList.remove("active"));
  btn.classList.add("active");
  buildChart(p);
}

let gaugeChart;
function atualizarGauge(pct) {
  const cor = pct >= 70 ? "#00D084" : pct >= 40 ? "#FFB830" : "#FF5757";
  if (!gaugeChart) {
    gaugeChart = new Chart(document.getElementById("gaugeChart"), {
      type:"doughnut",
      data:{ datasets:[{ data:[pct,100-pct], backgroundColor:[cor,"rgba(255,255,255,0.04)"], borderWidth:0, circumference:270, rotation:225 }] },
      options:{ responsive:false, cutout:"76%", plugins:{legend:{display:false},tooltip:{enabled:false}} }
    });
  } else {
    gaugeChart.data.datasets[0].data = [pct, 100-pct];
    gaugeChart.data.datasets[0].backgroundColor = [cor,"rgba(255,255,255,0.04)"];
    gaugeChart.update("none");
  }
}

// Simulação
function toggleSimMenu() {
  const menu = document.getElementById("sim-menu");
  if (!menu) return;
  menu.style.display = menu.style.display === "none" ? "block" : "none";
}

async function simular(cenario) {
  const menu = document.getElementById("sim-menu");
  if (menu) menu.style.display = "none";
  try {
    await fetch(`${BACKEND}/api/simular`, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({ cenario })
    });
  } catch(e) { console.error("Erro ao simular:", e); }
}

// ══════════════════════════════════════════════════════
// PAINÉIS (paineis.html)
// ══════════════════════════════════════════════════════
function initPaineis() {
  let manutencoes = JSON.parse(localStorage.getItem("manutencoes") || "[]");
  if (!manutencoes.length) {
    manutencoes = [
      { data:"15/04/2026", desc:"Limpeza geral dos painéis", painel:"Todos" },
      { data:"10/03/2026", desc:"Verificação de conexões elétricas", painel:"P3" },
      { data:"20/02/2026", desc:"Inspeção visual após chuva forte", painel:"Todos" },
    ];
  }

  window.adicionarManutencao = function() {
    const desc   = document.getElementById("manut-desc").value.trim();
    const painel = document.getElementById("manut-painel").value;
    if (!desc) return;
    manutencoes.unshift({ data: new Date().toLocaleDateString("pt-BR"), desc, painel });
    localStorage.setItem("manutencoes", JSON.stringify(manutencoes));
    document.getElementById("manut-desc").value = "";
    renderManutencoes();
  };

  function renderManutencoes() {
    document.getElementById("manut-list").innerHTML = manutencoes.slice(0,6).map(m => `
      <div class="manut-item">
        <div class="manut-data">${m.data}</div>
        <div class="manut-desc">${m.desc}</div>
        <div class="manut-painel">${m.painel}</div>
      </div>`).join("");
  }

  let barChart, pieChart, perfChart, primeiraVez = true;

  async function carregarDados() {
    try {
      const r = await fetch(`${BACKEND}/api/dados`);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const d = await r.json();

      const ok       = d.paineis.filter(p => p.status === "ok").length;
      const alerta   = d.paineis.filter(p => p.status === "alerta").length;
      const potTotal = d.paineis.reduce((a,p) => a + p.potencia, 0);
      const efMedia  = Math.round(d.paineis.reduce((a,p) => a + p.eficiencia, 0) / d.paineis.length);

      document.getElementById("p-ok").textContent         = ok;
      document.getElementById("p-alerta").textContent     = alerta;
      document.getElementById("p-potencia").textContent   = potTotal.toLocaleString("pt-BR");
      document.getElementById("p-eficiencia").textContent = efMedia;
      document.getElementById("bar-eficiencia").style.width = efMedia + "%";
      document.getElementById("status-txt").textContent   = alerta > 0 ? `${alerta} em alerta` : "Todos OK";
      document.getElementById("status-txt").style.color   = alerta > 0 ? "var(--amber)" : "var(--verde)";

      if (primeiraVez) {
        renderDetalhes(d.paineis);
        renderBarChart(d.paineis);
        renderPieChart(d.paineis);
        renderPerformanceChart(d.paineis);
        renderHistAlertas(d.historico_alertas);
        renderManutencoes();
        primeiraVez = false;
      } else {
        if (barChart) { barChart.data.datasets[0].data = d.paineis.map(p=>p.potencia); barChart.update("none"); }
        renderHistAlertas(d.historico_alertas);
      }
    } catch(e) {
      document.getElementById("status-txt").textContent = "Backend offline";
      document.getElementById("status-txt").style.color = "var(--red)";
      setTimeout(carregarDados, 5000);
    }
  }

  function renderDetalhes(paineis) {
    const historicos = {};
    paineis.forEach(p => {
      historicos[p.id] = Array.from({length:7}, () =>
        Math.max(60, Math.min(100, p.eficiencia + Math.round((Math.random()-0.5)*12)))
      );
    });
    document.getElementById("paineis-detalhe").innerHTML = paineis.map(p => {
      const hist  = historicos[p.id] || [];
      const trend = parseFloat((Math.random() * 10 - 5).toFixed(1));
      const cor   = p.status === "ok" ? "var(--verde)" : p.status === "alerta" ? "var(--amber)" : "var(--red)";
      const badge = p.status === "ok" ? "badge-ok" : p.status === "alerta" ? "badge-alerta" : "badge-erro";
      return `
        <div class="painel-detalhe">
          <div class="painel-header">
            <div class="painel-nome" style="color:${cor}">${p.id}</div>
            <span class="painel-badge ${badge}">${p.status==="ok"?"Normal":p.status==="alerta"?"Alerta":"Erro"}</span>
          </div>
          <div class="painel-stats">
            <div class="painel-stat"><div class="ps-label">Eficiência</div><div class="ps-value" style="color:${cor}">${p.eficiencia}%</div></div>
            <div class="painel-stat"><div class="ps-label">Potência</div><div class="ps-value">${p.potencia}W</div></div>
            <div class="painel-stat"><div class="ps-label">Tendência</div><div class="ps-value" style="color:${trend>=0?"var(--verde)":"var(--red)"}">${trend>=0?"↑":"↓"}${Math.abs(trend)}%</div></div>
          </div>
          <div class="painel-bar"><div class="painel-bar-fill" style="width:${p.eficiencia}%;background:${cor}"></div></div>
          <div class="painel-historico">Últimos 7 dias: ${hist.map(v=>`<span style="color:${v>=85?"var(--verde)":v>=70?"var(--amber)":"var(--red)"}">${v}%</span>`).join(" › ")}</div>
        </div>`;
    }).join("");
  }

  function renderBarChart(paineis) {
    if (barChart) barChart.destroy();
    barChart = new Chart(document.getElementById("painelBarChart"), {
      type:"bar",
      data:{ labels:paineis.map(p=>p.id), datasets:[{
        data:paineis.map(p=>p.potencia),
        backgroundColor:paineis.map(p=>p.status==="ok"?"rgba(0,208,132,0.6)":p.status==="alerta"?"rgba(255,184,48,0.6)":"rgba(255,87,87,0.6)"),
        borderColor:paineis.map(p=>p.status==="ok"?"#00D084":p.status==="alerta"?"#FFB830":"#FF5757"),
        borderWidth:1, borderRadius:6
      }]},
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ x:{ticks:{color:"#7A8FA0",font:{size:11}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:11}},grid:{color:"rgba(255,255,255,0.04)"}} }
      }
    });
  }

  function renderPieChart(paineis) {
    if (pieChart) pieChart.destroy();
    pieChart = new Chart(document.getElementById("painelPieChart"), {
      type:"doughnut",
      data:{ labels:paineis.map(p=>p.id), datasets:[{ data:paineis.map(p=>p.eficiencia), backgroundColor:["rgba(0,208,132,0.7)","rgba(0,208,132,0.5)","rgba(255,184,48,0.7)","rgba(0,208,132,0.9)","rgba(0,208,132,0.6)","rgba(0,208,132,0.8)"], borderWidth:0 }]},
      options:{ responsive:false, cutout:"60%", plugins:{legend:{position:"right",labels:{color:"#7A8FA0",font:{size:10},boxWidth:10}}} }
    });
  }

  function renderPerformanceChart(paineis) {
    if (perfChart) perfChart.destroy();
    const labels = ["Seg","Ter","Qua","Qui","Sex","Sáb","Dom"];
    const cores  = ["#00D084","#4FC3F7","#FFB830","#A78BFA","#FF5757","#00A866"];
    perfChart = new Chart(document.getElementById("performanceChart"), {
      type:"line",
      data:{ labels, datasets:paineis.map((p,i) => ({
        label:p.id, data:Array.from({length:7},()=>Math.max(60,p.eficiencia+Math.round((Math.random()-0.5)*8))),
        borderColor:cores[i], backgroundColor:"transparent", tension:0.4, pointRadius:3, borderWidth:2
      }))},
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{labels:{color:"#7A8FA0",font:{size:10},boxWidth:10}}},
        scales:{ x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"},min:60,max:100} }
      }
    });
  }

  function renderHistAlertas(hist) {
    if (!hist || !hist.length) return;
    document.getElementById("hist-alertas").innerHTML = hist.map(a => `
      <div class="hist-item">
        <div class="alert-dot ${a.tipo}"></div>
        <div><div class="hist-msg">${a.msg}</div><div class="hist-time">${a.hora}</div></div>
      </div>`).join("");
  }

  carregarDados();
  setInterval(carregarDados, 5000);
}

// ══════════════════════════════════════════════════════
// PREVISÃO (previsao.html)
// ══════════════════════════════════════════════════════
function initPrevisao() {
  async function carregarDados() {
    try {
      const r = await fetch(`${BACKEND}/api/dados`);
      const d = await r.json();
      renderClima(d.clima);
      renderPrevisao7(d.previsao);
      renderHeatmap(d.heatmap);
      renderGeracaoHora(d.clima.fator_geracao);
      renderHorarios(d.clima.fator_geracao);
      renderImpactoChart(d.previsao);
      document.getElementById("ultima-atualizacao").textContent =
        "Atualizado: " + new Date().toLocaleTimeString("pt-BR", {hour:"2-digit",minute:"2-digit"});
    } catch(e) {
      document.getElementById("ultima-atualizacao").textContent = "Backend offline";
    }
  }

  function renderClima(c) {
    if (!c) return;
    document.getElementById("clima-icon-big").textContent = climaIcones[c.icone] || "🌤️";
    document.getElementById("clima-temp-big").textContent = `${c.temperatura}°C`;
    document.getElementById("clima-desc-big").textContent = c.descricao;
    document.getElementById("c-umidade").textContent = `${c.umidade}%`;
    document.getElementById("c-vento").textContent   = `${c.vento} km/h`;
    document.getElementById("c-nuvens").textContent  = `${c.nebulosidade}%`;
    const pct = Math.round(c.fator_geracao * 100);
    const fEl = document.getElementById("c-fator");
    fEl.textContent = `${pct}%`;
    fEl.style.color = pct >= 80 ? "var(--verde)" : pct >= 50 ? "var(--amber)" : "var(--red)";
  }

  function renderPrevisao7(prev) {
    if (!prev || !prev.length) return;
    const grid = document.getElementById("forecast-7");
    const dias = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];
    const hoje = new Date();
    let html = "";
    for (let i = 0; i < 7; i++) {
      const dt   = new Date(hoje); dt.setDate(hoje.getDate() + i);
      const dado = prev[i] || { dia:dias[dt.getDay()], data:dt.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"}), temp_max:"--", temp_min:"--", descricao:"N/D", icone:"02d", fator_geracao:0.7, geracao_est:9.8, chuva:0 };
      const icone = climaIcones[dado.icone] || "🌤️";
      const cor   = dado.fator_geracao >= 0.8 ? "var(--verde)" : dado.fator_geracao >= 0.5 ? "var(--amber)" : "var(--red)";
      const pct   = Math.round(dado.fator_geracao * 100);
      html += `
        <div class="forecast-card">
          <div class="fc-dia">${i===0?"Hoje":dado.dia}</div>
          <div class="fc-data">${dado.data}</div>
          <div class="fc-icon">${icone}</div>
          <div class="fc-desc">${dado.descricao}</div>
          <div class="fc-temp"><span class="max">${dado.temp_max}°</span> / <span class="min">${dado.temp_min}°</span></div>
          ${dado.chuva > 0 ? `<div style="font-size:10px;color:var(--blue);margin-top:4px">🌧 ${dado.chuva}mm</div>` : ""}
          <div class="fc-ger" style="color:${cor}">${dado.geracao_est} kWh</div>
          <div class="fc-bar"><div class="fc-bar-fill" style="width:${pct}%;background:${cor}"></div></div>
        </div>`;
    }
    grid.innerHTML = html;
  }

  function renderGeracaoHora(fator) {
    const labels = Array.from({length:13},(_,i)=>`${i+6}h`);
    const real   = labels.map((_,i) => parseFloat((Math.max(0,Math.sin((i/12)*Math.PI))*2.6*fator).toFixed(2)));
    new Chart(document.getElementById("geracaoHoraChart"), {
      type:"bar",
      data:{ labels, datasets:[{ data:real, backgroundColor:"rgba(0,208,132,0.6)", borderColor:"#00D084", borderWidth:1, borderRadius:4 }] },
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}} }
      }
    });
  }

  function renderHorarios(fator) {
    const horarios = [
      { h:"09h – 11h", pct:Math.round(70*fator), label:"Manhã" },
      { h:"11h – 13h", pct:Math.round(95*fator), label:"Pico máximo" },
      { h:"13h – 15h", pct:Math.round(90*fator), label:"Tarde" },
      { h:"15h – 17h", pct:Math.round(65*fator), label:"Fim de tarde" },
    ];
    document.getElementById("horarios-list").innerHTML = horarios.map(h => {
      const cor = h.pct >= 80 ? "var(--verde)" : h.pct >= 50 ? "var(--amber)" : "var(--red)";
      return `
        <div style="display:flex;align-items:center;gap:12px">
          <div style="font-family:var(--mono);font-size:11px;color:var(--text2);min-width:90px">${h.h}</div>
          <div style="flex:1;height:6px;background:var(--bg3);border-radius:3px;overflow:hidden">
            <div style="width:${h.pct}%;height:100%;background:${cor};border-radius:3px;transition:width .5s"></div>
          </div>
          <div style="font-family:var(--mono);font-size:11px;color:${cor};min-width:30px">${h.pct}%</div>
          <div style="font-size:10px;color:var(--text2)">${h.label}</div>
        </div>`;
    }).join("");
  }

  function renderImpactoChart(prev) {
    if (!prev || !prev.length) return;
    const labels = prev.map(p=>p.dia);
    const ger    = prev.map(p=>p.geracao_est);
    const nuvens = prev.map(p=>p.nebulosidade);
    const cores  = prev.map(p => p.fator_geracao>=0.8?"rgba(0,208,132,0.7)":p.fator_geracao>=0.5?"rgba(255,184,48,0.7)":"rgba(255,87,87,0.7)");
    new Chart(document.getElementById("climaGeracaoChart"), {
      type:"bar",
      data:{ labels, datasets:[
        { label:"Geração estimada (kWh)", data:ger, backgroundColor:cores, borderColor:cores.map(c=>c.replace("0.7","1")), borderWidth:1, borderRadius:5, yAxisID:"y" },
        { label:"Nebulosidade (%)", data:nuvens, type:"line", borderColor:"#FFB830", backgroundColor:"rgba(255,184,48,0.08)", fill:true, borderWidth:2, pointRadius:5, pointBackgroundColor:"#FFB830", tension:0.4, yAxisID:"y1" }
      ]},
      options:{ responsive:true, maintainAspectRatio:false,
        plugins:{ legend:{labels:{color:"#7A8FA0",font:{size:11}}}, tooltip:{callbacks:{label:ctx=>ctx.dataset.label+": "+ctx.raw+(ctx.datasetIndex===1?"%":" kWh")}} },
        scales:{ y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"},title:{display:true,text:"kWh",color:"#7A8FA0"}}, y1:{position:"right",min:0,max:100,ticks:{color:"#7A8FA0",font:{size:10}},grid:{display:false},title:{display:true,text:"Nebulosidade %",color:"#7A8FA0"}}, x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}} }
      }
    });
  }

  function renderHeatmap(dados) {
    if (!dados || !dados.length) return;
    const wrap  = document.getElementById("heatmap-wrap-big");
    const horas = [6,7,8,9,10,11,12,13,14,15,16,17,18];
    const max   = 2.6;
    const cor = v => { if(v<=0) return "var(--bg3)"; const t=Math.min(v/max,1); return `rgba(0,${Math.round(130+t*125)},${Math.round(80+t*50)},${0.2+t*0.8})`; };
    let html = `<div class="heatmap-wrap"><table class="heatmap-table"><thead><tr><th></th>`;
    horas.forEach(h => html += `<th>${h}h</th>`);
    html += `</tr></thead><tbody>`;
    dados.forEach(row => {
      html += `<tr><td class="hm-day">${row.dia}</td>`;
      horas.forEach(h => { const v=row.horas[h]||0; html+=`<td style="background:${cor(v)}" title="${h}h: ${v.toFixed(2)} kW"></td>`; });
      html += `</tr>`;
    });
    html += `</tbody></table></div>`;
    wrap.innerHTML = html;
  }

  window.buscarCidade = async function() {
    const nome = document.getElementById("input-cidade").value.trim();
    if (!nome) return;
    document.getElementById("ultima-atualizacao").textContent = "Buscando cidade...";
    try {
      const r = await fetch(`${BACKEND}/api/buscar-cidade/${encodeURIComponent(nome)}`);
      const d = await r.json();
      if (d.erro) { alert("Cidade não encontrada"); return; }
      document.getElementById("input-cidade").value = "";
      carregarDados();
    } catch(e) { alert("Erro ao buscar cidade"); }
  };

  carregarDados();
  setInterval(carregarDados, 10 * 60 * 1000);
}

// ══════════════════════════════════════════════════════
// RELATÓRIOS (relatorios.html)
// ══════════════════════════════════════════════════════
function initRelatorios() {
  const meses           = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
  const geracaoSimulada = [280,295,310,325,340,320,305,290,310,330,315,312];
  const estimadoMensal  = Array(12).fill(300);
  const economiaMensal  = geracaoSimulada.map(v => parseFloat((v * 0.95).toFixed(2)));

  async function carregarDados() {
    try {
      const r = await fetch(`${BACKEND}/api/dados`);
      const d = await r.json();
      const totalKwh = geracaoSimulada.reduce((a,b)=>a+b,0);
      const totalEco = parseFloat((totalKwh * d.custo_kwh).toFixed(2));
      const totalCO2 = Math.round(totalKwh * 0.475);

      document.getElementById("r-kwh-total").textContent = totalKwh.toLocaleString("pt-BR");
      document.getElementById("r-eco-total").textContent = totalEco.toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});
      document.getElementById("r-co2").textContent       = totalCO2.toLocaleString("pt-BR");
      document.getElementById("r-meses").textContent     = 12;
      document.getElementById("env-arvores").textContent = Math.round(totalCO2 / 22);
      document.getElementById("env-km").textContent      = Math.round(totalCO2 * 6).toLocaleString("pt-BR");
      document.getElementById("env-casas").textContent   = Math.round(totalKwh / 300);

      renderGraficos(d);
      calcularROI();
    } catch(e) { console.error(e); }
  }

  function renderGraficos(d) {
    let acum = 0;
    const acumulada = economiaMensal.map(v => { acum += v; return parseFloat(acum.toFixed(2)); });
    new Chart(document.getElementById("economiaChart"), {
      type:"line", data:{ labels:meses, datasets:[{ data:acumulada, borderColor:"#00D084", backgroundColor:"rgba(0,208,132,0.08)", fill:true, tension:0.4, pointRadius:3, borderWidth:2 }] },
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}}, scales:{ x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}} } }
    });
    new Chart(document.getElementById("geracaoMensalChart"), {
      type:"bar", data:{ labels:meses, datasets:[{ data:geracaoSimulada, backgroundColor:"rgba(79,195,247,0.6)", borderColor:"#4FC3F7", borderWidth:1, borderRadius:4 }] },
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}}, scales:{ x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}} } }
    });
    new Chart(document.getElementById("comparativoChart"), {
      type:"bar", data:{ labels:meses, datasets:[
        { label:"Real (kWh)", data:geracaoSimulada, backgroundColor:"rgba(0,208,132,0.6)", borderRadius:4 },
        { label:"Estimado (kWh)", data:estimadoMensal, backgroundColor:"rgba(255,184,48,0.4)", borderRadius:4 }
      ]},
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{labels:{color:"#7A8FA0",font:{size:10}}}}, scales:{ x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}} } }
    });
    calcularROI();
  }

  let roiChart;
  window.calcularROI = function() {
    const inv    = parseFloat(document.getElementById("inp-investimento").value) || 15000;
    const tarifa = parseFloat(document.getElementById("inp-tarifa").value) || 0.95;
    const gerMes = parseFloat(document.getElementById("inp-geracao").value) || 312;
    const ecoMes = gerMes * tarifa;
    const ecoAno = ecoMes * 12;
    const payback = Math.round(inv / ecoMes);
    const pct    = Math.min(100, Math.round((ecoAno / inv) * 100 * 3));
    document.getElementById("roi-resultado").innerHTML = `
      <div class="roi-item"><div class="roi-label">Economia/mês</div><div class="roi-value" style="color:var(--verde)">R$ ${ecoMes.toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})}</div></div>
      <div class="roi-item"><div class="roi-label">Economia/ano</div><div class="roi-value" style="color:var(--verde)">R$ ${ecoAno.toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})}</div></div>
      <div class="roi-item"><div class="roi-label">Payback</div><div class="roi-value" style="color:var(--amber)">${payback} meses</div></div>
      <div class="roi-item"><div class="roi-label">Recuperado</div><div class="roi-value" style="color:var(--blue)">${pct}%</div></div>`;
    const anos   = Array.from({length:16},(_,i)=>i);
    const gastou = anos.map(() => inv);
    const ganhou = anos.map(a => parseFloat((a * ecoAno).toFixed(2)));
    if (roiChart) roiChart.destroy();
    roiChart = new Chart(document.getElementById("roiChart"), {
      type:"line", data:{ labels:anos.map(a=>`Ano ${a}`), datasets:[
        { label:"Investimento (R$)", data:gastou, borderColor:"rgba(255,87,87,0.7)", backgroundColor:"transparent", borderDash:[5,4], borderWidth:2, pointRadius:0 },
        { label:"Retorno acumulado (R$)", data:ganhou, borderColor:"#00D084", backgroundColor:"rgba(0,208,132,0.08)", fill:true, tension:0.4, borderWidth:2, pointRadius:2 }
      ]},
      options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{labels:{color:"#7A8FA0",font:{size:10}}}}, scales:{ x:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}}, y:{ticks:{color:"#7A8FA0",font:{size:10}},grid:{color:"rgba(255,255,255,0.04)"}} } }
    });
  };

  window.exportarCSV = function() {
    const linhas = [
      ["Mês","Geração Real (kWh)","Geração Estimada (kWh)","Economia (R$)"],
      ...meses.map((m,i) => [m, geracaoSimulada[i], estimadoMensal[i], economiaMensal[i].toFixed(2)])
    ];
    const csv  = linhas.map(l=>l.join(";")).join("\n");
    const blob = new Blob(["\uFEFF"+csv], {type:"text/csv;charset=utf-8;"});
    const url  = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "ecoflow_relatorio.csv"; link.click();
    URL.revokeObjectURL(url);
  };

  window.exportarPDF = async function() {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const verde=[0,208,132], cinza=[120,120,120], cinzaEscuro=[40,40,40];
    const pageW = doc.internal.pageSize.getWidth();

    doc.setFillColor(...verde); doc.rect(0,0,pageW,38,"F");
    doc.setFontSize(22); doc.setTextColor(255,255,255); doc.setFont(undefined,"bold");
    doc.text("EcoFlow Manager",15,18);
    doc.setFontSize(10); doc.setFont(undefined,"normal");
    doc.text("Relatório de Monitoramento Solar — Paracambi, RJ",15,26);
    doc.setFontSize(8);
    doc.text(`Gerado em ${new Date().toLocaleDateString("pt-BR")} às ${new Date().toLocaleTimeString("pt-BR")}`,15,32);

    let y = 50;
    const cards = [
      { label:"ENERGIA GERADA", valor:`${document.getElementById("r-kwh-total").textContent} kWh`, cor:verde },
      { label:"ECONOMIA TOTAL",  valor:`R$ ${document.getElementById("r-eco-total").textContent}`, cor:verde },
      { label:"CO2 EVITADO",     valor:`${document.getElementById("r-co2").textContent} kg`, cor:[79,195,247] },
      { label:"TEMPO OPERANDO", valor:`${document.getElementById("r-meses").textContent} meses`, cor:cinza },
    ];
    const cardW = (pageW-30-9)/4;
    cards.forEach((c,i) => {
      const x = 15+i*(cardW+3);
      doc.setFillColor(245,250,248); doc.roundedRect(x,y,cardW,26,2,2,"F");
      doc.setDrawColor(230,230,230); doc.roundedRect(x,y,cardW,26,2,2,"S");
      doc.setFontSize(7); doc.setTextColor(...cinza); doc.text(c.label,x+4,y+8);
      doc.setFontSize(13); doc.setTextColor(...c.cor); doc.setFont(undefined,"bold");
      doc.text(c.valor,x+4,y+18); doc.setFont(undefined,"normal");
    });
    y += 38;

    doc.setFillColor(...verde); doc.rect(15,y,3,6,"F");
    doc.setFontSize(13); doc.setTextColor(...cinzaEscuro); doc.setFont(undefined,"bold");
    doc.text("Retorno do Investimento",21,y+5); doc.setFont(undefined,"normal"); y+=12;
    const roiVals = document.getElementById("roi-resultado").children;
    [{ label:"Economia mensal", v:0},{ label:"Economia anual", v:1},{ label:"Payback estimado", v:2},{ label:"% Recuperado", v:3}].forEach((item,i) => {
      const x=15+(i%2)*90, yy=y+Math.floor(i/2)*14;
      doc.setFontSize(9); doc.setTextColor(...cinza); doc.text(item.label,x,yy);
      doc.setFontSize(11); doc.setTextColor(...cinzaEscuro); doc.setFont(undefined,"bold");
      doc.text(roiVals[item.v]?.querySelector(".roi-value")?.textContent||"—",x,yy+6);
      doc.setFont(undefined,"normal");
    });
    y += 36;

    doc.setFillColor(...verde); doc.rect(15,y,3,6,"F");
    doc.setFontSize(13); doc.setTextColor(...cinzaEscuro); doc.setFont(undefined,"bold");
    doc.text("Economia Acumulada (R$)",21,y+5); doc.setFont(undefined,"normal"); y+=10;
    try { const img=document.getElementById("economiaChart").toDataURL("image/png"); doc.addImage(img,"PNG",15,y,pageW-30,60); y+=68; } catch(e){}

    doc.addPage(); y=20;
    doc.setFillColor(...verde); doc.rect(15,y,3,6,"F");
    doc.setFontSize(13); doc.setTextColor(...cinzaEscuro); doc.setFont(undefined,"bold");
    doc.text("Impacto Ambiental",21,y+5); doc.setFont(undefined,"normal"); y+=14;
    [
      { label:"Árvores plantadas (equivalente)", valor:document.getElementById("env-arvores").textContent, cor:verde },
      { label:"Km de carro não rodados", valor:document.getElementById("env-km").textContent, cor:[79,195,247] },
      { label:"Meses de uma residência alimentada", valor:document.getElementById("env-casas").textContent, cor:[255,184,48] },
    ].forEach(c => {
      doc.setFillColor(248,248,248); doc.roundedRect(15,y,pageW-30,22,2,2,"F");
      doc.setFontSize(10); doc.setTextColor(...cinza); doc.text(c.label,22,y+9);
      doc.setFontSize(16); doc.setTextColor(...c.cor); doc.setFont(undefined,"bold");
      doc.text(String(c.valor),22,y+18); doc.setFont(undefined,"normal"); y+=26;
    });
    y+=10;
    doc.setFillColor(...verde); doc.rect(15,y,3,6,"F");
    doc.setFontSize(13); doc.setTextColor(...cinzaEscuro); doc.setFont(undefined,"bold");
    doc.text("Geração Mensal (kWh)",21,y+5); doc.setFont(undefined,"normal"); y+=10;
    try { const img2=document.getElementById("geracaoMensalChart").toDataURL("image/png"); doc.addImage(img2,"PNG",15,y,pageW-30,60); } catch(e){}

    const pageCount = doc.internal.getNumberOfPages();
    for (let i=1;i<=pageCount;i++) {
      doc.setPage(i); doc.setFontSize(8); doc.setTextColor(...cinza);
      doc.text("EcoFlow Manager — EcoTech Solutions — Práticas Extensionistas",15,290);
      doc.text(`Página ${i} de ${pageCount}`,pageW-35,290);
    }
    doc.save("ecoflow_relatorio.pdf");
  };

  carregarDados();
}
