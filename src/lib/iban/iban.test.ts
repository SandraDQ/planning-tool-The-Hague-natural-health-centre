import { describe, expect, it } from "vitest";
import { formatIban, isValidIban, maskIban, normalizeIban } from ".";

describe("iban", () => {
  it("accepts valid IBANs in any spacing or case", () => {
    expect(isValidIban("NL91ABNA0417164300")).toBe(true);
    expect(isValidIban("nl91 abna 0417 1643 00")).toBe(true);
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("BE68 5390 0754 7034")).toBe(true);
  });
  it("refuses typos, wrong lengths and junk", () => {
    expect(isValidIban("NL91ABNA0417164301")).toBe(false);
    expect(isValidIban("NL91ABNA041716430")).toBe(false);
    expect(isValidIban("")).toBe(false);
    expect(isValidIban("hello")).toBe(false);
  });
  it("masks all but the country and last four", () => {

    expect(maskIban("NL91ABNA0417164300")).toBe("NL **** **** **** 4300");
    expect(maskIban("NL91ABNA0417164300").replace(/\s/g, "")).toBe("NL************4300");
    expect(normalizeIban(" nl91-abna ")).toBe("NL91ABNA");
    expect(formatIban("NL91ABNA0417164300")).toBe("NL91 ABNA 0417 1643 00");
  });
});
