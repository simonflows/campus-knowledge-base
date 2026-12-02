import { ArrowLeft } from "lucide-react";
import { MastheadContours } from "@/components/motion/masthead-contours";
import { AppLink } from "@/components/navigation/workspace-navigation";
import { currentRelease, releaseHistory } from "@/lib/release-history";
import styles from "./version-history.module.css";

const releaseDate = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function VersionHistory() {
  return (
    <article className={`atlas-wrap ${styles.history}`}>
      <header className={styles.intro}>
        <AppLink href="/" className={styles.back}>
          <ArrowLeft size={17} aria-hidden="true" />
          На главную
        </AppLink>
        <h1>История версий</h1>
      </header>

      <section className={styles.featured} aria-labelledby="latest-release">
        <MastheadContours className={styles.contours} />
        <div className={styles.featuredVersion}>
          <span>{currentRelease.status}</span>
          <strong>{currentRelease.version}</strong>
        </div>
        <div className={styles.featuredDetails}>
          <h2 id="latest-release">{currentRelease.title}</h2>
          <ul className={styles.highlights}>
            {currentRelease.highlights.map((highlight) => (
              <li key={highlight}>{highlight}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className={styles.archive} aria-labelledby="previous-releases">
        <h2 id="previous-releases">Предыдущие версии</h2>
        <ol className={styles.timeline} role="list">
          {releaseHistory.map(
            ({ version, title, status, date, highlights }) => (
              <li key={version} className={styles.release}>
                <div className={styles.releaseMeta}>
                  <strong>{version}</strong>
                  {date && (
                    <time dateTime={date}>
                      {releaseDate.format(new Date(date))}
                    </time>
                  )}
                </div>
                <div className={styles.releaseDetails}>
                  <h3>{title}</h3>
                  {status && <p className={styles.releaseStatus}>{status}</p>}
                  <ul className={styles.highlights}>
                    {highlights.map((highlight) => (
                      <li key={highlight}>{highlight}</li>
                    ))}
                  </ul>
                </div>
              </li>
            )
          )}
        </ol>
      </section>
    </article>
  );
}
