import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { MastheadContours } from "@/components/motion/masthead-contours";
import styles from "./workspace-masthead.module.css";

type MastheadMetric = {
  count: number;
  label: string;
  singular: string;
  few: string;
};

type MastheadProps = {
  id: string;
  icon: LucideIcon;
  title: string;
  description: string;
  metrics?: readonly MastheadMetric[];
  note?: ReactNode;
  children?: ReactNode;
  access?: boolean;
  action?: ReactNode;
};

const pluralRules = new Intl.PluralRules("ru");

export function WorkspaceMasthead({
  id,
  icon: Icon,
  title,
  description,
  metrics = [],
  note,
  children,
  access = false,
  action,
}: MastheadProps) {
  const hasDetails = metrics.length > 0 || note || children;

  return (
    <header
      className={styles.masthead}
      data-layout={access ? "access" : action ? "action" : undefined}
      aria-labelledby={id}
    >
      <div className={styles.art} aria-hidden="true">
        <MastheadContours className={styles.contours} dark={access} />
      </div>
      <div className={styles.identity}>
        <span className={styles.icon} aria-hidden="true">
          <Icon strokeWidth={1.65} />
        </span>
        <h1 className={styles.title} id={id}>
          {title}
        </h1>
        <p className={styles.description}>{description}</p>
        {access ? (
          note && <div className={styles.note}>{note}</div>
        ) : (
          hasDetails && (
            <div className={styles.details}>
              {metrics.length > 0 && (
                <ul
                  role="list"
                  aria-label="Сведения о разделе"
                  className={styles.metrics}
                >
                  {metrics.map((metric) => (
                    <MastheadCount key={metric.label} {...metric} />
                  ))}
                </ul>
              )}
              {note && <div className={styles.note}>{note}</div>}
              {children}
            </div>
          )
        )}
      </div>
      {action && <div className={styles.aside}>{action}</div>}
      {access && children && <div className={styles.aside}>{children}</div>}
    </header>
  );
}

function MastheadCount({ count, label, singular, few }: MastheadMetric) {
  const category = pluralRules.select(count);
  const caption =
    category === "one" ? singular : category === "few" ? few : label;

  return (
    <li className={styles.metric}>
      <strong aria-hidden="true">
        <AnimatedNumber value={count} />
      </strong>{" "}
      <span>
        <span className="sr-only">{count.toLocaleString("ru-RU")} </span>
        {caption}
      </span>
    </li>
  );
}
