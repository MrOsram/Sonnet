// Headless simulation & v4 mechanics verification:
//   npx esbuild tools/sim-test.ts --bundle --platform=node --outfile=/tmp/simtest.cjs && node /tmp/simtest.cjs
import { Sim } from '../src/game/sim';
import { aiHook, autoKingdomHook, diplomacy, diplomacyTick, executeKingdomAction, getKingdomSnapshot } from '../src/game/ai';
import { KingBrain } from '../src/game/brain';
import { BUILDINGS, RES, UNITS } from '../src/game/data';
import { migrate, pack, unpack } from '../src/game/save';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

// 1. Showcase scene check
const showcase = Sim.createShowcase(4242);
assert(showcase.B.size >= 10, `showcase should build citadel (got ${showcase.B.size})`);
for (let i = 0; i < 60; i++) showcase.step(0.1);
console.log('✓ showcase OK:', showcase.B.size, 'buildings,', showcase.U.size, 'units');

// 2. 20-minute 3-faction skirmish with fair local AI + caravan roads
const sim = Sim.create({ seed: 1234, size: 96, enemies: 2, diff: 1 });
sim.hooks.push(aiHook);
let roadTiles = 0;
for (let i = 0; i < sim.map.road.length; i++) if (sim.map.road[i] > 80) roadTiles++;
assert(roadTiles > 40, `expected caravan roads between keeps (got ${roadTiles})`);
assert(sim.st[0].army >= 4, 'player starts with starter garrison');

const sx = sim.map.starts[0].x, sz = sim.map.starts[0].z;
for (const t of ['woodcutter', 'farm', 'well', 'mill', 'bakery', 'quarry', 'hopsfarm', 'brewery', 'inn', 'barracks', 'mercenary', 'hovel', 'hovel']) {
  for (let i = 0; i < 400; i++) {
    const x = sx + Math.round((Math.random() - 0.5) * 38), z = sz + Math.round((Math.random() - 0.5) * 38);
    if (sim.canPlace(0, t, x, z, 0).ok) { sim.place(0, t, x, z, 0); break; }
  }
}

const t0 = Date.now();
for (let s = 0; s < 60 * 20; s++) {
  for (let f = 0; f < 10; f++) sim.step(0.1);
  if (s % 30 === 0) diplomacyTick(sim);
  if (s % 300 === 0) {
    console.log(`t=${s}s`, sim.teams.map((tm) =>
      `${tm.name}: pop ${sim.st[tm.id].peasants}/${sim.st[tm.id].housing} army ${sim.st[tm.id].army} pop% ${tm.popularity.toFixed(0)} g:${tm.res.gold.toFixed(0)} w:${tm.res.wood.toFixed(0)} bld:${sim.st[tm.id].buildings} (${tm.ai?.mode ?? 'human'})`,
    ).join(' | '));
  }
}
const simMs = Date.now() - t0;

// Validate zero NaN values across teams, buildings, and units
for (const tm of sim.teams) {
  assert(Number.isFinite(tm.popularity), `team ${tm.id} popularity NaN`);
  for (const r of RES) assert(Number.isFinite(tm.res[r]) && tm.res[r] >= 0, `team ${tm.id} res ${r} invalid: ${tm.res[r]}`);
  assert(sim.st[tm.id].popParts && Number.isFinite(sim.st[tm.id].popParts.base), 'popParts missing');
}
for (const u of sim.U.values()) {
  assert(Number.isFinite(u.x) && Number.isFinite(u.z) && Number.isFinite(u.hp), `unit ${u.id} NaN`);
}
for (const b of sim.B.values()) {
  assert(Number.isFinite(b.hp) && Number.isFinite(b.prog), `building ${b.id} NaN`);
}
// Verify AI hovel cap prevents spam
for (const tid of [1, 2]) {
  let hovels = 0;
  for (const b of sim.B.values()) if (b.team === tid && b.type === 'hovel') hovels++;
  assert(hovels <= 22, `AI ${tid} hovel spam detected: ${hovels}`);
}
console.log(`✓ 20-min skirmish OK in ${simMs}ms | units=${sim.U.size} bld=${sim.B.size} roads=${roadTiles} state=${sim.state}`);

// 3. Save pack/unpack checksum + road + offline catch-up + v1->v4 migration
const aliveBefore = [...sim.U.values()].filter((u) => u.mode !== 'dead').length;
const packed = pack(sim);
const reloaded = unpack(packed);
assert(reloaded.B.size === sim.B.size && reloaded.U.size === aliveBefore, `save round-trip count mismatch (${reloaded.U.size} vs ${aliveBefore})`);
let reloadedRoads = 0;
for (let i = 0; i < reloaded.map.road.length; i++) if (reloaded.map.road[i] > 80) reloadedRoads++;
assert(reloadedRoads === roadTiles, 'road tiles not preserved in save');
for (let i = 0; i < 60; i++) reloaded.step(0.1);

const offSim = Sim.createShowcase(99);
const off1 = offSim.simulateOffline(3600);
const offCap = offSim.simulateOffline(3600 * 48);
assert(offCap.seconds <= 3600 * 8, `offline catch-up must cap at 8h (got ${offCap.seconds})`);
console.log(`✓ save/load OK (${packed.length} bytes) | 1h offline delta:`, JSON.stringify(off1.delta));

// v1 -> v4 migration test
const rawV1 = sim.toJSON();
rawV1.v = 1;
for (const tm of rawV1.teams) { delete tm.penalty; delete tm.penaltyT; delete tm.res.hops; delete tm.res.ale; }
for (const b of rawV1.buildings) { delete b.queue; delete b.shut; delete b.burn; delete b.ladderUntil; delete b.pitchFire; }
for (const u of rawV1.units) { delete u.ladderCd; delete u.armorBonus; delete u.kills; delete u.stance; delete u.atkT; }
const migrated = Sim.fromJSON(migrate(rawV1));
assert(migrated.teams[0].res.hops === 0 && migrated.teams[0].res.ale === 0, 'v1->v4 hops/ale migration failed');
console.log('✓ v1 -> v4 save migration OK');

// 4. New v4 mechanics: cancelQueue, setStance, killingpit, pitchditch chain fire, oilsmelter
const m = Sim.create({ seed: 77, size: 64, enemies: 1, diff: 1 });
m.teams[0].res.gold = 2000;
m.teams[0].res.wood = 1000;
m.teams[0].res.stone = 1000;
const k0 = m.keepOf(0)!;
const bar = m.placeRaw(0, 'barracks', k0.x + 5, k0.z, 0, true)!;
assert(!!bar, 'place barracks');
const goldBefore = m.teams[0].res.gold;
assert(m.queueUnit(0, bar.id, 'maceman'), 'queue maceman');
assert(m.teams[0].res.gold < goldBefore, 'gold deducted on queue');
assert(m.cancelQueue(0, bar.id, 0), 'cancelQueue maceman');
assert(m.teams[0].res.gold === goldBefore, 'cancelQueue must refund 100% gold');

const trap = m.placeRaw(0, 'killingpit', k0.x - 4, k0.z, 0, true)!;
const e1 = m.spawnUnit('spearman', 1, trap.x + 0.5, trap.z + 0.5);
const hpBeforeTrap = e1.hp;
for (let i = 0; i < 8; i++) m.step(0.1);
assert(e1.hp < hpBeforeTrap, `killingpit should damage enemy (${hpBeforeTrap} -> ${e1.hp})`);

const p1 = m.placeRaw(0, 'pitchditch', k0.x - 6, k0.z + 3, 0, true)!;
const p2 = m.placeRaw(0, 'pitchditch', k0.x - 5, k0.z + 3, 0, true)!;
const e2 = m.spawnUnit('swordsman', 1, p2.x + 0.5, p2.z + 0.5);
const hpBeforePitch = e2.hp;
m.ignitePitch(p1.x + 0.5, p1.z + 0.5, 2.2);
for (let i = 0; i < 15; i++) m.step(0.1);
assert(p1.pitchFire > 0 && p2.pitchFire > 0, 'pitch ditch must chain-ignite neighbor');
assert(e2.hp < hpBeforePitch, 'burning pitch ditch must damage enemy');

const oil = m.placeRaw(0, 'oilsmelter', k0.x + 1, k0.z + 5, 0, true)!;
const twr = m.placeRaw(0, 'tower', k0.x + 3, k0.z + 5, 0, true)!;
assert(!!oil && !m.hasOilBoost(twr), 'unmanned oilsmelter should not boost yet');
m.assignJobs(0);
assert(m.hasOilBoost(twr), 'manned oilsmelter should boost adjacent tower');

const uSt = m.spawnUnit('arabian', 0, k0.x, k0.z + 5);
m.setStance([uSt.id], 'hold');
assert(uSt.stance === 'hold', 'setStance failed');
console.log('✓ v4 mechanics OK: cancelQueue, setStance, killingpit, pitchditch chain-fire, oilsmelter');

// 5. Diplomacy gift favor sync + alliance victory
const d = Sim.create({ seed: 9, size: 64, enemies: 1, diff: 1, personalities: ['economic'] });
d.teams[0].res.gold = 3000;
diplomacy(d, 0, 1, 'gift');
assert(d.teams[0].favor[1] === d.teams[1].favor[0] && d.teams[0].favor[1] > 0, 'favor should sync on both teams');
for (let i = 0; i < 4; i++) diplomacy(d, 0, 1, 'gift');
diplomacy(d, 0, 1, 'peace');
assert(d.teams[0].rel[1] === 'peace', `expected peace, got ${d.teams[0].rel[1]}`);
diplomacy(d, 0, 1, 'trade');
assert(d.teams[0].rel[1] === 'trade', `expected trade, got ${d.teams[0].rel[1]}`);
diplomacy(d, 0, 1, 'ally');
assert(d.teams[0].rel[1] === 'ally' && d.state === 'won', 'alliance with last AI should win game');
console.log('✓ diplomacy & alliance victory OK');

// 6. Combat & siege keep destruction check (incl. tunneler + ram)
const a = Sim.create({ seed: 5, size: 64, enemies: 1, diff: 1 });
const ks = a.keepOf(1)!;
const ids: number[] = [];
for (let i = 0; i < 12; i++) {
  const ut = i % 4 === 0 ? 'archer' : i % 4 === 1 ? 'tunneler' : i % 4 === 2 ? 'assassin' : 'swordsman';
  const u = a.spawnUnit(ut, 0, a.map.starts[1].x - 6 + i * 0.3, a.map.starts[1].z + 6);
  ids.push(u.id);
}
const ram = a.spawnUnit('ram', 0, a.map.starts[1].x - 6, a.map.starts[1].z + 8);
ids.push(ram.id);
a.orderMove(ids, ks.x + 1, ks.z + 1, 'amove');
for (let i = 0; i < 600; i++) a.step(0.1);
assert(a.state === 'won', `expected siege victory, got ${a.state} (keep hp=${a.B.get(ks.id)?.hp})`);
console.log(`✓ siege & keep destruction OK (${Object.keys(BUILDINGS).length} buildings, ${Object.keys(UNITS).length} unit types verified)`);

// 7. v5 Single-Kingdom Center-Keep Autonomous Living World + Royal Chat Veto/Persuasion
(async () => {
  const solo = Sim.create({ seed: 7777, size: 76, enemies: 0, diff: 1 });
  solo.hooks.push(autoKingdomHook, aiHook);
  assert(solo.teams.length === 1, 'solo mode must have exactly 1 kingdom');
  assert(solo.map.starts[0].x === 38 && solo.map.starts[0].z === 38, `keep must be centered at (38,38), got (${solo.map.starts[0].x},${solo.map.starts[0].z})`);
  assert(solo.map.oases.length >= 4, `expected >=4 surrounding oases, got ${solo.map.oases.length}`);
  const king = [...solo.U.values()].find((u) => u.type === 'king' && u.team === 0);
  assert(!!king, 'physical King unit must spawn in solo mode');
  const startBuildings = solo.B.size;

  // Simulate 10 minutes of pure autonomous living city-building (zero manual clicks!)
  for (let s = 0; s < 60 * 10; s++) {
    for (let f = 0; f < 10; f++) solo.step(0.1);
  }
  assert(solo.state === 'playing', `solo mode must stay playing (got ${solo.state})`);
  assert(solo.B.size > startBuildings + 10, `autonomous builders should erect >10 new buildings (start=${startBuildings}, now=${solo.B.size})`);

  // Test Royal Chat equal-power domains, VETO, rude push rejection, and logical persuasion overturning VETO!
  const brain = new KingBrain({ aiEnabled: false }); // deterministic local logical brain test
  const snap1 = getKingdomSnapshot(solo);

  // (a) Player's domain (soldiers) -> APPROVED & executed
  const rMil = await brain.sendPlayerMessage('۳ کماندار جدید آموزش بده', snap1, solo.time);
  assert(rMil.verdict === 'APPROVED' || rMil.verdict === 'COMPROMISE', `expected military request approved, got ${rMil.verdict}`);
  assert(rMil.domain === 'player', `expected player domain, got ${rMil.domain}`);
  assert(rMil.actions.some((x) => x.type === 'recruit'), 'expected recruit action');
  for (const act of rMil.actions) executeKingdomAction(solo, act);

  // (b) King's domain (raise tax without reason) -> VETOED!
  solo.teams[0].res.gold = Math.max(solo.teams[0].res.gold, 420);
  solo.teams[0].popularity = 58;
  const rTax = await brain.sendPlayerMessage('مالیات مردم را زیاد کن', getKingdomSnapshot(solo), solo.time);
  assert(rTax.verdict === 'VETOED', `expected tax hike vetoed, got ${rTax.verdict}`);
  assert(rTax.domain === 'king', `expected king domain, got ${rTax.domain}`);
  assert(rTax.actions.length === 0, 'vetoed decision must NOT execute actions');
  assert(!!brain.pendingVeto, 'veto must become pendingVeto');
  const prevRespect = brain.respect;

  // (c) Rude/illogical push -> STAYS VETOED and drops respect!
  const rRude = await brain.sendPlayerMessage('چون من گفتم! مهم نیست دستور میدم!', getKingdomSnapshot(solo), solo.time);
  assert(rRude.verdict === 'VETOED', `rude push must remain vetoed, got ${rRude.verdict}`);
  assert(brain.respect < prevRespect, 'rude push must decrease respect');

  // (d) Strong logical argument + balanced welfare trade-off -> OVERTURNS VETO & EXECUTES!
  solo.teams[0].res.bread += 60;
  const rPersuade = await brain.sendPlayerMessage(
    'چون برای توسعه بازار، حصار و امنیت آینده شهر به درآمد پایدار نیاز داریم، بیایید موقتاً مالیات را بالا ببریم و در عوض جیره مردم را بیشتر کنیم و یک جشن بگیریم تا رضایت حفظ شود.',
    getKingdomSnapshot(solo),
    solo.time,
  );
  assert(rPersuade.verdict === 'APPROVED' || rPersuade.verdict === 'COMPROMISE', `logical persuasion should overturn veto, got ${rPersuade.verdict}`);
  assert(rPersuade.vetoOverturned === true, 'expected vetoOverturned=true');
  assert(brain.pendingVeto === null, 'pendingVeto should clear after overturn');
  assert(rPersuade.actions.some((x) => x.type === 'tax'), 'overturned veto must include tax action');
  for (const act of rPersuade.actions) executeKingdomAction(solo, act);
  assert(solo.teams[0].tax >= 3, `expected executed tax level >= 3, got ${solo.teams[0].tax}`);

  // (e) Fortify wall ring + Royal Festival + Save/Load roundtrip
  const fort = executeKingdomAction(solo, { type: 'fortify', segments: 8 });
  assert(fort.ok, 'fortify command should succeed');
  const fest = executeKingdomAction(solo, { type: 'festival' });
  assert(fest.ok, 'festival should execute when gold >= 90');
  const round = unpack(pack(solo));
  assert(round.teams.length === 1 && round.B.size === solo.B.size, 'solo save/load roundtrip mismatch');

  const finalSnap = getKingdomSnapshot(solo);
  assert(finalSnap.wallsBuilt >= 20, `expected symmetrical fortress walls built (>=20), got ${finalSnap.wallsBuilt}`);
  console.log(`✓ v5 solo autonomous kingdom + Royal Chat VETO/persuasion OK: ${finalSnap.buildingsTotal} bld + ${finalSnap.wallsBuilt} walls, era="${finalSnap.eraName}", pop=${finalSnap.pop}/${finalSnap.cap}, army=${finalSnap.army}, respect=${brain.respect}`);
})().catch((e) => { console.error(e); process.exit(1); });
