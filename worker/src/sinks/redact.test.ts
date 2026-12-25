import { describe, expect, it } from "vitest";
import { redact } from "./redact";

describe("redact", () => {
  it("removes API keys, bearer tokens, private keys and secret-key arrays", () => {
    const bytes = JSON.stringify(Array.from({ length: 64 }, (_, i) => i * 3));
    const text = `key nvapi-abcdefghijklmnopqrstuvwxyz and Bearer abcdefghijklmnopqrstuvwxyz0123 and ${bytes} and "api_key": "abcdefghijklmnop1234"`;
    const out = redact(text);
    expect(out).not.toMatch(/nvapi-abc|abcdefghijklmnopqrstuvwxyz0123|abcdefghijklmnop1234/);
    expect(out).not.toContain("[0,3,6");
    expect(out.match(/\[redacted\]/g)!.length).toBeGreaterThanOrEqual(4);
  });

  it("keeps serialized JSON parseable", () => {
    const bytes = Array.from({ length: 64 }, (_, i) => i * 3);
    const out = redact(JSON.stringify({ api_key: "abcdefghijklmnop1234", keypair: bytes, ok: 1 }));
    expect(JSON.parse(out)).toEqual({ api_key: "[redacted]", keypair: "[redacted]", ok: 1 });
  });

  it("keeps JSON parseable when the key bytes sit inside a string value", () => {
    const bytes = Array.from({ length: 64 }, (_, i) => i * 3);
    const out = redact(JSON.stringify({ output: "wallet file: " + JSON.stringify(bytes) }));
    expect(JSON.parse(out)).toEqual({ output: "wallet file: [redacted]" });
  });

  it("leaves ordinary tool output alone", () => {
    const text = JSON.stringify({ thrust_to_weight: 4.2, parts: ["frame", "motor"], pda: "short" });
    expect(redact(text)).toBe(text);
  });
});
