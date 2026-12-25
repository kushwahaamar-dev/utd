import { createHash } from "node:crypto";
import type { Race } from "@/lib/solana/race";

// Pure helpers that turn chain state into the arguments of the worker-only
// SpacetimeDB reducers (worker_upsert_race).

/** The 32-byte track hash of a course name. */
export const trackHashOf = (course: string): Uint8Array => createHash("sha256").update(`course:${course}`, "utf8").digest();

export const hexToBytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));

/** Used when the job carries no replay hash: sha256 of the lap reference and time. */
export function fallbackRunHash(wallet: string, bestMs: number, lapId: string | number | null | undefined): Uint8Array {
  return createHash("sha256").update(`lap:${wallet}:${lapId ?? ""}:${bestMs}`, "utf8").digest();
}

/** SpacetimeDB races are open, closed or settled; a cancelled race shows as closed. */
export const mirrorStatus = (status: Race["status"]): "open" | "closed" | "settled" => (status === "settled" ? "settled" : status === "open" ? "open" : "closed");

export type UpsertRaceArgs = {
  onchain: string;
  entryLamports: bigint;
  potLamports: bigint;
  closesAt: Date;
  status: "open" | "closed" | "settled";
};

/** Arguments for worker_upsert_race, minus `course` and `settleSig`, which the caller knows. */
export function upsertRaceArgs(race: Race): UpsertRaceArgs {
  return {
    onchain: race.address,
    entryLamports: race.entryLamports,
    potLamports: race.potLamports,
    closesAt: new Date(race.closesAt * 1000),
    status: mirrorStatus(race.status),
  };
}
