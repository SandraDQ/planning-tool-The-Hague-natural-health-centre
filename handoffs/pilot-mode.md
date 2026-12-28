# Pilot mode: therapists test with real data (D60, D61)

*2026-12-28 · orchestrator · branch claude/project-thread-4nc17y*

## What it is
`PILOT_MODE=1` keeps every screen and the demo store's logic, but:
- starts clean (`createPilotState`: rooms 1–6, block times, therapies; nobody in it),
- saves the whole `DemoState` after every store call that changed it, as one JSON row in Postgres (`pilot.state`, version-locked), receipts in `pilot.files`, last 100 versions in `pilot.history`,
- has no account picker: the admin signs in with `PILOT_ADMIN_PASSWORD`, a therapist with a personal link from the admin's renter page (`/nl/login/link#<token>`; the token is after `#`, so it never reaches server logs or link previews),
- keeps payments and e-mails simulated; "reset demo" is off.

## Files
| Path | What |
|---|---|
| `src/lib/server/pilot/db.ts` | pg pool, schema (created on first use; RLS on, no grants for `anon`/`authenticated`), read/write snapshot with optimistic locking |
| `src/lib/server/pilot/codec.ts` | encode/decode; missing top-level keys are filled from a clean pilot state |
| `src/lib/server/pilot/runtime.ts` | wraps every store method: one call at a time per instance → refresh if another instance saved → run → save; re-runs on a version conflict; a call that throws is rolled back. `readPilotState(fn)`, `changePilotState(fn)` for side stores (feedback) |
| `src/lib/server/pilot/accounts.ts` | admin password check, link tokens (`signValue("pilot-login", "<id>.<version>")`), account lookup |
| `src/features/pilot/*` | login page, link sign-in, renter-page cards (link + bank account) |
| `src/lib/iban` | normalise, mod-97 check, mask |
| `tests/pilot/runtime.test.ts` | runs against a real Postgres when `PILOT_TEST_DATABASE_URL` is set |

## Rules for other branches
- New data = a new **top-level key** on `DemoState`, with a default in both `createSeedState` and `createPilotState`. Read new fields on existing records as optional (old snapshots don't have them).
- Side stores outside `getStore()` use `changePilotState` / `readPilotState` in pilot mode.
- Store state must stay JSON-serialisable (only `receiptData` holds bytes).

## Tested
- `tsc`, `eslint`, 176 unit tests, 98 Playwright tests (demo mode) pass.
- Pilot against a local Postgres 16: clean start, invite therapist, server restart keeps it, two instances pick up each other's changes, stale-version save refused, IBAN masked/full/refused, link sign-in, new link ends old link and session, wrong password refused.

## Later (before clients book)
Supabase store against `supabase/migrations`, magic links + TOTP (D17), migrate the pilot snapshot into the real tables, then drop `pilot`. Supabase Free has no automatic backups; `pilot.history` keeps the last 100 saves inside the same database only.
