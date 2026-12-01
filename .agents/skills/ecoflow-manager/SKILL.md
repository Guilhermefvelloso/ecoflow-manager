---
name: ecoflow-manager
description: Orienta mudanças no EcoFlow Manager 4.0, incluindo API de monitoramento solar, telemetria ESP32, persistência PostgreSQL com Docker Compose e interface web. Use ao desenvolver, diagnosticar ou revisar este repositório.
---

# EcoFlow Manager 4.0

## Contexto e prioridades

O EcoFlow Manager monitora geração solar e dispositivos IoT. O frontend usa HTML, CSS e JavaScript puro, com Chart.js e um cliente HTTP compartilhado. O backend usa Node.js 22 ou superior, Express, Socket.IO para atualizações em tempo real e Open-Meteo para clima. O firmware ESP32 envia telemetria HTTP autenticada e mantém a configuração do dispositivo fora do Git.

- Leia o [README](../../../README.md) para conhecer os fluxos existentes. Quando houver divergência, rastreie o ponto de entrada `backend/server.js` e seus imports antes de concluir que uma rota, serviço ou repositório está ativo.
- Priorize concluir a **Etapa 2**, que integra a arquitetura modular em `backend/src/`, as migrations e os repositórios PostgreSQL via `pg` ao servidor. Consulte o [modelo de dados](../../../docs/data-model.md) e o [guia local](../../../docs/local-development.md). O Compose define PostgreSQL 17 com volume persistente e o serviço opcional da API no perfil `app`. Execute migrations locais pelo host, conforme o guia, quando a tarefa incluir essa verificação.
- Depois da Etapa 2, trate a nova identidade visual como uma etapa própria, quando solicitada. A presença de código, configuração ou um plano não comprova que o fluxo está conectado, testado ou concluído.

## Desenvolvimento e contratos

- Inspecione o estado da branch e preserve o trabalho em andamento. Mantenha as funcionalidades e convenções do projeto, inclusive os fluxos públicos e o contrato do dispositivo. Reaproveite módulos, preserve a separação entre rotas, serviços, repositórios, configuração e validação e evite duplicação. Não substitua fluxos existentes por exemplos simplificados.
- Para mudanças de contrato, rastreie de ponta a ponta `firmware/ecoflow_esp32.ino`, a API HTTP, o evento Socket.IO `atualizacao` e seus consumidores em `frontend/`. Preserve a compatibilidade ou documente uma migração autorizada. Verifique campos, unidades, origem, timestamps e o comportamento em falhas.
- Separe medições `real`, `simulated` e `estimated` nas consultas, eventos, gráficos e exportações. Identifique a origem, preserve zero como valor medido e represente ausência de dados explicitamente. Uma leitura agregada do ESP32 não representa medições individuais dos painéis. Não use o repositório em memória como fallback de uma falha do PostgreSQL.

## Identidade visual planejada

Use o [plano de redesign](../../../docs/redesign-plan.md) como referência para **Dark Premium + Eco Premium**. A direção prevê verde esmeralda como destaque, dashboard com gráficos e indicadores, navegação organizada e interface responsiva e acessível. Use Lucide Icons quando adequado, com nomes acessíveis para ações e sem depender apenas de cor ou ícone para comunicar estado. Preserve o frontend atual até que o trabalho visual seja solicitado. Use `frontend-app-builder` nas tarefas de design e implementação de interface às quais a Skill se aplica.

## Qualidade e segurança

- Valide entradas antes de alterar estado, gravar ou emitir eventos. Use consultas parametrizadas e trate falhas com respostas adequadas. Preserve a separação entre credenciais de dispositivo e administrativas e os controles de origem e TLS. Redija erros e logs sem chaves, hashes, URLs com credenciais ou detalhes internos sensíveis. Use `security-best-practices` nas revisões de segurança.
- Quando a tarefa incluir verificação funcional, escolha os testes existentes em `backend/test/` pertinentes à mudança e use `playwright` para fluxos em navegador. Diferencie testes em memória, em navegador, com PostgreSQL local e em hardware. Relate os resultados executados, os testes ignorados e o que continua sem evidência.

## Limites de autorização

- Não faça commit, push ou deploy sem autorização explícita do usuário. Instale novas dependências somente quando necessárias e autorizadas.
- Em tarefas limitadas à criação, atualização ou validação desta Skill, altere somente seus arquivos. Não modifique o código-fonte ou a configuração da aplicação, não avance a Etapa 2 e não implemente o redesign nesse escopo.
