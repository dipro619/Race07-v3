import { loadAssets, loadFilament } from "./filament";
import { SceneRenderer, type Quality, type Shot } from "./scene";
import { GameSim, type Input } from "./sim";

export type CameraView = "chase" | "far" | "hood";

export interface Snapshot {
  phase: GameSim["phase"];
  kmh: number;
  score: number;
  coins: number;
  nitro: number;
  boosting: boolean;
  crashTime: number;
}

/** Owns the loop. Mirrors `GameController.kt`. */
export class Game {
  readonly sim = new GameSim((Math.random() * 1e9) | 0);
  readonly input: Input = { steer: 0, brake: false, nitro: false };
  onFrame: (s: Snapshot) => void = () => undefined;
  onEvent: (e: "coin" | "crash") => void = () => undefined;
  /** Camera framing and shake, changed by the options UI. */
  view: CameraView = "chase";
  shakeEnabled = true;
  /** 30 caps drawing at 30 fps; 60 leaves it to vsync. */
  fpsLimit: 0 | 30 | 60 = 60;

  private frame = 0;
  private last = 0;
  private lastDrawn = 0;
  private menuBlend = 1;
  private sweep = 0.43;
  private shake = 0;
  private cameraX = -1.75;
  private fov = 62;
  private average = 0.0166;
  private sinceStep = 0;

  private constructor(readonly scene: SceneRenderer) {}

  static async create(canvas: HTMLCanvasElement, quality: Quality) {
    const [filament, assets] = await Promise.all([loadFilament(), loadAssets()]);
    const game = new Game(new SceneRenderer(filament, canvas, assets));
    game.scene.setQuality(quality);
    return game;
  }

  start() {
    this.last = performance.now();
    const loop = (now: number) => {
      this.frame = requestAnimationFrame(loop);
      if (this.fpsLimit === 30 && now - this.lastDrawn < 31.5) return;
      this.lastDrawn = now;
      const elapsed = Math.max(0, (now - this.last) / 1000);
      this.last = now;
      this.adapt(elapsed);
      this.tick(Math.min(0.066, elapsed));
    };
    this.frame = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.frame);
  }

  /** Dynamic resolution: step down when frames run long, step back up when there is headroom. */
  private adapt(elapsed: number) {
    if (elapsed > 0.5) return;
    this.average += (elapsed - this.average) * 0.05;
    this.sinceStep += elapsed;
    if (this.sinceStep < 1.6) return;
    const scale = this.scene.resolutionScale;
    if (this.average > 0.021 && scale > 0.5) this.scene.resolutionScale = Math.max(0.5, scale - 0.15);
    else if (this.average < 0.0125 && scale < 1) this.scene.resolutionScale = Math.min(1, scale + 0.15);
    else return;
    this.sinceStep = 0;
    this.average = 0.0166;
  }

  tick(dt: number) {
    const { sim, scene } = this;
    scene.resize();
    sim.update(dt, this.input);
    if (sim.coinsThisFrame) this.onEvent("coin");
    if (sim.crashedThisFrame) {
      this.shake = 1;
      this.onEvent("crash");
    }
    const visual = sim.phase === "paused" ? 0 : dt;
    scene.render(sim, this.shot(visual), visual);
    this.onFrame({
      phase: sim.phase, kmh: Math.round(sim.kmh), score: sim.score, coins: sim.coinCount,
      nitro: Math.round(sim.nitro * 100) / 100, boosting: sim.boosting, crashTime: sim.crashTime,
    });
  }

  /**
   * Three camera views, blended with a slow sweep around the car while the menu is open.
   * All of them sit well back and aim further down the road than a bumper cam, so the car stays
   * small in frame and the traffic ahead is readable early.
   */
  private shot(dt: number): Shot {
    const { sim } = this;
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    this.menuBlend += ((sim.phase === "menu" ? 1 : 0) - this.menuBlend) * ease(3.2);
    this.sweep += dt * 0.17;
    this.shake *= Math.exp(-dt * 4.5);
    this.cameraX += (sim.x * 0.86 - this.cameraX) * ease(7);
    const t = this.scene.time;
    const fast = Math.min(1.1, sim.speed / 61);
    const far = this.view === "far";
    const hood = this.view === "hood";

    // Speed widens the lens; nitro adds more on top.
    const baseFov = far ? 56 : hood ? 66 : 61;
    const wide = baseFov + fast * 7 + sim.boost * 12 - sim.brake * 2;
    this.fov += (wide - this.fov) * ease(5);

    // Shake: the crash jolt always plays; speed and nitro rumble can be switched off.
    const amp = this.shake * 0.24 + (this.shakeEnabled ? sim.boost * 0.05 * (0.4 + fast) + fast * 0.006 : 0);
    const jx = (Math.sin(t * 71) + Math.sin(t * 113 + 2) * 0.5) * amp;
    const jy = (Math.sin(t * 83 + 1) + Math.sin(t * 127) * 0.5) * amp;

    // Menu: a hero sweep around the car with the street running away behind it.
    const k = this.menuBlend * this.menuBlend * (3 - 2 * this.menuBlend);
    const mix = (a: number, b: number) => a + (b - a) * k;
    const a = Math.sin(this.sweep) * 0.95;
    const menuEye: [number, number, number] = [
      sim.x + Math.sin(a) * 6.4,
      1.75 + Math.sin(this.sweep * 2) * 0.3,
      Math.cos(a) * 6.4,
    ];

    if (hood) {
      // Just above the bonnet: the car fills the bottom of the frame, the road the rest.
      return {
        eye: [
          mix(menuEye[0], sim.x + sim.yaw * 0.3 + jx * 0.35),
          mix(menuEye[1], 1.12 - sim.pitch * 0.8 + jy * 0.35),
          mix(menuEye[2], -1.05),
        ],
        target: [
          mix(sim.x, sim.x + sim.lateral * 0.12 + sim.yaw * 6 + jx * 0.5),
          mix(0.15, 0.98 - sim.pitch * 3),
          mix(0, -16),
        ],
        up: [mix(0, sim.roll * 0.6), 1, 0],
        fov: mix(this.fov, 58),
      };
    }
    const back = (far ? 11.4 : 8.3) + sim.boost * 0.9;
    const height = far ? 4.8 : 3.5;
    const aimY = far ? 0.8 : 0.95;
    const aimZ = far ? -17 : -12.5;
    return {
      eye: [mix(this.cameraX + jx, menuEye[0]), mix(height + jy, menuEye[1]), mix(back, menuEye[2])],
      target: [mix(this.cameraX + sim.lateral * 0.05 + jx * 0.5, sim.x), mix(aimY, 0.15), mix(aimZ, 0)],
      up: [mix(sim.roll * 0.35, 0), 1, 0],
      fov: mix(this.fov, 58),
    };
  }
}
