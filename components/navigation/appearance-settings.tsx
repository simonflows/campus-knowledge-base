"use client";

import { Moon, Settings, Sun, Type, ZapOff } from "lucide-react";
import { useTheme } from "next-themes";
import { useId, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { appearancePreferences } from "./appearance-preferences";

const appearances = [
  { value: "light", label: "Светлая", icon: Sun },
  { value: "dark", label: "Тёмная", icon: Moon },
] as const;

const accessibilityOptions = [
  {
    preference: appearancePreferences.motion,
    label: "Уменьшить движение",
    description: "Меньше анимации и плавных переходов. Настройка устройства также учитывается.",
    icon: ZapOff,
  },
  {
    preference: appearancePreferences.text,
    label: "Увеличить текст",
    description: "Увеличивает размер текста в интерфейсе.",
    icon: Type,
  },
];

function observePreferences(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributeFilter: Object.values(appearancePreferences).map(({ attribute }) => attribute),
  });
  return () => observer.disconnect();
}

function AccessibilityOption({
  preference: { attribute, key, enabled, fallback },
  label,
  description,
  icon: Icon,
}: (typeof accessibilityOptions)[number]) {
  const descriptionId = useId();
  const checked = useSyncExternalStore(
    observePreferences,
    () => document.documentElement.getAttribute(attribute) === enabled,
    () => false,
  );

  function setChecked(value: boolean) {
    document.documentElement.setAttribute(attribute, value ? enabled : fallback);
    try {
      localStorage.setItem(key, value ? enabled : fallback);
    } catch {
      // The preference still applies in the current document.
    }
  }

  return (
    <div className="campus-settings-preference">
      <label>
        <Icon size={16} aria-hidden="true" />
        <span>{label}</span>
        <input
          type="checkbox"
          checked={checked}
          aria-describedby={descriptionId}
          onChange={(event) => setChecked(event.currentTarget.checked)}
        />
      </label>
      <p id={descriptionId}>{description}</p>
    </div>
  );
}

export function AppearanceSettings() {
  const { theme, setTheme } = useTheme();
  const radioName = useId();
  const selectedAppearance = theme === "dark" ? "dark" : "light";

  return (
    <Dialog>
      <DialogTrigger
        render={<Button type="button" variant="outline" />}
        className="campus-settings-trigger"
        title="Настройки"
      >
        <Settings data-icon="inline-start" aria-hidden="true" />
        <span>Настройки</span>
      </DialogTrigger>
      <DialogContent
        className="campus-settings-panel"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>Настройки</DialogTitle>
        </DialogHeader>
        <fieldset className="campus-settings-field">
          <legend>Тема оформления</legend>
          <div className="campus-settings-options">
            {appearances.map(({ value, label, icon: Icon }) => (
              <label key={value} className="campus-settings-option">
                <input
                  type="radio"
                  name={radioName}
                  value={value}
                  checked={selectedAppearance === value}
                  onChange={() => setTheme(value)}
                />
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="campus-settings-field campus-settings-accessibility">
          <legend>Доступность</legend>
          {accessibilityOptions.map((option) => (
            <AccessibilityOption key={option.preference.key} {...option} />
          ))}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}
