/** Player settings and progress, saved in localStorage. Mirrors `storage/GamePreferences.kt`. */
export type QualityName = "low" | "medium" | "high";
export type ViewMode = "chase" | "far" | "hood";
export type ControlMode = "touch" | "buttons" | "tilt";
export type TimeMode = "night" | "day" | "fog";

export interface Settings {
  quality: QualityName;
  fps: 30 | 60;
  rain: boolean;
  reflection: boolean;
  shake: boolean;
  view: ViewMode;
  controls: ControlMode;
  /** Steering gain, 0.6 .. 1.6. */
  sensitivity: number;
  music: number;
  sfx: number;
  vibrate: boolean;
  time: TimeMode;
  /** Index into PAINTS. */
  paint: number;
}

export const MISSIONS = [
  { id: "coins", title: "Collect 25 coins in one run", target: 25, reward: 300, unit: "coins" },
  { id: "speed", title: "Reach 200 km/h", target: 200, reward: 250, unit: "km/h" },
  { id: "distance", title: "Drive 3 km in one run", target: 3000, reward: 450, unit: "m" },
] as const;
export type MissionId = (typeof MISSIONS)[number]["id"];

export interface MissionState {
  done: boolean;
  best: number;
}

export interface Progress {
  best: number;
  wallet: number;
  owned: number[];
  missions: Partial<Record<MissionId, MissionState>>;
}

/** Garage tuning per paint. The works liveries are a touch quicker. */
export const PAINT_STATS: ReadonlyArray<{ top: number; climb: number }> = [
  { top: 220, climb: 1.0 },
  { top: 221, climb: 1.03 },
  { top: 222, climb: 1.05 },
  { top: 224, climb: 1.07 },
];

/** localStorage can throw inside sandboxed frames, so every access is guarded. */
export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* the session just will not persist */
    }
  },
};

const coarse = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

export function defaultSettings(): Settings {
  return {
    quality: coarse() ? "medium" : "high",
    fps: 60,
    rain: true,
    reflection: true,
    shake: true,
    view: "chase",
    controls: "touch",
    sensitivity: 1,
    music: 55,
    sfx: 85,
    vibrate: true,
    time: "night",
    paint: 0,
  };
}

export function loadSettings(): Settings {
  const base = defaultSettings();
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(store.get("rainline.settings") ?? "{}") ?? {};
  } catch {
    raw = {};
  }
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const legacy = store.get("rainline.quality");
  return {
    quality: oneOf(raw.quality ?? legacy, ["low", "medium", "high"] as const, base.quality),
    fps: num(raw.fps, base.fps) === 30 ? 30 : 60,
    rain: bool(raw.rain, base.rain),
    reflection: bool(raw.reflection, base.reflection),
    shake: bool(raw.shake, base.shake),
    view: oneOf(raw.view, ["chase", "far", "hood"] as const, base.view),
    controls: oneOf(raw.controls, ["touch", "buttons", "tilt"] as const, base.controls),
    sensitivity: clamp(num(raw.sensitivity, base.sensitivity), 0.6, 1.6),
    music: clamp(Math.round(num(raw.music, base.music)), 0, 100),
    sfx: clamp(Math.round(num(raw.sfx, base.sfx)), 0, 100),
    vibrate: bool(raw.vibrate, base.vibrate),
    time: oneOf(raw.time, ["night", "day", "fog"] as const, base.time),
    paint: clamp(Math.round(num(raw.paint, base.paint)), 0, PAINT_STATS.length - 1),
  };
}

export function saveSettings(s: Settings) {
  store.set("rainline.settings", JSON.stringify(s));
}

export function loadProgress(): Progress {
  let raw: Partial<Progress> = {};
  try {
    raw = (JSON.parse(store.get("rainline.progress") ?? "{}") ?? {}) as Partial<Progress>;
  } catch {
    raw = {};
  }
  const legacyBest = Number(store.get("rainline.best")) || 0;
  const missions: Progress["missions"] = {};
  for (const m of MISSIONS) {
    const saved = raw.missions?.[m.id];
    missions[m.id] = { done: Boolean(saved?.done), best: clamp(Number(saved?.best) || 0, 0, m.target) };
  }
  return {
    best: Math.max(legacyBest, Math.round(Number(raw.best) || 0)),
    wallet: Math.max(0, Math.round(Number(raw.wallet) || 0)),
    owned: Array.isArray(raw.owned) ? raw.owned.filter((i) => Number.isInteger(i) && i >= 0 && i < PAINT_STATS.length) : [0],
    missions,
  };
}

export function saveProgress(p: Progress) {
  store.set("rainline.progress", JSON.stringify(p));
  store.set("rainline.best", String(p.best));
}

const formatter = new Intl.NumberFormat();
export const formatScore = (value: number) => formatter.format(Math.round(value));
