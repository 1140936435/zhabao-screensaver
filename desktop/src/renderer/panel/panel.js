/* 控制中心：组件管理、卡片与模块、数据源、本机自检、关于 */
(function () {
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];

  const VIEW_META = {
    sections: { title: '分区与卡片', sub: '管理桌面看板中的功能分区、卡片归属、顺序与折叠状态' },
    cards: { title: '模块与推送', sub: '内置模块开关、卡片清单与外部推送测试' },
    datasource: { title: '数据源与主题', sub: 'NAS 网关、网上国网、水电气录入、HA 直连与三套主题' },
    test: { title: '本机自检', sub: '直接调用当前电脑的系统资源与硬件接口完成测试' },
    about: { title: '关于与快捷键', sub: '版本信息、本地接口与桌面看板操作速查' }
  };

  let state = null;
  let appInfo = null;
  let lastTest = null;
  let currentView = 'sections';
  const mounted = { datasource: false };

  /* ---------------------------------------------------------------- 基础 */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  function icon(name, cls) {
    return window.icon(name, cls);
  }

  let liquidTimer = 0;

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
    Object.keys(map).forEach((k) => {
      if (theme[k] != null) document.documentElement.style.setProperty(map[k], theme[k]);
    });
    document.documentElement.dataset.theme = theme.id || 'door';
    document.documentElement.dataset.tech = theme.tech ? '1' : '0';
    document.documentElement.dataset.glass = theme.glass ? '1' : '0';
    document.documentElement.dataset.liquid = theme.liquid ? '1' : '0';
  }

  async function patch(obj, msg) {
    state = await window.zbd.patchConfig(obj);
    sync();
    if (msg) toast(msg);
  }

  function moduleList() {
    return String((state && state.config && state.config.modules) || '')
      .toLowerCase()
      .split(/[,\s]+/)
      .filter(Boolean);
  }

  async function toggleModule(name) {
    const list = new Set(moduleList());
    if (list.has(name)) list.delete(name);
    else list.add(name);
    await patch({ modules: [...list].join(',') }, '模块已更新');
  }

  /* ---------------------------------------------------------------- 导航 */

  function switchView(view) {
    if (!VIEW_META[view]) return;
    currentView = view;
    $$('.navitem').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $$('.view').forEach((v) => v.classList.toggle('active', v.dataset.view === view));
    $('#viewTitle').textContent = VIEW_META[view].title;
    $('#viewSub').textContent = VIEW_META[view].sub;
    renderCurrent(true);
  }

  function renderCurrent(force) {
    if (!state) return;
    if (currentView === 'sections') renderSections();
    else if (currentView === 'cards') renderCards();
    else if (currentView === 'datasource') renderDatasource(force);
    else if (currentView === 'test') renderTest();
    else if (currentView === 'about') renderAbout();
  }

  function sync() {
    if (!state) return;
    applyTheme(state.theme);
    if (window.__liquidGlass) window.__liquidGlass.setPrefs(state.config);
    renderPills();
    $('#footVersion').textContent = `v${state.version}`;
    $('#footApi').textContent = `本地接口 :${state.status.httpPort}${state.status.apiListening ? ' 已就绪' : ' 未监听'}`;
    const dsOk = !!state.ds && !state.ds.lastError;
    const dot = $('#connDot');
    dot.dataset.level = dsOk ? 'ok' : 'warn';
    const active = document.activeElement;
    const typing = active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName);
    if (!typing) renderCurrent();
  }

  function renderPills() {
    const cfg = state.config;
    const themeName = (state.theme && state.theme.name) || cfg.theme;
    const ds = state.ds || {};
    const dsLabel = ds.base ? (ds.lastError ? '数据源异常' : '数据源正常') : '未配置数据源';
    const dsOk = !!ds.base && !ds.lastError;
    $('#pills').innerHTML =
      `<span class="pill">主题 <b>${esc(themeName)}</b></span>` +
      `<span class="pill">卡片 <b>${state.cards.length}</b></span>` +
      `<span class="pill">分区 <b>${cfg.sections.filter((section) => section.enabled).length}/${cfg.sections.length}</b></span>` +
      `<span class="pill" data-ok="${dsOk ? 1 : 0}">${dotSvg()}${esc(dsLabel)}</span>` +
      `<span class="pill">端口 <b>${cfg.httpPort}</b></span>`;
  }

  function dotSvg() {
    return '<span class="dot" style="width:6px;height:6px;display:inline-block;border-radius:50%;background:currentColor"></span>';
  }

  /* ---------------------------------------------------------------- 分区管理 */

  function sectionCardChips(section) {
    const cards = (state.sectionCards && state.sectionCards[section.id]) || [];
    const names = cards.slice(0, 5).map((card) => card.title);
    const more = cards.length > 5 ? `<span class="chip-tag">+${cards.length - 5}</span>` : '';
    const ext = section.cards.includes('__external__') ? '<span class="chip-tag ext">数据源卡片</span>' : '';
    return ext + names.map((name) => `<span class="chip-tag">${esc(name)}</span>`).join('') + more;
  }

  function renderSections() {
    const cfg = state.config;
    const host = $('#sectionsView');
    const enabledCount = cfg.sections.filter((section) => section.enabled).length;
    host.innerHTML =
      `<div class="row between" style="margin-bottom:10px">
        <div class="row" style="gap:8px">
          <button class="btn primary" data-act="add">${icon('plus')}新建分区</button>
          <button class="btn" data-act="toggleAll">${icon('display')}${enabledCount ? '隐藏全部分区' : '显示全部分区'}</button>
        </div>
        <div class="muted">已启用 ${enabledCount} / ${cfg.sections.length} 个分区 · 只管理内容，不再创建独立窗口</div>
      </div>` +
      (cfg.sections.length
        ? `<div class="wlist">${cfg.sections.map((section, index) => sectionRow(section, index)).join('')}</div>`
        : '<div class="tile empty">还没有分区，点左上角「新建分区」创建卡片分组</div>') +
      `<div class="section-title">统一面板操作</div>
       <div class="tile">
         <div class="kv"><span>卡片操作</span><span>卡片按钮直接下发动作；右键可移动分区或从总览隐藏；拖动卡片右上角手柄可调整跨列 / 跨行大小</span></div>
         <div class="kv"><span>调整布局</span><span>使用分区列表的上下箭头调整顺序，标题栏可折叠 / 展开</span></div>
         <div class="kv"><span>窗口操作</span><span>主面板支持拖动、缩放、最小化；关闭后从托盘或快捷键重新打开</span></div>
         <div class="kv"><span>副屏扩展</span><span>面板实例与显示器独立绑定，可整面板迁移或复制，无需改动卡片结构</span></div>
       </div>`;

    host.onclick = async (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const id = btn.dataset.id;
      if (act === 'add') {
        state = await window.zbd.addSection({ name: '新分区', cards: ['monitor'] });
        sync();
        toast('已创建分区');
      } else if (act === 'toggleAll') {
        const enable = enabledCount === 0;
        const sections = cfg.sections.map((section) => Object.assign({}, section, { enabled: enable }));
        await patch({ sections }, enable ? '全部分区已显示' : '全部分区已隐藏');
      } else if (act === 'remove') {
        state = await window.zbd.removeSection(id);
        sync();
        toast('分区已删除');
      } else if (act === 'toggle') {
        const section = cfg.sections.find((item) => item.id === id);
        state = await window.zbd.setSection(id, { enabled: !section.enabled });
        sync();
      } else if (act === 'up' || act === 'down') {
        const index = cfg.sections.findIndex((item) => item.id === id);
        const nextIndex = act === 'up' ? index - 1 : index + 1;
        if (index < 0 || nextIndex < 0 || nextIndex >= cfg.sections.length) return;
        const sections = [...cfg.sections];
        [sections[index], sections[nextIndex]] = [sections[nextIndex], sections[index]];
        await patch({ sections }, '分区顺序已更新');
      }
    };

    host.onchange = async (ev) => {
      const el = ev.target;
      if (el.dataset.field === 'name' && el.dataset.id) {
        state = await window.zbd.setSection(el.dataset.id, { name: el.value.trim() || '功能分区' });
        sync();
      }
    };
  }

  function sectionRow(section, index) {
    const count = state.config.sections.length;
    return `<div class="wrow" data-id="${esc(section.id)}">
      <button class="switch ${section.enabled ? 'on' : ''}" data-act="toggle" data-id="${esc(section.id)}" title="${section.enabled ? '隐藏分区' : '显示分区'}"></button>
      <div class="grow" style="min-width:0">
        <input class="wname-in" data-field="name" data-id="${esc(section.id)}" value="${esc(section.name)}" style="all:unset;font-size:13px;font-weight:600;color:var(--text-main);width:100%;cursor:text" />
        <div class="chips">${sectionCardChips(section)}</div>
      </div>
      <span class="chip-tag">${section.collapsed ? '已折叠' : '已展开'}</span>
      <button class="iconbtn" data-act="up" data-id="${esc(section.id)}" title="上移分区" ${index === 0 ? 'disabled' : ''}>↑</button>
      <button class="iconbtn" data-act="down" data-id="${esc(section.id)}" title="下移分区" ${index === count - 1 ? 'disabled' : ''}>↓</button>
      <button class="iconbtn danger" data-act="remove" data-id="${esc(section.id)}" title="删除分区">${icon('close')}</button>
    </div>`;
  }

  /* ---------------------------------------------------------------- 卡片视图 */

  function renderCards() {
    const cfg = state.config;
    const mods = moduleList();
    const host = $('#cardsView');
    const modRow = (name, title, hint) =>
      `<div class="row between" style="padding:7px 0">
         <div><div style="font-size:12.5px;font-weight:600">${title}</div><div class="muted">${hint}</div></div>
         <button class="switch ${mods.includes(name) ? 'on' : ''}" data-mod="${name}"></button>
       </div>`;

    host.innerHTML =
      `<div class="grid2">
        <div class="tile">
          <div class="section-title" style="margin-top:0">内置模块</div>
          ${modRow('utility', '电费与燃气', '余额、本期用量、预计可用天数与预警着色')}
          ${modRow('oil', '油价', '按省份拉取 92/95/0# 汽油价')}
          ${modRow('gold', '金价', '上海金 AU9999 日 K 与涨跌幅')}
          ${modRow('weather', '天气', '实时温度、体感、湿度与今日温差')}
          <div class="row between" style="padding:7px 0;border-top:1px dashed color-mix(in srgb, var(--text-main) 8%, transparent)">
            <div><div style="font-size:12.5px;font-weight:600">本机监控卡片</div><div class="muted">CPU / 内存 / 磁盘 / 网络 / 电池，可直接上屏</div></div>
            <button class="switch ${cfg.monitorEnabled ? 'on' : ''}" data-monitor="1"></button>
          </div>
        </div>
        <div class="tile">
          <div class="section-title" style="margin-top:0">推送一张自定义卡片（本地联调）</div>
          <div class="field" style="margin-bottom:8px"><label>卡片 ID</label><input id="pushId" placeholder="ha_consumables" /></div>
          <div class="field" style="margin-bottom:8px"><label>卡片标题</label><input id="pushTitle" placeholder="全屋耗材雷达" /></div>
          <div class="field" style="margin-bottom:8px"><label>items（JSON 数组，支持 kv / progress / metric / button）</label>
            <textarea id="pushItems" style="min-height:92px">[{"type":"progress","label":"客厅空净滤芯","value":"68%","percent":68,"level":"ok"},{"type":"kv","label":"洗碗机漂洗剂","value":"缺料","level":"crit"}]</textarea>
          </div>
          <button class="btn primary" data-act="push">${icon('plus')}推送到看板</button>
          <button class="btn ghost" data-act="clear">清除</button>
        </div>
      </div>
      <div class="section-title">当前卡片（${state.cards.length}）</div>
      <div class="clist">${
        state.cards.length
          ? state.cards
              .map((c) => {
                const owners = cfg.sections.filter((section) => section.cards.includes(c.id) || (c.external && section.cards.includes('__external__'))).map((section) => section.name);
                return `<div class="crow">
                  <span class="cchip">${window.cardIcon(c.id)}</span>
                  <div class="grow" style="min-width:0">
                    <div class="cttl">${esc(c.title)} ${c.external ? '<span class="chip-tag ext">外部</span>' : '<span class="chip-tag">内置</span>'}</div>
                    <div class="csub">${esc(c.subtitle || '—')} · ${c.items.length} 项 · 归属：${esc(owners.join(' / ') || '未加入总览')}</div>
                  </div>
                  <span class="chip-tag">${owners.length ? '总览中' : '未上屏'}</span>
                </div>`;
              })
              .join('')
          : '<div class="tile empty">暂无卡片：配置数据源或开启内置模块后自动出现</div>'
      }</div>`;

    host.onclick = async (ev) => {
      const sw = ev.target.closest('[data-mod]');
      if (sw) {
        await toggleModule(sw.dataset.mod);
        return;
      }
      if (ev.target.closest('[data-monitor]')) {
        await patch({ monitorEnabled: !cfg.monitorEnabled }, cfg.monitorEnabled ? '本机监控已关闭' : '本机监控已开启');
        return;
      }
      const act = ev.target.closest('[data-act]');
      if (act && act.dataset.act === 'push') {
        const id = $('#pushId').value.trim();
        const title = $('#pushTitle').value.trim() || id;
        let items = [];
        try {
          items = JSON.parse($('#pushItems').value);
        } catch (err) {
          toast('items 不是合法 JSON');
          return;
        }
        if (!id) {
          toast('请填写卡片 ID');
          return;
        }
        state = await window.zbd.pushCard({ id, title, items });
        sync();
        toast(`已推送卡片 ${id}`);
        return;
      }
      if (act && act.dataset.act === 'clear') {
        $('#pushId').value = '';
        $('#pushTitle').value = '';
        $('#pushItems').value = '[]';
      }
    };
  }

  /* ---------------------------------------------------------------- 数据源视图 */

  function sgccText(st) {
    if (!st) return '—';
    if (state && state.config && !state.config.sgccEnabled) return '已关闭，电费按数据源余额显示';
    if (st.busy) return '正在向国网查询…';
    if (st.ok && st.balance != null) {
      const t = new Date(st.at || Date.now());
      const hh = String(t.getHours()).padStart(2, '0');
      const mm = String(t.getMinutes()).padStart(2, '0');
      let text = `余额 ¥${Number(st.balance).toFixed(2)} · ${hh}:${mm} 更新`;
      if (st.consTail) text += ` · 户号尾号 ${st.consTail}`;
      if (st.error) text += ` · ${st.message}`;
      return text;
    }
    if (st.error === 'rate_limited' && st.cooldownUntil) {
      const d = new Date(st.cooldownUntil);
      return `${st.message}（约 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')} 后自动恢复）`;
    }
    return st.message || '尚未获取';
  }

  function datasourceHtml() {
    return `
      <div class="section-title" style="margin-top:0">NAS 聚合数据源</div>
      <div class="tile">
        <div class="form-grid">
          <div class="field" style="grid-column:span 2"><label>数据源地址（返回 /zhabao.json 的网关）</label><input id="dsUrl" placeholder="http://192.168.1.10:8123" /></div>
          <div class="field"><label>同步间隔（秒）</label><input id="dsSec" type="number" min="20" max="86400" /></div>
        </div>
        <div class="row" style="margin-top:10px">
          <button class="btn primary" id="dsTest">${icon('net')}测试连接</button>
          <button class="btn" id="dsSave">保存并立即同步</button>
          <span class="muted" id="dsResult">—</span>
        </div>
      </div>

      <div class="section-title">水电气录入（数据源未下发时使用）</div>
      <div class="grid2">
        <div class="tile">
          <div class="section-title" style="margin-top:0">电费</div>
          <div class="form-grid">
            <div class="field"><label>余额（元，负数表示欠费，留空表示待录入）</label><input id="elecBalance" type="number" step="0.01" /></div>
            <div class="field"><label>本月用量</label><input id="elecUsage" placeholder="312 kWh" /></div>
            <div class="field"><label>本月费用（元）</label><input id="elecCost" type="number" step="0.01" /></div>
            <div class="field"><label>自动充值</label><button class="switch" id="elecAuto"></button></div>
          </div>
        </div>
        <div class="tile">
          <div class="section-title" style="margin-top:0">燃气</div>
          <div class="form-grid">
            <div class="field"><label>余额（元，负数表示欠费，留空表示待录入）</label><input id="gasBalance" type="number" step="0.01" /></div>
            <div class="field"><label>本月用量</label><input id="gasUsage" placeholder="18 m³" /></div>
            <div class="field"><label>本月费用（元）</label><input id="gasCost" type="number" step="0.01" /></div>
            <div class="field"><label>自动充值</label><button class="switch" id="gasAuto"></button></div>
          </div>
        </div>
      </div>

      <div class="section-title">网上国网 · 电费真实余额</div>
      <div class="tile">
        <div class="row between" style="margin-bottom:10px">
          <div>
            <div style="font-size:12.5px;font-weight:600">备用：桌面直连 95598 查询余额</div>
            <div class="muted" id="sgccStatus">—</div>
          </div>
          <button class="switch" id="sgccEnabled"></button>
        </div>
        <div class="form-grid">
          <div class="field"><label>登录手机号</label><input id="sgccAccount" placeholder="网上国网登录手机号" /></div>
          <div class="field"><label>登录密码（留空则保持已保存的摘要）</label><input id="sgccPassword" type="password" placeholder="••••••" /></div>
          <div class="field"><label>户号尾号（选填，多户号时指定）</label><input id="sgccConsTail" placeholder="0984" /></div>
        </div>
        <div class="row" style="margin-top:10px">
          <button class="btn primary" id="sgccTest">保存并测试余额</button>
          <button class="btn" id="sgccRefresh">立即刷新</button>
          <span class="muted" id="sgccResult">—</span>
        </div>
        <div class="muted" style="margin-top:8px">默认关闭：电费、本月用电都从 NAS 采集端读取，与手机端完全同源。仅在 NAS 无数据时，才开启此项作为桌面备用通道；密码只保存 32 位 MD5。</div>
      </div>

      <div class="section-title">主题与排版</div>
      <div class="tile">
        <div class="themes" id="themeCards"></div>
        <div class="liquid-tune" id="liquidTune">
          <div class="lt-head">液态玻璃外观 <span class="muted">仅对「液态玻璃」主题生效</span></div>
          <div class="form-grid">
            <div class="field"><label>玻璃不透明度 <b id="ltOpacityVal"></b></label><input id="ltOpacity" type="range" min="0" max="60" step="1" data-key="liquidOpacity" /></div>
            <div class="field"><label>玻璃色调</label><input id="ltTint" type="color" data-key="liquidTint" /></div>
            <div class="field"><label>液态感（折射强度） <b id="ltRefVal"></b></label><input id="ltRef" type="range" min="0" max="100" step="1" data-key="liquidRefraction" /></div>
            <div class="field"><label>光晕强度 <b id="ltGlowVal"></b></label><input id="ltGlow" type="range" min="0" max="40" step="1" data-key="liquidGlow" /></div>
            <div class="field"><label>光晕大小 <b id="ltGlowSizeVal"></b></label><input id="ltGlowSize" type="range" min="0" max="100" step="1" data-key="liquidGlowSize" /></div>
            <div class="field"><label>桌面透视（100% 可看清壁纸） <b id="ltBackdropVal"></b></label><input id="ltBackdrop" type="range" min="0" max="100" step="1" data-key="liquidBackdrop" /></div>
          </div>
        </div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>字号额外缩放（在看板自动适配基础上微调，0.7 – 2.0）</label><input id="fontScale" type="number" min="0.7" max="2" step="0.05" /></div>
          <div class="field"><label>城市</label><input id="city" /></div>
          <div class="field"><label>省份（油价按省拉取）</label><input id="province" /></div>
        </div>
      </div>

      <div class="section-title">外观与本地服务</div>
      <div class="tile">
        <div class="form-grid">
          <div class="field"><label>本地 HTTP 端口</label><input id="httpPort" type="number" min="1024" max="65535" /></div>
          <div class="field"><label>接口令牌（留空不校验，X-Zhb-Token）</label><input id="apiToken" placeholder="留空表示不校验" /></div>
          <div class="field"><label>开机自启（仅安装版生效）</label><button class="switch" id="launchAtLogin"></button></div>
          <div class="field"><label>启动时隐藏桌面看板（托盘可重新打开）</label><button class="switch" id="startHidden"></button></div>
        </div>
        <div class="muted" style="margin-top:8px">局域网内可用手机 / 脚本直接推送卡片：<code>POST http://&lt;本机IP&gt;:${state ? state.status.httpPort : 8899}/api/v1/cards/{id}</code></div>
      </div>

      <div class="section-title">Home Assistant 直连（可选）</div>
      <div class="tile">
        <div class="row between" style="margin-bottom:10px">
          <div><div style="font-size:12.5px;font-weight:600">启用 HA 实体直连</div><div class="muted">填写长期访问令牌后按实体拉取状态并生成 ha_direct 卡片</div></div>
          <button class="switch" id="haEnabled"></button>
        </div>
        <div class="form-grid">
          <div class="field"><label>HA 地址</label><input id="haUrl" placeholder="http://192.168.1.10:8123" /></div>
          <div class="field"><label>长期访问令牌</label><input id="haToken" type="password" placeholder="eyJhbGciOi..." /></div>
        </div>
        <div class="field" style="margin-top:10px"><label>实体 ID（每行一个）</label><textarea id="haEntities" placeholder="sensor.living_room_filter_life&#10;sensor.door_lock_battery"></textarea></div>
        <button class="btn" id="haSave" style="margin-top:10px">保存 HA 配置</button>
      </div>`;
  }

  function bindDatasource() {
    const host = $('#datasourceView');
    const val = (id) => $('#' + id).value.trim();

    host.addEventListener('change', async (ev) => {
      const id = ev.target.id;
      if (!id) return;
      if (id === 'dsUrl') {
        await patch({ dataSourceUrl: val('dsUrl') }, '数据源已更新');
      } else if (id === 'dsSec') {
        await patch({ dataSourceSec: Number(val('dsSec')) }, '同步间隔已保存');
      } else if (id === 'elecBalance') {
        const raw = val('elecBalance');
        await patch({ elecBalance: raw === '' ? null : Number(raw) }, '电费余额已保存');
      } else if (id === 'elecUsage') {
        await patch({ elecUsage: val('elecUsage') });
      } else if (id === 'elecCost') {
        await patch({ elecMonthCost: Number(val('elecCost')) });
      } else if (id === 'gasBalance') {
        const raw = val('gasBalance');
        await patch({ gasBalance: raw === '' ? null : Number(raw) }, '燃气余额已保存');
      } else if (id === 'gasUsage') {
        await patch({ gasUsage: val('gasUsage') });
      } else if (id === 'gasCost') {
        await patch({ gasMonthCost: Number(val('gasCost')) });
      } else if (id === 'fontScale') {
        await patch({ fontScale: Number(val('fontScale')) }, '字号已更新');
      } else if (id === 'city') {
        await patch({ city: val('city') }, '城市已更新');
      } else if (id === 'province') {
        await patch({ province: val('province') }, '省份已更新');
      } else if (id === 'httpPort') {
        await patch({ httpPort: Number(val('httpPort')) }, '端口已更新，接口将自动重启');
      } else if (id === 'apiToken') {
        await patch({ apiToken: val('apiToken') }, '令牌已保存');
      } else if (id === 'haUrl') {
        await patch({ haUrl: val('haUrl') });
      } else if (id === 'haToken') {
        await patch({ haToken: val('haToken') });
      } else if (id === 'haEntities') {
        const list = val('haEntities').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
        await patch({ haEntities: list }, 'HA 实体已保存');
      } else if (id === 'sgccAccount') {
        await patch({ sgccAccount: val('sgccAccount') }, '国网手机号已保存');
      } else if (id === 'sgccConsTail') {
        await patch({ sgccConsTail: val('sgccConsTail') }, '户号尾号已保存');
      }
    });

    host.addEventListener('click', async (ev) => {
      const t = ev.target;
      if (t.id === 'dsTest' || (t.closest && t.closest('#dsTest'))) {
        const result = $('#dsResult');
        result.textContent = '正在连接…';
        const probe = await window.zbd.probeData(val('dsUrl'));
        result.textContent = probe.ok
          ? `连接成功 · ${probe.ms}ms · 版本 ${probe.version || '未标注'} · 外部卡片 ${probe.cards_count} 张`
          : `连接失败 · ${probe.error}`;
        return;
      }
      if (t.id === 'dsSave' || (t.closest && t.closest('#dsSave'))) {
        await patch({ dataSourceUrl: val('dsUrl'), dataSourceSec: Number(val('dsSec')) }, '已保存，正在同步');
        await window.zbd.refreshAll(true);
        toast('同步完成');
        return;
      }
      if (t.id === 'haSave' || (t.closest && t.closest('#haSave'))) {
        const list = val('haEntities').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
        await patch({ haUrl: val('haUrl'), haToken: val('haToken'), haEntities: list }, 'HA 配置已保存');
        await window.zbd.refreshAll(true);
        return;
      }
      if (t.id === 'sgccTest' || (t.closest && t.closest('#sgccTest'))) {
        const result = $('#sgccResult');
        result.textContent = '正在登录国网并查询余额…';
        const res = await window.zbd.sgccTest({
          account: val('sgccAccount'),
          password: val('sgccPassword'),
          consTail: val('sgccConsTail')
        });
        if (res && res.state) {
          state = res.state;
          sync();
        }
        $('#sgccPassword').value = '';
        const st = (res && res.status) || (state && state.sgcc);
        result.textContent = sgccText(st);
        toast(st && st.ok ? `余额已更新：¥${Number(st.balance).toFixed(2)}` : '国网余额暂未取到');
        return;
      }
      if (t.id === 'sgccRefresh' || (t.closest && t.closest('#sgccRefresh'))) {
        const result = $('#sgccResult');
        result.textContent = '正在刷新…';
        const res = await window.zbd.sgccRefresh();
        if (res && res.state) {
          state = res.state;
          sync();
        }
        const st = (res && res.status) || (state && state.sgcc);
        result.textContent = sgccText(st);
        toast(st && st.ok ? '国网余额已刷新' : '刷新失败，稍后自动重试');
        return;
      }
      const sw = t.closest('.switch');
      if (!sw) return;
      const cfg = state.config;
      if (sw.id === 'elecAuto') await patch({ elecAutoPay: !cfg.elecAutoPay });
      else if (sw.id === 'gasAuto') await patch({ gasAutoPay: !cfg.gasAutoPay });
      else if (sw.id === 'launchAtLogin') await patch({ launchAtLogin: !cfg.launchAtLogin }, cfg.launchAtLogin ? '已关闭开机自启' : '已开启开机自启');
      else if (sw.id === 'startHidden') await patch({ startHidden: !cfg.startHidden }, cfg.startHidden ? '启动时将直接显示主面板' : '启动时将隐藏主面板到托盘'); else if (sw.id === 'haEnabled') await patch({ haEnabled: !cfg.haEnabled }, cfg.haEnabled ? 'HA 直连已关闭' : 'HA 直连已开启');
      else if (sw.id === 'sgccEnabled') await patch({ sgccEnabled: !cfg.sgccEnabled }, cfg.sgccEnabled ? '已关闭桌面直连' : '已开启桌面直连');
    });

    $('#themeCards').addEventListener('click', async (ev) => {
      const card = ev.target.closest('[data-theme]');
      if (!card) return;
      await patch({ theme: card.dataset.theme }, '主题已切换');
    });
  }

  const THEMES = [
    { id: 'door', name: '中式暗夜玻璃', hint: '暖金强调 · 默认', bg: 'linear-gradient(140deg,#16181d,#0a0b0e)', accent: '#e9c77c' },
    { id: 'tech', name: '科技蓝面板', hint: '深海军蓝 + 青色', bg: 'linear-gradient(140deg,#0a1728,#03060c)', accent: '#22d3ee' },
    { id: 'oled', name: '纯黑防烧屏', hint: 'OLED / 电视', bg: 'linear-gradient(140deg,#000,#0e1014)', accent: '#f5c85a' },
    { id: 'glass', name: '毛玻璃 · 深色', hint: '透明磨砂 · 默认', bg: 'linear-gradient(140deg,#1b2338,#080b14)', accent: '#8eaaff' },
    { id: 'glassLight', name: '毛玻璃 · 浅色', hint: '日间透明磨砂', bg: 'linear-gradient(140deg,#eef3ff,#dbe6f8)', accent: '#3a6af5' },
    { id: 'liquid', name: '液态玻璃 · 深色', hint: 'iOS 26 液态玻璃', bg: 'linear-gradient(140deg,#1c1f27,#0b0c11)', accent: '#c6d6ff' },
    { id: 'liquidLight', name: '液态玻璃 · 浅色', hint: '日间液态玻璃', bg: 'linear-gradient(140deg,#f4f6fa,#dfe4ee)', accent: '#2a4a94' }
  ];

  function renderDatasource(force) {
    const host = $('#datasourceView');
    if (!mounted.datasource) {
      host.innerHTML = datasourceHtml();
      bindDatasource();
      mounted.datasource = true;
    }
    const cfg = state.config;
    const setVal = (id, v) => {
      const el = $('#' + id);
      if (!el || el === document.activeElement) return;
      el.value = v == null ? '' : v;
    };
    setVal('dsUrl', cfg.dataSourceUrl);
    setVal('dsSec', cfg.dataSourceSec);
    setVal('elecBalance', cfg.elecBalance == null ? '' : cfg.elecBalance);
    setVal('elecUsage', cfg.elecUsage);
    setVal('elecCost', cfg.elecMonthCost);
    setVal('gasBalance', cfg.gasBalance == null ? '' : cfg.gasBalance);
    setVal('gasUsage', cfg.gasUsage);
    setVal('gasCost', cfg.gasMonthCost);
    setVal('fontScale', cfg.fontScale);
    setVal('city', cfg.city);
    setVal('province', cfg.province);
    setVal('httpPort', cfg.httpPort);
    setVal('apiToken', cfg.apiToken);
    setVal('haUrl', cfg.haUrl);
    setVal('haToken', cfg.haToken);
    setVal('haEntities', (cfg.haEntities || []).join('\n'));
    setVal('sgccAccount', cfg.sgccAccount);
    setVal('sgccConsTail', cfg.sgccConsTail);

    const setSwitch = (id, on) => {
      const el = $('#' + id);
      if (el) el.classList.toggle('on', !!on);
    };
    setSwitch('elecAuto', cfg.elecAutoPay);
    setSwitch('gasAuto', cfg.gasAutoPay);
    setSwitch('launchAtLogin', cfg.launchAtLogin);
    setSwitch('startHidden', cfg.startHidden);
    setSwitch('haEnabled', cfg.haEnabled);
    setSwitch('sgccEnabled', cfg.sgccEnabled);
    const stEl = $('#sgccStatus');
    if (stEl) stEl.textContent = sgccText(state.sgcc);

    const themeHost = $('#themeCards');
    if (themeHost && themeHost.dataset.theme !== cfg.theme) {
      themeHost.dataset.theme = cfg.theme;
      themeHost.innerHTML = THEMES.map(
        (t) => `<button class="theme-card ${cfg.theme === t.id ? 'on' : ''}" data-theme="${t.id}">
        <div class="theme-swatch" style="background:${t.bg}"><div style="height:100%;border-radius:8px;background:radial-gradient(70% 90% at 10% 0%, ${t.accent}33, transparent 60%)"></div></div>
        <div class="theme-name">${t.name}</div>
        <div class="theme-hint">${t.hint}</div>
      </button>`
      ).join('');
    }

    const tune = $('#liquidTune');
    if (tune) {
      const setVal = (id, val) => {
        const el = $('#' + id);
        // 正在拖动的滑杆 / 取色器不能被推送来的状态覆盖，否则滑块会回弹
        if (!el || el === document.activeElement) return;
        el.value = val;
      };
      setVal('ltOpacity', cfg.liquidOpacity);
      setVal('ltTint', cfg.liquidTint || '#ffffff');
      setVal('ltRef', cfg.liquidRefraction);
      setVal('ltGlow', cfg.liquidGlow);
      setVal('ltGlowSize', cfg.liquidGlowSize);
      setVal('ltBackdrop', cfg.liquidBackdrop);
      const label = () => {
        const o = $('#ltOpacityVal');
        const r = $('#ltRefVal');
        const g = $('#ltGlowVal');
        const gs = $('#ltGlowSizeVal');
        const bd = $('#ltBackdropVal');
        if (o) o.textContent = cfg.liquidOpacity + '%';
        if (r) r.textContent = cfg.liquidRefraction + '%';
        if (g) g.textContent = cfg.liquidGlow + '%';
        if (gs) gs.textContent = cfg.liquidGlowSize + '%';
        if (bd) bd.textContent = cfg.liquidBackdrop + '%';
      };
      label();
      tune.oninput = (ev) => {
        const el = ev.target;
        const key = el.dataset.key;
        if (!key) return;
        const val = key === 'liquidTint' ? el.value : Number(el.value);
        cfg[key] = val;
        state.config[key] = val;
        if (window.__liquidGlass) window.__liquidGlass.setPrefs(state.config);
        label();
        clearTimeout(liquidTimer);
        liquidTimer = setTimeout(async () => {
          try {
            state = await window.zbd.patchConfig({ [key]: val });
          } catch (err) {
            /* 忽略预览期间的保存失败，下一次交互会重试 */
          }
        }, 280);
      };
    }
  }

  /* ---------------------------------------------------------------- 自检视图 */

  function renderTest() {
    const host = $('#testView');
    const result = lastTest || state.selfTest;
    const rows = result
      ? result.items
          .map(
            (it) => `<div class="result">
              <span class="rok ${it.ok ? '' : 'bad'}">${icon(it.ok ? 'check' : 'close')}</span>
              <div class="grow">
                <div class="rname">${esc(it.name)}${it.ms != null ? ` <span class="muted">${it.ms}ms</span>` : ''}</div>
                <div class="rdesc">${esc(it.detail)}</div>
              </div>
            </div>`
          )
          .join('')
      : `<div class="tile empty">尚未运行自检。点击上方按钮，会直接读取当前电脑的 CPU、内存、磁盘、网卡、电池，并验证本地接口与数据源连通性。</div>`;

    const info = appInfo || {};
    host.innerHTML =
      `<div class="row between" style="margin-bottom:12px">
        <div class="row" style="gap:8px">
          <button class="btn primary" id="btnRunTest">${icon('monitor')}开始一键自检</button>
          <button class="btn" id="btnSample">${icon('refresh')}刷新本机指标</button>
        </div>
        <div class="muted">${result ? `通过 ${result.passed}/${result.total} · ${new Date(result.startedAt).toLocaleTimeString('zh-CN')}` : '覆盖 9 项系统与链路检查'}</div>
      </div>
      <div class="section-title">检查结果</div>
      ${rows}
      <div class="section-title">当前运行环境</div>
      <div class="tile">
        <div class="kv"><span>应用版本</span><span>ZhaBaoDesk ${esc(info.version || state.version)} · ${info.packaged ? '安装版' : '开发调试'}</span></div>
        <div class="kv"><span>运行时</span><span>Electron ${esc(info.electron || state.status.electron)} · Chromium ${esc(info.chrome || state.status.chrome)} · Node ${esc(info.node || state.status.node)}</span></div>
        <div class="kv"><span>系统</span><span>${esc((info.displays && info.displays.length) || 1)} 台显示器 · ${(info.displays || []).map((d) => `${d.size.width}×${d.size.height}@${d.scaleFactor}x`).join(' / ') || '—'}</span></div>
        <div class="kv"><span>数据目录</span><span>${esc(info.userData || '—')}</span></div>
        <div class="kv"><span>本地接口</span><span>http://127.0.0.1:${state.status.httpPort}/api/v1/health · ${state.status.apiListening ? '监听中' : '未监听'}</span></div>
      </div>`;

    host.onclick = async (ev) => {
      if (ev.target.closest('#btnRunTest')) {
        const btn = ev.target.closest('#btnRunTest');
        btn.disabled = true;
        btn.style.opacity = 0.6;
        try {
          lastTest = await window.zbd.runSelfTest();
          renderTest();
          toast(lastTest.allOk ? `自检通过 ${lastTest.passed}/${lastTest.total}` : `自检发现 ${lastTest.total - lastTest.passed} 项异常`);
        } finally {
          btn.disabled = false;
        }
      } else if (ev.target.closest('#btnSample')) {
        const stats = await window.zbd.monitorNow();
        toast(`CPU ${stats.cpu.percent.toFixed(0)}% · 内存 ${stats.mem.percent.toFixed(0)}% · 磁盘可用 ${stats.disk ? stats.disk.freeGB.toFixed(0) : '--'}G`);
      }
    };
  }

  /* ---------------------------------------------------------------- 关于视图 */

  function renderAbout() {
    const host = $('#aboutView');
    const info = appInfo || {};
    host.innerHTML = `
      <div class="grid2">
        <div class="tile">
          <div class="section-title" style="margin-top:0">版本</div>
          <div class="kv"><span>桌面端</span><span>ZhaBaoDesk ${esc(info.version || state.version)}</span></div>
          <div class="kv"><span>协议基线</span><span>zhabao-screensaver 1.5.0（卡片 / 配置 / 布局 / 动作全兼容）</span></div>
          <div class="kv"><span>主题</span><span>door / tech / oled（WCAG 对比度自动校正）</span></div>
          <div class="kv"><span>数据源</span><span>${esc(state.ds.base || '未配置')}</span></div>
          <div class="kv"><span>数据目录</span><span>${esc(info.userData || '—')}</span></div>
        </div>
        <div class="tile">
          <div class="section-title" style="margin-top:0">全局快捷键</div>
          <div class="kv"><span>显示 / 隐藏桌面看板</span><span><span class="kbd">Ctrl</span>+<span class="kbd">Alt</span>+<span class="kbd">H</span></span></div>
          <div class="kv"><span>打开设置与分区</span><span><span class="kbd">Ctrl</span>+<span class="kbd">Alt</span>+<span class="kbd">P</span></span></div>
          <div class="kv"><span>立即刷新数据</span><span><span class="kbd">Ctrl</span>+<span class="kbd">Alt</span>+<span class="kbd">R</span></span></div>
          <div class="kv"><span>一键自检本机</span><span><span class="kbd">Ctrl</span>+<span class="kbd">Alt</span>+<span class="kbd">S</span></span></div>
          <div class="kv"><span>循环切换主题</span><span><span class="kbd">Ctrl</span>+<span class="kbd">Alt</span>+<span class="kbd">T</span></span></div>
        </div>
      </div>
      <div class="section-title">本地 HTTP 接口（与安卓版协议一致）</div>
      <div class="tile">
        <div class="kv"><span>健康检查</span><span>GET /api/v1/health</span></div>
        <div class="kv"><span>配置读写</span><span>GET | POST /api/v1/config</span></div>
        <div class="kv"><span>推送 / 删除卡片</span><span>POST | DELETE /api/v1/cards/{id}</span></div>
        <div class="kv"><span>水电气 Webhook</span><span>POST /api/v1/utility</span></div>
        <div class="kv"><span>布局下发</span><span>POST /api/v1/layout</span></div>
        <div class="kv"><span>按钮动作</span><span>POST /api/v1/action</span></div>
        <div class="kv"><span>本机指标</span><span>GET /api/v1/monitor</span></div>
        <div class="kv"><span>一键自检</span><span>POST /api/v1/selftest</span></div>
        <div class="kv"><span>分区配置（桌面端扩展）</span><span>GET | POST /api/v1/sections</span></div>
        <div class="muted" style="margin-top:8px">API 令牌开启后，除 health 与首页外都需要请求头 <b>X-Zhb-Token</b>。</div>
      </div>`;
  }

  /* ---------------------------------------------------------------- 初始化 */

  function injectIcons() {
    $('#brandLogo').innerHTML = icon('bolt');
    $$('.navitem').forEach((b) => {
      const span = b.querySelector('.ni');
      if (span) span.innerHTML = icon(span.dataset.icon);
    });
    $('#btnRefresh').innerHTML = icon('refresh');
    $('#btnMin').innerHTML = icon('minus');
    $('#btnClose').innerHTML = icon('close');
  }

  function bindChrome() {
    $('#nav').addEventListener('click', (ev) => {
      const item = ev.target.closest('.navitem');
      if (item) switchView(item.dataset.view);
    });
    $('#btnMin').addEventListener('click', () => window.zbd.minimizePanel());
    $('#btnClose').addEventListener('click', () => window.zbd.closePanel());
    $('#btnRefresh').addEventListener('click', async () => {
      await window.zbd.refreshAll(true);
      toast('数据已刷新');
    });
    const initialTab = new URLSearchParams(location.search).get('tab');
    if (initialTab && VIEW_META[initialTab]) switchView(initialTab);

    window.zbd.onNavigate((tab) => {
      if (tab && VIEW_META[tab]) switchView(tab);
      else renderCurrent(true);
    });
  }

  async function boot() {
    injectIcons();
    bindChrome();
    appInfo = await window.zbd.appInfo();
    state = await window.zbd.getState();
    applyTheme(state.theme);
    sync();
    window.zbd.onState((s) => {
      state = s;
      if (s.selfTest) lastTest = s.selfTest;
      sync();
    });
  }

  boot();
})();
