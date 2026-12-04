import * as THREE from 'three';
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
interface CompactMatSpec {
  n: string;
  r: number;
  c?: string;
  m?: string;
  rgb?: [number, number, number];
  s?: number;
  e?: number[];
  es?: number;
}
interface LcmMeta {
  models: string[];
  mats: Record<string, CompactMatSpec>;
  siege: Record<string, [number, number, number]>;
  matNames: string[];
  fp: Record<string, [number, number]>;
  units: [string, number, number, number, number, number, number, number, number][];
  parents: number[];
}

export const UNIT_BODIES = [
  'peasant', 'spearman', 'archer', 'swordsman', 'pikeman', 'maceman', 'lord',
  'engineer', 'ladderman', 'arabian_swordsman', 'crossbowman', 'slinger',
  'assassin', 'slave', 'fire_thrower', 'tunneler',
];

const METAL_RE = /iron|steel|metal|blade|sword|chain|brass|gold|bell|scale|anvil|hinge|portcullis|pot|cauldron|oil/i;
const FOLIAGE_RE = /leaf|leaves|frond|bush|hedge|foliage|canopy|crown|grass|hops|vine|bloom|flower/i;
const ROOF_WARM_RE = /castle|stone|plaster|thatch|wheat|keep|deck/i;

const MAXQ = 65535;
const UV_SCALE = 4096;

// 24 orthogonal sign/axis UV projection modes matching compress-lcmb.mjs
const UV_MODES: [number, number, number, number][] = [];
for (let au = 0; au < 3; au++) {
  for (let av = 0; av < 3; av++) {
    if (au !== av) {
      for (const su of [1, -1]) for (const sv of [1, -1]) UV_MODES.push([au, su, av, sv]);
    }
  }
}

// 6 right-handed outward cube faces (bit0=e1, bit1=e2, bit2=e3, det>0)
const CUBE_FACES = [
  [0, 1, 5, 4],
  [2, 6, 7, 3],
  [0, 4, 6, 2],
  [1, 3, 7, 5],
  [0, 2, 3, 1],
  [4, 5, 7, 6],
] as const;

type Vec3 = [number, number, number];
type Vec2 = [number, number];
interface DecodedTri {
  mid: number;
  p0: Vec3; p1: Vec3; p2: Vec3;
  n0: Vec3; n1: Vec3; n2: Vec3;
  u0: Vec2; u1: Vec2; u2: Vec2;
}

class ByteReader {
  p = 0;
  constructor(private readonly u8: Uint8Array) {}
  byte(): number { return this.u8[this.p++]; }
  uvar(): number {
    let r = 0, s = 0, b: number;
    do { b = this.u8[this.p++]; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80);
    return r >>> 0;
  }
  zig(): number {
    const u = this.uvar();
    return (u >>> 1) ^ -(u & 1);
  }
}

function unzig16(u: number): number { return (u >>> 1) ^ -(u & 1); }

function faceNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const l = Math.hypot(nx, ny, nz);
  return l > 1e-12 ? [nx / l, ny / l, nz / l] : [0, 1, 0];
}

function decodeOct16(ix: number, iy: number): Vec3 {
  let ox = ix / 32767, oy = iy / 32767;
  const nz = 1 - Math.abs(ox) - Math.abs(oy);
  if (nz < 0) {
    const tx = (1 - Math.abs(oy)) * (ox >= 0 ? 1 : -1);
    const ty = (1 - Math.abs(ox)) * (oy >= 0 ? 1 : -1);
    ox = tx; oy = ty;
  }
  const l = Math.hypot(ox, oy, nz) || 1;
  return [ox / l, oy / l, nz / l];
}

function evalUv(tup: [number, number, number], p: Vec3): Vec2 {
  const m = UV_MODES[tup[0]];
  return [m[1] * p[m[0]] + tup[1], m[3] * p[m[2]] + tup[2]];
}

function readBoxUv(r: ByteReader, prev: number[]): number[] {
  const fl = r.uvar();
  if (fl === 2) return prev;
  if (fl === 1) {
    const a = r.uvar() - 2, b = r.uvar() - 2, c = r.uvar() - 2;
    return [a, a, b, b, c, c];
  }
  return [r.uvar() - 2, r.uvar() - 2, r.uvar() - 2, r.uvar() - 2, r.uvar() - 2, r.uvar() - 2];
}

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
  info: Record<string, { footprint: [number, number] }> = {};
  anisotropy = 4;

  static async load(onProgress: (p: number, label: string) => void, anisotropy: number): Promise<AssetLib> {
    const lib = new AssetLib();
    lib.anisotropy = anisotropy;
    const tl = new THREE.TextureLoader();

    onProgress(0.08, 'دریافت بسته فشرده سه‌بعدی...');
    let bundleAb: ArrayBuffer | null = null;
    try {
      bundleAb = await fetchGunzip(BASE + 'models/crusader.lcmb.gz');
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

    // Unpack solid LCM4 archive (109 buildings + 16 units + all PBR metadata in ONE download!)
    if (bundleAb) {
      try {
        unpackLcm4(bundleAb, lib, loadTex, onProgress);
      } catch {
        lib.failed.push('crusader.lcmb.gz');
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

  fallbackModel(_name: string, fp: [number, number], h = 1.3): ModelEntry {
    const g = new THREE.BoxGeometry(fp[0] * 0.9, h, fp[1] * 0.9);
    g.translate(fp[0] / 2, h / 2, -fp[1] / 2);
    g.computeBoundingSphere();
    return { geo: g, mats: [FALLBACK_MAT], h, fp, radius: g.boundingSphere!.radius, fallback: true };
  }

  get(name: string, fp?: [number, number]): ModelEntry {
    let e = this.models.get(name);
    if (!e) {
      e = this.fallbackModel(name, fp || this.info[name]?.footprint || [1, 1]);
      this.models.set(name, e);
    }
    return e;
  }
}

const FALLBACK_MAT = new THREE.MeshStandardMaterial({ color: 0xc2a06f, roughness: 0.9 });

/** Build ONE grouped indexed BufferGeometry with per-material draw groups & normal-map tangents. */
function buildModelEntry(
  tris: DecodedTri[],
  isSiege: boolean,
  matById: THREE.Material[],
  fp: [number, number],
): ModelEntry | null {
  if (!tris.length) return null;

  // Group triangles by material ID
  const byMat = new Map<number, DecodedTri[]>();
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    let arr = byMat.get(t.mid);
    if (!arr) { arr = []; byMat.set(t.mid, arr); }
    arr.push(t);
  }

  interface BucketGeo {
    mat: THREE.Material;
    pos: Float32Array;
    nrm: Float32Array;
    uv: Float32Array;
    tan: Float32Array | null;
    idx: Uint32Array;
  }
  const buckets: BucketGeo[] = [];
  let totalV = 0, totalI = 0, allHaveTan = !isSiege;

  for (const [mid, mtris] of byMat) {
    // Deduplicate identical (pos, nrm, uv) corners within the material bucket
    const vMap = new Map<string, number>();
    const posL: number[] = [];
    const nrmL: number[] = [];
    const uvL: number[] = [];
    const idx = new Uint32Array(mtris.length * 3);
    let vc = 0;

    const addV = (p: Vec3, n: Vec3, u: Vec2): number => {
      const k = `${p[0]}|${p[1]}|${p[2]}|${n[0]}|${n[1]}|${n[2]}|${u[0]}|${u[1]}`;
      let id = vMap.get(k);
      if (id === undefined) {
        id = vc++;
        vMap.set(k, id);
        posL.push(p[0], p[1], p[2]);
        nrmL.push(n[0], n[1], n[2]);
        uvL.push(u[0], u[1]);
      }
      return id;
    };

    for (let i = 0; i < mtris.length; i++) {
      const t = mtris[i];
      idx[i * 3] = addV(t.p0, t.n0, t.u0);
      idx[i * 3 + 1] = addV(t.p1, t.n1, t.u1);
      idx[i * 3 + 2] = addV(t.p2, t.n2, t.u2);
    }

    const pos = new Float32Array(posL);
    const nrm = new Float32Array(nrmL);
    const uv = new Float32Array(uvL);
    let tan: Float32Array | null = null;
    if (!isSiege) {
      try {
        const tmp = new THREE.BufferGeometry();
        tmp.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        tmp.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
        tmp.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        tmp.setIndex(new THREE.BufferAttribute(idx, 1));
        tmp.computeTangents();
        const ta = tmp.getAttribute('tangent') as THREE.BufferAttribute | undefined;
        if (ta) tan = ta.array as Float32Array;
        else allHaveTan = false;
      } catch {
        allHaveTan = false;
      }
    }
    buckets.push({ mat: matById[mid] || FALLBACK_MAT, pos, nrm, uv, tan, idx });
    totalV += vc;
    totalI += idx.length;
  }

  const mPos = new Float32Array(totalV * 3);
  const mNrm = new Float32Array(totalV * 3);
  const mUv = new Float32Array(totalV * 2);
  const mTan = allHaveTan ? new Float32Array(totalV * 4) : null;
  const mIdx = totalV < 65535 ? new Uint16Array(totalI) : new Uint32Array(totalI);
  const mats: THREE.Material[] = [];
  const geo = new THREE.BufferGeometry();

  let vOff = 0, iOff = 0;
  for (let b = 0; b < buckets.length; b++) {
    const bk = buckets[b];
    const vc = bk.pos.length / 3;
    mPos.set(bk.pos, vOff * 3);
    mNrm.set(bk.nrm, vOff * 3);
    mUv.set(bk.uv, vOff * 2);
    if (mTan && bk.tan) mTan.set(bk.tan, vOff * 4);
    for (let i = 0; i < bk.idx.length; i++) mIdx[iOff + i] = bk.idx[i] + vOff;
    geo.addGroup(iOff, bk.idx.length, b);
    mats.push(bk.mat);
    vOff += vc;
    iOff += bk.idx.length;
  }

  geo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mNrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(mUv, 2));
  if (mTan) geo.setAttribute('tangent', new THREE.BufferAttribute(mTan, 4));
  geo.setIndex(new THREE.BufferAttribute(mIdx, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const bb = geo.boundingBox!;
  return { geo, mats, h: bb.max.y, fp, radius: geo.boundingSphere!.radius };
}

/** Decode solid LCM4 bundle: PBR materials, 109 geometry models, and 16 global-planar LCUN units. */
function unpackLcm4(
  ab: ArrayBuffer,
  lib: AssetLib,
  loadTex: (path: string, srgb: boolean, span: number, awaitLoad?: boolean) => THREE.Texture,
  onProgress: (p: number, label: string) => void,
) {
  const u8 = new Uint8Array(ab);
  const dv = new DataView(ab);
  const td = new TextDecoder();
  if (td.decode(u8.subarray(0, 4)) !== 'LCM4') throw new Error('Invalid LCM4 magic');
  const nStreams = dv.getUint32(4, true);
  let off = 8 + nStreams * 4;
  const sl: Uint8Array[] = [];
  for (let i = 0; i < nStreams; i++) {
    const len = dv.getUint32(8 + i * 4, true);
    sl.push(u8.subarray(off, off + len));
    off += len;
  }

  let si = 0;
  const meta: LcmMeta = JSON.parse(td.decode(sl[si++]));
  const boundsSl = sl[si++];
  const boundsDv = new DataView(boundsSl.buffer, boundsSl.byteOffset, boundsSl.byteLength);
  const nPalSl = sl[si++];
  const nPalDv = new DataView(nPalSl.buffer, nPalSl.byteOffset, nPalSl.byteLength);

  // Build footprints lookup
  for (const [k, fp] of Object.entries(meta.fp)) lib.info[k] = { footprint: fp };

  // Build all 106 Fiefdom baked PBR materials (inlining exact flat RGBs & skipping flat identity nrms!)
  for (const [key, spec] of Object.entries(meta.mats)) {
    const isMetal = METAL_RE.test(spec.n);
    const isFoliage = FOLIAGE_RE.test(spec.n);
    const rough = isMetal
      ? Math.min(0.48, spec.r ?? 0.45)
      : Math.max(0.55, Math.min(0.98, spec.r ?? 0.86));
    const m = new THREE.MeshStandardMaterial({
      roughness: rough,
      metalness: isMetal ? 0.58 : 0.0,
      side: THREE.DoubleSide,
    });
    if (spec.e) {
      m.color.setRGB(0.15, 0.05, 0.0);
      m.emissive.setRGB(spec.e[0], spec.e[1], spec.e[2]);
      m.emissiveIntensity = Math.min(2.8, Math.max(1.1, (spec.es ?? 2.2) / 2.2));
      m.roughness = 0.6;
    } else {
      const sp = spec.s ?? 4;
      if (spec.rgb) {
        m.color.setRGB(spec.rgb[0] / 255, spec.rgb[1] / 255, spec.rgb[2] / 255, THREE.SRGBColorSpace);
        if (isFoliage) { m.color.r *= 1.04; m.color.g *= 1.07; m.color.b *= 0.96; }
      } else if (spec.c) {
        m.map = loadTex(`textures/buildings/${spec.c}.webp`, true, sp, false);
        if (isFoliage) m.color.setRGB(1.04, 1.07, 0.96);
      }
      if (spec.m) {
        m.normalMap = loadTex(`textures/buildings/${spec.m}.webp`, false, sp, false);
        const ns = isFoliage ? 0.65 : ROOF_WARM_RE.test(spec.n) ? 1.15 : 0.95;
        m.normalScale.set(ns, ns);
      }
    }
    m.name = spec.n;
    lib.materials.set(key, m);
  }

  // Resolve material ID table (including siege embedded PBR materials)
  const matById: THREE.Material[] = meta.matNames.map((name) => {
    if (name.startsWith('siege:')) {
      const sk = name.slice(6);
      const isIron = /iron|metal/i.test(sk);
      const cf = meta.siege[sk] || [0.5, 0.5, 0.5];
      const m = new THREE.MeshStandardMaterial({
        roughness: isIron ? 0.45 : 0.82,
        metalness: isIron ? 0.62 : 0.04,
      });
      m.color.setRGB(cf[0], cf[1], cf[2]);
      if (!isIron) m.color.multiplyScalar(1.38);
      m.name = sk;
      return m;
    }
    return lib.materials.get(name) ?? FALLBACK_MAT;
  });

  // Decode smooth normal octahedral palette
  const nPalCount = nPalSl.byteLength / 4;
  const nPal: Vec3[] = new Array(nPalCount);
  for (let i = 0; i < nPalCount; i++) {
    nPal[i] = decodeOct16(nPalDv.getInt16(i * 4, true), nPalDv.getInt16(i * 4 + 2, true));
  }

  const rMeta = new ByteReader(sl[si++]);
  const rBits = new ByteReader(sl[si++]);
  const rAabbMat = new ByteReader(sl[si++]);
  const rAabbPos = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rAabbDim = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rAabbUv = new ByteReader(sl[si++]);
  const rObbMat = new ByteReader(sl[si++]);
  const rObbPos = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rObbE = Array.from({ length: 9 }, () => new ByteReader(sl[si++]));
  const rObbUv = new ByteReader(sl[si++]);
  const rPosLo = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rPosHi = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rQuad = new ByteReader(sl[si++]);
  const rTri = new ByteReader(sl[si++]);
  const rUvMode = new ByteReader(sl[si++]);
  const rUvOffU = new ByteReader(sl[si++]);
  const rUvOffV = new ByteReader(sl[si++]);
  const rExpULo = new ByteReader(sl[si++]);
  const rExpUHi = new ByteReader(sl[si++]);
  const rExpVLo = new ByteReader(sl[si++]);
  const rExpVHi = new ByteReader(sl[si++]);
  const rNrmIdx = new ByteReader(sl[si++]);
  const rRun = new ByteReader(sl[si++]);
  const uSlab = sl[si++];

  const ZERO_UV: Vec2 = [0, 0];
  const parentSet = new Set(meta.parents);
  const parentStore = new Map<number, DecodedTri[]>();
  let bo = 0;
  const f32 = () => { const v = boundsDv.getFloat32(bo, true); bo += 4; return v; };

  onProgress(0.45, 'بازسازی مدل‌های سه‌بعدی قلعه...');
  for (let mi = 0; mi < meta.models.length; mi++) {
    const code = rMeta.uvar();
    const isSiege = (code & 1) === 1;
    const baseIdx = (code >>> 1) - 1;
    const hasDelta = rMeta.uvar();
    const outTris: DecodedTri[] = [];

    if (baseIdx >= 0) {
      const pt = parentStore.get(baseIdx)!;
      let byte = 0;
      for (let i = 0; i < pt.length; i++) {
        if ((i & 7) === 0) byte = rBits.byte();
        if (byte & (1 << (i & 7))) outTris.push(pt[i]);
      }
    }

    if (hasDelta) {
      const minX = f32(), minY = f32(), minZ = f32();
      const sx = f32(), sy = f32(), sz = f32();
      const minU = f32(), minV = f32(), su = f32(), sv = f32();
      const nTup = rMeta.uvar(), nAabb = rMeta.uvar(), nObb = rMeta.uvar(), nPos = rMeta.uvar(), nRun = rMeta.uvar();
      const dq = (x: number, y: number, z: number): Vec3 => [
        minX + (x / MAXQ) * sx,
        minY + (y / MAXQ) * sy,
        minZ + (z / MAXQ) * sz,
      ];

      const tups: [number, number, number][] = new Array(nTup);
      let cu = 0, cv = 0;
      for (let i = 0; i < nTup; i++) {
        const md = rUvMode.byte();
        cu += rUvOffU.zig(); cv += rUvOffV.zig();
        tups[i] = [md, cu / UV_SCALE, cv / UV_SCALE];
      }

      const pushBox = (mid: number, cs: Vec3[], fuv: number[]) => {
        for (let f = 0; f < 6; f++) {
          const cf = CUBE_FACES[f];
          const p0 = cs[cf[0]], p1 = cs[cf[1]], p2 = cs[cf[2]], p3 = cs[cf[3]];
          const fn = faceNormal(p0, p1, p2);
          const tid = fuv[f];
          const u0 = tid >= 0 ? evalUv(tups[tid], p0) : ZERO_UV;
          const u1 = tid >= 0 ? evalUv(tups[tid], p1) : ZERO_UV;
          const u2 = tid >= 0 ? evalUv(tups[tid], p2) : ZERO_UV;
          const u3 = tid >= 0 ? evalUv(tups[tid], p3) : ZERO_UV;
          outTris.push({ mid, p0, p1, p2, n0: fn, n1: fn, n2: fn, u0, u1, u2 });
          outTris.push({ mid, p0, p1: p2, p2: p3, n0: fn, n1: fn, n2: fn, u0, u1: u2, u2: u3 });
        }
      };

      // AABBs
      let ax = 0, ay = 0, az = 0, pMid = -1, pUv: number[] = [];
      for (let i = 0; i < nAabb; i++) {
        const mc = rAabbMat.uvar();
        const mid = mc === 0 ? pMid : mc - 1; pMid = mid;
        ax += rAabbPos[0].zig(); ay += rAabbPos[1].zig(); az += rAabbPos[2].zig();
        const dx = rAabbDim[0].uvar(), dy = rAabbDim[1].uvar(), dz = rAabbDim[2].uvar();
        pUv = readBoxUv(rAabbUv, pUv);
        const cs: Vec3[] = [
          dq(ax, ay, az), dq(ax + dx, ay, az), dq(ax, ay + dy, az), dq(ax + dx, ay + dy, az),
          dq(ax, ay, az + dz), dq(ax + dx, ay, az + dz), dq(ax, ay + dy, az + dz), dq(ax + dx, ay + dy, az + dz),
        ];
        pushBox(mid, cs, pUv);
      }

      // OBB parallelepipeds
      let ox = 0, oy = 0, oz = 0;
      const oe = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      pMid = -1; pUv = [];
      for (let i = 0; i < nObb; i++) {
        const mc = rObbMat.uvar();
        const mid = mc === 0 ? pMid : mc - 1; pMid = mid;
        ox += rObbPos[0].zig(); oy += rObbPos[1].zig(); oz += rObbPos[2].zig();
        for (let k = 0; k < 9; k++) oe[k] += rObbE[k].zig();
        pUv = readBoxUv(rObbUv, pUv);
        const cs: Vec3[] = new Array(8);
        for (let m = 0; m < 8; m++) {
          cs[m] = dq(
            ox + (m & 1 ? oe[0] : 0) + (m & 2 ? oe[3] : 0) + (m & 4 ? oe[6] : 0),
            oy + (m & 1 ? oe[1] : 0) + (m & 2 ? oe[4] : 0) + (m & 4 ? oe[7] : 0),
            oz + (m & 1 ? oe[2] : 0) + (m & 2 ? oe[5] : 0) + (m & 4 ? oe[8] : 0),
          );
        }
        pushBox(mid, cs, pUv);
      }

      // Leftover unique 3D positions
      const pts: Vec3[] = new Array(nPos);
      let lx = 0, ly = 0, lz = 0;
      for (let i = 0; i < nPos; i++) {
        lx = (lx + unzig16(rPosLo[0].byte() | (rPosHi[0].byte() << 8))) & 0xffff;
        ly = (ly + unzig16(rPosLo[1].byte() | (rPosHi[1].byte() << 8))) & 0xffff;
        lz = (lz + unzig16(rPosLo[2].byte() | (rPosHi[2].byte() << 8))) & 0xffff;
        pts[i] = dq(lx, ly, lz);
      }

      // Leftover quads & triangles
      for (let r = 0; r < nRun; r++) {
        const mid = rRun.uvar();
        const uc = rRun.uvar();
        const isFlat = (uc & 1) === 1;
        const uvTid = (uc >>> 1) - 2;
        const nQ = rRun.uvar(), nT = rRun.uvar();
        let pa = 0;
        for (let i = 0; i < nQ; i++) {
          const a = pa + rQuad.uvar(); pa = a;
          const b = a + rQuad.zig(), c = b + rQuad.zig(), d = c + rQuad.zig();
          const p0 = pts[a], p1 = pts[b], p2 = pts[c], p3 = pts[d];
          const fn1 = faceNormal(p0, p1, p2);
          const fn2 = faceNormal(p0, p2, p3);
          const u0 = uvTid >= 0 ? evalUv(tups[uvTid], p0) : ZERO_UV;
          const u1 = uvTid >= 0 ? evalUv(tups[uvTid], p1) : ZERO_UV;
          const u2 = uvTid >= 0 ? evalUv(tups[uvTid], p2) : ZERO_UV;
          const u3 = uvTid >= 0 ? evalUv(tups[uvTid], p3) : ZERO_UV;
          outTris.push({ mid, p0, p1, p2, n0: fn1, n1: fn1, n2: fn1, u0, u1, u2 });
          outTris.push({ mid, p0, p1: p2, p2: p3, n0: fn2, n1: fn2, n2: fn2, u0, u1: u2, u2: u3 });
        }
        let pt = 0, pu = 0, pv = 0;
        for (let i = 0; i < nT; i++) {
          const a = pt + rTri.uvar(); pt = a;
          const b = a + rTri.zig(), c = b + rTri.zig();
          const p0 = pts[a], p1 = pts[b], p2 = pts[c];
          let n0: Vec3, n1: Vec3, n2: Vec3;
          if (isFlat) { n0 = n1 = n2 = faceNormal(p0, p1, p2); }
          else { n0 = nPal[rNrmIdx.uvar()]; n1 = nPal[rNrmIdx.uvar()]; n2 = nPal[rNrmIdx.uvar()]; }
          let u0: Vec2, u1: Vec2, u2: Vec2;
          if (uvTid === -2) { u0 = u1 = u2 = ZERO_UV; }
          else if (uvTid >= 0) {
            const tp = tups[uvTid];
            u0 = evalUv(tp, p0); u1 = evalUv(tp, p1); u2 = evalUv(tp, p2);
          } else {
            const nextUv = (): Vec2 => {
              pu = (pu + unzig16(rExpULo.byte() | (rExpUHi.byte() << 8))) & 0xffff;
              pv = (pv + unzig16(rExpVLo.byte() | (rExpVHi.byte() << 8))) & 0xffff;
              return [minU + (pu / MAXQ) * su, minV + (pv / MAXQ) * sv];
            };
            u0 = nextUv(); u1 = nextUv(); u2 = nextUv();
          }
          outTris.push({ mid, p0, p1, p2, n0, n1, n2, u0, u1, u2 });
        }
      }
    }

    if (parentSet.has(mi)) parentStore.set(mi, outTris);
    const name = meta.models[mi];
    const entry = buildModelEntry(outTris, isSiege, matById, meta.fp[name] || [1, 1]);
    if (entry) lib.models.set(name, entry);
    else lib.failed.push(name);
  }
  parentStore.clear();

  // Unpack all 16 global-planar quantized units (bit-for-bit identical to LCUN)
  onProgress(0.9, 'آماده‌سازی پادشاه و شهروندان...');
  unpackGlobalPlanarUnits(meta.units, uSlab, lib.unitGeo);
}

// ───────────── global-planar quantized unit decoder (LCUN v2) ─────────────
export const PART = { torso: 0, armR: 1, armL: 2, legR: 3, legL: 4, horseA: 5, horseB: 6 };
const SHOULDER = 0.415, HIP = 0.285;
const KNOWN_BONES = new Set([0, 2, 4, 5, 8, 9, 10, 32, 33, 34, 55, 56, 57, 58, 60, 61, 62, 63]);

function unpackGlobalPlanarUnits(
  units: LcmMeta['units'],
  slab: Uint8Array,
  out: Map<string, THREE.BufferGeometry>,
) {
  let totV = 0, totI = 0;
  for (const u of units) { totV += u[1]; totI += u[2]; }
  const i8 = new Int8Array(slab.buffer, slab.byteOffset, slab.byteLength);
  const kCol = new THREE.Color();

  let vCur = 0, iCur = 0;
  for (const [name, V, I, minX, minY, minZ, spX, spY, spZ] of units) {
    const pxHi = vCur, pxLo = totV + vCur;
    const pyHi = 2 * totV + vCur, pyLo = 3 * totV + vCur;
    const pzHi = 4 * totV + vCur, pzLo = 5 * totV + vCur;
    const nxOff = 6 * totV + vCur, nyOff = 7 * totV + vCur, nzOff = 8 * totV + vCur;
    const rOff = 9 * totV + vCur, gOff = 10 * totV + vCur, bOff = 11 * totV + vCur;
    const bnOff = 12 * totV + vCur;
    const iHi = 13 * totV + iCur, iLo = 13 * totV + totI + iCur;

    const pos = new Float32Array(V * 3);
    const nrm = new Float32Array(V * 3);
    const col = new Float32Array(V * 3);
    const part = new Float32Array(V);
    const piv = new Float32Array(V * 3);

    let qx = 0, qy = 0, qz = 0;
    for (let v = 0; v < V; v++) {
      qx = (qx + ((slab[pxHi + v] << 8) | slab[pxLo + v])) & 0xffff;
      qy = (qy + ((slab[pyHi + v] << 8) | slab[pyLo + v])) & 0xffff;
      qz = (qz + ((slab[pzHi + v] << 8) | slab[pzLo + v])) & 0xffff;
      const x = minX + (qx / 65535) * spX;
      const y = minY + (qy / 65535) * spY;
      const z = minZ + (qz / 65535) * spZ;
      pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;

      const nx = i8[nxOff + v] / 127, ny = i8[nyOff + v] / 127, nz = i8[nzOff + v] / 127;
      const nl2 = Math.hypot(nx, ny, nz) || 1;
      nrm[v * 3] = nx / nl2; nrm[v * 3 + 1] = ny / nl2; nrm[v * 3 + 2] = nz / nl2;

      kCol.setRGB(slab[rOff + v] / 255, slab[gOff + v] / 255, slab[bOff + v] / 255, THREE.SRGBColorSpace);
      col[v * 3] = kCol.r; col[v * 3 + 1] = kCol.g; col[v * 3 + 2] = kCol.b;

      const b = slab[bnOff + v];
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
      curI = (curI + ((slab[iHi + i] << 8) | slab[iLo + i])) & 0xffff;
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
    vCur += V; iCur += I;
  }
}

/** Tiny zero-dependency indexed BufferGeometry merger (replaces three/examples BufferGeometryUtils). */
function mergeSimpleGeos(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const attrs = ['position', 'normal', 'color', 'aPart', 'aPivot'] as const;
  let totV = 0, totI = 0;
  for (const g of parts) {
    totV += g.getAttribute('position').count;
    totI += g.index ? g.index.count : g.getAttribute('position').count;
  }
  const out = new THREE.BufferGeometry();
  for (const name of attrs) {
    const itemSize = parts[0].getAttribute(name).itemSize;
    const arr = new Float32Array(totV * itemSize);
    let off = 0;
    for (const g of parts) {
      const a = g.getAttribute(name).array as Float32Array;
      arr.set(a, off);
      off += a.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
  }
  const idx = totV < 65535 ? new Uint16Array(totI) : new Uint32Array(totI);
  let vOff = 0, iOff = 0;
  for (const g of parts) {
    const n = g.getAttribute('position').count;
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx[iOff++] = g.index.getX(i) + vOff;
    } else {
      for (let i = 0; i < n; i++) idx[iOff++] = vOff + i;
    }
    vOff += n;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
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
  const g = mergeSimpleGeos(parts);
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
  const g = mergeSimpleGeos(parts);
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
