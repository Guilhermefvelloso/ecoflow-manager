# Plano de redesign do EcoFlow Manager

Status: proposta para uma etapa futura. Este documento não implementa o redesign nem altera as quatro páginas existentes. A persistência da etapa 2 é uma base para a interface; recursos visuais dependentes de novos contratos devem ser implementados somente quando esses dados existirem.

## 1. Objetivo e direção visual

O produto deve permitir identificar rapidamente quanto a instalação está gerando, se os dados são recentes e quais problemas exigem ação. O diferencial de portfólio será a combinação de uma interface coerente com dados verificáveis, estados de falha bem resolvidos e documentação das decisões.

As referências fornecidas orientam a composição, sem reproduzir marcas, textos, fotografias, componentes ou métricas de outros produtos:

| Referência | Elementos aproveitados | Adaptação para EcoFlow |
| --- | --- | --- |
| Ekova, tema escuro | Hierarquia com números grandes, cards escuros arredondados, bordas discretas, composição assimétrica e espaço entre grupos. | Usar título e resumo operacional compactos. Substituir o acento amarelo-lima por esmeralda; reservar âmbar para atenção e estimativas. A foto de painéis, plantas decorativas e o grande hero de boas-vindas não ocuparão o espaço de monitoramento. |
| EcoSync, tema claro | Sidebar branca agrupada, item ativo verde suave, título com descrição curta, KPIs alinhados, gráficos amplos e cards de apoio. | Levar o mesmo shell de navegação aos dois temas. Usar um KPI de destaque com moderação e cards de dados com densidade adequada. Busca global, avatar e área de conta só entram quando houver funcionalidade correspondente. |

O EcoFlow preservará sua identidade solar, a assistente Eva e as quatro áreas atuais. A nova composição não incluirá bateria, consumo residencial, compra/venda de energia ou autonomia, pois o sistema não mede essas grandezas. Uma leitura agregada de ESP32 não será apresentada como medição individual de seis painéis.

## 2. Sistema visual e tokens

Os valores abaixo são decisões de design propostas. A implementação futura deve centralizá-los em propriedades CSS compartilhadas; cores não devem ser espalhadas entre HTML, estilos inline e opções de gráficos.

| Token semântico | Tema escuro | Tema claro | Aplicação |
| --- | --- | --- | --- |
| `background` | `#0B111B` | `#F8FAFC` | Fundo da aplicação. |
| `surface` | `#151F2E` | `#FFFFFF` | Cards, sidebar, menus e diálogos. |
| `text-primary` | `#F8FAFC` | `#0B111B` | Títulos, valores e texto principal. |
| `text-secondary` | `#94A3B8` | `#475569` | Metadados, unidades e descrições. |
| `brand` | `#10B981` | `#10B981` | Identidade e preenchimentos, com texto escuro. |
| `brand-highlight` | `#34D399` | `#047857` | Links, ícones significativos, traços de gráfico e foco. |
| `attention` | `#F59E0B` | `#92400E` sobre `#FFFBEB` | Atenção e badges de estimativa. |
| `control-boundary` | `#64748B` | `#64748B` | Limites necessários de campos e controles. |
| `divider` | `#283548` | `#E2E8F0` | Separação decorativa; não substitui o limite de um controle. |
| `danger` | `#F87171` | `#B91C1C` | Erros, sempre acompanhados de ícone e texto. |

O tema inicia conforme a preferência do sistema, respeita escolha explícita posterior e persiste apenas a preferência visual. A troca atualiza também gráficos e menus, preserva filtros e não dispara novas consultas. O primeiro carregamento deve evitar um flash do tema oposto.

### Contraste calculado

Os resultados abaixo foram calculados sobre pares de cores opacas pela luminância relativa sRGB: converter cada canal para linear, aplicar os pesos `0,2126 / 0,7152 / 0,0722` e usar `(L maior + 0,05) / (L menor + 0,05)`. Os valores exibidos estão arredondados para duas casas; a aprovação deve considerar o valor completo. A meta é pelo menos 4,5:1 para texto normal, 3:1 para texto grande e 3:1 para informação visual necessária de controles/gráficos. Referências: [contraste de texto, W3C](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) e [contraste não textual, W3C](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html).

| Primeiro plano / fundo | Razão | Decisão |
| --- | ---: | --- |
| `#F8FAFC` / `#0B111B` | 18,08:1 | Texto principal escuro. |
| `#F8FAFC` / `#151F2E` | 15,84:1 | Texto em cards escuros. |
| `#94A3B8` / `#151F2E` | 6,46:1 | Texto secundário escuro. |
| `#10B981` / `#151F2E` | 6,53:1 | Destaque de dados no escuro. |
| `#34D399` / `#151F2E` | 8,62:1 | Link/foco no escuro. |
| `#F59E0B` / `#151F2E` | 7,72:1 | Atenção no escuro. |
| `#0B111B` / `#10B981` | 7,46:1 | Texto de botão verde sólido. |
| `#F8FAFC` / `#10B981` | 2,42:1 | Rejeitado para texto de botão. |
| `#0B111B` / `#F8FAFC` | 18,08:1 | Texto principal claro. |
| `#475569` / `#FFFFFF` | 7,58:1 | Texto secundário claro. |
| `#047857` / `#FFFFFF` | 5,48:1 | Link, foco e traço significativo no claro. |
| `#10B981` / `#FFFFFF` | 2,54:1 | Não usar sozinho para texto ou traço essencial no claro. |
| `#92400E` / `#FFFBEB` | 6,84:1 | Aviso no claro. |
| `#64748B` / `#151F2E` | 3,48:1 | Limite de controle escuro. |
| `#64748B` / `#FFFFFF` | 4,76:1 | Limite de controle claro. |

Gradientes, transparências, hover, disabled, séries adicionais e fundos de erro precisam de medição na implementação. Essa tabela valida pares propostos, não certifica uma interface ainda não construída. Verde claro sobre branco ficará restrito a preenchimentos decorativos que não carreguem informação exclusiva.

### Tipografia, espaçamento e ícones

- Corpo e controles: Inter; títulos: Manrope. Usar somente pesos necessários, com fallback `system-ui`, arquivos locais quando incorporados e as licenças correspondentes. Avaliar usar apenas Inter se a segunda família não trouxer ganho visual mensurável.
- Corpo: 16px/1,5; descrições: 14px/1,5; títulos de página: 24px no móvel e 32px no desktop; valores de KPI: 28–36px. Números usam algarismos tabulares. Unidades permanecem junto ao valor, sem depender de tooltip.
- Escala de espaço: 4, 8, 12, 16, 24, 32 e 48px. Raio de controle: 8px; card: 16px; diálogo: 20px. Sombras suaves no claro; bordas e diferença de superfície no escuro.
- Lucide será o conjunto de ícones: `Sun`, `Zap`, `ChartNoAxesCombined`, `PanelsTopLeft`, `CloudSun`, `TriangleAlert`, `Wrench`, `MessageCircle`, `Menu`, `ChevronLeft`, `Download`, `Moon` e `Settings2`, conforme os nomes disponíveis no pacote adotado. Importar apenas os ícones usados e fixar sua versão.
- Ícones decorativos ficam ocultos à tecnologia assistiva; ações recebem nome no botão e navegação conserva texto visível quando expandida. Ícone não substitui legenda ou estado. Seguir a [orientação oficial de acessibilidade do Lucide](https://lucide.dev/how-to/accessibility).

## 3. Navegação e estrutura compartilhada

O shell terá sidebar recolhível, cabeçalho de página e uma área principal com largura máxima de aproximadamente 1.600px. Sidebar expandida: 240px; recolhida: 72px. O conteúdo usa grid de 12 colunas no desktop e não muda a ordem semântica entre os tamanhos.

| Grupo | Item | Destino e objetivo |
| --- | --- | --- |
| Monitoramento | Painel energético | `index.html`: operação atual, origem/frescor e alertas. |
| Monitoramento | Painéis e dispositivos | `paineis.html`: ativos medidos e manutenção. |
| Análise | Clima e previsão | `previsao.html`: previsão, localidade consultada e hipóteses. |
| Análise | Relatórios | `relatorios.html`: histórico, exportação e projeção financeira. |
| Ajuda | Falar com Eva | Abrir o chat sem sair da página. |

O item ativo combina fundo, marcador lateral e `aria-current="page"`. A sidebar recolhida terá nomes acessíveis e tooltips disponíveis por foco e ponteiro. O botão de recolhimento expõe seu estado. A preferência de recolhimento será persistida somente para desktop.

O cabeçalho mostra título, instalação atual, origem selecionada e horário da última leitura. Tema e ações da página ficam à direita. A modelagem com múltiplas instalações não justifica um seletor com instalações fictícias; ele só será exibido quando a API entregar opções permitidas. Sem autenticação de contas, não haverá avatar ou menu de perfil decorativo.

No móvel, a sidebar vira drawer: abre por botão, recebe foco, restringe foco enquanto modal, fecha por Escape ou ação explícita, restaura o foco ao botão e impede interação com o conteúdo ao fundo. O conteúdo não pode ser coberto permanentemente pelo cabeçalho ou pelo chat.

## 4. Componentes e estados reutilizáveis

| Componente | Conteúdo e comportamento previsto |
| --- | --- |
| `MetricCard` | Título, valor/unidade, origem, atualização e comparação somente quando houver períodos comparáveis. `0` é valor; ausência é `—` com explicação. |
| `DataSourceBadge` | “Real”, “Simulado” ou “Estimado”, com ícone/texto e tratamento visual independente da severidade. |
| `ConnectionStatus` | Separar conexão ao servidor, disponibilidade do dispositivo e frescor da medição. Conexão ativa não implica sensor online. |
| `ChartCard` | Título, unidade, período, fonte, legenda operável, resumo textual, acesso à tabela e estados sem dados/erro. |
| `PeriodFilter` | Período explícito e timezone da instalação. Seleção preservada durante atualizações ao vivo. |
| `AlertList` | Severidade, dispositivo quando conhecido, mensagem, origem, horário e estado. Erro crítico tem precedência sobre aviso. |
| `DeviceCard` | Identificação do ativo, última leitura e status. Dados individuais só aparecem para dispositivos realmente monitorados. |
| `DataTable` | Cabeçalho semântico, ordenação declarada, paginação e leitura equivalente no móvel. |
| `FormField` | Label associado, unidade, ajuda, validação local e mensagem de erro vinculada ao campo. |
| `EmptyState` | Explicar ausência e próxima ação possível, sem substituir por números aleatórios. |
| `InlineError` | Mensagem curta, contexto preservado e “Tentar novamente” quando aplicável. |
| `Toast` | Confirmações não críticas, sem exigir leitura em poucos segundos para concluir uma tarefa. |
| `Dialog` | Título acessível, botão fechar, Escape quando seguro, foco inicial/restaurado, rolagem interna em telas baixas. |

Toda área de dados terá os estados: carregando, sucesso, vazio, erro, dados antigos e sem conexão. Durante recarga, manter o último resultado com indicação de atualização; se a consulta falhar, explicitar que o dado exibido é anterior. Skeletons reservam espaço, mas não exibem números fictícios.

## 5. Plano por página

### Painel energético

1. Título “Painel energético” com nome/localidade da instalação, origem e última medição. Banner de demonstração quando a origem for simulada.
2. Quatro KPIs prioritários: potência instantânea, energia do dia, energia do período e situação dos dispositivos. Energia só aparece quando agregada a partir de medições válidas; informar lacunas de cobertura. Economia e CO₂ ficam em seção secundária com suas premissas.
3. Gráfico de geração ocupando oito colunas; resumo de status/alertas em quatro. Potência em W/kW e energia em kWh não dividem o mesmo eixo sem identificação explícita.
4. Resumo de ativos monitorados e clima da instalação. Cliques levam às telas detalhadas, preservando instalação/origem/período quando aplicável.
5. O indicador atual de “eficiência” deve ser revisado: potência dividida pela potência nominal é rotulada como “Potência relativa à nominal”. Uma métrica de eficiência física só será exibida quando seus insumos e fórmula estiverem definidos.

Aceite: a pessoa distingue sensor indisponível de potência zero; um painel em erro nunca resulta em “Todos OK”; qualquer número é rastreável a uma leitura, agregação ou estimativa identificada.

### Painéis e dispositivos

1. Resumo com total monitorado e contagens por estado, incluindo críticos, indisponíveis e sem leitura.
2. Lista/grid de dispositivos com filtros simples e conteúdo vindo do cadastro persistido. A lista não assume seis sensores físicos por existir um mock de seis painéis.
3. Detalhe de dispositivo em painel ou diálogo com última leitura, tendência calculada e gráfico histórico; tendências ausentes permanecem indisponíveis.
4. Substituir a pizza de eficiências por barras comparáveis, com referência explícita e unidade. Valores de eficiência de dispositivos distintos não representam partes de um todo.
5. Manutenções persistidas: listar, adicionar data/descrição/dispositivo e confirmar gravação. Informar quando uma manutenção é da instalação inteira. Planejar importação explícita dos dados antigos do navegador, caso necessário; não inventar históricos iniciais.

Aceite: atualização de uma leitura altera card, status, contadores e gráfico de forma coerente; registro de manutenção permanece após recarregar e não aparece em outra instalação.

### Clima e previsão

1. Separar “Clima da instalação” de “Consultar outra cidade”. A consulta de uma cidade não altera instalação, telemetria nem previsão dos demais visitantes.
2. Campo de busca com label, lista de sugestões acessível, setas/Enter/Escape, carregamento e nenhum resultado. Preservar coordenadas/identificador da escolha para cidades homônimas.
3. Condições atuais com origem meteorológica e horário observado/atualizado, distinto da hora de abertura da página.
4. Previsão diária por data ISO: usar “Hoje” somente quando a data coincidir no fuso relevante. No móvel, uma lista vertical ou uma faixa rolável identificada mantém todos os dias acessíveis.
5. Gráfico previsto de geração com premissas visíveis. Fator simplificado de nebulosidade será chamado de aproximação; não será apresentado como modelo calibrado.
6. Heatmap de histórico da instalação usa observações persistidas da origem selecionada. Consultar clima de outra cidade não faz esse histórico pertencer à cidade consultada.

Aceite: trocar de cidade repetidamente não duplica gráficos nem mostra respostas antigas; perda da API meteorológica apresenta erro local e preserva as medições solares disponíveis.

### Relatórios e retorno

1. Cabeçalho com instalação, origem, intervalo e timezone; KPIs calculados sobre esse mesmo recorte.
2. Energia e economia acumuladas com tabela equivalente e exportações CSV/PDF usando exatamente o filtro ativo. Incluir período, origem, unidades, premissas e data de geração do arquivo.
3. Comparação observado × previsto somente para períodos compatíveis e com legenda clara. Sem previsão disponível, não desenhar uma linha arbitrária.
4. Calculadora financeira separada do resultado realizado, intitulada “Projeção”. Explicitar investimento, tarifa, geração estimada, horizonte e hipóteses; o percentual recuperado realizado vem do acumulado existente.
5. Geração zero é aceita como zero e informa ausência de payback no cenário; entradas negativas/inválidas geram mensagem. Não substituir silenciosamente zero pelos valores de exemplo.
6. Indicadores ambientais só aparecem com fator, unidade, período e referência documentados. Equivalências lúdicas ficam secundárias e são estimativas.

Aceite: os totais da tela, tabela, CSV e PDF concordam para o mesmo filtro; nenhum relatório real contém arrays demonstrativos; não há projeção apresentada como economia já realizada.

### Eva, diálogos e alertas

O chat terá botão de 48px com nome acessível, sem cobrir ações primárias. No desktop, painel com largura aproximada de 360px e altura limitada ao viewport; no móvel, drawer que respeita teclado virtual e áreas seguras. O histórico mantém mensagens legíveis, botões de opção com quebra de linha e foco previsível. As mensagens são renderizadas como texto seguro; marcar palavras em negrito não autoriza inserir HTML arbitrário.

A Eva continua sendo uma triagem por opções, identificada como tal. Antes de abrir o WhatsApp, mostrar resumo e destino para revisão. Fechar, reiniciar e reabrir não deixa timers de mensagens antigas continuarem o fluxo anterior. Novas mensagens podem ser anunciadas de forma moderada, sem reler todo o histórico.

Diálogos previstos: detalhe do dispositivo, nova manutenção, exportação com opções e confirmação de reinício do chat. Simulação administrativa permanece separada da navegação comum e não poderá exigir uma chave embutida no bundle ou guardada em armazenamento persistente do navegador. Novas ações privilegiadas dependem do fluxo de autorização definido no backend.

Alertas críticos usam mensagem persistente no contexto; toast não substitui o aviso. Som fica desativado por padrão e depende de preferência explícita. Mudanças de severidade são anunciadas; cada amostra recebida não gera uma nova interrupção.

## 6. Semântica de dados e gráficos

| Origem de dado | Rótulo de interface | Representação proposta | Regra |
| --- | --- | --- | --- |
| `real` | Real / Medido | Traço contínuo, marcador circular, verde acessível para o tema. | Somente dados de um dispositivo real ou agregações identificadas dessas leituras. |
| `simulated` | Simulado | Traço com padrão diferente e marcador quadrado; badge “Demonstração”. | Recorte separado por origem; não aumenta totais reais nem preenche lacunas reais. |
| `estimated` | Estimado | Traço tracejado, marcador triangular e legenda com método. | Hipóteses e intervalo visíveis. Comparação com real exige período e unidade compatíveis. |

As linhas serão distinguíveis por padrão/marcador e texto, além de cor. O conjunto final de cores de séries precisa passar contraste nos dois temas; a paleta base não autoriza amarelo claro ou verde claro ilegível sobre branco.

Não interpolar silenciosamente períodos sem leitura. Usar descontinuidades, cobertura temporal e “sem dados”; zero deve representar uma medição zero. Não distribuir aleatoriamente uma leitura agregada entre painéis. Uma mudança para demonstração nunca altera retroativamente o histórico real.

Cada gráfico terá unidade no eixo, datas coerentes com a instalação, legenda operável e tabela alternativa. Atualizar a instância existente do gráfico; destruir apenas ao sair do componente. Atualizações ao vivo preservam foco, seleção e filtros. Debounce, cancelamento de buscas antigas e uma única política de retry evitam duplicação de chamadas.

## 7. Responsividade e acessibilidade

| Largura de referência | Shell | Conteúdo |
| --- | --- | --- |
| 360px | Drawer fechado por padrão; cabeçalho em linhas quando necessário. | Margens 16px, uma coluna, KPIs legíveis sem truncar unidades; formulários/diálogos cabem no viewport. |
| 768px | Drawer ou rail recolhido, conforme o espaço real do conteúdo. | Margens 24px, dois KPIs por linha; gráficos em linha própria e detalhes abaixo. |
| 1024px | Rail de 72px como padrão; expansão deve preservar área útil. | Até quatro KPIs quando couberem; grid de gráficos passa a duas regiões apenas sem reduzir legibilidade. |
| 1440px | Sidebar de 240px com recolhimento manual. | Margens 32px, quatro KPIs, composição 8/4 colunas e limite de largura do conteúdo. |

Esses pontos são alvos de verificação, não layouts fixos por dispositivo. Testar também larguras intermediárias, 320px, orientação paisagem, zoom de 200% e reflow de conteúdo. A página não terá rolagem horizontal global; tabela ou gráfico que realmente exigir rolagem terá região identificada e alternativa textual.

O projeto adotará alvos de toque de 44×44px ou maiores; o mínimo AA de WCAG 2.2 é 24×24px com exceções, portanto 44px é uma escolha de usabilidade mais confortável, não uma descrição incorreta do critério mínimo. Fonte: [tamanho de alvo, W3C](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).

Haverá link “Pular para o conteúdo”, landmarks semânticos, hierarquia de títulos, foco visível, labels de formulário, mensagens de erro associadas e navegação completa por teclado. Estado não dependerá somente de cor. Dados ao vivo não serão todos colocados em uma região `aria-live`; anunciar apenas mudanças úteis, como indisponibilidade e confirmação de uma ação.

Transições usuais ficam entre 120 e 180ms, usando opacidade/transformação quando necessário. `prefers-reduced-motion` desativa contagem animada, brilho de skeleton, transições deslizantes e animação dos gráficos. Não haverá animação decorativa contínua.

## 8. Sequência de implementação futura

Cada sprint é uma entrega revisável; a duração será ajustada à disponibilidade e aos contratos entregues. O planejamento não autoriza implementação antecipada do redesign.

| Sprint | Entrega | Dependências | Critério de aceite |
| --- | --- | --- | --- |
| 1 — fundamentos | Inventário das quatro páginas/estados, tokens, tipografia, ícones e wireframes claro/escuro. | Revisão deste plano e confirmação da semântica de métricas. | Matrizes de estados, contraste e componentes completas; nenhum dado necessário sem origem definida. |
| 2 — shell | Sidebar, cabeçalho, tema, grids, botões, campos, badges, estados vazios e diálogos. | Tokens aprovados. | Navegação/tema equivalentes nos dois temas e nos quatro tamanhos; teclado e foco funcionam. |
| 3 — operação | Painel energético e painéis/dispositivos; atualização consistente e formulários de manutenção. | Leituras/cadastros persistidos, origem e contrato de frescor. | Sensor parado, falha crítica, zero, instalação vazia e recarga testados; manutenção persiste e respeita escopo. |
| 4 — análise | Clima, busca de cidade, relatórios, tabelas, exportações e calculadora. | Agregações, intervalos, metadados e hipóteses de projeção definidos. | Mudança de cidade não afeta outros usuários; relatórios reproduzíveis; gráficos/exports não usam mocks como real. |
| 5 — suporte e acabamento | Eva, preferências de alertas, estados de erro, responsividade final e revisão visual. | Shell e fluxos de página estáveis. | Chat reinicia sem mensagens residuais; não cobre ações; sem armadilhas de foco ou erros de console. |
| 6 — verificação e portfólio | Ensaios completos, documentação de decisões, capturas da interface e roteiro de demonstração. | Todos os fluxos anteriores completos. | Evidências de testes, acesso por teclado, ambos os temas e dados reais/demo separados; limitações registradas. |

A implementação deve começar pela extração de módulos de estado/cliente API/componentes compartilhados, preservando rotas existentes. O redesign não depende de uma reescrita obrigatória em React. A escolha de framework, caso proposta, terá justificativa própria de manutenção e testes.

## 9. Verificação de aceite final

- Percorrer dashboard → dispositivo → manutenção → relatório e validar que instalação, origem e período permanecem coerentes.
- Exercitar carregamento lento, erro HTTP, Socket.IO desconectado, sensor sem novas amostras, banco sem medições e resposta meteorológica indisponível. A interface deve distinguir essas situações.
- Comparar resultados da tela/exportação com registros conhecidos, incluindo zero, lacuna, dia incompleto e mudança de período. Não preencher dados ausentes com aleatoriedade.
- Inspecionar os dois temas em 360, 768, 1024 e 1440px, além de zoom/reflow; confirmar teclado, leitor de tela, contraste e movimento reduzido. Ferramenta automatizada complementa inspeção manual.
- Verificar que atualizações não criam instâncias duplicadas de gráficos, listeners ou retries; medir tempo de carregamento, tamanho de recursos e estabilidade visual no ambiente definido para os testes, registrando a configuração e os resultados reais.
- Manter um roteiro público de demonstração claramente identificado como simulado, capaz de mostrar falhas, recuperação e persistência. Resultados medidos no projeto substituem qualquer promessa genérica de desempenho.

Decisões ainda necessárias antes dos componentes dependentes: fórmula e cobertura mínima da integração de energia, fator ambiental, modelo de previsão, política de dado antigo, fluxo de autorização da futura interface administrativa e existência de fotos próprias/licenciadas para material de apresentação. Nenhuma delas bloqueia a definição do shell ou dos tokens.
