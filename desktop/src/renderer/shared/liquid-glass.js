'use strict';

/**
 * Liquid Glass 折射引擎（iOS 26 风格）
 * ---------------------------------------------------------------------------
 * 只做三件事：
 *   1. 给玻璃面挂 SVG feDisplacementMap 滤镜（backdrop-filter: url(#lg-f-N)），
 *      让边缘按圆角 SDF 贴图弯折背后的像素；
 *   2. 贴图按元素尺寸重建（尺寸变化才重建，移动不重建），并做分辨率上限压缩；
 *   3. 指针移动时更新 --lg-spec-x/y，让镜面高光跟着走。
 *
 * 依赖：无。失败时给 <html> 加 data-glass-fallback="1"，由 CSS 退化为高不透明底。
 * 参数与取值依据见 docs/LIQUID_GLASS_REFERENCE.md。
 */
(function () {
  if (window.__liquidGlass || typeof document === 'undefined') return;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  /** 贴图分辨率上限：位移贴图是平滑场，降采样不影响观感，但能把逐像素循环压到 1/20。 */
  const MAP_MAX = 280;
  /** 需要真实折射的元素（大面积面板，数量受控）。 */
  const REFRACT = '.side, .topbar, .toast, .board-section';
  /** 只加光泽层、不做折射的元素（避免滚动时逐帧重采样）。 */
  const SHEEN =
    '.side, .topbar, .toast, .board-section, .tile, .wrow, .crow, .result, .theme-card, .pill, .btn, .tool, .board-fold';

  const supported = (function () {
    try {
      const ok =
        CSS.supports('backdrop-filter', 'url(#lg-probe)') ||
        CSS.supports('-webkit-backdrop-filter', 'url(#lg-probe)');
      // Firefox 对 url() 会误报 true，实际不渲染，直接判为不支持
      return ok && !/Firefox\//.test(navigator.userAgent);
    } catch (err) {
      return false;
    }
  })();

  if (!supported) {
    document.documentElement.dataset.liquidFallback = '1';
    return;
  }

  let defs = null;
  let seq = 0;
  const states = new WeakMap();
  const observers = new WeakMap();
  /** 用户可调参数：透明度 / 色调 / 液态强度 / 光晕，由控制中心写入 */
  const prefs = { opacity: null, tint: '', glow: null, scaleFactor: 1 };

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    const v = m ? m[1] : 'ffffff';
    return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
  }

  function setPrefs(cfg) {
    if (!cfg) return;
    const root = document.documentElement;
    const opacity = cfg.liquidOpacity;
    const tint = cfg.liquidTint;
    const glow = cfg.liquidGlow;
    const refraction = cfg.liquidRefraction;

    if (opacity != null) {
      prefs.opacity = Math.max(0, Math.min(60, Number(opacity) || 0));
      const [r, g, b] = hexToRgb(tint || prefs.tint || '#ffffff');
      root.style.setProperty('--lg-tint', `rgba(${r}, ${g}, ${b}, ${(prefs.opacity / 100).toFixed(3)})`);
      root.style.setProperty('--lg-tint-soft', `rgba(${r}, ${g}, ${b}, ${((prefs.opacity / 100) * 0.72).toFixed(3)})`);
    }
    if (glow != null) {
      prefs.glow = Math.max(0, Math.min(40, Number(glow) || 0));
      root.style.setProperty('--lg-spec', `rgba(255, 255, 255, ${(prefs.glow / 100).toFixed(3)})`);
    }
    if (cfg.liquidGlowSize != null) {
      const s = Math.max(0, Math.min(100, Number(cfg.liquidGlowSize) || 0));
      root.style.setProperty('--lg-glow-w', (5 + s * 0.42).toFixed(0) + '%');
      root.style.setProperty('--lg-glow-h', (3 + s * 0.24).toFixed(0) + '%');
    }
    if (cfg.liquidBackdrop != null) {
      const b = Math.max(0, Math.min(100, Number(cfg.liquidBackdrop) || 0));
      root.style.setProperty('--lg-veil', (1 - b / 100).toFixed(3));
    }
    if (refraction != null) {
      const r = Math.max(0, Math.min(100, Number(refraction) || 0));
      const changed = Math.abs(r - (prefs.refraction == null ? 40 : prefs.refraction)) > 0.5;
      prefs.refraction = r;
      prefs.scaleFactor = r / 40; // 40 为默认手感，0 时完全平直，100 时约 2.5 倍
      if (changed) {
        document.querySelectorAll('.lg-refract').forEach((el) => {
          if (states.has(el)) buildFilter(el, {});
        });
      }
    }
  }

  function svgRoot() {
    if (defs) return defs;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    defs = document.createElementNS(SVG_NS, 'defs');
    svg.appendChild(defs);
    document.body.appendChild(svg);
    return defs;
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  /** 圆角矩形 SDF 位移贴图：边缘 bezel 内沿法线反推，中心保持中性灰（128）。 */
  function makeMap(width, height, radius, bezel) {
    const ratio = Math.min(1, MAP_MAX / Math.max(width, height));
    const w = Math.max(10, Math.round(width * ratio));
    const h = Math.max(10, Math.round(height * ratio));
    const r = clamp(radius * ratio, 0, Math.min(w, h) / 2);
    const b = clamp(bezel * ratio, 1, Math.min(w, h) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(w, h);

    const sdf = (x, y) => {
      const qx = Math.abs(x - w / 2) - (w / 2 - r);
      const qy = Math.abs(y - h / 2) - (h / 2 - r);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inset = -sdf(x, y);
        let dx = 0;
        let dy = 0;
        if (inset > 0 && inset < b) {
          const nx = sdf(x + 1, y) - sdf(x - 1, y);
          const ny = sdf(x, y + 1) - sdf(x, y - 1);
          const len = Math.hypot(nx, ny) || 1;
          const t = 1 - inset / b;
          const strength = t * t; // 平方衰减：中心平坦、边缘最强
          dx = (-nx / len) * strength;
          dy = (-ny / len) * strength;
        }
        const i = (y * w + x) * 4;
        img.data[i] = 128 + dx * 127;
        img.data[i + 1] = 128 + dy * 127;
        img.data[i + 2] = 128;
        img.data[i + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function buildFilter(el, opts) {
    const prev = states.get(el);
    if (prev && prev.filter) prev.filter.remove();

    const style = getComputedStyle(el);
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (width < 8 || height < 8) return;

    const radius = parseFloat(style.borderTopLeftRadius) || 12;
    const bezel = clamp(
      Number(el.dataset.lgBezel) || Math.min(24, Math.min(width, height) * 0.18),
      8,
      48
    );
    const map = makeMap(width, height, radius, bezel);
    if (!map) return;

    const id = 'lg-f-' + ++seq;
    const filter = document.createElementNS(SVG_NS, 'filter');
    filter.setAttribute('id', id);
    filter.setAttribute('x', '0');
    filter.setAttribute('y', '0');
    filter.setAttribute('width', '100%');
    filter.setAttribute('height', '100%');
    filter.setAttribute('color-interpolation-filters', 'sRGB');

    const image = document.createElementNS(SVG_NS, 'feImage');
    image.setAttribute('href', map);
    image.setAttribute('x', '0');
    image.setAttribute('y', '0');
    image.setAttribute('width', '100%');
    image.setAttribute('height', '100%');
    image.setAttribute('preserveAspectRatio', 'none');
    image.setAttribute('result', 'map');
    filter.appendChild(image);

    const scale = Math.min((Number(el.dataset.lgScale) || 24) * prefs.scaleFactor, bezel * 2);
    const chroma = Number(el.dataset.lgChroma) || 0;

    if (chroma > 0) {
      // 三通道不同位移叠加：边缘出现轻微 RGB 分离
      const offsets = [1 + chroma, 1, 1 - chroma];
      const parts = offsets.map((k, idx) => {
        const disp = document.createElementNS(SVG_NS, 'feDisplacementMap');
        disp.setAttribute('in', 'SourceGraphic');
        disp.setAttribute('in2', 'map');
        disp.setAttribute('scale', String(scale * k));
        disp.setAttribute('xChannelSelector', 'R');
        disp.setAttribute('yChannelSelector', 'G');
        disp.setAttribute('result', 'd' + idx);
        filter.appendChild(disp);

        const mat = document.createElementNS(SVG_NS, 'feColorMatrix');
        mat.setAttribute('in', 'd' + idx);
        mat.setAttribute('type', 'matrix');
        const rgb = [0, 0, 0];
        rgb[idx] = 1;
        mat.setAttribute(
          'values',
          `${rgb[0]} 0 0 0 0  0 ${rgb[1]} 0 0 0  0 0 ${rgb[2]} 0 0  0 0 0 1 0`
        );
        mat.setAttribute('result', 'c' + idx);
        filter.appendChild(mat);
        return 'c' + idx;
      });

      const mix1 = document.createElementNS(SVG_NS, 'feComposite');
      mix1.setAttribute('in', parts[0]);
      mix1.setAttribute('in2', parts[1]);
      mix1.setAttribute('operator', 'arithmetic');
      mix1.setAttribute('k1', '0');
      mix1.setAttribute('k2', '1');
      mix1.setAttribute('k3', '1');
      mix1.setAttribute('k4', '0');
      mix1.setAttribute('result', 'm1');
      filter.appendChild(mix1);

      const mix2 = document.createElementNS(SVG_NS, 'feComposite');
      mix2.setAttribute('in', 'm1');
      mix2.setAttribute('in2', parts[2]);
      mix2.setAttribute('operator', 'arithmetic');
      mix2.setAttribute('k1', '0');
      mix2.setAttribute('k2', '1');
      mix2.setAttribute('k3', '1');
      mix2.setAttribute('k4', '0');
      filter.appendChild(mix2);
    } else {
      const disp = document.createElementNS(SVG_NS, 'feDisplacementMap');
      disp.setAttribute('in', 'SourceGraphic');
      disp.setAttribute('in2', 'map');
      disp.setAttribute('scale', String(scale));
      disp.setAttribute('xChannelSelector', 'R');
      disp.setAttribute('yChannelSelector', 'G');
      filter.appendChild(disp);
    }

    svgRoot().appendChild(filter);

    el.style.setProperty('--lg-filter', `url(#${id})`);
    el.classList.add('lg-on');
    states.set(el, { filter, id, width, height, opts: opts || {} });
  }

  function attach(el) {
    if (states.has(el)) return;
    el.classList.add('lg-refract');
    // 先占位，等布局完成再生成贴图（panel 视图是动态插入的）
    const run = () => {
      if (!el.isConnected) return;
      buildFilter(el, {});
    };
    if (el.clientWidth > 8 && el.clientHeight > 8) run();
    else requestAnimationFrame(run);

    const ro = new ResizeObserver(() => {
      const st = states.get(el);
      if (!st) return;
      if (Math.abs(el.clientWidth - st.width) < 2 && Math.abs(el.clientHeight - st.height) < 2) return;
      clearTimeout(st.timer);
      st.timer = setTimeout(() => buildFilter(el, st.opts), 140);
    });
    ro.observe(el);
    observers.set(el, ro);
  }

  /**
   * 元素被移除时必须回收：SVG filter（含 base64 位移贴图）留在 defs 里不会自动消失，
   * ResizeObserver 也会一直被观察表持有，长时间运行会让内存随重绘次数持续上涨。
   */
  function detach(el) {
    const st = states.get(el);
    if (st) {
      clearTimeout(st.timer);
      if (st.filter) st.filter.remove();
      states.delete(el);
    }
    const ro = observers.get(el);
    if (ro) {
      ro.disconnect();
      observers.delete(el);
    }
    el.classList.remove('lg-refract', 'lg-on');
    el.style.removeProperty('--lg-filter');
  }

  function detachTree(node) {
    if (!node || node.nodeType !== 1) return;
    if (states.has(node) || (node.matches && node.matches(REFRACT))) detach(node);
    if (node.querySelectorAll) node.querySelectorAll(REFRACT).forEach(detach);
  }

  function decorate(root) {
    if (document.documentElement.dataset.liquid !== '1') return;
    (root || document).querySelectorAll(SHEEN).forEach((el) => el.classList.add('lg-sheen'));
    (root || document).querySelectorAll(REFRACT).forEach(attach);
  }

  // 每个玻璃面的折射强度：位移幅度约等于弯折厚度，中心才不会被一起拉弯
  function tuneVariants() {
    document.querySelectorAll('.toast').forEach((el) => {
      el.dataset.lgChroma = '0.06';
      el.dataset.lgBezel = '14';
      el.dataset.lgScale = '20';
    });
    document.querySelectorAll('.board-section').forEach((el) => {
      el.dataset.lgBezel = '28';
      el.dataset.lgScale = '40';
    });
    document.querySelectorAll('.side, .topbar').forEach((el) => {
      el.dataset.lgBezel = '18';
      el.dataset.lgScale = '24';
    });
  }

  /* ------------------------------------------------------------ 指针高光 */

  let pointerFrame = 0;
  let pointerEvent = null;

  function flushPointer() {
    pointerFrame = 0;
    const ev = pointerEvent;
    if (!ev) return;
    const el = ev.target && ev.target.closest ? ev.target.closest('.lg-sheen') : null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((ev.clientX - rect.left) / rect.width) * 100;
    const y = ((ev.clientY - rect.top) / rect.height) * 100;
    el.style.setProperty('--lg-spec-x', clamp(x, 0, 100).toFixed(1) + '%');
    el.style.setProperty('--lg-spec-y', clamp(y, 0, 100).toFixed(1) + '%');
  }

  document.addEventListener(
    'pointermove',
    (ev) => {
      if (document.documentElement.dataset.liquid !== '1') return;
      pointerEvent = ev;
      if (!pointerFrame) pointerFrame = requestAnimationFrame(flushPointer);
    },
    { passive: true }
  );

  document.addEventListener(
    'pointerout',
    (ev) => {
      const el = ev.target && ev.target.closest ? ev.target.closest('.lg-sheen') : null;
      if (!el || el.contains(ev.relatedTarget)) return;
      el.style.removeProperty('--lg-spec-x');
      el.style.removeProperty('--lg-spec-y');
    },
    { passive: true }
  );

  /* ------------------------------------------------------------------ 启动 */

  let started = false;

  function boot() {
    if (started) return;
    started = true;
    // 主题由渲染层异步写入 data-glass，这里先装饰一次；若尚未启用，等属性变化再补
    if (document.documentElement.dataset.liquid === '1') {
      tuneVariants();
      decorate(document);
    }

    const mo = new MutationObserver((records) => {
      let dirty = false;
      for (const record of records) {
        // 移除的节点先回收滤镜与观察者，与当前主题无关
        if (record.removedNodes && record.removedNodes.length) {
          record.removedNodes.forEach((node) => detachTree(node));
        }
        if (!record.addedNodes || !record.addedNodes.length) continue;
        if (document.documentElement.dataset.liquid !== '1') continue;
        record.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          dirty = true;
          if (node.matches && node.matches(SHEEN)) node.classList.add('lg-sheen');
          if (node.matches && node.matches(REFRACT)) attach(node);
          if (node.querySelectorAll) {
            node.querySelectorAll(SHEEN).forEach((el) => el.classList.add('lg-sheen'));
            node.querySelectorAll(REFRACT).forEach(attach);
          }
        });
      }
      if (dirty) tuneVariants();
    });
    mo.observe(document.body, { childList: true, subtree: true });

    // 主题在运行中切换时重新装饰
    new MutationObserver(() => {
      if (document.documentElement.dataset.liquid === '1') {
        tuneVariants();
        decorate(document);
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-liquid'] });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.__liquidGlass = { supported, attach, decorate, setPrefs, rebuild: () => decorate(document) };
})();
