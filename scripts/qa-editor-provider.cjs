// Run with the existing service identity. Every command uses the single table
// created by this invocation. Existing tables are never opened or replaced.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const {
  DynamoDBClient, CreateTableCommand, DeleteTableCommand, UpdateTimeToLiveCommand,
  DescribeTimeToLiveCommand, waitUntilTableExists,
} = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, QueryCommand, TransactWriteCommand } = require("@aws-sdk/lib-dynamodb");

async function main() {
  const endpoint = new URL(process.env.DOCUMENT_API_ENDPOINT || "");
  const local = process.env.CAMPUS_QA_DISPOSABLE === "yes" && endpoint.href === "http://127.0.0.1:8000/" &&
    process.env.AWS_ACCESS_KEY_ID === "campusLocalTest" && process.env.AWS_SECRET_ACCESS_KEY === "localTestOnly";
  const authorized = process.env.CAMPUS_QA_EDITOR_YDB_PROBE === "yes" && endpoint.protocol === "https:" &&
    endpoint.hostname === "docapi.serverless.yandexcloud.net" && !endpoint.username && !endpoint.password &&
    !endpoint.search && !endpoint.hash && endpoint.pathname.length > 1;
  assert(local || authorized, "Select a disposable local fixture or explicitly authorize an isolated provider probe");
  const TableName = "qa095-editor130-" + randomUUID() + "-editor-workspace";
  const raw = new DynamoDBClient({ endpoint: process.env.DOCUMENT_API_ENDPOINT, region: process.env.DOCUMENT_API_REGION || "ru-central1", maxAttempts: 1 });
  const client = DynamoDBDocumentClient.from(raw);
  let created = false;
  let phase = "create";
  try {
    await raw.send(new CreateTableCommand({ TableName, BillingMode: "PAY_PER_REQUEST",
      KeySchema: [{ AttributeName: "ownerId", KeyType: "HASH" }, { AttributeName: "key", KeyType: "RANGE" }],
      AttributeDefinitions: [{ AttributeName: "ownerId", AttributeType: "S" }, { AttributeName: "key", AttributeType: "S" }] }));
    created = true;
    await waitUntilTableExists({ client: raw, maxWaitTime: 90 }, { TableName });
    phase = "ttl";
    await raw.send(new UpdateTimeToLiveCommand({ TableName, TimeToLiveSpecification: { AttributeName: "expiresAt", Enabled: true } }));
    const ttl = (await raw.send(new DescribeTimeToLiveCommand({ TableName }))).TimeToLiveDescription;
    assert.equal(ttl?.AttributeName, "expiresAt");
    assert(["ENABLING", "ENABLED"].includes(ttl?.TimeToLiveStatus));
    phase = "transactions";
    const ownerId = "fixture";
    const items = ["draft#a", "draft#b"].map(key => ({ Put: { TableName, Item: { ownerId, key },
      ConditionExpression: "attribute_not_exists(ownerId)" } }));
    await client.send(new TransactWriteCommand({ TransactItems: items }));
    await assert.rejects(client.send(new TransactWriteCommand({ TransactItems: items })), { name: "TransactionCanceledException" });
    phase = "query";
    const query = { TableName, ConsistentRead: true, Limit: 1,
      KeyConditionExpression: "ownerId = :owner AND begins_with(#key, :prefix)",
      ExpressionAttributeNames: { "#key": "key" }, ExpressionAttributeValues: { ":owner": ownerId, ":prefix": "draft#" } };
    const first = await client.send(new QueryCommand(query));
    assert.deepEqual(first.Items, [{ ownerId, key: "draft#a" }]);
    assert.ok(first.LastEvaluatedKey);
    const next = await client.send(new QueryCommand({ ...query, ExclusiveStartKey: first.LastEvaluatedKey }));
    assert.deepEqual(next.Items, [{ ownerId, key: "draft#b" }]);
    console.log("PASS isolated provider TTL, compound query and transaction conditions");
  } catch (error) {
    const name = /^[A-Za-z]+$/.test(error?.name) ? error.name : "ProviderError";
    console.error("Provider check failed at", phase, name);
    process.exitCode = 1;
  } finally {
    try {
      if (created) await raw.send(new DeleteTableCommand({ TableName }));
    } finally { raw.destroy(); }
  }
}
main().catch(() => { console.error("Provider probe configuration or cleanup failed"); process.exitCode = 1; });
