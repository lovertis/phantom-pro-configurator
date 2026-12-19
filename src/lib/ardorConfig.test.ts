import { describe, expect, it } from "vitest";
import { ArdorConfigError, parseArdorConfig } from "./ardorConfig";

const sample = `[Option]
DriveName=Phantom_PRO_V2_wireless
VID=QXJkb3IzNTU0
M_PID=QXJkb3JGNTJF
D_PID=QXJkb3JGNTJE
[Device1]
DPIMaxGrade=6
DPIRange=50,26000,50,0x00
DPIGrade=400,800,1600,2400,3200,6400,6000,8000
KeyDebounceTime=4
Sensor=MzM5NQ==
`;

describe("parseArdorConfig", () => {
  it("imports active DPI stages, debounce and sensor from the matching wireless driver", () => {
    expect(parseArdorConfig(sample)).toMatchObject({
      dpi: [400, 800, 1600, 2400, 3200, 6400],
      debounce: 4,
      sensor: "3395",
      deviceName: "Phantom_PRO_V2_wireless",
      wiredProductId: "F52E",
      receiverProductId: "F52D",
    });
  });

  it("rejects files without both expected sections", () => {
    expect(() => parseArdorConfig("[Option]\\nVersion=1")).toThrow(ArdorConfigError);
  });

  it("rejects a different VID/PID instead of importing an unrelated mouse profile", () => {
    expect(() => parseArdorConfig(sample.replace("QXJkb3IzNTU0", "QXJkb3IzNTU1"))).toThrow(/Phantom PRO V2 Wireless/);
  });

  it("rejects out-of-range DPI values", () => {
    expect(() => parseArdorConfig(sample.replace("400,800", "400,99999"))).toThrow(/DPI/);
  });

  it("rejects invalid debounce values", () => {
    expect(() => parseArdorConfig(sample.replace("KeyDebounceTime=4", "KeyDebounceTime=99"))).toThrow(/Debounce/);
  });
});
