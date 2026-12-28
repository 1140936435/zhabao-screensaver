'use strict';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 分区只描述内容，不携带任何窗口坐标，因而可原样用于另一台显示器。 */
function normalizeSections(input, defaults) {
  const source = Array.isArray(input) && input.length ? input : defaults;
  return clone(source || [])
    .filter((section) => section && typeof section === 'object' && section.id)
    .map((section) => ({
      id: String(section.id),
      name: String(section.name || '功能分区'),
      cards: Array.isArray(section.cards) ? section.cards.map(String) : [],
      enabled: section.enabled !== false,
      collapsed: !!section.collapsed
    }));
}

function normalizeBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') return null;
  const width = Math.max(960, Math.round(Number(bounds.width) || 1180));
  const height = Math.max(640, Math.round(Number(bounds.height) || 780));
  return {
    x: Number.isFinite(Number(bounds.x)) ? Math.round(Number(bounds.x)) : null,
    y: Number.isFinite(Number(bounds.y)) ? Math.round(Number(bounds.y)) : null,
    width,
    height
  };
}

/** 每个元素就是一个可独立放到某台显示器的完整面板；当前默认仅启用 main。 */
function normalizePanels(input, legacyBounds) {
  let source = Array.isArray(input) && input.length ? input : null;
  if (!source) {
    source = [{ id: 'main', displayId: 'primary', bounds: legacyBounds || null, maximized: false, visible: true }];
  }
  const seen = new Set();
  return source
    .filter((panel) => panel && typeof panel === 'object' && panel.id)
    .map((panel, index) => {
      let id = String(panel.id);
      while (seen.has(id)) id = `${id}-${index + 1}`;
      seen.add(id);
      const rawDisplay = panel.displayId == null ? 'primary' : panel.displayId;
      return {
        id,
        kind: panel.kind === 'manage' ? 'manage' : 'board',
        displayId: rawDisplay === 'primary' ? 'primary' : Number(rawDisplay) || 'primary',
        bounds: normalizeBounds(panel.bounds),
        maximized: !!panel.maximized,
        alwaysOnTop: !!panel.alwaysOnTop,
        visible: panel.visible !== false
      };
    });
}

function resolvePanelDisplay(panel, displays) {
  const list = Array.isArray(displays) ? displays : [];
  const primary = list.find((display) => display.primary) || list[0];
  if (!panel || panel.displayId === 'primary') return primary;
  return list.find((display) => display.id === Number(panel.displayId)) || primary;
}

function fitBoundsToWorkArea(bounds, workArea) {
  const width = Math.min(Math.max(960, Number(bounds.width) || 1180), workArea.width);
  const height = Math.min(Math.max(640, Number(bounds.height) || 780), workArea.height);
  const rawX = Number.isFinite(Number(bounds.x)) ? Number(bounds.x) : workArea.x + (workArea.width - width) / 2;
  const rawY = Number.isFinite(Number(bounds.y)) ? Number(bounds.y) : workArea.y + (workArea.height - height) / 2;
  return {
    x: Math.round(Math.max(workArea.x, Math.min(rawX, workArea.x + workArea.width - width))),
    y: Math.round(Math.max(workArea.y, Math.min(rawY, workArea.y + workArea.height - height))),
    width: Math.round(width),
    height: Math.round(height)
  };
}

module.exports = {
  normalizeSections,
  normalizePanels,
  resolvePanelDisplay,
  fitBoundsToWorkArea,
  boardDefaultBounds
};

/** 首次启动没有历史位置时，把看板贴在当前显示器右上角，留出 24px 边距。 */
function boardDefaultBounds(workArea) {
  const area = workArea || { x: 0, y: 0, width: 1920, height: 1040 };
  const width = Math.min(1180, area.width);
  const height = Math.min(780, area.height);
  return {
    x: Math.round(area.x + area.width - width - 24),
    y: Math.round(area.y + 32),
    width,
    height
  };
}
