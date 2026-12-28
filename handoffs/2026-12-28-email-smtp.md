# Handoff: e-mail through the centre's own mailbox (2026-12-28, D64)

**Built** (on top of the e-mail branch, PR 2, brought up to date with the pilot work)
- `src/lib/email/config.ts` + `providers.ts`: provider `smtp` (nodemailer). Env: `SMTP_USER`, `SMTP_PASSWORD` (Google app password; spaces are removed), optional `SMTP_HOST`/`SMTP_PORT` (default `smtp.gmail.com:465`). Sender defaults to the mailbox. Errors carry only the SMTP code (`smtp_535` = wrong user or app password).
- `send.ts`: in pilot mode real e-mail goes only to the therapists' login/public addresses and `EMAIL_DEMO_RECIPIENTS`, and only the kinds `booking_confirmation`, `therapist_new_booking`, `login_link`, `example_confirmation`. Other kinds (test invoices) stay in the outbox with `heldBack: "test_period"`. Sign-in link e-mails are logged without content.
- Pilot bookings (D63) now send the confirmation and the therapist's "new booking" e-mail; that e-mail says when no deposit was paid.
- Admin renter page (pilot): "E-mail the link to …" next to the copy button (`src/features/pilot/EmailLinkButton.tsx`, `emailLoginLinkAction`).
- Tests: `src/lib/email/smtp.test.ts` (no network; nodemailer and the pilot state are mocked).

**Good to know**
- The outbox list on Admin → E-mails is in server memory: on Vercel it shows only what that server instance sent since it started.
- Google Workspace sends at most about 2,000 e-mails a day per user; plenty for the test period.
- Changing the Google account's password revokes its app passwords: make a new one and update `SMTP_PASSWORD` in Vercel.
