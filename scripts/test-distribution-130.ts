import assert from "node:assert/strict";
import { test } from "node:test";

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
    "https://www.susu.ru/ru/news/all",
  ]);
  const [midis, susu] = observations;
  assert.equal(midis.state, "confirmed");
  assert.equal(midis.checkedAt, observed.toISOString());
  assert.equal(midis.example?.publishedOn, "2026-11-29");
  assert.equal(midis.example?.url, "https://midis.ru/novosti/forum/");
  assert.equal(susu.state, "unavailable");
  assert.equal(susu.checkedAt, undefined);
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
