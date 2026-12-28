# Onboarding for new therapists: own therapies, guided tour, who is where

*2026-12-28 · onboarding-docs · branch `claude/project-thread-yppflq`*

## What changed
- **Own therapies (D53):** `/therapist/settings/therapies` with big tick boxes. First "needed" step in setup. Services page asks to choose therapies first when there are none. Admin invite: therapies optional, with a hint. Store: `therapist.setMyTherapies` (extension).
- **Who is where (D54):** `/therapist/centre`. Day strip + previous/next week, a card per room (private: whose; shared: who holds each block or Free), and the colleagues with therapies and room. Store: `therapist.whoIsWhere` (extension, names and times only). Desktop menu item; on phones it's in the header menu (tab bar stays at five).
- **Guided tour (D55):** `GuidedTour` in the therapist shell, opened with `?tour=1` (welcome message button, setup step "Take the 2-minute tour"). Targets use `data-tour` (new optional `tourId` on `AppNavItem`, `tourId` prop on `HeaderMenu`). Finished/stopped is a cookie `thnhc_tour_therapist_done`.
- **One-go setup:** `SetupNext` card at the bottom of every setup screen while setup isn't finished.
- Demo: Gijs Mulder (invited) now starts with no therapies.

## Tests
- `pnpm test`: 179 pass, 4 skipped (pilot DB tests without a database).
- `tests/e2e/onboarding.spec.ts`: 4 new, pass. `therapist.spec.ts` setup test updated.
- `therapist.spec.ts` "record a balance payment" fails on 28 Dec: last Thursday's first appointment is already fully paid in the seed (date-dependent, not touched here).

- **Bank account step (D61):** `/therapist/settings/bank`, a needed setup step. Live IBAN check with `src/lib/iban`, saved through `therapist.setMyPayout`; the page only ever gets the masked form. Built on the pilot-mode branch (`claude/project-thread-4nc17y`), which is merged into this one.
