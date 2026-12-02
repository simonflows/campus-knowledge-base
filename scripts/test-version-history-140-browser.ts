import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { demoHref, readDemoLocation } from "../lib/browser-demo-navigation";

const origin = process.env.CAMPUS_QA_ORIGIN || "http://localhost:8080";

test(
  "a guest reaches the release archive from the footer by keyboard",
  { timeout: 55_000 },
  async () => {
    const browser = await chromium.launch({
      channel: process.env.CAMPUS_QA_CHROME_CHANNEL || "chrome",
    });
    try {
      for (const [width, theme, themeLabel] of [
        [1440, "light", "Светлая"],
        [320, "dark", "Тёмная"],
      ] as const) {
        const page = await browser.newPage({
          viewport: { width, height: 800 },
        });
        await page.goto(origin);
        await page
          .getByRole("button", { name: "Настройки", exact: true })
          .press("Enter");
        const settings = page.getByRole("dialog", { name: "Настройки" });
        await settings.getByRole("radio", { name: themeLabel }).check();
        await page.keyboard.press("Escape");
        await settings.waitFor({ state: "hidden" });
        const version = page.getByRole("button", { name: /Версия 1\.5\.0/ });
        await version.press("Enter");
        const dialog = page.getByRole("dialog", { name: "Канон 1.5.0" });
        await dialog.waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(
          await version.evaluate(
            (element) => document.activeElement === element
          ),
          true
        );

        await version.press("Enter");
        const archive = dialog.getByRole("link", {
          name: "Смотреть все версии",
        });
        await archive.press("Enter", { timeout: 8_000 });
        await page.waitForURL("**/versions");
        await dialog.waitFor({ state: "hidden" });
        const main = page.getByRole("main");
        await main.getByRole("heading", { name: "История версий" }).waitFor();
        await page.locator(`html.${theme}`).waitFor();
        await page.locator("main:focus-within").waitFor({ timeout: 3_000 });
        const contours = main.locator(
          "[data-masthead-contours][data-painted='true']"
        );
        const canvas = contours.locator("canvas");
        await canvas.waitFor({ timeout: 3_000 });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await main
          .locator("[data-masthead-contours][data-paused='true']")
          .waitFor({
            timeout: 3_000,
          });
        const stableContours = await canvas.evaluate(
          async (element: HTMLCanvasElement) => {
            const before = element.toDataURL();
            await new Promise((resolve) => setTimeout(resolve, 180));
            return element.toDataURL() === before;
          }
        );
        assert.equal(stableContours, true);
        for (const entry of [
          "1.5.0",
          "1.4.0",
          "1.3.0",
          "1.2.0",
          "1.1.0",
          "1.0.0",
          "0.9.9",
          "0.9.8",
          "0.9.7",
          "0.9.6",
          "0.9.5",
          "0.9.0",
          "0.1.0",
        ]) {
          await main.getByText(entry, { exact: true }).waitFor();
        }
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          ),
          true
        );
        await page.goto(`${origin}/versions`);
        await main.getByRole("heading", { name: "История версий" }).waitFor();
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
);

test("the historical browser simulator recognizes the release archive", () => {
  assert.equal(demoHref("/versions"), "#/versions");
  assert.deepEqual(readDemoLocation("#/versions"), {
    pathname: "/versions",
    search: "",
    anchor: "",
  });
});
