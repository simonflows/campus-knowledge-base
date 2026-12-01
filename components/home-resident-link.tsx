"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { AppLink } from "@/components/navigation/workspace-navigation";

export function HomeResidentLink({
  id,
  href,
  children,
}: {
  id: string;
  href: string;
  children: ReactNode;
}) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (window.history.state?.canonResidentFocus === id) {
      link.current?.focus({ preventScroll: true });
    }
  }, [id]);

  return (
    <AppLink
      ref={link}
      href={href}
      className="atlas-uni-link"
      onNavigate={() => {
        window.history.replaceState(
          { ...window.history.state, canonResidentFocus: id },
          ""
        );
      }}
    >
      {children}
    </AppLink>
  );
}
