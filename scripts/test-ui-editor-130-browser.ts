import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

const origin = process.env.CAMPUS_QA_ORIGIN || "http://localhost:8080";

test(
  "the public directory and editor fit four viewport widths and support keyboard task selection",
  {
    timeout: 90_000,
  },
  async () => {
    const browser = await chromium.launch({
      channel: process.env.CAMPUS_QA_CHROME_CHANNEL || "chrome",
    });
    try {
      const page = await browser.newPage({ reducedMotion: "reduce" });
      for (const [width, columns] of [
        [320, 1],
        [390, 1],
        [768, 2],
        [1440, 4],
      ] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(origin, { waitUntil: "domcontentloaded" });
        await page
          .getByRole("heading", { name: /Справочник кампуса/ })
          .waitFor();
        await page.waitForFunction((wanted) => {
          const scene = document.querySelector(".atlas-scene");
          const hero = document.querySelector(".atlas-hero");
        const lead = document.querySelector(".atlas-lead");
          return (
            scene &&
            hero &&
          lead &&
            getComputedStyle(scene).gridTemplateColumns.split(" ").length ===
              wanted &&
          getComputedStyle(hero).backgroundColor === "rgb(229, 238, 243)" &&
          getComputedStyle(scene).backgroundColor === "rgba(0, 0, 0, 0)" &&
          getComputedStyle(lead).color === "rgb(81, 101, 117)"
          );
        }, columns);
        const contour = page.locator("[data-home-topography] canvas").first();
        await page.waitForFunction(() => {
          const canvas = document.querySelector<HTMLCanvasElement>(
            "[data-home-topography] canvas"
          );
          return canvas && canvas.width !== 300;
        });
        const frame = await contour.evaluate((canvas) =>
          (canvas as HTMLCanvasElement).toDataURL()
        );
        await new Promise((resolve) => setTimeout(resolve, 150));
        assert.equal(
          await contour.evaluate((canvas) =>
            (canvas as HTMLCanvasElement).toDataURL()
          ),
          frame
        );
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          ),
          true
        );

        const midis = page.getByRole("link", {
          name: /МИДиС Международный институт дизайна и сервиса/,
        });
        await midis.focus();
        await page.keyboard.press("Enter");
        await page
          .getByRole("heading", { name: "МИДиС", exact: true })
          .waitFor();
        if (width <= 768) {
          const mobileTree = page.getByRole("button", {
            name: "Разделы базы знаний",
            exact: true,
          });
          assert.equal(await mobileTree.getAttribute("aria-expanded"), "false");
          await mobileTree.click();
          assert.equal(await mobileTree.getAttribute("aria-expanded"), "true");
        }
        await page
          .getByRole("navigation", { name: "Разделы вуза" })
          .getByRole("link", { name: /Паспорт вуза/ })
          .click();
        await page
          .getByRole("heading", { name: "Паспорт вуза", exact: true })
          .waitFor();
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          ),
          true
        );
        if (width === 1440) {
          await page.goBack();
          await page
            .getByRole("heading", { name: "МИДиС", exact: true })
            .waitFor();
          await page.goBack();
          await midis.waitFor();
          await page.waitForFunction(() =>
            document.activeElement?.textContent?.includes("МИДиС")
          );
        }

        await page.goto(origin + "/editor");
        const post = page.getByRole("button", { name: /Пост для соцсетей/ });
        await post.focus();
        await page.keyboard.press("Enter");
        const brief = page.getByRole("heading", {
          name: "Пост для соцсетей",
          exact: true,
        });
        await brief.waitFor();
        assert.equal(
          await brief.evaluate((node) => node === document.activeElement),
          true
        );
        await page.getByRole("button", { name: "К выбору задачи" }).click();
        await post.waitFor();
        await page.waitForFunction(() =>
          document.activeElement?.textContent?.includes("Пост для соцсетей")
        );
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          ),
          true
        );
        for (const title of [
          "Статья",
          "Сценарий ролика",
          "Собрать справку",
          "Подготовить вопросы для интервью",
          "Сделать тезисы для выступления",
          "Объяснить для другой аудитории",
          "Найти, чего не хватает",
        ]) {
          assert.equal(
            await page.getByRole("button", { name: new RegExp(title) }).count(),
            1
          );
        }
      }
    } finally {
      await browser.close();
    }
  }
);
