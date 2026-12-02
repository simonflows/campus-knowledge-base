import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

const origin = process.env.CAMPUS_QA_ORIGIN || "http://localhost:8080";

function luminance(color: string) {
  const channels = color
    .match(/\d+(?:\.\d+)?/g)
    ?.slice(0, 3)
    .map((value) => {
      const sRgb = Number(value) / 255;
      return sRgb <= 0.04045 ? sRgb / 12.92 : ((sRgb + 0.055) / 1.055) ** 2.4;
    });
  if (channels?.length !== 3) throw new Error(`Unknown color: ${color}`);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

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
        [320, 2],
        [390, 2],
        [768, 2],
        [1440, 4],
      ] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(origin, { waitUntil: "domcontentloaded" });
        await page
          .getByRole("heading", { name: /Справочник кампуса/ })
          .waitFor();
        const shortcuts = page.getByRole("navigation", {
          name: "Разделы справочника",
        });
        assert.equal(await shortcuts.getByRole("link").count(), 4);
        assert.equal(
          await shortcuts
            .getByRole("list")
            .evaluate(
              (list) =>
                getComputedStyle(list).gridTemplateColumns.split(" ").length
            ),
          columns
        );
        const hero = page.getByRole("region", { name: /Справочник кампуса/ });
        assert.equal(await hero.evaluate(section => getComputedStyle(section).backgroundImage), "none");
        const iconRadii = await shortcuts.locator(".canon-home-shortcut-icon").evaluateAll(
          icons => icons.map(icon => getComputedStyle(icon).borderRadius)
        );
        assert.equal(iconRadii.length, 4);
        assert.equal(new Set(iconRadii).size, 1);
        assert.equal(await page.locator(".atlas-metric-card details").count(), 0);
        await hero
          .getByText("Единый ИИ-агент для медиакоманд", { exact: true })
          .waitFor();
        const search = hero.getByRole("combobox", { name: "Поиск по сайту" });
        await search.waitFor();
        assert.equal(
          await search.getAttribute("placeholder"),
          "Поиск по сайту"
        );
        const searchButton = hero.getByRole("button", { name: "Найти" });
        const colors = await searchButton.evaluate((button) => {
          const { backgroundColor, color } = getComputedStyle(button);
          return { backgroundColor, color };
        });
        const foreground = luminance(colors.color);
        const background = luminance(colors.backgroundColor);
        const contrast =
          (Math.max(foreground, background) + 0.05) /
          (Math.min(foreground, background) + 0.05);
        assert.ok(
          contrast >= 4.5,
          `Search button text contrast: ${contrast.toFixed(2)}`
        );
        if (width === 1440) {
          await search.fill("Запросы вузам");
          await page
            .getByRole("option", { name: "Запросы вузам", exact: true })
            .waitFor();
          await page.keyboard.press("Escape");
          assert.equal(await search.getAttribute("aria-expanded"), "false");
        }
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
        for (const title of ["Статья", "Сценарий ролика"]) {
          assert.equal(
            await page.getByRole("button", { name: new RegExp(title) }).count(),
            1
          );
        }
        const interviews = page.getByRole("button", {
          name: /Подготовить вопросы для интервью/,
        });
        assert.equal(await interviews.isVisible(), false);
        await page.getByText("Другие форматы", { exact: true }).click();
        for (const title of [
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
