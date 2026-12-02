"use client";

import { useEffect, useEffectEvent } from "react";

export function useEditorLeaveGuard(
  dirty: boolean,
  requestLeave: (leave: () => void) => void
) {
  const confirmLeave = useEffectEvent(requestLeave);

  useEffect(() => {
    if (!dirty) return;

    let followingLink = false;
    let allowedTraversal: string | undefined;
    const navigation = window.navigation;

    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (followingLink) return;
      event.preventDefault();
      event.returnValue = true;
    };

    const click = (event: MouseEvent) => {
      if (
        followingLink ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;

      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;
      if (
        !link ||
        (link.target && link.target !== "_self") ||
        link.hasAttribute("download") ||
        link.hasAttribute("data-editor-managed-link")
      )
        return;

      const destination = new URL(link.href, window.location.href);
      if (
        destination.origin !== window.location.origin ||
        (destination.pathname === window.location.pathname &&
          destination.search === window.location.search)
      )
        return;

      event.preventDefault();
      confirmLeave(() => {
        // Keep the link's original routing, scroll and click behavior.
        followingLink = true;
        try {
          link.click();
        } finally {
          followingLink = false;
        }
      });
    };

    const traverse = (event: NavigateEvent) => {
      if (
        !navigation ||
        event.navigationType !== "traverse" ||
        !event.destination.sameDocument ||
        !event.cancelable ||
        event.hashChange ||
        event.destination.key === allowedTraversal ||
        event.destination.url === window.location.href
      )
        return;

      const { key } = event.destination;
      event.preventDefault();
      confirmLeave(() => {
        allowedTraversal = key;
        const { committed, finished } = navigation.traverseTo(key);
        void Promise.allSettled([committed, finished]).then(() => {
          allowedTraversal = undefined;
        });
      });
    };

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    navigation?.addEventListener("navigate", traverse);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
      navigation?.removeEventListener("navigate", traverse);
    };
  }, [dirty]);
}
