'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeSections,
  normalizePanels,
  resolvePanelDisplay,
  fitBoundsToWorkArea,
  boardDefaultBounds
} = require('../src/main/layout');
const { computeBoardScale } = require('../src/renderer/shared/scale');

const SECTION_DEFAULTS = [
  { id: 'w-overview', name: '能效概览', cards: ['utility', 'market', 'weather'], enabled: true, collapsed: false },
  { id: 'w-local', name: '本机监控', cards: ['monitor'], enabled: true, collapsed: false }
];

test('旧悬浮组件迁移为分区时保留卡片并移除窗口几何属性', () => {
  const sections = normalizeSections(
    [{ id: 'w-smart', name: '智能家居', cards: ['__external__'], x: 30, y: 40, w: 640, h: 800, top: true, opacity: 0.8, enabled: true }],
    SECTION_DEFAULTS
  );
  assert.deepEqual(sections, [{ id: 'w-smart', name: '智能家居', cards: ['__external__'], enabled: true, collapsed: false }]);
  assert.equal('x' in sections[0], false);
  assert.equal('top' in sections[0], false);
});

test('新分区配置优先于旧组件配置，空配置回退默认分区', () => {
  const input = [{ id: 's1', name: '常用', cards: ['utility'], enabled: true, collapsed: true }];
  assert.deepEqual(normalizeSections(input, SECTION_DEFAULTS), input);
  assert.deepEqual(normalizeSections([], SECTION_DEFAULTS), SECTION_DEFAULTS);
});

test('面板实例配置支持多实例和显示器绑定，旧面板位置迁移到主实例', () => {
  const legacy = normalizePanels(null, { x: 12, y: 20, width: 1100, height: 760 });
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].id, 'main');
  assert.equal(legacy[0].displayId, 'primary');
  assert.deepEqual(legacy[0].bounds, { x: 12, y: 20, width: 1100, height: 760 });

  const two = normalizePanels([
    { id: 'main', displayId: 'primary', bounds: null, maximized: true, visible: true },
    { id: 'second', displayId: 222, bounds: null, maximized: false, visible: true }
  ]);
  assert.deepEqual(two.map((p) => p.id), ['main', 'second']);
  assert.equal(two[1].displayId, 222);
});

test('面板按 displayId 定位，显示器拔出后回退主屏', () => {
  const displays = [
    { id: 111, primary: true, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 222, primary: false, workArea: { x: 1920, y: 0, width: 2560, height: 1440 } }
  ];
  assert.equal(resolvePanelDisplay({ displayId: 222 }, displays).id, 222);
  assert.equal(resolvePanelDisplay({ displayId: 333 }, displays).id, 111);
  assert.equal(resolvePanelDisplay({ displayId: 'primary' }, displays).id, 111);
});

test('面板位置限制在目标显示器工作区内', () => {
  const bounds = fitBoundsToWorkArea(
    { x: 9000, y: -100, width: 1600, height: 900 },
    { x: 0, y: 0, width: 1920, height: 1040 }
  );
  assert.deepEqual(bounds, { x: 320, y: 0, width: 1600, height: 900 });
});

test('桌面看板面板带 kind 与置顶标记，旧配置缺省为看板', () => {
  const legacy = normalizePanels([{ id: 'main', displayId: 'primary' }]);
  assert.equal(legacy[0].kind, 'board');
  assert.equal(legacy[0].alwaysOnTop, false);
  const manage = normalizePanels([{ id: 'manage', kind: 'manage', alwaysOnTop: true }]);
  assert.equal(manage[0].kind, 'manage');
  assert.equal(manage[0].alwaysOnTop, true);
});

test('看板字号按窗口尺寸等比缩放并限制在可读区间', () => {
  assert.equal(computeBoardScale(1180, 760), 1);
  assert.equal(computeBoardScale(1800, 980), 1.29);
  assert.equal(computeBoardScale(900, 600), 0.76);
  assert.equal(computeBoardScale(720, 520), 0.61);
  assert.equal(computeBoardScale(4000, 2400), 1.6);
});

test('看板无历史位置时默认贴在桌面右上角', () => {
  const bounds = boardDefaultBounds({ x: 0, y: 0, width: 1920, height: 1040 });
  assert.equal(bounds.width, 1180);
  assert.equal(bounds.height, 780);
  assert.equal(bounds.x, 716);
  assert.equal(bounds.y, 32);
});
