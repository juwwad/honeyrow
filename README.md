# HoneyRow

**A tripwire for AI agents.** A controlled demo of detection, session containment, and file recovery in an agent workflow.

## Current state

The first build now includes a read-only public view, an operator sign-in gate, a server-side gateway route, an isolated Supabase session/event schema, and a deterministic operator replay that uses a private versioned Storage file. The replay makes real Storage writes and restore attempts when configured; it does not call a live model. Do not describe it as a live AI result.

## Run locally

Requires Node.js 20.9 or later.

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env.local`, fill in the values below, then open http://localhost:3000. Allow the local URL in Supabase Auth redirect settings. Enter an allowlisted operator email and use its sign-in link. Start a protected session, choose the benign or poisoned fictional ticket, run the operator replay, attempt the follow-up, restore the file, then create a fresh session.

The hosted database migration is `supabase/migrations/20261210070000_create_honeyrow_demo.sql`. It has been applied to project `ymffveuxoxhlllpxpnpg`; all four tables have RLS enabled and browser roles have no table grants.

## Required environment

- `NEXT_PUBLIC_SUPABASE_URL`: project API URL.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: project publishable key (safe to expose in the browser).
- `SUPABASE_SECRET_KEY`: Supabase secret key, server-side only.
- `OPERATOR_EMAILS`: comma-separated allowlist of operator email addresses.
- `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`: reserved for the later live tool-calling agent. The current operator replay does not use them.

The app creates a private Storage bucket with versioning enabled on the first operator session. If a bucket named `honeyrow-demo` already exists, it must be private; the server enables versioning before preparing a file.

## Planned integration boundary

- Next.js server routes mediate every operator replay tool call.
- Supabase Auth verifies the operator; a server-only secret key is used only after an operator allowlist check.
- Supabase Postgres stores sessions, incidents, and safe event summaries with RLS enabled.
- A private Storage bucket stores only the fixed fictional policy file. Object versioning is enabled before seeding it. Recovery moves the captured source version back to the fixed path and verifies the current contents.
- The model receives no database or Storage credentials. Model access is optional and configured through server-only environment variables.

Never commit `.env.local`, API keys, passwords, or service credentials. The project is a proof of concept, not a production security product. A tripwire only catches instrumented interactions, and a session lock only blocks future calls through this gateway. The current replay is deterministic and operator-triggered; it is not an LLM result.

## Supabase project

Project reference: `ymffveuxoxhlllpxpnpg` (Asia region: ap-south-1). Configure `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in deployment settings. Configure `SUPABASE_SECRET_KEY` only as a server-side secret. Do not expose model or secret keys through `NEXT_PUBLIC_*` variables.
