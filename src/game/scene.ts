import type * as F from "../vendor/filament/filament";
import type { Assets, Filament } from "./filament";
import { MeshBuilder, STRIDE } from "./mesh";
import * as procedural from "./procedural";
import { COIN_POOL, TRAFFIC_POOL, type GameSim } from "./sim";
import { buildPedestrianMesh, buildTreeCanopyMesh, buildTreeTrunkMesh } from "./streetMeshes";

export type Quality = "low" | "medium" | "high";
export type TimeMode = "night" | "day" | "fog";

/** Garage paints, unlocked with coins earned on the road. Linear RGB. */
export const PAINTS: ReadonlyArray<{ name: string; rgb: [number, number, number]; price: number }> = [
  { name: "Signal Yellow", rgb: [1.0, 0.5, 0.012], price: 0 },
  { name: "Cobalt", rgb: [0.02, 0.42, 0.95], price: 800 },
  { name: "Ember", rgb: [0.85, 0.05, 0.03], price: 1500 },
  { name: "Pearl", rgb: [0.78, 0.8, 0.78], price: 2600 },
];

export const PRESETS: Record<Quality, { pixelRatio: number; msaa: number; bloom: boolean; reflection: number; ripples: number; rain: number; lamps: number }> = {
  low: { pixelRatio: 0.6, msaa: 1, bloom: false, reflection: 0, ripples: 0, rain: 600, lamps: 0 },
  medium: { pixelRatio: 0.8, msaa: 1, bloom: true, reflection: 0.35, ripples: 0, rain: 1000, lamps: 2 },
  high: { pixelRatio: 1, msaa: 4, bloom: true, reflection: 0.5, ripples: 1, rain: 1500, lamps: 4 },
};

const CHUNK = 60;
const CHUNKS = 7;
const RAIN_MAX = 1500;
const LAMP: [number, number, number] = [1.0, 0.66, 0.36];
const LAYER_WORLD = 1;
const LAYER_ROAD = 2;
const LAYER_EFFECTS = 4;

/** Realistic metallic automotive paint colours for traffic, linear RGB. */
const TRAFFIC_COLOURS = [
  [0.74, 0.76, 0.78], // Alpine white / bright silver
  [0.022, 0.024, 0.028], // Obsidian black
  [0.44, 0.022, 0.020], // Soul crystal red
  [0.025, 0.11, 0.34], // Sapphire metallic blue
  [0.42, 0.44, 0.47], // Liquid silver
  [0.11, 0.12, 0.14], // Gunmetal graphite
  [0.02, 0.16, 0.11], // Emerald metallic
  [0.34, 0.26, 0.16], // Champagne bronze
];
/** Fixed liveries: 100 yellow cab, 101 metro transit bus, 103 emerald CNG auto-rickshaw. */
const COLOUR_SPECIAL: Record<number, number[]> = {
  100: [0.92, 0.50, 0.015], 101: [0.05, 0.26, 0.42], 103: [0.02, 0.34, 0.09],
};

type Mat4 = number[];
const multiply = (a: Mat4, b: Mat4): Mat4 => {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
  return o;
};
const translate = (x: number, y: number, z: number): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const rotX = (a: number): Mat4 => [1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1];
const rotY = (a: number): Mat4 => [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
const rotZ = (a: number): Mat4 => [Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const chain = (...m: Mat4[]) => m.reduce(multiply);
const HIDDEN = translate(0, -500, 0);

export interface Shot {
  eye: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  fov: number;
}

interface GpuMesh {
  vb: F.VertexBuffer;
  ib: F.IndexBuffer;
}

export class SceneRenderer {
  private engine: F.Engine;
  private scene: F.Scene;
  private view: F.View;
  private mirrorView: F.View;
  private camera: F.Camera;
  private mirrorCamera: F.Camera;
  private renderer: F.Renderer;
  private swapChain: F.SwapChain;
  private materials: Record<string, F.Material> = {};
  private mirrorTarget: { colour: F.Texture; depth: F.Texture; target: F.RenderTarget } | null = null;

  private roadMi!: F.MaterialInstance;
  private rainMi!: F.MaterialInstance;
  private rainEntities: F.Entity[] = [];
  private sprayMi!: F.MaterialInstance;
  private flameMi!: F.MaterialInstance;
  private beamMi!: F.MaterialInstance;
  private skylineEntity!: F.Entity;
  private chunks: {
    index: number;
    road: F.Entity;
    right: F.Entity[];
    left: F.Entity[];
    seeded: { mi: F.MaterialInstance; salt: number }[];
    city: F.MaterialInstance[];
    tunnelGated: F.MaterialInstance[];
  }[] = [];
  private signMis: F.MaterialInstance[] = [];
  private coinEntities: F.Entity[] = [];
  private shadowEntities: F.Entity[] = [];
  private lamps: F.Entity[] = [];
  private headlight!: F.Entity;
  private nitroLight!: F.Entity;
  private keyLight!: F.Entity;
  private flames: F.Entity[] = [];
  private beam!: F.Entity;
  private spray!: F.Entity;
  private carRoot!: F.Entity;
  private carBody!: F.Entity;
  private wheels: { entity: F.Entity; position: [number, number, number]; front: boolean }[] = [];
  private tailMi: F.MaterialInstance | null = null;
  private paintMis: F.MaterialInstance[] = [];
  private decalMi: F.MaterialInstance | null = null;
  private paintIndex = 0;
  private canopyMis: F.MaterialInstance[] = [];
  private pedMis: F.MaterialInstance[] = [];
  private glowMi!: F.MaterialInstance;
  private coinGlows: F.Entity[] = [];
  private smokeMi!: F.MaterialInstance;
  private sparksMi!: F.MaterialInstance;
  private skylineMi!: F.MaterialInstance;
  private skylineReady = false;
  private ibl!: F.IndirectLight;
  private skybox!: F.Skybox;
  /** Player-facing render switches, changed through setOptions(). */
  options = { rain: true, reflection: true, time: "night" as TimeMode };
  private vehicles: { root: F.Entity; nodes: F.Entity[]; tint: F.MaterialInstance[]; type: number; colour: number }[] = [];

  private width = 1;
  private height = 1;
  private lens = { fov: 62, aspect: 0.5 };
  private rainTravel: [number, number, number] = [0, 0, 0];
  /** Set by the frame-time governor in Game. */
  resolutionScale = 1;
  quality: Quality = "high";
  time = 0;
  ready = false;

  constructor(private fl: Filament, private canvas: HTMLCanvasElement, assets: Assets) {
    this.engine = fl.Engine.create(canvas, { backend: fl.Backend.OPENGL, powerPreference: "high-performance" } as object);
    this.scene = this.engine.createScene();
    this.swapChain = this.engine.createSwapChain();
    this.renderer = this.engine.createRenderer();
    this.renderer.setClearOptions({ clearColor: [0.004, 0.008, 0.012, 1], clear: true, discard: true });
    const em = fl.EntityManager.get();
    this.camera = this.engine.createCamera(em.create());
    this.mirrorCamera = this.engine.createCamera(em.create());
    this.camera.setExposureDirect(1);
    this.mirrorCamera.setExposureDirect(1);
    this.view = this.engine.createView();
    this.view.setScene(this.scene);
    this.view.setCamera(this.camera);
    this.view.setVisibleLayers(0xff, LAYER_WORLD | LAYER_ROAD | LAYER_EFFECTS);
    this.mirrorView = this.engine.createView();
    this.mirrorView.setScene(this.scene);
    this.mirrorView.setCamera(this.mirrorCamera);
    this.mirrorView.setVisibleLayers(0xff, LAYER_WORLD);
    this.mirrorView.setPostProcessingEnabled(false);

    for (const [name, data] of Object.entries(assets.materials)) this.materials[name] = this.engine.createMaterial(data);
    this.buildAtmosphere();
    this.buildWorld();
    this.buildEffects();
    this.loadCar(assets.car);
    this.loadTraffic(assets.traffic);
    this.setQuality("high");
  }

  // ------------------------------------------------------------------------------------ helpers ---
  private texture(p: procedural.Pixels, srgb: boolean) {
    const { fl, engine } = this;
    const levels = Math.floor(Math.log2(Math.max(p.size, p.height))) + 1;
    const t = fl.Texture.Builder()
      .width(p.size)
      .height(p.height)
      .levels(levels)
      .sampler(fl.Texture$Sampler.SAMPLER_2D)
      .usage(8 | 16 | 512)
      .format(srgb ? fl.Texture$InternalFormat.SRGB8_A8 : fl.Texture$InternalFormat.RGBA8)
      .build(engine);
    t.setImage(engine, 0, (fl as any).PixelBuffer(p.data, fl.PixelDataFormat.RGBA, fl.PixelDataType.UBYTE));
    t.generateMipmaps(engine);
    return t;
  }

  private sampler(anisotropy = 1, repeat = true) {
    const { fl } = this;
    const s = new fl.TextureSampler(fl.MinFilter.LINEAR_MIPMAP_LINEAR, fl.MagFilter.LINEAR, repeat ? fl.WrapMode.REPEAT : fl.WrapMode.CLAMP_TO_EDGE);
    if (anisotropy > 1) s.setAnisotropy(anisotropy);
    return s;
  }

  private upload(m: MeshBuilder): GpuMesh {
    const { fl, engine } = this;
    const T = fl.VertexBuffer$AttributeType;
    const A = fl.VertexAttribute;
    const vb = fl.VertexBuffer.Builder()
      .vertexCount(m.vertexCount)
      .bufferCount(1)
      .attribute(A.POSITION, 0, T.FLOAT3, 0, STRIDE)
      .attribute(A.TANGENTS, 0, T.SHORT4, 12, STRIDE)
      .normalized(A.TANGENTS)
      .attribute(A.UV0, 0, T.FLOAT2, 20, STRIDE)
      .attribute(A.UV1, 0, T.FLOAT2, 28, STRIDE)
      .build(engine);
    vb.setBufferAt(engine, 0, m.interleaved());
    const ib = fl.IndexBuffer.Builder().indexCount(m.indices.length).bufferType(fl.IndexBuffer$IndexType.USHORT).build(engine);
    ib.setBuffer(engine, new Uint16Array(m.indices));
    return { vb, ib };
  }

  private renderable(mesh: GpuMesh, mi: F.MaterialInstance, centre: number[], half: number[], options: { layer?: number; priority?: number; cull?: boolean; count?: number } = {}) {
    const { fl, engine } = this;
    const entity = fl.EntityManager.get().create();
    const b = fl.RenderableManager.Builder(1)
      .boundingBox({ center: centre, halfExtent: half } as unknown as F.Box)
      .material(0, mi)
      .culling(options.cull ?? true)
      .castShadows(false)
      .receiveShadows(false)
      .priority(options.priority ?? 4)
      .layerMask(0xff, options.layer ?? LAYER_WORLD);
    if (options.count) b.geometryOffset(0, fl.RenderableManager$PrimitiveType.TRIANGLES, mesh.vb, mesh.ib, 0, options.count);
    else b.geometry(0, fl.RenderableManager$PrimitiveType.TRIANGLES, mesh.vb, mesh.ib);
    b.build(engine, entity);
    engine.getTransformManager().create(entity);
    this.scene.addEntity(entity);
    return entity;
  }

  private place(entity: F.Entity, m: Mat4) {
    const tm = this.engine.getTransformManager();
    const i = tm.getInstance(entity);
    tm.setTransform(i, m);
    i.delete();
  }

  // --------------------------------------------------------------------------------- atmosphere ---
  private buildAtmosphere() {
    const { fl, engine, view } = this;
    const env = procedural.cityEnvironment(128);
    const cube = fl.Texture.Builder()
      .width(env.faceSize)
      .height(env.faceSize)
      .levels(env.levels.length)
      .sampler(fl.Texture$Sampler.SAMPLER_CUBEMAP)
      .format(fl.Texture$InternalFormat.R11F_G11F_B10F)
      .build(engine);
    env.levels.forEach((data, level) => cube.setImageCube(engine, level, (fl as any).PixelBuffer(data, fl.PixelDataFormat.RGB, fl.PixelDataType.FLOAT)));
    const ibl = fl.IndirectLight.Builder().reflections(cube).irradianceSh(3, env.sh).intensity(1).build(engine);
    this.ibl = ibl;
    this.scene.setIndirectLight(ibl);
    this.skybox = (fl.Skybox as unknown as { Builder(): F.Skybox$Builder }).Builder().color([0.004, 0.008, 0.013, 1]).build(engine);
    this.scene.setSkybox(this.skybox);
    view.setVignetteOptions({ enabled: true, midPoint: 0.55, roundness: 0.25, feather: 0.6, color: [0, 0.006, 0.01, 1] });
    this.applyTimeMode();
  }

  /** Night, day and fog share one scene; only fog, sky, ambient light and exposure change. */
  private applyTimeMode() {
    const { fl, engine, view } = this;
    const mode = this.options.time;
    const fog = {
      enabled: true, distance: 22, cutOffDistance: 374, maximumOpacity: 0.96, height: 0, heightFalloff: 0.045,
      color: mode === "day" ? [0.58, 0.66, 0.74] : mode === "fog" ? [0.36, 0.4, 0.4] : [0.27, 0.37, 0.4],
      density: mode === "day" ? 0.0062 : mode === "fog" ? 0.026 : 0.0092,
      inScatteringStart: 0, inScatteringSize: -1, fogColorFromIbl: false,
    } as unknown as F.View$FogOptions;
    view.setFogOptions(fog);
    this.mirrorView.setFogOptions(fog);
    this.ibl.setIntensity(mode === "day" ? 2.4 : mode === "fog" ? 1.3 : 1);
    this.skybox.setColor(mode === "day" ? [0.3, 0.38, 0.47, 1] : mode === "fog" ? [0.2, 0.22, 0.23, 1] : [0.004, 0.008, 0.013, 1]);
    // ACES filmic curve with teal shadows and orange highlights, baked into one lookup table.
    view.setColorGrading(
      fl.ColorGrading.Builder()
        .quality(fl.ColorGrading$QualityLevel.HIGH)
        .toneMapping(fl.ColorGrading$ToneMapping.ACES)
        .exposure(mode === "day" ? 0.85 : mode === "fog" ? 0.5 : 0.35)
        .whiteBalance(-0.04, 0)
        .shadowsMidtonesHighlights([0.9, 1.02, 1.1, 0], [1, 1, 1, 0], [1.06, 1, 0.92, 0], [0, 0.28, 0.5, 1])
        .contrast(1.04)
        .vibrance(1.06)
        .saturation(1.08)
        .build(engine),
    );
    if (this.skylineMi) this.skylineMi.setFloatParameter("intensity", 2.1);
    // The painted skyline is night art; in daylight and fog it would be a dark cut-out, so park it.
    if (this.skylineReady) {
      const s = mode === "night" ? 1 : 0.00001;
      this.place(this.skylineEntity, [230 * s, 0, 0, 0, 0, 150 * s, 0, 0, 0, 0, 1, 0, 0, -3, -372, 1]);
    }
  }

  // -------------------------------------------------------------------------------------- world ---
  private buildWorld() {
    const { materials } = this;
    const size = 512;
    const aniso = this.sampler(8);
    const tiled = this.sampler(4);

    const asphalt = procedural.asphalt(size);
    const road = (this.roadMi = materials.road.createInstance());
    road.setTextureParameter("asphalt", this.texture(asphalt.albedo, true), aniso);
    road.setTextureParameter("asphaltNormal", this.texture(asphalt.normal, false), aniso);
    road.setTextureParameter("puddles", this.texture(procedural.puddles(size), false), tiled);
    road.setFloat3Parameter("lampColor", LAMP);

    const g = new MeshBuilder();
    const flat = (x0: number, x1: number, y: number) =>
      g.quad([x0, y, 0], [x1, y, 0], [x1, y, -CHUNK], [x0, y, -CHUNK], [[x0, 0], [x1, 0], [x1, CHUNK], [x0, CHUNK]]);
    flat(-7.6, 7.6, 0);
    flat(-14.5, -7.6, 0.16);
    flat(7.6, 14.5, 0.16);
    g.quad([-7.6, 0, 0], [-7.6, 0, -CHUNK], [-7.6, 0.16, -CHUNK], [-7.6, 0.16, 0], [[-7.62, 0], [-7.62, CHUNK], [-7.78, CHUNK], [-7.78, 0]]);
    g.quad([7.6, 0, -CHUNK], [7.6, 0, 0], [7.6, 0.16, 0], [7.6, 0.16, -CHUNK], [[7.62, CHUNK], [7.62, 0], [7.78, 0], [7.78, CHUNK]]);
    const ground = this.upload(g);

    // Unit box: x -0.5..0.5, y 0..1, z -0.5..0.5. Road-facing side is -x.
    const box = new MeshBuilder();
    box.quad([-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0.5], [-0.5, 1, -0.5], undefined, [0, 0]);
    box.quad([-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5], undefined, [0, 1]);
    box.quad([0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5], undefined, [0, 1]);
    box.quad([-0.5, 1, 0.5], [0.5, 1, 0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5], undefined, [0, 2]);
    const blocks = this.upload(box.repeat(15));

    const sign = new MeshBuilder();
    sign.quad([-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0], [[0, 1], [1, 1], [1, 0], [0, 0]]);
    const signs = this.upload(sign.repeat(7));

    // Real 3D street trees (4 per side) and 3D articulated walking pedestrians (10 per side).
    const treeTrunks = this.upload(buildTreeTrunkMesh().repeat(4));
    const treeCanopies = this.upload(buildTreeCanopyMesh().repeat(4));
    const pedestrians = this.upload(buildPedestrianMesh().repeat(10));

    const post = new MeshBuilder();
    post.tube([[0.11, 0.16], [0.09, 1.2], [0.065, 7.2]], 8, "y", [8.5, 0, 0]);
    post.box([8.5, 0.4, 0], [0.34, 0.5, 0.34]);
    post.box([7.15, 7.22, 0], [2.8, 0.09, 0.09]);
    post.box([5.75, 7.17, 0], [1.0, 0.1, 0.32]);
    post.box([5.65, 7.1, 0], [0.74, 0.05, 0.24], [0, 1]);
    const posts = this.upload(post.repeat(2));

    const card = new MeshBuilder();
    card.quad([-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0], [[0, 1], [1, 1], [1, 0], [0, 0]]);
    const halos = this.upload(card.repeat(2));

    const cone = new MeshBuilder();
    cone.tube([[0.22, 0], [0.9, -2.3], [1.7, -4.6], [2.6, -6.95]], 28, "y");
    const shafts = this.upload(cone.repeat(2));

    const brick = procedural.brick(size);
    const brickMap = this.texture(brick.albedo, true);
    const brickNormal = this.texture(brick.normal, false);
    const bark = procedural.bark(256);
    const barkMap = this.texture(bark.albedo, true);
    const barkNormal = this.texture(bark.normal, false);
    const foliage = procedural.foliage(512);
    const foliageMap = this.texture(foliage.albedo, true);
    const foliageNormal = this.texture(foliage.normal, false);
    const foliageSampler = this.sampler(4, false);
    const metal = procedural.rustyMetal(256);
    const atlas = this.texture(procedural.neonAtlas(1024), true);

    const prop = materials.prop.createInstance();
    prop.setTextureParameter("metal", this.texture(metal.albedo, true), tiled);
    prop.setTextureParameter("metalNormal", this.texture(metal.normal, false), tiled);
    prop.setFloatParameter("spacing", 30);
    prop.setFloat3Parameter("lampColor", LAMP);
    const halo = materials.halo.createInstance();
    halo.setFloat3Parameter("offset", [5.65, 7.05, 0]);
    halo.setFloatParameter("spacing", 30);
    halo.setFloatParameter("size", 2.6);
    halo.setFloat3Parameter("color", LAMP.map((c) => c * 0.8));
    const shaft = materials.shaft.createInstance();
    shaft.setFloat3Parameter("offset", [5.65, 7.08, 0]);
    shaft.setFloatParameter("spacing", 30);
    shaft.setFloatParameter("falloff", 1.5);
    shaft.setFloat3Parameter("color", LAMP.map((c) => c * 0.05));

    const span = [0, 0, -CHUNK / 2];
    for (let c = 0; c < CHUNKS; c++) {
      const roadEntity = this.renderable(ground, road, span, [15, 1, CHUNK / 2], { layer: LAYER_ROAD, priority: 6 });
      const seeded: { mi: F.MaterialInstance; salt: number }[] = [];
      const city: F.MaterialInstance[] = [];
      const tunnelGated: F.MaterialInstance[] = [];
      const sides = [1, -1].map((side, sideIdx) => {
        const building = materials.building.createInstance();
        building.setTextureParameter("brick", brickMap, tiled);
        building.setTextureParameter("brickNormal", brickNormal, tiled);
        building.setFloat3Parameter("lampColor", LAMP);
        const neon = materials.sign.createInstance();
        neon.setTextureParameter("atlasMap", atlas, this.sampler(4, false));
        neon.setFloatParameter("side", side);
        neon.setFloatParameter("intensity", 2.1);

        const trunk = materials.tree_trunk.createInstance();
        trunk.setTextureParameter("bark", barkMap, tiled);
        trunk.setTextureParameter("barkNormal", barkNormal, tiled);
        trunk.setFloat3Parameter("lampColor", LAMP);
        trunk.setFloatParameter("tunnel", 0);

        const canopy = materials.tree_canopy.createInstance();
        canopy.setTextureParameter("foliage", foliageMap, foliageSampler);
        canopy.setTextureParameter("foliageNormal", foliageNormal, foliageSampler);
        canopy.setFloat3Parameter("lampColor", LAMP);
        canopy.setFloatParameter("tunnel", 0);
        canopy.setFloatParameter("time", 0);

        const ped = materials.pedestrian.createInstance();
        ped.setFloat3Parameter("lampColor", LAMP);
        ped.setFloatParameter("tunnel", 0);
        ped.setFloatParameter("rain", this.options.rain ? 1 : 0);
        ped.setFloatParameter("time", 0);

        const baseSalt = sideIdx * 4;
        this.signMis.push(neon);
        this.canopyMis.push(canopy);
        this.pedMis.push(ped);
        // Trunk and canopy share baseSalt + 2 so every 3D crown locks onto its exact 3D branches!
        seeded.push(
          { mi: building, salt: baseSalt },
          { mi: neon, salt: baseSalt + 1 },
          { mi: trunk, salt: baseSalt + 2 },
          { mi: canopy, salt: baseSalt + 2 },
          { mi: ped, salt: baseSalt + 3 },
        );
        city.push(building);
        tunnelGated.push(trunk, canopy, ped);
        return [
          this.renderable(blocks, building, [0, 4, -22], [52, 44, 38], { priority: 5 }),
          this.renderable(signs, neon, [11.5, 9, -CHUNK / 2], [3, 8, CHUNK / 2 + 2]),
          this.renderable(posts, prop, [7, 3.8, -CHUNK / 2], [2.5, 4, CHUNK / 2]),
          this.renderable(halos, halo, [5.6, 7, -CHUNK / 2], [3, 3, CHUNK / 2]),
          this.renderable(shafts, shaft, [5.6, 3.6, -CHUNK / 2], [3, 4, CHUNK / 2], { layer: LAYER_EFFECTS }),
          this.renderable(treeTrunks, trunk, [8.7, 3.0, -CHUNK / 2], [3.5, 3.5, CHUNK / 2 + 2], { priority: 4 }),
          this.renderable(treeCanopies, canopy, [8.7, 4.4, -CHUNK / 2], [4.0, 3.5, CHUNK / 2 + 3], { cull: false, priority: 4 }),
          this.renderable(pedestrians, ped, [11.0, 1.1, -CHUNK / 2], [3.0, 1.5, CHUNK / 2 + 2], { cull: false, priority: 4 }),
        ];
      });
      this.chunks.push({ index: -1, road: roadEntity, right: sides[0], left: sides[1], seeded, city, tunnelGated });
    }

    const far = materials.skyline.createInstance();
    far.setTextureParameter("skyline", this.texture(procedural.skyline(1024, 512), true), this.sampler(1, false));
    this.skylineMi = far;
    far.setFloatParameter("intensity", 2.1);
    this.skylineEntity = this.renderable(this.upload(new MeshBuilder().quad([-1, 0, 0], [1, 0, 0], [1, 1, 0], [-1, 1, 0], [[0, 1], [1, 1], [1, 0], [0, 0]])), far, [0, 0.5, 0], [1, 0.5, 0.1], { cull: false, priority: 7 });
    this.skylineReady = true;
    this.applyTimeMode();

    // Coins: rounded disc with a raised rim.
    const coin = new MeshBuilder();
    coin.tube([[0.02, 0.035], [0.36, 0.035], [0.4, 0.07], [0.5, 0.07], [0.53, 0.035], [0.53, -0.035], [0.5, -0.07], [0.4, -0.07], [0.36, -0.035], [0.02, -0.035]].map(([r, o]) => [r, -o] as [number, number]), 28, "z");
    const coinMesh = this.upload(coin);
    const gold = materials.solid.createInstance();
    gold.setFloat3Parameter("baseColor", [1.0, 0.62, 0.16]);
    gold.setFloatParameter("metallic", 1);
    gold.setFloatParameter("roughness", 0.24);
    gold.setFloat3Parameter("emissive", [1.9, 0.95, 0.12]);
    // A soft additive halo rides on every coin so it stays readable against lit shops and wet road.
    this.glowMi = materials.glow.createInstance();
    this.glowMi.setFloat3Parameter("color", [1.0, 0.56, 0.15]);
    this.glowMi.setFloatParameter("size", 1.2);
    this.glowMi.setFloatParameter("opacity", 0.42);
    const glowMesh = this.upload(new MeshBuilder().quad([-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]));
    for (let i = 0; i < COIN_POOL; i++) {
      this.coinEntities.push(this.renderable(coinMesh, gold, [0, 0, 0], [0.6, 0.6, 0.6]));
      this.coinGlows.push(this.renderable(glowMesh, this.glowMi, [0, 0, 0], [2, 2, 2], { cull: false, layer: LAYER_EFFECTS, priority: 2 }));
    }

    const quad = new MeshBuilder().quad([-1, 0, 1], [1, 0, 1], [1, 0, -1], [-1, 0, -1]);
    const shadowMesh = this.upload(quad);
    const shadow = materials.shadow.createInstance();
    shadow.setFloatParameter("opacity", 0.82);
    for (let i = 0; i <= TRAFFIC_POOL; i++) this.shadowEntities.push(this.renderable(shadowMesh, shadow, [0, 0, 0], [1, 0.1, 1], { layer: LAYER_EFFECTS, priority: 5 }));
  }

  // ------------------------------------------------------------------------------------ effects ---
  private buildEffects() {
    const { fl, engine, materials } = this;
    let s = 4242;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 8) / 16777216;

    const rain = new MeshBuilder();
    for (let i = 0; i < RAIN_MAX; i++) {
      const p: [number, number, number] = [rnd(), rnd(), rnd()];
      const b = rain.vertexCount;
      for (const uv of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as [number, number][]) rain.vertex(p, [0, 0, 1], [1, 0, 0], uv);
      rain.indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const rainMesh = this.upload(rain);
    this.rainMi = materials.rain.createInstance();
    this.rainMi.setFloat3Parameter("extent", [18, 13, 34]);
    for (const preset of ["low", "medium", "high"] as Quality[]) {
      this.rainEntities.push(this.renderable(rainMesh, this.rainMi, [0, 4, -10], [20, 20, 40], { cull: false, layer: LAYER_EFFECTS, count: PRESETS[preset].rain * 6 }));
    }

    const spray = new MeshBuilder();
    for (let i = 0; i < 96; i++) {
      const p: [number, number, number] = [rnd(), rnd(), rnd()];
      const b = spray.vertexCount;
      const extra: [number, number] = [i % 2 ? 1 : -1, rnd()];
      for (const uv of [[0, 0], [1, 0], [1, 1], [0, 1]] as [number, number][]) spray.vertex(p, [0, 0, 1], [1, 0, 0], uv, extra);
      spray.indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    this.sprayMi = materials.spray.createInstance();
    this.sprayMi.setFloat3Parameter("wheel", [0.82, 0.08, 1.55]);
    this.sprayMi.setFloat3Parameter("tint", [0.3, 0.35, 0.38]);
    this.spray = this.renderable(this.upload(spray), this.sprayMi, [0, 1, 6], [4, 3, 8], { cull: false, layer: LAYER_EFFECTS });

    const flame = new MeshBuilder().tube([[0.045, 0], [0.085, 0.18], [0.075, 0.5], [0.045, 0.95], [0.004, 1.45]], 14, "z");
    const flameMesh = this.upload(flame);
    this.flameMi = materials.flame.createInstance();
    for (let i = 0; i < 2; i++) this.flames.push(this.renderable(flameMesh, this.flameMi, [0, 0, 0.8], [0.4, 0.4, 1.2], { cull: false }));

    const beam = new MeshBuilder();
    for (const x of [-0.68, 0.68]) beam.tube([[0.07, -2.15], [0.55, -5.5], [1.15, -10], [1.9, -16]], 20, "z", [x, 0.56, 0]);
    this.beamMi = materials.shaft.createInstance();
    this.beamMi.setFloat3Parameter("offset", [0, 0, 0]);
    this.beamMi.setFloatParameter("spacing", 0);
    this.beamMi.setFloatParameter("falloff", 2.4);
    this.beamMi.setFloat3Parameter("color", [0.075, 0.09, 0.1]);
    this.beam = this.renderable(this.upload(beam), this.beamMi, [0, 0.6, -9], [3, 3, 9], { cull: false, layer: LAYER_EFFECTS });

    // Crash smoke and sparks share one clock; the seeds live in the vertex buffer.
    let seed = 9001;
    const srnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 8) / 16777216;
    const seeds = (count: number, uv: [number, number][]) => {
      const m = new MeshBuilder();
      for (let i = 0; i < count; i++) {
        const p: [number, number, number] = [srnd(), srnd(), srnd()];
        const b = m.vertexCount;
        for (const c of uv) m.vertex(p, [0, 0, 1], [1, 0, 0], c);
        m.indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      return m;
    };
    this.smokeMi = materials.smoke.createInstance();
    this.smokeMi.setFloat3Parameter("origin", [0, 0.8, 0]);
    this.smokeMi.setFloat3Parameter("tint", [0.36, 0.37, 0.39]);
    this.smokeMi.setFloatParameter("age", 99);
    this.smokeMi.setFloatParameter("opacity", 0);
    const smokeMesh = this.upload(seeds(44, [[0, 0], [1, 0], [1, 1], [0, 1]]));
    this.renderable(smokeMesh, this.smokeMi, [0, 2, 4], [8, 4, 10], { cull: false, layer: LAYER_EFFECTS, priority: 1 });
    this.sparksMi = materials.sparks.createInstance();
    this.sparksMi.setFloat3Parameter("origin", [0, 0.8, 0]);
    this.sparksMi.setFloatParameter("age", 99);
    this.sparksMi.setFloatParameter("opacity", 0);
    const sparkMesh = this.upload(seeds(36, [[-1, 0], [1, 0], [1, 1], [-1, 1]]));
    this.renderable(sparkMesh, this.sparksMi, [0, 2, 4], [8, 4, 10], { cull: false, layer: LAYER_EFFECTS, priority: 1 });

    const em = fl.EntityManager.get();
    this.headlight = em.create();
    fl.LightManager.Builder(fl.LightManager$Type.SPOT)
      .color([0.86, 0.93, 1]).intensity(4200).position([0, 0.7, -2]).direction([0, -0.1, -1]).falloff(70).spotLightCone(0.16, 0.42)
      .build(engine, this.headlight);
    this.scene.addEntity(this.headlight);
    // Soft key light that rides above the camera so the paint always reads.
    this.keyLight = em.create();
    fl.LightManager.Builder(fl.LightManager$Type.SPOT)
      .color([1, 0.9, 0.78]).intensity(1500).position([0, 5, 6]).direction([0, -0.62, -0.78]).falloff(13).spotLightCone(0.2, 0.44)
      .build(engine, this.keyLight);
    this.scene.addEntity(this.keyLight);
    this.nitroLight = em.create();
    fl.LightManager.Builder(fl.LightManager$Type.POINT).color([0.35, 0.55, 1]).intensity(0).position([0, 0.5, 3]).falloff(9).build(engine, this.nitroLight);
    this.scene.addEntity(this.nitroLight);
    for (let i = 0; i < 4; i++) {
      const lamp = em.create();
      fl.LightManager.Builder(fl.LightManager$Type.SPOT)
        .color(LAMP).intensity(0).position([0, 7, 0]).direction([0, -1, 0]).falloff(15).spotLightCone(0.7, 1.2)
        .build(engine, lamp);
      this.scene.addEntity(lamp);
      this.lamps.push(lamp);
    }
  }

  // ----------------------------------------------------------------------------------- vehicles ---
  private loadCar(data: Uint8Array) {
    const { engine, materials } = this;
    const loader = engine.createAssetLoader();
    const asset = loader.createAsset(data);
    asset.loadResources(() => void (this.ready = true), () => undefined, "https://offline.invalid/", 10);
    const named = (n: string) => asset.getEntitiesByName(n)[0];
    this.carRoot = asset.getRoot();
    this.carBody = named("body");
    this.scene.addEntities(asset.getEntities());

    const drops = this.texture(procedural.droplets(512), false);
    const carbon = this.texture(procedural.carbonWeave(256), false);
    const coated = (rgb: number[], metallic: number, roughness: number, weave: number, wetness: number) => {
      const mi = materials.coated.createInstance();
      mi.setFloat3Parameter("baseColor", rgb);
      mi.setFloatParameter("metallic", metallic);
      mi.setFloatParameter("roughness", roughness);
      mi.setFloatParameter("weave", weave);
      mi.setFloatParameter("wetness", wetness);
      mi.setFloat3Parameter("emissive", rgb.map((c) => c * 0.035));
      mi.setTextureParameter("droplets", drops, this.sampler(4));
      mi.setTextureParameter("carbon", carbon, this.sampler(4));
      return mi;
    };
    const overrides: Record<string, F.MaterialInstance> = {
      Paint: coated([1.0, 0.5, 0.012], 0.35, 0.36, 0, 0.75),
      PaintBlack: coated([0.012, 0.013, 0.015], 0.3, 0.34, 0, 0.75),
      Carbon: coated([0.045, 0.048, 0.054], 0.35, 0.4, 1, 0.5),
    };
    this.paintMis = [overrides.Paint];
    const rm = engine.getRenderableManager();
    for (const e of asset.getRenderableEntities()) {
      const inst = rm.getInstance(e);
      for (let p = 0; p < (rm as any).getPrimitiveCount(inst); p++) {
        const mi = rm.getMaterialInstanceAt(inst, p);
        const name = mi.getName();
        if (overrides[name]) rm.setMaterialInstanceAt(inst, p, overrides[name]);
        if (name === "TailLight") this.tailMi = mi;
        if (name === "NumberLight") this.decalMi = mi;
      }
      inst.delete();
    }
    this.applyPaint();
    const tm = engine.getTransformManager();
    for (const name of ["wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR"]) {
      const entity = named(name);
      const inst = tm.getInstance(entity);
      const m = tm.getTransform(inst) as unknown as number[];
      inst.delete();
      this.wheels.push({ entity, position: [m[12], m[13], m[14]], front: name[6] === "F" });
    }
  }

  /** The web runtime cannot enumerate glTF instances, so each pool slot loads its own copy. */
  private loadTraffic(data: Uint8Array) {
    const loader = this.engine.createAssetLoader();
    const rm = this.engine.getRenderableManager();
    for (let i = 0; i < TRAFFIC_POOL; i++) {
      const asset = loader.createAsset(data);
      asset.loadResources(() => undefined, () => undefined, "https://offline.invalid/", 10);
      const nodes = ["saloon", "taxi", "van", "bus", "truck", "rickshaw"].map((n) => asset.getEntitiesByName(n)[0]);
      const tint: F.MaterialInstance[] = [];
      for (const n of nodes) {
        const inst = rm.getInstance(n);
        const count = (rm as any).getPrimitiveCount(inst);
        for (let p = 0; p < count; p++) {
          const mi = rm.getMaterialInstanceAt(inst, p);
          if (mi.getName() === "TrafficPaint") tint.push(mi);
        }
        inst.delete();
      }
      const root = asset.getRoot();
      this.place(root, HIDDEN);
      this.vehicles.push({ root, nodes, tint, type: -1, colour: -1 });
    }
  }

  // ------------------------------------------------------------------------------------- quality ---
  setQuality(q: Quality) {
    const { fl, view } = this;
    const p = PRESETS[q];
    this.quality = q;
    view.setBloomOptions({ enabled: p.bloom, strength: 0.13, resolution: 384, levels: 6, threshold: true, highlight: 24 });
    view.setAntiAliasing(fl.View$AntiAliasing.FXAA);
    view.setMultiSampleAntiAliasingOptions({ enabled: p.msaa > 1, sampleCount: p.msaa, customResolve: false });
    this.roadMi.setFloatParameter("ripples", p.ripples);
    this.syncRain();
    this.resize(true);
  }

  private syncRain() {
    (["low", "medium", "high"] as Quality[]).forEach((name, i) => {
      if (name === this.quality && this.options.rain) this.scene.addEntity(this.rainEntities[i]);
      else this.scene.remove(this.rainEntities[i]);
    });
    const r = this.options.rain ? 1 : 0;
    this.pedMis.forEach((mi) => mi.setFloatParameter("rain", r));
  }

  /** Switches that sit on top of the quality preset. */
  setOptions(patch: Partial<{ rain: boolean; reflection: boolean; time: TimeMode }>) {
    const before = { ...this.options };
    Object.assign(this.options, patch);
    if (patch.time !== undefined && patch.time !== before.time) this.applyTimeMode();
    if (patch.reflection !== undefined && patch.reflection !== before.reflection) this.resize(true);
    if (patch.rain !== undefined && patch.rain !== before.rain) this.syncRain();
  }

  setPaint(index: number) {
    this.paintIndex = index;
    this.applyPaint();
  }

  private applyPaint() {
    const paint = PAINTS[this.paintIndex] ?? PAINTS[0];
    for (const mi of this.paintMis) {
      mi.setFloat3Parameter("baseColor", paint.rgb);
      mi.setFloat3Parameter("emissive", paint.rgb.map((c) => c * 0.035));
    }
    if (this.decalMi) {
      this.decalMi.setFloat4Parameter("baseColorFactor", [paint.rgb[0], paint.rgb[1], paint.rgb[2], 1]);
      this.decalMi.setFloat3Parameter("emissiveFactor", paint.rgb.map((c) => c * 1.5));
    }
  }

  resize(force = false) {
    const p = PRESETS[this.quality];
    // High renders at up to 2x, Medium and Low at the same fractions the Android presets use.
    const ratio = Math.min(window.devicePixelRatio || 1, 2) * p.pixelRatio * this.resolutionScale;
    const w = Math.max(2, Math.round(this.canvas.clientWidth * ratio));
    const h = Math.max(2, Math.round(this.canvas.clientHeight * ratio));
    if (!force && w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.view.setViewport([0, 0, w, h]);
    this.lens.aspect = w / h;
    this.buildMirror(this.options.reflection ? p.reflection : 0);
  }

  private buildMirror(scale: number) {
    const { fl, engine } = this;
    const old = this.mirrorTarget;
    const active = scale > 0;
    const w = active ? Math.max(2, Math.round(this.width * scale)) : 2;
    const h = active ? Math.max(2, Math.round(this.height * scale)) : 2;
    const make = (format: F.Texture$InternalFormat, usage: number) => fl.Texture.Builder().width(w).height(h).levels(1).usage(usage).format(format).build(engine);
    const colour = make(fl.Texture$InternalFormat.R11F_G11F_B10F, 1 | 16);
    const depth = make(fl.Texture$InternalFormat.DEPTH24, 2);
    const target = fl.RenderTarget.Builder().texture(fl.RenderTarget$AttachmentPoint.COLOR, colour).texture(fl.RenderTarget$AttachmentPoint.DEPTH, depth).build(engine);
    this.mirrorTarget = { colour, depth, target };
    this.mirrorView.setRenderTarget(target);
    this.mirrorView.setViewport([0, 0, w, h]);
    this.roadMi.setTextureParameter("reflection", colour, new fl.TextureSampler(fl.MinFilter.LINEAR, fl.MagFilter.LINEAR, fl.WrapMode.CLAMP_TO_EDGE));
    this.roadMi.setFloatParameter("planar", active ? 1 : 0);
    if (old) {
      const e = engine as any;
      e.destroyRenderTarget(old.target);
      e.destroyTexture(old.colour);
      e.destroyTexture(old.depth);
    }
  }

  // --------------------------------------------------------------------------------------- frame ---
  private applyCamera(shot: Shot) {
    const { fl } = this;
    const { eye, target, up } = shot;
    this.camera.setProjectionFov(shot.fov, this.lens.aspect, 0.1, 900, fl.Camera$Fov.VERTICAL);
    this.camera.lookAt(eye, target, up);
    // Mirror about y = 0 with a rigid camera; the road shader undoes the horizontal flip.
    this.mirrorCamera.setProjectionFov(shot.fov, this.lens.aspect, 0.1, 900, fl.Camera$Fov.VERTICAL);
    this.mirrorCamera.lookAt([eye[0], -eye[1], eye[2]], [target[0], -target[1], target[2]], [up[0], -up[1], up[2]]);
  }

  render(sim: GameSim, shot: Shot, dt: number) {
    const { engine } = this;
    this.time += dt;
    const t = this.time;
    this.applyCamera(shot);

    // Road chunks: slot k owns world chunks k, k + 7, k + 14 ... and gets a new seed when it wraps.
    const first = Math.floor((sim.distance - 16) / CHUNK);
    for (let k = 0; k < CHUNKS; k++) {
      const index = first + ((((k - first) % CHUNKS) + CHUNKS) % CHUNKS);
      const chunk = this.chunks[k];
      if (chunk.index !== index) {
        chunk.index = index;
        chunk.seeded.forEach(({ mi, salt }) => mi.setFloatParameter("seed", (((index * 8 + salt) % 997) + 997) % 997));
        // Flyovers and tunnels alternate with open street, so no two stretches read the same.
        const period = ((index % 9) + 9) % 9;
        const tunnel = period === 4 ? 1 : 0;
        const flyover = !tunnel && ((index % 5) + 5) % 5 === 2 ? 1 : 0;
        for (const mi of chunk.city) {
          mi.setFloatParameter("flyover", flyover);
          mi.setFloatParameter("tunnel", tunnel);
        }
        for (const mi of chunk.tunnelGated) mi.setFloatParameter("tunnel", tunnel);
      }
      const z = sim.distance - index * CHUNK;
      const right = translate(0, 0, z);
      const left = multiply(translate(0, 0, z - CHUNK), rotY(Math.PI));
      this.place(chunk.road, right);
      chunk.right.forEach((e) => this.place(e, right));
      chunk.left.forEach((e) => this.place(e, left));
    }
    this.roadMi.setFloatParameter("time", t % 600);
    this.signMis.forEach((mi) => mi.setFloatParameter("time", t % 600));
    this.canopyMis.forEach((mi) => mi.setFloatParameter("time", t % 600));
    this.pedMis.forEach((mi) => mi.setFloatParameter("time", t % 600));

    this.poseCar(sim, t);
    this.poseTraffic(sim);

    sim.coins.forEach((c, i) => {
      const e = this.coinEntities[i];
      const g = this.coinGlows[i];
      if (!c.active) {
        this.place(e, HIDDEN);
        this.place(g, HIDDEN);
        return;
      }
      const z = -(c.distance - sim.distance);
      const bob = 1.0 + Math.sin(t * 3 + i) * 0.07;
      // Face the camera, then spin around the vertical axis with a slight tilt: the thick rim and
      // the halo keep it reading as a coin even while it is edge-on.
      // Sways more than it spins: the coin shows its face most of the time, and its thick rim
      // and halo carry the rest.
      const spin = chain(translate(c.x, bob, z), rotY(Math.sin(t * 3.6 + i * 0.45) * 1.05), rotX(0.24));
      this.place(e, multiply(spin, [1.15, 0, 0, 0, 0, 1.15, 0, 0, 0, 0, 1.6, 0, 0, 0, 0, 1]));
      this.place(g, translate(c.x, bob, z));
    });

    // Crash smoke and sparks.
    const age = sim.phase === "crashed" ? sim.crashTime : 99;
    this.smokeMi.setFloatParameter("age", age);
    this.smokeMi.setFloatParameter("opacity", sim.phase === "crashed" ? 0.62 : 0);
    this.smokeMi.setFloat3Parameter("origin", [sim.x, 0.7, 1.4]);
    this.sparksMi.setFloatParameter("age", age);
    this.sparksMi.setFloatParameter("opacity", sim.phase === "crashed" ? 1 : 0);
    this.sparksMi.setFloat3Parameter("origin", [sim.x, 0.9, 1.0]);

    // Rain falls at 11 m/s and rushes the camera at road speed.
    const v: [number, number, number] = [0.7, -11, sim.speed * 0.85];
    for (let a = 0; a < 3; a++) this.rainTravel[a] = (this.rainTravel[a] + v[a] * dt) % [18, 13, 34][a];
    this.rainMi.setFloat3Parameter("travel", this.rainTravel);
    this.rainMi.setFloat3Parameter("velocity", v);
    this.rainMi.setFloat3Parameter("centre", [shot.eye[0], shot.eye[1] + 0.5, shot.eye[2] - 13]);
    this.rainMi.setFloatParameter("opacity", 0.5);

    // Real lights hop between the nearest lamp posts and fade at the hand-over.
    const lm = engine.getLightManager();
    const lampCount = PRESETS[this.quality].lamps;
    const phase = sim.distance - 15;
    const nearest = Math.round(phase / 30);
    this.lamps.forEach((lamp, i) => {
      const inst = lm.getInstance(lamp);
      const post = nearest + (i >= 2 ? (phase / 30 > nearest ? 1 : -1) : 0);
      const z = phase - post * 30;
      const fade = Math.max(0, 1 - Math.abs(z) / 30);
      lm.setPosition(inst, [i % 2 ? 5.65 : -5.65, 7, z]);
      lm.setIntensity(inst, i < lampCount ? 1300 * fade * fade * (3 - 2 * fade) : 0);
      inst.delete();
    });

    if (this.renderer.beginFrame(this.swapChain)) {
      if (PRESETS[this.quality].reflection > 0 && this.options.reflection) this.renderer.renderView(this.mirrorView);
      this.renderer.renderView(this.view);
      this.renderer.endFrame();
    }
    engine.execute();
  }

  private poseCar(sim: GameSim, t: number) {
    const { engine, fl } = this;
    const ground = multiply(translate(sim.x, 0, 0), rotY(-sim.yaw));
    const root = multiply(ground, rotY(Math.PI));
    this.place(this.carRoot, root);
    const rumble = Math.sin(t * 47) * 0.0016 * Math.min(1, sim.speed / 40) + Math.sin(t * 5.3) * 0.003;
    const lean = chain(translate(0, rumble, 0), rotX(sim.pitch), rotZ(-sim.roll));
    this.place(this.carBody, lean);
    for (const w of this.wheels) {
      this.place(w.entity, chain(translate(...w.position), rotY(w.front ? -sim.steer * 0.36 : 0), rotX(sim.wheelAngle)));
    }
    if (this.tailMi) {
      const k = 1 + sim.brake * 3.6;
      this.tailMi.setColor3Parameter("emissiveFactor", fl.RgbType.LINEAR, [0.5 * k, 0.006 * k, 0.004 * k]);
    }

    const body = multiply(ground, chain(rotX(-sim.pitch), rotZ(sim.roll)));
    const power = sim.boost * (1 + Math.sin(t * 40) * 0.06);
    this.flameMi.setFloatParameter("power", power);
    this.flameMi.setFloatParameter("time", t % 600);
    this.flames.forEach((e, i) => this.place(e, sim.boost > 0.02 ? multiply(body, translate(i ? 0.2 : -0.2, 0.52, 2.3)) : HIDDEN));
    this.beamMi.setFloat3Parameter("color", this.options.time === "day" ? [0.028, 0.032, 0.036] : [0.09, 0.105, 0.12]);
    this.place(this.beam, body);

    this.sprayMi.setFloatParameter("time", t % 600);
    this.sprayMi.setFloatParameter("speed", sim.speed);
    this.sprayMi.setFloatParameter("strength", Math.min(1, Math.max(0, (sim.speed - 8) / 34)) * 0.62);
    this.place(this.spray, ground);
    this.place(this.shadowEntities[TRAFFIC_POOL], multiply(ground, [1.28, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2.75, 0, 0, 0.012, 0, 1]));

    const lm = engine.getLightManager();
    const head = lm.getInstance(this.headlight);
    const sx = Math.sin(sim.yaw);
    lm.setPosition(head, [sim.x + sx * 2, 0.75, -2.1]);
    lm.setDirection(head, [sx, -0.09 - sim.pitch, -Math.cos(sim.yaw)]);
    head.delete();
    const key = lm.getInstance(this.keyLight);
    lm.setPosition(key, [sim.x, 5, 5.6]);
    key.delete();
    const nitro = lm.getInstance(this.nitroLight);
    lm.setPosition(nitro, [sim.x, 0.6, 3.1]);
    lm.setIntensity(nitro, sim.boost * (170 + Math.sin(t * 60) * 35));
    nitro.delete();
  }

  private poseTraffic(sim: GameSim) {
    sim.traffic.forEach((v, i) => {
      const slot = this.vehicles[i];
      const shadow = this.shadowEntities[i];
      if (!v.active || sim.phase === "menu") {
        this.place(slot.root, HIDDEN);
        this.place(shadow, HIDDEN);
        return;
      }
      if (slot.type !== v.type) {
        slot.type = v.type;
        slot.nodes.forEach((n, k) => (k === v.type ? this.scene.addEntity(n) : this.scene.remove(n)));
      }
      const colour = v.type === 1 ? 100 : v.type === 3 ? 101 : v.type === 5 ? 103 : v.colour;
      if (slot.colour !== colour) {
        slot.colour = colour;
        const c = COLOUR_SPECIAL[colour] ?? TRAFFIC_COLOURS[colour];
        slot.tint.forEach((mi) => mi.setFloat4Parameter("baseColorFactor", [c[0], c[1], c[2], 1]));
      }
      const m = multiply(translate(v.x, 0, -(v.distance - sim.distance)), rotY(Math.PI - v.yaw));
      this.place(slot.root, m);
      const half = [[1.2, 2.8], [1.2, 2.85], [1.3, 3.2], [1.5, 5.1], [1.55, 5.0], [0.95, 1.8]][v.type];
      this.place(shadow, multiply(m, [half[0], 0, 0, 0, 0, 1, 0, 0, 0, 0, half[1], 0, 0, 0.012, 0, 1]));
    });
  }
}
