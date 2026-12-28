'use strict';

/* 桌面看板渲染：只展示分区与卡片，所有管理入口跳转到设置窗口。 */
(function () {
  const $ = (sel) => document.querySelector(sel);
  const { computeBoardScale } = window.ZBDScale;
  const FOLD_ICON = { open: 'minus', closed: 'plus' };

  let state = null;
  let lastKey = '';
  let fitTimer = 0;
  let heightTimer = 0;
  let scale = 1;

  // 每张卡片的跨列 / 跨行尺寸（看板内手动拉伸，存本机）
  const SPAN_KEY = 'zbd.cardSpans';
  let spans = {};
  try {
    spans = JSON.parse(localStorage.getItem(SPAN_KEY) || '{}') || {};
  } catch (err) {
    spans = {};
  }
  function saveSpans() {
    try {
      localStorage.setItem(SPAN_KEY, JSON.stringify(spans));
    } catch (err) {
      /* 忽略存储失败 */
    }
  }

  /** 只渲染有内容的分区，避免隐藏卡片后留下空框占位。 */
  function visibleSections() {
    if (!state) return [];
    return state.config.sections.filter(
      (section) => section.enabled && ((state.sectionCards && state.sectionCards[section.id]) || []).length > 0
    );
  }

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function icons(root) {
    for (const el of (root || document).querySelectorAll('[data-ic]')) {
      el.innerHTML = window.icon(el.dataset.ic);
    }
  }

  /** 一套缩放变量喂给 tokens / cards.css，字号、按钮、间距同步放大或缩小。 */
  function applyScale() {
    const manual = state && state.config ? Math.max(0.7, Math.min(2, Number(state.config.fontScale) || 1)) : 1;
    const availH = (window.screen && window.screen.availHeight) || window.innerHeight;
    scale = Math.round(computeBoardScale(window.innerWidth, availH) * manual * 100) / 100;
    const r = document.documentElement.style;
    const px = (base) => `${(base * scale).toFixed(1)}px`;
    const dense = scale < 0.72;
    r.setProperty('--scale', scale);
    r.setProperty('--type-caption', px(12));
    r.setProperty('--type-label', px(13));
    r.setProperty('--type-title', px(15));
    r.setProperty('--metric-s', px(22));
    r.setProperty('--metric-m', px(30));
    r.setProperty('--metric-l', px(40));
    r.setProperty('--c-pad', `${dense ? 6 : Math.round(13 * scale)}px`);
    r.setProperty('--r-sm', `${Math.round(8 * scale)}px`);
    r.setProperty('--r-md', `${Math.round(12 * scale)}px`);
    r.setProperty('--r-lg', `${Math.round(15 * scale)}px`);
    document.documentElement.classList.toggle('is-dense', dense);
  }

  function applyTheme(theme) {
    if (!theme) return;
    const map = {
      bgTop: '--bg-top',
      panelBg: '--panel-bg',
      cardBg: '--card-bg',
      cardBorder: '--card-border',
      surface: '--surface',
      accent: '--accent',
      accentSoft: '--accent-soft',
      textMain: '--text-main',
      textSub: '--text-sub',
      textMuted: '--text-muted',
      trackBg: '--track',
      ok: '--ok',
      warn: '--warn',
      crit: '--crit'
    };
    Object.keys(map).forEach((key) => {
      if (theme[key] != null) document.documentElement.style.setProperty(map[key], theme[key]);
    });
    document.documentElement.dataset.tech = theme.tech ? '1' : '0';
    document.documentElement.dataset.theme = theme.id || 'door';
    document.documentElement.dataset.glass = theme.glass ? '1' : '0';
    document.documentElement.dataset.liquid = theme.liquid ? '1' : '0';
  }

  function clock() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function updateMeta() {
    if (!state) return;
    const enabled = visibleSections();
    const count = enabled.reduce((sum, section) => sum + ((state.sectionCards && state.sectionCards[section.id]) || []).length, 0);
    const ds = state.ds && state.ds.base ? (state.ds.lastError ? '数据源异常，重试中' : 'NAS 已同步') : '本机模式';
    $('#boardMeta').textContent = `${enabled.length} 个分区 · ${count} 张卡片 · ${ds}`;
    const st = state.sgcc;
    const elec = st && st.ok && st.balance != null ? `电费余额 ¥${Number(st.balance).toFixed(2)}` : '电费余额待同步';
    $('#ftLeft').textContent = `${state.city} · ${elec}`;
    $('#ftRight').textContent = `更新 ${clock()} · ${state.status && state.status.httpPort ? `127.0.0.1:${state.status.httpPort}` : ''}`;
  }

  function renderBody(force) {
    const body = $('#boardBody');
    const sections = visibleSections();
    const key =
      JSON.stringify(sections.map((section) => ({ id: section.id, cards: (state.sectionCards[section.id] || []).map((c) => c.id) }))) +
      state.theme.id;
    if (force || key !== lastKey || !body.querySelector('.board-section')) {
      lastKey = key;
      body.innerHTML = sections.length
        ? sections
            .map(
              (section) => `<section class="board-section ${section.cards.includes('__external__') ? 'is-wide' : ''}" data-section="${esc(section.id)}">
                <header class="board-section-hd">
                  <div><h2>${esc(section.name)}</h2><span data-count>0 张卡片</span></div>
                  <button class="board-fold" data-fold="${esc(section.id)}" title="${section.collapsed ? '展开分区' : '折叠分区'}">${window.icon(FOLD_ICON[section.collapsed ? 'closed' : 'open'])}</button>
                </header>
                <div class="board-cards" data-cards="${esc(section.id)}" ${section.collapsed ? 'hidden' : ''}></div>
              </section>`
            )
            .join('')
        : '<div class="board-empty">当前没有可显示的卡片。打开「设置 → 分区与卡片」添加卡片或开启模块。</div>';
      icons(body);
    }

    for (const section of sections) {
      const cards = (state.sectionCards && state.sectionCards[section.id]) || [];
      const sectionEl = body.querySelector(`[data-section="${section.id}"]`);
      if (sectionEl) {
        const countEl = sectionEl.querySelector('[data-count]');
        if (countEl) countEl.textContent = `${cards.length} 张卡片`;
      }
      if (section.collapsed) continue;
      const host = body.querySelector(`[data-cards="${section.id}"]`);
      if (!host) continue;
      window.ZBDCards.update(host, cards, state.theme, {
        resizable: true,
        spans,
        emptyTitle: section.cards.includes('__external__') ? '尚未接入数据源' : '此分区暂无卡片',
        emptyText: section.cards.includes('__external__') ? '在设置里填入 NAS 网关地址即可同步智能家居卡片' : '在设置里开启模块，或从其他分区移动卡片到这里'
      });
    }
    requestAnimationFrame(() => {
      window.ZBDCards.fitAll(body);
      fillLastRow();
      window.ZBDCards.fitAll(body);
      fitWindowHeight();
    });
  }

  function boardPanelConfig() {
    const panels = (state && state.config && state.config.panels) || [];
    return panels.find((panel) => panel.kind !== 'manage') || panels[0] || null;
  }

  function sync(next, force) {
    state = next;
    applyTheme(state.theme);
    if (window.__liquidGlass) window.__liquidGlass.setPrefs(state.config);
    applyScale();
    updateMeta();
    renderBody(force);
    const panel = boardPanelConfig();
    updatePin(panel ? !!panel.alwaysOnTop : false);
  }

  function updatePin(on) {
    $('#btnPin').classList.toggle('on', !!on);
    $('#btnPin').title = on ? '取消置顶' : '保持在最前';
  }

  /** 窗口高度贴合卡片内容，去掉底部多余空白。 */
  function fitWindowHeight() {
    clearTimeout(heightTimer);
    heightTimer = setTimeout(() => {
      const body = $('#boardBody');
      if (!body || !window.zbd.fitBoardHeight) return;
      const last = [...body.querySelectorAll('.board-section')].pop();
      let contentH;
      if (last) {
        const padBottom = parseFloat(getComputedStyle(body).paddingBottom) || 0;
        contentH = last.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop + padBottom;
      } else {
        contentH = body.scrollHeight;
      }
      window.zbd.fitBoardHeight(Math.ceil(contentH));
    }, 60);
  }

  function refit() {
    applyScale();
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      if (!state) return;
      window.ZBDCards.fitAll($('#boardBody'));
      fitWindowHeight();
    }, 90);
  }

  /* ------------------------------------------------------- 卡片手动拉伸 */

  let drag = null;

  function gripDown(ev) {
    const grip = ev.target.closest && ev.target.closest('.card-grip');
    if (!grip) return;
    ev.preventDefault();
    ev.stopPropagation();
    const cardEl = grip.closest('.card');
    const grid = cardEl && cardEl.parentElement;
    if (!cardEl || !grid) return;
    // 手动拉伸时先取消自动铺满，避免和用户尺寸打架
    for (const el of grid.querySelectorAll('.card.is-autofill')) {
      el.classList.remove('is-autofill');
      el.style.gridColumn = '';
    }
    const rect = cardEl.getBoundingClientRect();
    const cs = getComputedStyle(grid);
    const cols = (cs.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
    const current = spans[cardEl.dataset.cardId] || {};
    drag = {
      cardEl,
      grip,
      left: rect.left,
      top: rect.top,
      colW: parseFloat(cols[0]) || rect.width,
      rowH: parseFloat(cs.gridAutoRows) || rect.height,
      colGap: parseFloat(cs.columnGap) || 0,
      rowGap: parseFloat(cs.rowGap) || 0,
      maxCols: Math.max(1, cols.length),
      w: Math.max(1, Number(current.w) || 1),
      h: Math.max(1, Number(current.h) || 1)
    };
    grip.classList.add('is-active');
    document.addEventListener('pointermove', gripMove);
    document.addEventListener('pointerup', gripUp, { once: true });
  }

  function gripMove(ev) {
    if (!drag) return;
    const w = Math.max(1, Math.min(drag.maxCols, Math.round((ev.clientX - drag.left + 8) / (drag.colW + drag.colGap))));
    const h = Math.max(1, Math.min(4, Math.round((ev.clientY - drag.top + 8) / (drag.rowH + drag.rowGap))));
    if (w === drag.w && h === drag.h) return;
    drag.w = w;
    drag.h = h;
    drag.cardEl.style.gridColumn = w > 1 ? `span ${w}` : '';
    drag.cardEl.style.gridRow = h > 1 ? `span ${h}` : '';
    window.ZBDCards.fitAll($('#boardBody'));
  }

  function gripUp() {
    if (!drag) return;
    const id = drag.cardEl.dataset.cardId;
    if (drag.w > 1 || drag.h > 1) spans[id] = { w: drag.w, h: drag.h };
    else delete spans[id];
    saveSpans();
    drag.grip.classList.remove('is-active');
    drag = null;
    document.removeEventListener('pointermove', gripMove);
    window.ZBDCards.fitAll($('#boardBody'));
    fillLastRow();
    window.ZBDCards.fitAll($('#boardBody'));
    fitWindowHeight();
  }

  function gripReset(ev) {
    const grip = ev.target.closest && ev.target.closest('.card-grip');
    if (!grip) return;
    ev.preventDefault();
    ev.stopPropagation();
    const cardEl = grip.closest('.card');
    if (!cardEl) return;
    delete spans[cardEl.dataset.cardId];
    saveSpans();
    cardEl.style.gridColumn = '';
    cardEl.style.gridRow = '';
    window.ZBDCards.fitAll($('#boardBody'));
    fillLastRow();
    window.ZBDCards.fitAll($('#boardBody'));
    fitWindowHeight();
  }


  /** 最后一行只剩一张卡片时自动铺满整行，避免隐藏卡片后留下空位。 */
  function fillLastRow() {
    for (const grid of document.querySelectorAll('#boardBody .cards-grid')) {
      const cards = [...grid.querySelectorAll(':scope > .card')];
      if (!cards.length) continue;
      // 手动拉伸过的网格交给用户控制
      if (cards.some((el) => (el.style.gridColumn || el.style.gridRow) && !el.classList.contains('is-autofill'))) continue;
      for (const el of grid.querySelectorAll('.card.is-autofill')) {
        el.classList.remove('is-autofill');
        el.style.gridColumn = '';
      }
      const cols = getComputedStyle(grid)
        .gridTemplateColumns.trim()
        .split(/\s+/)
        .filter((value) => parseFloat(value) > 1).length;
      if (cols > 1 && cards.length % cols === 1) {
        const last = cards[cards.length - 1];
        last.style.gridColumn = '1 / -1';
        last.classList.add('is-autofill');
      }
    }
  }

  async function boot() {
    icons(document);
    applyScale();
    try {
      sync(await window.zbd.getState(), true);
    } catch (err) {
      $('#boardBody').innerHTML = `<div class="board-empty">看板加载失败：${esc(err.message || err)}</div>`;
    }
    window.zbd.onState((next) => {
      const first = !state;
      // 只在新数据到达时重绘结构，卡片数值交给 cardview 原地更新
      sync(next, first);
    });
    // 窗口尺寸变化时统一走 refit。不要额外观察 document.body：
    // fitBoardHeight 会反向改变窗口高度，再触发观察者就会形成重排反馈环。
    window.addEventListener('resize', refit);
    $('#boardBody').addEventListener('pointerdown', gripDown);
    $('#boardBody').addEventListener('dblclick', gripReset);
  }

  $('#btnRefresh').addEventListener('click', async (ev) => {
    ev.stopPropagation();
    $('#boardMeta').textContent = '正在刷新数据…';
    try {
      sync(await window.zbd.refreshAll(true), false);
    } catch (err) {
      $('#boardMeta').textContent = '刷新失败，稍后自动重试';
    }
  });

  $('#btnPin').addEventListener('click', async (ev) => {
    ev.stopPropagation();
    const on = !$('#btnPin').classList.contains('on');
    updatePin(on);
    await window.zbd.boardPin(on);
  });

  $('#btnManage').addEventListener('click', (ev) => {
    ev.stopPropagation();
    window.zbd.openPanel('sections');
  });

  $('#btnHide').addEventListener('click', (ev) => {
    ev.stopPropagation();
    window.zbd.hideBoard();
  });

  $('.board-hd').addEventListener('dblclick', () => window.zbd.openPanel('sections'));

  $('#boardBody').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-fold]');
    if (!btn) return;
    const section = state.config.sections.find((item) => item.id === btn.dataset.fold);
    if (!section) return;
    sync(await window.zbd.setSection(section.id, { collapsed: !section.collapsed }), true);
  });

  boot();
})();
