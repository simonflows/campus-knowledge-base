import {
  BookOpen,
  ClipboardList,
  FileText,
  ListChecks,
  MessagesSquare,
  Mic,
  Newspaper,
  Video,
} from "lucide-react";

export const formats = [
  {
    type: "article",
    title: "Статья",
    badge: "Статья",
    description: "Заголовок, лид и разделы",
    icon: Newspaper,
  },
  {
    type: "post",
    title: "Пост для соцсетей",
    badge: "Пост",
    description: "Короткий текст для выбранной площадки",
    icon: FileText,
  },
  {
    type: "video_script",
    title: "Сценарий ролика",
    badge: "Сценарий",
    description: "Сцены, кадры, реплики и титры",
    icon: Video,
  },
] as const;

export const tasks = [
  {
    type: "brief",
    title: "Собрать справку",
    badge: "Справка",
    description: "Сведите факты в одном месте",
    icon: ClipboardList,
  },
  {
    type: "interview",
    title: "Подготовить вопросы для интервью",
    badge: "Интервью",
    description: "Подберите вопросы к собеседнику",
    icon: MessagesSquare,
  },
  {
    type: "speech",
    title: "Сделать тезисы для выступления",
    badge: "Тезисы",
    description: "Соберите основные мысли и факты для выступления",
    icon: Mic,
  },
  {
    type: "explain",
    title: "Объяснить для другой аудитории",
    badge: "Объяснение",
    description: "Перескажите тот же материал понятными ей словами",
    icon: BookOpen,
  },
  {
    type: "gaps",
    title: "Найти, чего не хватает",
    badge: "Пробелы",
    description: "Определите, что уточнить и у кого",
    icon: ListChecks,
  },
] as const;

const options = [...formats, ...tasks];
export function mediaOption(type: (typeof options)[number]["type"]) {
  return options.find((option) => option.type === type)!;
}
