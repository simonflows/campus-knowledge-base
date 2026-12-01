import assert from "node:assert/strict";
import { DescribeTimeToLiveCommand, DynamoDBClient, ScanCommand } from "@aws-sdk/client-dynamodb";
import { TableName } from "../lib/schema";

async function main() {
  const client = new DynamoDBClient({ endpoint: process.env.DOCUMENT_API_ENDPOINT, region: process.env.DOCUMENT_API_REGION || "ru-central1", maxAttempts: 1 });
  try {
    const table = TableName.EDITOR_WORKSPACE;
    const options = { abortSignal: AbortSignal.timeout(15_000) };
    const { TimeToLiveDescription: ttl } = await client.send(new DescribeTimeToLiveCommand({ TableName: table }), options);
    assert.equal(ttl?.AttributeName, "expiresAt");
    assert(["ENABLING", "ENABLED"].includes(ttl?.TimeToLiveStatus ?? ""));
    const result = await client.send(new ScanCommand({ TableName: table, ConsistentRead: true, Select: "COUNT", Limit: 1 }), options);
    assert.equal(result.Count, 0);
    assert.equal(result.ScannedCount, 0);
    assert(!result.LastEvaluatedKey || !Object.keys(result.LastEvaluatedKey).length);
  } finally { client.destroy(); }
}
void main().catch(() => { console.error("Workspace must be physically empty and have verified TTL"); process.exitCode = 1; });
