# Desenvolvimento local — etapa 2

O PostgreSQL é a persistência da execução normal. O adaptador em memória é reservado aos testes e não é fallback quando o banco falha. O Docker Compose mantém o volume `ecoflow_postgres_data`; não use `down -v` para encerrar um ambiente cujos dados deseja preservar.

## Preparação

Requisitos: Node.js 22 ou superior e, para os containers, Docker com Compose. Na raiz do projeto:

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
```

Se os arquivos locais já existem, edite-os e mantenha os valores atuais. Gere uma senha para o PostgreSQL e duas chaves independentes para dispositivo e administração, executando três vezes:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Preencha `POSTGRES_PASSWORD` no `.env` da raiz e `DEVICE_API_KEY`/`ADMIN_API_KEY` em `backend/.env`. O profile `app` monta uma URL de conexão; use letras, números, `_` e `-` nos valores `POSTGRES_USER`, `POSTGRES_DB` e `POSTGRES_PASSWORD`. A senha hexadecimal gerada atende a essa regra. Não publique os arquivos locais nem a URL preenchida.

A prévia do visitante funciona sem senha. Para testar a simulação global localmente, defina `SIMULATION_PASSWORD` em `backend/.env` e reinicie o backend. Use uma frase exclusiva de 12 a 128 caracteres ASCII imprimíveis, sem espaços nas extremidades. Coloque o valor entre aspas no arquivo se ele contiver espaços ou `#`. Com a variável vazia e `DEFAULT_SOURCE=real`, as rotas de simulação global retornam `503`. O modo inicial simulado requer a senha configurada.

Em `backend/.env`, configure `DATABASE_URL` com o mesmo usuário, senha, banco e porta definidos na raiz, usando o host `127.0.0.1`. O arquivo de exemplo mostra o formato, sem uma senha utilizável. Mantenha `DATABASE_SSL=false` apenas para esse banco local.

## Banco e API no host

Na raiz:

```powershell
docker compose up -d postgres
docker compose ps
cd backend
npm ci
npm run db:migrate
npm start
```

Espere o PostgreSQL aparecer como `healthy` antes da migration. Ela deve terminar com sucesso antes de iniciar a API. O comando de migration aceita apenas loopback e recusa `NODE_ENV=production`; não executa migrations automaticamente ao iniciar o servidor. A migration já aplicada não é repetida e seu checksum é verificado.

`backend/server.js` agora conecta as rotas de `src/routes/api.js` ao serviço `src/services/monitoring.js` e ao repositório PostgreSQL. Antes de abrir a porta HTTP, executa o bootstrap idempotente de metadados; nenhuma medição é semeada. Erro de configuração, banco ou schema encerra a inicialização com código 1 e mensagem genérica, sem imprimir credenciais. `SIGINT`/`SIGTERM` encerram Socket.IO, tarefas e pool.

`GET /api/health` retorna 200 somente após inicialização e consulta bem-sucedida da instalação; a indisponibilidade do banco retorna 503. `DEFAULT_SOURCE=real` mantém o dashboard aguardando medições. Para experimentar cenários sem gravação, use **Simular dia**. A seção de simulação global protegida por senha e a opção `DEFAULT_SOURCE=simulated` produzem amostras persistentes de origem `simulated`.

O frontend continua sendo servido pelo Live Server na porta 5500. Ele usa a API local na porta 3001. A configuração `ALLOWED_ORIGINS` precisa corresponder à origem exata do navegador.

## API opcional em container

Depois de aplicar a migration pelo host, encerre a API do host se ela estiver ocupando a porta 3001. Na raiz:

```powershell
docker compose --profile app up -d --build
docker compose --profile app ps
Invoke-RestMethod http://127.0.0.1:3001/api/health
```

O profile `app` usa as chaves de `backend/.env`, substitui `DATABASE_URL` pelo endereço interno `postgres:5432` e aguarda a saúde do banco. A API executa como usuário `node`, sem privilégios de root, com filesystem somente leitura e healthcheck HTTP. PostgreSQL e API ficam publicados somente em `127.0.0.1`. O container não executa migrations; novas migrations exigem repetir o comando pelo host antes de atualizar a API.

Não execute `npm run db:migrate` dentro do container: a guarda local rejeita o host `postgres` e o ambiente de execução da API é `production`. Isso evita criar uma exceção que também permitisse migrations remotas.

`POSTGRES_PORT` altera apenas a porta do banco no host. `API_PORT` altera apenas a porta pública local da API; ao escolher outra, configure também `window.ECOFLOW_BACKEND` no frontend. As portas internas continuam 5432 e 3001.

Para encerrar mantendo dados:

```powershell
docker compose --profile app stop
```

Alterar `POSTGRES_PASSWORD` no `.env` não troca a senha de um usuário já criado no volume. Preserve as credenciais existentes ou realize uma rotação explícita no PostgreSQL e atualize as duas configurações de conexão; não apague o volume para tentar corrigir autenticação.

## Testes

Em `backend`, execute `npm test`. A suíte padrão usa adaptadores isolados e informa explicitamente quando a integração PostgreSQL foi ignorada.

Para a integração real, crie um banco dedicado local cujo nome termine em `_test` — por exemplo, `ecoflow_test` — e exporte sua URL como `TEST_DATABASE_URL` no terminal antes de executar `npm test`. A suíte não carrega essa variável automaticamente de `backend/.env`. Não reutilize `ecoflow_dev` nem um banco remoto. Os testes criam e removem somente um schema aleatório dentro desse banco de teste.

Os testes em memória não comprovam execução de SQL, constraints do PostgreSQL, persistência após reabertura de conexão ou funcionamento do container. Registre esses resultados separadamente; sem Docker/PostgreSQL disponíveis, build, healthcheck e integração real permanecem pendentes.

A suíte inclui o contrato legado do ESP32, as novas rotas HTTP, eventos Socket.IO por WebSocket, falhas de persistência, inicialização/encerramento e um processo real do entrypoint contra uma conexão TCP sem protocolo PostgreSQL. Esse último teste confirma falha segura, não conexão com banco real. O teste opcional com `TEST_DATABASE_URL` também percorre HTTP → PostgreSQL → reinício → consulta de medições e manutenções, dentro do schema isolado.

A preparação para produção foi validada com PostgreSQL 17 em um container descartável, com armazenamento temporário separado do volume de desenvolvimento. A configuração do profile `app` pode ser verificada sem iniciar serviços com `docker compose --profile app config --quiet`. Para a publicação, use a conexão e o comando próprios do Neon. [Guia de produção](production.md)

### Validação do visitante

Com o PostgreSQL local de teste acima, o pacote `playwright` disponível ao Node e o Chrome instalado, execute `node backend/test/browser/visitor-simulation.cjs` na raiz. O teste inicia API e servidor estático em portas aleatórias de loopback, cria um schema isolado e usa respostas meteorológicas de teste. As capturas de Canoas e Recife ficam em `output/visitor-simulation/`. A suíte Node continua independente do Playwright.

Teste o encerramento abrindo uma aba nova após fechar a anterior. Reabrir a última aba fechada, duplicar uma aba ou restaurar a janela do navegador pode recuperar o conteúdo de `sessionStorage`. O sistema não limpa dados em `pagehide` ou `beforeunload`, pois esses eventos também ocorrem durante F5 e navegação. A restauração explícita em **Minha instalação** descarta cenário e personalização. A manutenção de demonstração tem lista própria por aba. O acesso administrativo usa somente memória da página.
