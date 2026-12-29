/* 卡片渲染（DOM 版 Canvas 卡片）：统计块自适应字号、进度条、按钮磁贴、原地增量更新 */
(function () {
  const UNITS = ['kWh', 'm³', '°C', '%', 'W', 'g', '元', '度', '天', '级'];
  /** 动作触发时间戳：同一 action 的重复点击在冷却期内被忽略。 */
  const ACTION_STAMP = new Map();

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function splitValue(raw) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) s = '--';
    let pre = '';
    let suf = '';
    if (s.startsWith('¥')) {
      pre = '¥';
      s = s.slice(1);
    }
    for (const u of UNITS) {
      if (s.length > u.length && s.endsWith(u)) {
        suf = u;
        s = s.slice(0, s.length - u.length);
        break;
      }
    }
    return { pre, core: s, suf };
  }

  function valueHtml(raw) {
    const v = splitValue(raw);
    let out = '';
    if (v.pre) out += `<span class="pre">${esc(v.pre)}</span>`;
    out += `<span class="core">${esc(v.core)}</span>`;
    if (v.suf) out += `<span class="suf">${esc(v.suf)}</span>`;
    return out;
  }

  function labelHtml(item) {
    const badge = item.badge ? `<span class="mini-badge">${esc(item.badge)}</span>` : '';
    return `${esc(item.label || '')}${badge}`;
  }

  function statHtml(item) {
    const level = item.level || 'ok';
    const hasSub = item.sub && String(item.sub).trim();
    const isBar = item.type === 'progress' && Number(item.percent) >= 0;
    return (
      `<div class="stat" data-level="${esc(level)}">` +
      `<div class="lbl">${labelHtml(item)}</div>` +
      `<div class="val">${valueHtml(item.value)}</div>` +
      (hasSub ? `<div class="sub">${esc(item.sub)}</div>` : '') +
      (isBar ? `<div class="bar"><i style="width:${Math.max(0, Math.min(100, Number(item.percent)))}%"></i></div>` : '') +
      `</div>`
    );
  }

  function isExpired(card) {
    return card.ttlSec > 0 && Date.now() - card.updatedAtMs > card.ttlSec * 1000;
  }

  function renderCard(card, theme, opts) {
    const el = document.createElement('article');
    el.className = 'card';
    el.dataset.cardId = card.id;
    const accent = (theme && theme.accents && theme.accents[card.id]) || (theme && theme.accents && theme.accents.default) || 'var(--accent)';
    el.style.setProperty('--card-accent', accent);

    // 看板支持手动拉伸：按卡片槽位保存跨列 / 跨行
    const span = opts && opts.spans && opts.spans[card.id];
    if (span) {
      const w = Math.max(1, Math.min(6, Number(span.w) || 1));
      const h = Math.max(1, Math.min(4, Number(span.h) || 1));
      if (w > 1) el.style.gridColumn = `span ${w}`;
      if (h > 1) el.style.gridRow = `span ${h}`;
    }

    const expired = isExpired(card);
    if (expired) el.classList.add('is-stale');

    const stats = (card.items || []).filter((it) => it.type !== 'button');
    const btns = (card.items || []).filter((it) => it.type === 'button');

    const head =
      `<header class="card-hd">` +
      `<span class="chip">${window.cardIcon(card.id)}</span>` +
      `<div class="ttl"><h3>${esc(card.title || card.id)}</h3>` +
      (card.subtitle ? `<p>${esc(card.subtitle)}${expired ? ' · 已过期' : ''}</p>` : '') +
      `</div>` +
      (expired ? '<span class="card-badge">数据陈旧</span>' : '') +
      `</header>`;

    const layout = stats.length >= 3 ? 'rows' : 'cols';
    const body = `<div class="stats" data-layout="${layout}">${stats.map(statHtml).join('')}</div>`;

    const btnHtml = btns.length
      ? `<div class="btns">${btns
          .map((b) => `<button class="btn" data-action="${esc(b.action || '')}" title="${esc(b.label || '')}">${esc(b.label || '按钮')}</button>`)
          .join('')}</div>`
      : '';

    el.innerHTML = head + body + btnHtml + (opts && opts.resizable ? '<span class="card-grip" title="拖动调整大小，双击恢复默认"></span>' : '');

    el.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('.btn');
      if (!btn) return;
      ev.stopPropagation();
      const action = btn.dataset.action;
      if (!action) return;
      // 同一动作 1.5s 内只发一次：连点或重复事件不应让设备重复执行（放粮这类动作尤其不能重复）
      const stamp = Date.now();
      if (stamp - (ACTION_STAMP.get(action) || 0) < 1500) return;
      ACTION_STAMP.set(action, stamp);
      btn.classList.add('is-busy');
      btn.disabled = true;
      try {
        const ret = await window.zbd.runAction(action);
        if (ret && ret.ok === false) console.warn('[action]', ret.error);
      } finally {
        setTimeout(() => {
          btn.classList.remove('is-busy');
          btn.disabled = false;
        }, 600);
      }
    });

    el.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      window.zbd.cardMenu({ cardId: card.id, x: ev.clientX, y: ev.clientY });
    });

    return el;
  }

  /** 结构未变时原地更新数值，避免每次刷新都重建 DOM（保持悬停与滚动状态）。 */
  function patchCard(el, card) {
    const expired = isExpired(card);
    el.classList.toggle('is-stale', expired);
    const subEl = el.querySelector('.ttl p');
    if (subEl) subEl.textContent = `${card.subtitle || ''}${expired ? ' · 已过期' : ''}`;
    const badge = el.querySelector('.card-badge');
    if (badge) badge.style.display = expired ? '' : 'none';

    const stats = (card.items || []).filter((it) => it.type !== 'button');
    const statEls = [...el.querySelectorAll('.stat')];
    for (let i = 0; i < Math.min(stats.length, statEls.length); i++) {
      const item = stats[i];
      const sEl = statEls[i];
      sEl.dataset.level = item.level || 'ok';
      const lbl = sEl.querySelector('.lbl');
      if (lbl) lbl.innerHTML = labelHtml(item);
      const val = sEl.querySelector('.val');
      if (val) val.innerHTML = valueHtml(item.value);
      const hasSub = item.sub && String(item.sub).trim();
      let sub = sEl.querySelector('.sub');
      if (hasSub) {
        if (!sub) {
          sub = document.createElement('div');
          sub.className = 'sub';
          sEl.appendChild(sub);
        }
        sub.textContent = item.sub;
      } else if (sub) {
        sub.remove();
      }
      const isBar = item.type === 'progress' && Number(item.percent) >= 0;
      let bar = sEl.querySelector('.bar');
      if (isBar) {
        if (!bar) {
          bar = document.createElement('div');
          bar.className = 'bar';
          bar.innerHTML = '<i></i>';
          sEl.appendChild(bar);
        }
        bar.querySelector('i').style.width = `${Math.max(0, Math.min(100, Number(item.percent)))}%`;
      } else if (bar) {
        bar.remove();
      }
    }

    const btns = (card.items || []).filter((it) => it.type === 'button');
    const btnEls = [...el.querySelectorAll('.btn')];
    for (let i = 0; i < Math.min(btns.length, btnEls.length); i++) {
      btnEls[i].textContent = btns[i].label || '按钮';
      btnEls[i].dataset.action = btns[i].action || '';
    }
  }

  /** 主数值字号自适应：先按可用高度取上限，再按宽度收缩，保证不溢出。 */
  function fitCard(cardEl) {
    const statsBox = cardEl.querySelector('.stats');
    if (!statsBox) return true;
    const statEls = [...statsBox.querySelectorAll('.stat')];
    if (!statEls.length) return true;
    // 布局尚未就绪（窗口隐藏时尺寸为 0）时先跳过，稍后重试
    if (statsBox.clientWidth < 24 || statsBox.clientHeight < 18) return false;

    // 高度不够时切换为横向统计条（与 Android 版 drawStrip 同一策略）；
    // 宽卡片 + 多项指标改用两列网格，避免行高被数值字号反向撑大
    const availH = statsBox.clientHeight;
    const availW = statsBox.clientWidth;
    const hasBtns = !!cardEl.querySelector('.btns');
    let wanted;
    if (availH < 132 && !hasBtns) wanted = 'strip';
    else if (hasBtns && statEls.length >= 3) wanted = 'strip';
    else if (statEls.length >= 3 && availW >= 460) wanted = 'grid';
    else if (statEls.length >= 3) wanted = 'rows';
    else wanted = 'cols';
    if (statsBox.dataset.layout !== wanted) statsBox.dataset.layout = wanted;

    if (statsBox.dataset.layout === 'cols' || statsBox.dataset.layout === 'strip') {
      // 同一行并排的数值强制同字号：取各列适配值的较小者
      const shared = Math.min(...statEls.map((s) => measureValueSize(s)));
      for (const s of statEls) setValueSize(s, hasBtns ? Math.min(shared, 18) : shared);
    } else {
      for (const s of statEls) setValueSize(s, measureValueSize(s));
    }
    shrinkToFitHeight(statsBox, statEls);
    return true;
  }

  /** 纵向兜底：数值或标签被裁切时逐步缩字号，直到每个统计块完整容纳。 */
  function shrinkToFitHeight(statsBox, statEls) {
    let guard = 0;
    while (guard++ < 18) {
      let changed = false;
      for (const stat of statEls) {
        const val = stat.querySelector('.val');
        if (!val) continue;
        const clipped =
          val.scrollHeight > val.clientHeight + 1 || stat.scrollHeight > stat.clientHeight + 1;
        if (!clipped) continue;
        const current = parseFloat(val.style.getPropertyValue('--val-size')) || 24;
        const next = Math.max(10, current * 0.9);
        if (next >= current - 0.1) continue;
        val.style.setProperty('--val-size', `${next.toFixed(1)}px`);
        changed = true;
      }
      if (!changed) break;
    }
  }

  function setValueSize(statEl, size) {
    const valEl = statEl.querySelector('.val');
    if (valEl) valEl.style.setProperty('--val-size', `${Math.max(13, size).toFixed(1)}px`);
  }

  /** 试算该统计块在不溢出的前提下能用的最大数值字号（不改变最终样式）。 */
  function measureValueSize(statEl) {
    const valEl = statEl.querySelector('.val');
    if (!valEl) return 13;
    const box = statEl.parentElement;
    const layout = box ? box.dataset.layout : 'cols';
    let statH = statEl.clientHeight || 60;
    if (box) {
      const count = box.querySelectorAll('.stat').length;
      if (layout === 'rows') {
        // 行式布局里 stat 高度由内容撑开，必须按平均行高计算，避免自引用
        statH = Math.max(26, (box.clientHeight - 10 * (count - 1)) / Math.max(1, count));
      } else if (layout === 'grid') {
        const rows = Math.ceil(count / 2);
        statH = Math.max(26, (box.clientHeight - 6 * (rows - 1)) / Math.max(1, rows));
      }
    }
    const strip = layout === 'strip';
    // 预留标签 / 副行 / 进度条高度后再决定数值字号，避免整块溢出
    const lbl = statEl.querySelector('.lbl');
    const sub = statEl.querySelector('.sub');
    const bar = statEl.querySelector('.bar');
    const reserved = (lbl ? lbl.offsetHeight : 18) + (sub ? sub.offsetHeight : 0) + (bar ? bar.offsetHeight + 6 : 0) + 2;
    let size = Math.min(strip ? 42 : 52, Math.max(12, (statH - reserved) / 1.12));

    valEl.style.setProperty('--val-size', `${size}px`);
    let guard = 0;
    // 注意：flex 容器的 scrollWidth 至少等于 clientWidth，必须与之比较而不是 width-2
    while (valEl.scrollWidth > valEl.clientWidth + 1 && size > 13 && guard++ < 24) {
      size *= 0.93;
      valEl.style.setProperty('--val-size', `${size.toFixed(1)}px`);
    }
    valEl.style.removeProperty('--val-size');
    return size;
  }

  /** 每个容器只保留一条重试链，避免多次 fitAll 叠加出成倍的定时器与重排。 */
  const fitRetries = new WeakMap();

  function fitAll(container, attempt) {
    if (!container) return;
    let pending = false;
    for (const cardEl of container.querySelectorAll('.card')) {
      if (!fitCard(cardEl)) pending = true;
    }
    const tries = attempt || 0;
    const prev = fitRetries.get(container);
    if (prev) {
      clearTimeout(prev);
      fitRetries.delete(container);
    }
    if (pending && tries < 8) {
      fitRetries.set(
        container,
        setTimeout(() => {
          fitRetries.delete(container);
          fitAll(container, tries + 1);
        }, 180)
      );
    }
  }

  function structureKey(cards) {
    return cards.map((c) => `${c.id}[${(c.items || []).map((i) => `${i.type}:${i.label}`).join('|')}]`).join(';');
  }

  /** 全页只用一个 ResizeObserver：重绘前先断开旧的，否则游离的 grid 会被观察者长期持有。 */
  let resizeObs = null;

  function render(container, cards, theme, opts) {
    const options = opts || {};
    if (resizeObs) {
      resizeObs.disconnect();
      resizeObs = null;
    }
    container.dataset.struct = structureKey(cards || []);
    container.innerHTML = '';
    if (!cards || !cards.length) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.innerHTML =
        `<strong>${esc(options.emptyTitle || '暂无卡片')}</strong>` +
        `<span>${esc(options.emptyText || '在设置里配置数据源后自动出现')}</span>` +
        `<button class="btn" data-open-panel="1" style="max-width:180px;width:100%">打开设置</button>`;
      hint.querySelector('[data-open-panel]').addEventListener('click', () => window.zbd.openPanel('datasource'));
      container.appendChild(hint);
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'cards-grid';
    for (const c of cards) grid.appendChild(renderCard(c, theme, options));
    container.appendChild(grid);
    // 卡片尺寸变化（窗口缩放 / 网格重新分配）时重新适配数值字号
    let lastW = 0;
    let lastH = 0;
    resizeObs = new ResizeObserver(() => {
      const w = grid.clientWidth;
      const h = grid.clientHeight;
      if (w === lastW && h === lastH) return;
      lastW = w;
      lastH = h;
      scheduleFit(container);
    });
    resizeObs.observe(grid);
    requestAnimationFrame(() => fitAll(container));
  }

  function update(container, cards, theme, opts) {
    const key = structureKey(cards || []);
    const grid = container.querySelector('.cards-grid');
    if (!grid || container.dataset.struct !== key) {
      render(container, cards, theme, opts);
      return;
    }
    for (const c of cards) {
      const el = grid.querySelector(`.card[data-card-id="${String(c.id).replace(/"/g, '\\"')}"]`);
      if (!el) {
        render(container, cards, theme, opts);
        return;
      }
      patchCard(el, c);
    }
    requestAnimationFrame(() => fitAll(container));
  }

  let raf = 0;
  let rafTarget = null;
  function scheduleFit(container) {
    rafTarget = container;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const target = rafTarget;
      rafTarget = null;
      fitAll(target);
    });
  }

  window.ZBDCards = { render, update, fitAll, scheduleFit };
})();
