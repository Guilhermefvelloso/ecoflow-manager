// ═══════════════════════════════════════════════════════
// EcoFlow Manager — Chatbot de Suporte
// ═══════════════════════════════════════════════════════

const WHATSAPP_NUMERO = "5521990080718"; // 

// ── Fluxo do chatbot ──────────────────────────────────
const fluxo = {
  inicio: {
    msg: "Olá! 👋 Sou a **Eva**, assistente virtual da **EcoTech Solutions**. Como posso te ajudar hoje?",
    opcoes: [
      { texto: "☀️ Problema com painel solar",     proximo: "painel" },
      { texto: "📊 Dúvida sobre geração de energia", proximo: "geracao" },
      { texto: "💰 Informações comerciais",          proximo: "comercial" },
      { texto: "🔧 Suporte técnico geral",           proximo: "tecnico" },
    ]
  },

  painel: {
    msg: "Entendido! Qual é o problema com o painel?",
    opcoes: [
      { texto: "⚡ Painel com eficiência baixa",    proximo: "painel_eficiencia" },
      { texto: "❌ Painel não está gerando energia", proximo: "painel_sem_geracao" },
      { texto: "🌡️ Temperatura muito alta",         proximo: "painel_temp" },
      { texto: "🔌 Problema de conexão elétrica",   proximo: "painel_conexao" },
    ]
  },

  painel_eficiencia: {
    msg: "Eficiência baixa pode ter várias causas. Há quanto tempo você percebeu isso?",
    opcoes: [
      { texto: "Hoje",           proximo: "fim", resumo: "Painel com baixa eficiência — ocorreu hoje" },
      { texto: "Essa semana",    proximo: "fim", resumo: "Painel com baixa eficiência — ocorreu essa semana" },
      { texto: "Faz mais tempo", proximo: "fim", resumo: "Painel com baixa eficiência — problema recorrente" },
    ]
  },

  painel_sem_geracao: {
    msg: "Painel sem geração é urgente! Você verificou se há sujeira ou sombreamento no painel?",
    opcoes: [
      { texto: "Sim, está limpo",      proximo: "fim", resumo: "Painel sem geração — sem sujeira aparente, requer inspeção técnica" },
      { texto: "Não verifiquei ainda", proximo: "fim", resumo: "Painel sem geração — limpeza não verificada" },
    ]
  },

  painel_temp: {
    msg: "Temperatura alta reduz a eficiência. O painel está exposto ao sol direto sem ventilação?",
    opcoes: [
      { texto: "Sim",        proximo: "fim", resumo: "Painel com temperatura elevada — possível problema de ventilação" },
      { texto: "Não tenho certeza", proximo: "fim", resumo: "Painel com temperatura elevada — requer inspeção" },
    ]
  },

  painel_conexao: {
    msg: "Problema elétrico requer atenção! Há alguma mensagem de erro no sistema?",
    opcoes: [
      { texto: "Sim, aparece erro",   proximo: "fim", resumo: "Problema de conexão elétrica — com mensagem de erro no sistema" },
      { texto: "Não, mas não gera",   proximo: "fim", resumo: "Problema de conexão elétrica — sem geração e sem erro aparente" },
    ]
  },

  geracao: {
    msg: "Qual é sua dúvida sobre geração de energia?",
    opcoes: [
      { texto: "📉 Geração abaixo do esperado",    proximo: "geracao_baixa" },
      { texto: "📈 Como aumentar a geração",        proximo: "fim", resumo: "Dúvida sobre como otimizar a geração de energia" },
      { texto: "🌤️ Impacto do clima na geração",   proximo: "fim", resumo: "Dúvida sobre impacto do clima na geração" },
      { texto: "💡 Entender o relatório mensal",    proximo: "fim", resumo: "Dúvida sobre interpretação do relatório mensal" },
    ]
  },

  geracao_baixa: {
    msg: "Geração baixa comparada a qual referência?",
    opcoes: [
      { texto: "Mês anterior",        proximo: "fim", resumo: "Geração abaixo do esperado comparada ao mês anterior" },
      { texto: "Meta do sistema",     proximo: "fim", resumo: "Geração não está atingindo a meta configurada" },
      { texto: "Dias ensolarados",    proximo: "fim", resumo: "Geração baixa mesmo em dias de sol" },
    ]
  },

  comercial: {
    msg: "Ótimo! O que você gostaria de saber?",
    opcoes: [
      { texto: "💰 Custo de instalação",          proximo: "fim", resumo: "Interesse em informações de custo de instalação" },
      { texto: "📋 Planos e serviços",             proximo: "fim", resumo: "Interesse nos planos e serviços da EcoTech" },
      { texto: "🏠 Instalação na minha residência", proximo: "fim", resumo: "Interesse em instalação residencial" },
      { texto: "🏢 Instalação empresarial",         proximo: "fim", resumo: "Interesse em instalação para empresa" },
    ]
  },

  tecnico: {
    msg: "Suporte técnico! Qual área está com problema?",
    opcoes: [
      { texto: "💻 Problema no dashboard",         proximo: "fim", resumo: "Problema técnico no dashboard EcoFlow Manager" },
      { texto: "📡 ESP32 / hardware não conecta",  proximo: "fim", resumo: "Problema de conexão com hardware ESP32" },
      { texto: "🌐 Sistema offline / sem dados",   proximo: "fim", resumo: "Sistema não exibe dados — possível problema de conexão" },
      { texto: "🔄 Outro problema técnico",        proximo: "fim", resumo: "Outro problema técnico — necessita diagnóstico" },
    ]
  },

  fim: {
    msg: null, // gerado dinamicamente
    opcoes: []
  }
};

// ── Estado do chat ────────────────────────────────────
let chatAberto    = false;
let resumoProblema = "";
let historico     = [];

// ── Inicializa o chatbot ──────────────────────────────
function initChatbot() {
  // Cria o HTML do chat se não existir
  if (document.getElementById("chat-widget")) return;

  document.body.insertAdjacentHTML("beforeend", `
    <!-- Botão flutuante -->
    <button id="chat-btn" onclick="toggleChat()" title="Suporte EcoTech">
      <span id="chat-btn-icon">💬</span>
      <span id="chat-notif" class="chat-notif">1</span>
    </button>

    <!-- Widget do chat -->
    <div id="chat-widget" class="chat-widget">
      <!-- Header -->
      <div class="chat-header">
        <div class="chat-avatar">🤖</div>
        <div class="chat-header-info">
          <div class="chat-header-name">Eva — EcoTech Suporte</div>
          <div class="chat-header-status"><span class="chat-online-dot"></span> Online agora</div>
        </div>
        <button onclick="toggleChat()" class="chat-close-btn">✕</button>
      </div>

      <!-- Mensagens -->
      <div id="chat-msgs" class="chat-msgs"></div>

      <!-- Rodapé -->
      <div class="chat-footer">
        <span style="font-size:10px;color:var(--text2)">Powered by EcoTech Solutions</span>
      </div>
    </div>
  `);

  // Mostra notificação após 3 segundos
  setTimeout(() => {
    const notif = document.getElementById("chat-notif");
    if (notif) notif.style.display = "flex";
  }, 3000);
}

// ── Abre/fecha o chat ─────────────────────────────────
function toggleChat() {
  chatAberto = !chatAberto;
  const widget = document.getElementById("chat-widget");
  const notif  = document.getElementById("chat-notif");
  const icon   = document.getElementById("chat-btn-icon");

  widget.classList.toggle("aberto", chatAberto);
  icon.textContent = chatAberto ? "✕" : "💬";
  if (notif) notif.style.display = "none";

  // Inicia o fluxo se for a primeira vez
  if (chatAberto && historico.length === 0) {
    setTimeout(() => iniciarFluxo("inicio"), 400);
  }
}

// ── Inicia um nó do fluxo ────────────────────────────
function iniciarFluxo(noId, resumo) {
  if (resumo) resumoProblema = resumo;

  const no = fluxo[noId];
  if (!no) return;

  if (noId === "fim") {
    mostrarFim();
    return;
  }

  // Mostra mensagem da Eva com delay de digitação
  mostrarDigitando();
  setTimeout(() => {
    removerDigitando();
    adicionarMsgBot(no.msg);
    setTimeout(() => mostrarOpcoes(no.opcoes), 300);
  }, 800);
}

// ── Mostra opções clicáveis ───────────────────────────
function mostrarOpcoes(opcoes) {
  const msgs = document.getElementById("chat-msgs");
  const div  = document.createElement("div");
  div.className  = "chat-opcoes";
  div.id         = "chat-opcoes-atual";
  div.innerHTML  = opcoes.map((o, i) =>
    `<button class="chat-opcao" onclick="escolherOpcao(${i})" data-idx="${i}">${o.texto}</button>`
  ).join("");
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;

  // Salva as opções atuais para referência
  div.dataset.opcoes = JSON.stringify(opcoes);
}

// ── Usuário escolhe uma opção ─────────────────────────
function escolherOpcao(idx) {
  const div    = document.getElementById("chat-opcoes-atual");
  if (!div) return;
  const opcoes = JSON.parse(div.dataset.opcoes);
  const opcao  = opcoes[idx];
  if (!opcao) return;

  // Desabilita todos os botões
  div.querySelectorAll(".chat-opcao").forEach(b => {
    b.disabled = true;
    b.style.opacity = "0.5";
  });
  div.querySelector(`[data-idx="${idx}"]`).style.opacity = "1";
  div.querySelector(`[data-idx="${idx}"]`).style.borderColor = "var(--verde)";
  div.querySelector(`[data-idx="${idx}"]`).style.color = "var(--verde)";
  div.id = ""; // Remove id para não ser referenciado de novo

  // Mostra mensagem do usuário
  adicionarMsgUsuario(opcao.texto);

  // Vai para o próximo nó
  setTimeout(() => iniciarFluxo(opcao.proximo, opcao.resumo), 500);
}

// ── Tela final — redireciona pro WhatsApp ────────────
function mostrarFim() {
  mostrarDigitando();
  setTimeout(() => {
    removerDigitando();
    adicionarMsgBot(`Perfeito! Entendi o seu problema:\n\n**"${resumoProblema}"**\n\nVou te conectar com um dos nossos especialistas agora. 👨‍🔧`);
    setTimeout(() => {
      adicionarMsgBot("Clique no botão abaixo para continuar pelo WhatsApp com o resumo já preenchido:");
      setTimeout(() => mostrarBotaoWhatsApp(), 400);
    }, 600);
  }, 1000);
}

function mostrarBotaoWhatsApp() {
  const msgs = document.getElementById("chat-msgs");
  const msg  = encodeURIComponent(
    `Olá EcoTech Solutions! 👋\n\nVim pelo sistema EcoFlow Manager e preciso de suporte:\n\n*Problema:* ${resumoProblema}\n\nPoderia me ajudar?`
  );
  const url  = `https://wa.me/${WHATSAPP_NUMERO}?text=${msg}`;

  const div  = document.createElement("div");
  div.className = "chat-msg-bot";
  div.innerHTML = `
    <div class="chat-avatar-sm">🤖</div>
    <div>
      <a href="${url}" target="_blank" class="chat-wa-btn">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
        Falar com especialista no WhatsApp
      </a>
      <button onclick="reiniciarChat()" class="chat-reiniciar-btn">↺ Recomeçar</button>
    </div>`;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
}

// ── Reinicia o chat ───────────────────────────────────
function reiniciarChat() {
  historico      = [];
  resumoProblema = "";
  document.getElementById("chat-msgs").innerHTML = "";
  setTimeout(() => iniciarFluxo("inicio"), 300);
}

// ── Helpers de mensagem ───────────────────────────────
function adicionarMsgBot(texto) {
  const msgs = document.getElementById("chat-msgs");
  const div  = document.createElement("div");
  div.className = "chat-msg-bot";
  div.innerHTML = `
    <div class="chat-avatar-sm">🤖</div>
    <div class="chat-bubble-bot">${texto.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>")}</div>`;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  historico.push({ tipo:"bot", texto });
}

function adicionarMsgUsuario(texto) {
  const msgs = document.getElementById("chat-msgs");
  const div  = document.createElement("div");
  div.className = "chat-msg-user";
  div.innerHTML = `<div class="chat-bubble-user">${texto}</div>`;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  historico.push({ tipo:"user", texto });
}

function mostrarDigitando() {
  const msgs = document.getElementById("chat-msgs");
  const div  = document.createElement("div");
  div.className = "chat-msg-bot";
  div.id        = "chat-digitando";
  div.innerHTML = `
    <div class="chat-avatar-sm">🤖</div>
    <div class="chat-digitando"><span></span><span></span><span></span></div>`;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
}

function removerDigitando() {
  const el = document.getElementById("chat-digitando");
  if (el) el.remove();
}

// ── Inicia quando a página carrega ───────────────────
document.addEventListener("DOMContentLoaded", initChatbot);