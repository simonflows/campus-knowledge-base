import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement, type ContextType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { universities } from "../lib/data";
import { folderIds, knowledgeSeedCards } from "../lib/knowledge";

const router: NonNullable<ContextType<typeof AppRouterContext>> = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
  bfcacheId: "test",
};
const modules = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css"))
      return {
        format: "commonjs",
        source: "module.exports = {};",
        shortCircuit: true,
      };
    return nextLoad(url, context);
  },
});
const components = Promise.all([
  import("../components/knowledge/knowledge-base"),
  import("../components/home-dashboard"),
]).finally(() => modules.deregister());

function render(
  element: ReturnType<typeof createElement>,
  params = new URLSearchParams()
) {
  return renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(SearchParamsContext.Provider, { value: params }, element)
    )
  );
}

test("the home page links to each resident, shows the new MIDIS specialties and names the Editor", async () => {
  const [, { HomeDashboard }] = await components;
  const html = render(
    createElement(HomeDashboard, {
      universities,
      passport: null,
      cardsCount: 0,
      showExampleData: false,
      hasMidisPassport: true,
    })
  );
  for (const { id } of universities) {
    assert.ok(html.includes(encodeURIComponent(folderIds.university(id))), id);
  }
  assert.match(
    html,
    /Дизайн<\/span><span>VR\/3D<\/span><span>Гостеприимство<\/span>/
  );
  assert.match(html, /<h3>Редактор<\/h3>/);
  assert.ok(
    html.indexOf('id="university-heading"') < html.indexOf('id="work-tools"')
  );
});

test("each university has the same five visible navigation cards at the original addresses", async () => {
  const [{ KnowledgeBase }] = await components;
  const expected = [
    ["passport", "Паспорт вуза"],
    ["infrastructure", "Инфраструктура"],
    ["products", "Проекты и продукты"],
    ["partners", "Партнёры и соглашения"],
    ["articles", "Готовые статьи"],
  ] as const;
  for (const { id } of universities) {
    const folder = folderIds.university(id);
    const html = render(
      createElement(KnowledgeBase, {
        initialCards: knowledgeSeedCards,
        initialCustomTypes: [],
        initialFolderId: folder,
        dbAvailable: true,
        currentUser: null,
      }),
      new URLSearchParams({ folder })
    );
    assert.match(html, /aria-label="Разделы вуза"/);
    for (const [key, title] of expected) {
      assert.match(
        html,
        new RegExp(
          `href="/knowledge\\?folder=${encodeURIComponent(folderIds.subfolder(id, key))}"[^>]*>.*?${title}`
        )
      );
    }
  }
});

test("a legacy passport URL displays the updated label in the breadcrumb and current heading", async () => {
  const [{ KnowledgeBase }] = await components;
  const folder = folderIds.subfolder("midis", "passport");
  const html = render(
    createElement(KnowledgeBase, {
      initialCards: knowledgeSeedCards,
      initialCustomTypes: [],
      initialFolderId: folder,
      dbAvailable: true,
      currentUser: null,
    }),
    new URLSearchParams({ folder })
  );
  assert.match(html, /<h2[^>]*>Паспорт вуза<\/h2>/);
  assert.match(html, /Основные сведения о вузе и официальные формулировки/);
});

test("the Editor exports a scene's actual text, roles and time interval", async () => {
  const { materialText } = await import("../components/editor/media-material");
  assert.equal(
    materialText({
      type: "video_script",
      data: {
        title: "Тренажёр МИДиС и ЮУГМУ",
        durationSeconds: 30,
        scenes: [
          {
            startSeconds: 5,
            endSeconds: 17,
            shot: "Рабочее место",
            line: "МИДиС — 3D, ЮУГМУ — медицинская экспертиза.",
            caption: "Два вуза",
          },
        ],
      },
    }),
    "Тренажёр МИДиС и ЮУГМУ\n30 с\n\n5–17 с\nКадр: Рабочее место\nРеплика: МИДиС — 3D, ЮУГМУ — медицинская экспертиза.\nТитр: Два вуза"
  );
  assert.equal(
    materialText({
      type: "post",
      data: {
        title: "Внутреннее название",
        channel: "Telegram",
        text: "Точный текст\nпоста",
      },
    }),
    "Точный текст\nпоста"
  );
});

test("an explain suggestion becomes a complete post payload for comparison and applying", async () => {
  const { proposalForWorkingMaterial } =
    await import("../components/editor/media-material");
  assert.deepEqual(
    proposalForWorkingMaterial(
      {
        type: "post",
        data: {
          title: "Заголовок автора",
          channel: "Telegram",
          text: "Старая редакция",
        },
      },
      {
        type: "explain",
        data: {
          title: "Вариант для абитуриентов",
          text: "Предлагаемый текст",
          glossary: [],
        },
      }
    ),
    {
      type: "post",
      data: {
        title: "Заголовок автора",
        channel: "Telegram",
        text: "Предлагаемый текст",
      },
    }
  );
  assert.equal(
    proposalForWorkingMaterial(
      {
        type: "video_script",
        data: { title: "Ролик", durationSeconds: 30, scenes: [] },
      },
      {
        type: "explain",
        data: { title: "Вариант", text: "Обычный текст", glossary: [] },
      }
    ),
    null
  );
});

test("retry keeps the same material scope and requires a new run for changed or unrestored input", async () => {
  const { mediaRunCanRetry, mediaRunCanRetryOriginal } =
    await import("../components/editor/media-workspace-api");
  const failed = { state: "failed" } as const;
  assert.equal(mediaRunCanRetry(failed, "first", "first"), true);
  assert.equal(
    mediaRunCanRetry(failed, "first", "different source or audience"),
    false
  );
  assert.equal(mediaRunCanRetry(failed, undefined, "restored input"), false);
  assert.equal(
    mediaRunCanRetry(
      { state: "needs_input", errorCode: "sources_changed" },
      "first",
      "first"
    ),
    false
  );
  assert.equal(
    mediaRunCanRetryOriginal(
      { state: "failed", errorCode: "step_interrupted" },
      true,
      false
    ),
    true
  );
  assert.equal(
    mediaRunCanRetryOriginal(
      { state: "failed", errorCode: "step_interrupted" },
      true,
      true
    ),
    false
  );
  assert.equal(
    mediaRunCanRetryOriginal(
      { state: "failed", errorCode: "sources_changed" },
      true,
      false
    ),
    false
  );
});
