// The vale itself: what grows where, the campfire at its heart, and the
// clock that turns day into dusk into night. Everything here is built once
// from the seed, then only counts change as the player gathers.
import { CAMP, GATHER, PHASE, WORLD } from './config.js';
import { makeRandom, range } from './random.js';

export const KIND_TREE = 'tree';
export const KIND_ROCK = 'rock';
export const KIND_BUSH = 'bush';
export const KIND_GRASS = 'grass';
export const KIND_MUSHROOM = 'mushroom';

// Phases in order, with the seconds each one lasts.
export const PHASES = [
  { name: 'day', seconds: PHASE.day },
  { name: 'dusk', seconds: PHASE.dusk },
  { name: 'night', seconds: PHASE.night },
  { name: 'dawn', seconds: PHASE.dawn },
];
export const DAY_LENGTH = PHASES.reduce((sum, p) => sum + p.seconds, 0);

export function createWorld(seed) {
  const rng = makeRandom(seed);
  const nodes = [];
  const pond = { x: 420, y: 1180, rx: 230, ry: 130 };
  const clearOf = (x, y, r) => {
    const dx = x - CAMP.x;
    const dy = y - CAMP.y;
    if (dx * dx + dy * dy < r * r) return false;
    const px = (x - pond.x) / pond.rx;
    const py = (y - pond.y) / pond.ry;
    return px * px + py * py > 1.15;
  };
  const scatter = (kind, count, minR, amount, chops) => {
    let placed = 0;
    let guard = 0;
    while (placed < count && guard < count * 40) {
      guard += 1;
      const x = range(rng, 90, WORLD.width - 90);
      const y = range(rng, 90, WORLD.height - 90);
      if (!clearOf(x, y, minR)) continue;
      nodes.push({
        id: nodes.length,
        kind,
        x,
        y,
        size: range(rng, 0.85, 1.25),
        amount,
        maxAmount: amount,
        chops,
        maxChops: chops,
        sway: rng() * Math.PI * 2,
        tint: rng(),
      });
      placed += 1;
    }
  };
  scatter(KIND_TREE, 90, 230, GATHER.treeWood, GATHER.treeChops);
  scatter(KIND_ROCK, 42, 220, GATHER.rockStone, GATHER.rockChops);
  scatter(KIND_BUSH, 36, 220, GATHER.bushBerries, 0);
  scatter(KIND_GRASS, 85, 200, GATHER.grassFiber, 0);
  scatter(KIND_MUSHROOM, 14, 240, 1, 0);

  return {
    seed,
    nodes,
    pond,
    day: 1,
    // Seconds into the current day, 0..DAY_LENGTH.
    time: 6,
    // 0..1 rain strength, drifting slowly; fireflies only read at night.
    rain: 0,
    rainTarget: 0,
    rainTimer: 30,
    embers: [],
    floaters: [],
  };
}

/** The phase the clock is in now, and how far through it (0..1). */
export function phaseAt(world) {
  let t = world.time;
  for (const p of PHASES) {
    if (t < p.seconds) return { name: p.name, through: t / p.seconds };
    t -= p.seconds;
  }
  return { name: 'dawn', through: 1 };
}

/** 0 = deep night, 1 = high noon. Drives sky, light and wolf courage. */
export function daylight(world) {
  const { name, through } = phaseAt(world);
  if (name === 'day') return 0.75 + 0.25 * Math.sin(through * Math.PI);
  if (name === 'dusk') return 0.75 * (1 - through);
  if (name === 'night') return 0;
  return 0.75 * through;
}

export function isNight(world) {
  return phaseAt(world).name === 'night';
}

export function clockLabel(world) {
  const { name } = phaseAt(world);
  const names = { day: 'Day', dusk: 'Dusk', night: 'Night', dawn: 'Dawn' };
  return `${names[name]} ${world.day}`;
}

/** Advance the clock and the weather; returns 'dawn' when a new day begins. */
export function tickWorld(world, dt, rng) {
  world.time += dt;
  let dawned = false;
  if (world.time >= DAY_LENGTH) {
    world.time -= DAY_LENGTH;
    world.day += 1;
    dawned = true;
    // Berry bushes grow one berry back each dawn, never past full.
    for (const n of world.nodes) {
      if (n.kind === KIND_BUSH && n.amount < n.maxAmount) n.amount += GATHER.bushRegrow;
    }
  }
  world.rainTimer -= dt;
  if (world.rainTimer <= 0) {
    world.rainTimer = range(rng, 25, 60);
    world.rainTarget = rng() < 0.35 ? range(rng, 0.3, 0.7) : 0;
  }
  world.rain += (world.rainTarget - world.rain) * Math.min(1, dt * 0.2);
  return dawned;
}

/** Nearest node of any of `kinds` within `maxDist` of (x, y), or null. */
export function nearestNode(world, kinds, x, y, maxDist) {
  let best = null;
  let bestD = maxDist * maxDist;
  for (const n of world.nodes) {
    if (n.amount <= 0 || !kinds.includes(n.kind)) continue;
    const dx = n.x - x;
    const dy = n.y - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

/** How close (x, y) is to the pond, in pond radii: under 1 is in the
 *  water, under ~1.3 is close enough to kneel and fill a waterskin. */
export function pondDistance(world, x, y) {
  const p = world.pond;
  return Math.hypot((x - p.x) / p.rx, (y - p.y) / p.ry);
}

/** Remove what gathering took; returns what the player actually got. */
export function harvest(node, kind) {
  if (kind === 'water') return 1;
  if (kind === KIND_TREE || kind === KIND_ROCK) {
    node.chops -= 1;
    if (node.chops <= 0) node.amount -= 1;
    return 1;
  }
  node.amount -= 1;
  return 1;
}
