/* ═══════════ 水道经纬 · 地图（河流折线渲染器） ═══════════
   折线（线宽=注文字数） · 方向箭头 · 航点 · 支流拓扑 · 终点旗
   古今对照双线层 + 改道区检测 */

const SJMAP = (() => {
  let map, tileLayer = null, tileMode = "physical", tileErrs = 0;
  const rivLayer = L.layerGroup();
  const wpLayer = L.layerGroup();
  const modernLayer = L.layerGroup();
  const devLayer = L.layerGroup();
  let selId = null;
  let onSelect = null;         // 回调：水道被点选
  let onWpClick = null;

  function init() {
    map = L.map("map", {
      attributionControl: false, zoomControl: true,
      center: [34.5, 111.5], zoom: 5,
      maxBounds: SJZ_CONF.bounds, maxBoundsViscosity: .6,
    });
    setBasemap("physical");
    modernLayer.addTo(map);
    devLayer.addTo(map);
    rivLayer.addTo(map);
    wpLayer.addTo(map);
  }

  function setBasemap(mode) {
    if (tileLayer) map.removeLayer(tileLayer);
    tileMode = mode; tileErrs = 0;
    const conf = BASEMAPS[mode];
    tileLayer = L.tileLayer(conf.url, { maxZoom: conf.maxZoom, maxNativeZoom: conf.maxNative }).addTo(map);
    tileLayer.on("tileerror", () => {
      if (++tileErrs > 6 && tileMode !== "physical") setBasemap("physical");  // 瓦片兜底
    });
  }

  const lineWeight = w => Math.max(1.6, Math.min(6, Math.sqrt(w.stats.zhuChars / 2600)));
  const colorOf = w => BASIN_COLORS[w.name] || "#2f5d70";
  let smoothing = false;

  /* Catmull-Rom 平滑（方案 2.3 进阶项）：航点折线 → 曲线细分；
     数据诚实由航点圆点承载——线为插值，点为实录 */
  function smoothPath(pts, seg = 6) {
    if (pts.length < 3 || !smoothing) return pts;
    const out = [];
    const P = i => pts[Math.max(0, Math.min(pts.length - 1, i))];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
      for (let t = 0; t < seg; t++) {
        const s = t / seg, s2 = s * s, s3 = s2 * s;
        out.push([
          .5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * s + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * s2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * s3),
          .5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * s + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * s2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * s3),
        ]);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  /* ── 水道折线 + 航点 ─────────────────────────────── */
  function render() {
    rivLayer.clearLayers(); wpLayer.clearLayers();
    SJZ.waterways.forEach(w => {
      if (!w.path || w.path.length < 2) return;
      const sel = w.id === selId;
      const line = L.polyline(smoothPath(w.path), {
        className: "rivline", smoothFactor: 0,
        color: sel ? "#b23a2e" : colorOf(w),
        weight: sel ? lineWeight(w) + 2.4 : lineWeight(w),
        opacity: sel ? 1 : .82,
        dashArray: w.stats.jumps > 2 ? "10 5" : null,
      });
      line.on("click", () => { select(w.id, {fly: false}); onSelect && onSelect(w); });
      line.bindTooltip(`${w.name} · ${w.stats.chars} 字 · ${w.waypoints.length} 航点`,
        { direction: "top", opacity: .95, className: "ftip" });
      line.addTo(rivLayer);
    });
  }

  function renderWaypoints(w) {
    wpLayer.clearLayers();
    w.waypoints.forEach((p, i) => {
      if (!p.pos) return;
      const dot = L.circleMarker(p.pos, {
        radius: p.source ? 4.5 : 3,
        color: "#f6f3e6", weight: 1.5, fillColor: p.jump ? "#b23a2e" : "#24495a", fillOpacity: 1,
      });
      dot.bindTooltip(`${p.name}${p.side ? " · " + p.side : ""}（${p.kind}）${p.jump ? " ⚠跳段" : ""}`,
        { direction: "top", opacity: .95 });
      dot.on("click", () => onWpClick && onWpClick(w, i));
      dot.addTo(wpLayer);
    });
    if (w.terminal && w.terminal.pos) {
      L.marker(w.terminal.pos, {
        icon: L.divIcon({ className: "", html: `<span class="termflag">入${w.terminal.target}</span>`, iconSize: null }),
      }).addTo(wpLayer);
    }
  }

  /* ── 古今对照：今水层 + 改道区 ─────────────────────
     NE 真实河线（data/modern_rivers.js）优先，config 手绘线兜底（按 linkTo 合并去重） */
  function modernSet() {
    const ne = (typeof SJZ_MODERN !== "undefined") ? SJZ_MODERN : [];
    const neLinks = new Set(ne.map(x => x.linkTo));
    return ne.concat(MODERN_RIVERS.filter(x => !neLinks.has(x.linkTo)));
  }

  function renderModern(on) {
    modernLayer.clearLayers(); devLayer.clearLayers();
    if (!on) return;
    const MS = modernSet();
    MS.forEach(m => {
      L.polyline(m.pts, { className: "modernline", smoothFactor: 0, color: m.color, weight: 3.4, opacity: .9, dashArray: "2 7" })
        .bindTooltip(`今·${m.key}`, { direction: "top" }).addTo(modernLayer);
    });
    // 改道区：古折线（对应水道）每段中点距今水线垂距 > DEVIATION_KM → 朱红高亮
    SJZ.waterways.forEach(w => {
      const m = MS.find(x => x.linkTo === w.name || x.linkTo === w.name.slice(0, -1));
      if (!m || w.path.length < 2) return;
      for (let i = 0; i < w.path.length - 1; i++) {
        const mid = [(w.path[i][0] + w.path[i + 1][0]) / 2, (w.path[i][1] + w.path[i + 1][1]) / 2];
        if (distToPolyline(mid, m.pts) > DEVIATION_KM) {
          L.polyline([w.path[i], w.path[i + 1]], {
            className: "devzone", smoothFactor: 0, color: "#b23a2e", weight: 7, opacity: .55,
          }).bindTooltip(`改道区 · ${w.name}（古今偏差 > ${DEVIATION_KM}km）`, { direction: "top" })
            .addTo(devLayer);
        }
      }
    });
  }

  function distToPolyline(pt, pts) {
    let best = 1e9;
    const R = 6371;
    const toXY = p => [R * p[1] * Math.PI / 180 * Math.cos(p[0] * Math.PI / 180), R * p[0] * Math.PI / 180];
    const [x, y] = toXY(pt);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = toXY(pts[i]), [x2, y2] = toXY(pts[i + 1]);
      const dx = x2 - x1, dy = y2 - y1;
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)));
    }
    return best;
  }

  /* ── 可视留白：面板遮挡下的取景让位（承旗舰站方舆 viewInsets · 梦华同构） ──
     此前点目标一律按整窗居中：循水/详情面板开着时（宽 560），目标落在整窗中心 x=720，
     距面板左缘只余百余像素，挤在可视地图区右侧。
     open：true = 面板随后必开（本站点飞行无不如此——reader.open / openWater 皆先飞后给 #panel 加 .open）。
     面板按布局盒量（offsetLeft / offsetTop），不受滑入动画进度影响；显示与否看 getClientRects
     （display:none 即 0——fixed 定位元素 offsetParent 恒为 null，拿它判断会把面板整段跳过）。
     基础留白实测（1440×900）：顶栏 = 页签 0–50 + 检索框 52–85 → t 92（与面板 top:92 同口径）；
     底栏 44 → b 50；左列水系树宽 236 → l 由 rail 右缘+24 顶到 260；r 基数 12，面板开着时
     顶到窗右缘−面板左缘+12。面板横跨整幅时无可让之位，不让。 */
  function viewInsets(open) {
    const sz = map.getSize(), ins = { l: 24, t: 92, r: 12, b: 50 };
    const rr = document.getElementById("rail"), pn = document.getElementById("panel");
    const tg = document.getElementById("railtoggle");
    /* 手机抽屉态（「纲目」按钮显示着）：本站取景都传 open:true——面板随后必开，抽屉随即收起、按钮隐去，左栏不必让位。
       不能量矩形：屏外的左栏宽度照旧 >0，滑动途中还量到半截 */
    if (tg && getComputedStyle(tg).display !== "none") { /* 不让 */ }
    else if (rr && rr.getBoundingClientRect().width > 0) ins.l = Math.max(ins.l, rr.getBoundingClientRect().right + 24);
    if (pn && pn.getClientRects().length && (open === true || pn.classList.contains("open"))){
      /* 抽屉还是卷宗看布局盒上缘：抽屉贴底（上缘落在容器下段），卷宗自顶栏下沿起。不能问计算样式 top 是否为 auto——
         定位元素的 top 解析值是用值（像素），抽屉也返回 "248px" */
      if (pn.offsetTop > sz.y * .25) ins.b = Math.max(ins.b, sz.y - pn.offsetTop + 12);
      else ins.r = Math.max(ins.r, sz.x - pn.offsetLeft + 12);
    }
    /* 留白不按比例收（旗舰的 .58/.6 收缩在这里反而不利）：窗口越窄，收剩的偏移越把目标推向面板边线、把取景挤到面板底下
       （梦华实测：1100 宽落点偏离带正中 47px；390 手机全屏卷宗下落点 x=95，正中应为 201）。只在面板横跨整幅（窄屏全屏卷宗，左右无可让之位）或竖跨整幅时不让——
       关掉面板后目标仍在正中 */
    if (ins.l + ins.r >= sz.x) ins.r = 12;
    if (ins.t + ins.b >= sz.y) ins.b = 50;
    return ins;
  }

  /* 点目标飞行：视心 = 目标 + (r−l)/2, (b−t)/2，目标即落在未被遮挡区的中心。
     按飞行收尾的那一级投影（旗舰 safeFlyTo 同口径）：动画态 flyTo 收尾不经 _limitZoom、不吸附缩放，传入级数原样生效；
     仅 animate:false / 无 3D 变换（flyTo 转交 setView、会吸附）才按吸附后的级别投影 */
  function flyFocus(pos, zoom, opts) {
    const i = viewInsets(true), any3d = L.Browser.any3d, snap = any3d ? map.options.zoomSnap : 1;
    const z = (any3d && !(opts && opts.animate === false)) || !snap ? zoom
      : Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), Math.round(zoom / snap) * snap));
    const p = map.project(pos, z);
    p.x += (i.r - i.l) / 2; p.y += (i.b - i.t) / 2;
    map.flyTo(map.unproject(p, z), zoom, opts);
  }

  /* ── 选中与飞行 ──────────────────────────────────── */
  function select(id, opt = {}) {
    selId = id;
    render();
    const w = SJZ.waterways.find(x => x.id === id);
    if (w) {
      renderWaypoints(w);
      if (opt.fly !== false && w.path.length > 1) {
        /* 按整条水道取景；面板随后必开（reader.open / openWater 两路皆然）→ 留白作 padding，
           整条水道横向落在 rail 右缘…面板左缘的可视带内（入图首屏全景取景不在此路，未动） */
        const i = viewInsets(true);
        map.fitBounds(L.latLngBounds(w.path).pad(.25), {
          animate: true, duration: 1.1,
          paddingTopLeft: [i.l, i.t], paddingBottomRight: [i.r, i.b],
        });
      }
    }
    /* onSelect 仅由用户点击触发（见折线 click）——此处不再回调，
       防 onSelect→openWater→select 的重入环（栈溢出根源） */
  }

  function flyTo(pos, zoom = 8) {
    flyFocus(pos, zoom, { duration: 1.0 });
  }

  return {
    init, render, select, flyTo, renderModern, setBasemap,
    get map() { return map; },
    set onSelect(fn) { onSelect = fn; },
    set onWpClick(fn) { onWpClick = fn; },
    get selected() { return selId; },
    toggleSmooth() { smoothing = !smoothing; render(); return smoothing; },
    get smoothing() { return smoothing; },
  };
})();
window.SJMAP = SJMAP;
