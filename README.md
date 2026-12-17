# ☀️ EcoFlow Manager 4.0

![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Testes](https://img.shields.io/badge/Testes-192%20aprovados-2EA44F?style=for-the-badge)

**Da luz aos dados — inteligência aplicada à energia solar.**

Plataforma web de monitoramento e gerenciamento de sistemas fotovoltaicos que integra meteorologia, estimativas de geração, indicadores financeiros e uma arquitetura preparada para telemetria IoT.

**[Acessar plataforma em produção](https://ecoflow-manager.vercel.app/)** · [Conhecer a apresentação](https://ecoflow-manager.vercel.app/apresentacao.html)

![Apresentação interativa Da luz aos dados, com painel solar em camadas](docs/images/apresentacao.webp)

## Sobre o projeto

O EcoFlow Manager surgiu como um projeto de extensão universitária da equipe **EcoTech Solutions**, na disciplina Práticas Extensionistas V. A versão 4.0 consolida uma arquitetura modular, persistência em PostgreSQL, integração meteorológica, comunicação em tempo real e infraestrutura em nuvem.

A plataforma transforma dados ambientais e parâmetros da instalação em informações úteis para acompanhar o potencial de geração fotovoltaica e a economia estimada. O sistema diferencia dados **reais, estimados e simulados**.

## Conheça a plataforma

![Tela de geração com histórico e potencial fotovoltaico](docs/images/geracao.webp)

*Geração e perfil horário. Captura do ambiente de demonstração, de dezembro de 2026; os dados exibidos não constituem medições físicas.*

![Tela de clima e previsão de sete dias](docs/images/clima-previsao.webp)

*Condições meteorológicas, perfil horário e previsão de sete dias. Captura ilustrativa da versão 4.0.*

| Módulo | Funcionalidades |
|---|---|
| Painel energético | Potencial solar, estimativas, indicadores e monitoramento |
| Geração | Histórico por origem, potência e energia com cobertura informada |
| Painéis e Dispositivos | Equipamentos, alertas e registro autenticado de manutenções |
| Clima e Previsão | Condições atuais, busca de cidades e previsão de sete dias |
| Economia | Projeções financeiras e calculadora de retorno do investimento |
| Relatórios | Consulta de registros e exportações CSV e PDF |
| Minha instalação | Equipamentos, orientação, localização e informações financeiras |

A plataforma também oferece uma apresentação interativa com painel solar 3D, cenários de simulação por aba, modos claro e escuro e a assistente virtual de suporte Eva.

## Arquitetura do sistema

![Diagrama visual da arquitetura da plataforma](docs/images/arquitetura.webp)

```mermaid
flowchart LR
    A[Open-Meteo] --> C[Backend: Node.js + Express]
    B[ESP32: integração física futura] -.-> C
    C <--> D[(PostgreSQL / Neon)]
    C <-->|API REST e Socket.IO| E[Painel energético / Vercel]
```

O backend hospedado no Render centraliza a validação, o agendamento meteorológico, os cálculos de energia, as autorizações e a persistência. A API e os eventos Socket.IO disponibilizam os dados ao frontend.

## Inteligência solar

O modelo utiliza médias horárias de irradiância do Open-Meteo, potência nominal instalada e fator de desempenho. Quando a orientação do painel é conhecida, utiliza irradiância no plano inclinado; caso contrário, emprega a irradiância horizontal como aproximação.

**Potência média estimada (W)** = potência nominal (W) × irradiância (W/m²) / 1.000 × fator de desempenho.

**Energia estimada (kWh)** = potência média (W) × duração (h) / 1.000.

As estimativas são projeções do modelo, não medições físicas. Intervalos inválidos são tratados como lacunas, sem serem convertidos em zero; os totais que exigem cobertura completa permanecem indisponíveis quando faltam dados.

### Atualizações meteorológicas

| Informação | Frequência programada |
|---|---|
| Clima atual | A cada 15 minutos |
| Previsão de sete dias e potencial solar | 00h, 06h, 12h e 18h |
| Histórico estimado | Diariamente, com recuperação controlada de lacunas |
| Telemetria | Em tempo real, quando disponível |

Os horários oficiais seguem o fuso da instalação. A navegação oficial e seus botões de atualização consultam o PostgreSQL. Uma mudança administrativa de localização ou geometria reaproveita o cache regional e, quando necessário, antecipa a atualização dos dados afetados. Consultas públicas reaproveitam dados compatíveis, têm orçamento de rede próprio e são executadas sob demanda.

O sistema persiste os agendamentos, deduplica chamadas, respeita o `Retry-After` do fornecedor e identifica dados antigos quando uma atualização falha. Nos planos gratuitos, a suspensão da infraestrutura pode atrasar a execução; após a retomada, apenas as janelas pendentes mais recentes são processadas.

Fonte meteorológica: [Open-Meteo](https://open-meteo.com/), com uso não comercial. Consulte o [modelo de inteligência solar](docs/inteligencia-solar.md) para detalhes de premissas, cobertura e limitações.

## Simulação de cenários

| Cenário | Comportamento |
|---|---|
| Céu limpo | Curva em sino na janela solar da previsão, com pico próximo da potência nominal × desempenho |
| Dia nublado | 25% a 45% da curva de céu limpo, com oscilação lenta e quedas abruptas |
| Falha no painel | Geração normal até cerca das 11h e queda abrupta para cerca de 10%, com alerta simulado |

No Painel energético, **Simular dia** funciona sem senha. A prévia usa a potência da instalação personalizada ou, na ausência dela, a potência oficial recebida da API. **Encerrar simulação** volta ao monitoramento recebido do servidor e mantém a personalização. A prévia não grava nada no servidor e não faz consultas extras além das previsões já carregadas pela tela. Ela gera no navegador uma série somente da sessão, com amostras a cada cinco minutos de 00:00 até o horário escolhido, calculada a partir da previsão horária já carregada. A série preenche Monitoramento, Histórico de potência, Energia, Previsto × medido, Alertas, Painéis e Relatórios, sempre identificada como **Simulada**. A mesma configuração, o mesmo cenário e o mesmo horário reproduzem a mesma série após navegação e F5. A sessão guarda apenas o cenário e o horário, nunca as amostras.

Escolha o cenário e um horário antes de iniciar. A janela oferece atalhos às 09h, 12h e 15h. À noite, a geração simulada pode ser zero. O dashboard mostra o cenário e a hora enquanto a simulação está ativa.

Em **Minha instalação**, use **Aplicar configuração temporária** para explorar equipamento, localização e premissas financeiras sem senha. A potência total é calculada a partir da quantidade de placas e da potência nominal por placa. A configuração fica na sessão da aba e acompanha a navegação e o F5. **Restaurar configuração oficial** remove a instalação personalizada e encerra a simulação temporária.

A instalação e o cenário com horário ficam em `sessionStorage`. Ao fechar a aba e entrar em uma nova sessão independente, o EcoFlow carrega a instalação da API sem cenário temporário. Reabrir uma aba fechada ou restaurar a sessão do navegador pode recuperar a sessão anterior. Duplicar a aba ou abrir uma página com acesso à aba de origem também pode copiar o estado inicial. Depois da cópia, as abas são independentes. Para descartar explicitamente os dois estados, use **Restaurar configuração oficial** em **Minha instalação**.

Em **Painéis e dispositivos**, o destino **Demonstração** permite registrar, editar e excluir até 50 manutenções na aba. A lista temporária é independente da instalação e da simulação. Selecione **Instalação oficial** para consultar os registros do servidor. A gravação, edição e exclusão oficiais exigem a chave administrativa.

A sessão personalizada atualiza as estimativas energéticas e financeiras e identifica a ausência de histórico próprio. Medições do ESP32, histórico, alertas, manutenções e simulações globais continuam vinculados à instalação oficial. O acesso administrativo exige a chave existente e permite confirmar **Salvar instalação oficial** durante cinco minutos. A seção **Simulação global · acesso restrito** exige a senha exclusiva para iniciar, alterar ou encerrar a geração compartilhada de amostras `simulated`.

## Tecnologias

| Camada | Tecnologias |
|---|---|
| Frontend | HTML5, CSS3, JavaScript |
| Backend | Node.js, Express |
| Comunicação | API REST, Socket.IO |
| Banco de dados | PostgreSQL 17, pg, migrations SQL |
| Visualização | Chart.js |
| Meteorologia | Open-Meteo |
| Relatórios | jsPDF |
| Infraestrutura | Docker, Docker Compose, Vercel, Render e Neon |
| Testes | Node.js Test Runner, Playwright |
| Versionamento | Git, GitHub |
| IoT | ESP32 — integração física futura |

## Segurança e qualidade de software

- Credenciais independentes para dispositivos, manutenção e simulação, mantidas fora do código.
- Validação de entradas no backend e limitação de tentativas de autenticação da simulação global.
- Cache regional persistente, deduplicação, agendamento centralizado e recuperação de dados após reinício.
- Logs de diagnóstico sem exposição de valores sensíveis.
- Migrations versionadas e permissões específicas no PostgreSQL.
- **192 testes automatizados aprovados** na validação local, incluindo integração com PostgreSQL 17 isolado.
- Validação com Playwright das sete telas de gestão e da apresentação em desktop e celular.

A disponibilidade da fonte meteorológica depende de seus limites e da infraestrutura utilizada; o sistema preserva os últimos dados válidos e sinaliza atrasos.

## Estrutura do projeto

```text
ecoflow-manager/
├── backend/
│   ├── src/          # Rotas, serviços, validação e repositórios
│   ├── migrations/   # Schema PostgreSQL versionado
│   ├── scripts/      # Comandos de manutenção e migrations
│   ├── test/         # Testes automatizados
│   └── server.js
├── frontend/        # Dashboard, apresentação e telas de gestão
├── firmware/        # Código preparado para ESP32
├── docs/            # Documentação e imagens
├── compose.yaml
├── render.yaml
├── vercel.json
└── README.md
```

## Executando localmente

Requisitos: Node.js 22 ou superior, Git, Docker com Compose e Live Server (ou servidor HTTP estático equivalente).

```bash
git clone https://github.com/Guilhermefvelloso/ecoflow-manager.git
cd ecoflow-manager
```

Prepare os arquivos `.env` locais a partir dos exemplos, conforme o [guia de desenvolvimento](docs/local-development.md). Nunca versione credenciais reais. Configure uma conexão local com PostgreSQL e as chaves independentes de dispositivo e administração; para simulação global, configure também `SIMULATION_PASSWORD`.

```bash
docker compose up -d postgres
docker compose ps
```

Depois que o PostgreSQL estiver saudável:

```bash
cd backend
npm ci
npm run db:migrate
npm start
```

Abra `frontend/index.html` usando o Live Server, com a origem autorizada na configuração local. A API local utiliza a porta 3001 por padrão.

### Testes

Em `backend`:

```bash
npm test
```

Para executar também a integração com SQL real, configure `TEST_DATABASE_URL` para um banco local dedicado terminado em `_test`, conforme o [guia de desenvolvimento](docs/local-development.md#testes). Não utilize o banco de produção.

## Documentação técnica

- [Desenvolvimento local](docs/local-development.md)
- [Modelo de dados](docs/data-model.md)
- [Inteligência solar](docs/inteligencia-solar.md)
- [Publicação e operação em produção](docs/production.md)
- [API e integração](docs/api.md)

## Estado atual e próximos passos

A aplicação web está publicada na Vercel, com backend no Render e persistência PostgreSQL no Neon. O firmware e a interface de recepção de telemetria estão preparados para o ESP32, mas a montagem, a calibração e a validação física ainda são etapas futuras. Na ausência de hardware, a plataforma mantém explícita a indisponibilidade de medições reais.

## Desenvolvimento

Projeto desenvolvido pela equipe **EcoTech Solutions**, como parte das atividades de extensão universitária em Engenharia de Software — Práticas Extensionistas V.

**EcoFlow Manager 4.0 — Tecnologia, sustentabilidade e inteligência energética.**
