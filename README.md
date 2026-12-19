# Finance Control · Web

[English](README.md) · [Português (Brasil)](README.pt-BR.md)

[![CI](https://github.com/Matheus22003/finance-control-frontend/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Matheus22003/finance-control-frontend/actions/workflows/ci.yml)

**Personal finance and shared expenses in one desktop-first Angular workspace.**

Track income and spending, plan budgets and goals, and follow shared debts and payment confirmations. This repository contains the web interface; the [Finance Control BFF](https://github.com/Matheus22003/finance-control-bff) owns its public API boundary.

[Open the web demo](https://finance-control-frontend-gamma.vercel.app/) · [Architecture and contracts](https://github.com/Matheus22003/finance-control-docs) · [CI workflow](.github/workflows/ci.yml)

The application interface currently uses Brazilian Portuguese. The demo depends on the hosted BFF and its services; a reachable page does not establish that authenticated flows or external providers are available. Local development accounts are not public demo credentials.

## Screenshots

Desktop captures (`1280×800`) of the production Angular build running the Portuguese web UI against mocked API responses with strictly fictional demonstration data and no personal or production information.

<p>
  <img src="docs/screenshots/login.png" alt="Login screen with empty credentials form" width="48%" />
  <img src="docs/screenshots/dashboard.png" alt="Dashboard overview showing monthly balance, income, expenses, and shared debt totals" width="48%" />
</p>
<p>
  <img src="docs/screenshots/finance.png" alt="Finance page showing financial goals, six-month cash flow projection, and monthly summary" width="48%" />
  <img src="docs/screenshots/debts.png" alt="Debts page showing shared debts, creator-only actions, and simplified settlement suggestions" width="48%" />
</p>

## What you can explore

| Area                 | Implemented web journeys                                                                                                                                           | Source                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Financial planning   | Income, expenses, categories, monthly budgets, recurring transactions, goals and contributions, cash-flow projections, and income/expense conversion while editing | [Finance](src/app/features/finance/finance.page.ts)                                                                                                    |
| Shared expenses      | Debts and participant shares, payment registration and confirmation/rejection, history, and simplified settlement suggestions and transfers                        | [Debts](src/app/features/debts/debts.page.ts)                                                                                                          |
| People and groups    | People directory, friend requests, friendships, and groups                                                                                                         | [Social](src/app/features/social/social.page.ts), [People](src/app/features/people/people.page.ts)                                                     |
| Overview and reports | Dashboard, period reports, CSV export, and on-demand AI analysis/questions through the BFF                                                                         | [Dashboard](src/app/features/dashboard/dashboard.page.ts), [Reports](src/app/features/reports/reports.page.ts)                                         |
| Identity and account | Registration and email confirmation, password recovery, profile/avatar, preferences, account export/deletion, password changes, and session management             | [Auth](src/app/core/auth/auth.service.ts), [Account](src/app/features/account/account.page.ts), [Security](src/app/features/security/security.page.ts) |
| Notifications        | Inbox, unread count, event/channel preferences, SignalR updates, synchronization, and browser Web Push subscription management                                     | [Notifications](src/app/core/notifications/notification-center.service.ts), [Web Push](src/app/core/notifications/web-push-notification.service.ts)    |

These links describe implementation, not a certification of every flow in the hosted demo. Settlement suggestions and confirmations record application state; they do not transfer money through a payment provider. AI, email, and push delivery depend on BFF configuration and their external dependencies.

## Architecture: BFF first

The Angular client sends application API requests exclusively to relative `/api/v1` routes. It does not connect to Finance, Debt, their databases, or an AI provider directly.

```mermaid
flowchart LR
  Web[Angular Web] -->|/api/v1| BFF[ASP.NET Core BFF]
  Mobile[Expo Mobile] -->|/api/v1| BFF
  BFF --> Finance[Java / Spring Boot Finance]
  BFF --> Debt[ASP.NET Core Debt]
  BFF --> BffDb[(BFF PostgreSQL)]
  Finance --> FinanceDb[(Finance PostgreSQL)]
  Debt --> DebtDb[(Debt PostgreSQL)]
  BFF --> AI[Configured AI provider]
```

The diagram shows responsibility boundaries between clients, services, and databases. As of 2026-12-18, the hosted deployment runs at zero external hosting cost: the Angular web client is published on Vercel (`Vercel → zrok → Caddy on ZimaOS → BFF`), Finance and Debt remain internal, and BFF, Finance, and Debt use three local PostgreSQL `17` (`17.12`) databases on ZimaOS (`fc_bff`, `fc_finance`, `fc_debt`). Neon is preserved intact only as a reserve, not as the active database. The internal Android APK `1.0.1` (`versionCode 6`) was physically validated on 2026-12-18; iOS/APNs validation and store publication remain pending or deferred. Deployment and database operations belong to [Infrastructure](https://github.com/Matheus22003/finance-control-infra); contracts and engineering decisions live in [Docs](https://github.com/Matheus22003/finance-control-docs).

### Decisions and trade-offs

- **One public API boundary:** the BFF centralizes identity and composes domain data. The web stays independent of internal service addresses, while each operation still depends on the BFF and the required downstream services.
- **Session state in memory and cross-tab coordination:** the [auth service](src/app/core/auth/auth.service.ts) keeps the access token in memory and restores the session through the BFF refresh endpoint and its HttpOnly cookie, with a `10 s` bootstrap refresh timeout (`REFRESH_TIMEOUT_MS`) paired with the text-free visual `app-boot-splash` loader in [index.html](src/index.html) so public routes still mount if refresh hangs. The [interceptor](src/app/core/auth/auth.interceptor.ts) adds Bearer authentication only to protected relative `/api/` requests, and the [session interceptor](src/app/core/auth/auth-session.interceptor.ts) serializes cookie-mutating `POST` requests (`/api/v1/auth/login`, `/api/v1/auth/refresh`, `/api/v1/auth/logout`) across tabs using Web Locks (`finance-control.auth-cookie`) when available, falling back to the normal cookie flow otherwise. It runs after `authInterceptor` so an HTTP `401` releases the lock before the refresh retry. Route guards control navigation; server authorization remains the BFF's responsibility.
- **Resilient email confirmation and creator-only debt actions:** [email confirmation](src/app/features/auth/confirm-email/confirm-email.page.ts) applies a `15 s` timeout (`CONFIRM_EMAIL_TIMEOUT_MS`) and separates transient failures (non-HTTP errors/timeouts, HTTP `0`, `408`, `429`, and `>= 500`) from invalid or expired links, offering a retry button without requiring a new signup. On shared debts, edit and delete controls in [debts.page.html](src/app/features/debts/debts.page.html) and handlers in [debts.page.ts](src/app/features/debts/debts.page.ts) are hidden and blocked unless `createdByCurrentUser` is true; backend authorization remains authoritative.
- **Standalone components and lazy routes:** [routing](src/app/app.routes.ts) splits features, while Angular signals hold local interface state. This is an implementation choice, not a measured performance claim.
- **Notifications trigger fresh reads:** SignalR events and synchronization help the interface reload canonical BFF data. Reconnection does not guarantee uninterrupted delivery. On `.vercel.app` hosts, [deployment configuration](src/app/core/config/deployment.config.ts) selects Long Polling because the external rewrite does not support WebSocket upgrades. A custom hostname does not automatically match this rule.
- **A dedicated desktop web experience:** SCSS tokens, light/dark/system themes, and responsive layouts coexist with a separate native mobile client. Feature or platform parity is not assumed.

## Stack and code map

| Layer                | Version or implementation                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| UI and build         | Angular `22.2.6` (`@angular/build` and `@angular/cli` `22.3.2`), standalone components, signals, SCSS |
| Language and streams | TypeScript `6.0.2`, RxJS `7.8.2`                                                                      |
| Notifications        | SignalR client `10.0.0`, Angular service worker `22.2.6`                                              |
| Tests                | Vitest `4.1.12`, Playwright `1.62.1` with Chromium                                                    |
| Reference toolchain  | Node.js `26.4.0` in CI/Docker; `npm@11.17.0` declared in the package manifest                         |
| Container serving    | Nginx `1.29.8`; base images pinned by digest in the Dockerfile                                        |

[package.json](package.json) and [package-lock.json](package-lock.json) are the dependency sources of truth. [Dockerfile](Dockerfile) and [CI](.github/workflows/ci.yml) define their own execution environments.

| Path                | Responsibility                                                           |
| ------------------- | ------------------------------------------------------------------------ |
| `src/app/core/`     | BFF API clients, authentication, notifications, theme, and configuration |
| `src/app/features/` | Routed product journeys                                                  |
| `src/app/layout/`   | Application shell and navigation                                         |
| `src/app/shared/`   | Reusable interface components, directives, and helpers                   |
| `e2e/`              | Browser integration scenarios                                            |
| `scripts/`          | Isolated E2E runner                                                      |

## Routes

The table follows [app.routes.ts](src/app/app.routes.ts). Authenticated routes are children of the guarded application shell; unknown paths redirect through the default route.

| Path                    | Access                  | Purpose                         |
| ----------------------- | ----------------------- | ------------------------------- |
| `/login`                | Public, anonymous guard | Sign in                         |
| `/register`             | Public, anonymous guard | Create account                  |
| `/confirm-email`        | Public                  | Confirm email                   |
| `/confirm-email-change` | Public                  | Confirm new email               |
| `/forgot-password`      | Public                  | Recover password                |
| `/reset-password`       | Public                  | Set new password                |
| `/dashboard`            | Authenticated           | Overview & AI                   |
| `/finance`              | Authenticated           | Entries & planning              |
| `/debts`                | Authenticated           | Shared debts                    |
| `/reports`              | Authenticated           | Reports & CSV                   |
| `/social`               | Authenticated           | Friends & groups                |
| `/people`               | Authenticated           | People directory                |
| `/account`              | Authenticated           | Profile, prefs, export & delete |
| `/security`             | Authenticated           | Password & sessions             |

## Run locally

Use the Node/npm toolchain above. A running BFF is required for product data and authentication. For the complete environment, install Docker with Compose v2 and place these five repositories next to one another:

```text
finance-control-frontend/
finance-control-bff/
finance-control-finance-service/
finance-control-debt-service/
finance-control-infra/
```

Follow the [Infrastructure setup](https://github.com/Matheus22003/finance-control-infra) for compatible references and local configuration. From `finance-control-infra`, create `.env` from its example if it does not exist, then start the stack:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose config --quiet
docker compose up --build --detach --wait
```

The default Compose endpoints are the [web app](http://localhost:4200), [BFF health](http://localhost:8080/health), and [local Mailpit inbox](http://localhost:8025). Local seed accounts and their configuration are documented in Infrastructure; use them only with disposable local data.

For Angular development with live reload, keep the BFF available at `http://localhost:8080` and run these commands from this repository in another terminal:

```powershell
npm ci --ignore-scripts
npm start
```

The dev server uses port `4200`. If the Compose frontend already occupies it, choose another dev-server port:

```powershell
npm start -- --port 4201
```

[proxy.conf.json](proxy.conf.json) forwards `/api` and `/health` to the local BFF and enables WebSocket proxying. Do not place private keys or provider credentials in the Angular bundle; service configuration belongs on the backend.

## Tests and CI

From this repository, after installing dependencies:

```powershell
npm test
npm run build
npm audit --audit-level=high
```

For browser tests, install Chromium first. `test:e2e` expects an already-running application and test backend, defaults to `http://localhost:4200`, and can modify their data. Point it only at a disposable test environment; `E2E_BASE_URL` selects another address.

```powershell
npm exec playwright install chromium
npm run test:e2e
```

To build and test a separate disposable stack instead:

```powershell
npm run test:e2e:isolated
```

The [isolated runner](scripts/run-e2e-isolated.mjs) requires Docker Compose, the sibling repositories above, and `powershell.exe` on Windows or `pwsh` on other systems. On Linux, Playwright may also require browser system dependencies (`npm exec playwright install --with-deps chromium`). The [PowerShell script](scripts/run-e2e-isolated.ps1) uses the fixed Compose project `finance-control-e2e`, frontend/BFF/Mailpit ports `4280`/`8180`/`8125`, testing mode, and AI `Mock`. It removes that project's containers and volumes before and after the run. Reserve that name for disposable tests and do not run this runner concurrently against the same project. Failure diagnostics are written under `test-results/`.

[CI](.github/workflows/ci.yml) runs on pushes and pull requests to `main` and `develop`, including documentation changes:

1. **Frontend:** locked dependency install, unit tests, Angular build, Vercel configuration validation, and npm audit at high severity.
2. **Services and isolated E2E:** BFF and Debt .NET tests followed by the Docker/Playwright stack. Backend and Infrastructure checkouts default to `develop`; manual dispatch can select their refs. The Finance Docker build runs its Maven tests.
3. **Failure diagnostics:** Compose logs and Playwright reports/traces/screenshots/videos are retained for seven days when available.

The workflow defines checks; its presence is not evidence that a particular commit passed. Consult the PR's checks for that revision. E2E uses Chromium and explicitly [blocks service workers](playwright.config.ts), so it does not prove Web Push delivery. CI with AI `Mock` does not validate an external AI provider or live email delivery.

## Build and deployment

```powershell
npm run build
docker build --tag finance-control-frontend:local .
```

The production browser output is `dist/finance-control-frontend/browser`. The image serves it on port `8080`; [Nginx](nginx.conf) forwards `/api/` to `http://bff:8080`. Run it through Infrastructure's Compose network for a working backend connection. A standalone `docker run` without that network cannot resolve the BFF. Nginx's `/health` is a static frontend check, not an integration check of the BFF or databases.

[vercel.json](vercel.json) defines static Angular hosting, an `/api/*` rewrite to the public BFF at `finance-control.shares.zrok.io`, the zrok interstitial bypass request header, API no-store headers, and SPA fallback. The configured public path is browser → Vercel → zrok → Caddy on ZimaOS → BFF. The frontend does not require provider secrets in Vercel; the BFF supplies the public VAPID key to authenticated clients and retains the private key.

GitHub/Vercel integration can publish previews or production deployments when branches or merges trigger it. Review the target environment before merging documentation. Exact deployed backend image digests, backup/restore procedures, and unverified operational checks (such as a full physical host reboot) are tracked in Infrastructure and dated release evidence in Docs, not in this README.

## Interface and current limits

- The interface includes theme preferences and [dialog keyboard/focus behavior](src/app/shared/a11y/dialog-behavior.directive.ts), with [browser accessibility/layout scenarios](e2e/desktop-accessibility-visual.e2e.spec.ts). These are practices and tests, not a claim of complete WCAG AA conformance or universal browser coverage.
- The [service worker](src/app/app.config.ts) is enabled outside Angular development mode, with production generation configured in [angular.json](angular.json). `npm start` does not enable it. Web Push requires a supported browser, a secure context, user permission, and a configured BFF; production build output alone does not prove delivery. No offline financial write queue is implemented.
- AI conversations are held in dashboard memory, not durable chat history. AI output is not a guarantee of financial correctness; the local/test provider is `Mock`.
- An optional support link is separate from financial operations. Its [configuration](src/app/core/config/project-support.config.ts) accepts official Buy Me a Coffee URLs and currently leaves the link disabled until configured.

## Explore the ecosystem

| Repository                                                                 | Role                                                                 |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [Frontend](https://github.com/Matheus22003/finance-control-frontend)       | Angular desktop web client, this repository                          |
| [Mobile](https://github.com/Matheus22003/finance-control-mobile)           | Dedicated React Native / Expo client                                 |
| [BFF](https://github.com/Matheus22003/finance-control-bff)                 | Public API, identity, aggregation, notifications, and AI integration |
| [Finance](https://github.com/Matheus22003/finance-control-finance-service) | Personal finance and planning domain                                 |
| [Debt](https://github.com/Matheus22003/finance-control-debt-service)       | Social, shared debts, payments, and settlement domain                |
| [Infrastructure](https://github.com/Matheus22003/finance-control-infra)    | Compose, private networks, deployment, and operational tooling       |
| [Docs](https://github.com/Matheus22003/finance-control-docs)               | Architecture, contracts, decisions, operations, and release records  |

Documentation in linked repositories may use Portuguese. Keep both language versions of this README synchronized when changing commands, features, links, or limitations.
