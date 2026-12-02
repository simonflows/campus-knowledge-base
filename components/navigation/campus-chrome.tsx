import type { ReactNode } from "react";
import { BookOpen } from "lucide-react";
import { ReleaseNotes } from "@/components/navigation/release-notes";
import { AppearanceSettings } from "@/components/navigation/appearance-settings";
import { CampusBrand } from "@/components/navigation/campus-brand";
import { CampusHeader } from "@/components/navigation/campus-header";
import { HeaderNav } from "@/components/navigation/header-nav";
import { PageContent } from "@/components/navigation/page-content";
import { AppLink } from "@/components/navigation/workspace-navigation";
import {
  SystemStatusBar,
  type SystemStatusPayload,
} from "@/components/system/system-status-bar";
import { AssistantWidget } from "@/components/assistant/assistant-widget";
import { universities } from "@/lib/data";
import { campusServices } from "@/lib/campus-services";
import { cn } from "@/lib/utils";

export const appName = "Канон — справочник кампуса «Южный Урал»";

export function CampusChrome({
  staff,
  author = false,
  status,
  showIntegrationStatus = false,
  account,
  banner,
  children,
  demo = false,
}: {
  staff: boolean;
  author?: boolean;
  status: SystemStatusPayload;
  showIntegrationStatus?: boolean;
  account: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
  demo?: boolean;
}) {
  const sections = campusServices(demo ? false : undefined, staff, author);
  const localPreview =
    process.env.NODE_ENV !== "production" &&
    (demo ||
      process.env.CAMPUS_FULL_LOCAL_DEMO === "true" ||
      process.env.CAMPUS_LOCAL_DEMO === "true");
  const documentationUrl = localPreview
    ? "http://127.0.0.1:4175/canon-guide/"
    : "https://simonflows.github.io/canon-guide/";
  return (
    <>
      <AppLink className="skip atlas-skip" href="#main-content">
        Перейти к содержимому
      </AppLink>
      <CampusHeader className={cn("atlas-header campus-header", demo && "atlas-header--demo")}>
        <div className="wrap atlas-wrap campus-header-row">
          <AppLink
            className="campus-header-brand"
            href="/"
            aria-label={`${appName}, главная`}
          >
            <CampusBrand />
          </AppLink>
          <HeaderNav incomingCount={status.incomingRequests} staff={staff} author={author} />
          <div className="campus-header-controls">
            <div className="campus-header-tools">
              <SystemStatusBar
                showIntegrationStatus={showIntegrationStatus}
                initialStatus={status}
                staff={staff}
                author={author}
              />
            </div>
            {account}
          </div>
        </div>
      </CampusHeader>
      {banner}
      <PageContent>{children}</PageContent>
      <footer className="atlas-footer campus-footer">
        <div className="wrap atlas-wrap">
          <div className="campus-footer-grid">
            <section className="campus-footer-brand" aria-label="О кампусе">
              <AppLink href="/" aria-label={`${appName}, главная`}>
                <CampusBrand />
              </AppLink>
              <p>
                Межуниверситетский кампус мирового уровня «Южный Урал»
              </p>
              <p>Челябинская область</p>
            </section>
            <nav className="campus-footer-links" aria-labelledby="footer-sections">
              <h2 id="footer-sections">Разделы сайта</h2>
              <ul>
                {sections.map(({ href, title }) => (
                  <li key={href}>
                    <AppLink href={href}>{title}</AppLink>
                  </li>
                ))}
              </ul>
            </nav>
            <nav
              className="campus-footer-links campus-footer-universities"
              aria-labelledby="footer-universities"
            >
              <h2 id="footer-universities">Университеты-резиденты</h2>
              <ul>
                {universities.map((u) => (
                  <li key={u.id}>
                    <AppLink
                      href={`/knowledge?folder=${encodeURIComponent(`01_universities/${u.id}`)}`}
                    >
                      {u.shortName}
                    </AppLink>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
          <div className="campus-footer-meta">
            <span>
              © {new Date().getFullYear()} {appName}
            </span>
            <div className="campus-footer-tools">
              <a className="campus-footer-documentation" href={documentationUrl}>
                <BookOpen size={14} aria-hidden="true" />
                Документация
              </a>
              <AppearanceSettings />
              <ReleaseNotes />
            </div>
          </div>
        </div>
      </footer>
      <AssistantWidget staff={staff || author} />
    </>
  );
}
