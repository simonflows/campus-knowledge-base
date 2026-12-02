"use client";

import { useWorkspaceViewMotion } from "@/components/motion/use-workspace-view-motion";
import {
  useWorkspaceNavigation,
  useWorkspacePathname,
} from "@/components/navigation/workspace-navigation";
import {
  Suspense,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";

function PageViewMotion({
  region,
  keyboardOriginRef,
}: {
  region: RefObject<HTMLElement | null>;
  keyboardOriginRef: RefObject<HTMLElement | null>;
}) {
  const { pathname, searchParams } = useWorkspaceNavigation();
  let subpage: string | null = null;
  if (pathname === "/editor") {
    const view = searchParams.get("view");
    const linkedId = (name: "article" | "draft") => {
      const values = searchParams.getAll(name);
      return values.length === 1 &&
        /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(values[0])
        ? values[0]
        : undefined;
    };
    const article = !linkedId("draft") && linkedId("article");
    if (article && view !== "personal") {
      subpage = `publication:${article}`;
    } else if (view === "article" || view === "history" || view === "library") {
      subpage = view;
    }
  } else if (
    pathname === "/analytics" &&
    searchParams.get("tab") === "distribution"
  ) {
    subpage = "distribution";
  } else if (
    pathname === "/knowledge" &&
    searchParams.get("version") === "approved"
  ) {
    // The approved view is rendered as a separate catalog by the server.
    subpage = "approved";
  }
  const view = JSON.stringify([pathname, subpage]);
  const previous = useRef({ pathname, view });
  useWorkspaceViewMotion(region, view);

  useLayoutEffect(() => {
    if (previous.current.view === view) return;
    const samePage = previous.current.pathname === pathname;
    previous.current = { pathname, view };
    const source = keyboardOriginRef.current;
    keyboardOriginRef.current = null;
    if (!samePage || !source) return;

    // Let the destination and the router finish any focus management first.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (
        active &&
        active !== document.body &&
        active !== document.documentElement
      )
        return;
      if (source.isConnected && source.getClientRects().length > 0) return;
      region.current?.focus({ preventScroll: true });
    });

    return () => cancelAnimationFrame(frame);
  }, [keyboardOriginRef, pathname, region, view]);

  return null;
}

export function PageContent({ children }: { children: ReactNode }) {
  const pathname = useWorkspacePathname();
  const previousPathname = useRef(pathname);
  const main = useRef<HTMLElement>(null);
  const keyboardOriginRef = useRef<HTMLElement | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const rememberActivation = ({ detail, target }: MouseEvent<HTMLElement>) => {
    const active = document.activeElement;
    keyboardOriginRef.current =
      detail === 0 &&
      active instanceof HTMLElement &&
      target instanceof Node &&
      active.contains(target)
        ? active
        : null;
  };

  useLayoutEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;

    if (
      document.hidden ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "off"
    ) {
      return;
    }

    const barTransition = progressRef.current?.animate?.(
      [
        { opacity: 0.68, transform: "scaleX(0.12)" },
        { opacity: 0.76, transform: "scaleX(0.82)", offset: 0.45 },
        { opacity: 0, transform: "scaleX(1)" },
      ],
      {
        duration: 380,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      }
    );

    return () => {
      barTransition?.cancel();
    };
  }, [pathname]);

  return (
    <>
      <div ref={progressRef} className="atlas-route-bar" aria-hidden="true" />
      <main
        ref={main}
        id="main-content"
        className="min-w-0 flex-1"
        tabIndex={-1}
        onClickCapture={rememberActivation}
      >
        {children}
        <Suspense fallback={null}>
          <PageViewMotion region={main} keyboardOriginRef={keyboardOriginRef} />
        </Suspense>
      </main>
    </>
  );
}
