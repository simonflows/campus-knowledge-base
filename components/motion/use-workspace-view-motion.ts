"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

const viewTiming = {
  duration: 320,
  easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
};

function resizeFrames(from: number, to: number) {
  return [
    { blockSize: `${from}px`, overflow: "clip" },
    { blockSize: `${to}px`, overflow: "clip" },
  ];
}

export function useWorkspaceViewMotion(
  region: RefObject<HTMLElement | null>,
  view: string,
  layout?: RefObject<HTMLElement | null>
) {
  const previousView = useRef(view);
  const size = useRef({ natural: 0, animation: null as Animation | null });

  useLayoutEffect(() => {
    const node = region.current;
    const container = layout?.current;
    if (!node || !container) return;

    const measurements = size.current;
    measurements.natural = node.offsetHeight;
    const observer = new ResizeObserver(() => {
      const natural = node.offsetHeight;
      if (natural === measurements.natural) return;
      measurements.natural = natural;

      // When a loading panel is replaced, keep the current layout frame as
      // the starting size and finish at the size of the newly loaded content.
      const animation = measurements.animation;
      if (
        animation?.playState === "running" &&
        animation.effect instanceof KeyframeEffect
      ) {
        const height = container.getBoundingClientRect().height;
        const remaining =
          Number(animation.effect.getTiming().duration) -
          Number(animation.currentTime);
        animation.effect.setKeyframes(resizeFrames(height, natural));
        animation.effect.updateTiming({ duration: Math.max(90, remaining) });
        animation.currentTime = 0;
      }
    });
    observer.observe(node);

    return () => {
      observer.disconnect();
      measurements.animation?.cancel();
    };
  }, [layout, region]);

  useLayoutEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;

    const node = region.current;
    const container = layout?.current;
    const measurements = size.current;
    const from =
      measurements.animation && container
        ? container.getBoundingClientRect().height
        : measurements.natural;
    measurements.animation?.cancel();
    measurements.animation = null;
    const to = container && node ? node.offsetHeight : 0;
    measurements.natural = to;

    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const root = document.documentElement;
    if (
      !node?.animate ||
      document.hidden ||
      preference.matches ||
      root.dataset.motion === "off"
    )
      return;

    // Apply the first frame before the browser paints the newly selected view.
    const animation = node.animate(
      [
        { opacity: 0.2, translate: "0 22px" },
        { opacity: 1, translate: "0 0" },
      ],
      viewTiming
    );
    const resize =
      container && from > 0 && Math.abs(from - to) >= 16
        ? container.animate(resizeFrames(from, to), viewTiming)
        : null;
    measurements.animation = resize;
    const respectPreference = () => {
      if (preference.matches || root.dataset.motion === "off") {
        animation.cancel();
        resize?.cancel();
      }
    };
    const motionSetting = new MutationObserver(respectPreference);
    motionSetting.observe(root, {
      attributes: true,
      attributeFilter: ["data-motion"],
    });
    preference.addEventListener("change", respectPreference);

    const stopWatching = () => {
      motionSetting.disconnect();
      preference.removeEventListener("change", respectPreference);
    };
    void Promise.allSettled([animation.finished, resize?.finished]).then(() => {
      if (measurements.animation === resize) measurements.animation = null;
      stopWatching();
    });

    return () => {
      stopWatching();
      animation.cancel();
    };
  }, [layout, region, view]);
}
