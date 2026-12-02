"use client";

import { Suspense, type ReactNode } from "react";
import {
  useWorkspaceNavigation,
  useWorkspacePathname,
} from "./workspace-navigation";

export type SectionSelection = {
  pathname: string | null;
  accessScreen?: boolean;
};

type SectionNavigationProps = {
  children: (selection: SectionSelection) => ReactNode;
};

function RoutedSectionNavigation({ children }: SectionNavigationProps) {
  const { pathname, searchParams } = useWorkspaceNavigation();
  const destinations = searchParams.getAll("next");
  const reasons = searchParams.getAll("reason");
  const analyticsAccess =
    pathname === "/login" &&
    destinations.length === 1 &&
    destinations[0] === "/analytics" &&
    reasons.length === 1 &&
    reasons[0] === "staff";

  return children(
    analyticsAccess ? { pathname: "/analytics", accessScreen: true } : { pathname },
  );
}

export function SectionNavigation({ children }: SectionNavigationProps) {
  const pathname = useWorkspacePathname();
  return (
    <Suspense fallback={children({ pathname })}>
      <RoutedSectionNavigation>{children}</RoutedSectionNavigation>
    </Suspense>
  );
}
