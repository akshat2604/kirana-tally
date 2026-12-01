# Modular monolith with boundaries the build enforces

Kiran stays one deployable API plus one phone app (owner, 2026-12-02: pilot 3–4 shops, designed for 50), split into modules that talk only through each other's interfaces: `packages/shared` (pure rules, imports nothing of ours) → `packages/tally-xml` → `services/knowledge` (ports only, never the apps) → `apps/*` (never import each other). Inside the API, routes call services or `ctx.repo` and never a storage implementation or the schema; a domain folder under `services/` (billing, voice, whatsapp, …) uses another domain only through its `index.ts`. On the phone, screens and components go through the store; only the store talks to the API client, sync and storage. `npm run lint:arch` (dependency-cruiser, `.dependency-cruiser.cjs`) fails the build on any new break; the 42 breaks that existed on 2026-12-02 (37 import cycles, mostly through `apps/mobile/src/types/index.ts`, and 5 layer breaks) are listed in `.dependency-cruiser-known-violations.json` and shrink as code is touched.

## Considered Options

- **Microservices now:** rejected. One server and one database are enough for 50 shops (see the scale target in AGENTS.md), and separate services would add network failures, deploys and data copies a 1-person team cannot run.
- **Rules only in AGENTS.md:** rejected. Agents drift from written rules in long sessions; the check must be in CI.

## Consequences

Extracting a module later (the Tally bridge, the knowledge service) means moving a folder that already has one interface, not untangling imports. A new rule or an exception needs a new ADR.
