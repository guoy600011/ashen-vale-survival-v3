// Keyboard and mouse, kept in one place so the game loop and the
// screenshot autopilot drive the same interface: keys are a set, clicks are
// a point, and both are just data the loop reads each step.
export function createInput(canvas) {
  const input = {
    keys: new Set(),
    mouse: { x: 0, y: 0, down: false, clicked: false },
    // The autopilot writes here instead of the hardware.
    virtual: null,
    attach() {
      window.addEventListener('keydown', (e) => {
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
        input.keys.add(e.key.toLowerCase());
        if (e.key === ' ') input.keys.add('space');
      });
      window.addEventListener('keyup', (e) => {
        input.keys.delete(e.key.toLowerCase());
        if (e.key === ' ') input.keys.delete('space');
      });
      canvas.addEventListener('mousemove', (e) => {
        const r = canvas.getBoundingClientRect();
        input.mouse.x = (e.clientX - r.left) * (canvas.width / r.width);
        input.mouse.y = (e.clientY - r.top) * (canvas.height / r.height);
      });
      canvas.addEventListener('mousedown', (e) => {
        if (e.button === 0) {
          input.mouse.down = true;
          input.mouse.clicked = true;
        }
      });
      window.addEventListener('mouseup', () => {
        input.mouse.down = false;
      });
      window.addEventListener('blur', () => input.keys.clear());
    },
    /** The move direction this step, from keys or the autopilot. */
    move() {
      if (input.virtual && input.virtual.move) return input.virtual.move;
      let x = 0;
      let y = 0;
      const k = input.keys;
      if (k.has('a') || k.has('arrowleft')) x -= 1;
      if (k.has('d') || k.has('arrowright')) x += 1;
      if (k.has('w') || k.has('arrowup')) y -= 1;
      if (k.has('s') || k.has('arrowdown')) y += 1;
      return { x, y };
    },
    /** True on the step a key was first pressed (edge, not hold). */
    pressed(key, prev) {
      if (input.virtual) {
        const press = input.virtual.press || new Set();
        const was = input.virtual.prevPress || new Set();
        return press.has(key) && !was.has(key);
      }
      const k = input.keys;
      return k.has(key) && !prev.has(key);
    },
    aim(player, camera) {
      if (input.virtual && typeof input.virtual.aimAngle === 'number') return input.virtual.aimAngle;
      return Math.atan2(input.mouse.y + camera.y - player.y, input.mouse.x + camera.x - player.x);
    },
    attack() {
      if (input.virtual) return !!input.virtual.attackNow;
      return input.mouse.clicked || input.keys.has('space');
    },
    endStep() {
      input.mouse.clicked = false;
      // The autopilot sets press once per frame; steps in the same frame
      // must see it as held, not pressed again.
      if (input.virtual) input.virtual.prevPress = new Set(input.virtual.press || []);
    },
  };
  return input;
}
