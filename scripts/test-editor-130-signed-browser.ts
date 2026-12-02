import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium, type Browser, type Page } from "playwright-core";
import type { DistributionReport } from "../lib/distribution-contract";

type Accounts = {
  staff: string;
  author: string;
  otherAuthor: string;
  guest: string;
  staffResumeId: string;
};

async function openAs(browser: Browser, origin: string, cookieHeader: string) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
    reducedMotion: "reduce",
  });
  const cookies = cookieHeader.split("; ").map((pair) => {
    const equals = pair.indexOf("=");
    return {
      name: pair.slice(0, equals),
      value: pair.slice(equals + 1),
      url: origin.replace(/^http:/u, "https:") + "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax" as const,
    };
  });
  await context.addCookies(cookies);
  const page = await context.newPage();
  return { page, context };
}

async function openChoice(page: Page, origin: string, title: RegExp) {
  await page.goto(origin + "/editor");
  await page.getByRole("button", { name: title }).click();
  await page
    .getByRole("button", { name: "Написать вручную", exact: true })
    .waitFor();
}

async function verifyCopy(page: Page, expected: RegExp) {
  await page.bringToFront();
  await page
    .getByRole("button", { name: "Копировать текст", exact: true })
    .click();
  await page.getByText("Текст скопирован", { exact: true }).first().waitFor();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(clipboard.replace(/\r\n/gu, "\n"), expected);
}

async function verifyAppliedExplanation(
  page: Page,
  draftUrl: string,
  revision: number,
  original: RegExp,
  adapted: RegExp
) {
  await page.getByText("Другие действия", { exact: true }).click();
  await page
    .getByRole("button", {
      name: "Объяснить для другой аудитории",
      exact: true,
    })
    .click();
  await page.getByLabel("Аудитория", { exact: true }).fill("Абитуриенты");
  await page.getByText("Источники из справочника", { exact: true }).click();
  await page
    .getByRole("checkbox", { name: /Виртуальный тренажёр травмпункта/ })
    .check();
  await page
    .getByRole("button", { name: "Подготовить с ИИ", exact: true })
    .click();
  await page
    .getByRole("checkbox", { name: /Разрешаю передать параметры задачи/ })
    .check();
  await page
    .getByRole("button", { name: "Подготовить черновик", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Открыть результат", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Сравнение редакций", exact: true })
    .waitFor();
  const before = page.getByRole("textbox", {
    name: `Сохранённая редакция ${revision}`,
  });
  const after = page.getByRole("textbox", {
    name: "Предлагаемая редакция",
    exact: true,
  });
  assert.match(await before.inputValue(), original);
  assert.match(await after.inputValue(), adapted);
  const id = new URL(draftUrl).searchParams.get("draft");
  const current = await page.request.get(
    new URL("/api/editor/private-drafts/" + id, draftUrl).toString()
  );
  assert.equal(
    (await current.json()).revision,
    revision,
    "comparing a proposal must not save it"
  );
  const [patched] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        response.url() ===
          new URL("/api/editor/private-drafts/" + id, draftUrl).toString()
    ),
    page
      .getByRole("button", { name: "Применить предложение", exact: true })
      .click(),
  ]);
  if (!patched.ok()) {
    const body = await patched.json().catch(() => undefined);
    assert.fail(
      `PATCH proposal returned ${patched.status()} (${body?.errorCode ?? "unknown"})`
    );
  }
  await page
    .getByRole("status")
    .filter({ hasText: "Предложение применено" })
    .waitFor();
  assert.equal(new URL(page.url()).searchParams.get("draft"), id);
  await page
    .getByText(`Личный материал · редакция ${revision + 1}`, { exact: true })
    .waitFor();
}

async function verifyManualDrafts(
  browser: Browser,
  origin: string,
  owner: string,
  other: string
) {
  const { page, context } = await openAs(browser, origin, owner);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  const suffix = randomUUID();
  const postTitle = "QA личный пост " + suffix;
  const videoTitle = "QA личный сценарий " + suffix;
  await openChoice(page, origin, /Пост для соцсетей/);
  await page.getByLabel("Тема", { exact: true }).fill(postTitle);
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Проверка фактов", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Перейти без сохранения?" })
    .getByRole("button", { name: "Остаться", exact: true })
    .click();
  await page.getByLabel("Площадка", { exact: true }).fill("VK");
  assert.equal(
    await page
      .getByRole("checkbox", { name: /Разрешаю передать параметры задачи/ })
      .isVisible(),
    false
  );
  await page.getByText("Свой текст или вводные", { exact: true }).click();
  await page
    .getByLabel("Свой материал или вводные")
    .fill("Личный текст для проверки");
  await page.getByText("Источники из справочника", { exact: true }).click();
  const source = page.getByRole("checkbox", {
    name: /Виртуальный тренажёр травмпункта/,
  });
  await source.check();
  await page.getByText("Источники из справочника", { exact: true }).click();
  await page.getByRole("button", { name: "Черновики", exact: true }).click();
  await page
    .getByRole("button", { name: "Текущий материал", exact: true })
    .click();
  assert.equal(
    await page.getByLabel("Тема", { exact: true }).inputValue(),
    postTitle
  );
  await page.getByText("Источники из справочника", { exact: true }).click();
  assert.equal(await source.isChecked(), true);
  await page
    .getByRole("button", { name: "Написать вручную", exact: true })
    .click();
  assert.equal(
    await page.getByLabel("Текст поста").inputValue(),
    "Личный текст для проверки"
  );
  await page
    .getByRole("button", { name: "Сохранить черновик", exact: true })
    .click();
  await page
    .getByRole("status")
    .filter({ hasText: "Черновик сохранён" })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Сохранить черновик", exact: true })
      .isDisabled(),
    true
  );
  const post = page.url();
  assert.match(new URL(post).search, /^\?draft=media-/u);
  await page.reload();
  assert.equal(
    await page.getByLabel("Текст поста").inputValue(),
    "Личный текст для проверки"
  );
  await page.getByText("Источники и пробелы", { exact: true }).click();
  await page
    .getByRole("link", { name: /Виртуальный тренажёр травмпункта/ })
    .waitFor();
  await page.getByLabel("Текст поста").fill("Вторая редакция. МИДиС и ЮУГМУ.");
  await page
    .getByRole("button", { name: "Сохранить черновик", exact: true })
    .click();
  await page
    .getByText("Личный материал · редакция 2", { exact: true })
    .waitFor();
  await verifyCopy(page, /Вторая редакция\. МИДиС и ЮУГМУ\./u);
  await page.getByLabel("Редакция", { exact: true }).selectOption("1");
  await page
    .getByText("Личный материал · редакция 1", { exact: true })
    .waitFor();
  await verifyCopy(page, /^Личный текст для проверки$/u);
  await page.getByLabel("Редакция", { exact: true }).selectOption("");
  await page
    .getByText("Личный материал · редакция 2", { exact: true })
    .waitFor();
  await verifyAppliedExplanation(
    page,
    post,
    2,
    /Вторая редакция/u,
    /МИДиС|ЮУГМУ/u
  );

  await openChoice(page, origin, /Сценарий ролика/);
  await page.getByLabel("Тема", { exact: true }).fill(videoTitle);
  await page
    .getByRole("button", { name: "Написать вручную", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Добавить сцену", exact: true })
    .click();
  await page.getByLabel("Кадр", { exact: true }).fill("Лаборатория");
  await page
    .getByLabel("Закадровый текст или реплика")
    .fill("Совместная разработка МИДиС и ЮУГМУ.");
  await page.getByLabel("Титр", { exact: true }).fill("Два вуза");
  await page
    .getByRole("button", { name: "Сохранить черновик", exact: true })
    .click();
  await page
    .getByRole("status")
    .filter({ hasText: "Черновик сохранён" })
    .waitFor();
  const video = page.url();
  await page.reload();
  await page
    .getByText("Личный материал · редакция 1", { exact: true })
    .waitFor();
  await verifyCopy(
    page,
    /0–5 с\nКадр: Лаборатория\nРеплика: Совместная разработка МИДиС и ЮУГМУ\.\nТитр: Два вуза/u
  );

  await page.evaluate(`Object.defineProperty(navigator.clipboard, "writeText", {
    value: () => Promise.reject(new DOMException("Test permission denial", "NotAllowedError")),
    configurable: true
  })`);
  await page
    .getByRole("button", { name: "Копировать текст", exact: true })
    .click();
  const fallback = page.getByRole("textbox", { name: "Текст для копирования" });
  await fallback.waitFor();
  await page.waitForFunction(() => {
    const field = document.activeElement;
    return (
      field instanceof HTMLTextAreaElement &&
      field.selectionStart === 0 &&
      field.selectionEnd === field.value.length
    );
  });
  assert.match(
    await fallback.inputValue(),
    /Совместная разработка МИДиС и ЮУГМУ/u
  );
  await verifyAppliedExplanation(
    page,
    video,
    1,
    /Совместная разработка МИДиС и ЮУГМУ/u,
    /0–5 с\nКадр: Лаборатория/u
  );
  await context.close();

  const outsider = await openAs(browser, origin, other);
  for (const [url, title] of [
    [post, postTitle],
    [video, videoTitle],
  ]) {
    await outsider.page.goto(url);
    await outsider.page
      .getByRole("alert")
      .filter({ hasText: /Материал недоступен/ })
      .waitFor();
    assert.equal(
      await outsider.page.getByText(title, { exact: true }).count(),
      0
    );
  }
  await outsider.context.close();
}

async function verifyOriginalRetry(page: Page, origin: string) {
  const runId = randomUUID();
  const base = `${origin}/api/editor/agent/runs/${runId}`;
  const failed = {
    runId,
    runRevision: 3,
    state: "failed",
    errorCode: "step_interrupted",
    stage: "complete",
    stageLabel: "Подготовка прервана",
    skill: "post",
    attempt: 1,
  };
  await page.route(base, (route) => route.fulfill({ json: failed }));
  await page.route(base + "/retry", (route) =>
    route.fulfill({
      json: {
        ...failed,
        state: "cancelled",
        runRevision: 4,
        attempt: 2,
      },
    })
  );
  await page.goto(
    `${origin}/editor?run=${runId}&source=joint-midis-susmu-trauma`
  );
  await page.getByText("Источники из справочника", { exact: true }).click();
  const source = page.getByRole("checkbox", {
    name: /Виртуальный тренажёр травмпункта/,
    checked: true,
  });
  await source.waitFor();
  await page
    .getByRole("button", { name: "Подготовить с ИИ", exact: true })
    .click();
  await page
    .getByRole("checkbox", { name: /Разрешаю передать параметры задачи/ })
    .check();
  const [retry] = await Promise.all([
    page.waitForRequest(
      (request) =>
        request.url() === base + "/retry" && request.method() === "POST"
    ),
    page
      .getByRole("button", { name: "Повторить исходный запуск", exact: true })
      .click(),
  ]);
  const payload = retry.postDataJSON();
  assert.deepEqual(Object.keys(payload).sort(), [
    "allowModel",
    "idempotencyKey",
    "mode",
    "runRevision",
  ]);
  assert.equal(payload.runRevision, 3);
  assert.equal(payload.allowModel, true);
  await page.reload();
  await page.getByText("Источники из справочника", { exact: true }).click();
  await source.uncheck();
  await page
    .getByRole("button", { name: "Подготовить с ИИ", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Начать новый запуск", exact: true })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Повторить исходный запуск", exact: true })
      .count(),
    0
  );
  await page
    .getByRole("button", { name: "К выбору задачи", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Перейти без сохранения?" })
    .getByRole("button", { name: "Перейти", exact: true })
    .click();
}

const newsSources = {
  "midis-news": ["МИДиС", "https://midis.ru/novosti/"],
  "susu-news": ["ЮУрГУ", "https://www.susu.ru/ru/news/all"],
  "suur-cci-news": ["Южно-Уральская ТПП", "https://tpp74.ru/deystvite2/cp/"],
} as const;
const mapSources = { yandex: "Яндекс Карты", "2gis": "2ГИС" } as const;

async function checkDistributionReport(page: Page, api: string) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() === api &&
        response.request().method() === "POST" &&
        response.request().postDataJSON()?.action === "check"
    ),
    page
      .getByRole("button", { name: "Проверить площадки", exact: true })
      .click(),
  ]);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()["cache-control"], "private, no-store");
  return (await response.json()) as DistributionReport;
}

async function verifyDistributionReport(
  page: Page,
  report: DistributionReport
) {
  assert.ok(Array.isArray(report.observations));
  assert.deepEqual(
    report.observations.map(({ id }) => id).sort(),
    [...Object.keys(newsSources), ...Object.keys(mapSources)].sort()
  );
  await page.getByRole("heading", { name: "Площадки и источники" }).waitFor();

  for (const [id, [owner, url]] of Object.entries(newsSources)) {
    const observation = report.observations.find((entry) => entry.id === id);
    assert.ok(observation, id);
    assert.equal(observation.owner, owner);
    assert.equal(observation.url, url);
    assert.equal(observation.type, "news");
    assert.equal(observation.method, "page");
    assert.ok(
      observation.state === "confirmed" || observation.state === "unavailable",
      id
    );
    const card = page.locator(`#site-${id}`);
    await card.getByRole("heading", { name: owner, exact: true }).waitFor();
    const checked = card.getByText("Последняя успешная проверка", {
      exact: false,
    });
    const attempted = card.getByText("Последняя попытка", { exact: false });
    if (observation.state === "confirmed") {
      assert.ok(observation.checkedAt && observation.validUntil, id);
      assert.ok(Date.parse(observation.checkedAt) <= Date.now(), id);
      assert.ok(Date.parse(observation.validUntil) > Date.now(), id);
      assert.equal(observation.attemptedAt, undefined, id);
      await card
        .getByText("Подтверждено источником", { exact: true })
        .waitFor();
      assert.equal(
        await checked.locator("time").getAttribute("datetime"),
        observation.checkedAt
      );
      assert.equal(await attempted.count(), 0);
      assert.equal(
        await card
          .getByRole("link", { name: "Открыть источник", exact: true })
          .getAttribute("href"),
        url
      );
    } else {
      assert.equal(observation.checkedAt, undefined, id);
      assert.equal(observation.validUntil, undefined, id);
      assert.equal(observation.example, undefined, id);
      assert.ok(
        observation.attemptedAt &&
          Date.parse(observation.attemptedAt) <= Date.now(),
        id
      );
      assert.equal(
        observation.reason,
        "Источник недоступен для текущей проверки."
      );
      await card.getByText("Источник недоступен", { exact: true }).waitFor();
      await card.getByText(observation.reason, { exact: false }).waitFor();
      assert.equal(
        await attempted.locator("time").getAttribute("datetime"),
        observation.attemptedAt
      );
      assert.equal(await checked.count(), 0);
      assert.equal(
        await card
          .getByRole("link", { name: "Открыть для сверки", exact: true })
          .getAttribute("href"),
        url
      );
    }
  }

  for (const [id, owner] of Object.entries(mapSources)) {
    const observation = report.observations.find((entry) => entry.id === id);
    assert.ok(observation, id);
    assert.equal(observation.owner, owner);
    assert.equal(observation.type, "map");
    assert.equal(observation.method, "manual");
    assert.equal(observation.state, "verify");
    assert.equal(observation.checkedAt, undefined);
    assert.equal(observation.attemptedAt, undefined);
    assert.match(observation.url, /^https:\/\//u);
    const card = page.locator(`#site-${id}`);
    await card.getByRole("heading", { name: owner, exact: true }).waitFor();
    await card.getByText("Требует сверки", { exact: true }).waitFor();
    await card
      .getByText("Карточка организации · Ручная сверка", { exact: true })
      .waitFor();
    assert.equal(
      await card
        .getByRole("link", { name: "Открыть для сверки", exact: true })
        .getAttribute("href"),
      observation.url
    );
  }

  assert.equal(
    await page
      .getByText("Часть площадок не удалось проверить", { exact: true })
      .count(),
    Number(report.observations.some(({ state }) => state === "unavailable"))
  );
}

async function verifyPartialDistribution(
  page: Page,
  api: string,
  live: DistributionReport
) {
  const now = new Date();
  const partial: DistributionReport = {
    observations: live.observations.map((observation) => {
      if (observation.type === "map") return observation;
      const { id, owner, url, type, category, method } = observation;
      const source = { id, owner, url, type, category, method };
      return id === "midis-news"
        ? {
            ...source,
            state: "confirmed",
            checkedAt: now.toISOString(),
            validUntil: new Date(now.getTime() + 86_400_000).toISOString(),
            reason: "Рубрика новостей доступна.",
            next: "Сверьте порядок подачи новости.",
          }
        : {
            ...source,
            state: "unavailable",
            attemptedAt: now.toISOString(),
            reason: "Источник недоступен для текущей проверки.",
            next: "Откройте страницу вручную или повторите проверку позже.",
          };
    }),
  };
  await page.getByLabel("Аудитория", { exact: true }).selectOption("partners");
  await page
    .getByRole("button", { name: "Показать бриф", exact: true })
    .click();
  await page.getByRole("heading", { name: "Перед проверкой" }).waitFor();
  await page.route(
    api,
    (route) =>
      route.fulfill({
        headers: { "Cache-Control": "private, no-store" },
        json: partial,
      }),
    { times: 1 }
  );
  const report = await checkDistributionReport(page, api);
  await verifyDistributionReport(page, report);
  assert.equal(
    await page.getByText("Подтверждено источником", { exact: true }).count(),
    1
  );
  assert.equal(
    await page.getByText("Источник недоступен", { exact: true }).count(),
    2
  );
}

async function verifyDistribution(
  browser: Browser,
  origin: string,
  auth: Accounts
) {
  const url = origin + "/analytics?tab=distribution";
  const api = origin + "/api/analytics/distribution";
  const staff = await openAs(browser, origin, auth.staff);
  await staff.page.goto(origin + "/editor");
  await staff.page.getByText("Другие форматы", { exact: true }).click();
  await staff.page
    .getByRole("button", { name: /Найти, чего не хватает/ })
    .click();
  await staff.page
    .getByLabel("Тема", { exact: true })
    .fill("Тест восстановления запуска");
  await staff.page
    .getByRole("button", { name: "Собрать по источникам", exact: true })
    .click();
  const recovery = staff.page.getByRole("link", {
    name: "Открыть активный запуск",
    exact: true,
  });
  assert.equal(
    await recovery.getAttribute("href"),
    "/editor?run=" + auth.staffResumeId
  );
  await recovery.click();
  const discardBrief = staff.page.getByRole("dialog", {
    name: "Перейти без сохранения?",
    exact: true,
  });
  await discardBrief.waitFor();
  await discardBrief
    .getByRole("button", { name: "Перейти", exact: true })
    .click();
  await staff.page.waitForURL(
    (address) => address.searchParams.get("run") === auth.staffResumeId
  );
  await staff.page
    .getByRole("button", { name: "Продолжить подготовку", exact: true })
    .waitFor();
  async function verifyNavigationBlocked() {
    await staff.page
      .getByRole("status")
      .filter({ hasText: "Остановите подготовку" })
      .waitFor();
    assert.equal(
      new URL(staff.page.url()).searchParams.get("run"),
      auth.staffResumeId
    );
  }
  await staff.page
    .getByRole("button", { name: "К выбору задачи", exact: true })
    .click();
  await verifyNavigationBlocked();
  await staff.page
    .getByRole("button", { name: "Черновики", exact: true })
    .click();
  await staff.page
    .getByRole("link", { name: "Черновики статей", exact: true })
    .click();
  await verifyNavigationBlocked();
  await staff.page
    .getByRole("button", { name: "Продолжить подготовку", exact: true })
    .click();
  await staff.page
    .getByRole("button", { name: "Открыть результат", exact: true })
    .waitFor();
  await verifyOriginalRetry(staff.page, origin);
  await staff.page.goto(origin + "/knowledge?card=university-midis");
  await staff.page
    .getByRole("link", { name: "Где рассказать", exact: true })
    .click();
  await staff.page
    .getByRole("heading", { name: "Где рассказать", exact: true })
    .waitFor();
  const choice = staff.page.getByLabel("Карточка или материал");
  await staff.page.waitForFunction(
    () =>
      (
        document.querySelector(
          "#distribution-basis"
        ) as HTMLSelectElement | null
      )?.value === "card:university-midis"
  );
  assert.equal(await choice.inputValue(), "card:university-midis");
  assert.equal(
    await staff.page
      .getByRole("heading", { name: "Площадки и источники" })
      .count(),
    0
  );
  await staff.page
    .getByRole("button", { name: "Показать бриф", exact: true })
    .click();
  await staff.page.getByRole("heading", { name: "Перед проверкой" }).waitFor();
  assert.equal(
    await staff.page
      .getByRole("heading", { name: "Площадки и источники" })
      .count(),
    0
  );
  const liveReport = await checkDistributionReport(staff.page, api);
  await verifyDistributionReport(staff.page, liveReport);
  await verifyPartialDistribution(staff.page, api, liveReport);
  await staff.page
    .getByLabel("Решение для МИДиС", { exact: true })
    .selectOption("choose");
  assert.equal(
    await staff.page
      .getByLabel("Решение для МИДиС", { exact: true })
      .inputValue(),
    "choose"
  );
  assert.ok(
    await staff.page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  );
  await staff.context.close();

  const independent = await openAs(browser, origin, auth.author);
  await independent.page.goto(origin + "/analytics");
  await independent.page
    .getByRole("heading", { name: "Сводная аналитика", exact: true })
    .waitFor();
  const normalAnalytics = await independent.page.request.post(
    origin + "/api/analytics",
    {
      headers: { Origin: origin },
      data: { query: "Проекты МИДиС", useAi: false },
    }
  );
  assert.equal(normalAnalytics.status(), 200);
  assert.equal(
    await independent.page
      .getByRole("link", { name: "Где рассказать", exact: true })
      .count(),
    0
  );
  assert.equal((await independent.page.request.get(api)).status(), 403);
  assert.equal(
    (
      await independent.page.request.post(api, {
        headers: { Origin: origin },
        data: {
          action: "check",
          basis: {
            kind: "card",
            id: "university-midis",
            revision: "synthetic",
          },
          organization: "midis",
          goal: "results",
          audience: "city",
        },
      })
    ).status(),
    403
  );
  assert.equal((await independent.page.goto(url))?.status(), 404);
  await independent.context.close();

  const guest = await openAs(browser, origin, auth.guest);
  assert.equal((await guest.page.request.get(api)).status(), 403);
  await guest.page.goto(url);
  assert.equal(new URL(guest.page.url()).pathname, "/login");
  await guest.context.close();
}

export async function verifySignedDistributionAndEditor(
  origin: string,
  accounts: Accounts
) {
  const browser = await chromium.launch({
    channel: process.env.CAMPUS_QA_CHROME_CHANNEL || "chrome",
  });
  try {
    await verifyDistribution(browser, origin, accounts);
    console.log(
      "Браузер: сверены ответы трёх рубрик и частичный результат; новая аналитика доступна сотруднику."
    );
    await verifyManualDrafts(
      browser,
      origin,
      accounts.author,
      accounts.otherAuthor
    );
    console.log(
      "Браузер: автор сохранил, открыл и скопировал пост и сценарий; второй автор не видит личный текст."
    );
  } finally {
    await browser.close();
  }
}
