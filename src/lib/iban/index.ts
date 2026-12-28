// IBAN helpers (D61). Pure, no secrets: safe to use in the browser for instant feedback.

/** Removes spaces and dashes and uppercases: "nl91 abna 0417 1643 00" → "NL91ABNA0417164300". */
export function normalizeIban(input: string): string {
  return input.replace(/[\s-]+/g, "").toUpperCase();
}

/** ISO 13616 check: country code, check digits, 11–30 more characters, mod-97 = 1. NL must be 18 long. */
export function isValidIban(input: string): boolean {
  const iban = normalizeIban(input);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if (iban.startsWith("NL") && iban.length !== 18) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of rearranged) {
    const n = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** Shows only the country code and the last four characters, grouped from the end: "NL **** **** **** 4300". */
export function maskIban(input: string): string {
  const iban = normalizeIban(input);
  if (iban.length < 8) return "****";
  const masked = iban.slice(0, 2) + "*".repeat(iban.length - 6) + iban.slice(-4);
  const groups: string[] = [];
  for (let end = masked.length; end > 0; end -= 4) groups.unshift(masked.slice(Math.max(0, end - 4), end));
  return groups.join(" ");
}

/** Groups of four for display: "NL91 ABNA 0417 1643 00". */
export function formatIban(input: string): string {
  return normalizeIban(input).replace(/(.{4})/g, "$1 ").trim();
}
