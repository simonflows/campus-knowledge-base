import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  callEditorYandex,
  editorModel,
  editorTransportConfigured,
  type EditorModelTransport,
} from "./editor-agent-transport";
import {
  distributionAudiences,
  distributionGoals,
  type DistributionExplanation,
  type DistributionObservation,
  type DistributionRequest,
} from "./distribution-contract";

const sourceIds = z.enum(["midis-news", "susu-news", "suur-cci-news"]);
const names: Record<z.infer<typeof sourceIds>, string> = {
  "midis-news": "МИДиС",
  "susu-news": "ЮУрГУ",
  "suur-cci-news": "Южно-Уральская ТПП",
};
const signalSchema = z.strictObject({
  id: sourceIds,
  topic: z.boolean(),
  audience: z.boolean(),
});
const envelopeSchema = z.strictObject({
  binding: z.string().regex(/^[0-9a-f]{64}$/u),
  expires: z.number().int(),
  signals: z.array(signalSchema).min(1).max(3),
});
const outputSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({ id: sourceIds, reason: z.enum(["audience", "topic"]) })
    )
    .min(1)
    .max(3),
});
type PublicSignal = z.infer<typeof signalSchema>;

const scope = (
  { basis, organization, goal, audience, provider }: DistributionRequest,
  ownerId: string
) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        ownerId,
        basis.kind,
        basis.id,
        basis.revision,
        organization,
        goal,
        audience,
        provider,
      ])
    )
    .digest("hex");
const key = (payload: string, secret: string) =>
  createHmac("sha256", secret)
    .update("canon-distribution-evidence-v1\0" + payload)
    .digest();

export function distributionAiConfigured() {
  return (
    process.env.CAMPUS_DISTRIBUTION_AI_ENABLED === "true" &&
    (process.env.SESSION_SECRET?.length ?? 0) >= 32 &&
    editorTransportConfigured()
  );
}

export function sealDistributionExplanation(
  input: DistributionRequest,
  ownerId: string,
  observations: DistributionObservation[],
  {
    secret = process.env.SESSION_SECRET,
    now = Date.now(),
  }: { secret?: string; now?: number } = {}
) {
  if (!secret || secret.length < 32) return undefined;
  const signals = observations.flatMap((observation): PublicSignal[] => {
    const source = sourceIds.safeParse(observation.id);
    if (
      !source.success ||
      observation.type !== "news" ||
      observation.state !== "confirmed" ||
      !observation.checkedAt ||
      !observation.validUntil ||
      Date.parse(observation.validUntil) <= now ||
      (!observation.matchesAudience && !observation.matchedTopic)
    )
      return [];
    return [
      {
        id: source.data,
        topic: Boolean(observation.matchedTopic),
        audience: Boolean(observation.matchesAudience),
      },
    ];
  });
  if (!signals.length) return undefined;
  const envelope = {
    binding: scope(input, ownerId),
    expires: now + 10 * 60 * 1000,
    signals,
  };
  const payload = Buffer.from(JSON.stringify(envelope)).toString("base64url");
  return payload + "." + key(payload, secret).toString("base64url");
}

export function readDistributionExplanation(
  input: DistributionRequest,
  ownerId: string,
  {
    secret = process.env.SESSION_SECRET,
    now = Date.now(),
  }: { secret?: string; now?: number } = {}
): PublicSignal[] | undefined {
  if (!secret || secret.length < 32 || !input.explanationToken)
    return undefined;
  const [payload, signature] = input.explanationToken.split(".");
  if (!signature) return undefined;
  const received = Buffer.from(signature, "base64url");
  const expected = key(payload, secret);
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  )
    return undefined;
  try {
    const parsed = envelopeSchema.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
    );
    if (
      !parsed.success ||
      parsed.data.binding !== scope(input, ownerId) ||
      parsed.data.expires <= now
    )
      return undefined;
    return parsed.data.signals;
  } catch {
    return undefined;
  }
}

export async function explainDistribution(
  input: Pick<DistributionRequest, "goal" | "audience">,
  signals: PublicSignal[],
  signal: AbortSignal,
  transport: EditorModelTransport = callEditorYandex
): Promise<DistributionExplanation | undefined> {
  if (!signals.length) return undefined;
  const reply = await transport(
    [
      {
        role: "system",
        content:
          "Выбери полезные основания для выбранной аудитории. Верни JSON {items:[{id,reason}]}, reason только audience или topic и только когда одноимённый признак true. Один ID используется один раз. Не добавляй текст, сайты или новые сведения.",
      },
      {
        role: "user",
        content: JSON.stringify({
          goal: distributionGoals[input.goal],
          audience: distributionAudiences[input.audience],
          signals,
        }),
      },
    ],
    [],
    signal,
    editorModel
  );
  if (reply.kind !== "result") return undefined;
  const parsed = outputSchema.safeParse(reply.data);
  if (!parsed.success) return undefined;
  const available = new Map(signals.map((entry) => [entry.id, entry]));
  const ids = new Set<string>();
  const items = [];
  for (const { id, reason } of parsed.data.items) {
    if (ids.has(id) || !available.get(id)?.[reason]) return undefined;
    ids.add(id);
    items.push({
      id,
      text:
        reason === "audience"
          ? `${names[id]} подходит выбранной аудитории «${distributionAudiences[input.audience]}» по назначению рубрики.`
          : `${names[id]} разместил пример по выбранной теме. Посмотрите публикацию в источнике перед обращением.`,
    });
  }
  return { items };
}
