// Screenshot scenes: the autopilot plays the real game forward from a
// fresh world, steering the same virtual input a player would use, so every
// frame is what a short game really looks like. Same seed, same frame.
// v2's scenes stage the night's upgrade the way v1 staged its dusk wolf:
// a brute is put where the frame can see it, and from there it hunts by
// the real rules — nothing in the frame is posed by hand.
import { CAMP, GATHER } from './config.js';
import { DAY_LENGTH, nearestNode, phaseAt, pondDistance } from './world.js';
import { eatBerry } from './player.js';
import { placeBrute, spawnWolves } from './enemies.js';
import { canCraft } from './craft.js';

const SCENES = {
  // Midday, day 1: a palisade segment up by the fire, the forager heading
  // back to it with the next armful of wood — and water in the skin.
  day: { day: 1, time: 40, need: { wood: 6, stone: 0, fiber: 0, berry: 2, water: 2 }, crafts: ['fence'], pose: 'defend' },
  // Night 2, six seconds in: two palisade segments by the fire, torch in
  // hand, wolves closing in — and the brute charging the fence line.
  cover: { day: 2, time: 121, need: { wood: 14, stone: 4, fiber: 2, berry: 6, water: 2 }, crafts: ['torch', 'spikes', 'fence', 'fence'], pose: 'defend' },
  // Dusk, day 2: shelter up, spikes set, palisade standing — and the brute
  // walking out of the trees while the light still holds.
  dusk: { day: 2, time: 107, need: { wood: 18, stone: 8, fiber: 2, berry: 8, water: 2 }, crafts: ['torch', 'spikes', 'fence', 'shelter'], pose: 'eat' },
  // Dawn, day 3: the second night survived, a palisade segment still
  // standing where the brute broke itself against it, sun coming up over
  // the vale — and the signal pyre up, its smoke climbing for rescue.
  dawn: { day: 2, time: 183, need: { wood: 30, stone: 12, fiber: 6, berry: 8, water: 2 }, crafts: ['torch', 'spikes', 'fence', 'fence', 'shelter', 'fence', 'pyre'], pose: 'defend' },
  // Win: play the whole game through the third dawn. No screenshot is
  // taken from this scene; the probe watches for the win screen instead.
  // Three palisade segments, raised as the wood comes in, and the signal
  // pyre up before the third night: the first night takes one, the third
  // night has to get through what is left — and dawn brings rescue.
  win: { day: 3, time: 183, need: { wood: 30, stone: 10, fiber: 6, berry: 8, water: 3 }, crafts: ['torch', 'spikes', 'spikes', 'fence', 'shelter', 'pyre', 'fence', 'fence'], pose: 'defend' },
};

/** Install the scene's autopilot on the game; returns { update }. */
export function applyShot(game, name) {
  const scene = SCENES[name] || SCENES.day;
  const virtual = { move: { x: 0, y: 0 }, press: new Set(), prevPress: new Set(), aimAngle: 0, attackNow: false };
  game.input.virtual = virtual;
  let crafted = 0;
  let ate = false;
  // The wait for the forager to come back to the fire is measured in the
  // game's own total clock: the day's clock wraps at midnight, so a wait
  // written against it would never end for a scene late in the day.
  const waitDeadline = (scene.day - 1) * DAY_LENGTH + scene.time + 10;

  const want = (kind) => {
    const p = game.player.pack;
    if (kind === 'wood') return scene.need.wood - p.wood;
    if (kind === 'stone') return scene.need.stone - p.stone;
    if (kind === 'fiber') return scene.need.fiber - p.fiber;
    if (kind === 'berry') return scene.need.berry - p.berry;
    if (kind === 'water') return scene.need.water - p.water;
    return 0;
  };

  /** The kind the pack still lacks most, or null when it is stocked.
   *  Fiber counts double: a single strand gates the torch, and the torch
   *  gates the night. */
  const lacking = () => {
    const order = ['wood', 'stone', 'fiber', 'berry', 'water'];
    let best = null;
    let bestWant = 0;
    for (const k of order) {
      const w = want(k) * (k === 'fiber' || k === 'water' ? 2 : 1);
      if (w > bestWant) {
        bestWant = w;
        best = k;
      }
    }
    return best;
  };

  const nodeKind = (kind) => (kind === 'wood' ? ['tree'] : kind === 'stone' ? ['rock'] : kind === 'fiber' ? ['grass'] : ['bush', 'mushroom']);

  const moveToward = (x, y) => {
    const dx = x - game.player.x;
    const dy = y - game.player.y;
    const d = Math.hypot(dx, dy) || 1;
    virtual.move = { x: dx / d, y: dy / d };
    virtual.aimAngle = Math.atan2(dy, dx);
  };

  const update = () => {
    const { player, world } = game;
    virtual.press = new Set();
    virtual.attackNow = false;
    const phase = phaseAt(world).name;

    // Done when the clock reaches the scene's moment.
    if (world.day >= scene.day && world.time >= scene.time) {
      if (scene.pose === 'eat' && !ate && player.pack.berry > 0) {
        eatBerry(player);
        ate = true;
      }
      if (scene.pose === 'gather-tree') {
        const tree = nearestNode(world, ['tree'], player.x, player.y, 1200);
        if (tree) {
          const d = Math.hypot(tree.x - player.x, tree.y - player.y);
          if (d < GATHER.gatherRange) {
            virtual.move = { x: 0, y: 0 };
            if (!game.gather.node) virtual.press.add('e');
            virtual.aimAngle = Math.atan2(tree.y - player.y, tree.x - player.x);
          } else {
            moveToward(tree.x, tree.y);
          }
        } else {
          moveToward(CAMP.x, CAMP.y);
        }
        // Wait for the channel to actually be mid-swing: the frame is
        // taken the moment shotDone lands, so a bare press shows no bar.
        // Give up waiting after 8s: a late frame beats a dead forager.
        if ((!game.gather.node || game.gather.progress < GATHER.gatherTime * 0.4) && world.time < scene.time + 8) return;
      }
      if (scene.pose === 'defend') {
        // The frame is the fire and what stands by it: the palisade, the
        // brute at its line. Wait until the forager is back inside the
        // firelight before calling it done, at most ten seconds.
        const distFire = Math.hypot(player.x - CAMP.x, player.y - CAMP.y);
        if (distFire > 130 && game.time < waitDeadline) {
          moveToward(CAMP.x, CAMP.y);
          return;
        }
        // Face the nearest threat, so the hatchet and the eyes are on it.
        let near = null;
        let nearD = Infinity;
        for (const w of game.wolves) {
          if (w.hp <= 0) continue;
          const d = Math.hypot(w.x - player.x, w.y - player.y);
          if (d < nearD) {
            nearD = d;
            near = w;
          }
        }
        if (near) virtual.aimAngle = Math.atan2(near.y - player.y, near.x - player.x);
      }
      if (player.health <= 0) return;
      game.shotDone = true;
      virtual.move = { x: 0, y: 0 };
      return;
    }

    // Thirst first: drink from the skin when it is low, and walk to the
    // pond for more before anything else while the sun is still up. At
    // night the fight comes first — drinking can wait for a gap.
    if (player.pack.water > 0 && player.thirst < 55 && !virtual.prevPress.has('r')) {
      virtual.press.add('r');
      return;
    }
    if ((phase === 'day' || phase === 'dusk') && player.thirst < 70 && player.pack.water === 0) {
      if (pondDistance(world, player.x, player.y) < 1.25) {
        virtual.move = { x: 0, y: 0 };
        if (!game.gather.node) virtual.press.add('e');
      } else {
        moveToward(world.pond.x, world.pond.y);
      }
      return;
    }

    // Craft what the scene needs, at the fire, as soon as it is affordable.
    if (crafted < scene.crafts.length) {
      const key = scene.crafts[crafted];
      if (canCraft(player, key, game.builds)) {
        const distFire = Math.hypot(player.x - CAMP.x, player.y - CAMP.y);
        if (distFire < 130) {
          virtual.press.add(key === 'torch' ? '1' : key === 'spikes' ? '2' : key === 'shelter' ? '3' : key === 'pyre' ? '5' : '4');
          crafted += 1;
          return;
        }
        moveToward(CAMP.x, CAMP.y);
        return;
      }
    }

    // A palisade the night took gets rebuilt while the wood lasts: the
    // forager does not let the fire stand naked twice. This is a standing
    // rule, not a list item, so a press that does not land is tried again
    // on the next frame until a segment stands.
    if (game.builds.fences.length === 0 && canCraft(player, 'fence', game.builds)) {
      const distFire = Math.hypot(player.x - CAMP.x, player.y - CAMP.y);
      if (distFire < 130) {
        virtual.press.add('4');
        return;
      }
      moveToward(CAMP.x, CAMP.y);
      return;
    }

    // Eat before anything else when hunger is low: a fed forager heals.
    // The press alternates frames, so each berry is one clean key edge.
    // Keep a couple of berries in the pack while merely peckish, so the
    // frame still shows food; eat the last ones when truly hungry.
    if (player.pack.berry > 0 && (player.hunger < 45 || (player.hunger < 60 && player.pack.berry > 2)) && !virtual.prevPress.has('q')) {
      virtual.press.add('q');
      return;
    }

    // Dusk scene: one brute walks out of the trees with the dark, so the
    // new threat is on screen in the frame. It is a real brute, placed
    // where the frame can see it, and it hunts by the real rules from
    // here on. Only on the scene's own day.
    if (name === 'dusk' && phase === 'dusk' && world.day === scene.day && !game._duskBrute) {
      game._duskBrute = true;
      placeBrute(game.wolves, CAMP.x + 340, CAMP.y - 340, game.rng);
    }

    // Cover scene: the night's own brute spawns at the world's edge, too
    // far to be in the frame when it matters. Put one where the frame can
    // see it, closing on the fence line, the moment night begins.
    if (name === 'cover' && phase === 'night' && world.day === scene.day && !game._coverBrute) {
      game._coverBrute = true;
      placeBrute(game.wolves, CAMP.x - 500, CAMP.y - 500, game.rng);
    }

    // Dusk scene, as before: one wolf arrives with the dark.
    if (name === 'dusk' && phase === 'dusk' && world.day === scene.day && !game._duskWolf) {
      game._duskWolf = true;
      spawnWolves(game.wolves, world, game.rng, 1);
    }

    // Night (and dawn, while wolves are still out): stay in the firelight
    // and swing at anything that closes in. The brute is the fight that
    // matters: pick it first, and step up to it at the fence instead of
    // standing at the fire while it smashes the palisade.
    const wolvesOut = game.wolves.some((w) => w.hp > 0);
    if (phase === 'night' || phase === 'dusk' || (phase === 'dawn' && wolvesOut)) {
      const distFire = Math.hypot(player.x - CAMP.x, player.y - CAMP.y);
      let near = null;
      let nearD = Infinity;
      let nearKey = Infinity;
      for (const w of game.wolves) {
        if (w.hp <= 0) continue;
        const d = Math.hypot(w.x - player.x, w.y - player.y);
        const key = w.kind === 'brute' ? d - 500 : d;
        if (key < nearKey) {
          nearKey = key;
          nearD = d;
          near = w;
        }
      }
      if (near && nearD < 110) {
        virtual.aimAngle = Math.atan2(near.y - player.y, near.x - player.x);
        virtual.attackNow = true;
        virtual.move = { x: 0, y: 0 };
        return;
      }
      // An enemy just out of swing range — a wolf gnawing the palisade,
      // a brute rearing up to smash it — is the fight to step into, not
      // to wait out: the fence holds it still while the hatchet works.
      if (near && nearD < 160) {
        moveToward(near.x, near.y);
        return;
      }
      if (distFire > 110) {
        moveToward(CAMP.x, CAMP.y);
        return;
      }
      virtual.move = { x: 0, y: 0 };
      if (near) virtual.aimAngle = Math.atan2(near.y - player.y, near.x - player.x);
      return;
    }

    // Day: gather what the pack still lacks, nearest first. Hunger comes
    // first: a forager who chases wood while starving dies at dusk.
    const kind = (player.hunger < 70 && player.pack.berry < 4) ? 'berry' : lacking();
    if (!kind) {
      // Stocked: drift back to the fire and wait for the moment.
      moveToward(CAMP.x + 40, CAMP.y + 30);
      return;
    }
    // Water is not a node: walk to the pond and kneel at its edge.
    if (kind === 'water') {
      if (pondDistance(world, player.x, player.y) < 1.25) {
        virtual.move = { x: 0, y: 0 };
        if (!game.gather.node) virtual.press.add('e');
      } else {
        moveToward(world.pond.x, world.pond.y);
      }
      return;
    }
    const node = nearestNode(world, nodeKind(kind), player.x, player.y, 1200);
    if (!node) {
      moveToward(CAMP.x, CAMP.y);
      return;
    }
    const d = Math.hypot(node.x - player.x, node.y - player.y);
    if (d < GATHER.gatherRange - 6) {
      virtual.move = { x: 0, y: 0 };
      virtual.aimAngle = Math.atan2(node.y - player.y, node.x - player.x);
      // 'e' is an edge: hold it and the next channel never starts, so a
      // forager who gathered one mushroom freezes pressing at air. Press
      // it only to open a channel; a running channel continues on its own.
      if (!game.gather.node) virtual.press.add('e');
    } else {
      moveToward(node.x, node.y);
    }
  };

  return { update };
}
