"use client";

import { version } from "@/package.json";
import { useEffect, useRef, useState } from "react";
import { AppLink, useWorkspacePathname } from "@/components/navigation/workspace-navigation";
import { currentRelease, releaseHistoryHref } from "@/lib/release-history";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function ReleaseNotes() {
  const [open, setOpen] = useState(false);
  const openingHistory = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pathname = useWorkspacePathname();

  useEffect(() => {
    if (pathname === releaseHistoryHref || !window.history.state?.canonReturnToRelease) return;
    const frame = requestAnimationFrame(() => {
      trigger.current?.focus({ preventScroll: true });
      const state = { ...window.history.state };
      delete state.canonReturnToRelease;
      window.history.replaceState(state, "");
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            ref={trigger}
            variant="link"
            className="atlas-release-notes min-h-11 px-0"
          />
        }
      >
        Версия {version}
        <span className="sr-only"> — что нового</span>
      </DialogTrigger>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        finalFocus={() => {
          if (!openingHistory.current) return true;
          openingHistory.current = false;
          return document.getElementById("main-content") ?? true;
        }}
      >
        <DialogHeader className="pr-8">
          <DialogTitle>Канон {version}</DialogTitle>
          <DialogDescription>
            {currentRelease.title}
          </DialogDescription>
        </DialogHeader>
        <ul className="flex list-disc flex-col gap-3 pl-5 leading-relaxed">
          {currentRelease.highlights.map((highlight) => (
            <li key={highlight}>{highlight}</li>
          ))}
        </ul>
        <AppLink
          href={releaseHistoryHref}
          className="inline-flex min-h-11 w-fit items-center font-semibold text-primary underline underline-offset-4 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onNavigate={() => {
            window.history.replaceState({ ...window.history.state, canonReturnToRelease: true }, "");
            openingHistory.current = true;
            setOpen(false);
          }}
        >
          Смотреть все версии
        </AppLink>
      </DialogContent>
    </Dialog>
  );
}
