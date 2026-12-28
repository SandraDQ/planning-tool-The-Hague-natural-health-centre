import { expect, test } from "@playwright/test";
import { nextWeekdayAfterToday, resetDemo, shot, signIn, watchErrors } from "./helpers";

/*
 * Rooms that need the owner's approval (D49–D52). The seeded living room (room 7) needs
 * approval and shows every therapist who has booked it.
 */
test.describe("room approval", () => {
  test.beforeAll(async ({ browser }) => {
    await resetDemo(browser);
  });

  test("owner switches approval on in the room sheet", async ({ page }, testInfo) => {
    await signIn(page, "Owner (admin)");
    await page.goto("/en/admin/rooms");
    await page.getByRole("button", { name: "Edit room 7" }).click();
    const sheet = page.getByRole("dialog", { name: "Edit room 7" });
    await expect(sheet.getByRole("checkbox", { name: /Bookings need my approval/ })).toBeChecked();
    await expect(sheet.getByRole("checkbox", { name: /Everyone can see who has booked it/ })).toBeChecked();
    await expect(sheet.getByRole("checkbox", { name: /Only for events/ })).toBeChecked();
    await shot(page, "approval-room-sheet", testInfo);
    // Private rooms don't offer it.
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Edit room 3" }).click();
    await expect(page.getByRole("dialog", { name: "Edit room 3" }).getByRole("checkbox", { name: /approval/ })).toHaveCount(0);
  });

  test("therapist asks for the living room, owner approves, everyone sees it", async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    const day = nextWeekdayAfterToday([2], 14); // a Tuesday, away from the seeded living-room bookings
    await signIn(page, "Demo – Daan Bakker");
    await page.goto("/en/therapist/blocks");
    await expect(page.getByRole("heading", { name: "Who is in the Living room" })).toBeVisible();
    await page.getByRole("button", { name: "Reserve a block" }).first().click();
    const sheet = page.getByRole("dialog", { name: "Reserve a block" });
    await sheet.getByRole("textbox", { name: "Day", exact: true }).fill(day);
    await sheet.getByRole("radio", { name: /Room 7 · own times/ }).check({ force: true });
    await sheet.getByLabel("From").fill("19:00");
    await sheet.getByLabel("Until").fill("21:00");
    await sheet.getByRole("textbox", { name: /What is it for/ }).fill("Sound bath evening");
    await expect(sheet.getByText(/This room needs approval/)).toBeVisible();
    await expect(sheet.getByRole("checkbox", { name: /Every week/ })).toHaveCount(0);
    await shot(page, "approval-therapist-request-sheet", testInfo);
    await sheet.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Request sent")).toBeVisible();
    const mine = page.getByRole("region", { name: "Your requests" }).or(page.locator("section[aria-labelledby=requests-title]"));
    await expect(mine.getByText("Sound bath evening").first()).toBeVisible();
    await expect(mine.getByText("Waiting for approval").first()).toBeVisible();
    await shot(page, "approval-therapist-waiting", testInfo);

    // The owner sees it on the overview and approves it.
    await page.context().clearCookies();
    await signIn(page, "Owner (admin)");
    await page.goto("/en/admin");
    await expect(page.getByText(/room requests? (is|are) waiting for you/)).toBeVisible();
    await page.getByRole("link", { name: "Look at the requests" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Room requests" })).toBeVisible();
    const card = page.locator("li").filter({ hasText: "Sound bath evening" }).first();
    await expect(card).toBeVisible();
    await shot(page, "approval-admin-requests", testInfo);
    await card.getByRole("button", { name: /^Approve/ }).click();
    await expect(page.getByText("The room is booked for Demo – Daan Bakker.")).toBeVisible();
    await expect(page.locator("section[aria-labelledby=decided-title]").getByText("Sound bath evening")).toBeVisible();

    // Another therapist sees who is in the living room.
    await page.context().clearCookies();
    await signIn(page, "Demo – Eva Smit");
    await page.goto("/en/therapist/blocks");
    const living = page.getByRole("region", { name: "Who is in the Living room" });
    await expect(living.getByText(/Demo – Daan Bakker · Sound bath evening/)).toBeVisible();
    await shot(page, "approval-living-room-schedule", testInfo);
    expect(errors).toEqual([]);
  });

  test("owner says no with a reason; the therapist sees it", async ({ page }, testInfo) => {
    await signIn(page, "Owner (admin)");
    await page.goto("/en/admin/requests");
    const card = page.locator("li").filter({ hasText: "Information morning about Reiki" }).first();
    await card.getByRole("button", { name: "Say no" }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("textbox", { name: /Reason/ }).fill("The living room is being painted that week.");
    await shot(page, "approval-admin-decline", testInfo);
    await sheet.getByRole("button", { name: "Say no" }).click();
    await expect(page.getByText("Request declined")).toBeVisible();

    await page.context().clearCookies();
    await signIn(page, "Demo – Femke Visser");
    await page.goto("/en/therapist/blocks");
    await expect(page.getByText("The centre said no: The living room is being painted that week.")).toBeVisible();
    await expect(page.getByText("Not approved").first()).toBeVisible();
  });
});
