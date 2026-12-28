import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { shot, signIn, signOutAll, watchErrors } from "./helpers";

/* Feedback about the web app (D49): from the Help card, as a visitor, and the admin list. */

test.describe("feedback", () => {
  // Newest first in the admin list, so the latest run's message is the first match.
  const message = (project: string) => `The reserve button is hard to find (e2e, ${project})`;

  test("a therapist sends feedback from the Help card and goes back", async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await signIn(page, "Demo – Anna de Vries");
    await page.goto("/en/therapist/blocks");
    // Works whether the welcome card is open ("Give feedback" button) or folded away (small link).
    await page.getByRole("link", { name: "Give feedback" }).first().click();
    await expect(page).toHaveURL(/\/en\/feedback\?from=%2Ftherapist%2Fblocks/);
    await expect(page.getByRole("heading", { level: 1, name: "Feedback about the website" })).toBeVisible();
    await shot(page, "feedback-form", testInfo);
    await page.getByText("Something is unclear").click();
    await page.getByLabel("Your message").fill(message(testInfo.project.name));
    await page.getByRole("button", { name: "Send feedback" }).click();
    await expect(page.getByText("Thank you!")).toBeVisible();
    await shot(page, "feedback-sent", testInfo);
    await page.getByRole("link", { name: "Back to where I was" }).click();
    await expect(page).toHaveURL(/\/en\/therapist\/blocks$/);
    expect(errors).toEqual([]);
  });

  test("a visitor sees what to fix, then sends feedback in Dutch", async ({ page }, testInfo) => {
    await signOutAll(page);
    await page.goto("/nl/feedback");
    await page.getByRole("button", { name: "Feedback versturen" }).click();
    await expect(page.getByText("Kijk het formulier nog even na")).toBeVisible();
    await expect(page.getByText("Schrijf een kort bericht")).toBeVisible();
    await page.getByLabel("Uw bericht").fill("De tekst op de boekingspagina is te klein (e2e)");
    await page.getByLabel(/Uw e-mailadres/).fill("geen-email");
    await page.getByRole("button", { name: "Feedback versturen" }).click();
    await expect(page.getByText("Dit e-mailadres klopt niet")).toBeVisible();
    await shot(page, "feedback-errors-nl", testInfo);
    await page.getByLabel(/Uw e-mailadres/).fill("bezoeker@example.invalid");
    await page.getByRole("button", { name: "Feedback versturen" }).click();
    await expect(page.getByText("Dank u wel!")).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  });

  test("the admin reads it, marks it to fix and downloads the list @desktop", async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await signIn(page, "Owner (admin)");
    await page.getByRole("link", { name: "Feedback" }).first().click();
    await expect(page).toHaveURL(/\/en\/admin\/feedback$/);
    await expect(page.getByRole("heading", { level: 1, name: "Feedback" })).toBeVisible();
    await expect(page.getByText("Review one month after launch")).toBeVisible();
    const card = page.getByRole("article").filter({ hasText: message("desktop") }).first();
    await expect(card).toContainText("/therapist/blocks");
    await expect(card).toContainText("Therapist");
    await expect(card).toContainText("Unclear");
    await shot(page, "feedback-admin", testInfo);

    await card.getByRole("button", { name: /^Update message from/ }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByText("To fix", { exact: true }).click();
    await sheet.getByLabel(/Note/).fill("Move the button up on phones");
    await shot(page, "feedback-admin-update", testInfo);
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(card).toContainText("To fix");
    await expect(card).toContainText("Move the button up on phones");

    const res = await page.request.get("/api/feedback/export?locale=en");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/csv");
    const csv = await res.text();
    expect(csv).toContain("Date,Status,Type,Message");
    expect(csv).toContain(message("desktop"));
    expect(errors).toEqual([]);
  });

  test("only the admin can see feedback", async ({ page }) => {
    await signOutAll(page);
    expect((await page.request.get("/api/feedback/export")).status()).toBe(404);
    await signIn(page, "Demo – Anna de Vries");
    expect((await page.request.get("/api/feedback/export")).status()).toBe(404);
    await page.goto("/en/admin/feedback");
    await expect(page).toHaveURL(/\/en\/login/);
  });
});
