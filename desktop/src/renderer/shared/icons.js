/* 线性图标体系（24×24 网格、1.8 线宽、圆头端点），坐标与 Android 版 IconSet.java 一致 */
(function () {
  const PATHS = {
    utility: '<path d="M13.4 2.6 5.6 13.2h5.6l-1 8.2 8.2-11h-5.8z"/>',
    market:
      '<path d="M6.8 3.4 12 10.6 17.2 3.4M12 10.6v10M7.2 12.8h9.6M7.2 16h9.6"/>',
    weather:
      '<circle cx="12" cy="12" r="4.4"/><path d="M19.3 12h2.8M4.7 12H1.9M12 4.7V1.9M12 22.1v-2.8M17.2 17.2l2 2M4.8 4.8l2 2M17.2 6.8l2-2M4.8 19.2l2-2"/>',
    miot:
      '<path d="M2.8 10.8 12 3l9.2 7.8M5.4 9.4v10.8h13.2V9.4M9.6 20.2v-5h4.8v5"/>',
    ac: '<path d="M12 2.4v19.2M3.7 7.2 20.3 16.8M3.7 16.8 20.3 7.2"/>',
    lights:
      '<path d="M8.2 13.4c-2-1.4-3.2-3.3-3.2-5.4C5 4.7 8.1 2 12 2s7 2.7 7 6c0 2.1-1.2 4-3.2 5.4v2.2H8.2z"/><path d="M8.8 18.4h6.4M10 21.2h4"/>',
    vacuum:
      '<circle cx="12" cy="12.2" r="8.4"/><circle cx="12" cy="12.2" r="2.6"/><path d="M6.6 6.9h10.8"/>',
    feeder_ctl:
      '<path d="M3.2 10.4h17.6c0 5.4-3.9 9.8-8.8 9.8S3.2 15.8 3.2 10.4z"/><circle cx="8.4" cy="7" r="1.5"/><circle cx="12.4" cy="5.8" r="1.5"/><circle cx="15.8" cy="7.6" r="1.5"/>',
    ha_direct:
      '<rect x="6.8" y="6.8" width="10.4" height="10.4" rx="2.2"/><path d="M10 3.4v3.4M14 3.4v3.4M10 17.2v3.4M14 17.2v3.4M3.4 10H6.8M3.4 14H6.8M17.2 10h3.4M17.2 14h3.4"/>',
    monitor:
      '<rect x="3.2" y="4.6" width="17.6" height="12.2" rx="2"/><path d="M12 16.8v3.4M8.4 21.2h7.2M6.6 10.8h2.6l1.4-2.6 2 5.2 1.4-2.6h3.4"/>',
    star: '<path d="M12 2.6c1.2 4.8 4.6 8.2 9.4 9.4-4.8 1.2-8.2 4.6-9.4 9.4-1.2-4.8-4.6-8.2-9.4-9.4 4.8-1.2 8.2-4.6 9.4-9.4z"/>',

    /* —— 桌面端界面图标 —— */
    pin: '<path d="M9 3h6M10.5 3v6.2L7 13v1.6h10V13l-3.5-3.8V3"/><path d="M12 14.6V21"/>',
    lock: '<rect x="4.6" y="10.4" width="14.8" height="10" rx="2.4"/><path d="M8.2 10.4V7.6a3.8 3.8 0 0 1 7.6 0v2.8"/>',
    unlock: '<rect x="4.6" y="10.4" width="14.8" height="10" rx="2.4"/><path d="M8.2 10.4V7.6a3.8 3.8 0 0 1 7.3-1.3"/>',
    gear:
      '<circle cx="12" cy="12" r="3.2"/><path d="M19.2 13.6a7.6 7.6 0 0 0 0-3.2l2-1.5-2-3.4-2.3 1a7.7 7.7 0 0 0-2.8-1.6L13.6 2h-3.2l-.5 2.9A7.7 7.7 0 0 0 7.1 6.5l-2.3-1-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3.2l-2 1.5 2 3.4 2.3-1a7.7 7.7 0 0 0 2.8 1.6l.5 2.9h3.2l.5-2.9a7.7 7.7 0 0 0 2.8-1.6l2.3 1 2-3.4z"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    refresh:
      '<path d="M20 12a8 8 0 1 1-2.5-5.8"/><path d="M20 3.6V8h-4.4"/>',
    more: '<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>',
    check: '<path d="M4.6 12.8 9.6 17.8 19.4 6.6"/>',
    display:
      '<rect x="2.6" y="4" width="18.8" height="12.4" rx="2"/><path d="M12 16.4v4M8 20.4h8"/>',
    panel:
      '<rect x="3" y="3.6" width="18" height="16.8" rx="2.2"/><path d="M3 8.6h18M8.6 8.6v11.8"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    move: '<path d="M12 3v18M3 12h18M12 3 9.4 5.6M12 3l2.6 2.6M12 21l-2.6-2.6M12 21l2.6-2.6M3 12l2.6-2.6M3 12l2.6 2.6M21 12l-2.6-2.6M21 12l-2.6 2.6"/>',
    grip: '<path d="M8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
    bolt: '<path d="M13.4 2.6 5.6 13.2h5.6l-1 8.2 8.2-11h-5.8z"/>',
    chip: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
    folder: '<path d="M3 6.6h6l2 2.4h10v10.4H3z"/>',
    net: '<circle cx="12" cy="12" r="8.6"/><path d="M3.4 12h17.2M12 3.4c2.6 2.4 3.9 5.3 3.9 8.6S14.6 18.2 12 20.6c-2.6-2.4-3.9-5.3-3.9-8.6S9.4 5.8 12 3.4z"/>',
    info: '<circle cx="12" cy="12" r="8.8"/><path d="M12 10.8v5.4M12 7.8v.01"/>',
    warn: '<path d="M12 3.4 21 20H3z"/><path d="M12 9.4v4.4M12 16.8v.01"/>'
  };

  window.ZBD_ICON_PATHS = PATHS;
  window.icon = function icon(name, cls) {
    const body = PATHS[name] || PATHS.star;
    return `<svg class="ic ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  };
  window.cardIcon = function cardIcon(cardId) {
    return icon(PATHS[cardId] ? cardId : 'star');
  };
})();
