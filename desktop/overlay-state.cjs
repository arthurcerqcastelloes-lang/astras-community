const hiddenModes = new Set(['invisible', 'voice', 'gamer']);

function overlayBlock(config, { foregroundGame = null, requested = false } = {}) {
  if (!config.overlay.enabled && config.mode !== 'mascot') return 'disabled';
  if (requested) return null;
  if (hiddenModes.has(config.mode)) return 'mode';
  return config.overlay.autoHideGaming && foregroundGame ? 'game' : null;
}

function clampPosition(area, size, point) {
  return {
    x: Math.round(Math.max(area.x, Math.min(point.x, area.x + Math.max(0, area.width - size.width)))),
    y: Math.round(Math.max(area.y, Math.min(point.y, area.y + Math.max(0, area.height - size.height)))),
  };
}

function centerIn(area, size) {
  return clampPosition(area, size, {
    x: area.x + (area.width - size.width) / 2,
    y: area.y + (area.height - size.height) / 2,
  });
}

function isInWorkArea(bounds, areas) {
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  return areas.some(area => x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height);
}

module.exports = { overlayBlock, clampPosition, centerIn, isInWorkArea };
