import type { ReactNode } from "react";
import { UralTopography } from "@/components/motion/ural-topography";

export function AtlasCover({
  children,
  links,
}: {
  children: ReactNode;
  links: ReactNode;
}) {
  return (
    <section
      className="atlas-hero canon-home-hero"
      aria-labelledby="campus-title"
    >
      <div className="wrap atlas-wrap canon-home-stage">
        <div className="canon-home-intro">{children}</div>
        <nav className="canon-home-shortcuts" aria-label="Разделы справочника">
          <ul role="list">{links}</ul>
        </nav>
      </div>
      <UralTopography />
    </section>
  );
}
