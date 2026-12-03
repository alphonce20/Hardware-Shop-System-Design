import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { translateText, type Language } from "../lib/i18n/translate";

type Theme = "light" | "dark";

const LANGUAGE_KEY = "hardware-language";
const THEME_KEY = "hardware-theme";
const ATTRIBUTES = ["placeholder", "aria-label", "title"] as const;
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"]);

interface Preferences {
  language: Language;
  setLanguage: (language: Language) => void;
  theme: Theme;
  toggleTheme: () => void;
  t: (text: string) => string;
}

const PreferencesContext = createContext<Preferences | null>(null);

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function initialTheme(): Theme {
  const stored = readStored<Theme | "">(THEME_KEY, ["light", "dark", ""], "");
  if (stored) return stored;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

interface Record_ { orig: string; out: string }

// Translates rendered text in place so every page is covered without wrapping each string.
// React keeps writing English; the observer re-translates whatever it writes.
function useDomTranslation(language: Language) {
  const textRecords = useRef(new WeakMap<Text, Record_>());
  const attrRecords = useRef(new WeakMap<Element, Map<string, Record_>>());

  useEffect(() => {
    const translatable = (node: Node) => {
      const parent = node.parentElement;
      return !!parent && !SKIP_TAGS.has(parent.tagName) && !parent.closest("[data-no-translate]");
    };
    const applyText = (node: Text) => {
      if (!translatable(node)) return;
      const record = textRecords.current.get(node);
      const orig = record && node.nodeValue === record.out ? record.orig : node.nodeValue ?? "";
      const out = translateText(orig, language);
      if (out !== node.nodeValue) node.nodeValue = out;
      textRecords.current.set(node, { orig, out });
    };
    const applyAttribute = (element: Element, name: string) => {
      const current = element.getAttribute(name);
      if (current === null) return;
      const records = attrRecords.current.get(element) ?? new Map<string, Record_>();
      const record = records.get(name);
      const orig = record && current === record.out ? record.orig : current;
      const out = translateText(orig, language);
      if (out !== current) element.setAttribute(name, out);
      records.set(name, { orig, out });
      attrRecords.current.set(element, records);
    };
    const applyTree = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) return applyText(root as Text);
      if (root.nodeType !== Node.ELEMENT_NODE) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) applyText(node as Text);
      const elements = [root as Element, ...Array.from((root as Element).querySelectorAll("[placeholder],[aria-label],[title]"))];
      for (const element of elements) for (const name of ATTRIBUTES) applyAttribute(element, name);
    };

    document.documentElement.lang = language;
    applyTree(document.body);
    if (language === "en") return;

    const observer = new MutationObserver((mutations) => {
      observer.disconnect();
      for (const mutation of mutations) {
        if (mutation.type === "childList") mutation.addedNodes.forEach(applyTree);
        else if (mutation.type === "characterData") applyText(mutation.target as Text);
        else if (mutation.attributeName) applyAttribute(mutation.target as Element, mutation.attributeName);
      }
      observer.observe(document.body, config);
    });
    const config = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [...ATTRIBUTES] };
    observer.observe(document.body, config);
    return () => observer.disconnect();
  }, [language]);
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => readStored<Language>(LANGUAGE_KEY, ["en", "sw"], "en"));
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useDomTranslation(language);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem(THEME_KEY, theme); } catch { /* storage unavailable */ }
  }, [theme]);

  const value = useMemo<Preferences>(() => ({
    language,
    theme,
    setLanguage: (next) => {
      setLanguageState(next);
      try { window.localStorage.setItem(LANGUAGE_KEY, next); } catch { /* storage unavailable */ }
    },
    toggleTheme: () => setTheme((current) => (current === "dark" ? "light" : "dark")),
    t: (text) => translateText(text, language),
  }), [language, theme]);

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): Preferences {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error("usePreferences must be used inside PreferencesProvider");
  return value;
}

export function PreferenceControls({ floating = false }: { floating?: boolean }) {
  const { language, setLanguage, theme, toggleTheme, t } = usePreferences();
  const label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return (
    <div className={`preference-controls ${floating ? "floating-prefs" : ""}`} data-no-translate>
      <button type="button" className="lang-toggle" onClick={() => setLanguage(language === "en" ? "sw" : "en")} aria-label={t("Language")} title={language === "en" ? "Kiswahili" : "English"}>
        {language === "en" ? "SW" : "EN"}
      </button>
      <button type="button" className="theme-toggle" onClick={toggleTheme} aria-label={t(label)} title={t(label)}>
        {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
      </button>
    </div>
  );
}
