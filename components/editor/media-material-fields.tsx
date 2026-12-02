"use client";

import { useId, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Material } from "./media-material";
import styles from "./media-workspace.module.css";

export function TextField({
  label,
  value,
  onChange,
  long,
  maxLength,
  hideLabel,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  long?: boolean;
  maxLength?: number;
  hideLabel?: boolean;
}) {
  const id = useId();
  const field = {
    id,
    value,
    maxLength,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
    ) => onChange(event.target.value),
  };
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </label>
      {long ? <Textarea {...field} rows={4} /> : <Input {...field} />}
    </div>
  );
}

export function SecondsField({
  label,
  value,
  onChange,
  min = 1,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
}) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <Input
        type="number"
        min={min}
        max={3600}
        step={1}
        value={value}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber || 0)}
      />
    </label>
  );
}

function Rows<T>({
  label,
  entryLabel,
  entries,
  limit,
  addLabel,
  makeEntry,
  onChange,
  render,
}: {
  label: string;
  entryLabel: string;
  entries: T[];
  limit: number;
  addLabel: string;
  makeEntry: () => T;
  onChange: (entries: T[]) => void;
  render: (entry: T, replace: (entry: T) => void) => ReactNode;
}) {
  return (
    <section className={styles.rows}>
      <h3>{label}</h3>
      {entries.map((entry, index) => (
        <fieldset key={index} className={styles.row}>
          <legend>
            {entryLabel} {index + 1}
          </legend>
          <div className={styles.stack}>
            {render(entry, (next) =>
              onChange(
                entries.map((prior, position) =>
                  position === index ? next : prior
                )
              )
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                onChange(entries.filter((_, position) => position !== index))
              }
            >
              <X aria-hidden="true" /> Убрать
            </Button>
          </div>
        </fieldset>
      ))}
      {entries.length < limit && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => onChange([...entries, makeEntry()])}
        >
          <Plus aria-hidden="true" /> {addLabel}
        </Button>
      )}
    </section>
  );
}

export function MaterialFields({
  material,
  onChange,
}: {
  material: Material;
  onChange: (value: Material) => void;
}) {
  const { type, data } = material;
  const title = (
    <TextField
      label="Название черновика"
      value={data.title}
      maxLength={250}
      onChange={(value) =>
        onChange({ ...material, data: { ...data, title: value } } as Material)
      }
    />
  );

  switch (type) {
    case "post":
      return (
        <>
          {title}
          <TextField
            label="Площадка"
            value={data.channel}
            maxLength={600}
            onChange={(channel) =>
              onChange({ type, data: { ...data, channel } })
            }
          />
          <TextField
            label="Текст поста"
            value={data.text}
            long
            maxLength={20000}
            onChange={(text) => onChange({ type, data: { ...data, text } })}
          />
        </>
      );
    case "video_script":
      return (
        <>
          {title}
          <SecondsField
            label="Длительность ролика, с"
            value={data.durationSeconds}
            onChange={(durationSeconds) =>
              onChange({ type, data: { ...data, durationSeconds } })
            }
          />
          <Rows
            label="Сцены"
            entryLabel="Сцена"
            entries={data.scenes}
            limit={30}
            addLabel="Добавить сцену"
            makeEntry={() => {
              const startSeconds = data.scenes.at(-1)?.endSeconds ?? 0;
              return {
                startSeconds,
                endSeconds: Math.min(startSeconds + 5, data.durationSeconds),
                shot: "",
                line: "",
                caption: "",
              };
            }}
            onChange={(scenes) => onChange({ type, data: { ...data, scenes } })}
            render={(scene, replace) => (
              <>
                <div className={styles.pair}>
                  <SecondsField
                    label="Начало, с"
                    value={scene.startSeconds}
                    min={0}
                    onChange={(startSeconds) =>
                      replace({ ...scene, startSeconds })
                    }
                  />
                  <SecondsField
                    label="Конец, с"
                    value={scene.endSeconds}
                    onChange={(endSeconds) => replace({ ...scene, endSeconds })}
                  />
                </div>
                <TextField
                  label="Кадр"
                  value={scene.shot}
                  long
                  maxLength={4000}
                  onChange={(shot) => replace({ ...scene, shot })}
                />
                <TextField
                  label="Закадровый текст или реплика"
                  value={scene.line}
                  long
                  maxLength={4000}
                  onChange={(line) => replace({ ...scene, line })}
                />
                <TextField
                  label="Титр"
                  value={scene.caption}
                  maxLength={600}
                  onChange={(caption) => replace({ ...scene, caption })}
                />
              </>
            )}
          />
        </>
      );
    case "brief":
      return (
        <>
          {title}
          <TextField
            label="Краткая справка"
            value={data.summary}
            long
            maxLength={4000}
            onChange={(summary) =>
              onChange({ type, data: { ...data, summary } })
            }
          />
          <Rows
            label="Факты"
            entryLabel="Факт"
            entries={data.facts}
            limit={24}
            addLabel="Добавить факт"
            makeEntry={() => ""}
            onChange={(facts) => onChange({ type, data: { ...data, facts } })}
            render={(fact, replace) => (
              <TextField
                label="Текст факта"
                value={fact}
                long
                maxLength={4000}
                onChange={replace}
              />
            )}
          />
        </>
      );
    case "interview":
      return (
        <>
          {title}
          <Rows
            label="Вопросы"
            entryLabel="Вопрос"
            entries={data.questions}
            limit={8}
            addLabel="Добавить вопрос"
            makeEntry={() => ({ topic: "", question: "", followUp: "" })}
            onChange={(questions) =>
              onChange({ type, data: { ...data, questions } })
            }
            render={(row, replace) => (
              <>
                <TextField
                  label="Тема"
                  value={row.topic}
                  maxLength={600}
                  onChange={(topic) => replace({ ...row, topic })}
                />
                <TextField
                  label="Вопрос собеседнику"
                  value={row.question}
                  long
                  maxLength={4000}
                  onChange={(question) => replace({ ...row, question })}
                />
                <TextField
                  label="Уточняющий вопрос"
                  value={row.followUp}
                  long
                  maxLength={4000}
                  onChange={(followUp) => replace({ ...row, followUp })}
                />
              </>
            )}
          />
        </>
      );
    case "speech":
      return (
        <>
          {title}
          <SecondsField
            label="Длительность выступления, с"
            value={data.durationSeconds}
            onChange={(durationSeconds) =>
              onChange({ type, data: { ...data, durationSeconds } })
            }
          />
          <TextField
            label="Вступление"
            value={data.intro}
            long
            maxLength={4000}
            onChange={(intro) => onChange({ type, data: { ...data, intro } })}
          />
          <Rows
            label="Тезисы"
            entryLabel="Тезис"
            entries={data.points}
            limit={5}
            addLabel="Добавить тезис"
            makeEntry={() => ({ text: "", seconds: 1 })}
            onChange={(points) => onChange({ type, data: { ...data, points } })}
            render={(row, replace) => (
              <>
                <TextField
                  label="Текст тезиса"
                  value={row.text}
                  long
                  maxLength={4000}
                  onChange={(text) => replace({ ...row, text })}
                />
                <SecondsField
                  label="Время на тезис, с"
                  value={row.seconds}
                  onChange={(seconds) => replace({ ...row, seconds })}
                />
              </>
            )}
          />
          <TextField
            label="Заключение"
            value={data.conclusion}
            long
            maxLength={4000}
            onChange={(conclusion) =>
              onChange({ type, data: { ...data, conclusion } })
            }
          />
        </>
      );
    case "explain":
      return (
        <>
          {title}
          <TextField
            label="Объяснение"
            value={data.text}
            long
            maxLength={20000}
            onChange={(text) => onChange({ type, data: { ...data, text } })}
          />
          <Rows
            label="Словарь"
            entryLabel="Термин"
            entries={data.glossary}
            limit={12}
            addLabel="Добавить термин"
            makeEntry={() => ({ term: "", meaning: "" })}
            onChange={(glossary) =>
              onChange({ type, data: { ...data, glossary } })
            }
            render={(row, replace) => (
              <>
                <TextField
                  label="Термин"
                  value={row.term}
                  maxLength={600}
                  onChange={(term) => replace({ ...row, term })}
                />
                <TextField
                  label="Значение"
                  value={row.meaning}
                  long
                  maxLength={4000}
                  onChange={(meaning) => replace({ ...row, meaning })}
                />
              </>
            )}
          />
        </>
      );
    case "gaps":
      return (
        <>
          {title}
          <Rows
            label="Что уточнить"
            entryLabel="Пробел"
            entries={data.items}
            limit={12}
            addLabel="Добавить пробел"
            makeEntry={() => ({ question: "", basis: "", askRole: "" })}
            onChange={(items) => onChange({ type, data: { ...data, items } })}
            render={(row, replace) => (
              <>
                <TextField
                  label="Вопрос"
                  value={row.question}
                  long
                  maxLength={4000}
                  onChange={(question) => replace({ ...row, question })}
                />
                <TextField
                  label="Следующая проверка"
                  value={row.basis}
                  long
                  maxLength={4000}
                  onChange={(basis) => replace({ ...row, basis })}
                />
                <TextField
                  label="У кого уточнить"
                  value={row.askRole}
                  maxLength={600}
                  onChange={(askRole) => replace({ ...row, askRole })}
                />
              </>
            )}
          />
        </>
      );
  }
}
