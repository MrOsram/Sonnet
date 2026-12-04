import { BUILDINGS, PERSONALITIES, UNITS } from './data';
import type { Res } from './data';
import { Sim } from './sim';
import type { Building, Team, Unit } from './sim';

/**
 * Local Lord AI — fair rules (zero hidden bonuses or infinite resources).
 * Architecture:
 *  - Utility AI for balanced economy, housing, defense, and unit recruiting.
 *  - FSM for army control: build -> attack -> retreat, with defend & ally-help interrupts.
 *  - Behavior-tree placement fallback chain: anchor sampling -> inner ring -> outer ring.
 *  - A* pathfinding shared with the player.
 */
interface AiState {
  t: number; mode: 'build' | 'attack' | 'defend'; target: number; launched: number; launchT: number;
  walls: { type: string; x: number; z: number; turn: number; done: boolean }[] | null;
  D: number; lastBuild: number; expandT: number; allyHelpT: number;
}

export function aiHook(sim: Sim, dt: number) {
  for (const t of sim.teams) {
    if (t.human || !t.alive) continue;
    const a = t.ai as AiState;
    if (a.t === undefined) {
      Object.assign(a, { t: 2 + t.id, mode: 'build', target: -1, launched: 0, launchT: 0, walls: null, D: 10, lastBuild: 0, expandT: 0, allyHelpT: 0 });
    }
    a.t -= dt; if (a.t > 0) continue;
    a.t = 2.1;
    think(sim, t, a);
  }
}

function count(sim: Sim, team: number, type: string) {
  let n = 0; for (const b of sim.B.values()) if (b.team === team && b.type === type) n++;
  return n;
}
function ringBand(a: AiState, sim: Sim, team: number, x: number, z: number, w: number, d: number) {
  const k = sim.keepOf(team); if (!k) return false;
  const c = sim.center(k), cx = x + w / 2 - c.x, cz = z + d / 2 - c.z;
  const cheb = Math.max(Math.abs(cx), Math.abs(cz));
  return cheb > a.D - 2.1 - Math.max(w, d) / 2 && cheb < a.D + 1.5 + Math.max(w, d) / 2;
}
function findSpot(sim: Sim, team: number, type: string, a: AiState, inner: boolean) {
  const def = BUILDINGS[type], k = sim.keepOf(team); if (!k) return null;
  const c = sim.center(k), t = sim.teams[team];
  let best: { x: number; z: number; d: number } | null = null;
  const rmin = inner ? 4.2 : a.D + 3, rmax = inner ? a.D - 2.4 : t.territory - 2;
  const site = def.recipe?.site;
  let anchors: { x: number; z: number; r: number }[] = [];
  if (site === 'fertile') {
    anchors = sim.map.oases.filter((o) => Math.hypot(o.x - c.x, o.z - c.z) < t.territory + 5).map((o) => ({ x: o.x, z: o.z, r: 9.5 }));
  } else if (site === 'trees') {
    anchors = sim.map.trees.filter((tr) => tr.wood > 0 && Math.hypot(tr.x - c.x, tr.z - c.z) < t.territory).filter((_, i) => i % 3 === 0).map((tr) => ({ x: tr.x, z: tr.z, r: 5 }));
  } else if (site === 'rock' || site === 'iron') {
    const ty = site === 'rock' ? 4 : 7, N = sim.N;
    for (let z = 0; z < N; z += 2) for (let x = 0; x < N; x += 2) {
      if (sim.map.t[z * N + x] === ty && sim.map.dep[z * N + x] > 0 && Math.hypot(x - c.x, z - c.z) < t.territory) {
        anchors.push({ x, z, r: 5 });
      }
    }
  }
  for (let i = 0; i < (inner ? 90 : 160); i++) {
    let x: number, z: number;
    if (anchors.length) {
      const an = anchors[Math.floor(Math.random() * anchors.length)], aa = Math.random() * 6.283, rr = 1.5 + Math.random() * an.r;
      x = Math.round(an.x + Math.cos(aa) * rr - def.fp[0] / 2);
      z = Math.round(an.z + Math.sin(aa) * rr - def.fp[1] / 2);
    } else {
      const r = rmin + Math.random() * Math.max(1, rmax - rmin), an = Math.random() * 6.283;
      x = Math.round(c.x + Math.cos(an) * r - def.fp[0] / 2);
      z = Math.round(c.z + Math.sin(an) * r - def.fp[1] / 2);
    }
    if (ringBand(a, sim, team, x, z, def.fp[0], def.fp[1])) continue;
    if (!sim.canPlace(team, type, x, z, 0).ok) continue;
    const d = Math.hypot(x - c.x, z - c.z);
    if (!best || d < best.d) best = { x, z, d };
  }
  return best;
}
function tryBuild(sim: Sim, team: number, type: string, a: AiState): boolean {
  const def = BUILDINGS[type];
  const preferInner = !def.recipe?.site && def.cat !== 'castle';
  const spot = (preferInner && findSpot(sim, team, type, a, true)) || findSpot(sim, team, type, a, false) || (preferInner ? null : findSpot(sim, team, type, a, true));
  if (!spot) return false;
  return !!sim.place(team, type, spot.x, spot.z, 0);
}

function think(sim: Sim, t: Team, a: AiState) {
  const P = PERSONALITIES[t.personality!], st = sim.calcStats(t.id), k = sim.keepOf(t.id);
  if (!k) return;
  const kc = sim.center(k), time = sim.time, R = t.res;

  // Tax & ration policy
  if (t.popularity < 36 && t.tax > 1) t.tax--;
  else if (t.popularity > 72 && R.gold < 140 && t.tax < 3) t.tax++;
  t.ration = st.foodTotal > Math.max(45, st.peasants * 1.4) ? 2 : 1;

  // Defend interrupt (FSM)
  const threats = sim.findUnits(kc.x, kc.z, 18, (u) => sim.hostile(t.id, u.team) && UNITS[u.type].role !== 'civil');
  const army = [...sim.U.values()].filter((u) => u.team === t.id && u.mode !== 'dead' && UNITS[u.type].role !== 'civil');
  if (threats.length && a.mode !== 'defend') a.mode = 'defend';
  if (a.mode === 'defend') {
    if (!threats.length) {
      a.mode = 'build';
      sim.orderMove(army.map((u) => u.id), kc.x + 3, kc.z + 3, 'move');
    } else {
      const c = threats[0];
      for (const u of army) if (u.order !== 'amove' || u.mode === 'idle') { u.order = 'amove'; u.tgtU = c.id; u.mode = 'attack'; }
    }
  }

  // Allied relief check: if allied with the player and player keep is attacked, send a squad!
  if (t.rel[0] === 'ally' && a.mode === 'build' && army.length >= 6 && time - a.allyHelpT > 45) {
    const pk = sim.keepOf(0);
    if (pk) {
      const pc = sim.center(pk);
      const pThreats = sim.findUnits(pc.x, pc.z, 18, (u) => sim.hostile(0, u.team) && UNITS[u.type].role !== 'civil');
      if (pThreats.length) {
        a.allyHelpT = time;
        const relief = army.slice(0, Math.ceil(army.length * 0.55));
        sim.orderMove(relief.map((u) => u.id), pThreats[0].x, pThreats[0].z, 'amove');
        sim.say(`متحد شما ${t.name} نیروی کمکی اعزام کرد!`, 'good');
      }
    }
  }

  // Repairs
  for (const b of sim.B.values()) {
    if (b.team === t.id && b.prog >= 1 && b.hp < b.maxHp * 0.62 && R.stone > 20 && ['tower', 'wall', 'gate', 'keep'].includes(BUILDINGS[b.type].kind)) {
      sim.repair(t.id, b.id); break;
    }
  }

  // Balanced economy (utility scoring — capped hovel growth prevents starvation!)
  const sites = [...sim.B.values()].filter((b) => b.team === t.id && b.prog < 1).length;
  const n = (ty: string) => count(sim, t.id, ty), mins = time / 60;
  if (sites < 3 || st.idle > 6) {
    const maxHovels = Math.min(10, 2 + n('farm') * 2 + n('hunter') + n('orchard') + n('dairy'));
    const needJobs = st.jobsOpen > 1 || st.idle < 4;
    const tooFewHomes = st.peasants + 4 >= st.housing && n('hovel') < maxHovels && needJobs;
    const foodShort = st.foodTotal < Math.max(38, st.peasants * 1.1) || (n('farm') + n('hunter') < 2);
    const cands: { type: string; s: number }[] = [
      { type: 'hovel', s: st.foodTotal > st.peasants * 1.15 + 24 && tooFewHomes ? 8.5 : 0 },
      { type: 'woodcutter', s: (1 + (P.econ > 0.6 ? 1 : 0) + (mins > 8 ? 1 : 0) - n('woodcutter')) * 7 + (R.wood < 75 ? 4 : 0) },
      { type: 'quarry', s: (1 + (P.def > 0.55 ? 1 : 0) - n('quarry')) * 6 + (R.stone < 60 ? 3 : 0) },
      { type: 'farm', s: (Math.min(4, 1 + Math.floor(mins * P.econ / 4.2)) - n('farm')) * (foodShort ? 10 : 5) },
      { type: 'hunter', s: (Math.min(3, 1 + (n('farm') < 2 ? 1 : 0)) - n('hunter')) * (foodShort ? 8 : 3.5) },
      { type: 'well', s: (1 - n('well')) * 6 },
      { type: 'mill', s: n('farm') > 0 ? (1 - n('mill')) * 5.5 : 0 },
      { type: 'bakery', s: n('mill') > 0 ? (Math.min(2, n('farm')) - n('bakery')) * 5 : 0 },
      { type: 'orchard', s: (P.econ > 0.5 ? 1 - n('orchard') : 0) * 3.5 },
      { type: 'dairy', s: (P.econ > 0.6 && mins > 3.5 ? 1 - n('dairy') : 0) * 3 },
      { type: 'barracks', s: (Math.min(2, 1 + Math.floor(mins * P.aggr / 8)) - n('barracks')) * (3 + 6 * P.aggr) },
      { type: 'mercenary', s: mins > 3.5 && R.gold > 140 ? (1 - n('mercenary')) * (4 * P.aggr + 2) : 0 },
      { type: 'fletcher', s: n('barracks') > 0 ? (1 + (P.aggr > 0.8 && mins > 8 ? 1 : 0) - n('fletcher')) * 5 : 0 },
      { type: 'ironmine', s: mins > 3 ? (1 - n('ironmine')) * 3.8 : 0 },
      { type: 'blacksmith', s: n('ironmine') > 0 ? (1 - n('blacksmith')) * 4.2 : 0 },
      { type: 'armourer', s: n('ironmine') > 0 && mins > 5.5 ? (1 - n('armourer')) * 2.8 : 0 },
      { type: 'stables', s: mins > 8 && P.aggr > 0.5 ? (1 - n('stables')) * 3.2 : 0 },
      { type: 'engineers', s: mins > 10 && P.siege > 0.35 ? (1 - n('engineers')) * 3.2 : 0 },
      { type: 'oilsmelter', s: mins > 8 && P.def > 0.55 ? (1 - n('oilsmelter')) * 2.5 : 0 },
      { type: 'market', s: mins > 4.5 && P.econ > 0.55 ? (1 - n('market')) * 2.4 : 0 },
      { type: 'pharmacy', s: mins > 6 ? (1 - n('pharmacy')) * 2.2 : 0 },
      { type: 'chapel', s: mins > 7 ? (1 - n('chapel')) * 2 : 0 },
      { type: 'stockpile', s: R.wood > 0.82 * st.cap.wood || R.stone > 0.82 * st.cap.stone ? 3.5 : 0 },
      { type: 'granary', s: st.foodTotal > 0.8 * st.cap.bread * 2 ? 2.5 : 0 },
    ];
    cands.sort((x, y) => y.s - x.s);
    for (const c of cands) {
      if (c.s <= 0.5) break;
      const def = BUILDINGS[c.type];
      if (!sim.canAfford(t.id, def.cost)) { if (c.s > 6.5) break; continue; }
      if (tryBuild(sim, t.id, c.type, a)) { a.lastBuild = time; break; }
    }
  }

  // Defences: wall ring, gates, corner & flanking towers
  const wallDrive = P.def * 0.8 + 0.12, wallStart = 320 / (0.4 + P.def);
  if (time > wallStart && R.stone > 24) {
    if (!a.walls) a.walls = planWalls(sim, t, a, kc);
    let placed = 0;
    for (const w of a.walls) {
      if (w.done) continue;
      if (!sim.canAfford(t.id, BUILDINGS[w.type].cost)) break;
      const ok = sim.canPlace(t.id, w.type, w.x, w.z, w.turn, false);
      if (ok.ok) { sim.place(t.id, w.type, w.x, w.z, w.turn); w.done = true; if (++placed >= 5 * wallDrive + 2) break; }
      else if (ok.reason !== 'منابع کافی نیست') w.done = true;
    }
  }

  // Smart unit recruiting across Barracks, Mercenary Post, Stables, Engineers
  const trainers = [...sim.B.values()].filter((b) => b.team === t.id && b.prog >= 1 && BUILDINGS[b.type].train);
  const targetArmy = Math.min(72, 6 + mins * (1.5 + 2.8 * P.aggr) * (0.65 + 0.35 * P.econ)) + (a.mode === 'defend' ? 10 : 0);
  if (army.length < targetArmy && st.peasants > 8) {
    for (const b of trainers) {
      if (b.queue.length >= 2) continue;
      const opts = BUILDINGS[b.type].train!.map((id) => UNITS[id]).filter((u) => {
        if (!sim.canAfford(t.id, u.cost)) return false;
        if (u.role === 'siege' && (P.siege < 0.35 || mins < 9)) return false;
        if (u.id === 'engineer') return false;
        return true;
      });
      if (!opts.length) continue;
      const cnt: Record<string, number> = {};
      for (const u of army) cnt[u.type] = (cnt[u.type] || 0) + 1;
      let bestId = '', bs = -1;
      for (const u of opts) {
        const have = cnt[u.id] || 0;
        let w = u.role === 'melee' ? 1.0 : u.role === 'ranged' ? 0.85 : u.role === 'cav' ? 0.55 * P.aggr + 0.2
          : u.id === 'ram' ? 0.55 : u.id === 'catapult' ? 0.45 : u.id === 'ladderman' ? 0.35 : u.id === 'ballista' ? 0.15 : 0.1;
        if (u.id === 'knight') w *= 0.45;
        if (u.id === 'assassin') w *= 0.45 * P.aggr + 0.15;
        if (u.id === 'firethrower') w *= 0.45;
        if (u.id === 'slave') w *= 0.3;
        const s = (w * 3) / (1 + have) + Math.random() * 0.25;
        if (s > bs) { bs = s; bestId = u.id; }
      }
      if (bestId) sim.queueUnit(t.id, b.id, bestId);
    }
  }

  // Expansion
  if (t.personality === 'expansionist' && R.gold > 480 && time - a.expandT > 180) {
    a.expandT = time; sim.expand(t.id);
  }

  // War FSM
  armyLogic(sim, t, a, army, kc);
}

function planWalls(sim: Sim, t: Team, a: AiState, kc: { x: number; z: number }) {
  const D = a.D, cx = Math.floor(kc.x), cz = Math.floor(kc.z);
  const out: NonNullable<AiState['walls']> = [];
  let ex = sim.N / 2, ez = sim.N / 2, bd = 1e9;
  for (const o of sim.teams) if (o.id !== t.id && o.alive) {
    const kb = sim.keepOf(o.id);
    if (kb) { const c = sim.center(kb), d = Math.hypot(c.x - kc.x, c.z - kc.z); if (d < bd) { bd = d; ex = c.x; ez = c.z; } }
  }
  const dx = ex - kc.x, dz = ez - kc.z, horiz = Math.abs(dx) > Math.abs(dz);
  const gates: [number, number][] = horiz
    ? [[dx > 0 ? cx + D - 1 : cx - D, cz - 1], [dx > 0 ? cx - D : cx + D - 1, cz - 1]]
    : [[cx - 1, dz > 0 ? cz + D - 1 : cz - D], [cx - 1, dz > 0 ? cz - D : cz + D - 1]];
  for (const g of gates) out.push({ type: 'gate', x: g[0], z: g[1], turn: 0, done: false });
  for (const [sx, sz] of [[-D, -D], [D, -D], [-D, D], [D, D]]) out.push({ type: 'turret', x: cx + sx, z: cz + sz, turn: 0, done: false });
  for (const g of gates) {
    const o = horiz ? [[g[0], g[1] - 4], [g[0], g[1] + 5]] : [[g[0] - 4, g[1]], [g[0] + 5, g[1]]];
    for (const p of o) out.push({ type: P_TOWER(t), x: p[0], z: p[1], turn: 0, done: false });
  }
  for (let i = -D; i <= D; i++) {
    out.push({ type: 'wall', x: cx + i, z: cz - D, turn: 0, done: false });
    out.push({ type: 'wall', x: cx + i, z: cz + D, turn: 0, done: false });
  }
  for (let i = -D + 1; i < D; i++) {
    out.push({ type: 'wall', x: cx - D, z: cz + i, turn: 0, done: false });
    out.push({ type: 'wall', x: cx + D, z: cz + i, turn: 0, done: false });
  }
  return out;
}
const P_TOWER = (t: Team) => (t.personality === 'defensive' ? 'tower' : t.personality === 'aggressive' ? 'turret' : 'lookout');
function strengthOf(sim: Sim, team: number) { return sim.calcStats(team).strength; }

function armyLogic(sim: Sim, t: Team, a: AiState, army: Unit[], kc: { x: number; z: number }) {
  const P = PERSONALITIES[t.personality!], time = sim.time;
  const fighters = army.filter((u) => UNITS[u.type].role !== 'engineer' || UNITS[u.type].ladder || u.type === 'tunneler');
  if (a.mode === 'attack') {
    const tgt = sim.teams[a.target];
    if (!tgt || !tgt.alive || t.rel[a.target] !== 'war') {
      a.mode = 'build'; sim.orderMove(fighters.map((u) => u.id), kc.x + 3, kc.z + 3, 'move'); return;
    }
    if (fighters.length < a.launched * 0.3) {
      a.mode = 'build'; sim.orderMove(fighters.map((u) => u.id), kc.x + 3, kc.z + 3, 'retreat');
      sim.say(`${t.name} نیروهایش را عقب کشید.`, 'info');
      return;
    }
    const tk = sim.keepOf(a.target), gc = centroid(fighters);
    for (const u of fighters) {
      if ((u.mode === 'idle' || u.order === 'guard') && !u.tgtU && !u.tgtB) {
        let dest = tk ? sim.center(tk) : gc;
        const near = sim.nearestEnemyBuilding(u, 30, (b) => (b.id === tgt.keep ? 4 : 0) + (BUILDINGS[b.type].kind === 'tower' ? -3 : 0));
        if (near && Math.random() < 0.6) dest = sim.center(near);
        u.order = 'amove'; u.ox = dest.x; u.oz = dest.z; u.mode = 'move'; sim.goTo(u, dest.x, dest.z);
      }
    }
    return;
  }
  if (a.mode !== 'build') return;
  const foes = sim.teams.filter((o) => o.id !== t.id && o.alive && t.rel[o.id] === 'war');
  if (!foes.length) return;
  const mine = army.filter((u) => UNITS[u.type].role !== 'engineer').length;
  const need = P.wave * (sim.diff === 0 ? 1.35 : sim.diff === 2 ? 0.85 : 1);
  const minTime = 240 + 200 * (1 - P.aggr);
  let best: Team | null = null, bs = -1e9;
  const myS = strengthOf(sim, t.id);
  for (const o of foes) {
    const ks = sim.keepOf(o.id); if (!ks) continue;
    const c = sim.center(ks), dist = Math.hypot(c.x - kc.x, c.z - kc.z);
    const ratio = myS / Math.max(5, strengthOf(sim, o.id));
    const s = ratio * 2 - dist / 40 + (o.human ? 0.5 * P.aggr : 0);
    if (s > bs) { bs = s; best = o; }
  }
  if (!best) return;
  const ratio = myS / Math.max(5, strengthOf(sim, best.id));
  const go = (mine >= need && time > minTime && ratio > 0.55)
    || (t.personality === 'opportunist' && mine >= need * 0.6 && ratio > 1.75 && time > minTime * 0.7);
  if (go) {
    a.mode = 'attack'; a.target = best.id; a.launched = fighters.length; a.launchT = time;
    const tk = sim.keepOf(best.id)!, c = sim.center(tk);
    sim.orderMove(fighters.map((u) => u.id), c.x, c.z, 'amove');
    if (best.human) {
      sim.say(`⚠ ${t.name} با ${fighters.length} نیرو به سمت قلعه شما یورش آورد!`, 'bad');
      sim.emit({ type: 'horn', x: kc.x, z: kc.z });
      sim.emit({ type: 'alert', x: kc.x, z: kc.z });
    }
  }
}
function centroid(us: Unit[]) {
  let x = 0, z = 0; for (const u of us) { x += u.x; z += u.z; }
  const n = Math.max(1, us.length); return { x: x / n, z: z / n };
}

// ───────────────────────── diplomacy (war / peace / trade / ally!) ─────────────────────────
export type DipAction = 'peace' | 'gift' | 'trade' | 'ally' | 'war';
export function diplomacy(sim: Sim, from: number, to: number, action: DipAction): string {
  const me = sim.teams[from], ai = sim.teams[to];
  if (!ai?.alive) return 'این فرمانروا دیگر وجود ندارد';
  const P = PERSONALITIES[ai.personality!], rel = me.rel[to];
  const fav = ai.favor[from] ?? 22;
  const ratio = strengthOf(sim, from) / Math.max(5, strengthOf(sim, to));
  if (action === 'gift') {
    if (me.res.gold < 100) return 'برای هدیه ۱۰۰ طلا لازم است';
    me.res.gold -= 100; ai.res.gold += 100;
    ai.favor[from] = Math.min(100, fav + 18);
    me.favor[to] = ai.favor[from];
    return `${ai.name} هدیه را پذیرفت (اعتماد: ${Math.round(ai.favor[from])})`;
  }
  if (action === 'war') {
    me.rel[to] = ai.rel[from] = 'war';
    ai.favor[from] = Math.max(0, fav - 35);
    me.favor[to] = ai.favor[from];
    return `به ${ai.name} اعلام جنگ شد!`;
  }
  if (action === 'peace') {
    if (rel !== 'war') return 'هم‌اکنون در صلح هستید';
    const score = P.peace * 1.15 + fav / 95 + (ratio > 1.2 ? 0.38 : -0.08) - (sim.time < 220 ? 0 : P.aggr * 0.25);
    if (score > 0.9) {
      me.rel[to] = ai.rel[from] = 'peace';
      return `${ai.name} پیمان صلح را پذیرفت`;
    }
    return `${ai.name} صلح را رد کرد (${score > 0.65 ? 'ابتدا هدیه بفرستید' : 'خواهان نبرد است'})`;
  }
  if (action === 'trade') {
    if (rel === 'war') return 'ابتدا صلح کنید';
    if (rel === 'trade' || rel === 'ally') return 'تجارت هم‌اکنون فعال است';
    if (me.res.gold < 100) return 'برای پیمان تجاری ۱۰۰ طلا لازم است';
    if (fav < 28) return 'اعتماد کافی نیست؛ هدیه بفرستید';
    me.res.gold -= 100;
    me.rel[to] = ai.rel[from] = 'trade';
    ai.favor[from] = Math.min(100, fav + 8);
    me.favor[to] = ai.favor[from];
    return 'پیمان تجاری امضا شد (+۱۳ طلا در دقیقه)';
  }
  if (action === 'ally') {
    if (rel === 'war') return 'ابتدا صلح کنید';
    if (rel === 'ally') return 'هم‌اکنون متحد نظامی هستید';
    if (me.res.gold < 250) return 'برای اتحاد نظامی ۲۵۰ طلا لازم است';
    if (fav < 58) return `اعتماد کافی نیست (${Math.round(fav)}/۵۸ — هدیه بفرستید)`;
    me.res.gold -= 250;
    me.rel[to] = ai.rel[from] = 'ally';
    ai.favor[from] = Math.min(100, fav + 15);
    me.favor[to] = ai.favor[from];
    // Check allied victory
    if (sim.teams.every((x) => x.human || !x.alive || sim.teams[0].rel[x.id] === 'ally')) {
      sim.state = 'won';
      sim.emit({ type: 'victory', x: 0, z: 0 });
    }
    return `اتحاد نظامی با ${ai.name} برقرار شد! (+۱۸ طلا/دقیقه و اعزام نیروی کمکی)`;
  }
  return '';
}

export function diplomacyTick(sim: Sim) {
  for (const ai of sim.teams) {
    if (ai.human || !ai.alive) continue;
    const P = PERSONALITIES[ai.personality!];
    for (const o of sim.teams) {
      if (o.id === ai.id || !o.alive || ai.rel[o.id] === 'war' || ai.rel[o.id] === 'ally' || ai.rel[o.id] === undefined) continue;
      const ratio = strengthOf(sim, o.id) / Math.max(5, strengthOf(sim, ai.id));
      if (ratio < 0.38 && Math.random() < 0.018 * P.aggr && sim.time > 420) {
        ai.rel[o.id] = o.rel[ai.id] = 'war';
        if (o.human) {
          sim.say(`⚠ ${ai.name} پیمان صلح را شکست و اعلام جنگ کرد!`, 'bad');
          sim.emit({ type: 'horn', x: 0, z: 0 });
        }
      }
    }
  }
}
export type { Building, Res };
