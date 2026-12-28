import "server-only";
// Pilot runtime (D60): the demo store's logic on a state that is loaded from and saved to
// Postgres. Every store call runs one at a time per server instance: refresh from the
// database when another instance saved, run the call, save when anything changed. When
// another instance saved in between, the call is re-run once on the fresh data.

import type { AppStore } from "../extensions";
import { createPilotState } from "../demo/seed";
import type { DemoState } from "../demo/state";
import { createDemoStore } from "../demo/store";
import { decodeState, encodeState, missesUpgrades, replaceInPlace } from "./codec";
import { initSnapshot, readSnapshot, readVersion, writeSnapshot } from "./db";

interface PilotRuntime {
  state: DemoState;
  store: AppStore;
  wrapped: AppStore;
  /** Version and encoded JSON of the last snapshot read or written; -1 = not loaded yet. */
  version: number;
  json: string;
  /** The loaded snapshot got a one-time upgrade (../demo/upgrades) that is not saved yet. */
  upgraded: boolean;
  fileIds: Set<string>;
  queue: Promise<unknown>;
}

const KEY = Symbol.for("thnhc.pilot.runtime");
type WithRuntime = typeof globalThis & { [KEY]?: PilotRuntime };

function runtime(): PilotRuntime {
  const g = globalThis as WithRuntime;
  if (!g[KEY]) {
    const state = createPilotState(new Date());
    const store = createDemoStore(state);
    const rt: PilotRuntime = { state, store, wrapped: store, version: -1, json: "", upgraded: false, fileIds: new Set(), queue: Promise.resolve() };
    rt.wrapped = wrapStore(rt);
    g[KEY] = rt;
  }
  return g[KEY]!;
}

/** Runs calls one after another (one server instance can serve several requests at once). */
function serial<T>(rt: PilotRuntime, fn: () => Promise<T>): Promise<T> {
  const run = rt.queue.then(fn, fn);
  rt.queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function load(rt: PilotRuntime): Promise<void> {
  let snap = await readSnapshot();
  if (!snap) {
    await initSnapshot(encodeState(createPilotState(new Date())));
    snap = await readSnapshot();
    if (!snap) throw new Error("Pilot database: could not create the first snapshot");
  }
  replaceInPlace(rt.state, decodeState(snap.json, createPilotState(new Date()), snap.files));
  rt.version = snap.version;
  rt.json = encodeState(rt.state);
  rt.upgraded = missesUpgrades(snap.json);
  rt.fileIds = new Set(Object.keys(snap.files));
}

async function refresh(rt: PilotRuntime): Promise<void> {
  if (rt.version < 0) return load(rt);
  const v = await readVersion();
  if (v !== rt.version) await load(rt);
}

/** Puts the last saved snapshot back (drops half-done changes of a call that failed). */
function rollback(rt: PilotRuntime): void {
  const files = rt.state.receiptData;
  replaceInPlace(rt.state, decodeState(rt.json, createPilotState(new Date()), files));
  for (const id of Object.keys(files)) if (!rt.fileIds.has(id)) delete files[id];
}

/** Saves when the state changed. false = another instance saved first. */
async function save(rt: PilotRuntime): Promise<boolean> {
  const json = encodeState(rt.state);
  const ids = Object.keys(rt.state.receiptData ?? {});
  const add: Record<string, Uint8Array> = {};
  for (const id of ids) if (!rt.fileIds.has(id)) add[id] = rt.state.receiptData[id];
  const remove = [...rt.fileIds].filter((id) => !(id in (rt.state.receiptData ?? {})));
  if (json === rt.json && !rt.upgraded && !Object.keys(add).length && !remove.length) return true;
  const version = await writeSnapshot(rt.version, json, { add, remove });
  if (version === null) return false;
  rt.version = version;
  rt.json = json;
  rt.upgraded = false;
  rt.fileIds = new Set(ids);
  return true;
}

async function call<T>(rt: PilotRuntime, fn: () => Promise<T>): Promise<T> {
  return serial(rt, async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await refresh(rt);
      let result: T;
      try {
        result = await fn();
      } catch (err) {
        rollback(rt);
        throw err;
      }
      if (await save(rt)) return result;
      // Someone else saved first: start again from their data.
      rt.version = -1;
    }
    throw new Error("Pilot store: too many simultaneous changes, please try again");
  });
}

function wrapStore(rt: PilotRuntime): AppStore {
  const areas: Record<string, unknown> = {};
  for (const [area, methods] of Object.entries(rt.store as unknown as Record<string, Record<string, unknown>>)) {
    const wrapped: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(methods)) {
      wrapped[name] = typeof value === "function" ? (...args: unknown[]) => call(rt, () => (value as (...a: unknown[]) => Promise<unknown>)(...args)) : value;
    }
    areas[area] = wrapped;
  }
  return areas as unknown as AppStore;
}

export function getPilotStore(): AppStore {
  return runtime().wrapped;
}

/** Reads the current state (fresh from the database) without changing it. Server only. */
export async function readPilotState<T>(read: (state: DemoState) => T): Promise<T> {
  const rt = runtime();
  return serial(rt, async () => {
    await refresh(rt);
    return read(rt.state);
  });
}

/**
 * Runs `change` on the current state and saves the result, like a store call. For small
 * side stores (e.g. feedback) that keep their rows as a top-level key on DemoState.
 */
export async function changePilotState<T>(change: (state: DemoState) => T | Promise<T>): Promise<T> {
  const rt = runtime();
  return call(rt, async () => change(rt.state));
}
