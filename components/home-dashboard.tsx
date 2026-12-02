import { AppLink as Link } from "@/components/navigation/workspace-navigation";
import {
  ArrowUpRight,
  BookOpenText,
  ChartNoAxesColumnIncreasing,
  FilePenLine,
  FolderOpen,
  GraduationCap,
  Mails,
  ScanText,
} from "lucide-react";
import { AtlasCover } from "@/components/atlas-cover";
import { HomeResidentCarousel } from "@/components/home-resident-carousel";
import { HomeSearch } from "@/components/home-search";
import { HomeSectionLink } from "@/components/home-section-link";
import { MotionReveal } from "@/components/motion/motion-reveal";
import { folderIds, type CampusCard, type CampusMetric } from "@/lib/knowledge";
import type { University } from "@/lib/data";
import { CampusMetricBasis } from "./knowledge/campus-metric-basis";
import "./home-dashboard.css";

type Props = {
  passport: CampusCard | null;
  universities: University[];
  cardsCount: number;
  showExampleData: boolean;
  hasMidisPassport: boolean;
};

function plural(count: number, one: string, few: string, many: string) {
  return count % 10 === 1 && count % 100 !== 11
    ? one
    : count % 10 >= 2 &&
        count % 10 <= 4 &&
        !(count % 100 >= 12 && count % 100 <= 14)
      ? few
      : many;
}

const metricLabels: Record<string, string> = {
  "Общая площадь объектов": "Площадь объектов",
  "Стоимость и инвестиции": "Финансирование",
  "Этапы строительства (3 очереди)": "Этапы ввода",
  "Вместимость и контингент": "Проживание и учёба",
};

function MetricValue({ label, value }: Pick<CampusMetric, "label" | "value">) {
  const display = value
    .replace(/(?<=\d)\p{Zs}(?=\d{3}\b)/gu, "\u202f")
    .replace(/(тыс\.|млрд)\s+(м²|₽)/gu, "$1\u00a0$2");
  const capacity = label === "Вместимость и контингент" && display.match(
    /^(\d[\d\u202f]*) мест(?: проживания)?\s*\/\s*(\d[\d\u202f]*) (?:уч\.|обучающихся)$/i
  );
  const area = label === "Общая площадь объектов" && display.match(
    /^([\d.,–\u202f-]+)\s+((?:тыс\.\s+)?м²)$/i
  );
  const investments = label === "Стоимость и инвестиции" && display.match(
    /^([\d.,\u202f]+)\s*\/\s*((?:до\s+)?[\d.,\u202f]+)\s+(млрд\s+₽)$/i
  );
  const years = label === "Этапы строительства (3 очереди)"
    ? display.trim().split(/\s*\/\s*/)
    : [];
  const phases = years.length === 3 && years.every(year => /^\d{4}(?:[–-]\d{2,4})?$/.test(year));
  let rows: string[][] = [];
  if (capacity) rows = [[capacity[1], "мест проживания"], [capacity[2], "обучающихся"]];
  if (area) rows = [[area[1], area[2]]];
  if (investments) rows = [[investments[1], investments[3]], [investments[2], investments[3]]];

  if (phases) rows = years.map((year, index) => [year, `${index + 1}-я очередь`]);

  return (
    <dd className="atlas-home-metric-value" data-phases={phases || undefined}>
      {rows.length ? rows.map(([amount, unit], index) => (
        <span className="atlas-home-metric-part" key={index}>
          <span className="canon-metric-number">{amount}</span> <small>{unit}</small>
        </span>
      )) : value}
    </dd>
  );
}

export function HomeDashboard({
  passport,
  universities,
  cardsCount,
  showExampleData,
  hasMidisPassport,
}: Props) {
  const source =
    passport &&
    `/knowledge?card=${encodeURIComponent(passport.id)}&version=approved`;
  const canPrepareFromPassport =
    passport && process.env.CAMPUS_EDITOR_WORKSPACE_ENABLED === "true";
  const shortcuts = [
    {
      href: "/knowledge",
      title: "Справочник",
      icon: FolderOpen,
      description: cardsCount
        ? `${cardsCount.toLocaleString("ru-RU")} ${plural(cardsCount, "карточка", "карточки", "карточек")}${showExampleData ? " для примера" : ""}`
        : "Пока нет публикаций",
    },
    {
      href: "#university-heading",
      title: "Вузы-резиденты",
      icon: GraduationCap,
      description: `${universities.length} ${plural(universities.length, "вуз", "вуза", "вузов")} в кампусе`,
    },
    {
      href: source ?? `/knowledge?folder=${folderIds.campus}`,
      title: "Паспорт кампуса",
      icon: BookOpenText,
      description: source ? "Показатели и источники" : "Пока не опубликован",
    },
    {
      href: "/check",
      title: "Проверка фактов",
      icon: ScanText,
      description: "Сверка с источниками",
    },
  ];
  const tools = [
    {
      href: "/editor",
      title: "Редактор",
      text: "Подготовьте материал по выбранным источникам.",
      iconMotion: "pen",
      icon: FilePenLine,
    },
    {
      href: "/analytics",
      title: "Аналитика кампуса",
      text: "Соберите справку по утверждённым карточкам.",
      iconMotion: "chart",
      icon: ChartNoAxesColumnIncreasing,
    },
    {
      href: "/requests",
      title: "Запросы вузам",
      text: "Уточните сведения у ответственной команды вуза.",
      iconMotion: "mail",
      icon: Mails,
    },
  ] as const;

  const passportMetrics = passport
    ? passport.campusMetrics
        .filter((m) => /площад|вместим|этап|очеред|стоим|апартамент/i.test(m.label))
        .slice(0, 4)
    : [];
  const research = passport?.campusMetrics.find(
    (metric) =>
      /лаборатор/i.test(metric.label) &&
      !passportMetrics.includes(metric)
  );

  const researchTopics = research?.label === "Лаборатории и продуктовый портфель"
    ? research.note?.match(/^([\s\S]+[.!?])\s+(Региональный портфель):\s+([\s\S]+)$/u)
    : null;

  const searchExamples = [
    "Редактор",
    passportMetrics.some((metric) => /площад/i.test(metric.label))
      ? "Площадь кампуса"
      : "Проверка фактов",
    hasMidisPassport ? "МИДиС" : "Аналитика",
  ];

  return (
    <>
      <AtlasCover
        links={shortcuts.map(({ href, title, icon: Icon, description }) => {
          const Shortcut = href.startsWith("#") ? HomeSectionLink : Link;
          return (
            <li key={href}>
              <Shortcut href={href}>
                <span className="canon-home-shortcut-icon" aria-hidden="true">
                  <Icon size={20} strokeWidth={1.65} />
                </span>
                <span className="canon-home-shortcut-text">
                  <strong>{title}</strong>
                  <small>{description}</small>
                </span>
                <ArrowUpRight className="canon-home-shortcut-arrow" size={15} aria-hidden="true" />
              </Shortcut>
            </li>
          );
        })}
      >
        <h1 id="campus-title">
          Справочник кампуса <span>«Южный Урал»</span>
        </h1>
        <p className="canon-home-subtitle">
          <span>Единый ИИ-агент для медиакоманд</span>
          <span aria-hidden="true">Найдите сведения о вузах и проектах</span>
          <span aria-hidden="true">Проверьте факты по источникам</span>
          <span aria-hidden="true">Подготовьте пост или сценарий</span>
          <span aria-hidden="true">Запросите данные у вузов</span>
        </p>
        <HomeSearch examples={searchExamples} />
      </AtlasCover>

      <section className="atlas-passport canon-home-section" aria-labelledby="campus-metrics">
        <div className="wrap atlas-wrap">
          <MotionReveal>
            <div className="atlas-section-heading">
              <h2 id="campus-metrics">Показатели кампуса</h2>
              {source && (
                <Link className="atlas-inline" href={source}>
                  Паспорт и источники <ArrowUpRight size={17} aria-hidden="true" />
                </Link>
              )}
            </div>
          </MotionReveal>
          {showExampleData && (
            <p className="atlas-source-note">
              На этой странице показаны демонстрационные данные.
            </p>
          )}
          <div className={passportMetrics.length || research ? "canon-passport-summary" : undefined}>
            {passportMetrics.length > 0 && (
              <dl className="atlas-metrics canon-home-metrics">
                {passportMetrics.map((metric, index) => (
                  <div className="atlas-metric-card" key={`${index}:${metric.label}`}>
                    <dt>{metricLabels[metric.label] ?? metric.label}</dt>
                    <MetricValue label={metric.label} value={metric.value} />
                    {metric.basis && (
                      <dd className="atlas-metric-note">
                        <CampusMetricBasis metric={metric} />
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
            )}
            {!passportMetrics.length && (
              <p className="atlas-source-note">
                {passport
                  ? "Сводные показатели ещё не опубликованы. Откройте паспорт кампуса, чтобы посмотреть доступные сведения."
                  : "Утверждённый паспорт пока не опубликован."}
              </p>
            )}
            {research && (
              <section className="atlas-passport-context" aria-label={research.label}>
                {researchTopics ? (
                  <div className="canon-research-topics">
                    <div>
                      <h3>Лаборатории</h3>
                      <p>{researchTopics[1]}</p>
                    </div>
                    <div>
                      <h3>{researchTopics[2]}</h3>
                      <p>{researchTopics[3]}</p>
                    </div>
                  </div>
                ) : (
                  <>
                    <h3>{research.label}</h3>
                    <p>{research.note || research.value}</p>
                  </>
                )}
                <div className="canon-research-basis"><CampusMetricBasis metric={research} /></div>
              </section>
            )}
          </div>
        </div>
      </section>

      <section
        className="atlas-universities wrap atlas-wrap canon-home-section"
        aria-labelledby="university-heading"
      >
          <div className="atlas-section-heading">
            <h2 id="university-heading" tabIndex={-1}>Вузы-резиденты</h2>
            <Link className="atlas-inline" href={`/knowledge?folder=${folderIds.universities}`}>
              Все вузы и лаборатории <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </div>
          <HomeResidentCarousel
          residents={universities.map((university) => ({
            ...university,
            href: `/knowledge?folder=${encodeURIComponent(folderIds.university(university.id))}`,
          }))}
        />
      </section>

      <section
        className="wrap atlas-wrap canon-home-section canon-projects"
        aria-labelledby="campus-projects"
      >
        <div className="atlas-section-heading">
          <h2 id="campus-projects">Проекты кампуса</h2>
        </div>
        <div className="canon-home-project-links">
          <Link href={`/knowledge?folder=${folderIds.joint}`}>
            <div>
              <h3>Совместные проекты</h3>
              <p>Найдите проекты нескольких вузов по общей карточке с участниками, партнёрами и результатами.</p>
            </div>
            <ArrowUpRight size={20} aria-hidden="true" />
          </Link>
          <Link href={`/knowledge?folder=${folderIds.rioProjects}`}>
            <div>
              <h3>Проекты АНО «РИОН»</h3>
              <p>Посмотрите инициативы АНО «РИОН», у которых нет отдельного вуза-инициатора.</p>
            </div>
            <ArrowUpRight size={20} aria-hidden="true" />
          </Link>
        </div>
      </section>

      <section
        className="wrap atlas-wrap canon-home-section canon-publishing"
        aria-labelledby="campus-publishing"
      >
        <div className="canon-home-publishing-panel">
          <div className="atlas-section-heading">
            <h2 id="campus-publishing">Цифры для публикации</h2>
          </div>
          <p>
            {canPrepareFromPassport
              ? "Начните материал с утверждённого паспорта. Подробности об очередях строительства и общежитиях доступны в справочнике."
              : "Сверьте подробности об очередях строительства и общежитиях перед публикацией."}
          </p>
          <div className="canon-home-publishing-actions">
            {canPrepareFromPassport && (
              <Link
                className="canon-home-publishing-start"
                href={`/editor?${new URLSearchParams({ source: passport.id })}`}
              >
                Подготовить материал <ArrowUpRight size={17} aria-hidden="true" />
              </Link>
            )}
            <Link
              className="atlas-inline"
              href={`/knowledge?folder=${encodeURIComponent(folderIds.chkkParameters)}`}
            >
              Строительство и размещение <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      <section
        className="atlas-resources wrap atlas-wrap canon-home-section"
        aria-labelledby="work-tools"
      >
        <MotionReveal>
          <div className="atlas-section-heading">
            <h2 id="work-tools">Рабочие инструменты</h2>
          </div>
        </MotionReveal>
        <div className="atlas-tools atlas-bento-tools">
          {tools.map(({ href, title, text, iconMotion, icon: Icon }, index) => (
            <MotionReveal key={href} className="atlas-tool-slot" delayMs={index * 55}>
              <div className="atlas-tool-card">
                <Link href={href} className="atlas-tool-link">
                  <div className="atlas-tool-top">
                    <span className="atlas-tool-icon" data-icon-motion={iconMotion}>
                      <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
                    </span>
                    <ArrowUpRight className="atlas-arrow" aria-hidden="true" size={18} />
                  </div>
                  <div className="atlas-tool-body">
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </div>
                </Link>
              </div>
            </MotionReveal>
          ))}
        </div>
      </section>
    </>
  );
}
