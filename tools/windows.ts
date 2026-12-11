// Windows (research only, never run by the entry): every real pump.fun replay window we hold, cut
// to the shape of the final (six hours, only coins created inside the window), for the kit's own
// engine port (baselines/pilot/momentum/tools/sim.ts) to replay.
//
// A window directory holds dataset/manifest.json and dataset/events/part-NNNNN.ndjson.gz, as a kit
// does. Membership follows the grader: a CreateEvent with SOL quote, no mayhem, no cashback, not
// excluded, whose mint's sha256 falls on the manifest's sample residue. A 24-hour day is cut into
// four contiguous six-hour slices; a six-hour window is used whole.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

export interface Dataset {
  sha256: string;
  events: any[];
  endSlot: number;
  batches: { slot: number; events: any[] }[];
}

export interface Window {
  /** Short label, e.g. dev-s2 or f-1210. */
  name: string;
  /** UTC start of the window, ISO. */
  start: string;
  ds: Dataset;
  /** Coins created in the window. */
  coins: number;
}


/** The kit's engine port module: readDatasetEvents, simulate, makeHello, phaseSeed. */
export type Sim = any;

export async function loadSim(kit: string): Promise<Sim> {
  return (await import(`${kit}/baselines/pilot/momentum/tools/sim.ts`)) as Sim;
}

function toBatches(events: any[]) {
  const batches: { slot: number; events: any[] }[] = [];
  for (const e of events) {
    const tail = batches[batches.length - 1];
    if (tail !== undefined && tail.slot === e.slot) tail.events.push(e);
    else batches.push({ slot: e.slot, events: [e] });
  }
  return batches;
}

/** The grader's universe filter over a window directory's events. */
export function readWindow(sim: Sim, dir: string): { manifest: any; events: any[]; endSlot: number } {
  const manifest = JSON.parse(readFileSync(`${dir}/dataset/manifest.json`, 'utf8'));
  const all = sim.readDatasetEvents(dir, manifest);
  const { modulus, residue } = manifest.universe.sample;
  const excluded = new Set<string>(manifest.excluded_mints ?? []);
  const members = new Set<string>();
  const events: any[] = [];
  for (const e of all) {
    if (e.event === 'CreateEvent' && !members.has(e.mint)) {
      const h = BigInt('0x' + createHash('sha256').update(e.mint, 'utf8').digest('hex'));
      if (e.quote_mint === '11111111111111111111111111111111' && !e.is_mayhem_mode && !e.is_cashback_enabled && !excluded.has(e.mint) && h % BigInt(modulus) === BigInt(residue)) members.add(e.mint);
    }
    if (members.has(e.mint)) events.push(e);
  }
  const endSlot = manifest.window?.end_slot ?? (all.length > 0 ? all[all.length - 1].slot : 0);
  return { manifest, events, endSlot };
}

/** Keep the coins born in [lo, hi) and their events in that span, as a live window would carry them. */
function slice(events: any[], lo: number, hi: number): { ds: Dataset; coins: number } {
  const born = new Set<string>();
  const kept: any[] = [];
  for (const e of events) {
    if (e.slot < lo || e.slot >= hi) continue;
    if (e.event === 'CreateEvent') born.add(e.mint);
    if (born.has(e.mint)) kept.push(e);
  }
  return { ds: { sha256: 'slice', events: kept, endSlot: hi - 1, batches: toBatches(kept) }, coins: born.size };
}

function slotToIso(manifest: any, slot: number): string {
  const w = manifest.window;
  const t0 = Date.parse(w.started_at);
  const msPerSlot = (Date.parse(w.ended_at) - t0) / (w.end_slot - w.start_slot);
  return new Date(t0 + (slot - w.start_slot) * msPerSlot).toISOString().slice(0, 16);
}

/** Every six-hour window in a directory: one for a 6 h window, four contiguous slices for a 24 h day. */
export function sixHourWindows(sim: Sim, dir: string, label: string): Window[] {
  const { manifest, events, endSlot } = readWindow(sim, dir);
  const first = manifest.window.start_slot as number;
  const hours = manifest.window.requested_hours as number;
  const parts = Math.max(1, Math.round(hours / 6));
  const span = Math.ceil((endSlot - first + 1) / parts);
  const out: Window[] = [];
  for (let i = 0; i < parts; i++) {
    const lo = first + i * span;
    const hi = Math.min(first + (i + 1) * span, endSlot + 1);
    const { ds, coins } = slice(events, lo, hi);
    out.push({ name: parts === 1 ? label : `${label}-s${i + 1}`, start: slotToIso(manifest, lo), ds, coins });
  }
  return out;
}

/**
 * The window catalogue. `dirs` maps a label to a directory holding dataset/. Windows come back in
 * time order, which is what the held-out split uses: tune on the earlier ones, report the later.
 */
export function catalogue(sim: Sim, dirs: Record<string, string>): Window[] {
  const out: Window[] = [];
  for (const [label, dir] of Object.entries(dirs)) {
    if (!existsSync(`${dir}/dataset/manifest.json`)) throw new Error(`${dir}: no dataset/manifest.json`);
    out.push(...sixHourWindows(sim, dir, label));
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

/** Label -> directory for every window under a folder of window directories, plus the kit's dev day. */
export function discover(kit: string, windowsRoot: string | undefined): Record<string, string> {
  const dirs: Record<string, string> = { dev: kit };
  if (windowsRoot === undefined) return dirs;
  for (const name of readdirSync(windowsRoot).sort()) {
    const dir = `${windowsRoot}/${name}`;
    if (!existsSync(`${dir}/dataset/manifest.json`)) continue;
    const m = JSON.parse(readFileSync(`${dir}/dataset/manifest.json`, 'utf8'));
    const d = m.window.started_at.slice(5, 13).replace('-', '').replace('T', 'h');
    dirs[`f${d}`] = dir;
  }
  return dirs;
}
