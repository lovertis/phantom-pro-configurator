export type ProfileData = {
  dpi: number[];
  debounce: number;
  lod: number;
  polling: number;
  motionSync: boolean;
  ripple: boolean;
  angleSnap: boolean;
  sleep: string;
  rotation: number;
  wheelGuard: boolean;
  wheelWindow: number;
  rgbMode: string;
  rgbColor: string;
  brightness: number;
  rgbSpeed: number;
  buttonMap: string[];
};

const sleepOptions = ["30 сек", "1 мин", "2 мин", "3 мин", "5 мин", "20 мин", "30 мин"];
const pollingOptions = [125, 250, 500, 1000];
const wheelOptions = [50, 75, 100, 150, 200, 300];
const rgbModes = ["Один цвет", "Дыхание", "Неон / волна", "Выкл"];

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

/** Whitelist and normalize untrusted profile data from localStorage or imported JSON. */
export function normalizeProfile(raw: unknown, defaults: ProfileData): ProfileData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...defaults, dpi: [...defaults.dpi], buttonMap: [...defaults.buttonMap] };
  }
  const value = raw as Record<string, unknown>;
  const dpi = Array.isArray(value.dpi)
    ? value.dpi.filter((v): v is number => typeof v === "number" && Number.isInteger(v) && v >= 100 && v <= 26000).slice(0, 6)
    : [...defaults.dpi];
  const buttons = Array.isArray(value.buttonMap)
    ? value.buttonMap.slice(0, 6).map(v => typeof v === "string" ? v.slice(0, 40) : "Отключена")
    : [...defaults.buttonMap];
  const enumValue = <T extends string | number>(candidate: unknown, options: readonly T[], fallback: T): T =>
    options.includes(candidate as T) ? candidate as T : fallback;
  const numberValue = (candidate: unknown, fallback: number, min: number, max: number) =>
    typeof candidate === "number" && Number.isFinite(candidate) ? Math.max(min, Math.min(max, candidate)) : fallback;

  return {
    dpi: dpi.length ? dpi : [...defaults.dpi],
    debounce: boundedInteger(value.debounce, defaults.debounce, 0, 20),
    lod: enumValue(value.lod, [1, 2] as const, defaults.lod),
    polling: enumValue(value.polling, pollingOptions, defaults.polling),
    motionSync: typeof value.motionSync === "boolean" ? value.motionSync : defaults.motionSync,
    ripple: typeof value.ripple === "boolean" ? value.ripple : defaults.ripple,
    angleSnap: typeof value.angleSnap === "boolean" ? value.angleSnap : defaults.angleSnap,
    sleep: enumValue(value.sleep, sleepOptions, defaults.sleep),
    rotation: numberValue(value.rotation, defaults.rotation, -30, 30),
    wheelGuard: typeof value.wheelGuard === "boolean" ? value.wheelGuard : defaults.wheelGuard,
    wheelWindow: enumValue(value.wheelWindow, wheelOptions, defaults.wheelWindow),
    rgbMode: enumValue(value.rgbMode, rgbModes, defaults.rgbMode),
    rgbColor: typeof value.rgbColor === "string" && /^#[0-9a-fA-F]{6}$/.test(value.rgbColor) ? value.rgbColor : defaults.rgbColor,
    brightness: numberValue(value.brightness, defaults.brightness, 0, 100),
    rgbSpeed: boundedInteger(value.rgbSpeed, defaults.rgbSpeed, 1, 10),
    buttonMap: Array.from({ length: 6 }, (_, i) => buttons[i] ?? defaults.buttonMap[i]),
  };
}
