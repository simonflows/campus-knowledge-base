import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

test("a missing campus page returns 404 and offers keyboard recovery to the directory", async () => {
  const browser = await chromium.launch({ channel: process.env.CAMPUS_QA_CHROME_CHANNEL || "chrome" });
  try {
    const origin = process.env.CAMPUS_QA_ORIGIN || "http://127.0.0.1:8080";
    const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
    const response = await page.goto(origin + "/missing-campus-page/nested");
    assert.equal(response?.status(), 404);
    await page.getByRole("heading", { name: "Страница не найдена" }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.getByRole("link", { name: "В справочник", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(origin + "/knowledge");
    await page.getByRole("heading", { name: "Справочник", exact: true }).waitFor();
  } finally {
    await browser.close();
  }
});
