import type { ReactNode } from "react";
import { PAINTS } from "../game/scene";
import { formatScore, MISSIONS, PAINT_STATS, type Progress, type Settings } from "../game/settings";
import { cn } from "../utils/cn";

type Patch = Partial<Settings>;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="action w-24 shrink-0 text-xl font-medium text-mist">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

function Seg<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <Row label={label}>
      {options.map(([v, text]) => (
        <button
          key={String(v)}
          type="button"
          aria-pressed={v === value}
          onClick={() => onChange(v)}
          className={cn("slant action min-h-11 px-3.5 text-lg", v === value ? "bg-paper text-ink" : "bg-paper/15 text-paper hover:bg-paper/30")}
        >
          {text}
        </button>
      ))}
    </Row>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row label={label}>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={label}
        onClick={() => onChange(!value)}
        className={cn("slant action min-h-11 px-4 text-lg", value ? "bg-paper text-ink" : "bg-paper/15 text-paper hover:bg-paper/30")}
      >
        {value ? "On" : "Off"}
      </button>
    </Row>
  );
}

function Slider({ label, value, min, max, step, display, onChange }: { label: string; value: number; min: number; max: number; step: number; display: string; onChange: (v: number) => void }) {
  return (
    <Row label={label}>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-11 w-40 max-w-full accent-signal"
      />
      <span className="action w-14 text-lg text-paper">{display}</span>
    </Row>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="action text-xl tracking-wide text-signal uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-ink">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-paper/10 px-5 py-3">
        <h2 className="display text-4xl">{title}</h2>
        <button type="button" onClick={onClose} autoFocus className="slant action min-h-11 bg-paper px-5 text-xl text-ink hover:bg-signal">
          Done
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">{children}</div>
    </div>
  );
}

export function OptionsPanel({ settings, onChange, onClose }: { settings: Settings; onChange: (patch: Patch) => void; onClose: () => void }) {
  return (
    <Panel title="Options" onClose={onClose}>
      <Section title="Graphics">
        <Seg label="Quality" value={settings.quality} options={[["low", "Low"], ["medium", "Med"], ["high", "High"]]} onChange={(quality) => onChange({ quality })} />
        <Seg label="Frame rate" value={settings.fps} options={[[30, "30"], [60, "60"]]} onChange={(fps) => onChange({ fps: fps as 30 | 60 })} />
        <Toggle label="Rain" value={settings.rain} onChange={(rain) => onChange({ rain })} />
        <Toggle label="Road mirror" value={settings.reflection} onChange={(reflection) => onChange({ reflection })} />
        <Toggle label="Camera shake" value={settings.shake} onChange={(shake) => onChange({ shake })} />
        <p className="text-mist">Heavy effects switch themselves off on Low. The road mirror needs Medium or High.</p>
      </Section>
      <Section title="Camera">
        <Seg label="View" value={settings.view} options={[["chase", "Chase"], ["far", "Far"], ["hood", "Hood"]]} onChange={(view) => onChange({ view })} />
      </Section>
      <Section title="Controls">
        <Seg label="Steering" value={settings.controls} options={[["touch", "Screen"], ["buttons", "Buttons"], ["tilt", "Tilt"]]} onChange={(controls) => onChange({ controls })} />
        <Slider label="Sensitivity" value={settings.sensitivity} min={0.6} max={1.6} step={0.1} display={`${Math.round(settings.sensitivity * 100)}%`} onChange={(sensitivity) => onChange({ sensitivity })} />
        {settings.controls === "tilt" && (
          <p className="text-mist">Hold the phone level when the run starts; that angle is the straight-ahead. Tilt needs a device with motion sensors.</p>
        )}
      </Section>
      <Section title="Sound and feel">
        <Slider label="Music" value={settings.music} min={0} max={100} step={5} display={`${settings.music}%`} onChange={(music) => onChange({ music })} />
        <Slider label="Effects" value={settings.sfx} min={0} max={100} step={5} display={`${settings.sfx}%`} onChange={(sfx) => onChange({ sfx })} />
        <Toggle label="Vibrate" value={settings.vibrate} onChange={(vibrate) => onChange({ vibrate })} />
      </Section>
      <Section title="World">
        <Seg label="Weather" value={settings.time} options={[["night", "Night"], ["day", "Day"], ["fog", "Fog"]]} onChange={(time) => onChange({ time })} />
      </Section>
    </Panel>
  );
}

export function GaragePanel({
  settings, progress, onSelect, onBuy, onClose,
}: {
  settings: Settings;
  progress: Progress;
  onSelect: (index: number) => void;
  onBuy: (index: number) => void;
  onClose: () => void;
}) {
  return (
    <Panel title="Garage" onClose={onClose}>
      <p className="action text-2xl text-signal">
        <span className="text-mist">Wallet</span> {formatScore(progress.wallet)} <span className="text-mist">coins</span>
      </p>
      <ul className="space-y-3">
        {PAINTS.map((paint, i) => {
          const owned = progress.owned.includes(i);
          const equipped = settings.paint === i;
          const stats = PAINT_STATS[i];
          const swatch = `rgb(${Math.round(Math.min(1, paint.rgb[0]) * 255)}, ${Math.round(Math.min(1, paint.rgb[1]) * 255)}, ${Math.round(Math.min(1, paint.rgb[2]) * 255)})`;
          return (
            <li key={paint.name} className="flex items-center gap-3 bg-paper/8 p-3">
              <span className="size-11 shrink-0 rounded-full border-2 border-paper/40" style={{ background: swatch }} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="action truncate text-2xl">{paint.name} 07</p>
                <p className="text-sm text-mist">Top {stats.top} km/h · Pull {Math.round(stats.climb * 100)}%</p>
              </div>
              {equipped ? (
                <span className="action shrink-0 px-2 text-xl text-signal">Equipped</span>
              ) : owned ? (
                <button type="button" onClick={() => onSelect(i)} className="slant action min-h-11 shrink-0 bg-paper px-4 text-lg text-ink hover:bg-signal">Use</button>
              ) : (
                <button
                  type="button"
                  onClick={() => onBuy(i)}
                  disabled={progress.wallet < paint.price}
                  className="slant action min-h-11 shrink-0 bg-signal px-4 text-lg text-ink hover:bg-paper disabled:bg-paper/15 disabled:text-mist"
                >
                  {formatScore(paint.price)}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-mist">Coins you collect on a run go into the wallet, win or crash. Faster liveries climb a little harder.</p>
    </Panel>
  );
}

export function MissionsCard({ progress, className }: { progress: Progress; className?: string }) {
  return (
    <div className={cn("space-y-2", className)}>
      <h3 className="action text-lg tracking-wide text-signal uppercase">Missions</h3>
      {MISSIONS.map((m) => {
        const state = progress.missions[m.id] ?? { done: false, best: 0 };
        const pct = Math.min(100, Math.round((state.best / m.target) * 100));
        return (
          <div key={m.id}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className={cn("action text-lg", state.done ? "text-mist line-through" : "text-paper")}>{m.title}</span>
              <span className="shrink-0 text-mist">{state.done ? "Done" : `+${m.reward} coins`}</span>
            </div>
            <div className="mt-1 h-1.5 w-full bg-paper/15" role="progressbar" aria-label={m.title} aria-valuemin={0} aria-valuemax={m.target} aria-valuenow={state.best}>
              <div className={cn("h-full", state.done ? "bg-paper/50" : "bg-signal")} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
