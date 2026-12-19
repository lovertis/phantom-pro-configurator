/**
 * Conservative preview of the 17-byte packet envelope described by the
 * vendor driver's managed callback. This is diagnostic only: it does not
 * validate checksum semantics or prove that every HID interface uses it.
 */
export type VendorPacketPreview = {
  reportId: number;
  commandId: number;
  commandStatus: number;
  address: number;
  unknownByte5: number;
  payload: number[];
  trailingByte: number;
};

export function parseVendorPacketPreview(reportHex: string): VendorPacketPreview | null {
  const tokens = reportHex.trim().split(/\s+/).filter(Boolean);
  if (tokens.length !== 17) return null;

  const bytes = tokens.map((token) => {
    if (!/^[0-9a-fA-F]{2}$/.test(token)) return Number.NaN;
    return Number.parseInt(token, 16);
  });
  if (bytes.some((value) => !Number.isInteger(value) || value < 0 || value > 0xff)) return null;

  return {
    reportId: bytes[0],
    commandId: bytes[1],
    commandStatus: bytes[2],
    address: (bytes[3] << 8) | bytes[4],
    unknownByte5: bytes[5],
    payload: bytes.slice(6, 16),
    trailingByte: bytes[16],
  };
}
