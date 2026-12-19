export const MAX_MACRO_BYTES = 1024 * 1024;
export const MAX_MACRO_ACTIONS = 5_000;
export const MAX_DELAY_MS = 60_000;
export const MAX_MOVE_DELTA = 10_000;
export const MAX_XML_DEPTH = 64;
export const MAX_PARSE_WARNINGS = 100;

export type MacroAction =
  | { type: "keyDown" | "keyUp"; key: string }
  | { type: "move"; x: number; y: number }
  | { type: "delay"; ms: number }
  | { type: "pressMouseButton" | "releaseMouseButton"; button: number };

export type MacroFormat = "auto" | "xml" | "lua";
export interface MacroParseResult {
  actions: MacroAction[];
  warnings: string[];
}

export class MacroParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MacroParseError";
  }
}

const MAX_KEY_LENGTH = 64;
const ALLOWED_KEY = /^[A-Za-z0-9 _-]{1,64}$/;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

function byteLength(source: string): number {
  return new TextEncoder().encode(source).byteLength;
}

function boundedNumber(value: string | undefined, label: string, min: number, max: number): number {
  if (value === undefined || !NUMBER.test(value.trim())) throw new MacroParseError(`Invalid or missing ${label}`);
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new MacroParseError(`${label} is outside the allowed range`);
  return number;
}

function warn(warnings: string[], message: string): void {
  if (warnings.length < MAX_PARSE_WARNINGS) warnings.push(message);
}

function pushTag(stack: string[], name: string): void {
  if (stack.length >= MAX_XML_DEPTH) throw new MacroParseError(`XML nesting exceeds ${MAX_XML_DEPTH} levels`);
  stack.push(name);
}

function add(actions: MacroAction[], action: MacroAction): void {
  if (actions.length >= MAX_MACRO_ACTIONS) throw new MacroParseError(`Macro exceeds ${MAX_MACRO_ACTIONS} actions`);
  actions.push(action);
}

function keyAction(kind: "keyDown" | "keyUp", value: string | undefined): MacroAction {
  const key = value?.trim();
  if (!key || key.length > MAX_KEY_LENGTH || !ALLOWED_KEY.test(key)) throw new MacroParseError("Invalid or missing key");
  return { type: kind, key };
}

function parseXml(source: string): MacroParseResult {
  const actions: MacroAction[] = [];
  const warnings: string[] = [];
  const xml = source.replace(/<!--[\s\S]*?-->/g, "");
  if (/<!--/.test(xml) || /<!\[CDATA\[|<!DOCTYPE|<!ENTITY/i.test(xml)) throw new MacroParseError("Unsupported or malformed XML construct");
  const tokenPattern = /<\\?[^?]*\\?>|<\\/?[A-Za-z_][A-Za-z0-9_.:-]*(?:\\s+[^<>]*?)?\\s*\\/?>|[^<]+|</g;
  const stack: string[] = [];
  let position = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(xml))) {
    if (match.index !== position) throw new MacroParseError("Malformed XML");
    position = tokenPattern.lastIndex;
    const token = match[0];
    if (!token.startsWith("<")) {
      if (token.trim()) warn(warnings, "Ignored text content");
      continue;
    }
    if (token === "<") throw new MacroParseError("Malformed XML tag");
    if (/^<\?xml\b/i.test(token)) continue;
    const closing = /^<\//.test(token);
    const selfClosing = /\/>$/.test(token);
    const nameMatch = token.match(/^<\/?([A-Za-z_][A-Za-z0-9_.:-]*)/);
    if (!nameMatch) throw new MacroParseError("Malformed XML tag");
    const name = nameMatch[1];
    if (closing) {
      const top = stack.pop();
      if (top !== name) throw new MacroParseError(`Mismatched closing tag: ${name}`);
      continue;
    }
    const attrText = token.slice(nameMatch[0].length, token.length - (selfClosing ? 2 : 1)).trim();
    const attrs: Record<string, string> = {};
    if (attrText) {
      const attrPattern = /([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*("([^"<>]*)"|'([^'<>]*)')/gy;
      let offset = 0;
      while (offset < attrText.length) {
        while (/\s/.test(attrText[offset] ?? "")) offset++;
        if (offset >= attrText.length) break;
        attrPattern.lastIndex = offset;
        const attr = attrPattern.exec(attrText);
        if (!attr) throw new MacroParseError(`Malformed attribute in ${name}`);
        const key = attr[1].toLowerCase();
        if (Object.hasOwn(attrs, key)) throw new MacroParseError(`Duplicate attribute ${key}`);
        attrs[key] = attr[3] ?? attr[4];
        offset = attrPattern.lastIndex;
      }
    }
    const normalized = name.toLowerCase().replace(/[-_]/g, "");
    const recognized = ["keydown", "keyup", "mover", "delay", "mousemove", "movemouserelative", "pressmousebutton", "releasemousebutton", "sleep"].includes(normalized);
    if (recognized) {
      const permitted: Record<string, string[]> = {
        keydown: ["key", "keycode", "value"], keyup: ["key", "keycode", "value"],
        mover: ["x", "y"], mousemove: ["x", "y"], movemouserelative: ["x", "y"],
        delay: ["ms", "duration", "time", "value"], sleep: ["ms", "duration", "time", "value"],
        pressmousebutton: ["button", "mousebutton", "value"], releasemousebutton: ["button", "mousebutton", "value"],
      };
      for (const attr of Object.keys(attrs)) if (!permitted[normalized].includes(attr)) throw new MacroParseError(`Unsupported attribute ${attr} on ${name}`);
      if (!selfClosing && !/^<[^>]+\s*\/\s*>$/.test(token)) {
        // Recognized commands must be empty elements; this is enforced at closing/content below.
        pushTag(stack, `!${name}`);
      }
      if (normalized === "keydown" || normalized === "keyup") {
        const key = attrs.key ?? attrs.keycode ?? attrs.value;
        add(actions, keyAction(normalized === "keydown" ? "keyDown" : "keyUp", key));
      } else if (["mover", "mousemove", "movemouserelative"].includes(normalized)) {
        add(actions, { type: "move", x: boundedNumber(attrs.x, "x", -MAX_MOVE_DELTA, MAX_MOVE_DELTA), y: boundedNumber(attrs.y, "y", -MAX_MOVE_DELTA, MAX_MOVE_DELTA) });
      } else if (normalized === "delay" || normalized === "sleep") {
        add(actions, { type: "delay", ms: boundedNumber(attrs.ms ?? attrs.duration ?? attrs.time ?? attrs.value, "delay", 0, MAX_DELAY_MS) });
      } else {
        const button = boundedNumber(attrs.button ?? attrs.mousebutton ?? attrs.value, "mouse button", 1, 5);
        if (!Number.isInteger(button)) throw new MacroParseError("Mouse button must be an integer from 1 to 5");
        add(actions, { type: normalized === "pressmousebutton" ? "pressMouseButton" : "releaseMouseButton", button });
      }
      if (!selfClosing && !/^<[^>]+\s*\/\s*>$/.test(token)) stack[stack.length - 1] = `!${name}`;
    } else {
      warn(warnings, `Ignored unsupported XML element: ${name}`);
      if (!selfClosing) stack.push(name);
    }
  }
  if (position !== xml.length) throw new MacroParseError("Malformed XML");
  if (stack.length) {
    if (stack[stack.length - 1].startsWith("!")) throw new MacroParseError(`Recognized command ${stack[stack.length - 1].slice(1)} must be empty`);
    throw new MacroParseError(`Unclosed XML tag: ${stack[stack.length - 1]}`);
  }
  return { actions, warnings };
}

function parseLua(source: string): MacroParseResult {
  const actions: MacroAction[] = [];
  const warnings: string[] = [];
  const accepted = /^(MoveMouseRelative|PressMouseButton|ReleaseMouseButton|Sleep)\s*\(([^()]*)\)\s*;?$/;
  const recognizedName = /\b(MoveMouseRelative|PressMouseButton|ReleaseMouseButton|Sleep)\b/;
  for (const [index, rawLine] of source.split(/\r?\n/).entries()) {
    const line = rawLine.replace(/--.*$/, "").trim();
    if (!line) continue;
    const match = accepted.exec(line);
    if (!match) {
      if (recognizedName.test(line)) throw new MacroParseError(`Malformed recognized Lua command on line ${index + 1}`);
      warn(warnings, `Ignored unsupported Lua line ${index + 1}`);
      continue;
    }
    const args = match[2].split(",").map((part) => part.trim());
    switch (match[1]) {
      case "MoveMouseRelative":
        if (args.length !== 2) throw new MacroParseError(`MoveMouseRelative requires two arguments on line ${index + 1}`);
        add(actions, { type: "move", x: boundedNumber(args[0], "x", -MAX_MOVE_DELTA, MAX_MOVE_DELTA), y: boundedNumber(args[1], "y", -MAX_MOVE_DELTA, MAX_MOVE_DELTA) });
        break;
      case "Sleep":
        if (args.length !== 1) throw new MacroParseError(`Sleep requires one argument on line ${index + 1}`);
        add(actions, { type: "delay", ms: boundedNumber(args[0], "delay", 0, MAX_DELAY_MS) });
        break;
      default: {
        if (args.length !== 1) throw new MacroParseError(`${match[1]} requires one argument on line ${index + 1}`);
        const button = boundedNumber(args[0], "mouse button", 1, 5);
        if (!Number.isInteger(button)) throw new MacroParseError("Mouse button must be an integer from 1 to 5");
        add(actions, { type: match[1] === "PressMouseButton" ? "pressMouseButton" : "releaseMouseButton", button });
      }
    }
  }
  return { actions, warnings };
}

/** Parse a conservative macro subset. This function only parses text; it never evaluates or executes source. */
export function parseMacro(source: string, format: MacroFormat = "auto"): MacroParseResult {
  if (typeof source !== "string") throw new MacroParseError("Macro source must be a string");
  if (byteLength(source) > MAX_MACRO_BYTES) throw new MacroParseError(`Macro source exceeds ${MAX_MACRO_BYTES} bytes`);
  const selected = format === "auto" ? (source.trimStart().startsWith("<") ? "xml" : "lua") : format;
  return selected === "xml" ? parseXml(source) : parseLua(source);
}
