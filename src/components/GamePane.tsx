import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { GameAudio } from "../game/audio";
import { Game, type Snapshot } from "../game/game";
import { PAINTS, type TimeMode } from "../game/scene";
import {
  formatScore, loadProgress, loadSettings, MISSIONS, PAINT_STATS, saveProgress, saveSettings,
  type Progress, type Settings,
} from "../game/settings";
import { cn } from "../utils/cn";
import { GaragePanel, MissionsCard, OptionsPanel } from "./Options";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const EMPTY: Snapshot = { phase: "menu", kmh: 0, score: 0, coins: 0, nitro: 1, boosting: false, crashTime: 0 };

/** Water on the lens: a handful of drops that swell and slide down the screen. */
const DROPS = [
  { left: "12%", top: "8%", w: 32, h: 42, dx: "18px", dur: "7.5s", delay: "0s", o: 0.38 },
  { left: "78%", top: "5%", w: 22, h: 30, dx: "-12px", dur: "9s", delay: "1.2s", o: 0.34 },
  { left: "36%", top: "4%", w: 15, h: 22, dx: "6px", dur: "6.4s", delay: "2.4s", o: 0.32 },
  { left: "58%", top: "12%", w: 40, h: 55, dx: "-20px", dur: "10s", delay: "0.6s", o: 0.3 },
  { left: "88%", top: "28%", w: 17, h: 25, dx: "-8px", dur: "8s", delay: "3.1s", o: 0.38 },
  { left: "6%", top: "34%", w: 25, h: 35, dx: "10px", dur: "9.4s", delay: "1.8s", o: 0.34 },
  { left: "46%", top: "2%", w: 12, h: 17, dx: "4px", dur: "5.6s", delay: "3.8s", o: 0.32 },
  { left: "68%", top: "22%", w: 20, h: 30, dx: "-10px", dur: "8.6s", delay: "4.4s", o: 0.28 },
];

function Coin({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
      <circle cx="10" cy="10" r="10" fill="#ffc21a" />
      <circle cx="10" cy="10" r="6.2" fill="none" stroke="#07090c" strokeOpacity=".55" strokeWidth="2" />
    </svg>
  );
}

/** Reports press and release for its own pointer, so several controls work at once. */
function Hold({ label, onHold, className, children }: { label: string; onHold: (held: boolean) => void; className?: string; children?: ReactNode }) {
  const press = (e: PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.dataset.held = "true";
    onHold(true);
  };
  const release = (e: PointerEvent<HTMLButtonElement>) => {
    delete e.currentTarget.dataset.held;
    onHold(false);
  };
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      className={cn("touch-none select-none", className)}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

/** Radial speed lines and lens droplets. Pure CSS, driven by speed and nitro. */
function ScreenFx({ k, drops }: { k: number; drops: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {k > 0.02 && (
        <div
          className="fx-lines absolute -inset-1/3"
          style={{ opacity: Math.min(0.62, k * 0.8), animationDuration: `${18 - k * 9}s` }}
        />
      )}
      {drops && DROPS.map((d, i) => (
        <span
          key={i}
          className="fx-drop"
          style={{
            left: d.left, top: d.top, width: d.w, height: d.h, opacity: 0,
            animationDuration: d.dur, animationDelay: d.delay,
            ["--dx" as string]: d.dx, ["--o" as string]: d.o,
          }}
        />
      ))}
      <div
        className="absolute inset-0"
        style={{ background: "radial-gradient(ellipse at 50% 52%, transparent 40%, rgba(7,9,12,.6) 100%)", opacity: 0.4 + k * 0.4 }}
      />
    </div>
  );
}

const primary = "slant display min-h-16 w-full bg-signal text-4xl text-ink transition-colors hover:bg-paper";
const secondary = "slant action min-h-14 w-full bg-paper/15 text-2xl text-paper transition-colors hover:bg-paper/30";

export function GamePane({ onShowProject }: { onShowProject: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const booted = useRef(false);
  const game = useRef<Game | null>(null);
  const audio = useRef(new GameAudio());
  const held = useRef({ left: false, right: false });
  const tilt = useRef<{ steer: number; origin: number | null }>({ steer: 0, origin: null });
  const run = useRef({ maxKmh: 0 });
  const settingsRef = useRef<Settings | null>(null);
  const progressRef = useRef<Progress | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [ui, setUi] = useState<Snapshot>(EMPTY);
  // Loaded during the first render so the canvas is always mounted when the boot effect runs.
  const [settings, setSettings] = useState<Settings | null>(() => loadSettings());
  const [progress, setProgress] = useState<Progress | null>(() => loadProgress());
  const [panel, setPanel] = useState<"none" | "options" | "garage">("none");
  const [hint, setHint] = useState(false);
  const [newBest, setNewBest] = useState(false);
  const [earned, setEarned] = useState<{ coins: number; bonus: number; rewards: string[] } | null>(null);

  const commitProgress = useCallback((updater: (p: Progress) => Progress) => {
    const current = progressRef.current;
    if (!current) return;
    const next = updater(current);
    progressRef.current = next;
    setProgress(next);
    saveProgress(next);
  }, []);

  /** Pushes settings into the running game and stores them. */
  const applySettings = useCallback((next: Settings) => {
    settingsRef.current = next;
    setSettings(next);
    saveSettings(next);
    const g = game.current;
    if (!g) return;
    g.scene.setQuality(next.quality);
    g.scene.setOptions({ rain: next.rain, reflection: next.reflection, time: next.time as TimeMode });
    g.scene.setPaint(next.paint);
    g.view = next.view;
    g.shakeEnabled = next.shake;
    g.fpsLimit = next.fps === 30 ? 30 : 0;
    const stats = PAINT_STATS[next.paint] ?? PAINT_STATS[0];
    g.sim.tune(stats.top, stats.climb);
  }, []);

  const change = useCallback((patch: Partial<Settings>) => {
    const current = settingsRef.current;
    if (current) applySettings({ ...current, ...patch });
  }, [applySettings]);

  useEffect(() => {
    if (booted.current || !canvas.current) return;
    booted.current = true;
    const initial = loadSettings();
    settingsRef.current = initial;
    progressRef.current = loadProgress();
    setSettings(initial);
    setProgress(progressRef.current);

    Game.create(canvas.current, initial.quality).then(
      (g) => {
        game.current = g;
        (window as unknown as { game: Game }).game = g;
        g.onFrame = (s) => {
          // Only re-render when a visible number changes.
          setUi((old) =>
            old.phase === s.phase && old.kmh === s.kmh && old.score === s.score && old.coins === s.coins &&
            old.nitro === s.nitro && old.boosting === s.boosting && old.crashTime > 1.1 === s.crashTime > 1.1
              ? old
              : s,
          );
          const cfg = settingsRef.current;
          const sim = g.sim;
          if (cfg && cfg.controls === "tilt" && sim.phase === "running") {
            g.input.steer = clamp(tilt.current.steer + Number(held.current.right) - Number(held.current.left), -1, 1);
          }
          run.current.maxKmh = Math.max(run.current.maxKmh, s.kmh);
          audio.current.drive({
            speed: sim.speed,
            load: sim.brake > 0.3 ? 0 : 0.55 + 0.45 * sim.boost,
            boost: sim.boost,
            level: { running: 1, menu: 0.35, crashed: 0.25, paused: 0 }[sim.phase],
            music: (cfg?.music ?? 0) / 100,
            sfx: (cfg?.sfx ?? 0) / 100,
          });
        };
        g.onEvent = (e) => {
          audio.current.event(e);
          const cfg = settingsRef.current;
          const p = progressRef.current;
          if (!cfg || !p) return;
          if (e === "coin") {
            if (cfg.vibrate) vibrate(8);
            return;
          }
          if (cfg.vibrate) vibrate([90, 40, 130]);
          const sim = g.sim;
          // Wallet, missions and record.
          const missions = { ...p.missions };
          const rewards: string[] = [];
          let bonus = 0;
          for (const m of MISSIONS) {
            const value = m.id === "coins" ? sim.coinCount : m.id === "speed" ? run.current.maxKmh : sim.distance;
            const prev = missions[m.id] ?? { done: false, best: 0 };
            const done = prev.done || value >= m.target;
            if (done && !prev.done) {
              bonus += m.reward;
              rewards.push(`${m.title} · +${m.reward}`);
            }
            missions[m.id] = { done, best: Math.max(prev.best, Math.min(m.target, Math.round(value))) };
          }
          setNewBest(sim.score > p.best);
          commitProgress(() => ({
            best: Math.max(p.best, sim.score),
            wallet: p.wallet + sim.coinCount + bonus,
            owned: p.owned,
            missions,
          }));
          setEarned({ coins: sim.coinCount, bonus, rewards });
        };
        g.start();
        applySettings(initial);
        setState("ready");
      },
      (e) => {
        console.error("BOOT", e?.stack ?? e);
        setState("failed");
      },
    );
  }, [applySettings, commitProgress]);

  const release = useCallback(() => {
    held.current = { left: false, right: false };
    const g = game.current;
    if (g) Object.assign(g.input, { steer: 0, brake: false, nitro: false });
  }, []);

  const steer = useCallback((side: "left" | "right", on: boolean) => {
    held.current[side] = on;
    if (on) setHint(false);
    if (game.current) game.current.input.steer = Number(held.current.right) - Number(held.current.left);
  }, []);

  const play = useCallback(() => {
    const g = game.current;
    const cfg = settingsRef.current;
    if (!g) return;
    release();
    tilt.current = { steer: 0, origin: null };
    run.current = { maxKmh: 0 };
    if (cfg && (cfg.sfx > 0 || cfg.music > 0)) void audio.current.start();
    setNewBest(false);
    setEarned(null);
    setHint(true);
    setPanel("none");
    const stats = PAINT_STATS[cfg?.paint ?? 0] ?? PAINT_STATS[0];
    g.sim.tune(stats.top, stats.climb);
    g.sim.start();
  }, [release]);

  const pause = useCallback(() => {
    const sim = game.current?.sim;
    if (sim?.phase !== "running") return;
    release();
    sim.phase = "paused";
  }, [release]);

  const resume = useCallback(() => {
    const sim = game.current?.sim;
    if (sim?.phase === "paused") sim.phase = "running";
  }, []);

  const menu = useCallback(() => {
    release();
    setPanel("none");
    game.current?.sim.toMenu();
  }, [release]);

  const buy = useCallback((index: number) => {
    const price = PAINTS[index]?.price ?? Infinity;
    commitProgress((p) => (p.wallet >= price && !p.owned.includes(index)
      ? { ...p, wallet: p.wallet - price, owned: [...p.owned, index] }
      : p));
    change({ paint: index });
  }, [change, commitProgress]);

  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(false), 4500);
    return () => clearTimeout(timer);
  }, [hint]);

  // Tilt steering: gamma is the left-right tilt in degrees. The angle at the start of a run is neutral.
  useEffect(() => {
    if (settings?.controls !== "tilt") return;
    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.gamma == null) return;
      const t = tilt.current;
      if (t.origin == null) t.origin = e.gamma;
      let d = e.gamma - t.origin;
      if (d > 90) d -= 180;
      else if (d < -90) d += 180;
      const raw = clamp(d / 14, -1, 1) * (settingsRef.current?.sensitivity ?? 1);
      t.steer = Math.abs(raw) < 0.08 ? 0 : raw;
    };
    window.addEventListener("deviceorientation", onOrient);
    return () => window.removeEventListener("deviceorientation", onOrient);
  }, [settings?.controls]);

  useEffect(() => {
    const key = (on: boolean) => (e: KeyboardEvent) => {
      const g = game.current;
      if (!g || g.sim.phase === "menu" || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (g.sim.phase === "running") {
        if (k === "arrowleft" || k === "a") steer("left", on);
        else if (k === "arrowright" || k === "d") steer("right", on);
        else if (k === "arrowup" || k === "w") g.input.nitro = on;
        else if (k === "arrowdown" || k === "s") g.input.brake = on;
        else if (on && !e.repeat && (k === "p" || k === "escape")) pause();
        else return;
        e.preventDefault();
      } else if (on && !e.repeat && g.sim.phase === "paused" && (k === "p" || k === "escape")) resume();
    };
    const down = key(true);
    const up = key(false);
    const hide = () => document.hidden && pause();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", pause);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", pause);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [pause, resume, steer]);

  if (!settings || !progress) return <div className="relative h-full w-full bg-ink"><canvas ref={canvas} className="absolute inset-0 block h-full w-full" /></div>;

  const running = ui.phase === "running";
  const over = ui.phase === "crashed" && ui.crashTime > 1.1;
  const k = running ? clamp((ui.kmh - 80) / 150, 0, 1) * 0.5 + (ui.boosting ? 0.42 : 0) : 0;
  const walletReady = progress.wallet;

  return (
    <div className="relative h-full w-full overflow-hidden bg-ink">
      <canvas ref={canvas} className="absolute inset-0 block h-full w-full" aria-label="Rainline 07, a night street racing game" />

      {state !== "ready" && (
        <div className="absolute inset-0 flex flex-col justify-between bg-ink p-6">
          <Wordmark />
          <p className="max-w-xs text-lg text-mist" role="status">
            {state === "loading"
              ? "Building the city"
              : "This browser could not start WebGL 2, so the preview is unavailable. The Android project is not affected."}
          </p>
        </div>
      )}

      {state === "ready" && ui.phase === "menu" && panel === "none" && (
        <div className="absolute inset-0 flex flex-col justify-between bg-[linear-gradient(#07090cd9,transparent_30%,transparent_50%,#07090cf5_88%)]">
          <div className="min-h-0 flex-1 overflow-y-auto p-6 pb-2">
            <Wordmark />
            <div className="action mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-2xl">
              {progress.best > 0 && <span>Best {formatScore(progress.best)}</span>}
              <span className="flex items-center gap-2 text-signal"><Coin className="size-5" />{formatScore(walletReady)}</span>
            </div>
            <div className="mt-4 w-fit max-w-full bg-ink/45 px-3 py-2 backdrop-blur-[2px]">
              <MissionsCard progress={progress} />
            </div>
          </div>
          <div className="shrink-0 space-y-3 p-6 pt-3">
            <button type="button" className={primary} onClick={play}>Play</button>
            <div className="flex gap-2">
              <button type="button" className={cn(secondary, "min-h-12 flex-1 text-xl")} onClick={() => setPanel("garage")}>Garage</button>
              <button type="button" className={cn(secondary, "min-h-12 flex-1 text-xl")} onClick={() => setPanel("options")}>Options</button>
            </div>
            <button type="button" className="action min-h-11 w-full text-lg text-paper underline underline-offset-4 lg:hidden" onClick={onShowProject}>
              Get the Android project
            </button>
          </div>
        </div>
      )}

      {state === "ready" && panel === "options" && (
        <OptionsPanel settings={settings} onChange={change} onClose={() => setPanel("none")} />
      )}
      {state === "ready" && panel === "garage" && (
        <GaragePanel settings={settings} progress={progress} onSelect={(i) => change({ paint: i })} onBuy={buy} onClose={() => setPanel("none")} />
      )}

      {state === "ready" && running && panel === "none" && (
        <div className="absolute inset-0 bg-[linear-gradient(#07090cb8,transparent_22%,transparent_66%,#07090cc7)]">
          <ScreenFx k={k} drops={settings.rain} />
          {settings.controls === "touch" && (
            <>
              <Hold label="Steer left" onHold={(on) => steer("left", on)} className="absolute inset-y-0 left-0 flex w-1/2 items-center pl-5">
                <Chevron className={cn("transition-opacity duration-700", hint ? "opacity-90" : "opacity-0")} />
              </Hold>
              <Hold label="Steer right" onHold={(on) => steer("right", on)} className="absolute inset-y-0 right-0 flex w-1/2 items-center justify-end pr-5">
                <Chevron className={cn("-scale-x-100 transition-opacity duration-700", hint ? "opacity-90" : "opacity-0")} />
              </Hold>
            </>
          )}
          {settings.controls === "buttons" && (
            <>
              <Hold label="Steer left" onHold={(on) => steer("left", on)} className="slant action absolute bottom-30 left-4 grid h-16 w-16 place-items-center bg-ink/70 text-2xl text-paper data-held:bg-paper data-held:text-ink">
                <Chevron small />
              </Hold>
              <Hold label="Steer right" onHold={(on) => steer("right", on)} className="slant action absolute right-4 bottom-30 grid h-16 w-16 place-items-center bg-ink/70 text-2xl text-paper data-held:bg-paper data-held:text-ink">
                <Chevron small flip />
              </Hold>
            </>
          )}
          {settings.controls === "tilt" && hint && (
            <p className="action absolute inset-x-0 top-24 text-center text-xl text-paper/90">Tilt your phone to steer</p>
          )}
          <div className="pointer-events-none absolute top-4 left-5">
            <p className="display text-6xl">{formatScore(ui.score)}</p>
            <p className="action mt-1.5 flex items-center gap-2 text-2xl text-signal">
              <Coin className="size-5" />
              {ui.coins}
            </p>
          </div>
          <button type="button" aria-label="Pause" onClick={pause} className="slant absolute top-4 right-4 grid size-13 place-items-center bg-ink/60 hover:bg-ink/85">
            <svg viewBox="0 0 18 18" className="size-4.5" aria-hidden="true">
              <path d="M0 0h5.500v18H0zM12.500 0H18v18h-5.500z" fill="#f3f5f4" />
            </svg>
          </button>
          <div className="pointer-events-none absolute inset-x-4 bottom-4 flex items-end justify-between">
            <Pedal label="Brake" accent="bg-danger" held="data-held:bg-danger" onHold={(on) => game.current && (game.current.input.brake = on)} />
            <div className="flex flex-col items-center">
              <p className="display text-7xl">{ui.kmh}</p>
              <p className="action text-lg font-medium text-mist">km/h</p>
              <div className="slant mt-2 h-2.5 w-24 bg-paper/20" role="meter" aria-label="Nitro" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ui.nitro * 100)}>
                <div className={cn("h-full", ui.boosting ? "bg-paper" : "bg-flame")} style={{ width: `${ui.nitro * 100}%` }} />
              </div>
            </div>
            <Pedal
              label="Nitro"
              accent="bg-flame"
              held="data-held:bg-flame"
              dim={ui.nitro <= 0.12 && !ui.boosting}
              onHold={(on) => game.current && (game.current.input.nitro = on)}
            />
          </div>
        </div>
      )}

      {state === "ready" && ui.phase === "paused" && panel === "none" && (
        <Overlay>
          <h2 className="display mb-6 text-6xl">Paused</h2>
          <button type="button" autoFocus className={primary} onClick={resume}>Resume</button>
          <button type="button" className={secondary} onClick={play}>Restart</button>
          <button type="button" className={secondary} onClick={() => setPanel("options")}>Options</button>
          <button type="button" className={secondary} onClick={menu}>Main menu</button>
        </Overlay>
      )}

      {state === "ready" && over && panel === "none" && (
        <Overlay>
          <h2 className={cn("action text-3xl", newBest ? "text-signal" : "text-mist")}>{newBest ? "New best" : "Wrecked"}</h2>
          <p className="display text-8xl">{formatScore(ui.score)}</p>
          <p className="action mb-1 flex items-center gap-2 text-2xl">
            <Coin className="size-5" />
            {ui.coins}
            <span className="ml-6">Best {formatScore(progress.best)}</span>
          </p>
          {earned && (earned.coins > 0 || earned.rewards.length > 0) && (
            <p className="text-mist">
              +{formatScore(earned.coins + earned.bonus)} coins to your wallet{earned.rewards.length > 0 ? ` (${earned.rewards.join(", ")})` : ""}
            </p>
          )}
          <button type="button" autoFocus className={primary} onClick={play}>Restart</button>
          <button type="button" className={secondary} onClick={menu}>Main menu</button>
        </Overlay>
      )}
    </div>
  );
}

function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}

function Wordmark() {
  return (
    <div>
      <p className="display text-[min(6rem,27vw)] whitespace-nowrap">Rainline</p>
      <p className="slant display mt-1 inline-block bg-signal px-5 pt-1.5 pb-1 text-6xl text-ink">07</p>
    </div>
  );
}

function Overlay({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-y-auto bg-ink/75 p-7">
      <div className="w-full max-w-sm space-y-3">{children}</div>
    </div>
  );
}

function Chevron({ className, small, flip }: { className?: string; small?: boolean; flip?: boolean }) {
  return (
    <svg viewBox="0 0 26 52" className={cn(small ? "h-6 w-3" : "h-13 w-6.5", flip && "-scale-x-100", className)} aria-hidden="true">
      <path d="M23 3 4 26l19 23" fill="none" stroke="currentColor" strokeWidth="5" />
    </svg>
  );
}

function Pedal({ label, accent, held, dim, onHold }: { label: string; accent: string; held: string; dim?: boolean; onHold: (on: boolean) => void }) {
  return (
    <Hold
      label={label}
      onHold={onHold}
      className={cn("slant action pointer-events-auto relative h-22 w-[min(6.25rem,27vw)] bg-ink/65 text-2xl text-paper data-held:text-ink", held, dim && "opacity-50")}
    >
      {label}
      <span className={cn("absolute inset-x-0 bottom-0 h-1.5", accent)} />
    </Hold>
  );
}
