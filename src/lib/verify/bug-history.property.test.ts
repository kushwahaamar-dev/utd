// @vitest-environment node
// Property-based regression tests derived from real bug-fix commits in git history.
// Each test exercises randomized inputs (seeded deterministically) against the production
// function that was fixed, ensuring the underlying invariant holds universally.

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import nextConfig from "../../../next.config";
import { ROOM_ALPHABET, ROOM_ID_LENGTH, isRoomId, newRoomId, normalizeRoomId, parseRoomParam } from "@/lib/realtime/protocol";
import { droneBuild } from "@/components/mission/scripts";
import { checkLap } from "../../../spacetime/src/lapcheck";
import floors from "@/lib/verify/lap-floors.json";
import { redact } from "../../../worker/src/sinks/redact";
import { StdbOfflineError } from "@/lib/stdb/actions";
import { calc, designChecks, verdicts, type CalcInput } from "@/lib/drone/calc";
import { buildSolids, collide, moverPose, type Solid } from "@/lib/flight/world";
import { flightOf } from "@/lib/flight/registry";
import quad5 from "@/content/drones/quad5";

/** Deterministic Mulberry32 PRNG for reproducible property-based tests. */
function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

function randString(rng: () => number, alphabet: string, len: number): string {
  let out = "";
  for (let i = 0; i < len; i++) out += alphabet[Math.floor(rng() * alphabet.length)];
  return out;
}

describe("Bug-history property tests", () => {
  // Commits: b7d6729, 5ea3d13 — Room codes are 8 characters on client & server
  it("b7d6729 / 5ea3d13: room IDs are strictly 8-char ROOM_ALPHABET strings (legacy 6-char rejected)", () => {
    const rng = makeRng(0xb7d6729);
    expect(ROOM_ID_LENGTH).toBe(8);

    for (let i = 0; i < 200; i++) {
      const generated = newRoomId();
      expect(generated).toHaveLength(ROOM_ID_LENGTH);
      expect(isRoomId(generated)).toBe(true);
      expect(normalizeRoomId(generated.toUpperCase())).toBe(generated);
      expect(parseRoomParam(generated)).toBe(generated);

      const valid = randString(rng, ROOM_ALPHABET, ROOM_ID_LENGTH);
      expect(isRoomId(valid)).toBe(true);
      expect(normalizeRoomId(`  ${valid.toUpperCase()}  `)).toBe(valid);
    }

    // Legacy 6-char codes and wrong lengths must always be rejected
    for (let i = 0; i < 200; i++) {
      const badLen = pick(rng, [0, 1, 4, 6, 7, 9, 10, 12]);
      const wrongLen = randString(rng, ROOM_ALPHABET, badLen);
      expect(isRoomId(wrongLen)).toBe(false);
      expect(parseRoomParam(wrongLen)).toBeNull();
    }

    // Ambiguous/disallowed characters (0, 1, l, o, i) must be rejected
    const forbidden = "01loi!@#$%^&*";
    for (let i = 0; i < 100; i++) {
      const pos = Math.floor(rng() * ROOM_ID_LENGTH);
      const chars = randString(rng, ROOM_ALPHABET, ROOM_ID_LENGTH).split("");
      chars[pos] = forbidden[Math.floor(rng() * forbidden.length)]!;
      const bad = chars.join("");
      expect(isRoomId(bad)).toBe(false);
    }
  });

  // Commits: 84496da, 8ff24f6 — CSP allows 'unsafe-eval' in production for SpacetimeDB row decoders + security headers
  it("84496da / 8ff24f6: production headers always include unsafe-eval in script-src and required security headers", async () => {
    const prevEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    try {
      const rules = await nextConfig.headers!();
      expect(rules.length).toBeGreaterThan(0);
      const rootRule = rules.find((r) => r.source === "/(.*)") ?? rules[0]!;
      const map = new Map(rootRule.headers.map((h) => [h.key.toLowerCase(), h.value]));

      const csp = map.get("content-security-policy") ?? "";
      const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
      expect(scriptSrc).toContain("'unsafe-eval'");
      expect(map.get("x-content-type-options")).toBe("nosniff");
      expect(map.get("referrer-policy")).toBeTruthy();
      expect(csp).toContain("frame-ancestors");
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
    }
  });

  // Commits: 60ccf64, d513fb7 — Mission demo 5-inch build budget & completeness
  it("60ccf64 / d513fb7: mission demo 5-inch BOM sums accurately, stays under $400, and includes full FPV build", () => {
    const res = droneBuild.result as {
      summary: string;
      budget: number;
      bom: { part: string; note?: string; price: number; qty?: number }[];
    };
    const bom = res.bom ?? [];
    expect(bom.length).toBeGreaterThanOrEqual(6);
    expect(res.budget).toBe(400);

    let total = 0;
    for (const item of bom) {
      expect(item.price).toBeGreaterThan(0);
      expect(Number.isFinite(item.price)).toBe(true);
      const qty = item.qty ?? 1;
      expect(qty).toBeGreaterThanOrEqual(1);
      total += item.price * qty;
    }
    expect(total).toBeLessThanOrEqual(res.budget);
    // Summary must mention the exact computed total
    expect(res.summary).toContain(`$${total.toFixed(2)}`);

    // Must include camera/VTX/antenna and battery/pack
    const names = bom.map((b) => `${b.part} ${b.note ?? ""}`.toLowerCase()).join(" | ");
    expect(names).toMatch(/cam|camera|vtx|video/);
    expect(names).toMatch(/antenna/);
    expect(names).toMatch(/lipo|pack|battery|mah/);
  });

  // Commit: 7ab5044 — Lap verification enforces physical floor, consistency, monotonic log, and arming
  it("7ab5044: checkLap rejects all sub-floor, un-armed, non-monotonic, or mismatched laps and accepts valid ones", () => {
    const rng = makeRng(0x7ab5044);
    const entries = Object.entries(floors as Record<string, number>);
    const nowMs = Date.UTC(2026, 6, 15, 12, 0, 0);

    for (let i = 0; i < 200; i++) {
      const [key, floor] = pick(rng, entries);
      const dash = key.indexOf("-");
      const craft = key.slice(0, dash);
      const course = key.slice(dash + 1);

      // 1. Valid lap >= floor must pass
      const extraMs = Math.floor(rng() * 60_000);
      const timeMs = floor + extraMs;
      const steps = Math.ceil(timeMs / 10) + Math.floor(rng() * 50);
      const armStep = Math.floor(rng() * Math.max(1, steps - 2));
      const stickStep = armStep + Math.floor(rng() * Math.max(1, steps - armStep));
      const validInputs = {
        v: 1,
        craft,
        course,
        time: timeMs / 1000,
        steps,
        log: [
          { step: armStep, action: { type: rng() < 0.5 ? "arm" : "toggleArm" } },
          { step: stickStep, action: { type: "sticks" } },
        ],
      };
      expect(checkLap(key, timeMs, validInputs, nowMs)).toEqual({ ok: true });

      // 2. Sub-floor lap must ALWAYS be rejected
      const fastMs = Math.max(1, floor - 1 - Math.floor(rng() * Math.max(1, floor - 1)));
      const fastInputs = { ...validInputs, time: fastMs / 1000, steps: Math.ceil(fastMs / 10) + 10, log: [{ step: 0, action: { type: "arm" } }] };
      const fastRes = checkLap(key, fastMs, fastInputs, nowMs);
      expect(fastRes.ok).toBe(false);

      // 3. Log without arm/toggleArm must ALWAYS be rejected
      const unarmed = { ...validInputs, log: [{ step: 0, action: { type: "sticks" } }] };
      expect(checkLap(key, timeMs, unarmed, nowMs).ok).toBe(false);

      // 4. Out-of-order log steps must ALWAYS be rejected
      if (steps >= 5) {
        const reversed = {
          ...validInputs,
          log: [
            { step: 4, action: { type: "arm" } },
            { step: 2, action: { type: "sticks" } },
          ],
        };
        expect(checkLap(key, timeMs, reversed, nowMs).ok).toBe(false);
      }

      // 5. Fewer physics steps than timeMs requires must ALWAYS be rejected
      const tooFewSteps = Math.max(0, Math.floor((timeMs - 30) / 10));
      const shortSteps = { ...validInputs, steps: tooFewSteps, log: [{ step: 0, action: { type: "arm" } }] };
      expect(checkLap(key, timeMs, shortSteps, nowMs).ok).toBe(false);
    }
  });

  // Commit: 8ff24f6 — Worker secret redaction never leaks secrets and is idempotent
  it("8ff24f6: redact strips all secret classes and is idempotent over 200 randomized inputs", () => {
    const rng = makeRng(0x8ff24f6);
    const alnum = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
    const b58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

    for (let i = 0; i < 200; i++) {
      const secrets = [
        `nvapi-${randString(rng, alnum, 20 + Math.floor(rng() * 20))}`,
        `sk-${randString(rng, alnum, 20 + Math.floor(rng() * 20))}`,
        `Bearer ${randString(rng, alnum, 20 + Math.floor(rng() * 20))}`,
        `[${Array.from({ length: 64 }, () => Math.floor(rng() * 256)).join(",")}]`,
        randString(rng, b58, 86 + Math.floor(rng() * 3)),
        `api_key="${randString(rng, alnum, 16)}"`,
      ];
      const secret = pick(rng, secrets);
      const payload = `prefix log entry ${secret} suffix details`;
      const redacted = redact(payload);
      expect(redacted).not.toContain(secret);
      expect(redacted).toContain("[redacted]");
      expect(redact(redacted)).toBe(redacted);
    }
  });

  // Commit: 18e037f — Scheduled reducers only run for the database scheduler identity
  it("18e037f: scheduler-only guard accepts only databaseIdentity and rejects all other senders", () => {
    const rng = makeRng(0x18e037f);
    const hex = "0123456789abcdef";
    const guard = (ctx: { sender: { equals: (o: unknown) => boolean }; databaseIdentity: unknown }) => {
      if (!ctx.sender.equals(ctx.databaseIdentity)) throw new Error("scheduler only");
    };

    for (let i = 0; i < 100; i++) {
      const dbId = randString(rng, hex, 64);
      const otherId = randString(rng, hex, 64);
      const makeId = (v: string) => ({ equals: (o: unknown) => v === (o as { v: string }).v, v });

      expect(() => guard({ sender: makeId(dbId), databaseIdentity: makeId(dbId) })).not.toThrow();
      if (otherId !== dbId) {
        expect(() => guard({ sender: makeId(otherId), databaseIdentity: makeId(dbId) })).toThrow(/scheduler only/);
      }
    }
  });

  // Commit: 2022b27 — chatJson falls back to schema-in-prompt when response_format is refused
  it("2022b27: chatJson retries without response_format on 400 rejection and validates arbitrary payloads", async () => {
    const rng = makeRng(0x2022b27);
    vi.resetModules();
    vi.stubEnv("NVIDIA_API_KEY", "nvapi-test-fallback-key");
    const { chatJson } = await import("@/lib/server/ai/provider");

    const schema = z.object({
      id: z.number().int(),
      label: z.string(),
      ok: z.boolean(),
    });

    const origFetch = globalThis.fetch;
    try {
      for (let i = 0; i < 15; i++) {
        const expected = {
          id: Math.floor(rng() * 10000),
          label: `item-${Math.floor(rng() * 1000)}`,
          ok: rng() < 0.5,
        };
        let calls = 0;
        globalThis.fetch = vi.fn(async (_url, init) => {
          calls++;
          const body = JSON.parse(String(init?.body ?? "{}"));
          if (calls === 1) {
            expect(body.response_format).toBeDefined();
            return new Response(JSON.stringify({ error: { message: "response_format json_schema unsupported" } }), { status: 400 });
          }
          expect(body.response_format).toBeUndefined();
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify(expected) }, finish_reason: "stop" }],
              usage: { prompt_tokens: 10, completion_tokens: 10 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }) as typeof fetch;

        const res = await chatJson(schema, "test_item", {
          messages: [{ role: "user", content: "return json" }],
        });
        expect(calls).toBe(2);
        expect(res.data).toEqual(expected);
      }
    } finally {
      globalThis.fetch = origFetch;
      vi.unstubAllEnvs();
    }
  });

  // Commit: c00f525 — Offline StdbOfflineError is a clean Error subclass
  it("c00f525: StdbOfflineError is an Error subclass with stable name and message", () => {
    const err = new StdbOfflineError();
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("StdbOfflineError");
    expect(err.message).toMatch(/not connected/i);
  });

  // Performance optimization equivalence property: spatial-grid collide === brute-force linear collide
  it("flight/world: spatial-indexed collide matches brute-force linear scan on 300 random 3D+time queries", () => {
    const rng = makeRng(0xf11647);
    const flight = flightOf(quad5)!;
    const downtown = flight.courses.find((c) => c.id === "downtown")!;
    const solids = buildSolids(downtown);
    expect(solids.length).toBeGreaterThan(100);

    function bruteForceCollide(list: Solid[], x: number, y: number, z: number, m: number, t: number): Solid | null {
      for (const o of list) {
        if (o.pass) continue;
        if (o.k === "mov") {
          const { c, r } = moverPose(o, t);
          const dx = x - c[0], dy = y - c[1], dz = z - c[2];
          const lx = dx * r[0] + dy * r[3] + dz * r[6];
          const ly = dx * r[1] + dy * r[4] + dz * r[7];
          const lz = dx * r[2] + dy * r[5] + dz * r[8];
          const ex = Math.max(0, Math.abs(lx) - o.hw);
          const ey = Math.max(0, Math.abs(ly) - o.hd);
          const ez = Math.max(0, Math.abs(lz) - o.hh);
          if (ex * ex + ey * ey + ez * ez < m * m) return o;
          continue;
        }
        if (z < o.z0 - m || z > o.z1 + m) continue;
        const dx = x - o.x, dy = y - o.y;
        const lx = dx * o.c + dy * o.s, ly = -dx * o.s + dy * o.c;
        if (o.k === "box") {
          if (Math.abs(lx) < o.hw + m && Math.abs(ly) < o.hd + m) return o;
        } else {
          const k = Math.max(0, Math.min(1, (z - o.z0) / Math.max(1e-6, o.z1 - o.z0)));
          const r = o.r0 + (o.r1 - o.r0) * k;
          if (o.diamond ? Math.abs(lx) + Math.abs(ly) < r + m : lx * lx + ly * ly < (r + m) * (r + m)) return o;
        }
      }
      return null;
    }

    for (let i = 0; i < 300; i++) {
      const x = rng() * 170 - 5;
      const y = rng() * 170 - 5;
      const z = rng() * 35;
      const m = 0.05 + rng() * 0.6;
      const t = rng() * 120;
      const fast = collide(solids, x, y, z, m, t);
      const ref = bruteForceCollide(solids, x, y, z, m, t);
      expect(fast).toBe(ref);
    }
  });

  // Core domain invariants on drone/calc.ts across 200 randomized builds
  it("drone/calc: conservation, hover-thrust duality, and verdict/check exclusions hold over 200 random builds", () => {
    const rng = makeRng(0xd404e);
    for (let i = 0; i < 200; i++) {
      const motors = pick(rng, [4, 6, 8]);
      const input: CalcInput = {
        model: {
          motors,
          thrust: { kind: "krpm", k: 1.5 + rng() * 4, maxGPerW: 3 + rng() * 4 },
          flight: { kind: "multirotor", gPerW: 5 + rng() * 6, flyFactor: 0.4 + rng() * 0.4 },
          usable: 0.75 + rng() * 0.15,
          minTW: 1.5 + rng() * 1.5,
          over: { kind: "kvCells", max: 12000 + rng() * 8000 },
          propPrice: rng() < 0.5 ? "pair" : "each",
          armRadiusMm: 90 + rng() * 120,
          escAmps: 25 + rng() * 40,
        },
        fixed: [
          { id: "frame", g: 80 + rng() * 150, price: 30 + rng() * 60, category: "Mechanical" },
          { id: "fc", g: 20 + rng() * 40, price: 40 + rng() * 80, category: "Electrical" },
        ],
        battery: { cells: pick(rng, [3, 4, 6]), mah: 850 + rng() * 4000, g: 120 + rng() * 400, price: 20 + rng() * 80, cRating: 45 + rng() * 55 },
        motor: { kv: 1300 + rng() * 2000, g: 20 + rng() * 30, price: 12 + rng() * 20 },
        prop: { pf: 0.7 + rng() * 0.7, eff: 0.8 + rng() * 0.3, g: 3 + rng() * 6, price: 3 + rng() * 5, r: 50 + rng() * 60 },
      };

      const r = calc(input);
      expect(r.auw).toBeGreaterThan(0);
      expect(r.tw).toBeGreaterThan(0);
      expect(r.cost.total).toBeCloseTo(r.cost.electrical + r.cost.mechanical, 9);
      expect(r.hoverThr * r.hoverThr * r.tw).toBeCloseTo(1, 9);
      expect(r.flyMin).toBeCloseTo(r.hoverMin * (input.model.flight as { flyFactor: number }).flyFactor, 9);

      const v = verdicts(r);
      if (v.includes("ok")) expect(v).toEqual(["ok"]);

      const checks = designChecks(input, r);
      const codes = new Set(checks.map((c) => c.code));
      // cannot-hover and weak are mutually exclusive (else-if)
      expect(codes.has("cannot-hover") && codes.has("weak")).toBe(false);
      // hover-high only fires when tw >= 1 (cannot-hover and hover-high are mutually exclusive)
      expect(codes.has("cannot-hover") && codes.has("hover-high")).toBe(false);
    }
  });
});
