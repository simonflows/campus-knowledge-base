import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

const origin = process.env.CAMPUS_QA_ORIGIN || "http://localhost:8080";

test(
  "catalog navigation preserves keyboard focus and the mounted tree",
  { timeout: 35_000 },
  async () => {
    const browser = await chromium.launch({
      channel: process.env.CAMPUS_QA_CHROME_CHANNEL || "chrome",
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      await page.goto(`${origin}/knowledge`);
      const tree = page.getByRole("navigation", {
        name: "Разделы справочника",
      });
      const universities = tree.getByRole("button", {
        name: "Вузы-резиденты",
        exact: true,
      });

      await tree.evaluate((element) => {
        element.dataset.browserCheck = "mounted";
      });
      await universities.focus();
      await universities.press("Enter");
      await page.waitForURL(/folder=/);
      await page.waitForLoadState("networkidle");
      assert.equal(await tree.getAttribute("data-browser-check"), "mounted");
      assert.equal(
        await universities.evaluate(
          (element) => document.activeElement === element
        ),
        true
      );

      await page.setViewportSize({ width: 320, height: 850 });
      const toggle = page.getByRole("button", { name: "Разделы базы знаний" });
      await toggle.press("Enter");
      const campus = tree.getByRole("button", {
        name: "О кампусе",
        exact: true,
      });
      await campus.focus();
      await campus.press("Enter");
      await page.waitForURL(/folder=00_campus/);
      assert.equal(
        await toggle.evaluate((element) => document.activeElement === element),
        true
      );
      assert.equal(await tree.isVisible(), false);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        ),
        true
      );

      const card = page
        .getByRole("button", { name: /^Открыть карточку:/ })
        .first();
      await card.focus();
      await card.press("Enter");
      const results = page.getByRole("region", {
        name: "Карточки справочника",
      });
      const back = results.getByRole("button", { name: "К списку папки" });
      await back.waitFor();
      assert.equal(
        await results.evaluate((element) => document.activeElement === element),
        true
      );
      await back.press("Enter");
      const restored = await page.waitForFunction(() =>
        document.activeElement?.hasAttribute("data-knowledge-card")
      );
      assert.equal(await restored.jsonValue(), true);
    } finally {
      await browser.close();
    }
  }
);

test("folder actions share one size and folder navigation stays separate at staff and guest access levels", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      viewport: { width: 1032, height: 900 },
    });
    const preview = process.env.CAMPUS_QA_ORIGIN || "http://127.0.0.1:8080";
    const url = preview + "/knowledge?folder=00_campus";
    await page.goto(url);
    const toolbar = page.locator(".data-index-toolbar");
    const add = toolbar.getByRole("button", {
      name: "Добавить карточку",
      exact: true,
    });
    const parse = toolbar.getByRole("link", { name: "Разобрать документ" });
    const overview = toolbar.getByRole("navigation", { name: "Обзор кампуса" });
    await overview.waitFor();
    assert.equal(await add.count(), 0);
    assert.equal(await parse.count(), 0);
    await overview
      .getByRole("button", { name: "Паспорт кампуса" })
      .press("Enter");
    await page.waitForURL(/card=campus-passport/);
    await page.goto(preview + "/login?next=/knowledge");
    await page
      .getByLabel("Роль", { exact: true })
      .selectOption("university_pr");
    await page
      .getByRole("button", { name: /^Войти под ролью:/ })
      .first()
      .click();
    await page.waitForURL((url) => url.pathname === "/knowledge");
    for (const width of [1032, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const folder of ["00_campus", "01_universities/susu"]) {
        await page.goto(
          preview + "/knowledge?folder=" + encodeURIComponent(folder)
        );
        await parse.waitFor();
        const measurements = await Promise.all(
          [add, parse].map((link) =>
            link.evaluate((el) => {
              const rect = el.getBoundingClientRect();
              return {
                x: rect.x,
                y: rect.y,
                h: rect.height,
                w: rect.width,
                inset: getComputedStyle(el).paddingInlineStart,
                gap: getComputedStyle(el).gap,
                icon: el.querySelector("svg")!.getBoundingClientRect().width,
              };
            })
          )
        );
        const [first, second] = measurements;
        assert.equal(first.h, second.h);
        assert.equal(first.inset, second.inset);
        assert.equal(first.gap, second.gap);
        assert.equal(first.icon, second.icon);
        if (width === 1032) assert.equal(first.y, second.y);
        assert.ok(
          first.h >= 44 && first.x >= 0 && second.x + second.w <= width
        );
        const nav = toolbar.getByRole("navigation", {
          name: folder === "00_campus" ? "Обзор кампуса" : "Разделы вуза",
        });
        const navBox = await nav.boundingBox();
        assert.ok(
          navBox && navBox.y > Math.max(first.y + first.h, second.y + second.h)
        );
        assert.equal(await parse.getAttribute("href"), "/knowledge/import");
      }
    }
    await page.goto(url);
    await overview.getByRole("button", { name: "Показатели" }).press("Enter");
    await page.waitForURL(
      (url) =>
        url.searchParams.get("folder") === "03_custom/canon-roadmap-indicator"
    );
  } finally {
    await browser.close();
  }
});

test("fact-check disclosures animate both directions and respect motion settings", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      viewport: { width: 1032, height: 900 },
    });
    await page.goto(origin + "/check");
    for (const name of ["Контрольные точки", "Уровни замечаний"]) {
      const summary = page.locator("summary").filter({ hasText: name });
      await summary.scrollIntoViewIfNeeded();
      for (const opening of [true, false]) {
        const sample = await summary.evaluate(async (el) => {
          const panel = el.parentElement!;
          const before = panel.getBoundingClientRect().height;
          (el as HTMLElement).click();
          const sizes = [before];
          for (let i = 0; i < 24; i++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            sizes.push(panel.getBoundingClientRect().height);
          }
          return sizes;
        });
        assert.ok(new Set(sample).size > 3, name + " has intermediate heights");
        assert.equal(sample.at(-1)! > sample[0], opening);
      }
    }
    const summary = page
      .locator("summary")
      .filter({ hasText: "Уровни замечаний" });
    for (const mode of ["system", "manual"]) {
      if (mode === "system")
        await page.emulateMedia({ reducedMotion: "reduce" });
      else {
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page.evaluate(() => {
          document.documentElement.dataset.motion = "off";
        });
      }
      const duration = await summary.evaluate(
        (el) =>
          getComputedStyle(el.parentElement!, "::details-content")
            .transitionDuration
      );
      assert.ok(duration.split(",").every((time) => parseFloat(time) === 0));
      await summary.press("Enter");
      assert.equal(
        await summary.evaluate(
          (el) => (el.parentElement as HTMLDetailsElement).open
        ),
        true
      );
      await summary.press("Enter");
    }
  } finally {
    await browser.close();
  }
});

test("the distribution link belongs to the analytics header on desktop and mobile", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const preview = process.env.CAMPUS_QA_ORIGIN || "http://127.0.0.1:8080";
    const page = await browser.newPage();
    await page.goto(preview + "/login?next=/analytics");
    await page
      .getByLabel("Роль", { exact: true })
      .selectOption("university_pr");
    await page
      .getByRole("button", { name: /^Войти под ролью:/ })
      .first()
      .click();
    await page.waitForURL((url) => url.pathname === "/analytics");
    const header = page.locator('header[aria-labelledby="analytics-title"]');
    const action = header.getByRole("link", { name: "Где рассказать" });
    await action.waitFor();
    for (const width of [1440, 1032, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const link = (await action.boundingBox())!;
      const title = (await header.getByRole("heading").boundingBox())!;
      assert.ok(link.x >= 0 && link.x + link.width <= width);
      if (width >= 1032) assert.ok(link.x >= title.x + title.width);
      else assert.ok(link.y >= title.y + title.height);
    }
    await action.press("Enter");
    await page.getByRole("heading", { name: "Где рассказать" }).waitFor();
  } finally {
    await browser.close();
  }
});
