import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { demoAccounts } from "../lib/auth";

const origin = process.env.CAMPUS_QA_ORIGIN ?? "http://127.0.0.1:8080";
const cardPath = "/knowledge?card=campus-passport";

async function signIn(page: Page, role: "ministry" | "admin") {
  await page.goto(origin + "/login?next=/knowledge");
  await page.getByLabel("Роль", { exact: true }).selectOption(role);
  const account = demoAccounts.find((account) => account.role === role)!;
  await page
    .getByRole("button", {
      name: `Войти под ролью: ${account.name}`,
      exact: true,
    })
    .click();
  await page.waitForURL((url) => url.pathname === "/knowledge");
}

test("a reader can suggest a correction without changing the published card", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(7000);
    await page.goto(origin + cardPath);
    await page
      .getByRole("heading", { name: /Паспорт кампуса/ })
      .first()
      .waitFor();
    const propose = page.getByRole("button", {
      name: "Предложить правку",
      exact: true,
    });
    assert.equal(await propose.count(), 0);
    assert.equal(
      await page
        .getByRole("button", { name: /Повторить выгрузку|Выгрузить снова/ })
        .count(),
      0
    );
    await signIn(page, "ministry");
    await page.goto(origin + cardPath);
    const form = page.locator("#edit-request");
    await propose.waitFor();
    assert.equal(await form.locator("textarea").isVisible(), false);
    await propose.press("Enter");
    const text = form.locator("textarea");
    await text.fill("Пожалуйста, уточните источник численности обучающихся.");
    const submitted: string[] = [];
    const cards = await (
      await page.request.get(origin + "/api/knowledge/cards")
    ).json();
    const passport = cards.find(
      (card: { id: string }) => card.id === "campus-passport"
    );
    assert.ok(passport);
    await page.route(
      "**/api/knowledge/cards/campus-passport/edit-requests",
      async (route) => {
        submitted.push(route.request().postDataJSON().message);
        if (submitted.length === 1) {
          await route.fulfill({
            status: 503,
            json: { error: "Сервис временно недоступен" },
          });
        } else {
          await route.fulfill({ status: 201, json: passport });
        }
      }
    );
    const send = form.getByRole("button", { name: /Отправить/ });
    await send.click();
    await page
      .getByText("Сервис временно недоступен", { exact: true })
      .first()
      .waitFor();
    assert.deepEqual(submitted, [await text.inputValue()]);
    assert.equal(await send.isEnabled(), true);
    const source = form.locator("input[type=url]");
    await form.locator("summary").press("Enter");
    await source.fill("https://example.org/campus");
    const message = await text.inputValue();
    await send.click();
    await propose.waitFor();
    assert.equal(
      submitted[1],
      message + "\nИсточник: https://example.org/campus"
    );
    assert.ok(await propose.evaluate((el) => el === document.activeElement));
    assert.equal(
      await page.getByRole("button", { name: /^Редактировать/ }).count(),
      0
    );
    await page.goto(
      origin +
        cardPath +
        "&action=request&finding=Сроки&quote=Тест#edit-request"
    );
    await text.waitFor();
    assert.match(await text.inputValue(), /Сроки[\s\S]*Тест/);
    const box = await send.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 391);
  } finally {
    await browser.close();
  }
});

test("the action bar leaves each keyboard-focused project field visible on a phone", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 650 },
      reducedMotion: "reduce",
    });
    await signIn(page, "admin");
    await page.goto(origin + "/knowledge?card=project-susu-ecomonitor");
    await page
      .getByRole("button", { name: "Редактировать карточку" })
      .press("Enter");
    await page.locator("#card-title").waitFor();
    let reachedSave = false;
    for (let step = 0; step < 100; step++) {
      await page.keyboard.press("Tab");
      const focus = await page.evaluate(() => {
        const field = document.activeElement;
        if (!(field instanceof HTMLElement)) return null;
        if (field.matches("button[type=submit]")) return { finished: true };
        if (!field.matches("input, textarea, select")) return null;
        const rect = field.getBoundingClientRect();
        const above = document.elementFromPoint(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2
        );
        return {
          obscured: !!above?.closest("[data-knowledge-card-form-actions]"),
          label: field.id,
        };
      });
      if (focus?.finished) {
        reachedSave = true;
        break;
      }
      assert.ok(
        !focus?.obscured,
        `Action bar obscures focused field ${focus?.label}`
      );
    }
    assert.ok(reachedSave, "Tab reaches Save after the project fields");
  } finally {
    await browser.close();
  }
});

test("an editor can navigate sections, cancel, and save with the initial revision", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 800 },
    });
    page.setDefaultTimeout(7000);
    await signIn(page, "admin");
    await page.goto(origin + cardPath);
    const edit = page.getByRole("button", { name: /^Редактировать/ }).first();
    await edit.press("Enter");
    const title = page.locator("#card-title");
    const original = await title.inputValue();
    assert.ok(await title.evaluate((el) => el === document.activeElement));
    const sourceSection = page
      .getByRole("navigation", { name: "Разделы формы" })
      .getByRole("link", { name: /Источники/ });
    const sectionHref = await sourceSection.getAttribute("href");
    await sourceSection.press("Enter");
    assert.equal(
      await page.evaluate(() => "#" + document.activeElement?.id),
      sectionHref
    );
    const catalogue = await (
      await page.request.get(origin + "/api/knowledge/cards")
    ).json();
    const passport = catalogue.find(
      (card: { id: string }) => card.id === "campus-passport"
    );
    assert.ok(passport);
    const writes: string[] = [];
    await page.route("**/api/knowledge/cards**", async (route) => {
      if (route.request().method() === "GET") return route.continue();
      writes.push(route.request().method());
      assert.equal(route.request().method(), "PUT");
      assert.equal(route.request().headers()["if-match"], passport.updatedAt);
      await route.fulfill({
        json: { ...passport, title: route.request().postDataJSON().title },
      });
    });
    await title.fill(original + " — тест");
    await page.getByRole("button", { name: /^(Отмена|Отменить)$/ }).click();
    await edit.waitFor();
    assert.equal(await title.isVisible(), false);
    assert.ok(await edit.evaluate((el) => el === document.activeElement));
    assert.deepEqual(writes, []);
    await edit.click();
    assert.equal(await title.inputValue(), original);
    await title.fill(original + " — проверка сохранения");
    await page.getByRole("button", { name: "Сохранить изменения" }).click();
    await edit.waitFor();
    assert.deepEqual(writes, ["PUT"]);
    assert.ok(await edit.evaluate((el) => el === document.activeElement));
  } finally {
    await browser.close();
  }
});
