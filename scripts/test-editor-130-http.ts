import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { installPilotFixture } from "./pilot-fixture";
import { requireFixtureDatabase, requireFixtureServer } from "./qa-fixture";
import {
  createAccountService,
  type AccountMessage,
} from "../lib/account-service";
import { dynamoAccountStore } from "../lib/account-storage";

const host = "127.0.0.2";
const base = "http://" + host + ":8080";
const idempotencyKey = () => randomUUID();

test(
  "HTTP: owner and other roles, privacy headers, history, legacy separation and local fallback",
  { timeout: 155_000 },
  async () => {
    await requireFixtureDatabase();
    const probe = net.createServer();
    probe.listen(8080, host);
    await once(probe, "listening");
    await new Promise<void>((resolve, reject) =>
      probe.close((error) => (error ? reject(error) : resolve()))
    );
    const people = installPilotFixture();
    const fixtureSuffix = randomUUID().slice(0, 8);
    for (const row of people.rows) row.login += "-" + fixtureSuffix;
    process.env.CAMPUS_PILOT_ACCOUNTS = JSON.stringify(people.rows);
    process.env.CAMPUS_QA_ORIGIN = base;
    const dev = process.env.CAMPUS_QA_EDITOR_DEV === "yes";
    const inherited = Object.fromEntries(
      [
        "PATH",
        "SystemRoot",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "HOME",
        "DOCUMENT_API_ENDPOINT",
        "DOCUMENT_API_REGION",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "CAMPUS_PILOT_ACCOUNTS",
        "SESSION_SECRET",
      ].map((name) => [name, process.env[name]])
    );
    const env: NodeJS.ProcessEnv = {
      ...inherited,
      NODE_ENV: dev ? "development" : "production",
      USE_DATABASE: "true",
      CAMPUS_DEMO_LOGIN: "false",
      CAMPUS_LOCAL_DEMO: "false",
      CAMPUS_EDITOR_WORKSPACE_ENABLED: "true",
      CAMPUS_EMAIL_ACCOUNTS_ENABLED: "true",
      CAMPUS_PUBLIC_ORIGIN: base,
      ...(dev && { CAMPUS_FULL_LOCAL_DEMO: "true" }),
      NEXT_TELEMETRY_DISABLED: "1",
      YANDEX_AI_STUDIO_API_KEY: "",
      YANDEX_AI_STUDIO_FOLDER_ID: "",
      ALIBABA_DASHSCOPE_API_KEY: "",
      YANDEX_DISK_OAUTH_TOKEN: "",
    };
    const server = spawn(
      process.execPath,
      [
        path.join("node_modules", "next", "dist", "bin", "next"),
        dev ? "dev" : "start",
        "-H",
        host,
        "-p",
        "8080",
      ],
      { env, windowsHide: true, stdio: "inherit" }
    );
    const closed = once(server, "close");
    try {
      let ready = false;
      for (let attempt = 0; attempt < 120; attempt++) {
        if (server.exitCode !== null)
          assert.fail(
            "Isolated server stopped. Build before the production fixture."
          );
        ready = await fetch(base + "/api/health")
          .then((response) => response.ok)
          .catch(() => false);
        if (ready) break;
        await delay(250);
      }
      assert.ok(ready, "Isolated server did not start");
      assert.equal(await requireFixtureServer(), base);
      async function login(profile: string) {
        const row = people.rows.find((item) => item.profile === profile);
        assert.ok(row);
        const response = await fetch(base + "/api/auth/session", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: base },
          body: JSON.stringify({
            accountId: row.login,
            accessKey: people.keys.get(profile),
          }),
        });
        assert.equal(response.status, 200);
        return response.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; ");
      }
      async function loginIndependentAuthor() {
        const messages: AccountMessage[] = [];
        const service = createAccountService(
          dynamoAccountStore,
          () => Math.floor(Date.now() / 1000),
          async (message) => {
            messages.push(message);
          }
        );
        const email = "qa-editor-" + randomUUID() + "@example.test";
        const password = "QA-Test-Author!" + randomUUID();
        await service.startSignup(email);
        assert.equal(messages.length, 1);
        await service.finishSignup(messages[0].token, {
          name: "QA автор редактора",
          password,
        });
        const response = await fetch(base + "/api/auth/session", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: base },
          body: JSON.stringify({ method: "email", email, password }),
        });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).user.role, "author");
        return response.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; ");
      }
      function call(
        uri: string,
        cookie: string,
        method = "GET",
        data?: unknown,
        origin = base
      ) {
        return fetch(base + uri, {
          method,
          headers: {
            Cookie: cookie,
            Origin: origin,
            "Content-Type": "application/json",
          },
          ...(data !== undefined && { body: JSON.stringify(data) }),
        });
      }
      const [owner, other, admin, guest] = await Promise.all([
        login("demo-pr-midis"),
        login("demo-owner-susu"),
        login("demo-admin"),
        login("demo-guest"),
      ]);
      const drafts = "/api/editor/private-drafts";
      assert.equal((await call(drafts, "")).status, 401);
      assert.equal((await call(drafts, guest)).status, 403);
      const input = {
        type: "post",
        idempotencyKey: idempotencyKey(),
        data: {
          title: "Только владелец " + randomUUID(),
          channel: "VK",
          text: "Личный исходный текст",
        },
      };
      assert.equal(
        (await call(drafts, owner, "POST", input, "https://other.invalid"))
          .status,
        403
      );
      assert.equal(
        (await call(drafts, owner, "POST", { ...input, ownerId: "forged" }))
          .status,
        400
      );
      const created = await call(drafts, owner, "POST", input);
      assert.equal(created.status, 201);
      assert.equal(created.headers.get("cache-control"), "private, no-store");
      const { id } = await created.json();
      assert.match(id, /^media-/u);
      assert.equal(
        (await (await call(drafts, owner, "POST", input)).json()).id,
        id
      );
      const detail = drafts + "/" + id;
      for (const unauthorized of [other, admin]) {
        const read = await call(detail + "?revision=1", unauthorized);
        assert.equal(read.status, 404);
        assert.doesNotMatch(await read.text(), /Личный/);
        assert.equal(
          (
            await call(detail, unauthorized, "DELETE", {
              revision: 1,
              idempotencyKey: idempotencyKey(),
            })
          ).status,
          404
        );
      }
      const patched = await call(detail, owner, "PATCH", {
        revision: 1,
        idempotencyKey: idempotencyKey(),
        data: { ...input.data, text: "Вторая редакция" },
      });
      assert.equal(patched.status, 200);
      const history = await (await call(detail + "?revision=1", owner)).json();
      assert.deepEqual(
        history.history.map((item: { revision: number }) => item.revision),
        [2, 1]
      );
      assert.equal(history.data.text, input.data.text);
      for (const uri of [
        "/api/articles",
        "/api/editor/drafts",
        "/api/knowledge/cards",
      ]) {
        const response = await call(uri, owner);
        assert.equal(response.status, 200);
        assert.ok(!(await response.text()).includes(input.data.title));
      }
      assert.equal(
        (await call("/api/editor/drafts/" + id + "/docx", owner)).status,
        404
      );
      const removed = await call(detail, owner, "DELETE", {
        revision: 2,
        idempotencyKey: idempotencyKey(),
      });
      assert.equal(removed.status, 200);
      assert.equal((await call(detail + "?revision=1", owner)).status, 404);

      const runs = "/api/editor/agent/runs";
      const runInput = {
        skill: "gaps",
        brief: "Что уточнить по материалу?",
        idempotencyKey: idempotencyKey(),
      };
      assert.equal(
        (await call(runs, owner, "POST", { ...runInput, allowModel: true }))
          .status,
        503
      );
      const local = await call(runs, owner, "POST", {
        ...runInput,
        mode: "local",
      });
      assert.equal(local.status, 201);
      const run = await local.json();
      assert.equal((await call(runs + "/" + run.runId, admin)).status, 404);
      const advanced = await call(
        runs + "/" + run.runId + "/advance",
        owner,
        "POST",
        { runRevision: run.runRevision, idempotencyKey: idempotencyKey() }
      );
      assert.equal(advanced.status, 200);
      const readyRun = await advanced.json();
      assert.equal(readyRun.state, "ready");
      assert.equal(readyRun.result.type, "gaps");
      const save = await call(drafts, owner, "POST", {
        runId: run.runId,
        runRevision: readyRun.runRevision,
        idempotencyKey: idempotencyKey(),
      });
      assert.equal(save.status, 201);
      const privateResult = await save.json();
      const retries = await Promise.all(
        Array.from({ length: 2 }, () =>
          call(drafts, owner, "POST", {
            runId: run.runId,
            runRevision: readyRun.runRevision,
            idempotencyKey: idempotencyKey(),
          })
        )
      );
      for (const repeat of retries) {
        assert.equal(repeat.status, 201);
        assert.equal(
          (await repeat.json()).id,
          privateResult.id,
          "same completed run must yield the existing draft"
        );
      }
      const ownList = await (await call(drafts, owner)).json();
      assert.deepEqual(
        ownList.items.map((item: { id: string }) => item.id),
        [privateResult.id]
      );
      assert.equal(
        (
          await call(drafts + "/" + privateResult.id, owner, "DELETE", {
            revision: privateResult.revision,
            idempotencyKey: idempotencyKey(),
          })
        ).status,
        200
      );
      if (process.env.CAMPUS_QA_EDITOR_BROWSER === "yes") {
        const browser = spawn(
          process.execPath,
          [
            "--import",
            "tsx",
            "--test",
            "scripts/test-ui-editor-130-browser.ts",
          ],
          {
            env: {
              NODE_ENV: "test",
              PATH: process.env.PATH,
              SystemRoot: process.env.SystemRoot,
              USERPROFILE: process.env.USERPROFILE,
              HOME: process.env.HOME,
              TEMP: process.env.TEMP,
              PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
              CAMPUS_QA_ORIGIN: base,
              CAMPUS_QA_CHROME_CHANNEL: process.env.CAMPUS_QA_CHROME_CHANNEL,
            },
            windowsHide: true,
            stdio: "inherit",
          }
        );
        const [code] = await once(browser, "exit");
        assert.equal(code, 0, "Editor browser acceptance failed");
        const [author, otherAuthor] = await Promise.all([
          loginIndependentAuthor(),
          loginIndependentAuthor(),
        ]);
        const pending = await call(runs, owner, "POST", {
          ...runInput,
          mode: "local",
          idempotencyKey: idempotencyKey(),
        });
        assert.equal(pending.status, 201);
        const { runId: staffResumeId } = await pending.json();
        const { verifySignedDistributionAndEditor } =
          await import("./test-editor-130-signed-browser");
        await verifySignedDistributionAndEditor(base, {
          staff: owner,
          author,
          otherAuthor,
          guest,
          staffResumeId,
        });
      }
    } finally {
      server.kill();
      await closed;
    }
  }
);
