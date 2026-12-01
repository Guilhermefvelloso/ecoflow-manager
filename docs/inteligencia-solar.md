# Inteligência solar

Na Visão Geral, **Potencial fotovoltaico** acompanha a instalação mesmo sem equipamentos conectados. A potência no cartão de telemetria continua vinculada ao dispositivo e à origem selecionada. Clima e Previsão apresenta o perfil horário, as três horas de maior potência do dia e a previsão dos próximos sete dias. Uma cidade pesquisada usa a potência e as perdas da instalação para uma projeção temporária naquela localização.

## Modelo e cobertura

O cliente usa as médias horárias de irradiância do Open-Meteo. Cada timestamp UTC marca o **fim da hora**. A irradiância global já incorpora o efeito das nuvens. Com inclinação e azimute cadastrados, o cliente solicita `global_tilted_irradiance`; com orientação desconhecida, usa `shortwave_radiation` no plano horizontal como aproximação. O azimute segue a convenção do provedor (0° sul, ±180° norte). [Documentação das variáveis meteorológicas](https://open-meteo.com/en/docs)

- **Potência média em W** = potência nominal em W × irradiância em W/m² ÷ 1.000 W/m² × fator de desempenho. O valor inicial de 0,85 representa uma hipótese de 15% de perdas globais. A versão 1 usa resposta linear à irradiância.
- **Energia em kWh** = potência média em W × duração em horas ÷ 1.000. A energia diária segue a data civil da instalação, inclusive em dias com mudança de fuso. O mês exibido é o último mês civil encerrado.
- **Economia projetada em reais** = energia estimada × tarifa cadastrada por kWh. Representa o cenário em que toda essa energia compensa consumo à tarifa informada.
- O provedor também oferece irradiância direta normal, temperatura do ar e duração de insolação. A irradiância direta exigiria transposição e componentes difusa/refletida. A temperatura do módulo exigiria parâmetros térmicos dos equipamentos. O modelo usa a irradiância global e um único fator de perdas. Cobertura de nuvens e temperatura do ar continuam disponíveis na meteorologia.
- Uma hora ausente deixa o total do período indisponível. Irradiância zero é válida. Os intervalos passados do provedor são estimativas meteorológicas históricas e os futuros são previsões. O horário da consulta identifica a versão obtida.

## Consulta e persistência

`GET /api/estimativas` expõe origem `estimated`, fuso, premissas, tarifa, emissão, indicador de desatualização, hora atual, intervalos de hoje e dias previstos. A propriedade `hours[].endAt` delimita o fim da hora e `hours[].energyKWh` contém sua energia. `days[0]` corresponde a hoje e os demais índices aos sete dias seguintes. `monthlyKWh` exige cobertura integral do mês anterior. O perfil da instalação usa o Forecast API com 62 dias anteriores e nove dias de previsão UTC para cobrir os limites locais.

A migration `002_solar_estimates.sql` adiciona `tilt_deg`, `azimuth_deg` e `performance_ratio` à instalação. A tabela `solar_estimates` identifica a instalação, fim do intervalo e tipo histórico/previsão. Gravações concorrentes conservam a emissão mais recente para a mesma chave. A consulta compartilha chamadas simultâneas e reutiliza a emissão persistida por até uma hora, inclusive ao reiniciar. Após falha do provedor, usa a última emissão com premissas compatíveis e tenta novamente após um minuto. Falhas de persistência geram erro.

Os relatórios oferecem arquivos específicos para medições reais e arquivos de previsão diária (CSV e PDF). A calculadora financeira inicia com o investimento e a tarifa cadastrados e a energia estimada do mês anterior completo. Esses campos são editáveis. Uma lacuna no mês deixa a geração para preenchimento manual. A tabela de medições recebe telemetria; as estimativas meteorológicas ficam vinculadas à instalação. Os eventos Socket.IO identificam a origem das amostras. Consultas de outras cidades ficam fora da série persistida da instalação.

## Energia medida e simulação

A integração usa a média das potências em cada par de leituras consecutivas (regra dos trapézios) e a duração efetiva em segundos. A janela aceita pares com até cinco minutos de intervalo, recorta na meia-noite ou início do mês da instalação e informa a duração coberta. Entre dispositivos, o dashboard usa o medidor selecionado. Leituras isoladas, períodos descobertos e dispositivos de origens distintas ficam fora da integral. Os totais medidos correspondem apenas à cobertura informada.

O horário manual de um cenário altera a curva de demonstração. O histórico simulado mantém o instante real em que a amostra de teste foi criada. Encerrar interrompe a geração periódica, encerra o alerta de falha simulada e volta ao monitoramento físico. O histórico continua consultável pela origem simulada. Clientes da API ainda podem enviar o cenário `reset` para voltar ao cenário padrão dentro da simulação.

O serviço público gratuito do Open-Meteo destina-se a uso não comercial. As telas e arquivos de previsão identificam o provedor. [Condições do Open-Meteo](https://open-meteo.com/en/terms)
