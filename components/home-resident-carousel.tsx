"use client";

import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { HomeResidentLink } from "@/components/home-resident-link";

import type { University } from "@/lib/data";

type Resident = University & { href: string };

const pixelsPerSecond = 51;

function animateResidents(
  track: HTMLDivElement,
  list: HTMLUListElement,
  first: HTMLElement,
  copy: HTMLElement
) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const documentRoot = document.documentElement;
  let visible = false;
  let pressed = false;
  let touchStart: { x: number; y: number } | null = null;
  let horizontalSwipe = false;
  let idleUntil = 0;
  let wake = 0;
  let frame = 0;
  let cycle = 0;
  let previousTime = 0;
  let offset = 0;

  let moving = false;
  function paint() {
    list.style.transform = "translate3d(" + -offset + "px, 0, 0)";
  }

  function advance(now: number) {
    const elapsed = previousTime ? Math.min(now - previousTime, 64) : 0;
    previousTime = now;
    // The compositor keeps fractional positions between frames and through the seam.
    offset =
      (offset + Math.sign(cycle) * (elapsed / 1000) * pixelsPerSecond) % cycle;
    paint();
    frame = requestAnimationFrame(advance);
  }

  function sync() {
    cancelAnimationFrame(frame);
    window.clearTimeout(wake);
    if (moving) {
      list.style.removeProperty("transform");
      list.style.removeProperty("will-change");
      track.scrollLeft = offset;
      moving = false;
    }
    if (
      !visible ||
      !cycle ||
      document.hidden ||
      pressed ||
      track.matches(":focus-visible") ||
      track.querySelector(":focus-visible") ||
      reduced.matches ||
      documentRoot.dataset.motion === "off"
    )
      return;
    const delay = idleUntil - performance.now();
    if (delay > 0) {
      wake = window.setTimeout(sync, delay);
      return;
    }
    previousTime = 0;
    offset = track.scrollLeft % cycle;
    track.scrollLeft = 0;
    list.style.willChange = "transform";
    moving = true;
    paint();
    frame = requestAnimationFrame(advance);
  }

  function measure() {
    cycle =
      copy.getBoundingClientRect().left - first.getBoundingClientRect().left;
    const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
    if (Math.abs(cycle) - gap < track.clientWidth) cycle = 0;
    sync();
  }
  function onPointerDown(event: PointerEvent) {
    if (event.pointerType === "touch") return;
    pressed = true;
    sync();
  }
  function onPointerUp(event: PointerEvent) {
    if (event.pointerType === "touch" || !pressed) return;
    pressed = false;
    sync();
  }
  function onWheel(event: WheelEvent) {
    if (event.ctrlKey || !(
      Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
      (event.shiftKey && event.deltaY)
    )) return;
    idleUntil = performance.now() + 1800;
    sync();
  }
  function onTouchStart(event: TouchEvent) {
    const finger = event.touches[0];
    if (!finger) return;
    touchStart = { x: finger.clientX, y: finger.clientY };
    horizontalSwipe = false;
    pressed = true;
    sync();
  }
  function onTouchMove(event: TouchEvent) {
    const finger = event.touches[0];
    if (!touchStart || !finger || horizontalSwipe) return;
    const x = Math.abs(finger.clientX - touchStart.x);
    const y = Math.abs(finger.clientY - touchStart.y);
    if (Math.max(x, y) < 6) return;
    if (x > y) horizontalSwipe = true;
    else {
      touchStart = null;
      pressed = false;
      sync();
    }
  }
  function onTouchEnd(event: TouchEvent) {
    if (event.touches.length || !touchStart) return;
    if (horizontalSwipe) idleUntil = performance.now() + 1800;
    pressed = false;
    touchStart = null;
    sync();
  }
  function onFocusOut() {
    queueMicrotask(sync);
  }

  const resized = new ResizeObserver(measure);
  resized.observe(track);
  resized.observe(first);
  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  intersection.observe(track);
  const preferences = new MutationObserver(sync);
  preferences.observe(documentRoot, { attributeFilter: ["data-motion"] });

  track.addEventListener("pointerdown", onPointerDown);
  track.addEventListener("wheel", onWheel, { passive: true });
  track.addEventListener("touchstart", onTouchStart, { passive: true });
  track.addEventListener("touchmove", onTouchMove, { passive: true });
  track.addEventListener("touchend", onTouchEnd);
  track.addEventListener("touchcancel", onTouchEnd);
  track.addEventListener("keydown", sync);
  track.addEventListener("focusin", sync);
  track.addEventListener("focusout", onFocusOut);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  document.addEventListener("visibilitychange", sync);
  reduced.addEventListener("change", sync);
  return () => {
    visible = false;
    sync();
    resized.disconnect();
    intersection.disconnect();
    preferences.disconnect();
    track.removeEventListener("pointerdown", onPointerDown);
    track.removeEventListener("wheel", onWheel);
    track.removeEventListener("touchstart", onTouchStart);
    track.removeEventListener("touchmove", onTouchMove);
    track.removeEventListener("touchend", onTouchEnd);
    track.removeEventListener("touchcancel", onTouchEnd);
    track.removeEventListener("keydown", sync);
    track.removeEventListener("focusin", sync);
    track.removeEventListener("focusout", onFocusOut);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    document.removeEventListener("visibilitychange", sync);
    reduced.removeEventListener("change", sync);
  };
}

function useResidentMotion(
  viewport: RefObject<HTMLDivElement | null>,
  count: number
) {
  useEffect(() => {
    const track = viewport.current;
    const list = track?.querySelector("ul");
    const first = list?.querySelector<HTMLElement>("[data-resident-id]");
    const copy = track?.querySelector<HTMLElement>("[data-resident-copy]");
    if (track && list && first && copy)
      return animateResidents(track, list, first, copy);
  }, [viewport, count]);
}

function ResidentCard({ resident }: { resident: Resident }) {
  return (
    <>
      <div className="atlas-uni-top">
        <span className="atlas-uni-monogram" aria-hidden="true">
          {resident.monogram}
        </span>
        <div className="atlas-uni-name">
          <strong>{resident.shortName}</strong>
        </div>
        <ArrowUpRight
          className="atlas-uni-arrow"
          size={17}
          aria-hidden="true"
        />
        <span className="atlas-uni-full-name">{resident.fullName}</span>
      </div>
      <p className="canon-resident-profile">{resident.profile}</p>
      <div className="atlas-uni-tags">
        {resident.tags.slice(0, 3).map((tag) => (
          <span key={tag}>{tag}</span>
        ))}
      </div>
    </>
  );
}

export function HomeResidentCarousel({
  residents,
}: {
  residents: Resident[];
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const count = residents.length;
  useResidentMotion(viewport, count);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const track = event.currentTarget;
    const links = Array.from(
      track.querySelectorAll<HTMLAnchorElement>(
        "li:not([data-resident-copy]) a"
      )
    );
    if (!links.length) return;
    const rtl = getComputedStyle(track).direction === "rtl";
    const next = rtl ? "ArrowLeft" : "ArrowRight";
    const previous = rtl ? "ArrowRight" : "ArrowLeft";
    const focused = links.indexOf(event.target as HTMLAnchorElement);
    let target: number;
    if (event.key === "Home") target = 0;
    else if (event.key === "End") target = links.length - 1;
    else if (event.key === next) target = (focused + 1) % links.length;
    else if (event.key === previous)
      target = (Math.max(0, focused) - 1 + links.length) % links.length;
    else return;
    event.preventDefault();
    links[target].focus({ preventScroll: true });
    links[target].scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  }

  return (
    <div>

      {!!count && (
        <>
          <p className="sr-only" id="canon-resident-instructions">
            Используйте стрелки для перехода между вузами. Клавиши Home и End
            перемещают к началу и концу списка.
          </p>
          <div
            ref={viewport}
            id="canon-resident-viewport"
            className="canon-resident-viewport"
            role="group"
            aria-label="Карточки вузов"
            aria-describedby="canon-resident-instructions"
            tabIndex={0}
            onKeyDown={onKeyDown}
            onFocusCapture={(event) => {
              if (event.target !== event.currentTarget && event.target.matches(":focus-visible"))
                event.target.scrollIntoView({
                  block: "nearest",
                  inline: "nearest",
                  behavior: "instant",
                });
            }}
          >
            <ul className="canon-resident-list" role="list">
              {residents.map((resident) => (
                <li
                  className="atlas-uni-card"
                  key={resident.id}
                  data-resident-id={resident.id}
                >
                  <HomeResidentLink id={resident.id} href={resident.href}>
                    <ResidentCard resident={resident} />
                  </HomeResidentLink>
                </li>
              ))}
              {count > 1 &&
                residents.map((resident) => (
                  <li
                    className="atlas-uni-card"
                    key={"copy-" + resident.id}
                    data-resident-id={resident.id}
                    data-resident-copy=""
                    aria-hidden="true"
                  >
                    <HomeResidentLink
                      id={resident.id}
                      href={resident.href}
                      mirrored
                    >
                      <ResidentCard resident={resident} />
                    </HomeResidentLink>
                  </li>
                ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
