const { test } = require('node:test');
const assert = require('node:assert/strict');
const { overlayBlock, clampPosition, centerIn, isInWorkArea } = require('../desktop/overlay-state.cjs');

test('mascot starts visible on the desktop and only automatic foreground or mode policy hides it', () => {
  const config = { mode: 'tray', overlay: { enabled: true, autoHideGaming: true } };
  assert.equal(overlayBlock(config), null);
  assert.equal(overlayBlock(config, { foregroundGame: 'A game' }), 'game');
  assert.equal(overlayBlock({ ...config, overlay: { ...config.overlay, autoHideGaming: false } },
    { foregroundGame: 'A game' }), null);
  assert.equal(overlayBlock({ ...config, mode: 'gamer' }), 'mode');
  assert.equal(overlayBlock({ ...config, mode: 'invisible' }), 'mode');
  assert.equal(overlayBlock({ ...config, mode: 'voice' }), 'mode');
});

test('an explicit tray reveal overrides automatic suppression while the off switch still wins', () => {
  const config = { mode: 'gamer', overlay: { enabled: true, autoHideGaming: true } };
  assert.equal(overlayBlock(config, { foregroundGame: 'A game', requested: true }), null);
  assert.equal(overlayBlock({ ...config, overlay: { ...config.overlay, enabled: false } }, { requested: true }), 'disabled');
  assert.equal(overlayBlock({ ...config, mode: 'mascot', overlay: { ...config.overlay, enabled: false } }), null);
});

test('recenter safely recovers an unplugged monitor and supports negative or small work areas', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const secondary = { x: -1280, y: 100, width: 1280, height: 800 };
  const size = { width: 310, height: 310 };
  const lost = { ...size, ...centerIn(secondary, size) };
  assert.deepEqual(lost, { width: 310, height: 310, x: -795, y: 345 });
  assert.equal(isInWorkArea(lost, [primary, secondary]), true);
  assert.equal(isInWorkArea(lost, [primary]), false);
  assert.equal(isInWorkArea({ ...centerIn(primary, size), ...size }, [primary]), true);
  assert.deepEqual(clampPosition(secondary, size, { x: 250, y: -30 }), { x: -310, y: 100 });
  assert.deepEqual(centerIn({ x: 0, y: 80, width: 190, height: 180 }, size), { x: 0, y: 80 });
});
