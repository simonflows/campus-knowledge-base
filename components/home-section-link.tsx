"use client";

import { useContext, type ReactNode } from "react";
import {
  AppLink,
  DemoNavigationContext,
} from "@/components/navigation/workspace-navigation";

export function HomeSectionLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  const demo = useContext(DemoNavigationContext);
  if (!demo) return <a href={href}>{children}</a>;

  return (
    <AppLink
      href={href}
      onNavigate={() => {
        requestAnimationFrame(() => {
          document
            .getElementById(href.slice(1))
            ?.focus({ preventScroll: true });
        });
      }}
    >
      {children}
    </AppLink>
  );
}
