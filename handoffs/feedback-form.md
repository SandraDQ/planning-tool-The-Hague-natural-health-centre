# Feedback form (D56, D57) — handoff

**What:** people send feedback about the web app; the admin reads and triages it; a review one month after launch (end of February 2027, date to be set by the owner).

## Where
- Form: `/[locale]/feedback?from=<path>` (public, noindex). `src/features/feedback/FeedbackForm.tsx`, action `sendFeedback` in `src/features/feedback/actions.ts`.
- Entry points: the Help (welcome) card in admin, therapist and client areas (`src/features/onboarding/Welcome.tsx`, `FeedbackLink.tsx`): a "Give feedback" button when the card is open, a small link next to "Help" when it is folded away.
- Admin: `/[locale]/admin/feedback` (menu item "Feedback", last), `FeedbackInbox.tsx`; CSV at `/api/feedback/export?locale=nl|en` (admin only, others 404; formulas made inert via `src/lib/books/csv.ts`).
- Checks: `src/lib/feedback/feedback.ts` (kinds, statuses, `checkFeedback`, `cleanPage`, `describeDevice`).
- Storage: `src/lib/server/feedback/` — its own store (`getFeedbackStore()`), not part of `getStore()`, so a demo reset keeps feedback. Open demo = memory on `globalThis` (3 seeded "Demo:" examples). Pilot mode (D60) = `DemoState.feedback` (empty in both seeds), read and written through `changePilotState`, so it is saved in the pilot Postgres snapshot. Tested against a local Postgres: sent, server restarted, still there, status change saved.
- Database: `supabase/migrations/20261228000001_feedback.sql` (table, RLS: admin select/update of status+note with 2FA, no client writes, daily purge after 365 days); tests `tests/db/70_feedback.sql`.
- Messages: `messages/{nl,en}/feedback.json` (+ `feedback` line per area in `welcome.json`).

## Still to do
- **Supabase implementation of `FeedbackStore`** (insert with the service role after `checkFeedback` + rate limit; select/update for admin), with the rest of the Supabase store before clients book; move pilot feedback rows into `public.feedback` then.
- Optional: e-mail the admin when new feedback arrives, once the shared e-mail sender (D48) is merged.
- Rate limit is per server instance (memory); fine for now, move to the database if spam ever shows up.

## Tests
- `pnpm test` (unit: `src/lib/feedback/feedback.test.ts`), `pnpm test:db` (70_feedback.sql), `tests/e2e/feedback.spec.ts` (mobile + desktop, axe on the NL form).
- Known unrelated failure: `therapist.spec.ts › record a balance payment` (mobile) times out on the base branch too (date-dependent seed around Christmas).
