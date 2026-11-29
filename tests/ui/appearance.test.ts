import { describe, expect, it } from "vitest";
import {
  ACCENT_SWATCHES,
  TEXT_SIZE_ZOOM,
  applyAccent,
  applyTheme,
  backgroundScrimOpacity,
  clampBlur,
  contrastOnAccent,
  deriveAccentTokens,
  fallbackUserInitial,
  resolveEffectiveDark,
  resolveThemeAttribute,
} from "../../src/ui/lib/appearance";

function fakeRoot(): HTMLElement {
  const attrs = new Map<string, string>();
  const styles = new Map<string, string>();
  const dataset: Record<string, string | undefined> = {};

  return {
    dataset: new Proxy(dataset, {
      set(_target, prop: string, value: string) {
        dataset[prop] = value;
        attrs.set(`data-${prop}`, value);
        return true;
      },
      deleteProperty(_target, prop: string) {
        delete dataset[prop];
        attrs.delete(`data-${prop}`);
        return true;
      },
    }),
    removeAttribute(name: string) {
      attrs.delete(name);
      if (name.startsWith("data-")) delete dataset[name.slice(5)];
    },
    getAttribute(name: string) {
      return attrs.get(name) ?? null;
    },
    style: {
      setProperty(k: string, v: string) {
        styles.set(k, v);
      },
      removeProperty(k: string) {
        styles.delete(k);
        return "";
      },
      getPropertyValue(k: string) {
        return styles.get(k) ?? "";
      },
    },
  } as unknown as HTMLElement;
}

describe("theme resolution", () => {
  it("resolves system, light, and dark to the applied data-theme attribute", () => {
    expect(resolveThemeAttribute("light")).toBe("light");
    expect(resolveThemeAttribute("dark")).toBe("dark");
    expect(resolveThemeAttribute("system")).toBeNull();

    const root = fakeRoot();
    applyTheme("dark", root);
    expect(root.getAttribute("data-theme")).toBe("dark");
    expect(root.dataset.theme).toBe("dark");

    applyTheme("light", root);
    expect(root.getAttribute("data-theme")).toBe("light");
    expect(root.dataset.theme).toBe("light");

    // Switching back to system removes data-theme completely without leaving a stale attribute
    applyTheme("system", root);
    expect(root.getAttribute("data-theme")).toBeNull();
    expect(root.dataset.theme).toBeUndefined();
  });

  it("computes effective dark mode from theme selection and OS preference", () => {
    expect(resolveEffectiveDark("dark", false)).toBe(true);
    expect(resolveEffectiveDark("light", true)).toBe(false);
    expect(resolveEffectiveDark("system", true)).toBe(true);
    expect(resolveEffectiveDark("system", false)).toBe(false);
  });

  it("defines the three text-size zoom scales", () => {
    expect(TEXT_SIZE_ZOOM).toEqual({ small: 0.92, medium: 1, large: 1.08 });
  });
});

describe("accent derivation and contrast", () => {
  it("exposes all eight swatches", () => {
    expect(ACCENT_SWATCHES.map((s) => s.id)).toEqual([
      "violet",
      "magenta",
      "red",
      "amber",
      "emerald",
      "blue",
      "orange",
      "slate",
    ]);
  });

  it("picks near-black foreground for pale accents and near-white for dark accents", () => {
    expect(contrastOnAccent("#f2ecdf")).toBe("#141414");
    expect(contrastOnAccent("#fde047")).toBe("#141414");
    expect(contrastOnAccent("#f59e0b")).toBe("#141414");
    expect(contrastOnAccent("#1e293b")).toBe("#fafafa");
    expect(contrastOnAccent("#0606ac")).toBe("#fafafa");
    expect(contrastOnAccent("#6d28d9")).toBe("#fafafa");
  });

  it("derives hover, ~15% light, ~10% subtle, and contrast tokens dynamically", () => {
    const darkTokens = deriveAccentTokens("#8b5cf6", true);
    expect(darkTokens).not.toBeNull();
    expect(darkTokens!["--color-accent"]).toBe("#8b5cf6");
    expect(darkTokens!["--color-brand"]).toBe("#8b5cf6");
    expect(darkTokens!["--color-info"]).toBe("#8b5cf6");
    // #8b5cf6 has higher WCAG contrast against #141414 (4.35) than #fafafa (4.06)
    expect(darkTokens!["--color-brand-content"]).toBe("#141414");
    expect(deriveAccentTokens("#6d28d9", true)!["--color-brand-content"]).toBe("#fafafa");
    expect(darkTokens!["--color-accent-hover"]).not.toBe("#8b5cf6");
    // 15% of #8b5cf6 (139, 92, 246) over #141414 (20, 20, 20) -> (38, 31, 54) -> #261f36
    expect(darkTokens!["--color-accent-light"]).toBe("#261f36");
    // 10% of #8b5cf6 over #141414 -> (32, 27, 43) -> #201b2b
    expect(darkTokens!["--color-accent-subtle"]).toBe("#201b2b");

    const lightTokens = deriveAccentTokens("#f2ecdf", false);
    expect(lightTokens!["--color-brand-content"]).toBe("#141414");
    expect(lightTokens!["--color-accent-light"]).toBe("#fdfcfa");

    const root = fakeRoot();
    applyAccent("#8b5cf6", true, root);
    expect(root.style.getPropertyValue("--color-accent")).toBe("#8b5cf6");
    expect(root.style.getPropertyValue("--color-brand-content")).toBe("#141414");

    applyAccent("#6d28d9", true, root);
    expect(root.style.getPropertyValue("--color-brand-content")).toBe("#fafafa");

    applyAccent(null, true, root);
    expect(root.style.getPropertyValue("--color-accent")).toBe("");
    expect(root.style.getPropertyValue("--color-brand-content")).toBe("");
  });
});

describe("blur clamping and scrim opacity", () => {
  it("clamps blur values to 0-20 px", () => {
    expect(clampBlur(-5)).toBe(0);
    expect(clampBlur(0)).toBe(0);
    expect(clampBlur(4.4)).toBe(4);
    expect(clampBlur(12.6)).toBe(13);
    expect(clampBlur(20)).toBe(20);
    expect(clampBlur(999)).toBe(20);
    expect(clampBlur(Number.NaN)).toBe(4);
  });

  it("scales scrim opacity monotonically with clamped blur", () => {
    const low = backgroundScrimOpacity(0);
    const mid = backgroundScrimOpacity(4);
    const high = backgroundScrimOpacity(20);
    expect(low).toBeGreaterThanOrEqual(0.65);
    expect(mid).toBeGreaterThan(low);
    expect(high).toBeGreaterThan(mid);
    expect(backgroundScrimOpacity(50)).toBe(high);
  });
});

describe("fallback user avatar letter", () => {
  it("uses the uppercased first letter of a known name, otherwise Y", () => {
    expect(fallbackUserInitial("alice")).toBe("A");
    expect(fallbackUserInitial("  Jesus ")).toBe("J");
    expect(fallbackUserInitial("")).toBe("Y");
    expect(fallbackUserInitial("   ")).toBe("Y");
    expect(fallbackUserInitial(null)).toBe("Y");
    expect(fallbackUserInitial(undefined)).toBe("Y");
  });
});
