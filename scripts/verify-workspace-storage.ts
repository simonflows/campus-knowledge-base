import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DynamoDBClient, DescribeTableCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";

async function main() {
  const prefix = process.argv[2] ?? "";
  assert(/^qa095-[a-z0-9-]{8,45}-(?:new|expanded)-$/.test(prefix) || prefix === "qa095-local130-expanded-");
  const TableName = prefix + "editor-workspace";
  const raw = new DynamoDBClient({ endpoint: process.env.DOCUMENT_API_ENDPOINT, region: process.env.DOCUMENT_API_REGION || "ru-central1", maxAttempts: 1 });
  const client = DynamoDBDocumentClient.from(raw);
  const ownerId = "qa-" + randomUUID();
  const keys = ["draft#a", "draft#b"];
  try {
    const table = (await raw.send(new DescribeTableCommand({ TableName }))).Table;
    assert.deepEqual(table?.KeySchema, [{ AttributeName: "ownerId", KeyType: "HASH" }, { AttributeName: "key", KeyType: "RANGE" }]);
    const write = new TransactWriteCommand({ TransactItems: keys.map(key => ({ Put: {
      TableName, Item: { ownerId, key }, ConditionExpression: "attribute_not_exists(ownerId)",
    } })) });
    await client.send(write);
    await assert.rejects(client.send(new TransactWriteCommand(write.input)), { name: "TransactionCanceledException" });
    const input = { TableName, KeyConditionExpression: "ownerId = :owner AND begins_with(#key, :prefix)",
      ExpressionAttributeNames: { "#key": "key" }, ExpressionAttributeValues: { ":owner": ownerId, ":prefix": "draft#" },
      Limit: 1, ConsistentRead: true };
    const first = await client.send(new QueryCommand(input));
    assert.deepEqual(first.Items, [{ ownerId, key: keys[0] }]);
    assert.ok(first.LastEvaluatedKey);
    const next = await client.send(new QueryCommand({ ...input, ExclusiveStartKey: first.LastEvaluatedKey }));
    assert.deepEqual(next.Items, [{ ownerId, key: keys[1] }]);
    await client.send(new TransactWriteCommand({ TransactItems: keys.map(key => ({ Delete: { TableName, Key: { ownerId, key } } })) }));
    console.log("Verified isolated editor storage");
  } finally { raw.destroy(); }
}

void main().catch(() => { console.error("Isolated editor storage check failed"); process.exitCode = 1; });
