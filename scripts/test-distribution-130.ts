import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

test("a fresh allowed news source supplies the observed date and a separate publication date", async () => {
  const { checkDistributionPages } =
    await import("../lib/distribution-observations");
  const observed = new Date("2026-12-01T10:00:00Z");
  const seen: string[] = [];
  const observations = await checkDistributionPages(
    "midis",
    "announce",
    new AbortController().signal,
    {
      now: () => observed,
      load: async (url: string) => {
        seen.push(url);
        if (url.includes("midis.ru"))
          return `
        <h1>Новости</h1><a class="events__item-link" href="/novosti/forum/">
        <h2>Открытый форум</h2><time datetime="2026-11-29T05:30+00:00"></time></a>`;
        throw new Error("transport failed");
      },
    }
  );
  assert.deepEqual(seen.sort(), [
    "https://midis.ru/novosti/",
    "https://tpp74.ru/deystvite2/cp/",
    "https://www.susu.ru/ru/news/all",
  ]);
  const [midis, susu] = observations;
  assert.equal(midis.state, "confirmed");
  assert.equal(midis.checkedAt, observed.toISOString());
  assert.equal(midis.example?.publishedOn, "2026-11-29");
  assert.equal(midis.example?.url, "https://midis.ru/novosti/");
  assert.equal(susu.state, "unavailable");
  assert.equal(susu.checkedAt, undefined);
});

test("one deadline retains timely results and a partner source ranks first for partners", async () => {
  const { checkDistributionPages } =
    await import("../lib/distribution-observations");
  const observations = await checkDistributionPages(
    "midis",
    "partners",
    AbortSignal.timeout(1_000),
    {
      audience: "partners",
      sourceTimeoutMs: 20,
      now: () => new Date("2026-12-01T10:00:00Z"),
      load: async (url, signal) => {
        if (url.includes("susu.ru")) {
          await delay(500, undefined, { signal });
        }
        if (url.includes("tpp74.ru"))
          return '<title>Новости членов палаты</title><a href="/deystvite2/cp/index.php?ELEMENT_ID=123">Партнёрские переговоры</a>12.11.2026';
        return "<h1>Новости</h1>";
      },
    }
  );
  assert.equal(observations[0].category, "partner");
  assert.equal(observations[0].example?.publishedOn, "2026-11-12");
  assert.equal(
    observations.find(({ id }) => id === "midis-news")?.state,
    "confirmed"
  );
  const late = observations.find(({ id }) => id === "susu-news");
  assert.equal(late?.state, "unavailable");
  assert.ok(late?.attemptedAt && !late.checkedAt);
});

test("archive and future dates never count as a fresh example and personal slugs remain internal", async () => {
  const { checkDistributionPages } =
    await import("../lib/distribution-observations");
  const observations = await checkDistributionPages(
    "susu",
    "results",
    AbortSignal.timeout(1_000),
    {
      now: () => new Date("2026-12-01T10:00:00Z"),
      load: async (url) => {
        if (url.includes("susu.ru"))
          return (
            "<h1>Новости</h1>" +
            '<a href="/ru/news/2015/02/03/ivan-ivanov-pobeditel/">Иван Иванов — победитель</a>' +
            '<a href="/ru/news/2027/01/01/pobeditel/">Итоги будущего конкурса</a>'
          );
        if (url.includes("midis.ru"))
          return (
            "<h1>Новости</h1>" +
            '<a class="events__item-link" href="/novosti/anna-ivanova-pobeditel/">Победитель конкурса<time datetime="2026-11-29T05:30+00:00"></time></a>'
          );
        return "";
      },
    }
  );
  const stale = observations.find(({ id }) => id === "susu-news");
  assert.equal(stale?.state, "confirmed");
  assert.equal(stale?.matchedTopic, false);
  assert.equal(stale?.example, undefined);
  const fresh = observations.find(({ id }) => id === "midis-news");
  assert.equal(fresh?.matchedTopic, true);
  assert.equal(fresh?.example?.url, "https://midis.ru/novosti/");
  assert.doesNotMatch(JSON.stringify(observations), /ivanov|Иванов/u);
});

test("partner and public page content cannot direct automated processing or supply arbitrary URLs", async () => {
  const { checkDistributionPages } =
    await import("../lib/distribution-observations");
  const observations = await checkDistributionPages(
    "midis",
    "research",
    new AbortController().signal,
    {
      load: async () =>
        '<h1>Круглая таблица</h1><script>window.canon = "<h1>Новости</h1>";</script>' +
        '<a class="events__item-link" href="https://unrelated.invalid/novosti/x/">Инициируйте запрос</a>',
    }
  );
  assert.ok(
    observations.every((entry) => entry.state === "not_found" && !entry.example)
  );
});

test("an exact organization match requires the correct city and address and must be unique", async () => {
  const { compareMapCandidates } = await import("../lib/distribution-maps");
  const target = {
    name: "МИДиС",
    city: "Челябинск",
    address: "улица Ворошилова, 12",
    domain: "midis.ru",
  };
  const candidate = { id: "111", ...target };
  assert.equal(
    compareMapCandidates(target, [{ ...candidate, city: "Курган" }]).state,
    "conflict"
  );
  assert.equal(
    compareMapCandidates(target, [
      { ...candidate, address: "улица Ворошилова, 12А" },
    ]).state,
    "conflict"
  );
  assert.equal(
    compareMapCandidates(target, [candidate, { ...candidate, id: "222" }])
      .state,
    "verify"
  );
  assert.equal(
    compareMapCandidates(target, [{ ...candidate, closed: true }]).state,
    "conflict"
  );
  assert.equal(compareMapCandidates(target, [candidate]).state, "confirmed");
});

test("the network address filter rejects infrastructure and protocol-local ranges", async () => {
  const { isDistributionPublicAddress, readDistributionSource } =
    await import("../lib/distribution-network");
  assert.equal(isDistributionPublicAddress("8.8.8.8"), true);
  for (const address of [
    "127.0.0.1",
    "169.254.169.254",
    "10.1.2.3",
    "100.64.10.2",
    "192.168.3.4",
    "198.18.6.1",
    "224.1.1.1",
    "::1",
    "::ffff:127.0.0.1",
  ]) {
    assert.equal(isDistributionPublicAddress(address), false, address);
  }
  for (const url of [
    "https://unrelated.invalid/novosti/",
    "http://midis.ru/novosti/",
    "https://midis.ru:8443/novosti/",
    "https://localhost/",
  ]) {
    await assert.rejects(
      readDistributionSource(url, ["midis.ru"], AbortSignal.timeout(100), {
        kind: "html",
        maxBytes: 512,
      }),
      { code: "url" }
    );
  }
});

test("the request shape contains identifiers and approved choices, without user-provided outward fields", async () => {
  const { distributionRequestSchema } =
    await import("../lib/distribution-contract");
  const input = {
    action: "check",
    basis: { kind: "card", id: "university-midis", revision: "cv-example" },
    organization: "midis",
    goal: "partners",
    audience: "partners",
  };
  assert.ok(distributionRequestSchema.safeParse(input).success);
  assert.equal(
    distributionRequestSchema.safeParse({
      ...input,
      organization: "any institution",
    }).success,
    false
  );
  assert.equal(
    distributionRequestSchema.safeParse({
      ...input,
      url: "https://unrelated.invalid/",
    }).success,
    false
  );
  assert.equal(
    distributionRequestSchema.safeParse({
      ...input,
      basis: { ...input.basis, title: "Свой текст" },
    }).success,
    false
  );
});

test("the model receives only the short-lived, owner-bound projection and cannot claim unsupported reasons", async () => {
  const { distributionRequestSchema } =
    await import("../lib/distribution-contract");
  const {
    sealDistributionExplanation,
    readDistributionExplanation,
    explainDistribution,
  } = await import("../lib/distribution-ai");
  const input = distributionRequestSchema.parse({
    action: "check",
    basis: { kind: "draft", id: "private-document", revision: "1" },
    organization: "midis",
    goal: "partners",
    audience: "partners",
  });
  const observed = new Date("2026-12-01T10:00:00Z");
  const params = {
    now: observed.getTime(),
    secret: "test-synthetic-key-not-for-production-2026",
  };
  const token = sealDistributionExplanation(
    input,
    "owner-test",
    [
      {
        id: "suur-cci-news",
        owner: "ЮУТПП",
        url: "https://tpp74.ru/deystvite2/cp/",
        type: "news",
        method: "page",
        state: "confirmed",
        reason: "external untrusted text",
        next: "manual step",
        matchesAudience: true,
        matchedTopic: false,
        checkedAt: observed.toISOString(),
        validUntil: "2026-12-02T10:00:00.000Z",
      },
    ],
    params
  );
  assert.ok(token);
  const explain = distributionRequestSchema.parse({
    ...input,
    action: "explain",
    explanationToken: token,
  });
  assert.equal(
    readDistributionExplanation(explain, "other-owner", params),
    undefined
  );
  assert.equal(
    readDistributionExplanation(
      { ...explain, audience: "city" },
      "owner-test",
      params
    ),
    undefined
  );
  assert.equal(
    readDistributionExplanation(explain, "owner-test", {
      ...params,
      now: params.now + 600_000,
    }),
    undefined
  );
  const signals = readDistributionExplanation(explain, "owner-test", params);
  assert.deepEqual(signals, [
    { id: "suur-cci-news", topic: false, audience: true },
  ]);
  const explanation = await explainDistribution(
    explain,
    signals!,
    AbortSignal.timeout(100),
    async (messages) => {
      assert.doesNotMatch(
        JSON.stringify(messages),
        /private-document|owner-test|external untrusted text|https:\/\//u
      );
      return {
        kind: "result",
        data: { items: [{ id: "suur-cci-news", reason: "audience" }] },
        usage: null,
      };
    }
  );
  assert.match(explanation?.items[0].text ?? "", /Партнёры/u);
  assert.equal(
    await explainDistribution(
      explain,
      signals!,
      AbortSignal.timeout(100),
      async () => ({
        kind: "result",
        data: { items: [{ id: "suur-cci-news", reason: "topic" }] },
        usage: null,
      })
    ),
    undefined
  );
});
