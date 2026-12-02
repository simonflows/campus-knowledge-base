import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

const origin = process.env.CAMPUS_QA_ORIGIN || "http://127.0.0.1:8080";

test("quick links keep their pointer targets across dividers and section links share an alignment edge", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.goto(origin);
      const tiles = page.locator(".canon-home-shortcuts > ul > li");
      await tiles.first().scrollIntoViewIfNeeded();
      for (const theme of ["light", "dark"]) {
        await page.evaluate((theme) => {
          document.documentElement.classList.remove("dark", "light");
          document.documentElement.classList.add(theme);
        }, theme);
        for (const tile of await tiles.all()) {
          const hits = await tile.evaluate((li) => {
            const b = li.getBoundingClientRect();
            const link = li.querySelector("a");
            const cx = b.x + b.width / 2;
            const cy = b.y + b.height / 2;
            return [[b.left + 1, cy], [b.right - 1, cy], [cx, b.top + 1], [cx, b.bottom - 1]].map(
              ([x, y]) => document.elementFromPoint(x, y)?.closest("a") === link
            );
          });
          assert.ok(hits.every(Boolean), `Pointer gap at ${width}px, ${theme}`);
        }
      }
      const residents = page.getByRole("link", { name: "Все вузы и лаборатории" });
      const heading = page.getByRole("heading", { name: "Вузы-резиденты", exact: true });
      const passport = page.getByRole("link", { name: "Паспорт и источники", exact: true });
      const [a, h, b] = await Promise.all([residents.boundingBox(), heading.boundingBox(), passport.boundingBox()]);
      assert.ok(a && h && b);
      if (width > 1000) {
        assert.ok(Math.abs(a.x + a.width - b.x - b.width) < 2);
        assert.ok(Math.abs(a.y + a.height / 2 - h.y - h.height / 2) < 3);
      } else {
        assert.ok(a.x >= 0 && a.x + a.width <= width);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test("campus figures highlight in place and respect both motion preferences", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const modes = [
      {
        theme: "light",
        reducedMotion: "no-preference",
        canon: false,
        touch: false,
      },
      {
        theme: "dark",
        reducedMotion: "no-preference",
        canon: false,
        touch: false,
      },
      { theme: "light", reducedMotion: "reduce", canon: false, touch: false },
      {
        theme: "light",
        reducedMotion: "no-preference",
        canon: true,
        touch: false,
      },
      {
        theme: "light",
        reducedMotion: "no-preference",
        canon: false,
        touch: true,
      },
    ] as const;
    for (const mode of modes) {
      const page = await browser.newPage({
        viewport: { width: mode.touch ? 320 : 1440, height: 900 },
        hasTouch: mode.touch,
        isMobile: mode.touch,
        reducedMotion: mode.reducedMotion,
      });
      await page.addInitScript(({ theme, canon }) => {
        localStorage.setItem("canon-appearance", theme);
        if (canon) localStorage.setItem("canon-motion", "off");
      }, mode);
      await page.goto(origin);
      await page.waitForFunction(({ theme, canon }) => {
        const root = document.documentElement;
        return (
          root.classList.contains(theme) &&
          root.dataset.motion === (canon ? "off" : "auto")
        );
      }, mode);
      const grid = page.locator(".canon-home-metrics");
      const first = grid.locator(".atlas-metric-card").first();
      const second = grid.locator(".atlas-metric-card").nth(1);
      const number = first.locator(".canon-metric-number");
      await first.scrollIntoViewIfNeeded();
      await page.evaluate(() => document.fonts.ready);
      const values = () =>
        grid.evaluate((grid) => {
          const bounds = grid.getBoundingClientRect();
          return Array.from(
            grid.querySelectorAll(".canon-metric-number"),
            (number) => {
              const rect = number.getBoundingClientRect();
              return [
                number.textContent,
                rect.left - bounds.left,
                rect.top - bounds.top,
                rect.width,
                rect.height,
              ] as const;
            }
          );
        });
      const before = await values();
      assert.equal(before.length, 8);
      if (!mode.touch) {
        assert.ok(
          Math.max(...before.map((value) => value[2])) -
            Math.min(...before.map((value) => value[2])) <
            1
        );
      }

      const initial = await first.evaluate((element) => {
        const number = element.querySelector(".canon-metric-number")!;
        number.addEventListener("transitionrun", (event) => {
          if ((event as TransitionEvent).propertyName === "color")
            number.setAttribute("data-probe-color-motion", "");
        });
        return {
          surface: getComputedStyle(element).backgroundColor,
          color: getComputedStyle(number).color,
          cursor: getComputedStyle(element).cursor,
          tabIndex: element.tabIndex,
        };
      });
      const siblingSurface = await second.evaluate(
        (element) => getComputedStyle(element).backgroundColor
      );
      assert.equal(initial.tabIndex, -1);
      assert.match(initial.cursor, /^(auto|default)$/);

      if (mode.touch) {
        await number.tap();
        assert.equal(
          await first.evaluate(
            (element) => getComputedStyle(element).backgroundColor
          ),
          initial.surface
        );
        assert.equal(
          await number.evaluate((element) => getComputedStyle(element).color),
          initial.color
        );
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        );
      } else {
        await number.hover();
        await page.waitForFunction(
          ({ color, surface }) => {
            const card = document.querySelector(
              ".canon-home-metrics .atlas-metric-card"
            )!;
            const value = card.querySelector(".canon-metric-number")!;
            return (
              getComputedStyle(value).color !== color &&
              getComputedStyle(card).backgroundColor !== surface
            );
          },
          { color: initial.color, surface: initial.surface },
          { timeout: 2500 }
        );
        assert.equal(
          await second.evaluate(
            (element) => getComputedStyle(element).backgroundColor
          ),
          siblingSurface
        );
        assert.equal(
          await number.evaluate((element) =>
            element.hasAttribute("data-probe-color-motion")
          ),
          !mode.canon && mode.reducedMotion === "no-preference"
        );
      }
      assert.deepEqual(await values(), before);

      if (!mode.touch) {
        const source = page.getByRole("link", {
          name: "Паспорт и источники",
          exact: true,
        });
        await source.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.ok(
          await source.evaluate(
            (element) =>
              element.matches(":focus-visible") &&
              parseFloat(getComputedStyle(element).outlineWidth) >= 2
          )
        );
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
