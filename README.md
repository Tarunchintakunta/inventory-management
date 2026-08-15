# HotelOS — Hotel Operations & Inventory Management

A multi-property hotel operations platform for boutique hotels: front desk, room
rack, housekeeping, maintenance, inventory, purchasing, reports, and a signed
audit trail — one operational source of truth, designed as a calm control room.

Built as a monorepo: **Express 5 + SQLite** (Node's built-in `node:sqlite`, no
native deps) and **React 19 + Vite + Tailwind v4**.

## Quick start

Requires Node ≥ 22.5 (built-in SQLite). Tested on Node 25.

```bash
npm install
npm run dev
```

- Web: http://localhost:5183
- API: http://localhost:4310 (proxied at `/api`; override port with `HOTELOS_API_PORT`)

The first boot seeds a living demo: The Meridian House (24 rooms, full
operational day) and Casa Azul Beach Resort (light data to prove
multi-property). Dates are always relative to *today*, so the dashboard is
alive whenever you run it. Delete `server/data/` to re-seed fresh.

## Demo cast

Password for everyone: `demo1234`

| Username | Role | Start here |
|---|---|---|
| `marcus` | General manager | Dashboard, approvals, reports, settings |
| `priya` | Front desk | Check-ins/outs, assign rooms, report issues |
| `rosa` | Housekeeping supervisor | Board, assign, inspect (pass/fail) |
| `lena`, `diego` | Room attendants | "My day" task list |
| `sam` | Maintenance | Work orders, out-of-order rooms |
| `noah` | Inventory manager | Stock, movements, POs, receiving |
| `grace` | Finance | Reports, audit, PO approval |
| `amelia` | Owner | Both properties (property switcher) |
| `isabel`, `mateo` | Casa Azul GM / front desk | Second property |

## The operational rules (enforced server-side)

- **Room lifecycle** — occupancy (vacant/occupied) × cleanliness
  (dirty/clean/inspected) × out-of-order. Check-in requires an assigned, in-service,
  vacant room that's clean or inspected; a dirty room needs an explicit override
  with a reason (audited). Check-out flips the room vacant + dirty and
  auto-queues a departure clean.
- **Housekeeping** — attendants see only their own tasks; complete → room clean;
  supervisor inspection pass → room inspected (ready), fail → room dirty + a
  high-priority recheck auto-assigned to the same attendant.
- **Maintenance** — tickets can take a room out of order (maintenance/managers
  only, never an occupied room). Resolving an OOO ticket returns the room to
  service as dirty and queues a post-maintenance clean. Only maintenance/managers
  close tickets, and only after resolution notes.
- **Inventory** — every stock change is a movement (receive / consume / waste /
  adjust / count / transfer); on-hand is always the sum of movements. Negative
  stock is rejected; adjustments demand a reason; counts set absolutes. Low stock
  = on-hand ≤ reorder point, with suggested order = max(par − on hand, reorder qty).
- **Reorder assistant** — one click drafts POs for everything below its reorder
  point, grouped by preferred vendor at suggested quantities.
- **Cycle counts** — guided count sessions per location; only variances post as
  count movements, and every session lands on the audit trail.
- **Purchasing** — PO flow: draft → submitted → approved → (partially) received.
  Inventory managers approve up to **$500**; larger POs need GM/owner/finance.
  Receiving books stock movements at line cost and tracks partials; over-receiving
  is rejected. Requisitions: departments request → inventory approves → fulfill
  from store (transfers) or convert to a draft PO.
- **Audit** — every state change writes an attributed, timestamped entry.
- **Multi-property** — every request is scoped by `x-property-id`; membership is
  enforced per property, and users can hold different roles per property.

## Tests

59 API tests (Vitest + Supertest) cover auth, RBAC, property isolation, the room
lifecycle, housekeeping inspection loop, maintenance OOO flow, stock math, PO
approval thresholds and receiving, requisitions, reports, and the audit trail.
Each test file seeds a fresh in-memory database.

```bash
npm test
```

```bash
npm run typecheck
```

## Project structure

```
server/
  src/
    db.ts          schema + savepoint-nested transactions
    auth.ts        scrypt passwords, sessions, RBAC capability groups
    services.ts    all domain rules (the state machines above)
    seed.ts        the living demo hotel
    routes/        thin HTTP layer over services
  tests/           API test suite
web/
  src/
    ui.tsx         design-system primitives (buttons, badges, modals, plates)
    AppShell.tsx   ledger-spine sidebar + role-filtered nav
    pages/         Dashboard, Rooms (the rack), Reservations, Housekeeping,
                   Maintenance, Inventory, Purchasing, Reports, Audit, Settings
    charts.tsx     hand-rolled bar charts per the dataviz spec
```

## Design notes

Porcelain surfaces, a dark-spruce "ledger spine", viridian actions, and brass
details; Fraunces for display type over Inter for UI. The signature element is
the **room rack** — each room a rack slip with an engraved number plate and a
status rail, descended from the physical Whitney racks hotels once ran on. The
status palette (occupied azure, ready green, dirty ochre, out-of-order brick) is
validated for color-vision-deficiency separation and contrast.
