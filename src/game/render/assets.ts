import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TILE_FILES } from '../data';

export const BASE = 'crusader/';

export interface ModelEntry {
  geo: THREE.BufferGeometry;
  mats: THREE.Material[];
  lod1?: THREE.BufferGeometry;
  h: number;
  fp: [number, number];
  radius: number;
  fallback?: boolean;
}
interface MatSpec {
  name: string;
  roughness: number;
  col?: string;
  nrm?: string;
  span?: number;
  emissive?: number[];
  emissiveStrength?: number;
}

export const UNIT_BODIES = [
  'peasant', 'spearman', 'archer', 'swordsman', 'pikeman', 'maceman', 'lord',
  'engineer', 'ladderman', 'arabian_swordsman', 'crossbowman', 'slinger',
  'assassin', 'slave', 'fire_thrower', 'tunneler',
];

const METAL_RE = /iron|steel|metal|blade|sword|chain|brass|gold|bell|scale|anvil|hinge|portcullis|pot|cauldron|oil/i;
const FOLIAGE_RE = /leaf|leaves|frond|bush|hedge|foliage|canopy|crown|grass|hops|vine|bloom|flower/i;
const ROOF_WARM_RE = /castle|stone|plaster|thatch|wheat|keep|deck/i;

const _v3 = new THREE.Vector3();
const _v2 = new THREE.Vector2();
const _nMat = new THREE.Matrix3();

async function fetchGunzip(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const raw = await res.arrayBuffer();
  const u8 = new Uint8Array(raw);
  // If CDN/proxy already transparently gunzipped it (not gzip magic 1f 8b), return directly
  if (u8.length >= 2 && !(u8[0] === 0x1f && u8[1] === 0x8b)) return raw;
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([raw]).stream().pipeThrough(ds);
  return new Response(stream).arrayBuffer();
}

export class AssetLib {
  models = new Map<string, ModelEntry>();
  materials = new Map<string, THREE.Material>();
  unitGeo = new Map<string, THREE.BufferGeometry>();
  terrainTex: THREE.Texture[] = [];
  terrainNrm: Record<'sand' | 'grass' | 'rock' | 'cliff', THREE.Texture> = {} as any;
  waterCol!: THREE.Texture;
  waterNrm!: THREE.Texture;
  horse!: THREE.BufferGeometry;
  warhorse!: THREE.BufferGeometry;
  failed: string[] = [];
  usingFallback = false;
  info: Record<string, any> = {};
  anisotropy = 4;

  static async load(onProgress: (p: number, label: string) => void, anisotropy: number): Promise<AssetLib> {
    const lib = new AssetLib();
    lib.anisotropy = anisotropy;
    const tl = new THREE.TextureLoader();
    const gl = new GLTFLoader();
    await MeshoptDecoder.ready;
    gl.setMeshoptDecoder(MeshoptDecoder);

    onProgress(0.08, 'دریافت بسته‌های فشرده سه‌بعدی...');
    let specs: Record<string, MatSpec> = {};
    let modelsPak: ArrayBuffer | null = null;
    let unitsPak: ArrayBuffer | null = null;

    try {
      const [mInfo, mSpecs, mPak, uPak] = await Promise.all([
        fetch(BASE + 'models/models.json').then((r) => r.json()),
        fetch(BASE + 'models/materials.json').then((r) => r.json()),
        fetchGunzip(BASE + 'models/models.pak.gz'),
        fetchGunzip(BASE + 'models/units.pak.gz'),
      ]);
      lib.info = mInfo;
      specs = mSpecs;
      modelsPak = mPak;
      unitsPak = uPak;
    } catch {
      lib.usingFallback = true;
    }

    onProgress(0.28, 'بارگذاری بافت‌های PBR و زمین...');
    const coreTexPromises: Promise<void>[] = [];
    const texCache = new Map<string, THREE.Texture>();
    const loadTex = (path: string, srgb: boolean, span: number, awaitLoad = false) => {
      const cKey = `${path}|${srgb ? 1 : 0}|${span}`;
      const hit = texCache.get(cKey);
      if (hit) return hit;
      let resolveFn: (() => void) | null = null;
      if (awaitLoad) {
        coreTexPromises.push(new Promise<void>((res) => { resolveFn = res; }));
      }
      const t = tl.load(
        BASE + path,
        () => resolveFn?.(),
        undefined,
        () => resolveFn?.(),
      );
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(1 / span, 1 / span);
      t.anisotropy = anisotropy;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texCache.set(cKey, t);
      return t;
    };

    // Build all 106 Fiefdom baked PBR materials (sharing deduplicated WebP GPU textures!)
    for (const [key, spec] of Object.entries(specs)) {
      const isMetal = METAL_RE.test(spec.name);
      const isFoliage = FOLIAGE_RE.test(spec.name);
      const rough = isMetal
        ? Math.min(0.48, spec.roughness ?? 0.45)
        : Math.max(0.55, Math.min(0.98, spec.roughness ?? 0.86));
      const m = new THREE.MeshStandardMaterial({
        roughness: rough,
        metalness: isMetal ? 0.58 : 0.0,
        side: THREE.DoubleSide,
      });
      if (spec.emissive) {
        m.color.setRGB(0.15, 0.05, 0.0);
        m.emissive.setRGB(spec.emissive[0], spec.emissive[1], spec.emissive[2]);
        m.emissiveIntensity = Math.min(2.8, Math.max(1.1, (spec.emissiveStrength ?? 2.2) / 2.2));
        m.roughness = 0.6;
      } else if (spec.col && spec.nrm) {
        const sp = spec.span ?? 4;
        m.map = loadTex(spec.col, true, sp, false);
        m.normalMap = loadTex(spec.nrm, false, sp, false);
        const ns = isFoliage ? 0.65 : ROOF_WARM_RE.test(spec.name) ? 1.15 : 0.95;
        m.normalScale.set(ns, ns);
        if (isFoliage) m.color.setRGB(1.04, 1.07, 0.96);
      }
      m.name = spec.name;
      lib.materials.set(key, m);
    }

    // Terrain colour + normal + oasis water maps (awaited before first frame)
    lib.terrainTex = TILE_FILES.map((f) => loadTex(`textures/terrain/${f}.webp`, true, 1, true));
    lib.terrainNrm = {
      sand: loadTex('textures/terrain/sand_nrm.webp', false, 1, true),
      grass: loadTex('textures/terrain/grass_nrm.webp', false, 1, true),
      rock: loadTex('textures/terrain/rock_nrm.webp', false, 1, true),
      cliff: loadTex('textures/terrain/cliff_nrm.webp', false, 1, true),
    };
    lib.waterCol = loadTex('textures/terrain/water.webp', true, 1, true);
    lib.waterNrm = loadTex('textures/terrain/water_nrm.webp', false, 1, true);

    // Unpack solid models.pak.gz (109 meshopt+quantized GLBs from ONE HTTP download!)
    if (modelsPak) {
      const dv = new DataView(modelsPak);
      const td = new TextDecoder();
      const count = dv.getUint32(4, true);
      let off = 8;
      const items: { cat: string; name: string; ab: ArrayBuffer }[] = [];
      for (let i = 0; i < count; i++) {
        const nl = dv.getUint16(off, true); off += 2;
        const key = td.decode(new Uint8Array(modelsPak, off, nl)); off += nl;
        const bl = dv.getUint32(off, true); off += 4;
        const slash = key.indexOf('/');
        items.push({
          cat: slash > 0 ? key.slice(0, slash) : 'buildings',
          name: slash > 0 ? key.slice(slash + 1) : key,
          ab: modelsPak.slice(off, off + bl),
        });
        off += bl;
      }

      let done = 0;
      const batchSize = 8;
      for (let i = 0; i < items.length; i += batchSize) {
        const slice = items.slice(i, i + batchSize);
        await Promise.all(slice.map(async (it) => {
          try {
            const g = await gl.parseAsync(it.ab, '');
            const e = lib.adopt(g.scene, it.cat === 'siege');
            if (e) {
              const meta = lib.info[it.name] || {};
              e.fp = meta.footprint || [1, 1];
              lib.models.set(it.name, e);
            } else lib.failed.push(it.name);
          } catch {
            lib.failed.push(it.name);
          }
          done++;
        }));
        onProgress(0.3 + (done / items.length) * 0.56, 'رمزگشایی مدل‌های سه‌بعدی قلعه...');
      }
    }

    // Unpack solid quantized units.pak.gz (16 rest-pose unit meshes from ONE 66 KB file!)
    onProgress(0.9, 'آماده‌سازی پادشاه و شهروندان...');
    if (unitsPak) {
      try {
        unpackUnits(unitsPak, lib.unitGeo);
      } catch {
        lib.failed.push('units.pak');
      }
    }

    await Promise.all(coreTexPromises);
    if (lib.failed.length > 0) lib.usingFallback = true;
    lib.horse = buildHorse(false);
    lib.warhorse = buildHorse(true);
    if (lib.unitGeo.size === 0) lib.unitGeo.set('peasant', buildFallbackBody());
    onProgress(1, 'سرزمین آماده است');
    return lib;
  }

  /**
   * Adopt a glTF scene into ONE grouped BufferGeometry per unique PBR material.
   * Correctly un-normalizes KHR_mesh_quantization Int16/Int8 attributes BEFORE applying matrixWorld.
   */
  adopt(scene: THREE.Object3D, keepMats = false): ModelEntry | null {
    const buckets = new Map<string, { mat: THREE.Material; geoms: THREE.BufferGeometry[] }>();
    let siegeIdx = 0;
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = normalizeGeo(mesh.geometry, mesh.matrixWorld);
      if (g.getAttribute('uv') && g.getAttribute('normal') && !keepMats) {
        try { g.computeTangents(); } catch { /* ignore */ }
      }
      const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
      if (keepMats) {
        const key = src.name || `s_${siegeIdx++}`;
        let bk = buckets.get(key);
        if (!bk) {
          const m = (src as THREE.MeshStandardMaterial).clone();
          const isIron = /iron|metal/i.test(key);
          m.roughness = isIron ? 0.45 : 0.82;
          m.metalness = isIron ? 0.62 : 0.04;
          if (m.color && !isIron) m.color.multiplyScalar(1.38);
          bk = { mat: m, geoms: [] };
          buckets.set(key, bk);
        }
        bk.geoms.push(g);
      } else {
        const key = (src?.name || '').replace(/\.\d+$/, '');
        const resolved = this.materials.get(key) ?? FALLBACK_MAT;
        const bKey = this.materials.has(key) ? key : '__fallback';
        let bk = buckets.get(bKey);
        if (!bk) { bk = { mat: resolved, geoms: [] }; buckets.set(bKey, bk); }
        bk.geoms.push(g);
      }
    });
    if (!buckets.size) return null;

    const mergedPerMat: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    let allHaveTangent = true;
    for (const bk of buckets.values()) {
      for (const g of bk.geoms) if (!g.getAttribute('tangent')) allHaveTangent = false;
    }
    for (const bk of buckets.values()) {
      for (const g of bk.geoms) if (!allHaveTangent && g.getAttribute('tangent')) g.deleteAttribute('tangent');
      const one = bk.geoms.length === 1 ? bk.geoms[0] : mergeGeometries(bk.geoms, false);
      if (!one) continue;
      mergedPerMat.push(one);
      mats.push(bk.mat);
    }
    if (!mergedPerMat.length) return null;
    const geo = mergedPerMat.length === 1 ? mergedPerMat[0] : mergeGeometries(mergedPerMat, true);
    if (!geo) return null;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const bb = geo.boundingBox!;
    return { geo, mats, h: bb.max.y, fp: [1, 1], radius: geo.boundingSphere!.radius };
  }

  fallbackModel(_name: string, fp: [number, number], h = 1.3): ModelEntry {
    const g = new THREE.BoxGeometry(fp[0] * 0.9, h, fp[1] * 0.9);
    g.translate(fp[0] / 2, h / 2, -fp[1] / 2);
    g.computeBoundingSphere();
    return { geo: g, mats: [FALLBACK_MAT], h, fp, radius: g.boundingSphere!.radius, fallback: true };
  }

  get(name: string, fp?: [number, number]): ModelEntry {
    let e = this.models.get(name);
    if (!e) {
      e = this.fallbackModel(name, fp || (this.info[name]?.footprint as [number, number]) || [1, 1]);
      this.models.set(name, e);
    }
    return e;
  }
}

/**
 * Un-normalize quantized attributes (Int16/Int8/Uint16) via fromBufferAttribute BEFORE
 * transforming into world space — guarantees 0.1 mm accuracy with KHR_mesh_quantization.
 */
function normalizeGeo(src: THREE.BufferGeometry, worldMat: THREE.Matrix4): THREE.BufferGeometry {
  const pos = src.getAttribute('position'), n = pos.count, g = new THREE.BufferGeometry();
  const p = new Float32Array(n * 3), nr = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const sn = src.getAttribute('normal'), su = src.getAttribute('uv');
  _nMat.getNormalMatrix(worldMat);

  for (let i = 0; i < n; i++) {
    _v3.fromBufferAttribute(pos, i).applyMatrix4(worldMat);
    p[i * 3] = _v3.x; p[i * 3 + 1] = _v3.y; p[i * 3 + 2] = _v3.z;
    if (sn) {
      _v3.fromBufferAttribute(sn, i).applyMatrix3(_nMat).normalize();
      nr[i * 3] = _v3.x; nr[i * 3 + 1] = _v3.y; nr[i * 3 + 2] = _v3.z;
    } else nr[i * 3 + 1] = 1;
    if (su) {
      _v2.fromBufferAttribute(su as THREE.BufferAttribute, i);
      uv[i * 2] = _v2.x; uv[i * 2 + 1] = _v2.y;
    }
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const ic = src.index ? src.index.count : n;
  const idx = n < 65535 ? new Uint16Array(ic) : new Uint32Array(ic);
  for (let i = 0; i < ic; i++) idx[i] = src.index ? src.index.getX(i) : i;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  if (!sn) g.computeVertexNormals();
  return g;
}

const FALLBACK_MAT = new THREE.MeshStandardMaterial({ color: 0xc2a06f, roughness: 0.9 });

// ───────────── quantized planar SoA unit archive decoder (LCUN) ─────────────
export const PART = { torso: 0, armR: 1, armL: 2, legR: 3, legL: 4, horseA: 5, horseB: 6 };
const SHOULDER = 0.415, HIP = 0.285;
const KNOWN_BONES = new Set([0, 2, 4, 5, 8, 9, 10, 32, 33, 34, 55, 56, 57, 58, 60, 61, 62, 63]);

function unpackUnits(ab: ArrayBuffer, out: Map<string, THREE.BufferGeometry>) {
  const dv = new DataView(ab);
  const u8 = new Uint8Array(ab);
  const i8 = new Int8Array(ab);
  const td = new TextDecoder();
  if (td.decode(u8.subarray(0, 4)) !== 'LCUN') throw new Error('Invalid units.pak header');
  const count = dv.getUint32(4, true);
  let off = 8;
  const kCol = new THREE.Color();

  for (let u = 0; u < count; u++) {
    const nl = dv.getUint16(off, true); off += 2;
    const name = td.decode(u8.subarray(off, off + nl)); off += nl;
    const V = dv.getUint32(off, true); off += 4;
    const I = dv.getUint32(off, true); off += 4;
    const minX = dv.getFloat32(off, true), minY = dv.getFloat32(off + 4, true), minZ = dv.getFloat32(off + 8, true);
    const spX = dv.getFloat32(off + 12, true), spY = dv.getFloat32(off + 16, true), spZ = dv.getFloat32(off + 20, true);
    off += 24;

    const pxHi = off; off += V; const pxLo = off; off += V;
    const pyHi = off; off += V; const pyLo = off; off += V;
    const pzHi = off; off += V; const pzLo = off; off += V;
    const nxOff = off; off += V; const nyOff = off; off += V; const nzOff = off; off += V;
    const rOff = off; off += V; const gOff = off; off += V; const bOff = off; off += V;
    const bnOff = off; off += V;
    const iHi = off; off += I; const iLo = off; off += I;

    const pos = new Float32Array(V * 3);
    const nrm = new Float32Array(V * 3);
    const col = new Float32Array(V * 3);
    const part = new Float32Array(V);
    const piv = new Float32Array(V * 3);

    let qx = 0, qy = 0, qz = 0;
    for (let v = 0; v < V; v++) {
      qx = (qx + ((u8[pxHi + v] << 8) | u8[pxLo + v])) & 0xffff;
      qy = (qy + ((u8[pyHi + v] << 8) | u8[pyLo + v])) & 0xffff;
      qz = (qz + ((u8[pzHi + v] << 8) | u8[pzLo + v])) & 0xffff;
      const x = minX + (qx / 65535) * spX;
      const y = minY + (qy / 65535) * spY;
      const z = minZ + (qz / 65535) * spZ;
      pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;

      const nx = i8[nxOff + v] / 127, ny = i8[nyOff + v] / 127, nz = i8[nzOff + v] / 127;
      const nl2 = Math.hypot(nx, ny, nz) || 1;
      nrm[v * 3] = nx / nl2; nrm[v * 3 + 1] = ny / nl2; nrm[v * 3 + 2] = nz / nl2;

      kCol.setRGB(u8[rOff + v] / 255, u8[gOff + v] / 255, u8[bOff + v] / 255, THREE.SRGBColorSpace);
      col[v * 3] = kCol.r; col[v * 3 + 1] = kCol.g; col[v * 3 + 2] = kCol.b;

      const b = u8[bnOff + v];
      let p = 0;
      if ((b >= 8 && b <= 10) || (!KNOWN_BONES.has(b) && y > 0.3 && Math.abs(x) > 0.055 && b !== 5)) p = x > 0 ? 1 : 2;
      else if (b >= 32 && b <= 34) p = 2;
      else if (b >= 55 && b <= 58) p = 3;
      else if (b >= 60 && b <= 63) p = 4;
      else if (!KNOWN_BONES.has(b) && y < 0.285 && y > 0.0) p = x >= 0 ? 3 : 4;
      part[v] = p;
      if (p === 1 || p === 2) { piv[v * 3] = p === 1 ? 0.045 : -0.045; piv[v * 3 + 1] = SHOULDER; piv[v * 3 + 2] = -0.012; }
      else if (p === 3 || p === 4) { piv[v * 3] = p === 3 ? 0.03 : -0.03; piv[v * 3 + 1] = HIP; }
    }

    const idx = new Uint16Array(I);
    let curI = 0;
    for (let i = 0; i < I; i++) {
      curI = (curI + ((u8[iHi + i] << 8) | u8[iLo + i])) & 0xffff;
      idx[i] = curI;
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    g.setAttribute('aPivot', new THREE.BufferAttribute(piv, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.boundingSphere!.radius = 0.9;
    out.set(name, g);
  }
}

function tagGeo(g: THREE.BufferGeometry, color: number, part: number, pivot: [number, number, number]) {
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const col = new THREE.Color(color).convertSRGBToLinear();
  const c = new Float32Array(n * 3), pa = new Float32Array(n).fill(part), pv = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    pv.set(pivot, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('aPart', new THREE.BufferAttribute(pa, 1));
  g.setAttribute('aPivot', new THREE.BufferAttribute(pv, 3));
  return g;
}

/** Sculpted original horse (desert stallion or armored knight charger). */
function buildHorse(armored: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const coat = armored ? 0x4b3526 : 0x7c4e29;
  const mane = armored ? 0x1d140e : 0x2b1b10;
  const cloth = armored ? 0xd9d2c5 : 0xc29e65;
  const steel = 0x8b95a1;

  const body = new THREE.CapsuleGeometry(0.105, 0.38, 5, 10);
  body.rotateX(Math.PI / 2); body.translate(0, 0.33, 0);
  parts.push(tagGeo(body, coat, 0, [0, 0, 0]));

  const chest = new THREE.SphereGeometry(0.11, 8, 6);
  chest.scale(0.95, 1.0, 1.15); chest.translate(0, 0.34, 0.19);
  parts.push(tagGeo(chest, armored ? steel : coat, 0, [0, 0, 0]));

  const saddle = new THREE.BoxGeometry(0.225, armored ? 0.19 : 0.11, armored ? 0.44 : 0.24);
  saddle.translate(0, armored ? 0.31 : 0.37, -0.01);
  parts.push(tagGeo(saddle, cloth, 0, [0, 0, 0]));

  const seat = new THREE.BoxGeometry(0.17, 0.04, 0.17);
  seat.translate(0, 0.44, -0.02);
  parts.push(tagGeo(seat, 0x3b2313, 0, [0, 0, 0]));

  const neck = new THREE.CapsuleGeometry(0.058, 0.19, 4, 8);
  neck.rotateX(-0.82); neck.translate(0, 0.46, 0.25);
  parts.push(tagGeo(neck, armored ? steel : coat, 0, [0, 0, 0]));

  const maneBox = new THREE.BoxGeometry(0.032, 0.19, 0.045);
  maneBox.rotateX(-0.82); maneBox.translate(0, 0.5, 0.21);
  parts.push(tagGeo(maneBox, mane, 0, [0, 0, 0]));

  const head = new THREE.CapsuleGeometry(0.046, 0.14, 4, 8);
  head.rotateX(Math.PI / 2 - 0.38); head.translate(0, 0.54, 0.38);
  parts.push(tagGeo(head, coat, 0, [0, 0, 0]));

  if (armored) {
    const chanfron = new THREE.BoxGeometry(0.06, 0.035, 0.15);
    chanfron.rotateX(0.38); chanfron.translate(0, 0.57, 0.39);
    parts.push(tagGeo(chanfron, steel, 0, [0, 0, 0]));
    const goldTrim = new THREE.BoxGeometry(0.232, 0.03, 0.45);
    goldTrim.translate(0, 0.22, -0.01);
    parts.push(tagGeo(goldTrim, 0xd4a243, 0, [0, 0, 0]));
  }

  for (const sx of [-0.028, 0.028]) {
    const ear = new THREE.ConeGeometry(0.015, 0.05, 5);
    ear.translate(sx, 0.61, 0.32);
    parts.push(tagGeo(ear, mane, 0, [0, 0, 0]));
  }

  const tail = new THREE.CapsuleGeometry(0.024, 0.18, 3, 6);
  tail.rotateX(0.42); tail.translate(0, 0.29, -0.34);
  parts.push(tagGeo(tail, mane, 0, [0, 0, 0]));

  const legs: [number, number, number][] = [
    [0.064, 0.22, 5], [-0.064, 0.22, 6],
    [0.064, -0.22, 6], [-0.064, -0.22, 5],
  ];
  for (const [x, z, p] of legs) {
    const l = new THREE.CylinderGeometry(0.03, 0.021, 0.28, 6);
    l.translate(x, 0.14, z);
    parts.push(tagGeo(l, coat, p, [x, 0.28, z]));
    const hoof = new THREE.CylinderGeometry(0.023, 0.025, 0.04, 6);
    hoof.translate(x, 0.02, z);
    parts.push(tagGeo(hoof, 0x1a120c, p, [x, 0.28, z]));
  }
  const g = mergeGeometries(parts, false)!;
  g.computeBoundingSphere();
  g.boundingSphere!.radius = 0.85;
  return g;
}

function buildFallbackBody(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const torso = new THREE.BoxGeometry(0.1, 0.17, 0.06); torso.translate(0, 0.37, 0); parts.push(tagGeo(torso, 0x8a6a4a, 0, [0, 0, 0]));
  const head = new THREE.SphereGeometry(0.04, 8, 6); head.translate(0, 0.5, 0); parts.push(tagGeo(head, 0xc59a72, 0, [0, 0, 0]));
  const al = new THREE.BoxGeometry(0.17, 0.035, 0.035); al.translate(0.13, 0.41, 0); parts.push(tagGeo(al, 0xc59a72, 1, [0.045, SHOULDER, 0]));
  const ar = new THREE.BoxGeometry(0.17, 0.035, 0.035); ar.translate(-0.13, 0.41, 0); parts.push(tagGeo(ar, 0xc59a72, 2, [-0.045, SHOULDER, 0]));
  const ll = new THREE.BoxGeometry(0.04, 0.2, 0.04); ll.translate(0.03, 0.15, 0); parts.push(tagGeo(ll, 0x5a4632, 3, [0.03, HIP, 0]));
  const lr = new THREE.BoxGeometry(0.04, 0.2, 0.04); lr.translate(-0.03, 0.15, 0); parts.push(tagGeo(lr, 0x5a4632, 4, [-0.03, HIP, 0]));
  const g = mergeGeometries(parts, false)!;
  g.computeBoundingSphere(); g.boundingSphere!.radius = 0.9;
  return g;
}

/** Articulated procedural animation shader (original to this project; no Mixamo / 0 A.D. clips). */
const ANIM_HEAD = /* glsl */ `
attribute float aPart; attribute vec3 aPivot; attribute vec4 aAnim;
mat3 rotX(float a){float c=cos(a),s=sin(a);return mat3(1.,0.,0., 0.,c,s, 0.,-s,c);}
mat3 rotY(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s, 0.,1.,0., s,0.,c);}
mat3 rotZ(float a){float c=cos(a),s=sin(a);return mat3(c,s,0., -s,c,0., 0.,0.,1.);}
mat3 animR; vec3 animPiv; vec3 animBob; mat3 animF; vec3 animFP;
void computeAnim(){
  float ph=aAnim.x, st=aAnim.y, amp=aAnim.z, fall=aAnim.w;
  float sw=sin(ph*6.2831853);
  float a=0.0, low=0.0, yaw=0.0;
  animR=mat3(1.0); animPiv=aPivot; animBob=vec3(0.0); animF=mat3(1.0); animFP=vec3(0.0,0.06,0.0);
  float side = (aPart==1.0||aPart==3.0) ? 1.0 : -1.0;
  if(aPart>0.5 && aPart<2.5){
    low=1.24;
    if(st<0.5){ a=sw*0.05; low=1.24+sw*0.02; }
    else if(st<1.5){ a=-sw*0.82*side*amp; low=1.18; }
    else if(st<2.5){
      float k=fract(ph);
      float strike=smoothstep(0.0,0.75,pow(k,2.4));
      if(side>0.0){ low=0.22; a=mix(-2.55,-0.1,strike); yaw=mix(-0.25,0.28,strike); }
      else { low=0.82; a=-0.55+sin(k*6.283)*0.12; }
    }
    else if(st>3.5 && st<4.5){ low=0.34; a=-1.05+sw*0.06; }
    else if(st>4.5 && st<5.5){ low=0.52; a=-0.88+sw*0.08*amp; }
    else if(st>5.5 && st<6.5){ low=0.12; a=-1.45+(side<0.0 ? 0.04 : max(0.0,sw)*0.32); }
    else if(st>6.5){ low=0.52; a=-0.98+sw*0.42*side; }
    animR = rotY(yaw)*rotX(a)*rotZ(-side*low);
  } else if(aPart>2.5 && aPart<4.5){
    if((st>0.5 && st<1.5) || (st>3.5 && st<4.5)) a=sw*0.86*side*amp;
    animR=rotX(a);
  } else if(aPart>4.5){
    float s2 = aPart==5.0 ? 1.0 : -1.0;
    a = sw*0.95*s2*amp;
    animR=rotX(a);
  } else {
    if(st<0.5) animBob=vec3(0.0,sw*0.004,0.0);
    if(st>1.5 && st<2.5){
      float k=fract(ph);
      animF = rotY(mix(-0.18,0.18,pow(k,2.2)));
    }
  }
  if((st>0.5&&st<1.5)||(st>3.5&&st<4.5)) animBob=vec3(0.0,abs(sw)*0.015*amp,0.0);
  if(st>4.5&&st<5.5) animBob=vec3(0.0,abs(sw)*0.018*amp,0.0);
  if(st>2.5&&st<3.5){
    float e=1.0-pow(1.0-clamp(fall,0.0,1.0),3.0);
    animF=rotX(-1.52*e);
    animBob=vec3(0.0,-0.025*e,0.0);
  }
}`;

export function injectAnim(mat: THREE.Material, depth = false) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = ANIM_HEAD + '\n' + sh.vertexShader;
    if (!depth) {
      sh.vertexShader = sh.vertexShader.replace(
        '#include <beginnormal_vertex>',
        'computeAnim(); vec3 objectNormal = animF*(animR*vec3(normal));\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(tangent.xyz);\n#endif',
      );
    } else {
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', 'computeAnim();\n#include <begin_vertex>');
    }
    sh.vertexShader = sh.vertexShader.replace(
      '#include <begin_vertex>',
      'vec3 transformed = animF*((animR*(position-animPiv))+animPiv-animFP)+animFP+animBob;',
    );
  };
  mat.customProgramCacheKey = () => 'anim_v2_' + (depth ? 'd' : 'm');
}

export function injectFlagWave(mat: THREE.Material, uTime: { value: number }) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFlagTime = uTime;
    sh.vertexShader = 'uniform float uFlagTime;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      if (position.x > 0.02) {
        float w = smoothstep(0.02, 0.36, position.x);
        transformed.z += sin(uFlagTime * 4.8 + position.x * 13.0 + position.y * 4.0) * 0.055 * w;
        transformed.y += cos(uFlagTime * 3.4 + position.x * 9.0) * 0.015 * w;
      }`,
    );
  };
  mat.customProgramCacheKey = () => 'flag_wave_v1';
}
