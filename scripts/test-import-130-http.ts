import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { getApprovedVersion } from "../lib/knowledge";
import { getAllKnowledgeCards } from "../lib/models";
import { installPilotFixture } from "./pilot-fixture";
import { requireFixtureDatabase } from "./qa-fixture";

const host = "127.0.0.3";
const base = "http://" + host + ":8080";

test(
  "HTTP import and Chromium staff handoff reach private draft, then pending review",
  { timeout: 150_000, skip: !process.env.CAMPUS_QA_MARKER },
  async () => {
    const marker = await requireFixtureDatabase();
    const fixture = installPilotFixture();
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
      ].map((key) => [key, process.env[key]])
    );
    const server = spawn(
      process.execPath,
      [
        path.join("node_modules", "next", "dist", "bin", "next"),
        "start",
        "-H",
        host,
        "-p",
        "8080",
      ],
      {
        env: {
          ...inherited,
          NODE_ENV: "production",
          CAMPUS_DEMO_LOGIN: "false",
          CAMPUS_LOCAL_DEMO: "false",
          USE_DATABASE: "true",
          CAMPUS_PUBLIC_ORIGIN: base,
          CAMPUS_EDITOR_WORKSPACE_ENABLED: "true",
          NEXT_TELEMETRY_DISABLED: "1",
        },
        stdio: "inherit",
        windowsHide: true,
      }
    );
    const closed = once(server, "close");
    try {
      let response: Response | undefined;
      for (let attempt = 0; attempt < 140; attempt++) {
        if (server.exitCode !== null)
          assert.fail(
            "Import fixture server stopped. Build before the production test."
          );
        response = await fetch(base + "/api/articles/" + marker, {
          redirect: "error",
        }).catch(() => undefined);
        if (response?.ok) break;
        await delay(250);
      }
      assert.equal(response?.status, 200);
      assert.equal((await response?.json()).title, "Disposable QA " + marker);
      async function login(profile: string) {
        const row = fixture.rows.find((item) => item.profile === profile);
        assert.ok(row);
        const login = await fetch(base + "/api/auth/session", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: base },
          body: JSON.stringify({
            accountId: row.login,
            accessKey: fixture.keys.get(profile),
          }),
        });
        assert.equal(login.status, 200);
        return login.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; ");
      }
      const admin = await login("demo-admin");
      const title = "Тренажёр браузер QA " + randomUUID();
      const bytes = Buffer.from(
        "Проект: " + title + "\nОпытный стенд представил МИДиС."
      );
      const body = () => {
        const form = new FormData();
        form.append(
          "file",
          new File([bytes], "fixture.txt", { type: "text/plain" })
        );
        form.append("dataClass", "restricted");
        return form;
      };
      const ministry = await login("demo-ministry");
      assert.equal(
        (
          await fetch(base + "/api/knowledge/import", {
            method: "POST",
            headers: { Origin: base, Cookie: ministry },
            body: body(),
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(base + "/api/knowledge/import", {
            method: "POST",
            headers: { Origin: "https://example.test", Cookie: admin },
            body: body(),
          })
        ).status,
        403
      );
      const restricted = await fetch(base + "/api/editor/imports", {
        method: "POST",
        headers: { Origin: base, Cookie: admin },
        body: body(),
      });
      assert.equal(restricted.status, 201);
      assert.match(
        restricted.headers.get("cache-control") ?? "",
        /private, no-store/u
      );
      assert.equal((await restricted.json()).dataClass, "restricted");

      const browser = await chromium.launch({
        channel: process.env.CAMPUS_QA_CHROME_CHANNEL ?? "chrome",
      });
      try {
        const context = await browser.newContext({
          viewport: { width: 900, height: 900 },
          reducedMotion: "reduce",
        });
        await context.addCookies(
          admin.split("; ").map((entry) => {
            const [name, ...value] = entry.split("=");
            return {
              name,
              value: value.join("="),
              domain: host,
              path: "/",
              secure: true,
            };
          })
        );
        const page = await context.newPage();
        await page.goto(base + "/knowledge/import");
        await page.getByRole("heading", { name: "Импорт из файла" }).waitFor();
        await page.getByLabel("Класс данных").selectOption("shareable");
        await page.getByLabel("Файл", { exact: true }).setInputFiles({
          name: "fixture.txt",
          mimeType: "text/plain",
          buffer: bytes,
        });
        const upload = page.waitForResponse(
          (response) =>
            response.url() === base + "/api/knowledge/import" &&
            response.request().method() === "POST"
        );
        await page.getByRole("button", { name: "Показать выдержки" }).click();
        const uploaded = await upload;
        assert.equal(uploaded.status(), 201);
        assert.equal((await uploaded.json()).dataClass, "shareable");
        await page.getByText(title, { exact: true }).waitFor();
        await page
          .getByRole("button", { name: "Сохранить личного кандидата" })
          .click();
        await page.getByText("Личный кандидат сохранён.").waitFor();
        assert.ok(
          !(await getAllKnowledgeCards()).some((card) => card.title === title)
        );
        const editorLink = await page
          .locator('a[href^="/editor?draft="]')
          .filter({ hasText: "Открыть личный материал" })
          .getAttribute("href");
        const draftId = new URL(editorLink!, base).searchParams.get("draft");
        assert.ok(draftId);
        await page.goto(
          base + "/knowledge/import?draft=" + encodeURIComponent(draftId)
        );
        await page
          .getByRole("button", { name: "Подготовить передачу на согласование" })
          .click();
        await page
          .getByRole("checkbox", {
            name: "Ответственные могут видеть выбранные выдержки",
          })
          .check();
        await page.locator("#card-owners").fill("Сотрудник QA");
        await page.locator("#card-sphere").fill("Образование");
        await page
          .locator("#card-industrial-partner")
          .fill("Синтетический партнёр");
        await page.locator("#card-readiness").selectOption("Прототип");
        await page.locator("#card-contour").selectOption("кампус");
        await page.locator("#card-stop").fill("Ограничение для сверки");
        await page
          .getByRole("button", { name: "Отправить на подтверждение" })
          .click();
        await page.getByText("Карточка передана на согласование.").waitFor();
        const created = (await getAllKnowledgeCards()).find(
          (card) => card.title === title
        );
        assert.equal(created?.status, "pending");
        assert.equal(getApprovedVersion(created!), null);
        await page.reload();
        await page.getByText("Карточка передана на согласование.").waitFor();
        assert.equal(
          (await getAllKnowledgeCards()).filter((card) => card.title === title)
            .length,
          1
        );
      } finally {
        await browser.close();
      }
    } finally {
      server.kill();
      await closed;
    }
  }
);
