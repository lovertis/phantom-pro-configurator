import { describe, expect, it } from "vitest";
import { normalizeProfile, type ProfileData } from "./profileValidation";

const defaults: ProfileData = {
  dpi: [400, 800, 1200, 1600], debounce: 4, lod: 1, polling: 1000,
  motionSync: false, ripple: false, angleSnap: false, sleep: "5 мин",
  rotation: 0, wheelGuard: false, wheelWindow: 100, rgbMode: "Дыхание",
  rgbColor: "#4b8cff", brightness: 70, rgbSpeed: 5,
  buttonMap: ["ЛКМ", "ПКМ", "Средняя кнопка", "Вперёд", "Назад", "Цикл DPI"],
};

describe("normalizeProfile", () => {
  it("copies defaults for invalid input without sharing mutable arrays", () => {
    const normalized = normalizeProfile(null, defaults);
    expect(normalized).toEqual(defaults);
    normalized.dpi.push(999);
    expect(defaults.dpi).toHaveLength(4);
  });

  it("drops unknown properties and clamps bounded settings", () => {
    const normalized = normalizeProfile({
      dpi: [100, 99999, 800], debounce: 99, rotation: 100,
      brightness: -4, rgbSpeed: 50, rgbColor: "red",
      polling: 333, unexpected: "injected",
    }, defaults);
    expect(normalized.dpi).toEqual([100, 800]);
    expect(normalized.debounce).toBe(20);
    expect(normalized.rotation).toBe(30);
    expect(normalized.brightness).toBe(0);
    expect(normalized.rgbSpeed).toBe(10);
    expect(normalized.rgbColor).toBe(defaults.rgbColor);
    expect(normalized.polling).toBe(1000);
    expect("unexpected" in normalized).toBe(false);
  });

  it("normalizes button mappings and limits them to six entries", () => {
    const normalized = normalizeProfile({ buttonMap: ["A".repeat(80), 42] }, defaults);
    expect(normalized.buttonMap).toHaveLength(6);
    expect(normalized.buttonMap[0]).toHaveLength(40);
    expect(normalized.buttonMap[1]).toBe("Отключена");
  });
});
