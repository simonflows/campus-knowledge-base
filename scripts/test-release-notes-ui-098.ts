import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { version } from "../package.json";
import { currentRelease } from "../lib/release-history";

export async function runReleaseNotesUiChecks(page: Page, base: string) {
  await page.goto(base + "/");
  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = page.getByRole("button", {
    name: `Версия ${version} — что нового`,
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: `Канон ${version}`,
    exact: true,
  });
  await dialog.waitFor();
  assert.deepEqual(
    await dialog.getByRole("listitem").allTextContents(),
    currentRelease.highlights
  );
  assert.equal(currentRelease.version, version);
  assert.doesNotMatch(await dialog.innerText(), /локальн|экспериментальн/i);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth
    ),
    false
  );
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(
    await trigger.evaluate((element) => element === document.activeElement),
    true
  );
}
