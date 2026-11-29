import type { AppearancePreferences, TextSize, ThemeMode } from "../types";

export const TEXT_SIZE_ZOOM: Record<TextSize, number> = {
  small: 0.92,
  medium: 1,
  large: 1.08,
};

export const ACCENT_SWATCHES: ReadonlyArray<{ id: string; label: string; hex: string }> = [
  { id: "violet", label: "Violet", hex: "#8b5cf6" },
  { id: "magenta", label: "Magenta", hex: "#ec4899" },
  { id: "red", label: "Red", hex: "#e11d48" },
  { id: "amber", label: "Amber", hex: "#f59e0b" },
  { id: "emerald", label: "Emerald", hex: "#10b981" },
  { id: "blue", label: "Blue", hex: "#3b82f6" },
  { id: "orange", label: "Orange", hex: "#f97316" },
  { id: "slate", label: "Slate", hex: "#64748b" },
];

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  theme: "system",
  textSize: "medium",
  accentColor: null,
  backgroundPath: null,
  backgroundBlur: 4,
  userPicturePath: null,
  backgroundUrl: null,
  userPictureUrl: null,
  userName: null,
};

const ACCENT_TOKEN_KEYS = [
  "--color-accent",
  "--color-accent-hover",
  "--color-accent-light",
  "--color-accent-subtle",
  "--color-brand",
  "--color-brand-hover",
  "--color-brand-content",
  "--color-brand-light",
  "--color-brand-light-content",
  "--color-info",
  "--color-info-light",
  "--color-border-hover",
] as const;

const APPEARANCE_CACHE_KEY = "alice:appearance";

export function resolveThemeAttribute(theme: ThemeMode): "light" | "dark" | null {
  if (theme === "light") return "light";
  if (theme === "dark") return "dark";
  return null;
}

export function resolveEffectiveDark(theme: ThemeMode, systemPrefersDark: boolean): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return systemPrefersDark;
}

export function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function applyTheme(
  theme: ThemeMode,
  root: HTMLElement | undefined = typeof document !== "undefined" ? document.documentElement : undefined,
): void {
  if (!root) return;
  const attr = resolveThemeAttribute(theme);
  if (attr) root.dataset.theme = attr;
  else root.removeAttribute("data-theme");
}

export function clampBlur(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_APPEARANCE_PREFERENCES.backgroundBlur;
  return Math.min(20, Math.max(0, Math.round(value)));
}

/**
 * Opacity for the surface scrim over the chat wallpaper, proportional to blur
 * with a floor that preserves readable contrast over bright or dark images.
 */
export function backgroundScrimOpacity(blur: number): number {
  return 0.68 + (clampBlur(blur) / 20) * 0.2;
}

type Rgb = { r: number; g: number; b: number };

export function parseHex(hex: string): Rgb | null {
  const trimmed = hex.trim();
  const match = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (!match) return null;
  const n = Number.parseInt(match[1]!, 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

function toHex({ r, g, b }: Rgb): string {
  const clampByte = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  return (
    "#" +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

function mixRgb(fg: Rgb, bg: Rgb, fgWeight: number): Rgb {
  const w = Math.min(1, Math.max(0, fgWeight));
  return {
    r: fg.r * w + bg.r * (1 - w),
    g: fg.g * w + bg.g * (1 - w),
    b: fg.b * w + bg.b * (1 - w),
  };
}

function relativeLuminance({ r, g, b }: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

const DARK_TEXT_HEX = "#141414";
const LIGHT_TEXT_HEX = "#fafafa";
const DARK_TEXT_LUM = relativeLuminance({ r: 0x14, g: 0x14, b: 0x14 });
const LIGHT_TEXT_LUM = relativeLuminance({ r: 0xfa, g: 0xfa, b: 0xfa });

/** Choose near-black or near-white foreground for maximum contrast on `hex`. */
export function contrastOnAccent(hex: string): "#141414" | "#fafafa" {
  const rgb = parseHex(hex);
  if (!rgb) return LIGHT_TEXT_HEX;
  const lum = relativeLuminance(rgb);
  return contrastRatio(lum, DARK_TEXT_LUM) >= contrastRatio(lum, LIGHT_TEXT_LUM)
    ? DARK_TEXT_HEX
    : LIGHT_TEXT_HEX;
}

export function deriveAccentTokens(hex: string, isDark: boolean): Record<string, string> | null {
  const base = parseHex(hex);
  if (!base) return null;

  const normalized = toHex(base);
  const white: Rgb = { r: 255, g: 255, b: 255 };
  const surface: Rgb = isDark ? { r: 0x14, g: 0x14, b: 0x14 } : { r: 0xff, g: 0xff, b: 0xff };

  const hover = toHex(mixRgb(white, base, 0.16));
  const light = toHex(mixRgb(base, surface, 0.15));
  const subtle = toHex(mixRgb(base, surface, 0.1));
  const content = contrastOnAccent(normalized);

  return {
    "--color-accent": normalized,
    "--color-accent-hover": hover,
    "--color-accent-light": light,
    "--color-accent-subtle": subtle,
    "--color-brand": normalized,
    "--color-brand-hover": hover,
    "--color-brand-content": content,
    "--color-brand-light": light,
    "--color-brand-light-content": normalized,
    "--color-info": normalized,
    "--color-info-light": light,
    "--color-border-hover": normalized,
  };
}

export function applyAccent(
  accentColor: string | null,
  isDark: boolean,
  root: HTMLElement | undefined = typeof document !== "undefined" ? document.documentElement : undefined,
): void {
  if (!root) return;
  const tokens = accentColor ? deriveAccentTokens(accentColor, isDark) : null;
  if (!tokens) {
    for (const key of ACCENT_TOKEN_KEYS) root.style.removeProperty(key);
    return;
  }
  for (const [key, value] of Object.entries(tokens)) {
    root.style.setProperty(key, value);
  }
}

export function applyAppearanceToDocument(
  prefs: Pick<AppearancePreferences, "theme" | "accentColor">,
  prefersDark: boolean = systemPrefersDark(),
  root: HTMLElement | undefined = typeof document !== "undefined" ? document.documentElement : undefined,
): void {
  if (!root) return;
  applyTheme(prefs.theme, root);
  applyAccent(prefs.accentColor, resolveEffectiveDark(prefs.theme, prefersDark), root);
}

export function fallbackUserInitial(userName?: string | null): string {
  const trimmed = userName?.trim() ?? "";
  return trimmed ? trimmed[0]!.toUpperCase() : "Y";
}

export function readCachedAppearance(): Pick<AppearancePreferences, "theme" | "textSize" | "accentColor"> | null {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AppearancePreferences>;
    return {
      theme: parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system" ? parsed.theme : "system",
      textSize: parsed.textSize === "small" || parsed.textSize === "medium" || parsed.textSize === "large" ? parsed.textSize : "medium",
      accentColor: typeof parsed.accentColor === "string" && parseHex(parsed.accentColor) ? parsed.accentColor.toLowerCase() : null,
    };
  } catch {
    return null;
  }
}

export function writeCachedAppearance(
  prefs: Pick<AppearancePreferences, "theme" | "textSize" | "accentColor">,
): void {
  try {
    window.localStorage.setItem(
      APPEARANCE_CACHE_KEY,
      JSON.stringify({
        theme: prefs.theme,
        textSize: prefs.textSize,
        accentColor: prefs.accentColor,
      }),
    );
  } catch {
    // ignore storage failures
  }
}
