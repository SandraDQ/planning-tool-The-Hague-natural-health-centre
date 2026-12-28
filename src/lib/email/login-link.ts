// Pilot (D60, D64): e-mail with a therapist's personal sign-in link. Pure. Dutch first, then English.

import { escapeHtml, type RenderedEmail } from "./booking-confirmation";

const FONT = "font-family:Lato,'Helvetica Neue',Arial,sans-serif;";

export function renderLoginLink(d: { therapistName: string; url: string }): RenderedEmail {
  const nl = {
    hello: `Hallo ${d.therapistName},`,
    lines: [
      "Hier is je persoonlijke link voor het nieuwe boekingssysteem van The Hague Natural Health Centre.",
      "We zitten in de testfase: kijk gerust rond, vul je gegevens en kamers in en probeer een afspraak te boeken. Er wordt niets betaald. Laat via Feedback weten wat beter kan.",
      "Deel deze link met niemand: wie hem heeft, is als jou ingelogd.",
    ],
    button: "Inloggen",
  };
  const en = {
    hello: `Hello ${d.therapistName},`,
    lines: [
      "Here is your personal link for the new booking system of The Hague Natural Health Centre.",
      "We are in the test period: look around, fill in your details and rooms, and try booking an appointment. Nothing is paid. Tell us what could be better via Feedback.",
      "Don't share this link: anyone who has it is signed in as you.",
    ],
    button: "Sign in",
  };
  const subject = "Je inloglink / Your sign-in link – The Hague Natural Health Centre";
  const P = `margin:0 0 14px;font-size:18px;line-height:1.6;color:#352f2b;${FONT}`;
  const block = (w: typeof nl) =>
    `<p style="${P}">${escapeHtml(w.hello)}</p>${w.lines.map((l) => `<p style="${P}">${escapeHtml(l)}</p>`).join("")}` +
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 8px;"><tr><td style="border-radius:8px;background:#3b5241;">` +
    `<a href="${escapeHtml(d.url)}" style="display:inline-block;padding:14px 28px;font-size:18px;color:#ffffff;text-decoration:none;font-weight:bold;${FONT}">${escapeHtml(w.button)}</a></td></tr></table>`;
  const html = `<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f6f3ee;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;"><tr><td style="padding:28px;">
${block(nl)}<hr style="border:none;border-top:1px solid #d9d3cc;margin:24px 0;"><div lang="en">${block(en)}</div>
</td></tr></table></td></tr></table></body></html>`;
  const text = [nl.hello, ...nl.lines, `${nl.button}: ${d.url}`, "", "---", "", en.hello, ...en.lines, `${en.button}: ${d.url}`].join("\n\n");
  return { subject, html, text };
}
