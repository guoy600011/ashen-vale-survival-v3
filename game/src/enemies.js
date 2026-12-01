// The night's teeth: wolves, and the brute that answers a fence. Both come
// with the dark and hunt the forager; the difference is what stops them.
// A wolf circles the firelight and is scared off by a torch. A brute walks
// straight through the light, and where a wolf goes around a palisade, a
// brute goes through it — two smashes and the segment is splinters.
import { BRUTE, CAMP, FENCE, PLAYER, WOLF, WORLD } from './config.js';
import { range } from './random.js';

export function createWolves() {
  return [];
}

/** How many wolves the night calls: more each night, never a flood. */
export function wolvesForNight(day) {
  return Math.min(2 + day, 6);
}

/** How many brutes the night sends: none on the first night, one on the
 *  second, two on the third. The fence is the answer to the wolves; the
 *  brute is the answer to the fence. */
export function brutesForNight(day) {
  return Math.max(0, day - 1);
}

function spawnAtEdge(wolves, world, rng, make) {
  const edge = Math.floor(rng() * 4);
  let x;
  let y;
  if (edge === 0) {
    x = range(rng, 100, WORLD.width - 100);
    y = 60;
  } else if (edge === 1) {
    x = range(rng, 100, WORLD.width - 100);
    y = WORLD.height - 60;
  } else if (edge === 2) {
    x = 60;
    y = range(rng, 100, WORLD.height - 100);
  } else {
    x = WORLD.width - 60;
    y = range(rng, 100, WORLD.height - 100);
  }
  wolves.push(make(x, y, rng));
}

function makeWolf(x, y, rng) {
  return {
    kind: 'wolf',
    x,
    y,
    hp: WOLF.hp,
    radius: WOLF.radius,
    angle: 0,
    biteTimer: 0,
    gnawTimer: 0,
    // stalk: circle the prey at range; charge: run it down; flee: fire won.
    mode: 'stalk',
    stalkAngle: rng() * Math.PI * 2,
    flash: 0,
    step: rng() * 10,
  };
}

function makeBrute(x, y, rng) {
  return {
    kind: 'brute',
    x,
    y,
    hp: BRUTE.hp,
    radius: BRUTE.radius,
    angle: 0,
    biteTimer: 0,
    smashTimer: 0,
    // A brute has no stalk: it walks at the forager and smashes whatever
    // stands between them.
    mode: 'charge',
    stalkAngle: 0,
    flash: 0,
    step: rng() * 10,
  };
}

export function spawnWolves(wolves, world, rng, count) {
  for (let i = 0; i < count; i += 1) spawnAtEdge(wolves, world, rng, makeWolf);
}

export function spawnBrutes(wolves, world, rng, count) {
  for (let i = 0; i < count; i += 1) spawnAtEdge(wolves, world, rng, makeBrute);
}

/** Put a brute at an exact spot: the screenshot scenes stage one where the
 *  frame can see it. It is a real brute and hunts by the real rules from
 *  the moment it is placed. */
export function placeBrute(wolves, x, y, rng) {
  wolves.push(makeBrute(x, y, rng));
}

function distToFire(x, y) {
  return Math.hypot(x - CAMP.x, y - CAMP.y);
}

/** The fence in the way of a step to (x, y), or null when the way is open.
 *  A segment is a short wall; its blocking circle covers its length. */
export function fenceBlocking(fences, x, y) {
  for (const f of fences) {
    if (f.hp <= 0) continue;
    const dx = x - f.x;
    const dy = y - f.y;
    if (dx * dx + dy * dy < FENCE.blockRadius * FENCE.blockRadius) return f;
  }
  return null;
}

/** Chew or smash the fence in front of `enemy`, one hit per cooldown. */
function attackFence(enemy, fence, dt) {
  if (enemy.kind === 'brute') {
    enemy.smashTimer -= dt;
    if (enemy.smashTimer <= 0) {
      enemy.smashTimer = BRUTE.smashCooldown;
      fence.hp -= BRUTE.smashDamage;
    }
    return;
  }
  enemy.gnawTimer -= dt;
  if (enemy.gnawTimer <= 0) {
    enemy.gnawTimer = WOLF.gnawCooldown;
    fence.hp -= WOLF.gnawDamage;
  }
}

/** Walk toward (tx, ty) unless a fence stands in the step; then work on
 *  the fence instead. Returns true when the step was taken. */
function stepToward(enemy, tx, ty, speed, dt, fences) {
  const dx = tx - enemy.x;
  const dy = ty - enemy.y;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = enemy.x + (dx / dist) * speed * dt;
  const ny = enemy.y + (dy / dist) * speed * dt;
  const fence = fenceBlocking(fences, nx, ny);
  if (fence) {
    attackFence(enemy, fence, dt);
    enemy.angle = Math.atan2(dy, dx);
    return false;
  }
  enemy.x = nx;
  enemy.y = ny;
  enemy.angle = Math.atan2(dy, dx);
  return true;
}

/** One enemy, one step: stalk the fire's edge, charge the forager, bite —
 *  or stop at a fence and work on it. `fences` is the palisade list. */
export function tickWolf(wolf, player, world, dt, rng, fences = []) {
  wolf.step += dt * 8;
  if (wolf.flash > 0) wolf.flash -= dt;
  if (wolf.biteTimer > 0) wolf.biteTimer -= dt;
  const dx = player.x - wolf.x;
  const dy = player.y - wolf.y;
  const dist = Math.hypot(dx, dy) || 1;

  if (wolf.mode === 'flee') {
    stepToward(wolf, wolf.x + (wolf.x - player.x), wolf.y + (wolf.y - player.y), WOLF.speed * 1.4, dt, []);
    if (dist > 700) wolf.hp = 0;
    return null;
  }

  if (wolf.kind === 'brute') return tickBrute(wolf, player, dt, dist, fences);

  const fireDist = distToFire(wolf.x, wolf.y);
  // From day 3 the wolves are hungrier and push into the glow.
  const shyLine = CAMP.fireRadius + (world.day >= 3 ? WOLF.hungryPush : 0);
  const torchDist = player.torches > 0 ? dist : Infinity;
  const scared = fireDist < shyLine || torchDist < WOLF.torchShy;

  if (scared && dist > 90) {
    // Circle the light, looking for a gap.
    wolf.mode = 'stalk';
    wolf.stalkAngle += dt * 0.6;
    const tx = player.x + Math.cos(wolf.stalkAngle) * (shyLine + 30);
    const ty = player.y + Math.sin(wolf.stalkAngle) * (shyLine + 30);
    stepToward(wolf, tx, ty, WOLF.speed, dt, fences);
    return null;
  }
  // Close enough to charge, or already on her.
  wolf.mode = dist < WOLF.chargeRange ? 'charge' : 'stalk';
  const speed = wolf.mode === 'charge' ? WOLF.chargeSpeed : WOLF.speed;
  stepToward(wolf, player.x, player.y, speed, dt, fences);
  if (dist < wolf.radius + PLAYER.radius + 4 && wolf.biteTimer <= 0) {
    wolf.biteTimer = WOLF.biteCooldown;
    return 'bite';
  }
  return null;
}

/** The brute's step: no circling, no fear of light. It walks at the
 *  forager; a fence in its path gets smashed, then it bites. */
function tickBrute(brute, player, dt, dist, fences) {
  brute.mode = dist < BRUTE.chargeRange ? 'charge' : 'stalk';
  const speed = brute.mode === 'charge' ? BRUTE.chargeSpeed : BRUTE.speed;
  stepToward(brute, player.x, player.y, speed, dt, fences);
  if (dist < brute.radius + PLAYER.radius + 4 && brute.biteTimer <= 0) {
    brute.biteTimer = BRUTE.biteCooldown;
    return 'bite';
  }
  return null;
}

/** How hard this enemy bites: a wolf snaps, a brute mauls. */
export function biteDamageOf(enemy) {
  return enemy.kind === 'brute' ? BRUTE.biteDamage : WOLF.biteDamage;
}

/** A hatchet swing: every enemy inside the arc takes the hit. */
export function swingAt(wolves, player) {
  let hits = 0;
  for (const w of wolves) {
    const dx = w.x - player.x;
    const dy = w.y - player.y;
    const dist = Math.hypot(dx, dy);
    if (dist > PLAYER.attackRange + w.radius) continue;
    let da = Math.atan2(dy, dx) - player.angle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    if (Math.abs(da) > PLAYER.attackArc / 2) continue;
    w.hp -= PLAYER.attackDamage;
    w.flash = 0.18;
    hits += 1;
    if (w.hp <= 0) continue;
    // A hurt wolf breaks off and runs for the trees. A hurt brute does
    // not: it keeps coming, so the swing has to finish the job.
    if (w.kind === 'wolf') w.mode = 'flee';
  }
  return hits;
}

/** Spike traps bite back: a wolf crossing one is hurt and driven off; a
 *  brute takes the wound and keeps walking. */
export function trapCheck(wolves, traps) {
  let hits = 0;
  for (const w of wolves) {
    if (w.hp <= 0) continue;
    for (const t of traps) {
      if (t.used) continue;
      const dx = w.x - t.x;
      const dy = w.y - t.y;
      if (dx * dx + dy * dy < 42 * 42) {
        t.used = true;
        w.hp -= 2;
        w.flash = 0.25;
        if (w.kind === 'wolf') w.mode = 'flee';
        hits += 1;
        break;
      }
    }
  }
  return hits;
}
