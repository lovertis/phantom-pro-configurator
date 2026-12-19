export interface ArdorConfigImport {
  dpi: number[];
  debounce: number;
  sensor: string | null;
  source: "ardor-config-ini";
  deviceName: string;
  wiredProductId: string;
  receiverProductId: string;
}

export class ArdorConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArdorConfigError";
  }
}

function decodeBase64(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return atob(value.trim());
  } catch {
    return null;
  }
}

/** Import only known, bounded values from the Phantom PRO V2 wireless driver's INI.
 * This reads a text file only; it never communicates with or writes to a mouse.
 */
export function parseArdorConfig(source: string): ArdorConfigImport {
  if (typeof source !== "string" || new TextEncoder().encode(source).byteLength === 0 || new TextEncoder().encode(source).byteLength > 128 * 1024) {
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

  const option = sections.get("option");
  const device = sections.get("device1");
  if (!option || !device) throw new ArdorConfigError("Не найдены секции [Option] и [Device1].");

  // The official wireless package identifies this exact mouse/receiver pair using base64 strings.
  // Compare exact encoded identifiers from the official INI to avoid runtime-dependent decoding differences.
  const vendor = option.get("vid");
  const mousePid = option.get("m_pid");
  const receiverPid = option.get("d_pid");
  if (vendor !== "QXJkb3IzNTU0" || mousePid !== "QXJkb3JGNTJF" || receiverPid !== "QXJkb3JGNTJE") {
    throw new ArdorConfigError("Этот INI не идентифицирован как конфигурация Phantom PRO V2 Wireless.");
  }

  const maxGrade = Number(device.get("dpimaxgrade") ?? "6");
  if (!Number.isInteger(maxGrade) || maxGrade < 1 || maxGrade > 6) {
    throw new ArdorConfigError("В конфиге указано неподдерживаемое количество ступеней DPI.");
  }

  const range = (device.get("dpirange") ?? "50,26000,50").split(",").map((part) => Number(part.trim()));
  const minDpi = range[0] ?? 50;
  const maxDpi = range[1] ?? 26000;
  if (!Number.isInteger(minDpi) || !Number.isInteger(maxDpi) || minDpi < 50 || maxDpi > 26000 || minDpi > maxDpi) {
    throw new ArdorConfigError("Некорректный диапазон DPI в конфиге.");
  }

  // Some driver packages contain extra dormant DPI values after DPIMaxGrade.
  const dpi = (device.get("dpigrade") ?? "").split(",").slice(0, maxGrade).map((part) => Number(part.trim()));
  if (dpi.length !== maxGrade || dpi.some((value) => !Number.isInteger(value) || value < minDpi || value > maxDpi)) {
    throw new ArdorConfigError("Не удалось безопасно прочитать активные ступени DPI из конфига.");
  }

  const debounce = Number(device.get("keydebouncetime") ?? "4");
  if (!Number.isInteger(debounce) || debounce < 0 || debounce > 20) {
    throw new ArdorConfigError("Некорректное значение KeyDebounceTime.");
  }

  const sensor = decodeBase64(device.get("sensor"));
  return {
    dpi,
    debounce,
    sensor,
    source: "ardor-config-ini",
    deviceName: option.get("drivename") ?? "Phantom PRO V2 Wireless",
    wiredProductId: "F52E",
    receiverProductId: "F52D",
  };
}
