import { describe, expect, it } from "vitest";
import { ArdorConfigError, parseArdorConfig } from "./ardorConfig";

const sample = `[Option]
Version=1.0.0.4
[Device1]
DPIMaxGrade=6
DPIRange=50,26000,50,0x00
DPIGrade=400,800,1600,2400,3200,6400,6000,8000
KeyDebounceTime=4
Sensor=MzM5NQ==
`;

describe("parseArdorConfig", () => {
  it("imports only the active DPI stages and debounce from an Ardor INI", () => {
    expect(parseArdorConfig(sample)).toMatchObject({
      dpi: [400, 800, 1600, 2400, 3200, 6400],
      debounce: 4,
      sensor: "MzM5NQ==",
    });
  });

  it("rejects a file without the expected device section", () => {
    expect(() => parseArdorConfig("[Option]\nVersion=1")).toThrow(ArdorConfigError);
  });

  it("rejects out-of-range DPI values", () => {
    expect(() => parseArdorConfig(sample.replace("400,800", "400,99999"))).toThrow(/DPI/);
  });

  it("rejects invalid debounce values", () => {
    expect(() => parseArdorConfig(sample.replace("KeyDebounceTime=4", "KeyDebounceTime=99"))).toThrow(/Debounce/);
  });
});
