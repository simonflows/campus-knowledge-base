"use client";

import { AppLink as Link } from "@/components/navigation/workspace-navigation";
import { useWorkspaceMode } from "@/components/demo/workspace-transport";
import { useLayoutEffect, useRef } from "react";
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  Cpu,
  Home,
  Inbox,
  PenLine,
  ScanText,
  ShieldCheck,
} from "lucide-react";
import { campusServices } from "@/lib/campus-services";
import { SectionNavigation, type SectionSelection } from "./section-navigation";

function navSections(staff: boolean, demo: boolean, author: boolean) {
  return [
    { href: "/", title: "Главная", navTitle: "Главная" },
    ...campusServices(demo ? false : undefined, staff, author).filter(({ href }) => !staff || href !== "/requests"),
  ];
}

const sectionIcons = {
  "/": Home,
  "/knowledge": BookOpen,
  "/editor": PenLine,
  "/check": ScanText,
  "/requests": Inbox,
  "/work": ClipboardList,
  "/analytics": BarChart3,
  "/comparison": Cpu,
  "/login": ShieldCheck,
} as Record<string, typeof Home>;

type NavProps = { incomingCount?: number; staff?: boolean; author?: boolean };

function currentSection({ pathname, accessScreen }: SectionSelection, href: string) {
  if (pathname === href) return accessScreen ? "location" : "page";
  if (href !== "/" && pathname?.startsWith(`${href}/`)) return "location";
}

function positionIndicator(nav: HTMLElement, indicator: HTMLElement, slide: boolean) {
  const active = nav.querySelector("a[aria-current]")?.getBoundingClientRect();
  if (!active?.width || !active.height) {
    nav.removeAttribute("data-positioned");
    nav.removeAttribute("data-sliding");
    return;
  }

  const track = indicator.getBoundingClientRect();
  // Clipping the track keeps the rounded ends intact as the highlight changes width.
  const insets = [
    active.top - track.top,
    track.right - active.right,
    track.bottom - active.bottom,
    active.left - track.left,
  ];
  const clip = `inset(${insets.map((inset) => `${inset}px`).join(" ")} round 999px)`;
  const positioned = nav.hasAttribute("data-positioned");
  if (positioned && indicator.dataset.clip === clip) return;

  nav.toggleAttribute("data-sliding", slide && positioned);
  indicator.dataset.clip = clip;
  indicator.style.clipPath = clip;
  nav.setAttribute("data-positioned", "");
}

function RequestCount({ count }: { count: number }) {
  return (
    <span className="atlas-nav-count">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">Входящие запросы: {count}</span>
    </span>
  );
}

export function HeaderNav(props: NavProps) {
  return (
    <SectionNavigation>
      {(selection) => <DesktopNav {...props} selection={selection} />}
    </SectionNavigation>
  );
}

function DesktopNav({
  incomingCount = 0,
  staff = false,
  author = false,
  selection,
}: NavProps & { selection: SectionSelection }) {
  const { pathname } = selection;
  const demo = useWorkspaceMode() === "demo";
  const navRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const indicator = indicatorRef.current;
    if (nav && indicator) positionIndicator(nav, indicator, true);
  }, [pathname, staff, author, demo]);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const indicator = indicatorRef.current;
    if (!nav || !indicator) return;

    const realign = () => positionIndicator(nav, indicator, false);
    const observer = new ResizeObserver(realign);
    observer.observe(nav);
    nav.querySelectorAll("a").forEach((link) => observer.observe(link));
    document.fonts.addEventListener("loadingdone", realign);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", realign);
    };
  }, [staff, author, demo]);

  return (
    <nav ref={navRef} aria-label="Основная навигация" className="campus-header-nav">
      <span ref={indicatorRef} aria-hidden="true" className="atlas-nav-indicator" />
      {navSections(staff, demo, author).map(({ href, navTitle }) =>
        href === "/login" ? null : (
          <Link
            key={href}
            href={href}
            aria-current={currentSection(selection, href)}
          >
            {navTitle}
            {(href === "/requests" || href === "/work") && incomingCount > 0 && (
              <RequestCount count={incomingCount} />
            )}
          </Link>
        )
      )}
    </nav>
  );
}

type MobileNavProps = NavProps & { onNavigate: () => void };

export function MobileNav(props: MobileNavProps) {
  return (
    <SectionNavigation>
      {(selection) => <MobileSections {...props} selection={selection} />}
    </SectionNavigation>
  );
}

function MobileSections({
  incomingCount = 0,
  staff = false,
  author = false,
  onNavigate,
  selection,
}: MobileNavProps & { selection: SectionSelection }) {
  const demo = useWorkspaceMode() === "demo";

  return (
    <nav aria-label="Основная навигация" className="campus-mobile-nav">
      {navSections(staff, demo, author).map(({ href, title }) => {
        const Icon = sectionIcons[href];
        return (
          <Link
            key={href}
            href={href}
            aria-current={currentSection(selection, href)}
            onNavigate={onNavigate}
          >
            {Icon && <Icon size={17} aria-hidden="true" />}
            {title}
            {(href === "/requests" || href === "/work") && incomingCount > 0 && (
              <RequestCount count={incomingCount} />
            )}
          </Link>
        );
      })}
    </nav>
  );
}
