import { io } from "socket.io-client";
import { once } from "node:events";
import { test, expect } from "@playwright/test";
test("configure games and receive live toggle winner", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill("testadmin");
  await page.getByLabel("Password").fill("Test-admin-password-123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("link", { name: "Live games" }).click();
  await page.getByRole("button", { name: "Toggle", exact: true }).click();
  await page.getByLabel("Prize", { exact: true }).fill("Book");
  await page.getByLabel("Winning codes").fill("0123");
  await page.getByText("Create round").click();
  await expect(page.getByText("Codes · 0123")).toBeVisible();
  const round_id = Number(
    (await page.locator(".round-order small").first().innerText()).match(
      /ID (\d+)/,
    )[1],
  );
  const post = async (path, data) =>
    (
      await page.request.post("/api/live/" + path, {
        data,
        headers: { Authorization: "Bearer test-upstream" },
      })
    ).json();
  const {
    data: { player_id },
  } = await post("participants", {});
  const client = io(new URL(page.url()).origin, {
    auth: { round_id, key: "test-display" },
    transports: ["websocket"],
  });
  try {
    await once(client, "connect", { signal: AbortSignal.timeout(4000) });
    const event = once(client, "doorprize", {
      signal: AbortSignal.timeout(4000),
    });
    await post(round_id + "/submit", { id: player_id, code: "0123" });
    expect((await event)[0]).toMatchObject({
      id: round_id,
      type: "winner",
      player: { id: player_id, prize: "Book" },
    });
  } finally {
    client.close();
  }
  await page.getByText("Claw machine", { exact: true }).click();
  await page.getByLabel("Prize name").fill("Coffee");
  await page.getByLabel("Chance (%)").fill("25");
  await page.getByText("Create round").click();
  await expect(page.getByText("Coffee · 25% · 1 of 1 left")).toBeVisible();
  await page.getByText("Edit round").click();
  await page.getByLabel("Amount").fill("3");
  await page.getByText("Save changes").click();
  await expect(page.getByText("Coffee · 25% · 3 of 3 left")).toBeVisible();

  await page.getByRole("button", { name: "Roulette", exact: true }).click();
  for (const name of ["First", "Second"]) {
    await page.getByLabel("Round name").fill(name);
    await page.getByLabel("Prize", { exact: true }).fill(name);
    await page.getByText("Create round").click();
    await expect(page.locator("legend").last()).toContainText(name);
  }
  const first = page.locator("fieldset").first();
  const last = page.locator("fieldset").last();
  await expect(first.getByText("Move up")).toBeDisabled();
  await last.getByText("Move up").click();
  await expect(first.locator("legend")).toContainText("Round #1 Second");
  await first.getByText("Edit round").click();
  await page.getByLabel("Round name").fill("Renamed");
  await page.getByText("Save changes").click();
  await expect(first.locator("legend")).toContainText("Round #1 Renamed");
  await page.reload();
  await expect(first.locator("legend")).toContainText("Round #1 Renamed");
  await first.getByText("Move down").click();
  await expect(last.locator("legend")).toContainText("Round #2 Renamed");
  await expect(last.getByText("Move down")).toBeDisabled();
});
