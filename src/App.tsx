import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity, AlertCircle, ArrowDown, ChevronDown, Crosshair, Gauge,
  Gamepad2, Keyboard, Minus, Mouse, MousePointer2, Palette, Plus, Radio,
  RotateCcw, Settings2, ShieldCheck, SlidersHorizontal, Usb, X, Upload,
  FileText, Clock3, RotateCw, ExternalLink, Link2, Info, Zap, Save, Trash2, Download, RotateCcw as ResetIcon,
} from "lucide-react";
import { parseMacro } from "./lib/macroImport";
import type { MacroParseResult } from "./lib/macroImport";
import { parseArdorConfig } from "./lib/ardorConfig";
import { normalizeProfile } from "./lib/profileValidation";
import { parseVendorPacketPreview } from "./lib/hidPacketPreview";
import { formatUsbRevision, selectPreferredConnection } from "./lib/deviceInfo";

type VendorDriverStatus = { installed: boolean; dllName: string | null; exportedFunctions: number; details: string };
type HidCaptureResult = { vendorId: number; productId: number; interfaceNumber: number; usagePage: number; usage: number; durationMs: number; truncated: boolean; reports: { elapsedMs: number; byteCount: number; reportHex: string }[] };
type HidDevice = {
  deviceIndex: number; vendorId: number; productId: number; productString: string | null; manufacturerString: string | null;
  interfaceNumber: number; usagePage: number; usage: number; releaseNumber: number;
  candidateMode: "wired" | "receiver" | null; isVendorInterface: boolean;
};
function hidDeviceKey(device: HidDevice): string {
  return [device.deviceIndex, device.vendorId, device.productId, device.interfaceNumber, device.usagePage, device.usage].join(":");
}
type Tab = "buttons" | "dpi" | "performance" | "macros" | "lighting" | "settings";
type Profile = { dpi: number[]; debounce: number; lod: number; polling: number; motionSync: boolean; ripple: boolean; angleSnap: boolean; sleep: string; rotation: number; wheelGuard: boolean; wheelWindow: number; rgbMode: string; rgbColor: string; brightness: number; rgbSpeed: number; buttonMap: string[] };
type ImportedMacro = MacroParseResult & { name: string; source: string; format: string };
type DisplayAction = { type: string; detail: string; delayMs?: number };
function describeAction(action: MacroParseResult["actions"][number]): DisplayAction {
  switch (action.type) {
    case "keyDown": case "keyUp": return { type: action.type === "keyDown" ? "Нажатие клавиши" : "Отпускание клавиши", detail: action.key };
    case "move": return { type: "Относительное движение", detail: `dx ${action.x}, dy ${action.y}` };
    case "delay": return { type: "Задержка", detail: `${action.ms} мс`, delayMs: action.ms };
    case "pressMouseButton": case "releaseMouseButton": return { type: action.type === "pressMouseButton" ? "Нажатие кнопки мыши" : "Отпускание кнопки мыши", detail: `Button ${action.button}` };
  }
}
const defaultProfile: Profile = { dpi: [400, 800, 1200, 1600], debounce: 4, lod: 1, polling: 1000, motionSync: false, ripple: false, angleSnap: false, sleep: "5 мин", rotation: 0, wheelGuard: false, wheelWindow: 100, rgbMode: "Дыхание", rgbColor: "#4b8cff", brightness: 70, rgbSpeed: 5, buttonMap: ["ЛКМ", "ПКМ", "Средняя кнопка", "Вперёд", "Назад", "Цикл DPI"] };
const profileKey = "phantom-control-profiles-v1";
const navItems: { id: Tab; label: string; icon: typeof Gauge }[] = [
  { id: "buttons", label: "Кнопки", icon: Mouse }, { id: "dpi", label: "DPI", icon: Crosshair },
  { id: "performance", label: "Производительность", icon: Gauge }, { id: "macros", label: "Макросы", icon: Keyboard },
  { id: "lighting", label: "Подсветка", icon: Palette }, { id: "settings", label: "Настройки", icon: Settings2 },
];
function freshProfile(): Profile { return { ...defaultProfile, dpi: [...defaultProfile.dpi], buttonMap: [...defaultProfile.buttonMap] }; }
function loadProfiles(): Profile[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(profileKey) ?? "null");
    if (!Array.isArray(parsed)) return Array.from({ length: 4 }, freshProfile);
    return Array.from({ length: 4 }, (_, i) => normalizeProfile(parsed[i], defaultProfile));
  } catch { return Array.from({ length: 4 }, freshProfile); }
}
function Titlebar() { const win = getCurrentWindow(); return <header className="titlebar" data-tauri-drag-region onMouseDown={(event) => { if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return; void win.startDragging(); }}><div className="brand-lockup" data-tauri-drag-region><div className="brand-mark"><Crosshair size={15} strokeWidth={2.4} /></div><span>PHANTOM<span className="brand-light"> CONTROL</span></span><span className="titlebar-version">BETA 0.2</span></div><div className="titlebar-status"><span className="status-pill"><i/>DEVICE CENTER</span><span className="titlebar-separator"/><span className="titlebar-readonly">USB HID <b>·</b> READ ONLY</span></div><div className="window-actions"><button aria-label="Свернуть" onClick={() => void win.minimize()}><Minus size={14} /></button><button aria-label="Закрыть" className="close-window" onClick={() => void win.close()}><X size={15} /></button></div></header>; }
function SectionHeader({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) { return <div className="section-header"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action && <div className="section-action">{action}</div>}</div>; }
function DevicePanel({ devices, busy, error, onScan }: { devices: HidDevice[]; busy: boolean; error: string | null; onScan: () => void }) {
  const wired = devices.filter(d => d.candidateMode === "wired"), receiver = devices.filter(d => d.candidateMode === "receiver");
  const vendorCandidates = devices.filter(d => d.candidateMode && d.isVendorInterface);
  const active = selectPreferredConnection(devices);
  const matched = Boolean(active);
  const mode = active?.candidateMode === "wired" ? "Найден USB-кандидат · кабель" : active?.candidateMode === "receiver" ? "Найден USB-кандидат · 2.4G" : "Кандидат не найден";
  const interfaceStatus = vendorCandidates.length
    ? `Вендорских интерфейсов: ${vendorCandidates.length}`
    : matched ? "Вендорский интерфейс не найден" : "Ожидает подключения";
  return <section className="device-card"><div className="device-card-top"><div className="device-illustration"><MousePointer2 size={32} strokeWidth={1.35} /></div><div className="device-copy"><div className="device-name">Phantom <span>PRO V2</span></div><div className={`connection-state ${matched ? "connected" : ""}`}><i />{busy ? "Сканирование…" : mode}</div><div className="candidate-note">{active ? `Приоритет отображения: ${active.candidateMode === "wired" ? "проводной кандидат" : "кандидат ресивера"} · VID 3554 / PID ${active.productId.toString(16).toUpperCase().padStart(4,"0")}` : "Ожидание устройства с VID/PID Compx"}</div></div><button className="icon-button scan-button" title="Обновить список USB HID" onClick={onScan} disabled={busy}><RotateCcw size={15} className={busy ? "spin" : ""} /></button></div><div className="device-divider"/><div className="device-meta"><div><span>USB REVISION · МЫШЬ</span><strong><Usb size={13}/>{wired[0] ? `v${formatUsbRevision(wired[0].releaseNumber)}` : "—"}</strong></div><div><span>USB REVISION · РЕСИВЕР</span><strong><Radio size={13}/>{receiver[0] ? `v${formatUsbRevision(receiver[0].releaseNumber)}` : "—"}</strong></div></div><div className="candidate-note">{interfaceStatus}. При одновременном обнаружении F52E и F52D приоритет отображения у кабеля. Заряд батареи пока недоступен: подтверждённый read-only источник уровня заряда ещё не реализован. Кандидат по VID/PID не подтверждает фактическую модель или транспорт настроек.</div>{error && <div className="device-alert"><AlertCircle size={14}/>{error}</div>}</section>;
}
function Notice({ children, tone = "warn" }: { children: React.ReactNode; tone?: "warn" | "info" }) { return <div className={`notice ${tone}`}><AlertCircle size={16}/><span>{children}</span></div>; }
function Panel({ children, className = "" }: { children: React.ReactNode; className?: string }) { return <section className={`panel ${className}`}>{children}</section>; }
function PanelHeading({ icon, title, subtitle, color = "lime", action }: { icon: React.ReactNode; title: string; subtitle?: string; color?: string; action?: React.ReactNode }) { return <div className="panel-heading"><div className={`panel-icon ${color}`}>{icon}</div><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>; }
function SettingRow({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) { return <div className="setting-row"><div className="setting-label"><strong>{title}</strong>{sub && <span>{sub}</span>}</div><div className="setting-control">{children}</div></div>; }
function Toggle({ checked, onChange, disabled = false, label }: { checked: boolean; onChange?: (v: boolean) => void; disabled?: boolean; label: string }) { return <button role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`toggle ${checked ? "checked" : ""}`} onClick={() => onChange?.(!checked)}><i/></button>; }
function PreviewStatus() { return <span className="local-badge"><Save size={13}/>Сохранено локально · не применено</span>; }
function App() {
  const [tab, setTab] = useState<Tab>("dpi"); const [devices, setDevices] = useState<HidDevice[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>(loadProfiles); const [profileIndex, setProfileIndex] = useState(0); const profile = profiles[profileIndex];
  const [macros, setMacros] = useState<ImportedMacro[]>([]); const [selectedMacro, setSelectedMacro] = useState(0); const [macroError, setMacroError] = useState(""); const [ardorConfigSummary, setArdorConfigSummary] = useState<string | null>(null);
  const [vendorDriverStatus, setVendorDriverStatus] = useState<VendorDriverStatus | null>(null); const [vendorDriverBusy, setVendorDriverBusy] = useState(false); const [vendorDriverError, setVendorDriverError] = useState<string | null>(null);
  const [captureResult, setCaptureResult] = useState<HidCaptureResult | null>(null); const [captureBusy, setCaptureBusy] = useState(false); const [captureError, setCaptureError] = useState<string | null>(null); const [selectedCaptureDeviceKey, setSelectedCaptureDeviceKey] = useState("");
  const update = useCallback((patch: Partial<Profile>) => {
    const next = profiles.map((p, i) => i === profileIndex ? { ...p, ...patch } : p);
    try {
      localStorage.setItem(profileKey, JSON.stringify(next));
      setProfiles(next);
      setError(null);
    } catch {
      setError("Не удалось сохранить профиль. Проверьте доступное место для данных приложения.");
    }
  }, [profiles, profileIndex]);
  const resetProfile = () => {
    const next = profiles.map((p, i) => i === profileIndex ? freshProfile() : p);
    try {
      localStorage.setItem(profileKey, JSON.stringify(next));
      setProfiles(next);
      setError(null);
    } catch {
      setError("Не удалось сохранить сброшенный профиль.");
    }
  };
  const exportProfile = () => {
    const data = JSON.stringify({ app: "Phantom Control", version: 1, profile }, null, 2);
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `phantom-profile-${profileIndex + 1}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importProfile = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 64 * 1024) throw new Error("Файл профиля слишком большой.");
      const parsed = JSON.parse(await file.text());
      if (parsed?.app !== "Phantom Control" || parsed?.version !== 1 || !parsed?.profile || typeof parsed.profile !== "object" || Array.isArray(parsed.profile)) {
        throw new Error("Неподдерживаемый формат профиля.");
      }
      const normalized = normalizeProfile(parsed.profile, defaultProfile);
      if (!Array.isArray(parsed.profile.dpi) || parsed.profile.dpi.length < 1 || parsed.profile.dpi.length > 6 || normalized.dpi.length !== parsed.profile.dpi.length) {
        throw new Error("Некорректные значения DPI.");
      }
      if (!Array.isArray(parsed.profile.buttonMap) || parsed.profile.buttonMap.length !== 6 || parsed.profile.buttonMap.some((v: unknown) => typeof v !== "string" || v.length > 40)) {
        throw new Error("Некорректная карта кнопок.");
      }
      const next = profiles.map((p, i) => i === profileIndex ? normalized : p);
      localStorage.setItem(profileKey, JSON.stringify(next));
      setProfiles(next);
      setError(null);
    } catch (e) {
      setError(`Импорт профиля: ${String(e)}`);
    }
  };
  const importArdorConfig = useCallback(async (file?: File) => {
    if (!file) return;
    try {
      const imported = parseArdorConfig(await file.text());
      const next = profiles.map((p, i) => i === profileIndex ? { ...p, dpi: imported.dpi, debounce: imported.debounce } : p);
      localStorage.setItem(profileKey, JSON.stringify(next));
      setProfiles(next);
      setArdorConfigSummary(`Импортирован ${imported.deviceName} · сенсор PAW${imported.sensor ?? "не определён"} · USB ${imported.wiredProductId} / приёмник ${imported.receiverProductId}`);
      setError(null);
    } catch (e) {
      setError(`Импорт Ardor Config.ini: ${String(e)}`);
    }
  }, [profiles, profileIndex]);
  const scan = useCallback(async () => { setBusy(true); setError(null); setCaptureResult(null); setCaptureError(null); try { setDevices(await invoke<HidDevice[]>("list_hid_devices")); } catch (e) { setError(String(e)); setDevices([]); } finally { setBusy(false); } }, []);
  const captureCandidates = useMemo(() => devices.filter(device => device.candidateMode && device.isVendorInterface), [devices]);
  const selectedCaptureDevice = captureCandidates.find(device => hidDeviceKey(device) === selectedCaptureDeviceKey) ?? captureCandidates[0];
  const captureHidReports = useCallback(async () => {
    const candidate = captureCandidates.find(device => hidDeviceKey(device) === selectedCaptureDeviceKey) ?? captureCandidates[0];
    if (!candidate) {
      setCaptureError("Сначала подключите мышь или ресивер и обновите список HID-интерфейсов.");
      return;
    }
    setCaptureBusy(true);
    setCaptureError(null);
    setCaptureResult(null);
    try {
      const result = await invoke<HidCaptureResult>("capture_hid_reports", {
        deviceIndex: candidate.deviceIndex,
        vendorId: candidate.vendorId,
        productId: candidate.productId,
        interfaceNumber: candidate.interfaceNumber,
        usagePage: candidate.usagePage,
        usage: candidate.usage,
        durationMs: 3000,
      });
      setCaptureResult(result);
    } catch (e) {
      setCaptureError(String(e));
    } finally {
      setCaptureBusy(false);
    }
  }, [captureCandidates, selectedCaptureDeviceKey]);
  const exportCaptureReport = useCallback(() => {
    if (!captureResult) return;
    const report = {
      app: "Phantom Control",
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      note: "Read-only HID input reports. May contain mouse movement and button activity. No device paths or serial numbers are included.",
      ...captureResult,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `phantom-hid-capture-${new Date().toISOString().replaceAll(":", "-")}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [captureResult]);
  const refreshVendorDriverStatus = useCallback(async () => {
    try {
      setVendorDriverStatus(await invoke<VendorDriverStatus>("get_vendor_driver_runtime_status"));
      setVendorDriverError(null);
    } catch (e) {
      setVendorDriverError(String(e));
    }
  }, []);
  const importVendorDriver = useCallback(async (file?: File) => {
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) {
      setVendorDriverError("Размер файла превышает 16 МБ.");
      return;
    }
    setVendorDriverBusy(true);
    setVendorDriverError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      const sourceBase64 = btoa(binary);
      const result = await invoke<VendorDriverStatus>("install_vendor_driver_runtime", { sourceBase64 });
      setVendorDriverStatus(result);
    } catch (e) {
      setVendorDriverError(String(e));
    } finally {
      setVendorDriverBusy(false);
    }
  }, []);
  const exportHidReport = useCallback(() => {
    const report = {
      app: "Phantom Control",
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      note: "Read-only HID descriptors. Device paths and serial numbers are intentionally excluded.",
      devices: devices.map(d => ({
        vendorId: d.vendorId, productId: d.productId, productString: d.productString,
        manufacturerString: d.manufacturerString, interfaceNumber: d.interfaceNumber,
        usagePage: d.usagePage, usage: d.usage, releaseNumber: d.releaseNumber,
        candidateMode: d.candidateMode, isVendorInterface: d.isVendorInterface,
      })),
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `phantom-hid-report-${new Date().toISOString().replaceAll(":", "-")}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [devices]);
  useEffect(() => { void scan(); }, [scan]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!busy) void scan();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [scan, busy]);
  useEffect(() => { void refreshVendorDriverStatus(); }, [refreshVendorDriverStatus]);
  const onImport = async (e: React.ChangeEvent<HTMLInputElement>) => { const files = Array.from(e.target.files ?? []); let nextIndex = macros.length; setMacroError(""); for (const file of files) { try { const text = await file.text(); const parsed = parseMacro(text, file.name.toLowerCase().endsWith(".lua") ? "lua" : "xml"); setMacros(prev => [...prev, { ...parsed, name: file.name, source: file.name, format: file.name.toLowerCase().endsWith(".lua") ? "Logitech Lua subset" : file.name.toLowerCase().endsWith(".amc") ? "AMC subset" : "XML subset" }]); setSelectedMacro(nextIndex++); } catch (err) { setMacroError(`${file.name}: ${String(err)}`); } } e.target.value = ""; };
  const pages = useMemo(() => ({
    dpi: <><SectionHeader eyebrow="ЛОКАЛЬНЫЙ ПРОФИЛЬ" title="Ступени DPI" description="Редактируйте значения и цвета профиля; устройство пока не получает эти настройки." action={<PreviewStatus/>}/><Notice><b>Настройки хранятся только в приложении.</b> Применение к мыши будет добавлено после подтверждения протокола Compx.</Notice><div className="settings-grid"><Panel className="dpi-panel"><PanelHeading icon={<Crosshair size={17}/>} title="Чувствительность DPI" subtitle="До 6 ступеней · 100–26 000 DPI"/><div className="dpi-stages">{profile.dpi.map((value, i) => <div className="dpi-stage-edit" key={i}><label><span className="stage-dot" style={{ background: ["#4b8cff", "#65b8ff", "#49d7d0", "#9b8cff", "#ffad66", "#f079a8"][i] }}>{i + 1}</span>Ступень {i + 1}</label><div className="dpi-input-wrap"><input type="number" min="100" max="26000" step="100" value={value} onChange={e => update({ dpi: profile.dpi.map((x, j) => j === i ? Math.max(100, Math.min(26000, Number(e.target.value) || 100)) : x) })}/><span>DPI</span><input aria-label={`Цвет ступени ${i + 1}`} type="color" value={["#4b8cff", "#65b8ff", "#49d7d0", "#9b8cff", "#ffad66", "#f079a8"][i]} disabled title="Цвета сохраняются в следующем обновлении"/>{profile.dpi.length > 1 && <button className="icon-button dpi-remove" aria-label={`Удалить ступень ${i + 1}`} title="Удалить ступень" onClick={() => update({ dpi: profile.dpi.filter((_, j) => j !== i) })}><Trash2 size={13}/></button>}</div></div>)}{profile.dpi.length < 6 && <button className="add-row" onClick={() => update({ dpi: [...profile.dpi, 800] })}><Plus size={14}/>Добавить ступень</button>}</div><div className="axis-controls"><strong>Отдельные оси X/Y</strong><span>Расширенная настройка недоступна до подтверждения протокола.</span><Toggle label="Отдельные оси X/Y" checked={false} disabled/></div></Panel><Panel><PanelHeading icon={<Activity size={17}/>} title="Индикатор DPI" subtitle="Предпросмотр аппаратной настройки" color="cyan"/><SettingRow title="Режим"><select disabled defaultValue="off"><option value="off">Недоступно</option></select></SettingRow><SettingRow title="Яркость"><input type="range" disabled value={40} readOnly/></SettingRow><div className="disabled-caption">Параметры будут активны после проверки протокола.</div></Panel></div></>,
    performance: <><SectionHeader eyebrow="ЛОКАЛЬНЫЙ ПРОФИЛЬ" title="Производительность" description="Параметры устройства и локальные программные опции." action={<PreviewStatus/>}/><Notice><b>Аппаратные настройки пока не применяются.</b> Поля профиля сохраняются локально.</Notice><div className="settings-grid"><Panel><PanelHeading icon={<Radio size={17}/>} title="Частота опроса" subtitle="Polling rate · до 1000 Hz" color="cyan"/><div className="choice-row">{[125,250,500,1000].map(v=><button key={v} className={`choice ${profile.polling===v?"active":""}`} onClick={()=>update({polling:v})}>{v} Hz</button>)}</div><p className="field-note">Только значение профиля — не считано и не записано в мышь.</p><SettingRow title="Высота отрыва" sub="Lift-off distance"><div className="choice-row small"><button className={profile.lod===1?"active":""} onClick={()=>update({lod:1})}>1 мм</button><button className={profile.lod===2?"active":""} onClick={()=>update({lod:2})}>2 мм</button></div></SettingRow><SettingRow title="Motion Sync" sub="Синхронизация движения"><Toggle label="Motion Sync" checked={profile.motionSync} onChange={v=>update({motionSync:v})}/></SettingRow><SettingRow title="Ripple Control" sub="Коррекция волны"><Toggle label="Ripple Control" checked={profile.ripple} onChange={v=>update({ripple:v})}/></SettingRow><SettingRow title="Angle Snapping" sub="Прямолинейная коррекция"><Toggle label="Angle Snapping" checked={profile.angleSnap} onChange={v=>update({angleSnap:v})}/></SettingRow><SettingRow title="Время сна"><select value={profile.sleep} onChange={e=>update({sleep:e.target.value})}>{["30 сек","1 мин","2 мин","3 мин","5 мин","20 мин","30 мин"].map(x=><option key={x}>{x}</option>)}</select></SettingRow></Panel><Panel><PanelHeading icon={<RotateCw size={17}/>} title="Поворот движения" subtitle="Локальная программная обработка" color="purple"/><Notice tone="info">Не активно: интерфейс не перехватывает Windows-ввод. Коррекция не изменит raw-input в играх.</Notice><div className="rotation-visual"><div className="rotation-dial"><div className="dial-axis" style={{ transform: `rotate(${profile.rotation}deg)` }}/><span>0°</span></div><div className="rotation-number">{profile.rotation > 0 ? "+" : ""}{profile.rotation}°</div></div><input aria-label="Поворот движения (предпросмотр)" type="range" min="-30" max="30" value={profile.rotation} onChange={e=>update({rotation:Number(e.target.value)})}/><div className="range-labels"><span>-30°</span><span>+30°</span></div><div className="disabled-caption">Предпросмотр вектора; автокалибровка и преобразование системного ввода не выполняются.</div><hr/><PanelHeading icon={<ArrowDown size={17}/>} title="Фильтр колёсика" subtitle="Программный фильтр · не активен" color="orange"/><SettingRow title="Игнорировать повторный тик"><Toggle label="Фильтр колёсика (не активен)" checked={profile.wheelGuard} onChange={v=>update({wheelGuard:v})}/></SettingRow><SettingRow title="Окно фильтра"><select value={profile.wheelWindow} onChange={e=>update({wheelWindow:Number(e.target.value)})}>{[50,75,100,150,200,300].map(v=><option key={v} value={v}>{v} мс</option>)}</select></SettingRow><div className="disabled-caption">Значения сохраняются в профиле. Никакие глобальные hooks не установлены.</div></Panel></div></>,
    buttons: <><SectionHeader eyebrow="ЛОКАЛЬНЫЙ ПРОФИЛЬ" title="Кнопки" description="Схема и назначения сохраняются в приложении, но не переназначаются в мыши." action={<PreviewStatus/>}/><Notice>Переназначение и debounce сейчас являются настройками профиля, а не изменением устройства.</Notice><div className="settings-grid"><Panel className="button-map-panel"><PanelHeading icon={<Mouse size={17}/>} title="Карта кнопок" subtitle="6 физических кнопок"/><div className="mouse-visual"><MousePointer2 size={92} strokeWidth={1}/><span className="mouse-dot dot-1">1</span><span className="mouse-dot dot-2">2</span><span className="mouse-dot dot-3">3</span><span className="mouse-dot dot-4">4</span><span className="mouse-dot dot-5">5</span><span className="mouse-dot dot-6">6</span></div>{profile.buttonMap.map((val,i)=><SettingRow key={i} title={`Кнопка ${i+1}`}><select value={val} onChange={e=>update({buttonMap:profile.buttonMap.map((x,j)=>i===j?e.target.value:x)})}>{["ЛКМ","ПКМ","Средняя кнопка","Вперёд","Назад","Цикл DPI","Отключена"].map(x=><option key={x}>{x}</option>)}</select></SettingRow>)}</Panel><Panel><PanelHeading icon={<SlidersHorizontal size={17}/>} title="Антидребезг" subtitle="Debounce time" color="orange"/><div className="choice-row wrap">{[0,1,2,4,8,15,20].map(v=><button key={v} className={`choice ${profile.debounce===v?"active":""}`} onClick={()=>update({debounce:v})}>{v} мс</button>)}</div><p className="field-note">Профильное значение; не записано в микроконтроллер.</p><hr/><PanelHeading icon={<ArrowDown size={17}/>} title="Защита колёсика" subtitle="Программный фильтр не активен" color="cyan"/><p className="field-note">Настройка находится в разделе «Производительность» и пока не влияет на ввод.</p></Panel></div></>,
    macros: <><SectionHeader eyebrow="ИМПОРТ И ПРОСМОТР" title="Макросы" description="Импортируйте макрос для анализа событий — выполнение отключено." action={<label className="rescan-button import-button"><Upload size={14}/>Импорт файлов<input type="file" accept=".amc,.xml,.lua" multiple onChange={e=>void onImport(e)}/></label>}/><Notice tone="info"><b>Безопасный просмотр.</b> Lua-код никогда не запускается. Импортированные события нельзя исполнять, привязать к кнопкам или отправить в мышь.</Notice>{macroError&&<div className="device-alert"><AlertCircle size={14}/>{macroError}</div>}<div className="macro-layout"><Panel className="macro-list"><PanelHeading icon={<FileText size={17}/>} title="Импортированные файлы" subtitle={`${macros.length} файлов · только в текущем сеансе`}/>{macros.length===0?<div className="empty-state">Перетащите или выберите `.amc`, `.xml` или `.lua` файл для разбора.</div>:<div className="macro-items">{macros.map((m,i)=><button className={`macro-item ${selectedMacro===i?"active":""}`} key={`${m.name}-${i}`} onClick={()=>setSelectedMacro(i)}><FileText size={15}/><span><b>{m.name}</b><small>{m.actions.length} событий · {m.format}</small></span></button>)}</div>}</Panel><Panel className="macro-preview"><PanelHeading icon={<Activity size={17}/>} title={macros[selectedMacro]?.name??"Предпросмотр"} subtitle={macros[selectedMacro]?`${macros[selectedMacro].actions.length} распознанных событий`:"Здесь появится разбор макроса"} color="cyan"/>{macros[selectedMacro]&&<><div className="macro-disabled">⛔ Макрос не исполняется · только просмотр</div>{macros[selectedMacro].warnings.length>0&&<div className="parser-warnings"><b>Предупреждения парсера</b>{macros[selectedMacro].warnings.map((w,i)=><span key={i}>• {w}</span>)}</div>}<div className="event-table">{macros[selectedMacro].actions.map((a,i)=>{const event=describeAction(a);return <div className="event-row" key={i}><span className="event-index">{String(i+1).padStart(2,"0")}</span><span className="event-kind">{event.type}</span><code>{event.detail}</code><span className="event-time">{event.delayMs!=null?<><Clock3 size={11}/>{event.delayMs} ms</>:"—"}</span></div>;})}</div></>}</Panel></div></>,
    lighting: <><SectionHeader eyebrow="ЛОКАЛЬНЫЙ ПРОФИЛЬ" title="Подсветка" description="Выберите параметры профиля. Аппаратного управления подсветкой пока нет." action={<PreviewStatus/>}/><Notice><b>Предпросмотр параметров.</b> Эффекты и яркость сохраняются локально и не применяются к устройству.</Notice><div className="settings-grid"><Panel><PanelHeading icon={<Palette size={17}/>} title="RGB-эффект" subtitle="Режимы подсветки" color="purple"/><div className="lighting-modes">{["Один цвет","Дыхание","Неон / волна","Выкл"].map(mode=><button key={mode} className={`lighting-mode ${profile.rgbMode===mode?"active":""}`} onClick={()=>update({rgbMode:mode})}><span className={`light-preview ${mode===profile.rgbMode?"glow":""}`}/>{mode}</button>)}</div><SettingRow title="Цвет"><div className="color-value"><input type="color" value={profile.rgbColor} onChange={e=>update({rgbColor:e.target.value})}/><code>{profile.rgbColor.toUpperCase()}</code></div></SettingRow><SettingRow title="Яркость"><div className="range-value"><input type="range" min="0" max="100" value={profile.brightness} onChange={e=>update({brightness:Number(e.target.value)})}/><span>{profile.brightness}%</span></div></SettingRow><SettingRow title="Скорость"><div className="range-value"><input aria-label="Скорость RGB эффекта" type="range" min="1" max="10" value={profile.rgbSpeed} onChange={e=>update({rgbSpeed:Number(e.target.value)})}/><span>{profile.rgbSpeed}/10</span></div></SettingRow></Panel><Panel><PanelHeading icon={<Zap size={17}/>} title="Автоотключение" subtitle="Параметры локального профиля" color="cyan"/><SettingRow title="Отключать при движении"><Toggle checked={false} disabled label="Отключать при движении"/></SettingRow><SettingRow title="Отключение при бездействии"><select disabled><option>Недоступно</option></select></SettingRow><div className="disabled-caption">Настройки не отправляются в устройство.</div></Panel></div></>,
    settings: <><SectionHeader eyebrow="УСТРОЙСТВО И ПРИЛОЖЕНИЕ" title="Настройки" description="Диагностика, профиль и информация о кандидате HID."/><div className="settings-grid"><Panel className="device-details-panel"><PanelHeading icon={<Usb size={17}/>} title="Кандидатные HID-интерфейсы" subtitle="Присвоение VID/PID основано на сообщённых вами данных" color="cyan" action={<div className="hid-actions"><button className="rescan-button" onClick={()=>void scan()} disabled={busy}><RotateCcw size={14} className={busy?"spin":""}/>Сканировать</button><button className="rescan-button" onClick={exportHidReport} disabled={devices.length===0 || busy}><Download size={14}/>Экспорт отчёта</button></div>}/></Panel><Panel>{error?<div className="empty-state error-text">{error}</div>:devices.length===0?<div className="empty-state">{busy?"Сканирование…":"HID устройств не найдено."}</div>:<div className="hid-table">{devices.map((d,i)=><div className="hid-row" key={i}><div className="hid-type"><Usb size={15}/></div><div className="hid-details"><strong>{d.productString||d.manufacturerString||"HID устройство"}{d.candidateMode&&<span className="unverified">{d.candidateMode==="wired"?"КАНДИДАТ · КАБЕЛЬ":"КАНДИДАТ · РЕСИВЕР"}</span>}{d.isVendorInterface&&<span className="unverified">VENDOR PAGE</span>}</strong><span>{d.manufacturerString||"Производитель не указан"} · MI {d.interfaceNumber>=0?String(d.interfaceNumber).padStart(2,"0"):"—"} · Usage Page 0x{d.usagePage.toString(16).toUpperCase().padStart(4,"0")} · Usage 0x{d.usage.toString(16).toUpperCase().padStart(4,"0")}</span></div><code>{d.vendorId.toString(16).padStart(4,"0")}:{d.productId.toString(16).padStart(4,"0")}</code><small>REV {d.releaseNumber.toString(16).padStart(4,"0")}</small></div>)}</div>}<div className="hid-disclaimer"><ShieldCheck size={14}/>Совпадение ID не подтверждает назначение интерфейса или протокол; батарея и версия прошивки не подтверждены.</div></Panel><Panel><PanelHeading icon={<Gamepad2 size={17}/>} title="Профили" subtitle="4 профиля только в этом приложении"/><div className="profile-switch">{[0,1,2,3].map(i=><button key={i} className={profileIndex===i?"active":""} onClick={()=>setProfileIndex(i)}>Профиль {i+1}</button>)}</div><div className="disabled-caption">Содержимое профиля хранится в localStorage. Не синхронизируется с мышью.</div>{ardorConfigSummary && <div className="import-summary"><ShieldCheck size={14}/><span>{ardorConfigSummary}</span></div>}<div className="vendor-runtime"><div className="vendor-runtime-heading"><div><strong>Транспортный модуль Ardor</strong><span>{vendorDriverStatus?.installed ? `${vendorDriverStatus.dllName ?? "HIDUsb.dll"} · ${vendorDriverStatus.exportedFunctions} экспортов · проверен` : "Оригинальная x64-библиотека ещё не подготовлена"}</span></div><label className="rescan-button profile-import"><Upload size={14}/>{vendorDriverBusy ? "Проверка…" : "Выбрать Driver EXE"}<input type="file" accept=".exe,application/vnd.microsoft.portable-executable" disabled={vendorDriverBusy} onChange={e=>{void importVendorDriver(e.target.files?.[0]);e.target.value="";}}/></label></div><p>EXE читается как данные: приложение не запускает драйвер. Извлекается только x64 HIDUsb.dll после проверки PE-заголовка и необходимых экспортов. Цифровая подпись не проверяется — выбирайте только оригинальный EXE производителя. Библиотека пока не загружается и команды мыши не отправляются.</p>{vendorDriverError && <div className="device-alert"><AlertCircle size={14}/>{vendorDriverError}</div>}{vendorDriverStatus?.installed && <div className="import-summary"><ShieldCheck size={14}/><span>{vendorDriverStatus.details}</span></div>}</div><div className="profile-actions"><label className="rescan-button profile-import"><Upload size={14}/>Импорт Ardor INI<input type="file" accept=".ini,text/plain" onChange={e=>{void importArdorConfig(e.target.files?.[0]);e.target.value="";}}/></label><button className="rescan-button" onClick={exportProfile}><Download size={14}/>Экспорт JSON</button><label className="rescan-button profile-import"><Upload size={14}/>Импорт JSON<input type="file" accept=".json,application/json" onChange={e=>{void importProfile(e.target.files?.[0]);e.target.value="";}}/></label><button className="rescan-button" onClick={resetProfile}><ResetIcon size={14}/>Сбросить профиль</button></div><hr/><PanelHeading icon={<ExternalLink size={17}/>} title="Свойства мыши Windows" subtitle="Открывает стандартный диалог main.cpl" color="orange"/><button className="rescan-button" onClick={()=>void invoke("open_mouse_settings").catch(e=>setError(String(e)))}><ExternalLink size={14}/>Открыть main.cpl</button><hr/><PanelHeading icon={<Link2 size={17}/>} title="Сопряжение ресивера" subtitle="Функция не отправляет команды" color="purple"/><button className="rescan-button" disabled title="Ожидает протокол сопряжения">Недоступно</button></Panel></div><Panel className="profile-panel"><PanelHeading icon={<Activity size={17}/>} title="Диагностический захват HID" subtitle="Только чтение · 3 секунды · без команд записи"/><Notice tone="info">Во время захвата подвигайте мышь и нажмите несколько кнопок. Отчёт может содержать данные движений и нажатий; он сохраняется только по вашей команде и не отправляется автоматически.</Notice><SettingRow title="HID-интерфейс" sub="Выберите интерфейс мыши или ресивера"><select aria-label="HID-интерфейс для захвата" value={selectedCaptureDevice ? hidDeviceKey(selectedCaptureDevice) : ""} disabled={captureCandidates.length===0 || captureBusy} onChange={e=>setSelectedCaptureDeviceKey(e.target.value)}>{captureCandidates.length===0 ? <option value="">Нет подходящих интерфейсов</option> : captureCandidates.map(device=><option key={hidDeviceKey(device)} value={hidDeviceKey(device)}>{device.candidateMode==="wired"?"Кабель":"Ресивер"} · MI {device.interfaceNumber} · Usage {device.usagePage.toString(16).toUpperCase().padStart(4,"0")}:{device.usage.toString(16).toUpperCase().padStart(4,"0")} · {device.productString||device.manufacturerString||"HID"}</option>)}</select></SettingRow><div className="capture-controls"><button className="rescan-button" onClick={()=>void captureHidReports()} disabled={captureBusy || !selectedCaptureDevice}><Radio size={14}/>{captureBusy ? "Чтение отчётов…" : "Снять HID-отчёт · 3 с"}</button><button className="rescan-button" onClick={exportCaptureReport} disabled={!captureResult || captureResult.reports.length===0}><Download size={14}/>Экспорт JSON</button></div>{captureError && <div className="device-alert"><AlertCircle size={14}/>{captureError}</div>}{captureResult && <><div className="capture-summary"><strong>{captureResult.reports.length} отчётов</strong><span>VID/PID {captureResult.vendorId.toString(16).padStart(4,"0").toUpperCase()}:{captureResult.productId.toString(16).padStart(4,"0").toUpperCase()} · MI {captureResult.interfaceNumber} · Usage Page 0x{captureResult.usagePage.toString(16).toUpperCase().padStart(4,"0")}</span></div>{captureResult.reports.length===0 ? <p className="field-note">В выбранном интерфейсе за это время не было входящих отчётов. Попробуйте повторить захват, двигая мышью.</p> : <div className="capture-report-list">{captureResult.reports.slice(0,12).map((report,i)=>{const parsed=parseVendorPacketPreview(report.reportHex);return <div className="capture-report-entry" key={i}><div className="capture-report-row"><span>{report.elapsedMs} мс</span><code>{report.reportHex}</code></div>{parsed && <div className="packet-preview"><div><span>Report ID</span><code>{parsed.reportId.toString(16).padStart(2,"0").toUpperCase()}</code></div><div><span>Command ID</span><code>{parsed.commandId.toString(16).padStart(2,"0").toUpperCase()}</code></div><div><span>Status</span><code>{parsed.commandStatus.toString(16).padStart(2,"0").toUpperCase()}</code></div><div><span>Address</span><code>0x{parsed.address.toString(16).padStart(4,"0").toUpperCase()}</code></div><div><span>Byte 5 · неизвестно</span><code>{parsed.unknownByte5.toString(16).padStart(2,"0").toUpperCase()}</code></div><div className="packet-preview-payload"><span>10 байт данных</span><code>{parsed.payload.map(value=>value.toString(16).padStart(2,"0").toUpperCase()).join(" ")}</code></div><div><span>Последний байт · смысл не подтверждён</span><code>{parsed.trailingByte.toString(16).padStart(2,"0").toUpperCase()}</code></div></div>}</div>})}</div>}{captureResult.truncated && <p className="field-note">Показана ограниченная выборка: достигнут лимит 256 отчётов.</p>}</>}</Panel><Panel className="profile-panel"><PanelHeading icon={<Info size={17}/>} title="О приложении" subtitle="Phantom Control · 0.2.0"/><p className="field-note">HID listing is read-only. Пакетный логгер, чтение батареи и аппаратная запись не реализованы. Глобальные хуки не установлены. Макросы можно только импортировать и просматривать.</p></Panel></>,
  }), [profile, profileIndex, devices, busy, error, macros, selectedMacro, macroError, scan, update, importArdorConfig, ardorConfigSummary, vendorDriverStatus, vendorDriverBusy, vendorDriverError, importVendorDriver, captureResult, captureBusy, captureError, captureHidReports, exportCaptureReport, selectedCaptureDeviceKey, selectedCaptureDevice, captureCandidates]);
  return <div className="app-shell"><Titlebar/><div className="app-body"><aside className="sidebar"><DevicePanel devices={devices} busy={busy} error={error} onScan={()=>void scan()}/><div className="nav-caption">УСТРОЙСТВО</div><nav>{navItems.map(({id,label,icon:Icon})=><button key={id} className={`nav-item ${tab===id?"selected":""}`} onClick={()=>setTab(id)}><Icon size={17}/><span>{label}</span>{tab===id&&<i/>}</button>)}</nav><div className="sidebar-spacer"/><div className="profile-selector"><span>АКТИВНЫЙ ПРОФИЛЬ</span><div>{[0,1,2,3].map(i=><button key={i} className={profileIndex===i?"active":""} onClick={()=>setProfileIndex(i)}>{i+1}</button>)}</div></div><div className="profile-mini"><div className="profile-avatar"><Gamepad2 size={16}/></div><div><strong>Профиль {profileIndex+1}</strong><span>Только приложение</span></div><ChevronDown size={14}/></div><div className="sidebar-footer"><span><span className="status-led"/>Только чтение HID</span><span>v0.2.0</span></div></aside><main className="main-content"><div className="content-scroll">{pages[tab]}</div><footer className="main-footer"><span><span className="footer-pulse"/>Профиль сохранён локально</span><span>ARDOR GAMING <b>·</b> PHANTOM PRO V2</span></footer></main></div></div>;
}
export default App;
