import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CampusMark } from "@/components/navigation/campus-brand";
import { ReloadPage } from "./status-reload";
import styles from "./status-page.module.css";

type Props = {
  code: "404" | "500" | "503";
  title: string;
  description: string;
  retry?: () => void;
};

export function StatusPage({ code, title, description, retry }: Props) {
  return (
    <section className={styles.page} aria-labelledby="status-title">
      <div className={styles.sheet}>
        <div className={styles.figure} aria-label={`Код ${code}`}>
          <strong>{code}</strong>
        </div>
        <div className={styles.content}>
          <Link className={styles.brand} href="/" aria-label="Канон, на главную">
            <CampusMark /> Канон
          </Link>
          <h1 id="status-title">{title}</h1>
          <p role={code === "503" ? "status" : undefined}>{description}</p>
          <div className={styles.actions}>
            {retry && <button type="button" onClick={retry}>Попробовать снова</button>}
            {code === "503" && <ReloadPage />}
            <Link href="/">На главную <ArrowRight size={16} aria-hidden="true" /></Link>
            {code === "404" && <Link href="/knowledge">В справочник</Link>}
          </div>
        </div>
      </div>
    </section>
  );
}
