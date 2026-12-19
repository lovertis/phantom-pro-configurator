export interface ArdorConfigImport {
  dpi: number[];
  debounce: number;
  sensor: string | null;
  source: "ardor-config-ini";
}

export class ArdorConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArdorConfigError";
  }
}

/** Read the portable, documented fields from an Ardor Config.ini.
 * This only imports profile data; it does not communicate with a mouse.
 */
export function parseArdorConfig(source: string): ArdorConfigImport {
  if (typeof source !== "string" || new TextEncoder().encode(source).byteLength > 128 * 1024) {
    throw new ArdorConfigError("Файл конфигурации пустой или слишком большой.");
  }

  const sections = new Map<string, Map<string, string>>();
  let section = "";
  for (const rawLine of source.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    const header = line.match(/^\[([^\]]+)\]$/);
    if (header) {
      section = header[1].trim().toLowerCase();
      if (!sections.has(section)) sections.set(section, new Map());
      continue;
    }
    const equals = line.indexOf("=");
    if (equals < 1 || !section) continue;
    const key = line.slice(0, equals).trim().toLowerCase();
    const value = line.slice(equals + 1).trim();
    sections.get(section)!.set(key, value);
  }

  const device = sections.get("device1");
  if (!device) throw new ArdorConfigError("Не найдена секция [Device1]. Это не похоже на конфиг Ardor.");

  const maxGrade = Number(device.get("dpimaxgrade") ?? "6");
  if (!Number.isInteger(maxGrade) || maxGrade < 1 || maxGrade > 6) {
    throw new ArdorConfigError("В конфиге указано неподдерживаемое количество ступеней DPI.");
  }

  const range = (device.get("dpirange") ?? "50,26000,50").split(",").map(Number);
  const minDpi = range[0] ?? 50;
  const maxDpi = range[1] ?? 26000;
  if (!Number.isInteger(minDpi) || !Number.isInteger(maxDpi) || minDpi < 50 || maxDpi > 26000 || minDpi > maxDpi) {
    throw new ArdorConfigError("Некорректный диапазон DPI в конфиге.");
  }

  const dpi = (device.get("dpigrade") ?? "").split(",").slice(0, maxGrade).map((part) => Number(part.trim()));
  if (dpi.length !== maxGrade || dpi.some((value) => !Number.isInteger(value) || value < minDpi || value > maxDpi)) {
    throw new ArdorConfigError("Не удалось безопасно прочитать ступени DPI из конфига.");
  }

  const debounce = Number(device.get("keydebouncetime") ?? "4");
  if (!Number.isInteger(debounce) || debounce < 0 || debounce > 20) {
    throw new ArdorConfigError("Некорректное значение KeyDebounceTime.");
  }

  return {
    dpi,
    debounce,
    sensor: device.get("sensor") ?? null,
    source: "ardor-config-ini",
  };
}
