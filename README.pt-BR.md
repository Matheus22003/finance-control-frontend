# Finance Control · Web

[English](README.md) · [Português (Brasil)](README.pt-BR.md)

[![CI](https://github.com/Matheus22003/finance-control-frontend/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Matheus22003/finance-control-frontend/actions/workflows/ci.yml)

**Finanças pessoais e despesas compartilhadas em uma interface Angular pensada primeiro para desktop.**

Acompanhe receitas e despesas, planeje orçamentos e metas e gerencie dívidas compartilhadas e confirmações de pagamento. Este repositório contém a interface web; o [BFF do Finance Control](https://github.com/Matheus22003/finance-control-bff) define sua fronteira pública de API.

[Abrir a demonstração web](https://finance-control-frontend-gamma.vercel.app/) · [Arquitetura e contratos](https://github.com/Matheus22003/finance-control-docs) · [Workflow de CI](.github/workflows/ci.yml)

A interface da aplicação usa português brasileiro. A demonstração depende do BFF hospedado e de seus serviços; uma página acessível não comprova que os fluxos autenticados ou provedores externos estejam disponíveis. Contas de desenvolvimento local não são credenciais públicas da demonstração.

## Capturas de tela

Capturas desktop (`1280×800`) do build de produção Angular executando a interface web em português com respostas de API simuladas, dados estritamente fictícios de demonstração e sem informações pessoais ou de produção.

<p>
  <img src="docs/screenshots/login.png" alt="Tela de login com formulário de credenciais vazio" width="48%" />
  <img src="docs/screenshots/dashboard.png" alt="Visão geral com saldo do mês, receitas, despesas e totais de dívidas compartilhadas" width="48%" />
</p>
<p>
  <img src="docs/screenshots/finance.png" alt="Página de Finanças com metas financeiras, projeção de caixa de seis meses e resumo mensal" width="48%" />
  <img src="docs/screenshots/debts.png" alt="Página de Dívidas com dívidas compartilhadas, ações restritas ao criador e sugestões de liquidação simplificada" width="48%" />
</p>

## O que explorar

| Área                     | Jornadas implementadas na web                                                                                                                            | Fonte                                                                                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Planejamento financeiro  | Receitas, despesas, categorias, orçamentos mensais, recorrências, metas e aportes, projeções de caixa e conversão Receita/Despesa durante a edição       | [Finanças](src/app/features/finance/finance.page.ts)                                                                                                  |
| Despesas compartilhadas  | Dívidas e cotas por participante, registro e confirmação/rejeição de pagamentos, histórico e sugestões e transferências de liquidação simplificada       | [Dívidas](src/app/features/debts/debts.page.ts)                                                                                                       |
| Pessoas e grupos         | Diretório de pessoas, pedidos de amizade, amizades e grupos                                                                                              | [Social](src/app/features/social/social.page.ts), [Pessoas](src/app/features/people/people.page.ts)                                                   |
| Visão geral e relatórios | Dashboard, relatórios por período, exportação CSV e análises/perguntas à IA sob demanda pelo BFF                                                         | [Dashboard](src/app/features/dashboard/dashboard.page.ts), [Relatórios](src/app/features/reports/reports.page.ts)                                     |
| Identidade e conta       | Cadastro e confirmação de e-mail, recuperação de senha, perfil/avatar, preferências, exportação/exclusão da conta, troca de senha e gestão de sessões    | [Auth](src/app/core/auth/auth.service.ts), [Conta](src/app/features/account/account.page.ts), [Segurança](src/app/features/security/security.page.ts) |
| Notificações             | Caixa de entrada, contador de não lidas, preferências por evento/canal, atualizações SignalR, sincronização e gestão de inscrições Web Push do navegador | [Notificações](src/app/core/notifications/notification-center.service.ts), [Web Push](src/app/core/notifications/web-push-notification.service.ts)    |

Esses links descrevem implementação, sem certificar todos os fluxos na demonstração hospedada. Sugestões de liquidação e confirmações registram estados da aplicação; elas não transferem dinheiro por um provedor de pagamentos. Entrega de IA, e-mail e push depende da configuração do BFF e de suas dependências externas.

## Arquitetura: BFF primeiro

O cliente Angular envia as requisições de API da aplicação exclusivamente para rotas relativas `/api/v1`. Ele não se conecta diretamente ao Finance, ao Debt, aos bancos ou a um provedor de IA.

```mermaid
flowchart LR
  Web[Angular Web] -->|/api/v1| BFF[ASP.NET Core BFF]
  Mobile[Expo Mobile] -->|/api/v1| BFF
  BFF --> Finance[Java / Spring Boot Finance]
  BFF --> Debt[ASP.NET Core Debt]
  BFF --> BffDb[(BFF PostgreSQL)]
  Finance --> FinanceDb[(Finance PostgreSQL)]
  Debt --> DebtDb[(Debt PostgreSQL)]
  BFF --> AI[Provedor de IA configurado]
```

O diagrama mostra fronteiras de responsabilidade entre clientes, serviços e bancos. Em 18/12/2026, a implantação hospedada opera a custo externo zero: o cliente web Angular está publicado na Vercel (`Vercel → zrok → Caddy no ZimaOS → BFF`), Finance e Debt permanecem internos e BFF, Finance e Debt usam três bancos PostgreSQL `17` (`17.12`) locais no ZimaOS (`fc_bff`, `fc_finance`, `fc_debt`). O Neon é preservado intacto apenas como reserva, não como banco ativo. O APK Android interno `1.0.1` (`versionCode 6`) foi validado fisicamente em 18/12/2026; a validação de iOS/APNs e a publicação em loja seguem pendentes ou adiadas. Deploy e operação dos bancos pertencem à [Infraestrutura](https://github.com/Matheus22003/finance-control-infra); contratos e decisões de engenharia ficam em [Docs](https://github.com/Matheus22003/finance-control-docs).

### Decisões e trade-offs

- **Uma fronteira pública de API:** o BFF centraliza identidade e compõe dados dos domínios. A web fica independente dos endereços dos serviços internos, enquanto cada operação continua dependendo do BFF e dos serviços necessários.
- **Estado de sessão em memória e coordenação entre abas:** o [serviço de autenticação](src/app/core/auth/auth.service.ts) mantém o access token em memória e restaura a sessão pelo endpoint de refresh do BFF e seu cookie HttpOnly, com timeout de `10 s` no refresh de inicialização (`REFRESH_TIMEOUT_MS`) combinado ao splash visual sem texto `app-boot-splash` em [index.html](src/index.html) para que rotas públicas ainda carreguem se o refresh travar. O [interceptor](src/app/core/auth/auth.interceptor.ts) adiciona Bearer apenas às chamadas relativas protegidas de `/api/`, e o [interceptor de sessão](src/app/core/auth/auth-session.interceptor.ts) serializa os `POST`s que alteram cookie (`/api/v1/auth/login`, `/api/v1/auth/refresh`, `/api/v1/auth/logout`) entre abas usando Web Locks (`finance-control.auth-cookie`) quando disponível, mantendo o fluxo normal de cookie caso contrário. Ele executa após o `authInterceptor` para que um HTTP `401` libere o lock antes do retry de refresh. Os guards controlam a navegação; a autorização no servidor continua sendo responsabilidade do BFF.
- **Confirmação de e-mail resiliente e ações de dívida restritas ao criador:** a [confirmação de e-mail](src/app/features/auth/confirm-email/confirm-email.page.ts) aplica timeout de `15 s` (`CONFIRM_EMAIL_TIMEOUT_MS`) e separa falhas transitórias (erros não HTTP/timeouts, HTTP `0`, `408`, `429` e `>= 500`) de links inválidos ou expirados, exibindo o botão de nova tentativa sem exigir novo cadastro. Em dívidas compartilhadas, os botões Editar/Excluir em [debts.page.html](src/app/features/debts/debts.page.html) e as ações em [debts.page.ts](src/app/features/debts/debts.page.ts) ficam ocultos e bloqueados quando `createdByCurrentUser` é falso; a autorização definitiva continua no backend.
- **Componentes standalone e rotas lazy:** o [roteamento](src/app/app.routes.ts) separa funcionalidades, enquanto signals do Angular mantêm estado local da interface. É uma escolha de implementação, sem alegação de desempenho medido.
- **Notificações provocam novas leituras:** eventos SignalR e sincronização ajudam a interface a reler os dados canônicos do BFF. Reconexão não garante entrega ininterrupta. Em hosts `.vercel.app`, a [configuração de deploy](src/app/core/config/deployment.config.ts) escolhe Long Polling porque o rewrite externo não suporta upgrade WebSocket. Um domínio próprio não corresponde automaticamente a essa regra.
- **Experiência web dedicada ao desktop:** tokens SCSS, temas claro/escuro/sistema e layouts responsivos coexistem com um cliente mobile nativo separado. Não se presume paridade de funcionalidades ou plataformas.

## Stack e mapa do código

| Camada                    | Versão ou implementação                                                                              |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| Interface e build         | Angular `22.2.6` (`@angular/build` e `@angular/cli` `22.3.2`), componentes standalone, signals, SCSS |
| Linguagem e streams       | TypeScript `6.0.2`, RxJS `7.8.2`                                                                     |
| Notificações              | Cliente SignalR `10.0.0`, service worker Angular `22.2.6`                                            |
| Testes                    | Vitest `4.1.12`, Playwright `1.62.1` com Chromium                                                    |
| Ferramentas de referência | Node.js `26.4.0` na CI/Docker; `npm@11.17.0` declarado no manifesto                                  |
| Servidor do container     | Nginx `1.29.8`; imagens-base fixadas por digest no Dockerfile                                        |

[package.json](package.json) e [package-lock.json](package-lock.json) são as fontes de verdade das dependências. [Dockerfile](Dockerfile) e [CI](.github/workflows/ci.yml) definem seus próprios ambientes de execução.

| Caminho             | Responsabilidade                                                     |
| ------------------- | -------------------------------------------------------------------- |
| `src/app/core/`     | Clientes da API BFF, autenticação, notificações, tema e configuração |
| `src/app/features/` | Jornadas do produto acessíveis por rotas                             |
| `src/app/layout/`   | Estrutura da aplicação e navegação                                   |
| `src/app/shared/`   | Componentes de interface, diretivas e utilitários reutilizáveis      |
| `e2e/`              | Cenários de integração no navegador                                  |
| `scripts/`          | Executor dos E2E isolados                                            |

## Rotas

A tabela segue [app.routes.ts](src/app/app.routes.ts). As rotas autenticadas ficam dentro da estrutura protegida pelo guard; caminhos desconhecidos são redirecionados pela rota padrão.

| Caminho                 | Acesso                 | Finalidade                       |
| ----------------------- | ---------------------- | -------------------------------- |
| `/login`                | Público, guard anônimo | Entrar                           |
| `/register`             | Público, guard anônimo | Criar conta                      |
| `/confirm-email`        | Público                | Confirmar e-mail                 |
| `/confirm-email-change` | Público                | Confirmar novo e-mail            |
| `/forgot-password`      | Público                | Recuperar senha                  |
| `/reset-password`       | Público                | Definir nova senha               |
| `/dashboard`            | Autenticado            | Visão geral e IA                 |
| `/finance`              | Autenticado            | Lançamentos e planos             |
| `/debts`                | Autenticado            | Dívidas compartilhadas           |
| `/reports`              | Autenticado            | Relatórios e CSV                 |
| `/social`               | Autenticado            | Amigos e grupos                  |
| `/people`               | Autenticado            | Diretório de pessoas             |
| `/account`              | Autenticado            | Perfil, prefs, exportar, excluir |
| `/security`             | Autenticado            | Senha e sessões                  |

## Executar localmente

Use as ferramentas Node/npm indicadas acima. O BFF precisa estar disponível para os dados do produto e a autenticação. Para o ambiente completo, instale Docker com Compose v2 e coloque estes cinco repositórios lado a lado:

```text
finance-control-frontend/
finance-control-bff/
finance-control-finance-service/
finance-control-debt-service/
finance-control-infra/
```

Siga a [configuração de Infraestrutura](https://github.com/Matheus22003/finance-control-infra) para referências compatíveis e configuração local. Dentro de `finance-control-infra`, crie `.env` a partir do exemplo caso ainda não exista e inicie a stack:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose config --quiet
docker compose up --build --detach --wait
```

Os endereços padrão do Compose são a [aplicação web](http://localhost:4200), a [saúde do BFF](http://localhost:8080/health) e a [caixa local Mailpit](http://localhost:8025). Contas de exemplo e sua configuração ficam documentadas em Infraestrutura; use-as apenas com dados locais descartáveis.

Para desenvolver Angular com recarga automática, mantenha o BFF disponível em `http://localhost:8080` e execute estes comandos neste repositório em outro terminal:

```powershell
npm ci --ignore-scripts
npm start
```

O servidor de desenvolvimento usa a porta `4200`. Se o frontend do Compose já estiver ocupando essa porta, escolha outra para o servidor de desenvolvimento:

```powershell
npm start -- --port 4201
```

[proxy.conf.json](proxy.conf.json) encaminha `/api` e `/health` ao BFF local e habilita proxy de WebSocket. Não coloque chaves privadas ou credenciais de provedores no bundle Angular; a configuração dos serviços pertence ao backend.

## Testes e CI

Neste repositório, depois de instalar as dependências:

```powershell
npm test
npm run build
npm audit --audit-level=high
```

Para testes no navegador, instale Chromium primeiro. `test:e2e` exige aplicação e backend de teste já em execução, usa `http://localhost:4200` por padrão e pode alterar seus dados. Aponte somente para um ambiente de teste descartável; `E2E_BASE_URL` seleciona outro endereço.

```powershell
npm exec playwright install chromium
npm run test:e2e
```

Para construir e testar uma stack descartável separada:

```powershell
npm run test:e2e:isolated
```

O [executor isolado](scripts/run-e2e-isolated.mjs) exige Docker Compose, os repositórios irmãos acima e `powershell.exe` no Windows ou `pwsh` nos demais sistemas. No Linux, Playwright pode exigir também dependências de sistema do navegador (`npm exec playwright install --with-deps chromium`). O [script PowerShell](scripts/run-e2e-isolated.ps1) usa o projeto Compose fixo `finance-control-e2e`, portas de frontend/BFF/Mailpit `4280`/`8180`/`8125`, modo de teste e IA `Mock`. Ele remove os containers e volumes desse projeto antes e depois da execução. Reserve esse nome aos testes descartáveis e não execute esse runner concorrentemente contra o mesmo projeto. Diagnósticos de falha são gravados em `test-results/`.

A [CI](.github/workflows/ci.yml) executa em pushes e pull requests para `main` e `develop`, inclusive mudanças de documentação:

1. **Frontend:** instalação pelo lockfile, testes unitários, build Angular, validação da configuração Vercel e auditoria npm a partir de severidade alta.
2. **Serviços e E2E isolado:** testes .NET do BFF e Debt, seguidos pela stack Docker/Playwright. Os checkouts de backend e Infraestrutura usam `develop` por padrão; execução manual permite escolher as refs. O build Docker de Finance executa seus testes Maven.
3. **Diagnósticos de falha:** logs do Compose e relatórios/traces/capturas/vídeos do Playwright são retidos por sete dias quando disponíveis.

O workflow define as verificações; sua presença não comprova que um commit específico passou. Consulte os checks do PR daquela revisão. O E2E usa Chromium e [bloqueia service workers](playwright.config.ts) explicitamente, portanto não comprova entrega Web Push. CI com IA `Mock` não valida provedor externo de IA nem entrega real de e-mail.

## Build e deploy

```powershell
npm run build
docker build --tag finance-control-frontend:local .
```

A saída de produção para o navegador fica em `dist/finance-control-frontend/browser`. A imagem a serve na porta `8080`; o [Nginx](nginx.conf) encaminha `/api/` para `http://bff:8080`. Execute pela rede Compose de Infraestrutura para ter conexão funcional com o backend. Um `docker run` isolado sem essa rede não consegue resolver o BFF. O `/health` do Nginx é uma checagem estática do frontend, sem verificar integração com BFF ou bancos.

[vercel.json](vercel.json) define hospedagem Angular estática, rewrite de `/api/*` para o BFF público em `finance-control.shares.zrok.io`, header de requisição para dispensar o intersticial do zrok, headers no-store da API e fallback da SPA. O caminho público configurado é navegador → Vercel → zrok → Caddy no ZimaOS → BFF. O frontend não exige segredos de provedores na Vercel; o BFF entrega a chave VAPID pública a clientes autenticados e mantém a privada.

A integração GitHub/Vercel pode publicar previews ou produção quando branches ou merges a acionam. Confira o ambiente de destino antes de mesclar documentação. Digests exatos das imagens de backend implantadas, procedimentos de backup/restore e verificações operacionais não validadas (como um reboot físico completo do host) ficam em Infraestrutura e nas evidências de release datadas em Docs, não neste README.

## Interface e limites atuais

- A interface inclui preferências de tema e [comportamento de teclado/foco em diálogos](src/app/shared/a11y/dialog-behavior.directive.ts), com [cenários de acessibilidade/layout no navegador](e2e/desktop-accessibility-visual.e2e.spec.ts). São práticas e testes, sem alegação de conformidade WCAG AA completa ou cobertura universal de navegadores.
- O [service worker](src/app/app.config.ts) é habilitado fora do modo de desenvolvimento Angular, com geração de produção configurada em [angular.json](angular.json). `npm start` não o habilita. Web Push exige navegador compatível, contexto seguro, permissão do usuário e BFF configurado; somente o build de produção não comprova entrega. Não há fila implementada de gravações financeiras offline.
- Conversas com IA ficam na memória do dashboard, sem histórico durável de chat. A resposta da IA não garante correção financeira; o provedor local/de teste é `Mock`.
- Um link opcional de apoio fica separado das operações financeiras. Sua [configuração](src/app/core/config/project-support.config.ts) aceita URLs oficiais do Buy Me a Coffee e atualmente mantém o link desativado até ser configurado.

## Explore o ecossistema

| Repositório                                                                | Papel                                                               |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [Frontend](https://github.com/Matheus22003/finance-control-frontend)       | Cliente web desktop Angular, este repositório                       |
| [Mobile](https://github.com/Matheus22003/finance-control-mobile)           | Cliente dedicado React Native / Expo                                |
| [BFF](https://github.com/Matheus22003/finance-control-bff)                 | API pública, identidade, agregação, notificações e integração de IA |
| [Finance](https://github.com/Matheus22003/finance-control-finance-service) | Domínio de finanças pessoais e planejamento                         |
| [Debt](https://github.com/Matheus22003/finance-control-debt-service)       | Domínio social, dívidas compartilhadas, pagamentos e liquidação     |
| [Infraestrutura](https://github.com/Matheus22003/finance-control-infra)    | Compose, redes privadas, deploy e ferramentas operacionais          |
| [Docs](https://github.com/Matheus22003/finance-control-docs)               | Arquitetura, contratos, decisões, operação e registros de release   |

A documentação dos repositórios vinculados pode estar em português. Mantenha as duas versões deste README sincronizadas ao alterar comandos, funcionalidades, links ou limitações.
