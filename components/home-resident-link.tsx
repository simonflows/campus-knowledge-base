"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { AppLink } from "@/components/navigation/workspace-navigation";

export function HomeResidentLink({
  id,
  href,
  children,
  mirrored = false,
}: {
  id: string;
  href: string;
  children: ReactNode;
  mirrored?: boolean;
}) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (mirrored || window.history.state?.canonResidentFocus !== id) return;
    const state = { ...window.history.state };
    delete state.canonResidentFocus;
    window.history.replaceState(state, "");
    if (!document.activeElement || document.activeElement === document.body ||
        document.activeElement === document.documentElement) {
      link.current?.focus({ preventScroll: true });
    }
  }, [id, mirrored]);

  return (
    <AppLink
      ref={link}
      href={href}
      className="atlas-uni-link"
      tabIndex={mirrored ? -1 : undefined}
      prefetch={mirrored ? false : undefined}
      onMouseDown={
        mirrored
          ? (event) => {
              if (event.button === 0) event.preventDefault();
            }
          : undefined
      }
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
