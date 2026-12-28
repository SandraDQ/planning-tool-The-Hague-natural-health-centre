import { expect, test } from "@playwright/test";
import { resetDemo, shot, signIn, watchErrors } from "./helpers";

/*
 * Onboarding for a new therapist (8B; D49–D51): choose own therapies, the guided tour,
 * "Who is where", and the "continue to the next step" card. Gijs Mulder is the just-invited demo therapist.
 */
test.describe("therapist onboarding @mobile", () => {
  test.beforeEach(async ({ browser }) => {
    await resetDemo(browser);
  });

  test("a new therapist chooses their own therapies, then continues to treatments", async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await signIn(page, "Demo – Gijs Mulder");
    await page.goto("/en/therapist/settings/services");
    await expect(page.getByText("First choose your therapies")).toBeVisible();
    await page.getByRole("link", { name: "Choose my therapies" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your therapies" })).toBeVisible();
    await page.getByRole("button", { name: "Save my therapies" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Tick at least one therapy." })).toBeVisible();
    await page.getByLabel("Shamanism").check();
    await page.getByRole("button", { name: "Save my therapies" }).click();
    await expect(page.getByText("Your therapies are saved")).toBeVisible();
    await expect(page.getByText(/Next: Your profile/)).toBeVisible();
    await shot(page, "onboarding-therapies", testInfo);
    await page.getByRole("link", { name: "Continue to the next step" }).click();
    await expect(page).toHaveURL(/\/therapist\/settings\/profile$/);
    await page.goto("/en/therapist/settings/services");
    await expect(page.getByText("First choose your therapies")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("the guided tour can be followed to the end, stopped with Esc, and is ticked off in setup", async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await signIn(page, "Demo – Gijs Mulder");
    await page.getByRole("link", { name: "Take the 2-minute tour" }).first().click();
    const tour = page.getByRole("dialog", { name: "Tour of your practice" });
    await expect(tour).toBeVisible();
    await expect(tour.getByText("Step 1 of 6")).toBeVisible();
    await tour.getByRole("button", { name: "Next" }).click();
    await expect(tour.getByRole("heading", { name: "Your calendar" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(tour).toHaveCount(0);

    await page.goto("/en/therapist?tour=1");
    for (let i = 1; i < 6; i++) await tour.getByRole("button", { name: "Next" }).click();
    await expect(tour.getByRole("heading", { name: "Help is always close" })).toBeVisible();
    await shot(page, "onboarding-tour-last", testInfo);
    await tour.getByRole("button", { name: "Finish the tour" }).click();
    await expect(tour).toHaveCount(0);
    await expect(page).toHaveURL(/\/en\/therapist$/);

    await page.goto("/en/therapist/setup");
    const tourStep = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Take the 2-minute tour" }) });
    await expect(tourStep.getByText("Done")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("who is where shows rooms and colleagues, never clients", async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await signIn(page, "Demo – Daan Bakker");
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("link", { name: "Who is where" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Who is where" })).toBeVisible();
    await expect(page.getByText("Demo – Anna de Vries's own room")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your colleagues" })).toBeVisible();
    await expect(page.getByText(/Lotte|Willems|example\.invalid/)).toHaveCount(0);
    // The just-invited colleague who hasn't started isn't listed.
    await expect(page.getByText("Demo – Gijs Mulder")).toHaveCount(0);
    await page.getByRole("link", { name: "Next week" }).click();
    await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/);
    await shot(page, "onboarding-who-is-where", testInfo);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  });
});

test.describe("bank account step @mobile", () => {
  test.beforeEach(async ({ browser }) => {
    await resetDemo(browser);
  });

  test("a therapist adds their IBAN; afterwards only the last four digits show", async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await signIn(page, "Demo – Gijs Mulder");
    await page.goto("/en/therapist/setup");
    await page.getByRole("link", { name: "Add your bank account" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Bank account" })).toBeVisible();
    await page.getByLabel("IBAN").fill("NL91 ABNA 0417 1643 01");
    await page.getByRole("button", { name: "Save bank account" }).click();
    await expect(page.getByText("This IBAN doesn't look right.", { exact: false })).toBeVisible();
    await page.getByLabel("IBAN").fill("nl91abna0417164300");
    await expect(page.getByText("This IBAN looks right.")).toBeVisible();
    await page.getByRole("button", { name: "Save bank account" }).click();
    await expect(page.getByText("Your bank account is saved").first()).toBeVisible();
    await expect(page.getByText(/^NL\*\*[ *]*43 ?00$/)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/^NL\*\*[ *]*43 ?00$/)).toBeVisible();
    expect(await page.content()).not.toContain("0417164300");
    await shot(page, "onboarding-bank", testInfo);
    await page.goto("/en/therapist/setup");
    const step = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Your bank account" }) });
    await expect(step.getByText("Done")).toBeVisible();
    expect(errors).toEqual([]);
  });
});
