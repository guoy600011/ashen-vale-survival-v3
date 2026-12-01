// Ashen Vale: a forager, a fire, and three nights of wolves — and the way
// out. The loop is a fixed 60 Hz step; the screen is a DOM overlay (title,
// HUD, end cards) over one canvas. ?shot=<scene>&seed=<n> plays a scene
// for screenshots.
import { CAMP, CRAFT, DAYS_TO_WIN, GATHER, PHASE, PLAYER, TORCH_LIGHT, VIEW, WATER_MAX, WATER_THIRST, WOLF } from './config.js';
import { makeRandom } from './random.js';
import { createWorld, harvest, isNight, nearestNode, phaseAt, pondDistance, tickWorld } from './world.js';
import { createWolves, spawnWolves, spawnBrutes, swingAt, tickWolf, trapCheck, wolvesForNight, brutesForNight, biteDamageOf } from './enemies.js';
import { bankGather, createPlayer, drinkWater, eatBerry, hurtPlayer, inGatherRange, movePlayer, tickVitals } from './player.js';
import { canCraft, craft, createBuilds, pyreSpot, recipeLine, shelterSpot } from './craft.js';
import { createRenderer } from './render.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { applyShot } from './shots.js';

const STEP = 1 / 60;

export function createGame(canvas, opts = {}) {
  const seed = opts.seed ?? 1;
  const rng = makeRandom(seed * 31 + 7);
  const world = createWorld(seed);
  const player = createPlayer();
  const wolves = createWolves();
  const builds = createBuilds();
  const renderer = createRenderer(canvas);
  const input = createInput(canvas);
  const audio = createAudio();
  const game = {
    canvas,
    world,
    player,
    wolves,
    builds,
    renderer,
    input,
    audio,
    rng,
    seed,
    time: 0,
    screen: 'title',
    paused: false,
    stats: { gathered: 0, wolvesDown: 0, nights: 0, crafted: 0 },
    toast: null,
    toastTimer: 0,
    message: null,
    phase: 'day',
    shot: null,
    shotDone: false,
    // The brute follows the wolves in, one at a time, eight seconds apart.
    brutesDue: 0,
    bruteTimer: 0,
    prevKeys: new Set(),
    gather: { node: null, progress: 0 },
  };
  renderer.prepare(world);
  return game;
}

export function showToast(game, text, seconds = 4) {
  game.toast = text;
  game.toastTimer = seconds;
}

function addFloater(game, x, y, text) {
  game.world.floaters.push({ x, y, text, life: 1.1, max: 1.1 });
  if (game.world.floaters.length > 24) game.world.floaters.shift();
}

function nearestWolf(game) {
  let best = null;
  let bestD = Infinity;
  for (const w of game.wolves) {
    if (w.hp <= 0) continue;
    const d = Math.hypot(w.x - game.player.x, w.y - game.player.y);
    if (d < bestD) {
      bestD = d;
      best = w;
    }
  }
  return best ? { wolf: best, dist: bestD } : null;
}

/** One fixed step of the real game. Nothing here knows about screenshots. */
export function stepGame(game, dt) {
  const { world, player, input, audio, builds } = game;
  game.time += dt;
  if (game.toastTimer > 0) game.toastTimer -= dt;

  // --- input: move, aim, attack, gather, eat, craft ---
  const mv = input.move();
  movePlayer(player, mv.x, mv.y, dt);
  player.angle = input.aim(player, game.renderer.camera(player));
  if (input.attack() && player.attackTimer <= 0) {
    player.attackTimer = PLAYER.attackCooldown;
    player.swing = PLAYER.attackCooldown;
    const hits = swingAt(game.wolves, player);
    if (hits > 0) {
      audio.chop();
      addFloater(game, player.x + Math.cos(player.angle) * 50, player.y + Math.sin(player.angle) * 50, hits > 1 ? `${hits} hits!` : 'Hit!');
    }
  }
  const pressed = (key) => input.pressed(key, game.prevKeys);
  if (pressed('e')) startGather(game);
  if (pressed('q')) {
    if (eatBerry(player)) {
      audio.eat();
      addFloater(game, player.x, player.y - 30, '+26 hunger');
    }
  }
  if (pressed('r')) {
    if (drinkWater(player)) {
      audio.eat();
      addFloater(game, player.x, player.y - 30, `+${WATER_THIRST} thirst`);
    }
  }
  if (pressed('1')) tryCraft(game, 'torch');
  if (pressed('2')) tryCraft(game, 'spikes');
  if (pressed('3')) tryCraft(game, 'shelter');
  if (pressed('4')) tryCraft(game, 'fence');
  if (pressed('5')) tryCraft(game, 'pyre');
  game.prevKeys = new Set(input.keys);
  input.endStep();

  // --- gathering channel ---
  if (game.gather.node) {
    const n = game.gather.node;
    if (n.amount <= 0 || !inGatherRange(player, n)) {
      game.gather.node = null;
      game.gather.progress = 0;
    } else {
      game.gather.progress += dt;
      if (game.gather.progress >= GATHER.gatherTime) {
        game.gather.progress = 0;
        harvest(n, n.kind);
        bankGather(player, n);
        game.stats.gathered += 1;
        audio.pickup();
        const names = { tree: '+1 wood', rock: '+1 stone', bush: '+1 berry', grass: '+1 fiber', mushroom: '+1 berry', water: '+1 water' };
        addFloater(game, n.x, n.y - 20, names[n.kind] || '+1');
        if (n.amount <= 0) game.gather.node = null;
        // A full waterskin ends the trip: the pond gives water, not a lake.
        if (n.kind === 'water' && player.pack.water >= WATER_MAX) game.gather.node = null;
      }
    }
  }

  // --- vitals ---
  if (!tickVitals(player, dt)) {
    return endGame(game, false, player.thirst <= 0 ? 'Thirst took her in the dark.' : 'Hunger took her in the dark.');
  }

  // --- the clock: dusk warns, night sends wolves, dawn heals ---
  // Dawn is the last phase of the day, so the day counter has not moved
  // yet when it begins: nights survived counts dawns, not day numbers.
  const before = game.phase;
  tickWorld(world, dt, game.rng);
  game.phase = phaseAt(world).name;
  if (game.phase !== before) {
    if (game.phase === 'dusk') {
      showToast(game, 'Dusk — the wolves are coming. Get to the fire.', 5);
      audio.growl();
    } else if (game.phase === 'night') {
      const count = wolvesForNight(world.day);
      spawnWolves(game.wolves, world, game.rng, count);
      // The brute does not come with the first rush: it follows the
      // wolves in, one at a time, eight seconds apart, so the night has
      // a second wave and the forager is never swarmed by everything at
      // once.
      game.brutesDue = brutesForNight(world.day);
      game.bruteTimer = 0;
      showToast(game, `Night ${world.day} — ${count} wolves in the dark`, 4);
      audio.growl();
    } else if (game.phase === 'dawn') {
      game.stats.nights += 1;
      if (builds.shelter) {
        player.health = Math.min(PLAYER.maxHealth, player.health + 25);
        showToast(game, `Dawn — night ${game.stats.nights} survived, the shelter kept you whole (+25)`, 4);
      } else {
        showToast(game, `Dawn — night ${game.stats.nights} survived`, 4);
      }
      audio.dawn();
      // The rescue: three nights survived and the signal pyre standing
      // means dawn brings the boat home. Three nights without a pyre
      // means the vale is not done with her — the nights keep coming,
      // harder each time, until the smoke goes up.
      if (game.stats.nights >= DAYS_TO_WIN && builds.pyre) {
        return endGame(game, true, 'Rescued at dawn — the signal fire brought them home.');
      }
      if (game.stats.nights >= DAYS_TO_WIN) {
        showToast(game, 'Three nights survived — but no signal pyre. Raise it (5) and hold out one more night.', 6);
      }
    }
  }

  // --- the brute, second wave: one at a time, eight seconds apart ---
  if (game.phase === 'night' && game.brutesDue > 0) {
    game.bruteTimer += dt;
    if (game.bruteTimer >= 8) {
      game.bruteTimer = 0;
      game.brutesDue -= 1;
      spawnBrutes(game.wolves, world, game.rng, 1);
      showToast(game, 'Something big is coming through the trees', 4);
      audio.growl();
    }
  }

  // --- wolves ---
  // Daylight ends the hunt: whatever is left of the night runs for the trees.
  if (game.phase === 'day' || game.phase === 'dawn') {
    for (const w of game.wolves) {
      if (w.hp > 0 && w.mode !== 'flee') w.mode = 'flee';
    }
  }
  for (const w of game.wolves) {
    if (w.hp <= 0) continue;
    const result = tickWolf(w, player, world, dt, game.rng, builds.fences);
    if (result === 'bite') {
      const dmg = biteDamageOf(w);
      if (!hurtPlayer(player, dmg)) return endGame(game, false, w.kind === 'brute' ? 'The brute took her at the fire.' : 'The wolves took her at the fire.');
      audio.hurt();
      addFloater(game, player.x, player.y - 34, `-${dmg}`);
    }
  }
  const trapped = trapCheck(game.wolves, builds.traps);
  if (trapped > 0) {
    audio.chop();
    addFloater(game, player.x, player.y - 34, 'Trap sprung!');
  }
  const before2 = game.wolves.length;
  game.wolves = game.wolves.filter((w) => w.hp > 0);
  game.stats.wolvesDown += before2 - game.wolves.length;
  // A fence chewed or smashed to nothing is gone; what is left standing
  // is what the next night has to get through.
  builds.fences = builds.fences.filter((f) => f.hp > 0);

  // --- floaters fade ---
  for (const f of world.floaters) f.life -= dt;
  world.floaters = world.floaters.filter((f) => f.life > 0);
  return null;
}

function startGather(game) {
  const { player, world } = game;
  const node = nearestNode(world, ['tree', 'rock', 'bush', 'grass', 'mushroom'], player.x, player.y, 78);
  if (node) {
    game.gather.node = node;
    game.gather.progress = 0;
    return;
  }
  // No node in reach: kneeling at the pond fills the waterskin instead.
  // The channel runs on a stand-in node at the water's edge; it banks
  // water and stops when the skin is full.
  if (pondDistance(world, player.x, player.y) < 1.3 && player.pack.water < WATER_MAX) {
    game.gather.node = { kind: 'water', x: player.x, y: player.y, amount: 99, maxAmount: 99 };
    game.gather.progress = 0;
  }
}

function tryCraft(game, key) {
  const made = craft(game.player, game.builds, key);
  if (!made) return;
  game.stats.crafted += 1;
  game.audio.craft();
  showToast(game, made.text, 3);
  if (key === 'shelter') {
    const spot = shelterSpot();
    addFloater(game, spot.x, spot.y - 40, 'Shelter built!');
  }
  if (key === 'pyre') {
    const spot = pyreSpot();
    addFloater(game, spot.x, spot.y - 60, 'Signal pyre raised!');
  }
}

function endGame(game, won, line) {
  game.screen = won ? 'win' : 'over';
  game.message = line;
  return game.screen;
}


// ---- the loop, the HUD and the screens ----

export function startLoop(game) {
  let last = performance.now();
  let acc = 0;
  const frame = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!game.paused && game.screen === 'play') {
      acc += dt;
      // The autopilot steers before the steps run, so its input is the
      // input the steps read. Shot mode runs ten steps a frame: whole days
      // play out while the browser still draws frames.
      if (game.shot && game.shot.update) game.shot.update(game, dt);
      if (game.shot) {
        for (let n = 0; n < 10; n += 1) {
          if (stepGame(game, STEP)) break;
          if (game.shotDone) break;
        }
        acc = 0;
      } else {
        let n = 0;
        while (acc >= STEP && n < 4) {
          const over = stepGame(game, STEP);
          acc -= STEP;
          n += 1;
          if (over) break;
        }
        if (acc > STEP * 4) acc = 0;
      }
      if (game.shotDone) window.__shotReady = true;
    }
    game.renderer.draw(game);
    updateHud(game);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function bar(el, value, max) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  el.style.width = `${pct}%`;
  el.parentElement.classList.toggle('low', pct < 25);
}

function updateHud(game) {
  const hud = document.getElementById('hud');
  if (!hud) return;
  const { player, world } = game;
  hud.style.display = game.screen === 'play' ? 'block' : 'none';
  if (game.screen !== 'play') return;
  bar(document.getElementById('health-fill'), player.health, PLAYER.maxHealth);
  bar(document.getElementById('hunger-fill'), player.hunger, PLAYER.maxHunger);
  bar(document.getElementById('thirst-fill'), player.thirst, PLAYER.maxThirst);
  document.getElementById('health-num').textContent = Math.ceil(player.health);
  document.getElementById('hunger-num').textContent = Math.ceil(player.hunger);
  document.getElementById('thirst-num').textContent = Math.ceil(player.thirst);
  document.getElementById('day-label').textContent = `Day ${world.day} — ${game.phase[0].toUpperCase()}${game.phase.slice(1)}`;
  document.getElementById('rescue-line').textContent = game.builds.pyre
    ? (game.stats.nights >= DAYS_TO_WIN ? 'Signal pyre lit — rescue at dawn' : `Signal pyre lit — hold out to dawn after night ${DAYS_TO_WIN}`)
    : 'Rescue: raise a signal pyre (5) by the fire';
  document.getElementById('inv-wood').textContent = player.pack.wood;
  document.getElementById('inv-stone').textContent = player.pack.stone;
  document.getElementById('inv-berry').textContent = player.pack.berry;
  document.getElementById('inv-fiber').textContent = player.pack.fiber;
  document.getElementById('inv-water').textContent = player.pack.water;
  document.getElementById('inv-torch').textContent = player.torches;
  const toast = document.getElementById('toast');
  toast.textContent = game.toastTimer > 0 ? game.toast : '';
  toast.style.opacity = game.toastTimer > 0 ? '1' : '0';
  for (const key of ['torch', 'spikes', 'shelter', 'fence', 'pyre']) {
    const btn = document.getElementById(`craft-${key}`);
    if (!btn) continue;
    const ok = canCraft(player, key, game.builds);
    btn.classList.toggle('ready', ok);
    btn.querySelector('.cost').textContent = recipeLine(key);
  }
  const gather = document.getElementById('gather-bar');
  if (game.gather.node) {
    gather.style.display = 'block';
    gather.querySelector('.fill').style.width = `${(game.gather.progress / GATHER.gatherTime) * 100}%`;
  } else {
    gather.style.display = 'none';
  }
}

function showScreen(game, id) {
  for (const s of ['title-screen', 'over-screen', 'win-screen']) {
    document.getElementById(s).style.display = s === id ? 'flex' : 'none';
  }
}

function bindScreens(game) {
  document.getElementById('start-btn').addEventListener('click', () => {
    game.audio.ensure();
    game.screen = 'play';
    showScreen(game, null);
    showToast(game, 'Gather wood, stone and berries before dusk. E gathers, 1/2/3/4/5 crafts, Q eats, R drinks.', 6);
  });
  for (const id of ['retry-btn', 'again-btn']) {
    document.getElementById(id).addEventListener('click', () => window.location.reload());
  }
  for (const key of ['torch', 'spikes', 'shelter', 'fence', 'pyre']) {
    document.getElementById(`craft-${key}`).addEventListener('click', () => {
      if (game.screen !== 'play') return;
      tryCraft(game, key);
    });
  }
  document.getElementById('eat-btn').addEventListener('click', () => {
    if (game.screen !== 'play') return;
    if (eatBerry(game.player)) {
      game.audio.eat();
      addFloater(game, game.player.x, game.player.y - 30, '+26 hunger');
    }
  });
  document.getElementById('drink-btn').addEventListener('click', () => {
    if (game.screen !== 'play') return;
    if (drinkWater(game.player)) {
      game.audio.eat();
      addFloater(game, game.player.x, game.player.y - 30, `+${WATER_THIRST} thirst`);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'p' || e.key === 'P') game.paused = !game.paused;
  });
}

/** End-of-game cards, filled from the run that just ended. */
function updateEndScreens(game) {
  const over = document.getElementById('over-screen');
  const win = document.getElementById('win-screen');
  if (game.screen === 'over') {
    document.getElementById('over-line').textContent = game.message;
    document.getElementById('over-stats').textContent =
      `Survived ${game.stats.nights} night${game.stats.nights === 1 ? '' : 's'} · gathered ${game.stats.gathered} · wolves driven off ${game.stats.wolvesDown}`;
    over.style.display = 'flex';
    win.style.display = 'none';
  } else if (game.screen === 'win') {
    document.getElementById('win-line').textContent = game.message;
    document.getElementById('win-stats').textContent =
      `${game.stats.nights} nights · gathered ${game.stats.gathered} · wolves driven off ${game.stats.wolvesDown} · crafted ${game.stats.crafted} · rescued at dawn`;
    win.style.display = 'flex';
    over.style.display = 'none';
  }
}

// ---- boot ----

export function boot(canvas) {
  const params = new URLSearchParams(window.location.search);
  const seed = Number(params.get('seed') || '1');
  const game = createGame(canvas, { seed });
  game.input.attach();
  bindScreens(game);
  const shotName = params.get('shot');
  if (shotName) {
    // Screenshot mode: skip the title, play the scene, raise the flag.
    game.screen = 'play';
    showScreen(game, null);
    game.shot = applyShot(game, shotName);
    window.__shotReady = false;
  } else {
    showScreen(game, 'title-screen');
  }
  // The debug hook the playtester uses: state, a fast-forward that steps
  // the real sim without drawing, and a way to start from the title.
  window.__ashen = {
    game,
    start() {
      game.audio.ensure();
      game.screen = 'play';
      showScreen(game, null);
    },
    fastForward(seconds) {
      const steps = Math.floor(seconds / STEP);
      for (let i = 0; i < steps; i += 1) {
        const over = stepGame(game, STEP);
        if (over) break;
      }
      return game.screen;
    },
    state() {
      const p = game.player;
      return {
        screen: game.screen,
        phase: game.phase,
        day: game.world.day,
        time: Math.round(game.world.time),
        health: Math.round(p.health),
        hunger: Math.round(p.hunger),
        thirst: Math.round(p.thirst),
        pack: { ...p.pack },
        torches: p.torches,
        pyre: game.builds.pyre,
        wolves: game.wolves.filter((w) => w.hp > 0).length,
        brutes: game.wolves.filter((w) => w.hp > 0 && w.kind === 'brute').length,
        fences: game.builds.fences.length,
        traps: game.builds.traps.length,
        shelter: game.builds.shelter,
        stats: { ...game.stats },
      };
    },
  };
  // Watch for the screen flipping to an end card.
  const watcher = setInterval(() => {
    if (game.screen === 'over' || game.screen === 'win') {
      updateEndScreens(game);
      clearInterval(watcher);
    }
  }, 200);
  startLoop(game);
  return game;
}
