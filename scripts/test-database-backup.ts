import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  CreateTableCommand,
  DescribeTableCommand,
  DescribeTimeToLiveCommand,
  UpdateTimeToLiveCommand,
  type DynamoDBClient,
  ListTablesCommand,
  PutItemCommand,
  ResourceInUseException,
  ResourceNotFoundException,
  ScanCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import {
  captureDatabase,
  readDatabaseArchive,
  restoreDatabase,
  verifyDatabaseArchive,
  verifyWorkspaceRecovery,
  writeDatabaseArchive,
} from "../lib/database-backup";
import { TABLE_NAMES, TABLE_SCHEMAS, type TableName } from "../lib/schema";

const sourceEndpoint = "http://127.0.0.1:8000";
const recoveryEndpoint = "http://127.0.0.2:8000";
const targetPrefix = "qa095-backup-test-";
const oldTableNames = new Set(["knowledge-card-versions", "workflow-records", "editor-workspace"]);
const timestamp = new Date("2026-11-22T11:00:00.000Z");
type Item = Record<string, AttributeValue>;

function database() {
  const data = new Map<string, Item[]>();
  const reads: { table: string; consistent?: boolean; after?: string }[] = [];
  const writes: string[] = [];
  const ttls = new Map<string, string>();
  const client = {
    async send(command: unknown) {
      if (command instanceof UpdateTimeToLiveCommand) {
        assert.ok(data.has(command.input.TableName!));
        ttls.set(command.input.TableName!, command.input.TimeToLiveSpecification!.AttributeName!);
        return {};
      }
      if (command instanceof DescribeTimeToLiveCommand) return { TimeToLiveDescription: { AttributeName: ttls.get(command.input.TableName!), TimeToLiveStatus: "ENABLED" } };
      if (command instanceof ListTablesCommand) {
        const tables = [...data.keys()].sort();
        const start = command.input.ExclusiveStartTableName
          ? tables.indexOf(command.input.ExclusiveStartTableName) + 1
          : 0;
        return {
          TableNames: tables.slice(start, start + 1),
          LastEvaluatedTableName: tables.length > start + 1 ? tables[start] : undefined,
        };
      }
      if (command instanceof DescribeTableCommand) {
        const name = command.input.TableName!;
        if (!data.has(name)) {
          throw new ResourceNotFoundException({ message: "fixture missing", $metadata: {} });
        }
        return {
          Table: {
            TableName: name,
            TableStatus: "ACTIVE",
            KeySchema: TABLE_SCHEMAS[name.replace(targetPrefix, "") as TableName].keySchema,
            AttributeDefinitions: TABLE_SCHEMAS[name.replace(targetPrefix, "") as TableName].attributeDefinitions,
          },
        };
      }
      if (command instanceof ScanCommand) {
        const name = command.input.TableName!;
        const rows = data.get(name)!;
        const keyOf = (item: Item) => Object.fromEntries(TABLE_SCHEMAS[name.replace(targetPrefix, "") as TableName].keySchema.map(k => [k.AttributeName!, item[k.AttributeName!]]));
        const after = command.input.ExclusiveStartKey && JSON.stringify(command.input.ExclusiveStartKey);
        reads.push({ table: name, consistent: command.input.ConsistentRead, after });
        const start = after ? rows.findIndex((row) => JSON.stringify(keyOf(row)) === after) + 1 : 0;
        return {
          Items: rows.slice(start, start + 1),
          LastEvaluatedKey: rows.length > start + 1 ? keyOf(rows[start]) : undefined,
        };
      }
      if (command instanceof CreateTableCommand) {
        const name = command.input.TableName!;
        writes.push("create");
        if (data.has(name)) {
          throw new ResourceInUseException({ message: "fixture exists", $metadata: {} });
        }
        data.set(name, []);
        return {};
      }
      if (command instanceof PutItemCommand) {
        writes.push("put");
        assert.ok(!ttls.has(command.input.TableName!), "TTL must remain inactive until the restored rows pass the checksum");
        assert.equal(command.input.ConditionExpression, "attribute_not_exists(#id)");
        assert.deepEqual(command.input.ExpressionAttributeNames, { "#id": command.input.TableName!.endsWith("editor-workspace") ? "ownerId" : "id" });
        data.get(command.input.TableName!)!.push(command.input.Item!);
        return {};
      }
      throw new Error("Unexpected transport command");
    },
  } as unknown as DynamoDBClient;
  return { client, data, reads, writes, ttls };
}

function source() {
  const db = database();
  for (const name of TABLE_NAMES) db.data.set(name, []);
  db.data.set("knowledge-cards", [
    { id: { S: "second" }, flag: { BOOL: true } },
    {
      id: { S: "first" },
      payload: { M: { number: { N: "9007199254740993" }, bytes: { B: Uint8Array.of(0, 42, 255) } } },
      tags: { SS: ["z", "a"] },
    },
  ]);
  return db;
}

test("snapshot covers every project table and preserves typed values across Scan pages", async () => {
  const db = source();
  const archive = await captureDatabase({ client: db.client, endpoint: sourceEndpoint, timestamp });
  assert.deepEqual(archive.tables.map((table: { name: string }) => table.name), [...TABLE_NAMES].sort());
  assert.equal(archive.createdAt, "2026-11-22T11:00:00.000Z");
  const table = archive.tables.find((table: { name: string }) => table.name === "knowledge-cards");
  assert.ok(table);
  assert.equal(table.count, 2);
  assert.deepEqual(table.items, [
    {
      id: { S: "first" },
      payload: { M: { number: { N: "9007199254740993" }, bytes: { B: "ACr/" } } },
      tags: { SS: ["a", "z"] },
    },
    { id: { S: "second" }, flag: { BOOL: true } },
  ]);
  assert.equal(db.reads.filter((read) => read.table === "knowledge-cards").length, 2);
  assert(db.reads.every((read) => read.consistent === true));
  assert(!JSON.stringify(archive).includes(sourceEndpoint));
});

test("snapshot fails on a missing project table and supports the exact pre-migration table set", async () => {
  const db = source();
  for (const name of oldTableNames) db.data.delete(name);
  db.data.delete("knowledge-cards");
  await assert.rejects(captureDatabase({ client: db.client, endpoint: sourceEndpoint }), { code: "source-schema" });
  db.data.set("knowledge-cards", []);
  const archive = await captureDatabase({ client: db.client, endpoint: sourceEndpoint, scope: "pre-0.9.5" });
  assert.deepEqual(archive.tables.map((table: { name: string }) => table.name), [...db.data.keys()].sort());
  if (TABLE_NAMES.some((name) => oldTableNames.has(name))) {
    await assert.rejects(captureDatabase({ client: db.client, endpoint: sourceEndpoint }), { code: "source-schema" });
  }
});

test("verification rejects altered records, table counts and archive metadata", async () => {
  const arch = await captureDatabase({ client: source().client, endpoint: sourceEndpoint });
  const altered = structuredClone(arch);
  const changed = altered.tables.find((table) => table.name === "knowledge-cards");
  assert.ok(changed);
  changed.items[0].id = { S: "other" };
  assert.throws(() => verifyDatabaseArchive(altered), { code: "integrity" });
  const wrongCount = structuredClone(arch);
  wrongCount.tables[0].count++;
  assert.throws(() => verifyDatabaseArchive(wrongCount), { code: "integrity" });
  const wrongTimestamp = { ...arch, createdAt: timestamp.toISOString() };
  assert.throws(() => verifyDatabaseArchive(wrongTimestamp), { code: "integrity" });
});

test("restore preflights every target, refuses occupied prefixes, and verifies the restored contents", async () => {
  const sameDatabase = source();
  const archive = await captureDatabase({ client: sameDatabase.client, endpoint: sourceEndpoint });
  const options = {
    client: sameDatabase.client,
    endpoint: sourceEndpoint,
    target: { prefix: targetPrefix },
    archive,
  };
  sameDatabase.data.set(targetPrefix + "not-a-project-table", []);
  await assert.rejects(restoreDatabase(options), { code: "target-not-empty" });
  assert.deepEqual(sameDatabase.writes, []);
  sameDatabase.data.delete(targetPrefix + "not-a-project-table");
  await restoreDatabase(options);
  assert.equal(sameDatabase.data.get(targetPrefix + "knowledge-cards")?.length, 2);
  assert.equal(sameDatabase.data.get("knowledge-cards")?.length, 2);
  assert.equal(sameDatabase.writes.filter((write) => write === "create").length, TABLE_NAMES.length);
  const earlierWrites = sameDatabase.writes.length;
  await assert.rejects(restoreDatabase(options), { code: "target-not-empty" });
  assert.equal(sameDatabase.writes.length, earlierWrites);
});

test("unprefixed recovery requires explicit authorization and a different empty database", async () => {
  const archive = await captureDatabase({ client: source().client, endpoint: sourceEndpoint });
  const dest = database();
  const options = { client: dest.client, endpoint: recoveryEndpoint, archive };
  const recovery = { disasterRecovery: true, finalSnapshotSha256: archive.sha256 };
  await assert.rejects(restoreDatabase({ ...options, target: { disasterRecovery: true } }), { code: "unsafe-target" });
  await assert.rejects(restoreDatabase({ ...options, target: {} }), { code: "unsafe-target" });
  await assert.rejects(
    restoreDatabase({ ...options, endpoint: sourceEndpoint + "/", target: { disasterRecovery: true } }),
    { code: "unsafe-target" },
  );
  dest.data.set("unrelated-table", []);
  await assert.rejects(
    restoreDatabase({ ...options, target: recovery }),
    { code: "target-not-empty" },
  );
  assert.deepEqual(dest.writes, []);
  dest.data.clear();
  await restoreDatabase({ ...options, target: recovery });
  assert.equal(dest.data.get("knowledge-cards")?.length, 2);
});

test("workspace archive separates owners, drops transient material and restores near the pilot quota", async () => {
  const db = source();
  const payload = "материал".repeat(8192);
  const rows: Item[] = [];
  for (const ownerId of ["fixture-a", "fixture-b"]) {
    for (let i = 0; i < 32; i++) rows.push({
      ownerId: { S: ownerId }, key: { S: "revision#shared#" + i }, text: { S: payload },
    });
    for (const key of ["draft#shared", "deleted#old", "handoff#sent", "quota#storage", "import-preview#secret", "run#one", "op#retry", "quota#active", "quota#day#today"]) {
      rows.push({ ownerId: { S: ownerId }, key: { S: key } });
    }
  }
  db.data.set("editor-workspace", rows);
  const archive = await captureDatabase({ client: db.client, endpoint: sourceEndpoint });
  const table = archive.tables.find(t => t.name === "editor-workspace")!;
  assert.equal(archive.version, 2);
  assert.equal(table.count, 74);
  assert(Buffer.byteLength(JSON.stringify(table.items)) > 7 * 1024 * 1024);
  assert(!JSON.stringify(table.items).includes("preview#secret"));
  await restoreDatabase({ client: db.client, endpoint: sourceEndpoint, target: { prefix: targetPrefix }, archive });
  assert.equal(db.data.get(targetPrefix + table.name)?.length, 74);
  assert.equal(db.ttls.get(targetPrefix + table.name), "expiresAt");
  await assert.rejects(restoreDatabase({ client: db.client, endpoint: recoveryEndpoint, target: { disasterRecovery: true }, archive }), { code: "unsafe-target" });
});

test("a final freeze receipt blocks resurrection and preserves transfer receipts and remaining daily budget", async () => {
  const db = source();
  const row = (key: string, extra: Item, ownerId = "qa-owner"): Item => ({ ownerId: { S: ownerId }, key: { S: key }, ...extra });
  const outcome = { fingerprint: { S: "fixture" }, result: { M: { action: { S: "create" }, cardId: { S: "fixture-card" } } } } satisfies Item;
  const rows = [
    row("draft#shared", { id: { S: "shared" }, revision: { N: "1" } }),
    row("revision#shared#000001", { byteCharge: { N: "1024" }, data: { S: "private text" } }),
    row("quota#storage", { bytes: { N: "8192" }, active: { N: "1" } }),
    row("quota#storage", { bytes: { N: "8192" } }, "!editor-workspace"),
    row("quota#day#today", { count: { N: "9" } }),
    row("op#distribution-explain-2026-12-01", { count: { N: "4" } }),
    row("handoff#op#once", outcome), row("handoff#intent#once", outcome),
    row("run#interrupted", { temporary: { S: "transient context" } }),
  ];
  db.data.set("editor-workspace", rows);
  const before = await captureDatabase({ client: db.client, endpoint: sourceEndpoint });
  rows[0].deletedAt = { S: timestamp.toISOString() };
  rows.push(row("deleted#shared", { deletedAt: rows[0].deletedAt, cleanupComplete: { BOOL: false } }));
  rows[2].active = { N: "0" };
  const interrupted = await captureDatabase({ client: db.client, endpoint: sourceEndpoint });
  assert(!JSON.stringify(interrupted).includes("private text"), "exclude deleted content even while asynchronous cleanup is pending");
  verifyWorkspaceRecovery(interrupted, interrupted.sha256);
  const pendingDest = database();
  await restoreDatabase({ client: pendingDest.client, endpoint: recoveryEndpoint, archive: interrupted,
    target: { disasterRecovery: true, finalSnapshotSha256: interrupted.sha256 } });
  const pendingRow = pendingDest.data.get("editor-workspace")!.find(item => item.key.S === "revision#shared#000001");
  assert.deepEqual(pendingRow, { ownerId: { S: "qa-owner" }, key: { S: "revision#shared#000001" }, byteCharge: { N: "1024" } });
  rows.pop();
  rows.splice(1, 1, row("deleted#shared", { deletedAt: rows[0].deletedAt, cleanupComplete: { BOOL: true } }));
  rows[2].bytes = rows[3].bytes = { N: "7168" };
  rows[2].active = { N: "0" };
  const latest = await captureDatabase({ client: db.client, endpoint: sourceEndpoint });
  const dest = database();
  const options = { client: dest.client, endpoint: recoveryEndpoint, target: { disasterRecovery: true, finalSnapshotSha256: latest.sha256 } };
  await assert.rejects(restoreDatabase({ ...options, archive: before }), { code: "unsafe-target" });
  assert.equal(dest.writes.length, 0);
  await restoreDatabase({ ...options, archive: latest });
  const restored = dest.data.get("editor-workspace")!;
  assert.equal(restored.length, 8);
  assert(!JSON.stringify(restored).includes("private text") && !JSON.stringify(restored).includes("transient context"));
  assert(restored.some(item => item.key.S === "quota#day#today" && item.count.N === "9"));
  assert(restored.some(item => item.key.S === "op#distribution-explain-2026-12-01" && item.count.N === "4"));
  assert(restored.some(item => item.key.S === "handoff#op#once"));
  rows[2].active = { N: "1" };
  const invalidQuota = await captureDatabase({ client: db.client, endpoint: sourceEndpoint });
  assert.throws(() => verifyWorkspaceRecovery(invalidQuota, invalidQuota.sha256), { code: "integrity" });
});

test("archive storage is exclusive and restricts the mode on POSIX", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kanon-backup-test-"));
  try {
    const file = join(directory, "archive.json");
    const archive = await captureDatabase({ client: source().client, endpoint: sourceEndpoint });
    await writeDatabaseArchive(file, archive);
    const before = await readFile(file);
    await assert.rejects(writeDatabaseArchive(file, archive), { code: "archive-write" });
    assert.deepEqual(await readFile(file), before);
    assert.deepEqual(await readDatabaseArchive(file), archive);
    if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("CLI requires a stopped-writers acknowledgement and verifies without a database", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kanon-backup-cli-"));
  try {
    const file = join(directory, "archive.json");
    const archive = await captureDatabase({ client: source().client, endpoint: sourceEndpoint });
    await writeDatabaseArchive(file, archive);
    const run = (...args: string[]) => spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/database-backup.ts", ...args],
      { encoding: "utf8", timeout: 10000 },
    );
    const refusal = run("snapshot", file);
    assert.equal(refusal.status, 1, "the CLI must refuse snapshot without the acknowledgement");
    assert.deepEqual(JSON.parse(refusal.stderr), { status: "error", code: "usage" });
    const verified = run("verify", file);
    assert.equal(verified.status, 0, "local verification must not require a connection");
    const result = JSON.parse(verified.stdout);
    assert.equal(result.sha256, archive.sha256);
    assert.equal(result.entries, 2);
    assert(!verified.stdout.includes("9007199254740993"));
    assert(!verified.stdout.includes(sourceEndpoint));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
