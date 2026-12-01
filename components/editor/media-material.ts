import {
  draftDataSchemas,
  type DraftDataMap,
  type DraftType,
} from "@/lib/validation/editor-workspace";

export type MaterialType = Exclude<DraftType, "knowledge_candidate">;
export type Material = {
  [K in MaterialType]: { type: K; data: DraftDataMap[K] };
}[MaterialType];

export function newMaterial(
  type: MaterialType,
  title = "",
  channel = "",
  seconds = 60
): Material {
  switch (type) {
    case "post":
      return { type, data: { title, channel, text: "" } };
    case "video_script":
      return { type, data: { title, durationSeconds: seconds, scenes: [] } };
    case "brief":
      return { type, data: { title, summary: "", facts: [] } };
    case "interview":
      return { type, data: { title, questions: [] } };
    case "speech":
      return {
        type,
        data: {
          title,
          durationSeconds: seconds,
          intro: "",
          points: [],
          conclusion: "",
        },
      };
    case "explain":
      return { type, data: { title, text: "", glossary: [] } };
    case "gaps":
      return { type, data: { title, items: [] } };
  }
}

export function materialText(material: Material): string {
  const { type, data } = material;
  const title = data.title;
  const lines = (...parts: string[]) => parts.filter(Boolean).join("\n");
  const blocks = (...parts: string[]) => parts.filter(Boolean).join("\n\n");
  const numbered = (items: string[]) =>
    items
      .filter(Boolean)
      .map((text, index) => `${index + 1}. ${text}`)
      .join("\n");
  switch (type) {
    case "post":
      return data.text;
    case "video_script":
      return blocks(
        lines(title, `${data.durationSeconds} с`),
        ...data.scenes.map(
          ({ startSeconds, endSeconds, shot, line, caption }) =>
            lines(
              `${startSeconds}–${endSeconds} с`,
              shot && `Кадр: ${shot}`,
              line && `Реплика: ${line}`,
              caption && `Титр: ${caption}`
            )
        )
      );
    case "brief":
      return blocks(title, data.summary, numbered(data.facts));
    case "interview":
      return blocks(
        title,
        ...data.questions.map(({ topic, question, followUp }) =>
          lines(topic, question, followUp)
        )
      );
    case "speech":
      return blocks(
        lines(title, `${data.durationSeconds} с`),
        data.intro,
        numbered(
          data.points.map(
            ({ text, seconds }) => text && `${text} (${seconds} с)`
          )
        ),
        data.conclusion
      );
    case "explain":
      return blocks(
        title,
        data.text,
        lines(
          ...data.glossary.map(({ term, meaning }) =>
            [term, meaning].filter(Boolean).join(" — ")
          )
        )
      );
    case "gaps":
      return blocks(
        title,
        ...data.items.map(({ question, basis, askRole }) =>
          lines(
            question,
            basis && `Проверить: ${basis}`,
            askRole && `У кого: ${askRole}`
          )
        )
      );
  }
}

export function validateMaterial(material: Material) {
  return draftDataSchemas[material.type].safeParse(material.data);
}

export function proposalForWorkingMaterial(
  original: Material,
  proposed: Material
): Material | null {
  if (original.type === "post" && proposed.type === "explain") {
    return {
      type: "post",
      data: { ...original.data, text: proposed.data.text },
    };
  }
  if (original.type === "video_script" && proposed.type === "video_script")
    return proposed;
  return null;
}
