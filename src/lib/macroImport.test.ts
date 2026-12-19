import { describe, expect, it } from "vitest";
import { MAX_MACRO_ACTIONS, MAX_MACRO_BYTES, MAX_PARSE_WARNINGS, MAX_XML_DEPTH, MacroParseError, parseMacro } from "./macroImport";

describe("parseMacro XML", () => {
  it("parses constrained AMC-style actions and ignores wrapper elements", () => {
    const result = parseMacro(`<Macro><KeyDown key="A"/><Delay ms="12"/><MoveR x="-2" y="3.5"/><KeyUp key="A"/></Macro>`, "xml");
    expect(result.actions).toEqual([
      { type: "keyDown", key: "A" }, { type: "delay", ms: 12 },
      { type: "move", x: -2, y: 3.5 }, { type: "keyUp", key: "A" },
    ]);
    expect(result.warnings).toContain("Ignored unsupported XML element: Macro");
  });

  it("supports conservative Razer-like mouse and delay tags", () => {
    expect(parseMacro(`<Macro><MoveMouseRelative x="4" y="-5"/><PressMouseButton button="1"/><ReleaseMouseButton button="1"/><Sleep ms="2"/></Macro>`, "xml").actions).toEqual([
      { type: "move", x: 4, y: -5 }, { type: "pressMouseButton", button: 1 },
      { type: "releaseMouseButton", button: 1 }, { type: "delay", ms: 2 },
    ]);
  });


  it("accepts a standard XML declaration", () => {
    expect(parseMacro(`<?xml version="1.0" encoding="UTF-8"?><Macro><Delay ms="1"/></Macro>`, "xml").actions)
      .toEqual([{ type: "delay", ms: 1 }]);
  });

  it("bounds XML nesting and warning accumulation", () => {
    const nested = `<x>`.repeat(MAX_XML_DEPTH + 1) + `</x>`.repeat(MAX_XML_DEPTH + 1);
    expect(() => parseMacro(nested, "xml")).toThrow(/nesting exceeds/);
    const noisy = `<x/>\n`.repeat(MAX_PARSE_WARNINGS + 25);
    expect(parseMacro(noisy, "xml").warnings).toHaveLength(MAX_PARSE_WARNINGS);
  });

  it("rejects malformed recognized tags and unsafe XML features", () => {
    expect(() => parseMacro(`<MoveR x="no" y="1"/>`, "xml")).toThrow(MacroParseError);
    expect(() => parseMacro(`<MoveR x="1" y="2" extra="x"/>`, "xml")).toThrow(/Unsupported attribute/);
    expect(() => parseMacro(`<MoveR x="1" y="2">content</MoveR>`, "xml")).toThrow(MacroParseError);
    expect(() => parseMacro(`<!DOCTYPE x><x/>`, "xml")).toThrow(/Unsupported or malformed XML/);
    expect(() => parseMacro(`<x><y></x>`, "xml")).toThrow(/Mismatched closing/);
  });
});

describe("parseMacro Lua", () => {
  it("parses only the four permitted command forms", () => {
    expect(parseMacro(`-- comment\nMoveMouseRelative(1, -2)\nPressMouseButton(1)\nReleaseMouseButton(1);\nSleep(25)`).actions).toEqual([
      { type: "move", x: 1, y: -2 }, { type: "pressMouseButton", button: 1 },
      { type: "releaseMouseButton", button: 1 }, { type: "delay", ms: 25 },
    ]);
  });

  it("warns on unsupported source and rejects malformed recognized calls", () => {
    expect(parseMacro(`local x = 1\nwhile true do end`, "lua").warnings).toHaveLength(2);
    expect(() => parseMacro(`Sleep(os.execute('bad'))`, "lua")).toThrow(/Malformed recognized Lua command/);
    expect(() => parseMacro(`Sleep(60001)`, "lua")).toThrow(/outside the allowed range/);
  });
});

describe("parser bounds", () => {
  it("rejects input larger than 1 MiB", () => {
    expect(() => parseMacro("a".repeat(MAX_MACRO_BYTES + 1), "lua")).toThrow(/exceeds/);
  });

  it("rejects more than 5000 recognized actions", () => {
    const source = `${"Sleep(1)\n".repeat(MAX_MACRO_ACTIONS + 1)}`;
    expect(() => parseMacro(source, "lua")).toThrow(/exceeds 5000 actions/);
  });

  it("rejects non-finite, oversized movement and invalid button numbers", () => {
    expect(() => parseMacro(`MoveMouseRelative(Infinity, 1)`, "lua")).toThrow(MacroParseError);
    expect(() => parseMacro(`MoveMouseRelative(10001, 1)`, "lua")).toThrow(MacroParseError);
    expect(() => parseMacro(`PressMouseButton(6)`, "lua")).toThrow(MacroParseError);
  });
});
