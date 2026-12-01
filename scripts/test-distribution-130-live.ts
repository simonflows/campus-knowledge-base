import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDistributionPages } from "../lib/distribution-observations";

test(
  "the public source loader observes two university news pages and the regional chamber of commerce",
  {
    skip: process.env.CAMPUS_QA_LIVE_DISTRIBUTION !== "yes",
    timeout: 20_000,
  },
  async () => {
    const observations = await checkDistributionPages(
      "midis",
      "partners",
      AbortSignal.timeout(12_000)
    );
    assert.deepEqual(observations.map(({ url }) => url).sort(), [
      "https://midis.ru/novosti/",
      "https://tpp74.ru/deystvite2/cp/",
      "https://www.susu.ru/ru/news/all",
    ]);
    for (const { owner, state, checkedAt, example } of observations) {
      assert.equal(state, "confirmed", owner);
      assert.ok(checkedAt && Date.parse(checkedAt) <= Date.now(), owner);
      assert.ok(example?.url && example?.publishedOn, owner);
      console.log(
        `${owner}: проверено ${checkedAt}; дата найденного материала ${example.publishedOn}`
      );
    }
  }
);
