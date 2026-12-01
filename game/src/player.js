// The forager: where she stands, what she carries, and what keeps her
// alive. Hunger is the slow threat, thirst the faster one; wolves are the
// fast one.
import { BERRY_HUNGER, CAMP, GATHER, PLAYER, WATER_MAX, WATER_THIRST, WORLD } from './config.js';

export function createPlayer() {
  return {
    x: CAMP.x + 60,
    y: CAMP.y + 40,
    // Facing angle; the hatchet swings where she looks.
    angle: -Math.PI / 2,
    moving: false,
    health: PLAYER.maxHealth,
    hunger: PLAYER.maxHunger,
    thirst: PLAYER.maxThirst,
    sinceHurt: 99,
    attackTimer: 0,
    swing: 0,
    gatherTimer: 0,
    gatherTarget: null,
    // The five things she carries, plus torches lit.
    pack: { wood: 0, stone: 0, berry: 0, fiber: 0, water: 0 },
    torches: 0,
    steps: 0,
  };
}

export function movePlayer(player, dx, dy, dt) {
  const len = Math.hypot(dx, dy);
  if (len < 0.01) {
    player.moving = false;
    return;
  }
  const nx = player.x + (dx / len) * PLAYER.speed * dt;
  const ny = player.y + (dy / len) * PLAYER.speed * dt;
  player.x = Math.max(24, Math.min(WORLD.width - 24, nx));
  player.y = Math.max(24, Math.min(WORLD.height - 24, ny));
  player.angle = Math.atan2(dy, dx);
  player.moving = true;
  player.steps += dt * 9;
}

/** Hunger and thirst tick down; either empty eats health. Returns true while alive. */
export function tickVitals(player, dt) {
  player.hunger = Math.max(0, player.hunger - PLAYER.hungerDrain * dt);
  player.thirst = Math.max(0, player.thirst - PLAYER.thirstDrain * dt);
  player.sinceHurt += dt;
  if (player.hunger <= 0) {
    player.health = Math.max(0, player.health - PLAYER.starveDamage * dt);
  }
  if (player.thirst <= 0) {
    player.health = Math.max(0, player.health - PLAYER.thirstDamage * dt);
  }
  // A fed and watered forager heals; a dry one does not.
  if (player.hunger > 60 && player.thirst > 60 && player.sinceHurt > PLAYER.regenDelay) {
    player.health = Math.min(PLAYER.maxHealth, player.health + PLAYER.regenRate * dt);
  }
  if (player.attackTimer > 0) player.attackTimer -= dt;
  if (player.swing > 0) player.swing -= dt;
  return player.health > 0;
}

export function hurtPlayer(player, damage) {
  player.health = Math.max(0, player.health - damage);
  player.sinceHurt = 0;
  return player.health > 0;
}

export function eatBerry(player) {
  if (player.pack.berry <= 0 || player.hunger >= PLAYER.maxHunger) return false;
  player.pack.berry -= 1;
  player.hunger = Math.min(PLAYER.maxHunger, player.hunger + BERRY_HUNGER);
  return true;
}

/** Drink from the waterskin: one water, a third of the bar back. */
export function drinkWater(player) {
  if (player.pack.water <= 0 || player.thirst >= PLAYER.maxThirst) return false;
  player.pack.water -= 1;
  player.thirst = Math.min(PLAYER.maxThirst, player.thirst + WATER_THIRST);
  return true;
}

/** A gather that finished on `node` banks one unit of its kind. */
export function bankGather(player, node) {
  if (node.kind === 'tree') player.pack.wood += 1;
  else if (node.kind === 'rock') player.pack.stone += 1;
  else if (node.kind === 'bush') player.pack.berry += 1;
  else if (node.kind === 'grass') player.pack.fiber += 1;
  else if (node.kind === 'mushroom') player.pack.berry += 1;
  else if (node.kind === 'water') player.pack.water = Math.min(WATER_MAX, player.pack.water + 1);
}

/** Is `node` close enough to work on? */
export function inGatherRange(player, node) {
  const dx = node.x - player.x;
  const dy = node.y - player.y;
  return dx * dx + dy * dy < GATHER.gatherRange * GATHER.gatherRange;
}
