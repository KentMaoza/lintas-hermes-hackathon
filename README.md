# LINTAS

Agent-run freight brokerage demo for the Hermes Agent Accelerated Business Hackathon.

LINTAS shows how a freight operations desk can earn, spend, and operate through agents while keeping the dispatcher workflow familiar. The app models Indonesian heavy and bulk logistics: customer freight requests, carrier capacity, driver assignment, tracking, payment collection, commission, payout audit, and an agent sidecar for dispatch operations.

## Hackathon Fit

- **Hermes** acts as the back-office operator. It reads pending freight jobs, checks fleet capacity, ranks carrier options, drafts dispatch decisions, records audit actions, and posts normal in-app system notices.
- **NVIDIA NemoClaw** is the control layer. The agent is constrained to an allowlisted tool registry instead of arbitrary shell, network, or spend.
- **NVIDIA Nemotron 3 Ultra** is the reasoning model. It evaluates route risk, fleet readiness, reliability, margin, and operational fit before recommending a dispatch decision.
- **Stripe** handles the money side. LINTAS uses Stripe-style payment collection and webhook settlement for freight revenue, plus a separate Stripe Projects procurement seam for capped agent spend.

The result is not a chatbot beside logistics software. It is a freight brokerage where the operations desk can become agent-run while the human dispatcher keeps the same product workflow.

## What It Demonstrates

- **Earn:** customer freight payments create invoices, platform commission, and carrier payout records.
- **Spend:** Hermes can request budgeted procurement or test spend through a Stripe Projects seam with provider allowlists and caps.
- **Operate:** Hermes uses LINTAS tools to review orders, rank carriers, record decisions, and update existing operational surfaces.
- **Safety:** live vendors are stubbed by default, live mode requires explicit flags and credentials, spend is capped, and agent actions are auditable.

## Repo Layout

```text
app/        Next.js App Router application
packages/   shared types, parser, and cargo classifier packages
demo/       static HTML demo screens for quick local preview
.github/    CI workflow
```

## Local Setup

Requirements:

- Node 22+
- pnpm 11
- PostgreSQL 13+ for database-backed app flows

Install and run checks:

```bash
pnpm install
pnpm db:generate
pnpm --filter @lintas/app test
pnpm --filter @lintas/app typecheck
```

Run the Next app:

```bash
pnpm dev
```

Run the static demo preview:

```bash
python3 -m http.server 8765 --bind 127.0.0.1 --directory demo
```

Open:

```text
http://127.0.0.1:8765/dashboard.html
```

## Agent Demo

The hackathon sidecar can be run from the terminal while the browser stays on the existing dashboard:

```bash
pnpm --filter @lintas/app agent:demo -- --order <seeded-order-id>
```

Expected flow:

1. Hermes receives a pending freight job.
2. NemoClaw-style policy restricts the agent to approved LINTAS, NVIDIA, and Stripe tools.
3. Nemotron reasoning ranks the carrier options and risk.
4. Stripe procurement checks budget and provider allowlists for any agent spend.
5. LINTAS records an audit trail and posts a normal system notice through existing app surfaces.

## Environment

Copy `app/.env.example` to `app/.env` and fill only the providers you want to run live. All major external vendors are stubbed by default.

Important hackathon variables:

```bash
NVIDIA_LIVE=true
NVIDIA_API_KEY=...
NVIDIA_MODEL=nvidia/nemotron-3-ultra-550b-a55b

STRIPE_PROJECTS_LIVE=true
STRIPE_SECRET_KEY=...
STRIPE_PROJECTS_API_URL=...
```

Payment webhooks for freight settlement use the Stripe payment seam:

```bash
STRIPE_WEBHOOK_SECRET=...
```

## Demo Script Summary

Show the dashboard and say:

> This is LINTAS as a dispatcher already sees it. The interface is unchanged. Behind it, Hermes runs the operations desk, NVIDIA constrains and reasons over the decisions, and Stripe lets the business earn from freight transactions and spend within audited caps.

Then run the agent demo command and refresh the dashboard. The visible product remains the same; only normal operational data changes.
