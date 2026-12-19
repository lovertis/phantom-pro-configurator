import { describe, expect, it } from "vitest";
import { formatUsbRevision, selectPreferredConnection } from "./deviceInfo";

describe("formatUsbRevision", () => {
  it("formats valid packed-BCD USB release numbers", () => {
    expect(formatUsbRevision(0x0313)).toBe("3.13");
    expect(formatUsbRevision(0x0301)).toBe("3.01");
  });

  it("does not render invalid BCD nibbles as decimal revisions", () => {
    expect(formatUsbRevision(0x03fa)).toBe("0x03FA");
  });
});

describe("selectPreferredConnection", () => {
  it("prefers wired mouse when receiver is also present", () => {
    const receiver = { candidateMode: "receiver" as const, productId: 0xf52d, releaseNumber: 0x0301 };
    const wired = { candidateMode: "wired" as const, productId: 0xf52e, releaseNumber: 0x0313 };
    expect(selectPreferredConnection([receiver, wired])).toBe(wired);
  });

  it("uses receiver when wired mouse is absent", () => {
    const receiver = { candidateMode: "receiver" as const, productId: 0xf52d, releaseNumber: 0x0301 };
    expect(selectPreferredConnection([receiver])).toBe(receiver);
  });

  it("returns null when no candidate is present", () => {
    expect(selectPreferredConnection([])).toBeNull();
  });
});
