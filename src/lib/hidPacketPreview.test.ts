import { describe, expect, it } from "vitest";
import { parseVendorPacketPreview } from "./hidPacketPreview";

describe("parseVendorPacketPreview", () => {
  it("extracts the documented header, address and ten-byte payload from 17 bytes", () => {
    const preview = parseVendorPacketPreview(
      "01 0E 02 12 34 A5 00 01 02 03 04 05 06 07 08 09 FE",
    );
    expect(preview).toEqual({
      reportId: 0x01,
      commandId: 0x0e,
      commandStatus: 0x02,
      address: 0x1234,
      unknownByte5: 0xa5,
      payload: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      trailingByte: 0xfe,
    });
  });

  it("rejects reports whose length is not exactly 17 bytes", () => {
    expect(parseVendorPacketPreview("01 02 03")).toBeNull();
    expect(parseVendorPacketPreview("01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F 10")).toBeNull();
  });

  it("rejects malformed or non-hex tokens", () => {
    expect(parseVendorPacketPreview("GG 0E 02 12 34 A5 00 01 02 03 04 05 06 07 08 09 FE")).toBeNull();
    expect(parseVendorPacketPreview("001 0E 02 12 34 A5 00 01 02 03 04 05 06 07 08 09 FE")).toBeNull();
  });

  it("preserves zero and high-bit values without signed conversion", () => {
    const preview = parseVendorPacketPreview(
      "FF 80 7F 80 FF 00 FF 80 7F 00 FF 80 7F 00 FF 80 FF",
    );
    expect(preview?.address).toBe(0x80ff);
    expect(preview?.payload).toEqual([0xff, 0x80, 0x7f, 0, 0xff, 0x80, 0x7f, 0, 0xff, 0x80]);
  });
});
