/* 看板等比缩放：主进程与渲染层共用同一份公式，保证窗口尺寸与字号/按钮同比例。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ZBDScale = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DESIGN_W = 1180;
  const DESIGN_H = 760;
  const MIN = 0.6;
  const MAX = 1.6;

  /**
   * 以 1180×760 为设计基准取宽高更紧张的一边。
   * 看板高度会随内容自适应，因此调用方传入的是屏幕可用高度而不是窗口高度，
   * 这样窗口高度变化不会反过来影响字号、造成抖动。
   */
  function computeBoardScale(width, height) {
    const w = Number(width) || DESIGN_W;
    const h = Number(height) || DESIGN_H;
    const raw = Math.min(w / DESIGN_W, h / DESIGN_H);
    return Math.round(Math.max(MIN, Math.min(MAX, raw)) * 100) / 100;
  }

  return { computeBoardScale };
});
