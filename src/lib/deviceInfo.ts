export type DeviceCandidate = {
  candidateMode: "wired" | "receiver" | null;
  productId: number;
  releaseNumber: number;
};

/** Wired mouse wins when both the mouse and its always-present receiver are enumerated. */
export function selectPreferredConnection<T extends DeviceCandidate>(devices: readonly T[]): T | null {
  return devices.find(device => device.candidateMode === "wired")
    ?? devices.find(device => device.candidateMode === "receiver")
    ?? null;
}

/** Windows HID release_number is the USB device revision field (bcdDevice), displayed as packed BCD when valid; it is not a firmware readback. */
export function formatUsbRevision(releaseNumber: number): string {
  const major = (releaseNumber >> 8) & 0xff;
  const minorByte = releaseNumber & 0xff;
  const tens = (minorByte >> 4) & 0x0f;
  const units = minorByte & 0x0f;
  if (tens > 9 || units > 9) return `0x${releaseNumber.toString(16).toUpperCase().padStart(4, "0")}`;
  return `${major}.${tens}${units}`;
}
