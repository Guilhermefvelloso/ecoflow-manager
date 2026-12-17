# Inteligência solar

No Painel energético, **Potencial fotovoltaico** acompanha a instalação mesmo sem equipamentos conectados. A potência no cartão de telemetria continua vinculada ao dispositivo e à origem selecionada. Clima e Previsão apresenta o perfil horário, as três horas de maior potência do dia e a previsão dos próximos sete dias. Uma cidade pesquisada usa a potência e as perdas da instalação para uma projeção temporária naquela localização.

## Modelo e cobertura

O cliente usa as médias horárias de irradiância do Open-Meteo. Cada timestamp UTC marca o **fim da hora**. A irradiância global já incorpora o efeito das nuvens. Com inclinação e azimute cadastrados, o cliente solicita `global_tilted_irradiance`; com orientação desconhecida, usa `shortwave_radiation` no plano horizontal como aproximação. O azimute segue a convenção do provedor (0° sul, ±180° norte). [Documentação das variáveis meteorológicas](https://open-meteo.com/en/docs)

- **Potência média em W** = potência nominal em W × irradiância em W/m² ÷ 1.000 W/m² × fator de desempenho. O valor inicial de 0,85 representa uma hipótese de 15% de perdas globais. A versão 1 usa resposta linear à irradiância.
- **Energia em kWh** = potência média em W × duração em horas ÷ 1.000. A energia diária segue a data civil da instalação, inclusive em dias com mudança de fuso. O mês exibido é o último mês civil encerrado.
- **Economia projetada em reais** = energia estimada × tarifa cadastrada por kWh. Representa o cenário em que toda essa energia compensa consumo à tarifa informada.
- O provedor também oferece irradiância direta normal, temperatura do ar e duração de insolação. A irradiância direta exigiria transposição e componentes difusa/refletida. A temperatura do módulo exigiria parâmetros térmicos dos equipamentos. O modelo usa a irradiância global e um único fator de perdas. Cobertura de nuvens e temperatura do ar continuam disponíveis na meteorologia.
- Uma hora ausente deixa o total do período indisponível. Irradiância zero é válida. Os intervalos passados do provedor são estimativas meteorológicas históricas e os futuros são previsões. O horário da consulta identifica a versão obtida.

## Consulta e persistência

`GET /api/estimativas` expõe origem `estimated`, fuso, premissas, tarifa, emissão, indicador de desatualização, hora atual, intervalos de hoje e dias previstos. A propriedade `hours[].endAt` delimita o fim da hora e `hours[].energyKWh` contém sua energia. `days[0]` corresponde a hoje e os demais índices aos sete dias seguintes. `monthlyKWh` exige cobertura integral do mês anterior.

A tabela `solar_estimates` preserva os intervalos históricos e as previsões legadas. A migration 006 acrescenta `weather_regions`, que guarda o clima, a previsão e o lote horário de irradiância por chave de compatibilidade e mantém o estado do agendador. A estimativa do dia e a previsão de sete dias são renovadas às 00h, 06h, 12h e 18h no fuso da instalação. O clima tem ciclo próprio de 15 minutos. A observação vem do provedor, a obtenção registra a resposta bem-sucedida e a próxima janela vem do agendador.

O histórico estimado é atualizado diariamente. Amostras negativas, ausentes ou inválidas geram lacunas, recuperadas em faixas limitadas que preservam os intervalos já válidos. A API expõe `meteorologia` e `historico_meteorologia` nas estimativas e `meteorologia` e `previsao_meteorologia` em `/api/dados`. O formato de objeto ou `null` de `/api/clima` e o array de `/api/previsao` foram preservados. Esses endpoints expõem a próxima janela e, quando houver, a próxima tentativa nos headers `X-Weather-Next-At` e `X-Weather-Retry-At`.

Em **Minha instalação**, potência, desempenho, tarifa, investimento e nome reaproveitam a base disponível. Após uma gravação administrativa, uma mudança de coordenadas solicita clima, previsão e irradiância conforme a ausência de dados compatíveis. Uma mudança só de orientação ou inclinação afeta apenas a irradiância. Clima e datas da previsão usam coordenadas e fuso. A irradiância usa coordenadas, inclinação e azimute, que também determinam a variável de radiação. A busca de cidade no formulário usa apenas geocodificação.

### Instalação personalizada

O frontend guarda os parâmetros em `sessionStorage` da aba. Navegação e F5 recuperam a sessão. Uma sessão independente parte dos parâmetros oficiais da API. Navegadores podem restaurar estado ao reabrir abas. **Restaurar configuração oficial** remove a personalização e a simulação temporária. **Encerrar simulação** mantém os parâmetros personalizados.

O endpoint público lê cache compatível e usa o mesmo modelo solar da instalação oficial. Registros técnicos próprios para visitantes têm chaves regionais separadas na tabela `weather_regions`. Eles guardam dados meteorológicos, horários e leases, com a retenção regional já existente. Potência, desempenho, tarifa e investimento são aplicados no cálculo de cada resposta. O endpoint não cria instalações, slots oficiais, histórico energético ou telemetria. A atualização pública é sob demanda. Enquanto a página está aberta, a validade vence na interface sem gerar consulta externa automática.

A projeção de 30 dias para a calculadora financeira extrapola a média de sete dias completos da previsão solar vigente. Quando a cobertura é insuficiente, a calculadora aceita geração mensal estimada manualmente. Os gráficos e relatórios continuam identificando medições oficiais, estimativas da sessão e cenários simulados. A sessão personalizada não usa a geração histórica oficial para preencher seus resultados.

O salvamento administrativo inicia a atualização extraordinária no backend ativo assim que a configuração é persistida e a fila permite. O cache regional reaproveita de imediato clima com até 15 minutos (observação com menos de 30 minutos), previsão com até seis horas e sete datas futuras, e irradiância com até seis horas. Os lotes extraordinários que precisam de rede têm intervalo mínimo de **15 segundos** por instalação, contado desde a última reserva, inclusive após reinício. Se houver espera por frequência, concorrência ou bloqueio, o ciclo de recuperação de cinco segundos volta a conferir a disponibilidade. A configuração mais recente orienta cada nova consulta. Resultados de uma consulta em andamento ficam associados à própria chave regional e nunca substituem o cache de outra chave. Uma aquisição exclusiva de dois minutos por região e categoria permite recuperar uma tentativa interrompida. O agendador considera a janela mais recente e aproveita o lote extraordinário quando a próxima janela está a até cinco minutos, exceto a previsão que cruza a data civil.

Chaves inativas de clima, previsão e irradiância são removidas após 48 horas, na próxima limpeza horária com o processo ativo. O último lote ativo continua disponível com indicação de idade. O histórico de energia tem armazenamento separado. Somente a instalação ativa recebe consultas recorrentes.

`monthlyKWh` agrega amostras históricas com cobertura integral e as potências estimadas gravadas originalmente. `historyAssumptions` identifica as premissas e as coordenadas. O Painel energético identifica a configuração anterior quando essas premissas divergem das atuais. Lacunas anteriores à última mudança de modelo ficam sem preenchimento pelos parâmetros novos. A calculadora usa `monthlyProjectionKWh`, uma projeção separada com a configuração atual e a irradiância compatível do mês anterior. Sem cobertura, a calculadora aceita geração mensal manual.

## Consumo e diagnóstico

| Categoria | Variáveis | Período por requisição | HTTP por dia típico |
| --- | ---: | --- | ---: |
| Clima | 6 | Condições atuais e uma hora de UV | 96 |
| Previsão | 5 | Oito dias civis, com sete exibidos | 4 |
| Irradiância prevista | 1 | Um dia passado e nove previstos em UTC | 4 |
| Recuperação do histórico | 1 | Dia anterior e, se houver lacunas, um lote adicional de até sete dias de intervalos (até oito datas UTC) | 0–2 |

A rotina manteve **104–106 requisições HTTP por dia de 24 horas**, com aproximadamente 105 em operação contínua, antes e depois da mudança. Uma nova região sem cache acrescenta até três requisições por lote, e uma alteração de geometria acrescenta até uma. As buscas manuais são contadas à parte. Uma busca completa de cidade pode consultar geocodificação, clima com previsão e irradiância temporária. A busca de previsão combinada pede 11 variáveis e tem estimativa de 1,1 unidade. As consultas agendadas estão abaixo de dez variáveis e de duas semanas, portanto equivalem normalmente a uma unidade cada. Agregar clima e previsão economizaria poucas requisições, exigiria preservar a hora de UV e mudaria o peso da consulta combinada. Mantivemos o ciclo independente do clima. [Critérios de contabilização do Open-Meteo](https://open-meteo.com/en/pricing)

O Open-Meteo publica limites de 600 chamadas por minuto, 5.000 por hora e 10.000 por dia para o acesso aberto. O HTTP 429 indica aplicação de limite. O volume agendado do EcoFlow, isoladamente, não explica o incidente anterior. O Render documenta que os intervalos IP de saída são compartilhados por região, mas faltam os contadores e critérios efetivos do provedor para associar o 429 ao IP compartilhado, a buscas extras ou a outras aplicações. O Render gratuito pode suspender após 15 minutos de inatividade de entrada. Ao voltar, o backend retoma apenas as janelas vigentes e recupera o bloqueio gravado. [Open-Meteo](https://open-meteo.com/en/pricing) · [IPs de saída do Render](https://render.com/docs/outbound-ip-addresses) · [Instâncias gratuitas do Render](https://render.com/docs/free)

Cada host tem uma fila com até quatro tarefas e deduplicação pela consulta efetiva. Rede, timeout e erros 5xx elegíveis têm uma retentativa imediata com pequeno atraso aleatório. HTTP 429 respeita `Retry-After` em segundos ou data HTTP, com 60 segundos de fallback. O bloqueio persistido vale para todo o tráfego EcoFlow daquele host. Falhas de execução também adiam a janela com atraso progressivo de 30 segundos a 15 minutos. O público lê o cache ao navegar, recarregar ou usar a atualização da instalação ativa. A pesquisa manual de outra cidade tem fluxo próprio.

O evento `open_meteo` registra horário, motivo, operação, host e caminho, número de variáveis, período, status, duração, número da tentativa, `Retry-After` interpretado e estimativa de unidades das respostas HTTP 2xx. URLs completas, coordenadas, termos e corpos ficam fora dos logs. A migration 006 agrega por minuto os HTTP iniciados e as decisões de cache, deduplicação e bloqueio. Os agregados têm retenção de sete dias, com limpeza quando há atividade. A estimativa de unidades não representa a cota oficial e exclui respostas recusadas ou sem status conhecido. O resumo autenticado consulta as últimas 24 horas com resolução de um minuto.

Os relatórios oferecem arquivos específicos para medições reais e arquivos de previsão diária (CSV e PDF). A calculadora financeira inicia com o investimento e a tarifa cadastrados e a energia estimada do mês anterior completo. Esses campos são editáveis. Uma lacuna no mês deixa a geração para preenchimento manual. A tabela de medições recebe telemetria; as estimativas meteorológicas ficam vinculadas à instalação. Os eventos Socket.IO identificam a origem das amostras. Consultas de outras cidades ficam fora da série persistida da instalação.

## Energia medida e simulação

A integração usa a média das potências em cada par de leituras consecutivas (regra dos trapézios) e a duração efetiva em segundos. A janela aceita pares com até cinco minutos de intervalo, recorta na meia-noite ou início do mês da instalação e informa a duração coberta. Entre dispositivos, o dashboard usa o medidor selecionado. Leituras isoladas, períodos descobertos e dispositivos de origens distintas ficam fora da integral. Os totais medidos correspondem apenas à cobertura informada.

**Simular dia** gera a série no navegador com o módulo puro `frontend/simulation-series.js` (`buildSimulatedDay`), sem endpoint novo, sem gravação e sem nova consulta ao Open-Meteo. As entradas são a data local, o fuso, a potência nominal, a quantidade e a potência das placas, o desempenho, o cenário, o horário escolhido, as coordenadas e a previsão horária já carregada: a da sessão personalizada ou a de `/api/estimativas` para a instalação oficial. O gerador é determinístico. Um PRNG (FNV-1a + mulberry32) recebe a semente formada pela data, pelas coordenadas e pelo cenário. As oscilações são funções do minuto do dia, então horários posteriores estendem a mesma série sem alterar as amostras anteriores.

- **Amostras:** a cada cinco minutos de 00:00 até o horário escolhido, que é sempre a última amostra. Cada uma traz instante, potência, tensão, corrente, temperatura e potência por placa, com origem `simulated`.
- **Janela solar:** vai do início da primeira hora com potência prevista positiva ao fim da última. Sem previsão horária, usa 06h–18h.
- **Céu limpo:** curva em sino com pico próximo da potência nominal × desempenho e variação lenta de ±2%.
- **Nublado:** 25% a 45% da curva de céu limpo, com oscilação lenta e quedas abruptas sorteadas.
- **Falha:** geração normal até um instante entre 10h30 e 11h30, seguida de ≈10%. Gera o alerta local "Falha simulada: queda abrupta de geração às HH:MM", que não é persistido. Se o horário escolhido for anterior, a queda é antecipada para 30 minutos antes dele, desde que fique dentro da janela solar.
- **Elétrica:** a potência é limitada à potência nominal, como um inversor. A tensão varia lentamente em 220 V ± 1,5% e a corrente é P/V.
- **Temperatura do painel:** temperatura do ar mais um acréscimo proporcional à potência. A temperatura do ar vem da previsão diária do dia (mínima às 03h, máxima às 15h). Sem ela, a instalação personalizada usa a temperatura do clima atual já carregado na sessão, constante ao longo do dia, desde que a leitura não esteja atrasada e fique entre −60 °C e 60 °C. Sem nenhuma das duas, ou na simulação da instalação oficial, é 25 °C. O gerador informa a origem em `summary.temperatureSource` (`forecast`, `current` ou `default`). A temperatura do ar não altera a potência, e a série de potência continua idêntica após navegação e F5, mas a coluna de temperatura pode mudar quando o clima atual é atualizado.
- **Placas:** cada placa tem uma variação fixa de ±3%, e a soma por placa é exatamente a potência total. Acima de 200 placas, a série omite o detalhamento por placa.
- **Fora da janela:** a potência zero é uma leitura válida.

A energia da série usa a mesma integração por trapézios das medições, com pares de até cinco minutos. O comparativo **Previsto × medido** mostra a energia prevista até o horário escolhido ao lado da energia simulada até o mesmo horário. A economia simulada é a energia de hoje × a tarifa da sessão. Os relatórios exibem e exportam até as 100 amostras mais recentes, identificadas como `simulated`.

A aba guarda apenas o cenário e o horário. A série é recalculada ao navegar ou recarregar e reaparece idêntica. Eventos de telemetria oficial não recalculam a série, e uma resposta anterior não substitui a seleção mais recente. Sem simulação ativa, a sessão personalizada não exibe a telemetria nem o histórico da instalação oficial: informa que não há dispositivo físico. O mapa de calor não recebe a série.

Na **simulação global autorizada**, o histórico simulado mantém o instante real em que a amostra de teste foi criada. Encerrar interrompe a geração periódica, encerra o alerta de falha simulada e volta ao monitoramento físico. O histórico continua consultável pela origem simulada. Clientes da API ainda podem enviar o cenário `reset` para voltar ao cenário padrão dentro da simulação.

O serviço público gratuito do Open-Meteo destina-se a uso não comercial. As telas e arquivos de previsão identificam o provedor. [Condições do Open-Meteo](https://open-meteo.com/en/terms)
