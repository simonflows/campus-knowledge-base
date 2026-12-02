export const appearancePreferences = {
  motion: {
    attribute: "data-motion",
    key: "canon-motion",
    enabled: "off",
    fallback: "auto",
  },
  text: {
    attribute: "data-text-size",
    key: "canon-text-size",
    enabled: "large",
    fallback: "standard",
  },
} as const;

export const restoreSavedAppearancePreferences = `
  for (const { attribute, key, enabled, fallback } of ${JSON.stringify(Object.values(appearancePreferences))}) {
    function restore() {
      try {
        document.documentElement.setAttribute(attribute, localStorage.getItem(key) === enabled ? enabled : fallback);
      } catch {}
    }
    restore();
    window.addEventListener("storage", (event) => {
      if (event.key === key || event.key === null) restore();
    });
  }
`;
