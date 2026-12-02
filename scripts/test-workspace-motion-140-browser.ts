import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, type Locator, type Page } from "playwright-core";

const origin = process.env.CAMPUS_QA_ORIGIN || "http://127.0.0.1:8080";

async function observeMotion(page: Page) {
  await page.addInitScript(() => {
    const nativeAnimate = Element.prototype.animate;
    const active = new WeakMap<HTMLElement, Animation>();
    Element.prototype.animate = function (keyframes, options) {
      const animation = nativeAnimate.call(this, keyframes, options);
      this.dispatchEvent(
        new CustomEvent("qa-region-animation", {
          bubbles: true,
          detail: animation,
        })
      );
      return animation;
    };
    document.addEventListener("qa-region-animation", (event) => {
      const animation = (event as CustomEvent<Animation>).detail;
      if (!(animation.effect instanceof KeyframeEffect)) return;
      const frame = animation.effect.getKeyframes()[0];
      if (!frame.translate && !String(frame.transform).includes("translate"))
        return;
      const element = event.target as HTMLElement;
      active.set(element, animation);
      element.dataset.qaSlide = "started";
      void animation.finished.then(
        () => {
          if (active.get(element) === animation && element.dataset.qaSlide)
            element.dataset.qaSlide = "complete";
        },
        () => {
          if (active.get(element) === animation && element.dataset.qaSlide)
            element.dataset.qaSlide = "cancelled";
        }
      );
    });
  });
}

async function openDemoEditor(page: Page) {
  await observeMotion(page);
  await page.goto(`${origin}/login?next=/editor`);
  await page.getByLabel("Роль", { exact: true }).selectOption("university_pr");
  await page
    .getByRole("button", { name: /^Войти под ролью:/ })
    .first()
    .click();
  await page.waitForURL(/\/editor$/);
  await page.getByRole("heading", { name: "Что подготовить?" }).waitFor();
}

async function checkChangingHeight(
  control: Locator,
  direction: "grows" | "shrinks"
) {
  const [before, middle, after] = await control.evaluate(async (button) => {
    const region = document.querySelector<HTMLElement>(
      '[aria-label="Рабочее место редактора"]'
    )!;
    const footer = document.querySelector<HTMLElement>("footer")!;
    const measurements = {
      read() {
        return {
          height: region.getBoundingClientRect().height,
          footer: footer.getBoundingClientRect().top + window.scrollY,
        };
      },
    };
    const started = new Promise<Animation>((resolve, reject) => {
      const timeout = setTimeout(() => {
        region.removeEventListener("qa-region-animation", listeners.resize);
        reject(
          new Error("Switching the editor view did not animate its height")
        );
      }, 2_000);
      const listeners = {
        resize(event: Event) {
          const { detail: animation } = event as CustomEvent<Animation>;
          if (
            !(animation.effect instanceof KeyframeEffect) ||
            !animation.effect.getKeyframes()[0].blockSize
          )
            return;
          region.removeEventListener("qa-region-animation", listeners.resize);
          clearTimeout(timeout);
          resolve(animation);
        },
      };
      region.addEventListener("qa-region-animation", listeners.resize);
    });
    const before = measurements.read();
    (button as HTMLButtonElement).click();
    const animation = await started;
    await animation.ready;
    await new Promise<void>((resolve) => {
      const frame = {
        sample() {
          if (Number(animation.currentTime) >= 55) resolve();
          else requestAnimationFrame(frame.sample);
        },
      };
      requestAnimationFrame(frame.sample);
    });
    const middle = measurements.read();
    await animation.finished;
    return [before, middle, measurements.read()];
  });
  const changeSign = direction === "grows" ? 1 : -1;
  assert.ok(changeSign * (middle.height - before.height) > 5);
  assert.ok(changeSign * (after.height - middle.height) > 5);
  assert.ok(changeSign * (middle.footer - before.footer) > 5);
  assert.ok(changeSign * (after.footer - middle.footer) > 5);
  console.log(
    `Editor ${direction}: panel ${[before, middle, after].map((frame) => Math.round(frame.height)).join(" → ")}px, footer ${[before, middle, after].map((frame) => Math.round(frame.footer)).join(" → ")}px`
  );
}

test(
  "the editor slides both ways, preserves form state and respects motion preferences",
  { timeout: 60_000 },
  async () => {
    const browser = await chromium.launch({
      channel: process.env.CAMPUS_QA_CHROME_CHANNEL || "chrome",
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 900 },
      });
      await openDemoEditor(page);
      const area = page.getByRole("region", {
        name: "Рабочее место редактора",
      });
      const drafts = page.getByRole("button", {
        name: "Черновики",
        exact: true,
      });
      const editor = page.getByRole("button", {
        name: /^(Новый|Текущий) материал$/,
      });
      const draftsHeading = page.getByRole("heading", {
        name: "Черновики",
        exact: true,
      });
      const chooser = page.getByRole("heading", { name: "Что подготовить?" });
      const motionRegion = area.locator("[data-qa-slide]");
      await drafts.press("Enter");
      await draftsHeading.waitFor();
      assert.equal(
        (await area.locator("[data-qa-slide]").count()) +
          Number((await area.getAttribute("data-qa-slide")) !== null),
        1,
        "Opening Черновики should start a real translation in the editor content"
      );
      await page.waitForFunction(
        () => document.activeElement?.id === "media-drafts-title"
      );
      await area.locator("[data-qa-slide=complete]").waitFor();
      await area.evaluate((node) => {
        delete node.dataset.qaSlide;
        node
          .querySelectorAll<HTMLElement>("[data-qa-slide]")
          .forEach((item) => {
            delete item.dataset.qaSlide;
          });
      });
      await editor.press("Enter");
      await chooser.waitFor();
      assert.equal(
        (await motionRegion.count()) +
          Number((await area.getAttribute("data-qa-slide")) !== null),
        1
      );
      assert.equal(
        await editor.evaluate((item) => document.activeElement === item),
        true
      );

      await page.getByRole("button", { name: /Пост для соцсетей/ }).click();
      const field = page.getByRole("textbox").first();
      await field.fill("Локальная проверка переходов");
      await page.setViewportSize({ width: 390, height: 525 });
      await area.evaluate(async (node) => {
        await Promise.allSettled(
          node
            .getAnimations({ subtree: true })
            .filter((animation) => {
              if (!(animation.effect instanceof KeyframeEffect)) return false;
              const start = animation.effect.getKeyframes()[0];
              return Boolean(start.translate || start.blockSize);
            })
            .map((animation) => animation.finished)
        );
      });
      await checkChangingHeight(drafts, "shrinks");
      await checkChangingHeight(editor, "grows");
      await drafts.click();
      await editor.click();
      assert.equal(await field.inputValue(), "Локальная проверка переходов");
      assert.equal(await editor.getAttribute("aria-pressed"), "true");

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(
        () => matchMedia("(prefers-reduced-motion: reduce)").matches
      );
      await area.evaluate((node) => {
        delete node.dataset.qaSlide;
        node
          .querySelectorAll<HTMLElement>("[data-qa-slide]")
          .forEach((item) => {
            delete item.dataset.qaSlide;
          });
      });
      await drafts.click();
      await draftsHeading.waitFor();
      assert.equal(await motionRegion.count(), 0);
      assert.equal(await area.getAttribute("data-qa-slide"), null);

      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => {
        document.documentElement.dataset.motion = "off";
      });
      await editor.click();
      assert.equal(await field.inputValue(), "Локальная проверка переходов");
      assert.equal(await motionRegion.count(), 0);
      assert.equal(await area.getAttribute("data-qa-slide"), null);
      await page.evaluate(() => {
        document.documentElement.dataset.motion = "auto";
      });
      await drafts.click();
      await page.evaluate(() => {
        document.documentElement.dataset.motion = "off";
      });
      await area.locator("[data-qa-slide=cancelled]").waitFor();

      await editor.press("Enter");
      await page.setViewportSize({ width: 320, height: 300 });
      await drafts.evaluate((button) => {
        (button as HTMLElement).focus({ preventScroll: true });
        const bottom = button.getBoundingClientRect().bottom + window.scrollY;
        window.scrollTo({
          top: Math.max(0, bottom - window.innerHeight + 4),
          behavior: "instant",
        });
      });
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => {
          const heading = document.activeElement;
          if (heading?.id !== "media-drafts-title") return false;
          const { top, bottom } = heading.getBoundingClientRect();
          const header = document.querySelector("header.campus-header");
          return (
            top >= (header?.getBoundingClientRect().bottom ?? 0) &&
            bottom <= window.innerHeight
          );
        },
        undefined,
        { timeout: 2_000 }
      );
    } finally {
      await browser.close();
    }
  }
);

async function checkSlide(
  page: Page,
  trigger: Locator,
  region = page.locator("main [data-qa-slide]").first(),
  activation: "pointer" | "keyboard" = "pointer"
) {
  await page.locator("[data-qa-slide]").evaluateAll((nodes) => {
    nodes.forEach((node) =>
      (node as HTMLElement).removeAttribute("data-qa-slide")
    );
  });
  if (activation === "keyboard") await trigger.press("Enter");
  else await trigger.click();
  await region.waitFor({ timeout: 8_000 });
  assert.match(
    (await region.getAttribute("data-qa-slide")) ?? "",
    /^(started|complete)$/
  );
}

async function checkKeyboardRouteSlide(page: Page, trigger: Locator) {
  await checkSlide(
    page,
    trigger,
    page.locator("#main-content[data-qa-slide]"),
    "keyboard"
  );
  await page.waitForFunction(
    () => document.activeElement?.id === "main-content",
    undefined,
    { timeout: 2_000 }
  );
  await page.keyboard.press("Tab");
  assert.equal(
    await page.evaluate(() => {
      const main = document.getElementById("main-content");
      return (
        document.activeElement !== main &&
        main?.contains(document.activeElement)
      );
    }),
    true,
    "Tab should continue in the new workspace"
  );
}

test(
  "nested workspace screens use the same slide across client state and query routes",
  { timeout: 90_000 },
  async () => {
    const browser = await chromium.launch({
      channel: process.env.CAMPUS_QA_CHROME_CHANNEL || "chrome",
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 900 },
      });
      page.setDefaultTimeout(10_000);
      // The test can use the deterministic local results only.
      await page.route(
        /\/api\/(?:fact-check|analytics)(?:\?|$)/,
        async (route) => {
          if (
            route.request().method() === "POST" &&
            route.request().postDataJSON().useAi
          ) {
            await route.abort();
            return;
          }
          await route.continue();
        }
      );
      await openDemoEditor(page);
      // Let any transition from sign-in end before measuring same-page navigation.
      await page.locator("#main-content").evaluate(async (main) => {
        await Promise.allSettled(
          main.getAnimations().map((animation) => animation.finished)
        );
      });
      await checkKeyboardRouteSlide(
        page,
        page.getByRole("link", { name: "Публикации", exact: true })
      );
      await page.waitForURL(/view=library/);
      const history = page.getByRole("button", {
        name: "История",
        exact: true,
      });
      await checkSlide(
        page,
        history,
        page.locator(".desk-history[data-qa-slide]")
      );
      await page.getByRole("heading", { name: "История редакций" }).waitFor();
      await checkSlide(
        page,
        page.getByRole("button", { name: "Черновики", exact: true })
      );
      await checkKeyboardRouteSlide(
        page,
        page.getByRole("link", { name: "К выбору задачи" })
      );
      await page.getByRole("heading", { name: "Что подготовить?" }).waitFor();
      await checkKeyboardRouteSlide(
        page,
        page.getByRole("button", { name: /^Статья / })
      );
      await page.waitForURL(/view=article/);

      await page.goto(`${origin}/editor?article=demo-unavailable`);
      assert.equal(
        await page
          .locator("#main-content")
          .evaluate((main) => document.activeElement === main),
        false
      );
      await checkKeyboardRouteSlide(
        page,
        page.getByRole("link", { name: "К выбору задачи" })
      );
      await page.getByRole("heading", { name: "Что подготовить?" }).waitFor();

      await page.goto(`${origin}/analytics`);
      await checkKeyboardRouteSlide(
        page,
        page.getByRole("link", { name: "Где рассказать" })
      );
      await page.getByRole("heading", { name: "Где рассказать" }).waitFor();
      await checkKeyboardRouteSlide(
        page,
        page.getByRole("link", { name: "Аналитика кампуса" })
      );
      const examples = page.getByRole("complementary", {
        name: "Примеры запросов",
      });
      await examples.getByRole("button").first().click();
      const analyticsAi = page.getByRole("checkbox", {
        name: "Сверить отчёт с ИИ",
      });
      if (await analyticsAi.isVisible()) await analyticsAi.uncheck();
      await page.getByRole("button", { name: "Собрать аналитику" }).click();
      await checkSlide(
        page,
        page.getByRole("button", { name: "Список", exact: true })
      );

      await page.goto(`${origin}/knowledge`);
      const tree = page.getByRole("navigation", {
        name: "Разделы справочника",
      });
      const catalog = page
        .getByRole("region", { name: "Карточки справочника" })
        .and(page.locator("[data-qa-slide]"));
      await checkSlide(
        page,
        tree.getByRole("button", { name: "Вузы-резиденты", exact: true }),
        catalog
      );
      await checkSlide(
        page,
        tree.getByRole("button", { name: "О кампусе", exact: true }),
        catalog
      );
      await checkSlide(
        page,
        page.getByRole("button", { name: /^Открыть карточку:/ }).first(),
        catalog
      );
      await checkSlide(
        page,
        page.getByRole("button", { name: "К списку папки" }),
        catalog
      );

      await page.goto(`${origin}/requests`);
      await checkSlide(
        page,
        page.getByRole("button", { name: "Входящие", exact: true })
      );
      await checkSlide(
        page,
        page.getByRole("button", { name: "Отправленные", exact: true })
      );
      await checkSlide(
        page,
        page.getByRole("button", { name: "Новый запрос" })
      );

      await page.goto(`${origin}/check`);
      await page
        .getByRole("button", { name: "Пример текста", exact: true })
        .click();
      const factAi = page.getByRole("checkbox", {
        name: "Проверить текст с ИИ",
      });
      if (await factAi.isVisible()) await factAi.uncheck();
      await page
        .getByRole("button", { name: "Проверить текст", exact: true })
        .click();
      await checkSlide(
        page,
        page.getByRole("button", { name: /^Жёлтые [0-9]+/ })
      );
      await checkSlide(
        page,
        page.getByRole("button", { name: /^Все результаты [0-9]+/ })
      );

      await page.goto(`${origin}/work`);
      const work = page.getByRole("navigation", { name: "Рабочие разделы" });
      await checkSlide(
        page,
        work.getByRole("link", { name: "Подборки для публикаций" })
      );
      await checkSlide(
        page,
        work.getByRole("link", { name: "Разбор источников" })
      );
      await checkSlide(page, work.getByRole("link", { name: "Очередь" }));

      await page.goto(`${origin}/comparison`);
      await checkSlide(
        page,
        page.getByRole("tab", { name: "Полигон Yandex vs Alibaba" }),
        page.locator("#comparison-panel[data-qa-slide]")
      );
      await checkSlide(
        page,
        page.getByRole("tab", { name: "Российская архитектура" }),
        page.locator("#comparison-panel[data-qa-slide]")
      );
    } finally {
      await browser.close();
    }
  }
);
