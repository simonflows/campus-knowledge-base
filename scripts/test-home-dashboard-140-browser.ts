import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";

const origin = process.env.CAMPUS_QA_ORIGIN ?? "http://127.0.0.1:8080";

function carousel(page: Page) {
  const residents = page.getByRole("region", { name: "Вузы-резиденты" });
  return {
    view: residents.getByRole("group", { name: "Карточки вузов" }),
    residents,
  };
}

async function showMovingCarousel(page: Page) {
  const { view } = carousel(page);
  await view.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => {
    const track = document.querySelector<HTMLElement>("#canon-resident-viewport");
    if (!track) return false;
    const rect = track.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > innerHeight) {
      track.scrollIntoView({ block: "center", behavior: "instant" });
      return false;
    }
    return track.querySelector("ul")?.style.willChange === "transform";
  }, undefined, { timeout: 8000 });
}

test("the residents shortcut moves keyboard focus to the target section", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 680 },
    });
    await page.goto(origin);
    await page
      .locator(".canon-home-shortcuts")
      .getByRole("link", { name: /Вузы-резиденты/ })
      .press("Enter");
    await page.waitForURL(/#university-heading$/);
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      "university-heading"
    );
    await page.keyboard.press("Tab");
    assert.equal(
      await page
        .getByRole("link", { name: "Все вузы и лаборатории" })
        .evaluate((element) => document.activeElement === element),
      true
    );
  } finally {
    await browser.close();
  }
});

test(
  "the resident carousel advances through all seven cards and wraps without a visual jump",
  { timeout: 55_000 },
  async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      await page.goto(origin);
      const { view, residents } = carousel(page);
      assert.equal(await residents.getByRole("button").count(), 0);
      assert.equal(await residents.getByText(/\d+ из \d+/).count(), 0);
      await view.scrollIntoViewIfNeeded();
      const links = view.getByRole("link");
      const ids = await links.evaluateAll((elements) =>
        elements.map((link) =>
          new URL((link as HTMLAnchorElement).href).searchParams.get("folder")
        )
      );
      assert.deepEqual(
        ids,
        ["susu", "csu", "midis", "susmu", "sursau", "mgtu", "suspgu"].map(
          (id) => "01_universities/" + id
        )
      );

      const sample = () =>
        view.evaluate(
          (track) =>
            track.getBoundingClientRect().left -
            track.querySelector("li")!.getBoundingClientRect().left
        );
      await page.waitForFunction(() => {
        const track = document.querySelector("#canon-resident-viewport")!;
        return (
          track.getBoundingClientRect().left -
            track.querySelector("li")!.getBoundingClientRect().left >
          1
        );
      });
      const positions = [await sample()];
      for (let i = 0; i < 6; i++) {
        await page.waitForTimeout(100);
        positions.push(await sample());
      }
      for (let i = 1; i < positions.length; i++) {
        const delta = positions[i] - positions[i - 1];
        assert.ok(
          delta > 0 && delta < 45,
          "Motion is continuous at reading speed"
        );
      }

      await view.focus();
      const cycle = await view.evaluate((track) => {
        const original = track.querySelector("[data-resident-id]")!;
        const copy = track.querySelector("[data-resident-copy]")!;
        const width =
          copy.getBoundingClientRect().left -
          original.getBoundingClientRect().left;
        track.scrollLeft = width - 18;
        return width;
      });
      assert.ok((await sample()) >= cycle - 20);
      await view.evaluate((el) => (el as HTMLElement).blur());
      const seam = await view.evaluate(
        (track) =>
          new Promise<number>((resolve, reject) => {
            const left = track.getBoundingClientRect().left;
            let previous =
              left - track.querySelector("li")!.getBoundingClientRect().left;
            const deadline = performance.now() + 2500;
            const original = track.querySelector("[data-resident-id]")!;
            const copy = track.querySelector("[data-resident-copy]")!;
            const cycleWidth =
              copy.getBoundingClientRect().left -
              original.getBoundingClientRect().left;
            const timer = window.setInterval(() => {
              const current = left - original.getBoundingClientRect().left;
              if (current < previous) {
                clearInterval(timer);
                resolve(current + cycleWidth - previous);
              } else if (performance.now() > deadline) {
                clearInterval(timer);
                reject(new Error("Track did not wrap"));
              }
              previous = current;
            }, 16);
          })
      );
      assert.ok(
        seam >= -1 && seam < 12,
        "Matching cards meet without a visual jump"
      );
    } finally {
      await browser.close();
    }
  }
);

for (const interaction of ["vertical wheel", "pointer focus"] as const) {
  test(`the resident carousel keeps moving after ${interaction}`, async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(origin);
      const { view } = carousel(page);
      await showMovingCarousel(page);
      const box = await view.boundingBox();
      assert.ok(box);
      if (interaction === "vertical wheel") {
        await view.hover();
        await view.evaluate(el => {
          el.addEventListener("wheel", () => { el.dataset.wheelReceived = "yes"; }, { once: true });
        });
        await page.mouse.wheel(0, 40);
        await page.waitForFunction(() => document.querySelector<HTMLElement>("#canon-resident-viewport")?.dataset.wheelReceived === "yes");
      } else {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height - 2);
        assert.ok(await view.evaluate(el => el === document.activeElement));
      }
      const first = view.locator("li").first();
      const before = (await first.boundingBox())!.x;
      await page.waitForTimeout(600);
      assert.ok(before - (await first.boundingBox())!.x > 12, interaction);
      if (interaction === "pointer focus")
        assert.ok(await view.evaluate(el => el === document.activeElement));
    } finally {
      await browser.close();
    }
  });
}

test(
  "the carousel stops for horizontal interaction, keyboard focus and motion preferences",
  { timeout: 55_000 },
  async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      await page.goto(origin);
      const { view } = carousel(page);
      await view.scrollIntoViewIfNeeded();

      const position = () =>
        view.evaluate(
          (track) => track.querySelector("li")!.getBoundingClientRect().left
        );
      async function expectStill(reason: string) {
        const before = await position();
        await page.waitForTimeout(450);
        assert.equal(await position(), before, reason);
      }

      await view.hover();
      const hoverStart = await position();
      const bounds = await view.boundingBox();
      assert.ok(bounds);
      for (let step = 0; step < 3; step++) {
        await page.mouse.move(bounds.x + bounds.width * (0.25 + 0.15 * step), bounds.y + bounds.height / 2);
        await page.waitForTimeout(1050);
      }
      const hoverTravel = hoverStart - (await position());
      assert.ok(
        hoverTravel >= 90 && hoverTravel < 220,
        "Cards keep moving under the pointer"
      );
      await page.mouse.move(0, 0);
      await page.waitForFunction(() => {
        const track = document.getElementById("canon-resident-viewport")!;
        return (
          track.querySelector("li")!.getBoundingClientRect().left <
          track.getBoundingClientRect().left - 1
        );
      });
      await view.focus();
      await page.waitForTimeout(500);
      await expectStill("keyboard focus stops rotation");
      await view.evaluate((element) => (element as HTMLElement).blur());

      await view.hover();
      await page.mouse.wheel(260, 0);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(500);
      await expectStill(
        "a recent manual scroll stops rotation after the pointer leaves"
      );

      await page.emulateMedia({ reducedMotion: "reduce" });
      await expectStill("the browser motion preference stops rotation");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => {
        document.documentElement.dataset.motion = "off";
      });
      await expectStill("the app motion preference stops rotation");
      await page.evaluate(() => {
        document.documentElement.dataset.motion = "auto";
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expectStill("a hidden document stops rotation");
    } finally {
      await browser.close();
    }
  }
);

test("moving cards keep their mouse, middle-click and keyboard destinations", { timeout: 55_000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const button of ["left", "middle"] as const) {
      const page = await browser.newPage({ viewport: { width: 1032, height: 900 } });
      const { view } = carousel(page);
      const pressed: { href: string; copy: boolean }[] = [];
      await page.exposeFunction("recordResidentPress", (href: string, copy: boolean) => {
        pressed.push({ href, copy });
      });
      await page.goto(origin);
      await showMovingCarousel(page);
      if (button === "middle") {
        await page.getByRole("link", { name: "Все вузы и лаборатории" }).press("Tab");
        assert.ok(await view.evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
        await view.evaluate((track) => {
          const cycle =
            track.querySelector("[data-resident-copy]")!.getBoundingClientRect()
              .left - track.querySelector("li")!.getBoundingClientRect().left;
          track.scrollLeft = cycle - 100;
          (track as HTMLElement).blur();
        });
      }
      const point = await view.evaluate((track, copy) => {
        const rect = track.getBoundingClientRect();
        const links = Array.from(track.querySelectorAll<HTMLAnchorElement>(
          copy ? "li[data-resident-copy] a" : "li:not([data-resident-copy]) a"
        ));
        const targets = links.map(link => {
          const card = link.getBoundingClientRect();
          const left = Math.max(card.left, rect.left);
          const right = Math.min(card.right, rect.right);
          return { width: right - left, x: (left + right) / 2, href: link.href };
        }).sort((a, b) => b.width - a.width);
        return { ...targets[0], y: rect.y + rect.height / 2 };
      }, button === "middle");
      assert.ok(point.width > 80, "Click an actual visible card in the moving sequence");
      await view.evaluate(track => {
        track.addEventListener("pointerdown", event => {
          const link = (event.target as Element).closest("a");
          const record = (window as unknown as { recordResidentPress(href: string, copy: boolean): void }).recordResidentPress;
          if (link) record(link.href, Boolean(link.closest("[data-resident-copy]")));
        }, { capture: true, once: true });
      });
      const next =
        button === "middle"
          ? page.context().waitForEvent("page")
          : Promise.resolve(page);
      await page.mouse.click(point.x, point.y, { button, delay: 120 });
      const destination = await next;
      await destination.waitForURL(point.href);
      assert.deepEqual(pressed.at(-1), { href: point.href, copy: button === "middle" });
      await destination.locator(".data-index-toolbar h2").waitFor();
      if (button === "middle") await destination.close();
      else {
        await page.goBack();
        await view.waitFor();
        await page.waitForFunction(href => document.activeElement?.closest("a")?.href === href, point.href);
      }
      await page.close();
    }
    const keyboardPage = await browser.newPage({ viewport: { width: 1032, height: 900 } });
    await keyboardPage.goto(origin);
    const keyboardView = carousel(keyboardPage).view;
    await showMovingCarousel(keyboardPage);
    const link = keyboardView.getByRole("link").nth(4);
    await keyboardView.press("Home");
    for (let index = 0; index < 4; index++) await keyboardPage.keyboard.press("ArrowRight");
    assert.ok(await link.evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
    const href = await link.getAttribute("href");
    await keyboardPage.keyboard.press("Enter");
    await keyboardPage.waitForURL(new URL(href!, origin).href);
    await keyboardPage.goBack();
    await keyboardPage.waitForFunction(() => document.activeElement?.matches(".atlas-uni-link:focus-visible"));
    assert.ok(await link.evaluate(el => el === document.activeElement));
  } finally {
    await browser.close();
  }
});

test(
  "the carousel supports keyboard navigation and native touch",
  { timeout: 45_000 },
  async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 850 },
        hasTouch: true,
        isMobile: true,
      });
      await page.goto(origin);
      const { view } = carousel(page);
      assert.equal(
        await view.count(),
        1,
        "The residents have a carousel viewport"
      );
      const links = view.getByRole("link");
      assert.equal(await links.count(), 7);
      assert.match(
        (await links.nth(2).getAttribute("href")) ?? "",
        /folder=01_universities%2Fmidis/
      );
      await showMovingCarousel(page);
      const mobileStart = (await links.first().boundingBox())!.x;
      await page.waitForTimeout(600);
      assert.ok(mobileStart - (await links.first().boundingBox())!.x > 12);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await view.press("End");
      assert.equal(
        await links.last().evaluate((el) => document.activeElement === el),
        true
      );
      await links.last().press("Home");
      assert.equal(
        await links.first().evaluate((el) => document.activeElement === el),
        true
      );
      await links.first().focus();
      await links.first().press("ArrowRight");
      assert.equal(
        await links
          .nth(1)
          .evaluate((element) => document.activeElement === element),
        true
      );

      await links.nth(1).press("Home");
      await links.first().blur();
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const box = await view.boundingBox();
      assert.ok(box);
      const cdp = await page.context().newCDPSession(page);
      const y = Math.round(box.y + box.height / 2);
      const start = Math.round(box.x + box.width - 30);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: start, y }],
      });
      for (let distance = 25; distance <= 250; distance += 25) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: start - distance, y }],
        });
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await page.waitForFunction(
        () =>
          (document.querySelector('[aria-label="Карточки вузов"]')
            ?.scrollLeft ?? 0) > 160
      );
      await page.waitForTimeout(300);
      assert.equal(await view.locator("ul").evaluate(list => list.style.transform), "");
      await page.waitForFunction(() => document.querySelector<HTMLElement>(".canon-resident-list")?.style.willChange === "transform", undefined, { timeout: 5000 });
    } finally {
      await browser.close();
    }
  }
);

test(
  "the home content and source routes fit both themes",
  { timeout: 45_000 },
  async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      for (const theme of ["light", "dark"]) {
        const page = await browser.newPage({ reducedMotion: "reduce" });
        await page.addInitScript(
          (theme) => localStorage.setItem("canon-appearance", theme),
          theme
        );
        await page.goto(origin);
        await page.waitForFunction(
          (theme) => document.documentElement.classList.contains(theme),
          theme
        );

        const metrics = page.getByRole("region", {
          name: "Показатели кампуса",
        });
        const metricCards = metrics.locator(".atlas-metric-card");
        assert.equal(
          await metricCards.first().locator("svg").count(),
          0,
          "Metric values have no decorative icons"
        );
        assert.match(await metrics.innerText(), /3\s400\s+мест проживания/);
        assert.doesNotMatch(await metrics.innerText(), /8 гостиниц/);
        assert.match(
          await metrics.innerText(),
          /проектируется 40–44 лаборатории/
        );
        assert.equal(
          await metrics
            .getByRole("link", { name: "Паспорт и источники" })
            .getAttribute("href"),
          "/knowledge?card=campus-passport&version=approved"
        );

        const tools = page.getByRole("region", { name: "Рабочие инструменты" });
        await tools.getByRole("link", { name: /Запросы вузам/ }).waitFor();
        assert.equal(await tools.getByRole("link").count(), 3);
        const projects = page.getByRole("region", { name: "Проекты кампуса" });
        assert.equal(
          await projects
            .getByRole("link", { name: /Совместные проекты/ })
            .getAttribute("href"),
          "/knowledge?folder=02_joint"
        );
        assert.equal(
          await projects
            .getByRole("link", { name: /Проекты АНО «РИОН»/ })
            .getAttribute("href"),
          "/knowledge?folder=04_rio_projects"
        );
        const publishing = page.getByRole("region", {
          name: "Цифры для публикации",
        });
        assert.equal(
          await publishing
            .getByRole("link", { name: "Подготовить материал" })
            .getAttribute("href"),
          "/editor?source=campus-passport"
        );

        const { view } = carousel(page);
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          const footer = page.getByRole("navigation", {
            name: "Университеты-резиденты",
          });
          const residentRows = await footer
            .getByRole("link")
            .evaluateAll((links) =>
              links.map((link) => ({
                x: link.getBoundingClientRect().x,
                y: link.getBoundingClientRect().y,
              }))
            );
          assert.equal(residentRows.length, 7);
          assert.equal(new Set(residentRows.map((row) => row.x)).size, 1);
          assert.ok(
            residentRows.every((row, i) => !i || row.y > residentRows[i - 1].y)
          );
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth
            ),
            `${theme} ${width}px`
          );
          assert.ok(
            await view.evaluate(
              (element) => element.scrollWidth > element.clientWidth
            ),
            `${theme} ${width}px carousel`
          );
        }

        const cards = await tools
          .getByRole("link")
          .evaluateAll((links) =>
            links.map((link) => Math.round(link.getBoundingClientRect().width))
          );
        assert.equal(
          new Set(cards).size,
          1,
          "The three tools have equal widths"
        );
        assert.deepEqual(await metricCards.locator("dt").allTextContents(), [
          "Площадь объектов",
          "Финансирование",
          "Этапы ввода",
          "Проживание и учёба",
        ]);
        const investors = metricCards.filter({ hasText: "Финансирование" });
        assert.match(
          (await investors.innerText()).replace(/\s+/g, " "),
          /16,75 млрд ₽ до 34,6 млрд ₽/
        );
        const stages = metricCards.filter({ hasText: "Этапы ввода" });
        assert.deepEqual(await stages.locator(".atlas-home-metric-part").allTextContents(), [
          "2024 1-я очередь", "2026 2-я очередь", "2027–2028 3-я очередь"
        ]);
        assert.equal(await metrics.getByRole("region", { name: "Этапы ввода" }).count(), 0);
        const research = metrics.getByRole("region", { name: "Лаборатории и продуктовый портфель" });
        assert.match(await research.innerText(), /12 с партнёрами, ~20 на согласовании/);
        assert.match(await research.innerText(), /8 программ, 83–84 решения/);
        assert.match(await research.innerText(), /Документ-основание пока не указан/);

        for (const size of ["standard", "large"]) {
          await page.evaluate(size => { document.documentElement.dataset.textSize = size; }, size);
          for (const width of [320, 390, 600, 768, 921, 1032, 1280, 1440, 1518, 1840]) {
            await page.setViewportSize({ width, height: 900 });
            await page.waitForFunction(w => innerWidth === w, width);
            await page.evaluate(async () => {
              await document.fonts.ready;
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            });
            const values = await metricCards.evaluateAll(cards => cards.flatMap(card => {
              const bounds = card.getBoundingClientRect();
              return Array.from(card.querySelectorAll(".canon-metric-number")).map((number, index) => {
                const unit = number.nextElementSibling!;
                const rect = number.getBoundingClientRect();
                const style = getComputedStyle(number);
                const range = document.createRange();
                range.selectNodeContents(number);
                return {
                  index,
                  cardTop: bounds.top,
                  numberTop: rect.top,
                  numberBottom: rect.bottom,
                  numberRight: rect.right,
                  numberLeft: rect.left,
                  unitTop: unit.getBoundingClientRect().top,
                  insetAfterUnit: bounds.bottom - unit.getBoundingClientRect().bottom,
                  tilePadding: parseFloat(getComputedStyle(card).paddingBottom),
                  tileWidth: bounds.width,
                  style: [style.fontFamily, style.fontSize, style.fontWeight, style.color, style.lineHeight].join("|"),
                  secondary: parseFloat(getComputedStyle(unit).fontSize) < parseFloat(style.fontSize),
                  fits: range.getClientRects().length === 1 && [number, unit].every(el => {
                    const text = document.createRange();
                    text.selectNodeContents(el);
                    return Array.from(text.getClientRects()).every(line =>
                      line.left >= bounds.left - 1 && line.right <= bounds.right + 1
                    );
                  })
                };
              });
            }));
            const layout = [theme, size, width].join(" / ");
            assert.equal(values.length, 8, layout);
            assert.equal(new Set(values.map(value => value.style)).size, 1, layout);
            assert.ok(values.every(value => value.secondary && value.fits), layout);
            assert.ok(values.every(value => value.unitTop >= value.numberBottom), layout);
            if (width >= 1440) {
              assert.ok(values.every((v, i) => !i || v.numberLeft >= values[i - 1].numberRight), layout);
              assert.ok(Math.max(...values.map(v => v.numberTop)) - Math.min(...values.map(v => v.numberTop)) < 1, layout);
              assert.ok(Math.max(...values.map(v => v.unitTop)) - Math.min(...values.map(v => v.unitTop)) < 1, layout);
              assert.ok(values.every(v => v.insetAfterUnit <= v.tilePadding + 1), layout);
              assert.ok(values[0].tileWidth < 0.8 * values[1].tileWidth, layout);
              const notes = await research.locator(".canon-research-topics > div").evaluateAll(columns =>
                columns.map(col => ({ x: col.getBoundingClientRect().left, y: col.getBoundingClientRect().top, text: col.textContent }))
              );
              assert.equal(notes.length, 2, layout);
              assert.ok(notes[1].x > width * 0.5 && notes[1].y === notes[0].y, layout);
              assert.match(notes[1].text ?? "", /8 программ, 83–84 решения/);
            }
            assert.ok(await research.evaluate(el => {
              const r = el.getBoundingClientRect();
              const quantities = el.previousElementSibling!.getBoundingClientRect();
              return Math.abs(quantities.bottom - r.top) <= 1 && Math.abs(quantities.width - r.width) <= 1;
            }), layout);
          }
        }
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
);

test(
  "all four quick links fit at 320px with the large text setting",
  { timeout: 45_000 },
  async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      for (const theme of ["light", "dark"]) {
        const page = await browser.newPage({
          viewport: { width: 320, height: 900 },
          reducedMotion: "reduce",
        });
        await page.addInitScript(
          (theme) => localStorage.setItem("canon-appearance", theme),
          theme
        );
        await page.goto(origin);
        const shortcuts = page
          .locator(".canon-home-shortcuts")
          .getByRole("link");
        assert.equal(await shortcuts.count(), 4);

        for (const size of ["standard", "large"]) {
          if (size === "large") {
            await page.evaluate(() =>
              localStorage.setItem("canon-text-size", "large")
            );
            await page.reload();
            await page.waitForFunction(
              () => document.documentElement.dataset.textSize === "large"
            );
          }

          const overflow = await shortcuts.evaluateAll((links) =>
            links.flatMap((link) => {
              const tile = link.getBoundingClientRect();
              const overflowingText = Array.from(
                link.querySelectorAll("strong, small")
              ).filter((label) => {
                const text = document.createRange();
                text.selectNodeContents(label);
                return Array.from(text.getClientRects()).some(
                  ({ left, right }) =>
                    left < tile.left - 1 || right > tile.right + 1
                );
              });
              return overflowingText.map((label) => label.textContent);
            })
          );
          assert.deepEqual(overflow, [], `${theme}, ${size}`);
        }
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
);

test(
  "the published passport opens in the catalog and is selected in the editor",
  { timeout: 45_000 },
  async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage({ reducedMotion: "reduce" });
      await page.goto(origin);
      await page.getByRole("link", { name: "Паспорт и источники" }).click();
      await page.waitForURL(/card=campus-passport&version=approved/);
      await page
        .getByRole("heading", { name: /Паспорт кампуса «Южный Урал»/ })
        .waitFor();
      assert.match(
        await page
          .getByText(/8 гостиниц на 3 400 мест/)
          .first()
          .innerText(),
        /3 400 мест/
      );

      assert.match(await page.locator("main").innerText(), /Этапы строительства \(3 очереди\)/);
      assert.match(await page.locator("main").innerText(), /2024\s*\/\s*2026\s*\/\s*2027–2028/);
      await page.goto(new URL("/login", origin).href);
      await page
        .getByLabel("Роль", { exact: true })
        .selectOption("university_pr");
      await page
        .getByRole("button", { name: /^Войти под ролью:/ })
        .first()
        .click();
      await page.waitForURL(/\/knowledge/);
      await page.goto(origin);
      const publishing = page.getByRole("region", {
        name: "Цифры для публикации",
      });
      await publishing
        .getByRole("link", { name: "Подготовить материал" })
        .click();
      await page.waitForURL(/\/editor\?source=campus-passport/);
      await page.getByRole("button", { name: /Пост для соцсетей/ }).click();
      const sources = page.getByText("Источники из справочника", {
        exact: true,
      });
      await sources.click();
      const passport = page.getByRole("checkbox", {
        name: /Паспорт кампуса «Южный Урал»/,
      });
      await passport.waitFor();
      assert.equal(await passport.isChecked(), true);
    } finally {
      await browser.close();
    }
  }
);
