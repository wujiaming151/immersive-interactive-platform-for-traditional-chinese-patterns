// 卷云纹 · 提取与赋予 —— 主程序（纯 JavaScript + Canvas；只有摄像头手势用到 MediaPipe）
// 坐标约定：所有纹样点都用“瓦当半径 = 1”的归一化坐标，原点在瓦当中心。瓦当最外圈的边固定不动。
(function () {
  'use strict';
  var D = window.CLOUD_DATA;

  // ---------- 0. 可调参数 ----------
  var CFG = {
    MAX_RINGS: 5,       // 最多几个同心环（含中心）
    CAP: 15000,         // 纹样粒子上限（太多会卡）
    // 手势
    RATIO_FIST: 1.05,   // 握拳时 “指尖到手腕的平均距离 / 手掌长度” 约等于这个值（摄像头小窗里会显示当前比值）
    RATIO_OPEN: 1.85,   // 张开手时约等于这个值
    HAND_RANGE: 0.72,   // 右手在画面中间多大范围内移动就能照遍整个瓦当
    // 分工（两只手时按画面位置分，和是左手还是右手无关）：
    //   左半边的手 = 缩放（张开 = 1 原大小，握拳 = 最小）
    //   右半边的手 = 手电筒（移动 = 光的位置，张开 / 握拳 = 光圈大小）+ 转向（捏住拖动）
    // 只有一只手时：不管左右手，都只是手电筒，没有转向和缩放
    Z_MIN: 0.25,        // 缩放手握拳时最小缩到多少
    LIGHT_R_MAX: 0.62,  // 手电筒张开时的光圈半径（大面积扫）
    LIGHT_R_MIN: 0.10,  // 手电筒握拳时的光圈半径（聚成一束）
    LIGHT_R_MOUSE: 0.30,// 鼠标模式的默认光圈（Shift + 滚轮调大小）
    ZOOM_RESET_MS: 400, // 缩放手离开画面多久后，纹样自动回到原大小 1
    // 转向：右边的手拇指和食指捏住（其余手指伸开），然后拖动；松开后停在当前角度
    PINCH_ON: 0.38,     // 拇指尖到食指尖的距离 / 手掌长度 小于这个值 = 捏住
    PINCH_OFF: 0.55,    // 大于这个值 = 松开（两个值不同，防止在捏住 / 松开之间来回跳）
    DRAG_GAIN: 2.4,     // 手在画面里拖过一整个画面宽度，瓦当转多少（弧度，2.4 ≈ 140°）
    SMOOTH: 0.45,       // 手的位置平滑程度（0~1，越小越稳但越慢）
    YAW_MAX: 75,        // 最大左右偏转（度）
    PITCH_MAX: 45,      // 最大前后倾（度）
    F: 3.2,             // 透视强度：越小透视越夸张
    T: 0.16,            // 瓦当厚度
    MP_BASE: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.33',
    MODELS: ['./models/hand_landmarker.task',
             'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task']
  };
  var STORE_KEY = 'juanyun.designs.v1';
  function el(id) { return document.getElementById(id); }
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  // ---------- 1. 读取纹样单元 ----------
  function dec(a) { var f = new Float32Array(a.length); for (var i = 0; i < a.length; i++) f[i] = a[i] / 1000; return f; }
  var RIM = dec(D.rim), ORIG = dec(D.orig);
  var UNITS = {}, ORDER = [];
  var NAMES = { c3: '中心三卷', lat: '中心网格', sA: '卷涡 A', sB: '卷涡 B', sC: '卷涡 C', sD: '卷涡 D' };
  D.units.forEach(function (u) {
    u.p = dec(u.pts); u.name = NAMES[u.id] || u.name; UNITS[u.id] = u; ORDER.push(u.id);
    // 以单元自身的中心为原点，算出“单元半径” e（用来自动适配大小）
    var n = u.p.length / 2, mx = 0, my = 0, i;
    if (u.r0 === undefined) { for (i = 0; i < n; i++) { mx += u.p[2 * i]; my += u.p[2 * i + 1]; } mx /= n; my /= n; }
    var g = new Float32Array(u.p.length), e = 0;
    for (i = 0; i < n; i++) { g[2 * i] = u.p[2 * i] - mx; g[2 * i + 1] = u.p[2 * i + 1] - my; e = Math.max(e, Math.hypot(g[2 * i], g[2 * i + 1])); }
    u.g = g; u.e = e || 0.1;
  });
  var SRC = '田亚岐、孙周勇《椽头乾坤——陕西古代瓦当》，陕西人民出版社，2016年，第54页（拓片）';
  var INFO = {
    c3:  '取自圆瓦当拓片（图左）的中心部分：中心三卷及其环绕弧线。',
    lat: '取自圆瓦当拓片（图中）的中心网格圆。',
    sA:  '取自圆瓦当拓片（图左）外圈的单个卷涡，含连接弧线。',
    sB:  '取自圆瓦当拓片（图左）外圈的单个卷涡，含连接弧线。',
    sC:  '取自圆瓦当拓片（图左）外圈的单个卷涡，含连接弧线。',
    sD:  '取自圆瓦当拓片（图左）外圈的单个卷涡，含连接弧线。'
  };
  function unitInfo(id) {
    var u = UNITS[id];
    if (u.user) return '<b>' + esc(u.name) + '</b>（导入的纹样单元）<br>出处：' + esc(u.src || '出处不详') + '。';
    return '<b>' + u.name + '</b><br>' + INFO[id] + '<br>出处：' + SRC + '。<br>年代与类型归类：待补。';
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---------- 1b. 用户导入的纹样单元（保存在这个浏览器里，也会随设计文件一起导出） ----------
  var UKEY = 'juanyun.userUnits.v1';
  function registerUserUnit(rec) {
    if (!rec || !rec.id || !Array.isArray(rec.pts) || rec.pts.length < 6) return false;
    if (UNITS[rec.id]) return true;
    var g = new Float32Array(rec.pts.length), e = 0;
    for (var i = 0; i < rec.pts.length; i++) g[i] = rec.pts[i] / 1000;
    for (i = 0; i < g.length; i += 2) e = Math.max(e, Math.hypot(g[i], g[i + 1]));
    UNITS[rec.id] = { id: rec.id, name: String(rec.name || '导入的纹样').slice(0, 16), src: String(rec.src || '').slice(0, 80), user: true, g: g, e: e || 0.1, pts: rec.pts };
    ORDER.push(rec.id); return true;
  }
  function loadUserUnits() { try { var a = JSON.parse(lsGet(UKEY, '[]')); return Array.isArray(a) ? a : []; } catch (er) { return []; } }
  function saveUserUnits() {
    var a = ORDER.filter(function (id) { return UNITS[id].user; }).map(function (id) { var u = UNITS[id]; return { id: id, name: u.name, src: u.src, pts: u.pts }; });
    return lsSet(UKEY, JSON.stringify(a));
  }
  loadUserUnits().forEach(registerUserUnit);

  // ---------- 2. 设计（同心环） ----------
  // 设计 = { id, name, vessel:'wadang', rings:[{unit, r, n, size, rot}] }
  //   r：环的半径（以瓦当中心为圆心，0 = 中心，只放 1 个）；n：一圈几个（1~24）；size：单元大小倍数；rot：整环转角（度）
  var EXAMPLES = {
    1: { name: '示例组合 1', rings: [{ unit: 'c3', r: 0, n: 1, size: 1, rot: 0 }, { unit: 'sB', r: 0.72, n: 12, size: 1, rot: 0 }] },
    2: { name: '示例组合 2', rings: [{ unit: 'lat', r: 0, n: 1, size: 1, rot: 0 }, { unit: 'sA', r: 0.5, n: 8, size: 0.9, rot: 0 }, { unit: 'sC', r: 0.8, n: 10, size: 1, rot: 0 }] },
    3: { name: '示例组合 3', rings: [{ unit: 'lat', r: 0, n: 1, size: 0.8, rot: 0 }, { unit: 'sD', r: 0.4, n: 6, size: 1, rot: 0 }, { unit: 'sB', r: 0.64, n: 10, size: 0.9, rot: 15 }, { unit: 'sA', r: 0.86, n: 16, size: 1, rot: 0 }] }
  };
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function nextName() {
    var used = loadSaved().map(function (s) { return s.name; }), k = 1;
    while (used.indexOf('我的纹样 ' + k) >= 0) k++;
    return '我的纹样 ' + k;
  }
  function newDesign() { return { id: null, name: nextName(), vessel: 'wadang', shape: null, rings: [] }; }

  // ---------- 2b. 外形（圆 / 正方形 / 长方形 / 菱形 / 三角形 / 六边形 / 自己画） ----------
  // 外形用一圈“轮廓”表示：轮廓 = 外沿（1.0）；同心环 = 把轮廓按比例缩小（r）；单元沿着缩小的轮廓等距排布
  var SHAPES = {
    circle:   { name: '圆形' },
    square:   { name: '正方形', pts: [-1, -1, 1, -1, 1, 1, -1, 1] },
    rect:     { name: '长方形', pts: [-1, -0.62, 1, -0.62, 1, 0.62, -1, 0.62] },
    diamond:  { name: '菱形', pts: [0, -1, 1, 0, 0, 1, -1, 0] },
    triangle: { name: '三角形', pts: [0, -0.866, 1, 0.866, -1, 0.866] },
    hexagon:  { name: '六边形', pts: (function () { var a = []; for (var i = 0; i < 6; i++) { var t = -Math.PI / 2 + i * Math.PI / 3; a.push(Math.cos(t), Math.sin(t)); } return a; })() }
  };
  var SHAPE_ORDER = ['circle', 'square', 'rect', 'diamond', 'triangle', 'hexagon'];
  // 把一个多边形放到画面中间：按面积求重心，移到中心，再缩放到画面里
  function normPoly(a) {
    var n = a.length / 2, A2 = 0, cx = 0, cy = 0, i;
    for (i = 0; i < n; i++) {
      var x0 = a[2 * i], y0 = a[2 * i + 1], x1 = a[2 * ((i + 1) % n)], y1 = a[2 * ((i + 1) % n) + 1], cr = x0 * y1 - x1 * y0;
      A2 += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr;
    }
    if (Math.abs(A2) < 1e-6) return null;
    cx /= 3 * A2; cy /= 3 * A2;
    var out = [], mx = 0;
    for (i = 0; i < n; i++) { out.push(a[2 * i] - cx, a[2 * i + 1] - cy); mx = Math.max(mx, Math.abs(a[2 * i] - cx), Math.abs(a[2 * i + 1] - cy)); }
    var sc = 0.92 / mx;
    if (A2 < 0) {   // 统一成“在屏幕上顺时针”，和圆形的排布方向一致
      var rv = []; for (i = n - 1; i >= 0; i--) rv.push(out[2 * i], out[2 * i + 1]); out = rv;
    }
    return out.map(function (v) { return Math.round(v * sc * 1000) / 1000; });
  }
  var SHAPE_CACHE = {}, CIRCLE = null;
  function shapeOf(d) {
    var sp = d && d.shape, key = sp ? (sp.type === 'custom' ? 'c:' + sp.pts.join(',') : sp.type) : 'circle';
    if (SHAPE_CACHE[key]) return SHAPE_CACHE[key];
    var S;
    if (!sp || sp.type === 'circle' || (sp.type !== 'custom' && !SHAPES[sp.type])) S = CIRCLE || (CIRCLE = { circle: true, rim: RIM, perim: 2 * Math.PI, inr: 1, maxR: 1 });
    else S = buildShape(sp.type === 'custom' ? sp.pts : normPoly(SHAPES[sp.type].pts));
    SHAPE_CACHE[key] = S; return S;
  }
  function buildShape(poly) {
    var n = poly.length / 2, segs = [], tot = 0, i;
    for (i = 0; i < n; i++) {
      var x0 = poly[2 * i], y0 = poly[2 * i + 1], x1 = poly[2 * ((i + 1) % n)], y1 = poly[2 * ((i + 1) % n) + 1], L = Math.hypot(x1 - x0, y1 - y0);
      segs.push([x0, y0, x1, y1, tot, L]); tot += L;
    }
    // 沿轮廓等距取 720 个点
    var M = 720, SX = new Float32Array(M), SYs = new Float32Array(M), TAN = new Float32Array(M), si = 0;
    for (var k = 0; k < M; k++) {
      var at = k / M * tot; while (si < n - 1 && segs[si][4] + segs[si][5] < at) si++;
      var g = segs[si], f = g[5] ? (at - g[4]) / g[5] : 0;
      SX[k] = g[0] + (g[2] - g[0]) * f; SYs[k] = g[1] + (g[3] - g[1]) * f; TAN[k] = Math.atan2(g[3] - g[1], g[2] - g[0]);
    }
    // 起点：正上方（和圆形一样，从 12 点钟方向开始）
    var best = 0, bd = 9;
    for (k = 0; k < M; k++) { var da = Math.abs(Math.atan2(SX[k], -SYs[k])); if (da < bd - 1e-9 || (Math.abs(da - bd) < 1e-9 && -SYs[k] > -SYs[best])) { bd = da; best = k; } }
    var rx = new Float32Array(M), ry = new Float32Array(M), rt = new Float32Array(M);
    for (k = 0; k < M; k++) { var q = (k + best) % M; rx[k] = SX[q]; ry[k] = SYs[q]; rt[k] = TAN[q]; }
    // 每个方向上轮廓离中心多远（用来判断“点在第几圈”）
    var RHO = new Float32Array(360);
    for (k = 0; k < M; k++) { var b = Math.floor((Math.atan2(ry[k], rx[k]) + Math.PI) / (2 * Math.PI) * 360) % 360, dd = Math.hypot(rx[k], ry[k]); if (dd > RHO[b]) RHO[b] = dd; }
    for (var pass = 0; pass < 360; pass++) { var any = false; for (b = 0; b < 360; b++) if (!RHO[b]) { any = true; var l = RHO[(b + 359) % 360], r = RHO[(b + 1) % 360]; if (l || r) RHO[b] = Math.max(l, r); } if (!any) break; }
    var inr = 9, maxR = 0; for (b = 0; b < 360; b++) { inr = Math.min(inr, RHO[b]); maxR = Math.max(maxR, RHO[b]); }
    var S = { circle: false, poly: poly, M: M, x: rx, y: ry, tan: rt, perim: tot, RHO: RHO, inr: inr, maxR: maxR };
    // 外沿粒子：把拓片外沿（圆）的每个粒子，按它在圆上的位置搬到轮廓上，保留拓片外沿的粗细和斑驳
    var rim = new Float32Array(RIM.length);
    for (i = 0; i < RIM.length; i += 2) {
      var px = RIM[i], py = RIM[i + 1], rr = Math.hypot(px, py), t = ((Math.atan2(py, px) + Math.PI / 2) / (2 * Math.PI) % 1 + 1) % 1;
      var j = Math.floor(t * M) % M, tg = rt[j], off = 1 - rr;
      rim[i] = rx[j] - Math.sin(tg) * off; rim[i + 1] = ry[j] + Math.cos(tg) * off;
    }
    S.rim = rim;
    return S;
  }
  // 环上第 k 个单元（共 n 个）的位置和朝向
  function ringPos(S, r, k, n, rotDeg) {
    if (S.circle) { var phi = -Math.PI / 2 + k * 2 * Math.PI / n + rotDeg * Math.PI / 180; return [r * Math.cos(phi), r * Math.sin(phi), phi + Math.PI / 2]; }
    var t = ((k / n + rotDeg / 360) % 1 + 1) % 1, f = t * S.M, j = Math.floor(f) % S.M, j2 = (j + 1) % S.M, w = f - Math.floor(f);
    return [r * (S.x[j] + (S.x[j2] - S.x[j]) * w), r * (S.y[j] + (S.y[j2] - S.y[j]) * w), S.tan[j]];
  }
  // 一个点在第几圈（圆形 = 到中心的距离；其他外形 = 相对轮廓的比例）
  function gauge(S, x, y) {
    var d = Math.hypot(x, y); if (S.circle) return d;
    var b = Math.floor((Math.atan2(y, x) + Math.PI) / (2 * Math.PI) * 360) % 360;
    return d / (S.RHO[b] || 1);
  }
  var design = newDesign(), sel = -1, history = [];

  function hf(j, k) { var v = Math.sin(j * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); }
  // 自动适配：让一圈里的单元刚好排得下，不会挤成一团；用户的“单元大小”在这个基础上再乘
  function fitScale(r, n, e, S) {
    S = S || shapeOf(design);
    if (S.circle) {
      if (r < 0.005) return Math.min(1, 0.42 / e);
      var ur = n >= 2 ? r * Math.sin(Math.PI / n) * 0.95 : 0.3;
      ur = Math.min(ur, 0.32, Math.max(0.06, 0.97 - r));
      return Math.min(1.2, ur / e);
    }
    if (r < 0.005) return Math.min(1, 0.42 * Math.min(1, S.inr * 1.15) / e);
    var u2 = n >= 2 ? S.perim * r / n * 0.5 * 0.92 : 0.3;
    u2 = Math.min(u2, 0.32, Math.max(0.06, (0.97 - r) * S.inr));
    return Math.min(1.2, u2 / e);
  }
  function ringCount(rg) { return rg.r < 0.005 ? 1 : rg.n; }
  // 设计 → 所有粒子目标点 + “发现”锚点
  function designTargets(d) {
    var out = [], anchors = [], S = shapeOf(d);
    d.rings.forEach(function (rg, ri) {
      if (!rg.unit || !UNITS[rg.unit]) return;
      var u = UNITS[rg.unit], n = ringCount(rg), sc = fitScale(rg.r, n, u.e, S) * rg.size, keep = Math.min(1, sc), rot = rg.rot * Math.PI / 180;
      for (var k = 0; k < n; k++) {
        var rp = ringPos(S, rg.r, k, n, rg.rot);
        var px = rg.r < 0.005 ? 0 : rp[0], py = rg.r < 0.005 ? 0 : rp[1];
        var al = rg.r < 0.005 ? rot : rp[2], c = Math.cos(al), s = Math.sin(al);
        for (var j = 0; j < u.g.length; j += 2) {
          if (keep < 1 && hf(j, k + ri * 31) > keep) continue;
          var x = u.g[j] * sc, y = u.g[j + 1] * sc;
          out.push(px + x * c - y * s, py + x * s + y * c);
        }
        anchors.push({ id: rg.unit, x: px, y: py, rad: Math.max(0.12, u.e * sc * 0.8) });
      }
    });
    var m = out.length / 2;
    if (m > CFG.CAP) {                         // 超过上限就均匀抽稀
      var step = m / CFG.CAP, o2 = new Float32Array(CFG.CAP * 2);
      for (var q = 0; q < CFG.CAP; q++) { var src = Math.floor(q * step); o2[2 * q] = out[2 * src]; o2[2 * q + 1] = out[2 * src + 1]; }
      return { pts: o2, anchors: anchors };
    }
    return { pts: new Float32Array(out), anchors: anchors };
  }
  var ORIG_ANCHORS = ORDER.filter(function (id) { return UNITS[id].cx !== undefined; })
    .map(function (id) { return { id: id, x: UNITS[id].cx, y: UNITS[id].cy, rad: 0.22 }; });

  // ---------- 3. 粒子系统 ----------
  var NR = RIM.length / 2, NC = Math.max(CFG.CAP, ORIG.length / 2), N = NR + NC;
  var X = new Float32Array(N), Y = new Float32Array(N), OX = new Float32Array(N), OY = new Float32Array(N),
      SX = new Float32Array(N), SY = new Float32Array(N), TX = new Float32Array(N), TY = new Float32Array(N),
      SW = new Float32Array(N), DL = new Float32Array(N), DX = new Float32Array(N), DY = new Float32Array(N),
      PH = new Float32Array(N), BR = new Uint8Array(N), MV = new Uint8Array(N), FA = new Uint8Array(N), TA = new Uint8Array(N);
  var anim = null, dustFrac = 0.2;
  (function init() {
    for (var i = 0; i < N; i++) {
      var r = 0.95 * Math.sqrt(Math.random()), t = Math.random() * 6.2832;
      X[i] = r * Math.cos(t); Y[i] = r * Math.sin(t);
      var r2 = 0.86 * Math.sqrt(Math.random()), t2 = Math.random() * 6.2832;
      DX[i] = r2 * Math.cos(t2); DY[i] = r2 * Math.sin(t2);
      BR[i] = Math.floor(Math.random() * 3); PH[i] = Math.random();
    }
  })();
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  // 设定新目标并开始动画。opts: {scatter:是否先散开, dur:秒, rim:外沿是否也动, still:只设目标不播放动画}
  var curShape = null;   // 当前显示的外形（null = 圆）
  function setTargets(content, opts) {
    opts = opts || {};
    var m = Math.min(content.length / 2, NC), i, RM = curShape ? curShape.rim : RIM;
    for (i = 0; i < NR; i++) {
      OX[i] = X[i]; OY[i] = Y[i]; TX[i] = RM[2 * i]; TY[i] = RM[2 * i + 1];
      MV[i] = opts.rim ? 1 : 0; FA[i] = 1; TA[i] = 1;
      if (!opts.rim) { X[i] = TX[i]; Y[i] = TY[i]; }
    }
    var idx = []; for (i = NR; i < N; i++) idx.push(i);
    idx.sort(function (a, b) { return Math.atan2(Y[a], X[a]) - Math.atan2(Y[b], X[b]); });
    var tid = []; for (i = 0; i < m; i++) tid.push(i);
    tid.sort(function (a, b) { return Math.atan2(content[2 * a + 1], content[2 * a]) - Math.atan2(content[2 * b + 1], content[2 * b]); });
    for (i = NR; i < N; i++) { FA[i] = TA[i]; TA[i] = 0; OX[i] = X[i]; OY[i] = Y[i]; TX[i] = DX[i]; TY[i] = DY[i]; MV[i] = 1; }
    for (var j = 0; j < m; j++) {
      var p = idx[Math.floor(j * NC / m)], q = tid[j];
      TX[p] = content[2 * q]; TY[p] = content[2 * q + 1]; TA[p] = 1;
    }
    dustFrac = Math.min(0.22, 900 / Math.max(1, NC - m));   // 闲置粒子只露出一小部分当“尘埃”
    for (i = 0; i < N; i++) {
      SX[i] = OX[i] * 0.5 + (Math.random() - 0.5) * 0.95;
      SY[i] = OY[i] * 0.5 + (Math.random() - 0.5) * 0.95;
      SW[i] = (Math.random() - 0.5) * 0.45;
      DL[i] = Math.random() * 0.22;
    }
    anim = opts.still ? null : { t0: performance.now(), dur: (opts.dur || 2.0) * 1000, scatter: opts.scatter !== false };
    kick();
  }
  function stepParticles(now) {
    if (!anim) return false;
    var u = (now - anim.t0) / anim.dur, done = u >= 1.001, i, v, w, dx, dy;
    for (i = 0; i < N; i++) {
      if (!MV[i]) continue;
      v = (u - DL[i]) / 0.78; v = v < 0 ? 0 : v > 1 ? 1 : v;
      if (anim.scatter) {
        if (v < 0.32) { w = ease(v / 0.32); X[i] = OX[i] + (SX[i] - OX[i]) * w; Y[i] = OY[i] + (SY[i] - OY[i]) * w; }
        else {
          w = ease((v - 0.32) / 0.68); dx = TX[i] - SX[i]; dy = TY[i] - SY[i];
          X[i] = SX[i] + dx * w - dy * SW[i] * Math.sin(Math.PI * w);
          Y[i] = SY[i] + dy * w + dx * SW[i] * Math.sin(Math.PI * w);
        }
      } else {
        w = ease(v); dx = TX[i] - OX[i]; dy = TY[i] - OY[i];
        X[i] = OX[i] + dx * w - dy * SW[i] * 0.5 * Math.sin(Math.PI * w);
        Y[i] = OY[i] + dy * w + dx * SW[i] * 0.5 * Math.sin(Math.PI * w);
      }
    }
    if (done) { for (i = 0; i < N; i++) { X[i] = TX[i]; Y[i] = TY[i]; FA[i] = TA[i]; } anim = null; }
    return true;
  }

  // ---------- 4. 画布 ----------
  var cv = document.getElementById('stage'), ctx = cv.getContext('2d');
  var wrap = cv.parentElement, dpr = 1, SIZE = 600, drag = null, needDraw = true, raf = 0;
  var VIEW = { zoom: 1, tZoom: 1, yaw: 0, tYaw: 0, pitch: 0, tPitch: 0 };
  // 立体转向：瓦当先左右偏转(yaw)，再前后倾(pitch)，按透视投影到屏幕（只在手电筒探索里使用，编辑时始终正面）
  var M = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function updMatrix() {
    var cy = Math.cos(VIEW.yaw), sy = Math.sin(VIEW.yaw), cp = Math.cos(VIEW.pitch), sp = Math.sin(VIEW.pitch);
    M[0] = cy;       M[1] = 0;  M[2] = sy;
    M[3] = sp * sy;  M[4] = cp; M[5] = -sp * cy;
    M[6] = -cp * sy; M[7] = sp; M[8] = cp * cy;
  }
  function clampA(v, maxDeg) { var m = maxDeg * Math.PI / 180; return v < -m ? -m : v > m ? m : v; }
  // 瓦当上的点 (x, y, z) → 屏幕位置
  var PT = [0, 0, 0];
  function proj(x, y, z, c, K) {
    var Xv = M[0] * x + M[1] * y + M[2] * z, Yv = M[3] * x + M[4] * y + M[5] * z, Zv = M[6] * x + M[7] * y + M[8] * z;
    var s = CFG.F / (CFG.F + Zv);
    PT[0] = c + Xv * s * K; PT[1] = c + Yv * s * K; PT[2] = s; return PT;
  }
  // 屏幕位置（以瓦当半径为单位）→ 瓦当正面上的点；看不到时返回 null
  function unproject(u, v) {
    var F = CFG.F, Ox = -F * M[6], Oy = -F * M[7], Oz = -F * M[8];
    var dx = M[0] * u + M[3] * v + M[6] * F, dy = M[1] * u + M[4] * v + M[7] * F, dz = M[2] * u + M[5] * v + M[8] * F;
    if (Math.abs(dz) < 1e-4) return null;
    var t = -Oz / dz; if (t <= 0) return null;
    return [Ox + t * dx, Oy + t * dy];
  }
  function ringPath(r, z, c, K) {
    if (curShape && !curShape.circle) {   // 非圆形：沿轮廓（向外扩一点）
      var S = curShape, sc = 1 + (r - 1) * 1.3;
      ctx.beginPath();
      for (var q = 0; q <= S.M; q += 4) { var qq = q % S.M; proj(S.x[qq] * sc, S.y[qq] * sc, z, c, K); if (q) ctx.lineTo(PT[0], PT[1]); else ctx.moveTo(PT[0], PT[1]); }
      ctx.closePath(); return;
    }
    ctx.beginPath();
    for (var j2 = 0; j2 <= 96; j2++) {
      var a = j2 / 96 * 6.2832; proj(r * Math.cos(a), r * Math.sin(a), z, c, K);
      if (j2) ctx.lineTo(PT[0], PT[1]); else ctx.moveTo(PT[0], PT[1]);
    }
  }
  function resize() {
    dpr = window.devicePixelRatio || 1;
    var w = wrap.clientWidth, h = wrap.clientHeight;
    SIZE = Math.max(280, Math.min(w, h));
    cv.style.width = SIZE + 'px'; cv.style.height = SIZE + 'px';
    cv.width = Math.round(SIZE * dpr); cv.height = Math.round(SIZE * dpr);
    kick();
  }
  window.addEventListener('resize', function () { resize(); if (VES && screen === 'vessel') VES.resize(); });
  function kick() { needDraw = true; if (!raf) raf = requestAnimationFrame(frame); }
  function frame(now) {
    raf = 0;
    var vm = false;
    function ease1(a, t, k) { var d = VIEW[t] - VIEW[a]; if (Math.abs(d) > 1e-4) { VIEW[a] += d * k; vm = true; } else VIEW[a] = VIEW[t]; }
    ease1('zoom', 'tZoom', 0.15); ease1('yaw', 'tYaw', 0.18); ease1('pitch', 'tPitch', 0.18);
    updMatrix();
    var moving;
    if (ex.on) { updateLight(now); exploreStep(now); moving = true; } else moving = stepParticles(now);
    draw();
    if (screen === 'vessel' && VES) { VES.frame(now); moving = true; }      // 同一界面：右边的器物窗口
    var again = moving || vm || drag;
    if (again || needDraw) { needDraw = false; if (again) raf = requestAnimationFrame(frame); }
  }

  var COLORS0 = ['#f2deaa', '#dcbb7c', '#c6a265'], COLORS = COLORS0.slice();   // 纹样颜色（赋予器物页可改）
  function circle(c, r) { ctx.beginPath(); ctx.arc(c, c, Math.max(0.5, r), 0, 6.2832); }
  function draw() {
    var W = cv.width, c = W / 2, Rp = W * 0.455, K = Rp * VIEW.zoom;
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    if (dm.on && screen === 'edit' && !ex.on) { drawGrid(c, K); return; }
    if (screen === 'vessel') ctx.clearRect(0, 0, W, W);              // 三窗口界面：画布透明，露出窗口的网格背景
    else { ctx.fillStyle = '#0b0908'; ctx.fillRect(0, 0, W, W); }
    if (Math.abs(VIEW.yaw) + Math.abs(VIEW.pitch) > 0.002) {   // 转动时画出瓦当的厚度：从背面往正面叠圆片
      for (var k = 14; k >= 1; k--) {
        var t = k / 14; ringPath(1.045, CFG.T * t, c, K);
        ctx.fillStyle = 'rgb(' + Math.round(58 - 34 * t) + ',' + Math.round(43 - 26 * t) + ',' + Math.round(30 - 18 * t) + ')'; ctx.fill();
      }
    }
    proj(0, 0, 0, c, K); var gx0 = PT[0], gy0 = PT[1];
    var g = ctx.createRadialGradient(gx0, gy0, K * 0.1, gx0, gy0, K * 1.05);
    g.addColorStop(0, '#2d231a'); g.addColorStop(1, '#16110d');
    ringPath(1.045, 0, c, K); ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(190,150,90,.22)'; ctx.lineWidth = dpr; ctx.stroke();

    if (screen === 'edit' && !ex.on) drawRings(c, K);
    if (ex.on) { drawExplore(c, K); return; }

    var d = Math.max(1.6 * dpr, K * 0.0078), h = d / 2, early = anim && (performance.now() - anim.t0) / anim.dur < 0.45;
    ctx.globalCompositeOperation = 'lighter';
    for (var pass = 0; pass < 2; pass++) {
      ctx.globalAlpha = pass === 0 ? 0.92 : 0.16;
      for (var b = 0; b < 3; b++) {
        ctx.fillStyle = COLORS[b];
        for (var i = 0; i < N; i++) {
          if (BR[i] !== b) continue;
          var vis = early ? FA[i] : TA[i];
          if (pass === 0 ? vis !== 1 : (vis === 1 || PH[i] > dustFrac)) continue;
          ctx.fillRect(c + X[i] * K - h, c + Y[i] * K - h, d, d);
        }
      }
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  // 编辑时：画出每个环的位置，选中的环更亮；拖动单元时提示会放到哪个环
  function drawRings(c, K) {
    var tgt = drag && drag.target;
    ctx.setLineDash([5 * dpr, 6 * dpr]); ctx.lineWidth = 1.3 * dpr;
    ctx.font = (11 * dpr) + 'px sans-serif'; ctx.textAlign = 'center';
    design.rings.forEach(function (rg, i) {
      var hot = tgt ? tgt.ring === i : i === sel;
      ctx.strokeStyle = hot ? 'rgba(240,214,150,.8)' : 'rgba(240,214,150,.14)';
      if (rg.r < 0.005) { circle(c, K * 0.07); ctx.stroke(); }
      else { shapeRing(rg.r, c, K); ctx.stroke(); }
      if (hot || !tgt) {
        ctx.fillStyle = hot ? 'rgba(240,214,150,.9)' : 'rgba(240,214,150,.3)';
        ctx.fillText('环' + (i + 1), c, labelY(rg.r, c, K));
      }
    });
    if (tgt && tgt.newR !== undefined) {
      ctx.strokeStyle = 'rgba(150,205,215,.85)';
      if (tgt.newR < 0.005) circle(c, 0.07 * K); else shapeRing(tgt.newR, c, K); ctx.stroke();
      ctx.fillStyle = 'rgba(150,205,215,.9)'; ctx.fillText('新环', c, labelY(tgt.newR, c, K));
    }
    ctx.setLineDash([]);
  }

  // 编辑时画一个环（圆形 = 圆；其他外形 = 缩小的轮廓）
  function shapeRing(r, c, K) {
    var S = curShape;
    if (!S || S.circle) { circle(c, r * K); return; }
    ctx.beginPath();
    for (var q = 0; q <= S.M; q += 3) { var qq = q % S.M; var x = c + S.x[qq] * r * K, y = c + S.y[qq] * r * K; if (q) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
    ctx.closePath();
  }
  function labelY(r, c, K) {
    if (r < 0.005) return c - 0.07 * K - 5 * dpr;
    var S = curShape, top = (!S || S.circle) ? -r : r * S.y[0];
    return c + top * K - 5 * dpr;
  }

  // ---------- 5a. 外形选择 + 自己画 ----------
  var dm = { on: false, pts: [], press: null, hover: null };
  function shapeIcon(id) {
    var P = { circle: '<circle cx="13" cy="13" r="10"/>', square: '<rect x="3.5" y="3.5" width="19" height="19"/>', rect: '<rect x="2" y="7" width="22" height="12"/>',
      diamond: '<path d="M13 2 24 13 13 24 2 13Z"/>', triangle: '<path d="M13 3 24 22H2Z"/>', hexagon: '<path d="M13 2.5 22.1 7.75v10.5L13 23.5 3.9 18.25V7.75Z"/>',
      custom: '<path d="M4 20 7 6l7 5 6-6 2 15Z" stroke-dasharray="2.5 2"/>' };
    return '<svg viewBox="0 0 26 26">' + P[id] + '</svg>';
  }
  function curShapeType() { return design.shape ? design.shape.type : 'circle'; }
  function buildShapeList() {
    var box = el('shape-list'); box.innerHTML = '';
    SHAPE_ORDER.concat(['custom']).forEach(function (id) {
      var b = document.createElement('button'); b.dataset.shape = id;
      b.innerHTML = shapeIcon(id) + '<span>' + (id === 'custom' ? '自己画' : SHAPES[id].name) + '</span>';
      b.className = (dm.on ? id === 'custom' : curShapeType() === id) ? 'on' : '';
      b.addEventListener('click', function () {
        if (id === 'custom') { startDraw(); return; }
        if (dm.on) endDraw();
        if (curShapeType() === id) return;
        pushHistory(); design.shape = id === 'circle' ? null : { type: id };
        rebuild({ scatter: true, rim: true, dur: 1.6 });
      });
      box.appendChild(b);
    });
  }
  function startDraw() {
    if (ex.on) return;
    dm.on = true; dm.pts = []; dm.press = null; dm.hover = null;
    el('draw-ctl').hidden = false; buildShapeList(); kick();
    toast('在网格上点出外形的顶点，或按住鼠标自由画');
  }
  function endDraw() { dm.on = false; dm.press = null; el('draw-ctl').hidden = true; buildShapeList(); kick(); }
  var GRID_STEP = 0.1;
  function snapPt(p) {
    var x = Math.max(-1, Math.min(1, p[0])), y = Math.max(-1, Math.min(1, p[1]));
    if (el('d-snap').checked) { x = Math.round(x / GRID_STEP) * GRID_STEP; y = Math.round(y / GRID_STEP) * GRID_STEP; }
    return [x, y];
  }
  // 自由画的线会有很多点：用道格拉斯-普克算法简化
  function simplify(pts, eps) {
    if (pts.length < 3) return pts.slice();
    var keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    (function rec(a, b) {
      var ax = pts[a][0], ay = pts[a][1], bx = pts[b][0], by = pts[b][1], L = Math.hypot(bx - ax, by - ay) || 1e-9, md = 0, mi = -1;
      for (var i = a + 1; i < b; i++) { var d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > md) { md = d; mi = i; } }
      if (md > eps && mi > 0) { keep[mi] = 1; rec(a, mi); rec(mi, b); }
    })(0, pts.length - 1);
    return pts.filter(function (_, i) { return keep[i]; });
  }
  function finishDraw() {
    var pts = dm.pts.slice();
    if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.02) pts.pop();
    pts = simplify(pts, 0.012);
    if (pts.length > 200) { var st = pts.length / 200, p2 = []; for (var i = 0; i < 200; i++) p2.push(pts[Math.floor(i * st)]); pts = p2; }
    if (pts.length < 3) { toast('至少需要 3 个顶点'); return; }
    var flat = []; pts.forEach(function (p) { flat.push(p[0], p[1]); });
    var np = normPoly(flat);
    if (!np) { toast('这个外形面积太小，请再画大一点'); return; }
    var S = buildShape(np);
    if (S.inr < 0.18) { toast('外形太细长或凹进太多，纹样放不下，请画得饱满一些'); return; }
    pushHistory(); design.shape = { type: 'custom', pts: np };
    endDraw(); rebuild({ scatter: true, rim: true, dur: 1.6 });
    toast('外形已完成');
  }
  cv.addEventListener('pointerdown', function (e) {
    if (!dm.on || e.button !== 0) return;
    e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (er) {}
    var p = screenUnits(e.clientX, e.clientY);
    if (dm.pts.length >= 3 && Math.hypot(p[0] - dm.pts[0][0], p[1] - dm.pts[0][1]) < 0.06) { finishDraw(); return; }
    dm.press = { x: p[0], y: p[1], free: false, last: p };
  });
  cv.addEventListener('pointermove', function (e) {
    if (!dm.on) return;
    var p = screenUnits(e.clientX, e.clientY);
    dm.hover = snapPt(p);
    if (dm.press) {
      if (!dm.press.free && Math.hypot(p[0] - dm.press.x, p[1] - dm.press.y) > 0.03) { dm.press.free = true; dm.pts.push(snapPt([dm.press.x, dm.press.y])); }
      if (dm.press.free && Math.hypot(p[0] - dm.press.last[0], p[1] - dm.press.last[1]) > 0.02) {
        dm.pts.push([Math.max(-1, Math.min(1, p[0])), Math.max(-1, Math.min(1, p[1]))]); dm.press.last = p;
      }
    }
    kick();
  });
  cv.addEventListener('pointerup', function (e) {
    if (!dm.on || !dm.press) return;
    if (!dm.press.free) dm.pts.push(snapPt([dm.press.x, dm.press.y]));
    else if (dm.pts.length >= 3 && Math.hypot(dm.pts[0][0] - dm.pts[dm.pts.length - 1][0], dm.pts[0][1] - dm.pts[dm.pts.length - 1][1]) < 0.08) { dm.press = null; finishDraw(); return; }
    dm.press = null; kick();
  });
  cv.addEventListener('pointerleave', function () { if (dm.on) { dm.hover = null; kick(); } });
  el('d-undo').addEventListener('click', function () { dm.pts.pop(); kick(); });
  el('d-clear').addEventListener('click', function () { dm.pts = []; kick(); });
  el('d-done').addEventListener('click', finishDraw);
  el('d-cancel').addEventListener('click', endDraw);
  // 画外形时：网格 + 已画的线
  function drawGrid(c, K) {
    ctx.fillStyle = '#0b0908'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.lineWidth = dpr;
    for (var v = -10; v <= 10; v++) {
      var t = v * GRID_STEP, major = v % 5 === 0;
      ctx.strokeStyle = v === 0 ? 'rgba(220,180,106,.35)' : major ? 'rgba(220,180,106,.2)' : 'rgba(220,180,106,.08)';
      ctx.beginPath(); ctx.moveTo(c + t * K, c - K); ctx.lineTo(c + t * K, c + K); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(c - K, c + t * K); ctx.lineTo(c + K, c + t * K); ctx.stroke();
    }
    var P = dm.pts;
    if (P.length) {
      ctx.strokeStyle = '#f0d696'; ctx.lineWidth = 2 * dpr; ctx.beginPath();
      P.forEach(function (p, i) { if (i) ctx.lineTo(c + p[0] * K, c + p[1] * K); else ctx.moveTo(c + p[0] * K, c + p[1] * K); });
      ctx.stroke();
      if (dm.hover && !dm.press) {
        var lp = P[P.length - 1]; ctx.setLineDash([5 * dpr, 5 * dpr]); ctx.lineWidth = 1.2 * dpr; ctx.beginPath();
        ctx.moveTo(c + lp[0] * K, c + lp[1] * K); ctx.lineTo(c + dm.hover[0] * K, c + dm.hover[1] * K); ctx.stroke(); ctx.setLineDash([]);
      }
      if (!dm.press || !dm.press.free) P.forEach(function (p, i) {
        ctx.fillStyle = i === 0 ? '#9fd3dc' : '#f0d696'; ctx.beginPath(); ctx.arc(c + p[0] * K, c + p[1] * K, (i === 0 ? 5 : 3.5) * dpr, 0, 6.2832); ctx.fill();
      });
      if (P.length >= 3) { ctx.strokeStyle = 'rgba(159,211,220,.6)'; ctx.beginPath(); ctx.arc(c + P[0][0] * K, c + P[0][1] * K, 0.06 * K, 0, 6.2832); ctx.stroke(); }
    }
    if (dm.hover) { ctx.fillStyle = 'rgba(240,214,150,.7)'; ctx.beginPath(); ctx.arc(c + dm.hover[0] * K, c + dm.hover[1] * K, 3 * dpr, 0, 6.2832); ctx.fill(); }
    ctx.fillStyle = 'rgba(240,214,150,.55)'; ctx.font = (12 * dpr) + 'px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(P.length ? '已画 ' + P.length + ' 个点' + (P.length >= 3 ? '，点蓝色的第一个点 = 闭合' : '') : '点击网格加顶点，或按住拖动自由画', c, cv.height - 14 * dpr);
  }

  // ---------- 5. 单元缩略图（拖动 / 点选） ----------
  function buildChips() {
    var box = document.getElementById('chips'); box.innerHTML = '';
    ORDER.forEach(function (id) {
      var u = UNITS[id];
      var el = document.createElement('div'); el.className = 'chip'; el.dataset.id = id;
      var cn = document.createElement('canvas'); cn.width = 192; cn.height = 192;
      var x = cn.getContext('2d'), sc = 80 / u.e;
      x.fillStyle = '#e6cf9c';
      for (var i = 0; i < u.g.length; i += 2) x.fillRect(96 + u.g[i] * sc - 1.3, 96 + u.g[i + 1] * sc - 1.3, 2.6, 2.6);
      var lb = document.createElement('span'); lb.textContent = u.name;
      el.appendChild(cn); el.appendChild(lb); box.appendChild(el);
      if (u.user) {
        var tag = document.createElement('em'); tag.textContent = u.src ? '导入' : '导入 · 出处不详'; el.appendChild(tag);
        var del = document.createElement('button'); del.className = 'chip-del'; del.title = '删除这个导入的单元'; del.textContent = '×';
        del.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
        del.addEventListener('click', function (e) { e.stopPropagation(); removeUserUnit(id); });
        el.appendChild(del);
      }
      el._thumb = cn;
      el.addEventListener('pointerdown', function (e) { startDrag(e, id, el); });
    });
  }
  function removeUserUnit(id) {
    if (design.rings.some(function (r) { return r.unit === id; })) { toast('当前纹样正在使用这个单元，先把它从环上换掉再删除'); return; }
    delete UNITS[id]; ORDER.splice(ORDER.indexOf(id), 1); saveUserUnits(); buildChips(); fillUnitSelect(); toast('已删除导入的单元');
  }
  function screenUnits(clientX, clientY) {
    var r = cv.getBoundingClientRect(), s = r.width * 0.455 * VIEW.zoom;
    return [(clientX - r.left - r.width / 2) / s, (clientY - r.top - r.height / 2) / s];
  }
  function dropTarget(clientX, clientY) {
    var r = cv.getBoundingClientRect();
    if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
    var p = screenUnits(clientX, clientY), d = gauge(shapeOf(design), p[0], p[1]);
    if (d > 1.02) return null;
    var best = -1, bd = 0.1;
    design.rings.forEach(function (rg, i) {
      var dd = rg.r < 0.005 ? (d < 0.14 ? d * 0.5 : 9) : Math.abs(d - rg.r);
      if (dd < bd) { bd = dd; best = i; }
    });
    if (best >= 0) return { ring: best };
    if (design.rings.length < CFG.MAX_RINGS) return { newR: d < 0.12 ? 0 : Math.min(0.92, Math.round(d * 100) / 100) };
    return { full: true };
  }
  function startDrag(e, id, el) {
    e.preventDefault();
    var sx = e.clientX, sy = e.clientY, moved = false, ghost = null;
    function mv(ev) {
      if (screen !== 'edit' || ex.on) return;
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) {
        moved = true; ghost = document.createElement('canvas'); ghost.className = 'ghost';
        ghost.width = 144; ghost.height = 144; ghost.getContext('2d').drawImage(el._thumb, 0, 0, 144, 144);
        document.body.appendChild(ghost); drag = { id: id, target: null }; kick();
      }
      if (moved) { ghost.style.left = ev.clientX + 'px'; ghost.style.top = ev.clientY + 'px'; drag.target = dropTarget(ev.clientX, ev.clientY); kick(); }
    }
    function up(ev) {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      if (moved) {
        var t = dropTarget(ev.clientX, ev.clientY); ghost.remove(); drag = null; kick();
        if (!t) return;
        if (t.full) { toast('最多 ' + CFG.MAX_RINGS + ' 个环，请放到已有的环上'); return; }
        if (t.ring !== undefined) { sel = t.ring; assignUnit(id); }
        else addRing(id, t.newR);
      } else if (screen === 'edit' && !ex.on) {
        if (sel >= 0) assignUnit(id); else addRing(id);
      } else showInfoEx(id);
    }
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  }

  // ---------- 6. 编辑操作 ----------
  function pushHistory() { history.push({ d: clone(design), sel: sel }); if (history.length > 80) history.shift(); }
  function rebuild(opts) { curShape = shapeOf(design); refreshUI(); setTargets(designTargets(design).pts, opts || { scatter: false, dur: 0.6 }); }
  function freeRadius() {
    var cands = [0, 0.75, 0.48, 0.9, 0.3, 0.62];
    for (var i = 0; i < cands.length; i++) {
      var ok = design.rings.every(function (rg) { return Math.abs(rg.r - cands[i]) > 0.08; });
      if (ok) return cands[i];
    }
    return 0.6;
  }
  function defaultCount(r) { return r < 0.005 ? 1 : Math.max(4, Math.min(24, Math.round(r * 13))); }
  function addRing(unit, r) {
    if (design.rings.length >= CFG.MAX_RINGS) { toast('最多 ' + CFG.MAX_RINGS + ' 个环'); return; }
    pushHistory();
    if (r === undefined) r = freeRadius();
    design.rings.push({ unit: unit || null, r: r, n: defaultCount(r), size: 1, rot: 0 });
    sel = design.rings.length - 1;
    rebuild({ scatter: !!unit, dur: 1.5 });
    if (!unit) toast('点左边的一个单元，放到环 ' + (sel + 1) + ' 上');
    else showInfo(unit);
  }
  function assignUnit(id) {
    if (sel < 0) return;
    pushHistory(); design.rings[sel].unit = id;
    rebuild({ scatter: true, dur: 1.5 }); showInfo(id);
  }
  function deleteRing(i) {
    pushHistory(); design.rings.splice(i, 1);
    sel = design.rings.length ? Math.min(i, design.rings.length - 1) : -1;
    rebuild({ scatter: false, dur: 1.0 });
  }

  // 面板刷新
  function refreshUI() {
    var list = el('ring-list'); list.innerHTML = '';
    if (!design.rings.length) list.innerHTML = '<div class="empty">还没有环。点“添加环”，或把左边的单元拖到纹样上。</div>';
    design.rings.forEach(function (rg, i) {
      var row = document.createElement('div'); row.className = 'ring' + (i === sel ? ' sel' : '');
      var nm = rg.unit ? UNITS[rg.unit].name : '未选单元';
      row.innerHTML = '<span class="no">环' + (i + 1) + '</span><span class="desc">' + nm + (rg.unit ? ' × ' + ringCount(rg) : '') +
        '<small>' + (rg.r < 0.005 ? '中心' : '半径 ' + rg.r.toFixed(2)) + '</small></span><button class="x" title="删除">×</button>';
      row.addEventListener('click', function (ev) {
        if (ev.target.classList.contains('x')) { deleteRing(i); return; }
        sel = i; refreshUI(); if (rg.unit) showInfo(rg.unit); kick();
      });
      list.appendChild(row);
    });
    el('ring-count').textContent = design.rings.length + ' / ' + CFG.MAX_RINGS;
    el('b-addring').disabled = design.rings.length >= CFG.MAX_RINGS;
    var ctl = el('ring-ctl');
    if (sel < 0 || !design.rings[sel]) { ctl.hidden = true; }
    else {
      ctl.hidden = false;
      var rg = design.rings[sel];
      el('ctl-title').textContent = '环 ' + (sel + 1) + ' 的设置';
      el('s-unit').value = rg.unit || '';
      el('r-rad').value = Math.round(rg.r * 100); el('o-rad').textContent = rg.r < 0.005 ? '0（中心）' : rg.r.toFixed(2);
      el('r-cnt').value = ringCount(rg); el('o-cnt').textContent = ringCount(rg); el('r-cnt').disabled = rg.r < 0.005;
      el('r-size').value = Math.round(rg.size * 100); el('o-size').textContent = Math.round(rg.size * 100) + '%';
      el('r-rot').value = rg.rot; el('o-rot').textContent = rg.rot + '°';
    }
    buildShapeList();
    el('b-undo').disabled = history.length === 0;
    el('b-explore').disabled = !design.rings.some(function (r) { return r.unit; });
    if (document.activeElement !== el('i-name')) el('i-name').value = design.name;
    kick();
  }
  function showInfo(id) {
    el('info').innerHTML = id ? unitInfo(id) : '<b>' + design.name + '</b>：' + design.rings.length + ' 个同心环。每个单元都取自拓片，排布由你决定。';
  }
  function showInfoEx(id) { el('info-ex').innerHTML = id ? unitInfo(id) : ''; }

  // 单元下拉框
  function fillUnitSelect() {
    var s = el('s-unit'), cur = s.value; s.innerHTML = '';
    var o = document.createElement('option'); o.value = ''; o.textContent = '（未选）'; s.appendChild(o);
    ORDER.forEach(function (id) { var op = document.createElement('option'); op.value = id; op.textContent = UNITS[id].name + (UNITS[id].user ? '（导入）' : ''); s.appendChild(op); });
    s.value = UNITS[cur] ? cur : '';
  }
  (function () {
    var s = el('s-unit'); fillUnitSelect();
    s.addEventListener('change', function () { if (sel < 0) return; if (s.value) assignUnit(s.value); else { pushHistory(); design.rings[sel].unit = null; rebuild(); } });
  })();
  // 滑杆：拖动时实时更新，松手时记入撤销
  var sliderSnap = false;
  function bindSlider(id, apply) {
    var s = el(id);
    s.addEventListener('input', function () {
      if (sel < 0) return;
      if (!sliderSnap) { pushHistory(); sliderSnap = true; }
      apply(design.rings[sel], parseInt(s.value, 10)); rebuild({ scatter: false, dur: 0.45 });
    });
    s.addEventListener('change', function () { sliderSnap = false; });
  }
  bindSlider('r-rad', function (rg, v) { var wasC = rg.r < 0.005; rg.r = v / 100; if (wasC && rg.r >= 0.005 && rg.n < 2) rg.n = defaultCount(rg.r); });
  bindSlider('r-cnt', function (rg, v) { rg.n = v; });
  bindSlider('r-size', function (rg, v) { rg.size = v / 100; });
  bindSlider('r-rot', function (rg, v) { rg.rot = v; });
  el('b-addring').addEventListener('click', function () { addRing(null); });
  el('b-delring').addEventListener('click', function () { if (sel >= 0) deleteRing(sel); });
  el('b-undo').addEventListener('click', function () {
    if (!history.length) return;
    var h = history.pop(), nm = design.name, id = design.id; design = h.d; design.name = nm; design.id = id; sel = h.sel;   // 名称不参与撤销
    rebuild({ scatter: false, dur: 1.0 }); showInfo(null);
  });
  el('b-clear').addEventListener('click', function () {
    if (!design.rings.length) return;
    pushHistory(); design.rings = []; sel = -1; rebuild({ scatter: true, dur: 1.2 }); showInfo(null);
  });
  el('b-replay').addEventListener('click', function () { setTargets(designTargets(design).pts, { scatter: true, rim: true, dur: 2.4 }); });
  el('i-name').addEventListener('input', function () { design.name = el('i-name').value.trim() || '未命名纹样'; });

  // ---------- 7. 保存 / 导出 / 导入 / 截图 ----------
  function loadSaved() { try { var a = JSON.parse(lsGet(STORE_KEY, '[]')); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function cleanShape(sp) {
    if (!sp || typeof sp !== 'object') return null;
    if (SHAPES[sp.type]) return sp.type === 'circle' ? null : { type: sp.type };
    if (sp.type === 'custom' && Array.isArray(sp.pts) && sp.pts.length >= 6 && sp.pts.length <= 800 && sp.pts.every(function (v) { return isFinite(Number(v)); })) {
      var np = normPoly(sp.pts.map(Number)); return np ? { type: 'custom', pts: np } : null;
    }
    return null;
  }
  function cleanDesign(d) {
    if (!d || !Array.isArray(d.rings)) return null;
    var n = function (v, lo, hi, def) { v = Number(v); return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def; };
    return {
      id: d.id || null, name: String(d.name || '导入的纹样').slice(0, 30), vessel: 'wadang', shape: cleanShape(d.shape),
      rings: d.rings.slice(0, CFG.MAX_RINGS).map(function (r) {
        return { unit: UNITS[r.unit] ? r.unit : null, r: n(r.r, 0, 0.92, 0.6), n: Math.round(n(r.n, 1, 24, 8)), size: n(r.size, 0.3, 2, 1), rot: Math.round(n(r.rot, -180, 180, 0)) };
      }),
      // 赋予器物的设置（选了哪件器物、贴在哪里、材质）
      apply: d.apply && typeof d.apply === 'object' ? {
        vessel: /^(wadang|ding|jar|bowl|pitcher)$/.test(d.apply.vessel) ? d.apply.vessel : 'wadang',
        zone: d.apply.zone ? String(d.apply.zone).slice(0, 20) : null,
        mat: /^(clay|bronze|white)$/.test(d.apply.mat) ? d.apply.mat : null,
        centerFront: d.apply.centerFront !== false } : undefined
    };
  }
  el('b-save').addEventListener('click', function () {
    var all = loadSaved();
    if (!design.id) design.id = 'd' + Date.now().toString(36);
    var entry = { id: design.id, name: design.name, savedAt: new Date().toISOString(), design: clone(design) };
    var k = all.findIndex(function (s) { return s.id === design.id; });
    if (k >= 0) all[k] = entry; else all.unshift(entry);
    if (lsSet(STORE_KEY, JSON.stringify(all))) toast('已保存到“我的纹样”：' + design.name);
    else toast('这个浏览器不允许保存，请用“导出设计文件”');
  });
  function download(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  }
  el('b-export').addEventListener('click', function () {
    var used = {};
    var userUnits = [];
    design.rings.forEach(function (r) {
      if (!r.unit) return; var u = UNITS[r.unit];
      used[r.unit] = { name: u.name, source: u.user ? (u.src || '出处不详') : SRC };
      if (u.user && !userUnits.some(function (x) { return x.id === r.unit; })) userUnits.push({ id: r.unit, name: u.name, src: u.src, pts: u.pts });
    });
    var data = { format: 'juanyun-design', version: 1, exportedAt: new Date().toISOString(), design: clone(design), units: used, userUnits: userUnits };
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), design.name + '.json');
  });
  el('b-shot').addEventListener('click', function () { draw(); cv.toBlob(function (b) { download(b, design.name + '.png'); }); });
  el('b-import').addEventListener('click', function () { el('f-import').click(); });
  el('f-import').addEventListener('change', function () {
    var f = el('f-import').files[0]; el('f-import').value = ''; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      var d = null;
      try {
        var j = JSON.parse(rd.result);
        var added = (j.userUnits || []).filter(function (u) { return !UNITS[u.id] && registerUserUnit(u); }).length;
        if (added) { saveUserUnits(); buildChips(); fillUnitSelect(); }
        d = cleanDesign(j.format === 'juanyun-design' ? j.design : j);
      } catch (e) {}
      if (!d) { toast('这个文件不是本页导出的设计文件'); return; }
      d.id = null; openEditor(d); toast('已导入：' + d.name);
    };
    rd.readAsText(f);
  });

  // ---------- 8. 首页 / 编辑页切换 ----------
  var screen = 'home';
  function renderMyList() {
    var box = el('my-list'), all = loadSaved(); box.innerHTML = '';
    if (!all.length) { box.innerHTML = '<p class="small">还没有保存的纹样。</p>'; return; }
    all.forEach(function (s) {
      var wrapEl = document.createElement('div'); wrapEl.className = 'mine';
      var b = document.createElement('button'); b.className = 'row';
      var dt = new Date(s.savedAt), when = isNaN(dt) ? '' : (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + ('0' + dt.getHours()).slice(-2) + ':' + ('0' + dt.getMinutes()).slice(-2);
      b.innerHTML = '<b></b><span>' + when + '</span>'; b.firstChild.textContent = s.name;
      b.addEventListener('click', function () { var d = cleanDesign(s.design); if (d) { d.id = s.id; openEditor(d); } });
      var del = document.createElement('button'); del.className = 'del'; del.textContent = '删除';
      del.addEventListener('click', function () {
        if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = '确认删除'; return; }
        lsSet(STORE_KEY, JSON.stringify(loadSaved().filter(function (x) { return x.id !== s.id; }))); renderMyList();
      });
      wrapEl.appendChild(b); wrapEl.appendChild(del); box.appendChild(wrapEl);
    });
  }
  function showHome() {
    if (dm.on) endDraw();
    if (screen === 'vessel') leaveVessel();
    if (ex.on) exitExplore(true);
    screen = 'home'; renderMyList(); el('home').hidden = false;
  }
  function openEditor(d) {
    if (screen === 'vessel') leaveVessel();
    if (dm.on) endDraw();
    design = d; sel = d.rings.length ? 0 : -1; history = [];
    screen = 'edit'; el('home').hidden = true;
    el('p-edit').hidden = false; el('p-explore').hidden = true; el('p-vessel').hidden = true;
    resize(); VIEW.tZoom = 1;
    rebuild({ scatter: true, rim: true, dur: 2.2 }); showInfo(null);
  }
  el('b-home').addEventListener('click', showHome);
  el('v-wadang').addEventListener('click', function () { openEditor(newDesign()); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-example]'), function (b) {
    b.addEventListener('click', function () { var d = clone(EXAMPLES[b.dataset.example]); d.id = null; d.vessel = 'wadang'; openEditor(d); });
  });
  el('ex-orig').addEventListener('click', function () {
    screen = 'edit'; el('home').hidden = true; resize();
    enterExplore('example');
  });

  // ---------- 9. 手电筒探索 ----------
  var ex = { on: false, src: 'design', anchors: [], lx: 0, ly: 0, lr: 0, handAt: -1e9, hp: false, hx: 0, hy: 0, ho: 0.5, zoomAt: -1e9, pinch: null, mr: 0.30, rotDrag: null,
             mIn: false, mx: 0, my: 0, last: 0, found: {}, dwell: [], frames: 0 };
  var G = new Float32Array(N), SEEN = new Float32Array(N), LV = new Uint8Array(N);
  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  function updateLight(now) {
    if (screen === 'vessel') { ex.lr += (0 - ex.lr) * 0.2; return; }   // 同一界面时，手电筒照的是右边的器物，左边纹样跟着同步亮
    var handOK = ex.hp && now - ex.handAt < 400, have = false, sx = 0, sy = 0, tr = 0, tx = ex.lx, ty = ex.ly;
    if (handOK) { sx = ex.hx; sy = ex.hy; have = true; }
    else if (ex.mIn) { sx = ex.mx; sy = ex.my; have = true; }
    // 右手：张开 = 光圈最大（大面积扫），握拳 = 光聚成一小束；鼠标模式用固定光圈
    if (have) {
      tr = handOK ? lerp(CFG.LIGHT_R_MIN, CFG.LIGHT_R_MAX, ex.ho) : ex.mr;
      // 手：活动范围始终对应整个瓦当（缩小后也能扫遍）；鼠标：光就在鼠标指针下面
      var zz = handOK ? 1 : VIEW.zoom, p = unproject(sx / zz, sy / zz);
      if (p) { tx = p[0]; ty = p[1]; }
    }
    ex.lx += (tx - ex.lx) * 0.3; ex.ly += (ty - ex.ly) * 0.3; ex.lr += (tr - ex.lr) * 0.2;
    // 缩放手离开画面（只剩一只手或没有手）→ 纹样自动回到原大小 1
    if ((cam.running || now - ex.handAt < 1000) && now - ex.zoomAt > CFG.ZOOM_RESET_MS && VIEW.tZoom !== 1) VIEW.tZoom = 1;
  }
  function exploreStep(now) {
    var t = now / 1000, dt = Math.min(0.1, Math.max(0, t - ex.last)); ex.last = t;
    var lr = ex.lr, lx = ex.lx, ly = ex.ly, active = lr > 0.03, seenN = 0, totN = 0;
    var EG = screen === 'vessel' && VES ? VES.grid() : undefined, GN = VES ? VES.GRID_N : 1;   // 器物那边传来的“照亮网格”
    for (var i = 0; i < N; i++) {
      var tx = TX[i], ty = TY[i], f = 0, ta = TA[i];
      if (ta) {
        if (active) {
          var dx = tx - lx, dy = ty - ly, d = Math.sqrt(dx * dx + dy * dy);
          if (d < 0.55 * lr) f = 1; else if (d < lr) { f = (lr - d) / (0.45 * lr); f = f * f * (3 - 2 * f); }
        }
        if (EG === null) f = 1;
        else if (EG && i >= NR) { var gxi = Math.floor((tx + 1.05) / 2.1 * GN), gyi = Math.floor((ty + 1.05) / 2.1 * GN); if (gxi >= 0 && gyi >= 0 && gxi < GN && gyi < GN) f = Math.max(f, EG[gyi * GN + gxi]); }
        if (f > SEEN[i]) SEEN[i] = f;
        if (i >= NR) { totN++; if (SEEN[i] > 0.5) seenN++; }
      }
      var gt = ta ? Math.max(f, SEEN[i] * 0.93) : 0;
      G[i] += (gt - G[i]) * (gt > G[i] ? 0.2 : 0.03);
      var w = G[i] * G[i] * (3 - 2 * G[i]), ph = PH[i] * 6.2832;
      var ddx = DX[i] + 0.014 * Math.sin(t * 0.5 + ph), ddy = DY[i] + 0.014 * Math.cos(t * 0.45 + ph);
      var jit = f * 0.008;
      var px = ddx + (tx - ddx) * w + (jit ? Math.sin(t * 6 + ph * 6) * jit : 0);
      var py = ddy + (ty - ddy) * w + (jit ? Math.cos(t * 5.3 + ph * 5) * jit : 0);
      X[i] += (px - X[i]) * 0.3; Y[i] += (py - Y[i]) * 0.3;
      var L = ta ? 0.05 + 0.95 * Math.max(f * 0.95, SEEN[i] * 0.4) : 0.05;
      if (L < 0.12 && PH[i] < dustFrac) L = 0.14;
      LV[i] = Math.round(L * 4);
    }
    if ((ex.frames++ & 7) === 0) {
      var pct = totN ? Math.round(100 * seenN / totN) : 0;
      el('ex-pct').textContent = pct + '%'; el('ex-bar').style.width = pct + '%';
    }
    // 停留发现：光停在某个单元上约 0.9 秒
    ex.anchors.forEach(function (a, k) {
      if (ex.found[a.id]) return;
      var near = active && Math.hypot(lx - a.x, ly - a.y) < a.rad;
      ex.dwell[k] = near ? (ex.dwell[k] || 0) + dt : Math.max(0, (ex.dwell[k] || 0) - dt * 2);
      if (ex.dwell[k] > 0.9) discover(a.id);
    });
  }
  function discover(id) {
    ex.found[id] = true;
    var chip = document.querySelector('.chip[data-id="' + id + '"]'); if (chip) chip.classList.add('found');
    var names = ORDER.filter(function (k) { return ex.found[k]; }).map(function (k) { return UNITS[k].name; });
    el('ex-found').textContent = '已发现的单元：' + names.join('、');
    toast('发现：' + UNITS[id].name); showInfoEx(id);
  }
  function drawExplore(c, K) {
    var d = Math.max(1.6 * dpr, K * 0.0078), h = d / 2, lvA = [0, 0.22, 0.45, 0.7, 0.95];
    ctx.globalCompositeOperation = 'lighter';
    if (ex.lr > 0.03) {
      proj(ex.lx, ex.ly, 0, c, K); var gx = PT[0], gy = PT[1], gr = ex.lr * K * PT[2] * 1.15;
      var g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      var aa = (0.24 - 0.15 * clamp01((ex.lr - CFG.LIGHT_R_MIN) / (CFG.LIGHT_R_MAX - CFG.LIGHT_R_MIN))).toFixed(3);   // 光越小越亮
      g.addColorStop(0, 'rgba(255,226,160,' + aa + ')'); g.addColorStop(1, 'rgba(255,226,160,0)');
      ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, gr, 0, 6.2832); ctx.fill();
    }
    for (var lv = 1; lv <= 4; lv++) {
      ctx.globalAlpha = lvA[lv];
      for (var b = 0; b < 3; b++) {
        ctx.fillStyle = COLORS[b];
        for (var i = 0; i < N; i++) {
          if (LV[i] !== lv || BR[i] !== b) continue;
          var x = X[i], y = Y[i], s = CFG.F / (CFG.F + M[6] * x + M[7] * y);
          ctx.fillRect(c + (M[0] * x + M[1] * y) * s * K - h, c + (M[3] * x + M[4] * y) * s * K - h, d, d);
        }
      }
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  function resetExplore() {
    G.fill(0); SEEN.fill(0); ex.found = {}; ex.dwell = [];
    Array.prototype.forEach.call(document.querySelectorAll('.chip.found'), function (e) { e.classList.remove('found'); });
    el('ex-found').textContent = '已发现的单元：—'; el('ex-pct').textContent = '0%'; el('ex-bar').style.width = '0';
  }
  function enterExplore(src) {
    if (dm.on) endDraw();
    ex.src = src;
    var content;
    curShape = src === 'example' ? null : shapeOf(design);
    if (src === 'example') { content = ORIG; ex.anchors = ORIG_ANCHORS; el('ex-what').innerHTML = '正在探索：<b>原纹样（拓片示例）</b>'; }
    else { var dt = designTargets(design); content = dt.pts; ex.anchors = dt.anchors; el('ex-what').innerHTML = '正在探索：<b></b>'; el('ex-what').lastChild.textContent = design.name; }
    setTargets(content, { rim: true, still: true });
    resetExplore(); ex.last = performance.now() / 1000;
    ex.on = true; VIEW.tZoom = 1; VIEW.tYaw = 0; VIEW.tPitch = 0; ex.pinch = null; ex.mr = CFG.LIGHT_R_MOUSE;
    el('p-edit').hidden = true; el('p-explore').hidden = false; showInfoEx(null);
    el('b-vessel2').hidden = src === 'example';
    el('mode-tag').textContent = '探索模式';
    kick();
  }
  function exitExplore(silent) {
    if (!ex.on) return;
    ex.on = false; VIEW.tZoom = 1; VIEW.tYaw = 0; VIEW.tPitch = 0; el('mode-tag').textContent = '';
    resetExplore();
    el('p-explore').hidden = true; el('p-edit').hidden = false;
    if (ex.src === 'example' && !silent) { showHome(); return; }
    setTargets(designTargets(design).pts, { scatter: false, dur: 1.2 }); refreshUI();
  }
  el('b-explore').addEventListener('click', function () { if (design.rings.some(function (r) { return r.unit; })) enterExplore('design'); });
  el('b-exit').addEventListener('click', function () { if (screen === 'vessel') backToEditor(); else exitExplore(false); });
  el('b-exreset').addEventListener('click', resetExplore);

  // ---------- 9b. 赋予器物（三维器物模块在 vessel.js 里） ----------
  // 同一个界面：左边是纹样（继续手电筒探索），右边是器物窗口，下面的小窗口是金色线描贴图
  function openVessel() {
    if (!VES) { toast('没有找到 vessel.js，请确认它和 index.html 在同一个文件夹'); return; }
    if (!design.rings.some(function (r) { return r.unit; })) { toast('先在编辑页放入至少一个纹样单元'); return; }
    if (!ex.on || ex.src !== 'design') { if (ex.on) exitExplore(true); enterExplore('design'); }   // 已经在探索的话，保留探索进度
    screen = 'vessel'; ex.pinch = null; VIEW.tYaw = 0; VIEW.tPitch = 0; VIEW.tZoom = 1;
    document.body.classList.add('split');
    el('p-edit').hidden = true; el('p-explore').hidden = false; el('p-vessel').hidden = false;
    el('b-vessel2').hidden = true; el('b-exit').textContent = '← 返回编辑纹样';
    el('mode-tag').textContent = '探索 · 赋予器物';
    resize(); VES.open(); kick();
  }
  function leaveVessel() {
    if (VES) VES.close();
    document.body.classList.remove('split');
    el('p-vessel').hidden = true; el('b-exit').textContent = '退出探索';
    ex.pinch = null; resize();
  }
  function backToEditor() {
    leaveVessel(); screen = 'edit';
    if (ex.on) exitExplore(true);
    el('p-edit').hidden = false; el('p-explore').hidden = true;
    rebuild({ scatter: true, rim: true, dur: 1.6 }); showInfo(null);
  }
  el('b-vessel').addEventListener('click', openVessel);
  el('b-vessel2').addEventListener('click', openVessel);
  el('b-front').addEventListener('click', function () { VIEW.tYaw = 0; VIEW.tPitch = 0; VIEW.tZoom = 1; ex.pinch = null; kick(); });
  // 鼠标备用：右键（或 Shift + 左键）向左拖 = 偏转
  cv.addEventListener('contextmenu', function (e) { if (ex.on) e.preventDefault(); });
  cv.addEventListener('pointerdown', function (e) {
    if (!ex.on || screen === 'vessel' || !(e.button === 2 || (e.button === 0 && e.shiftKey))) return;
    ex.rotDrag = { x: e.clientX, y: e.clientY, by: VIEW.tYaw, bp: VIEW.tPitch }; try { cv.setPointerCapture(e.pointerId); } catch (er) {}
  });
  cv.addEventListener('pointermove', function (e) {
    if (!ex.rotDrag) return;
    VIEW.tYaw = clampA(ex.rotDrag.by - (e.clientX - ex.rotDrag.x) * 0.006, CFG.YAW_MAX);
    VIEW.tPitch = clampA(ex.rotDrag.bp + (e.clientY - ex.rotDrag.y) * 0.006, CFG.PITCH_MAX); kick();
  });
  cv.addEventListener('pointerup', function () { ex.rotDrag = null; });
  cv.addEventListener('pointercancel', function () { ex.rotDrag = null; });

  // 鼠标备用：移动 = 光；滚轮 = 缩放；Shift + 滚轮 = 光圈大小（探索时）
  cv.addEventListener('pointermove', function (e) { if (!ex.on) return; var p = screenUnits(e.clientX, e.clientY); ex.mx = p[0] * VIEW.zoom; ex.my = p[1] * VIEW.zoom; ex.mIn = true; });
  cv.addEventListener('pointerleave', function () { ex.mIn = false; });
  cv.addEventListener('wheel', function (e) {
    if (!ex.on) return; e.preventDefault();
    var dy = e.deltaY || e.deltaX;
    if (e.shiftKey) ex.mr = Math.max(CFG.LIGHT_R_MIN, Math.min(CFG.LIGHT_R_MAX, ex.mr * Math.exp(-dy * 0.0012)));
    else VIEW.tZoom = Math.max(CFG.Z_MIN, Math.min(1, VIEW.tZoom * Math.exp(-dy * 0.0012)));
    kick();
  }, { passive: false });

  // ---------- 10. 摄像头手势 ----------
  var cam = { stream: null, video: el('cam-video'), ov: el('cam-ov'), lm: null, running: false, last: -1, loading: false };
  var camStatus = el('cam-status');
  var HAND_LINES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
  function clampS(v) { return Math.max(-1.15, Math.min(1.15, v)); }

  // 一只手 → 画面位置（镜像后，和用户看到的一致）、张开程度、是否捏住
  function handFromLandmarks(lm, wl) {
    var cx = (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5, cy = (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5;
    var P = wl && wl.length === 21 ? wl : lm;   // 有三维坐标就用三维，手侧过来也不会误判成握拳
    function d3(a, b) { return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0)); }
    var palm = d3(P[0], P[9]) || 1e-6, s = 0;
    [4, 8, 12, 16, 20].forEach(function (k) { s += d3(P[k], P[0]); });
    var ratio = s / 5 / palm, dx = 1 - cx;
    // 捏住：拇指尖和食指尖靠近，同时中指 / 无名指 / 小指至少两根伸直（这样握拳不会被当成捏住）
    var pinchR = d3(P[4], P[8]) / palm, ext = 0;
    [12, 16, 20].forEach(function (k) { if (d3(P[k], P[0]) / palm > 1.55) ext++; });
    return { dx: dx, dy: cy, open: clamp01((ratio - CFG.RATIO_FIST) / (CFG.RATIO_OPEN - CFG.RATIO_FIST)), ratio: ratio, lm: lm,
             pinchR: pinchR, others: ext >= 2,
             x: clampS((dx - 0.5) * 2 / CFG.HAND_RANGE), y: clampS((cy - 0.5) * 2 / CFG.HAND_RANGE) };
  }

  // 分工：只有一只手 → 手电筒；两只手 → 画面左边的是缩放，右边的是手电筒 + 转向
  // 两只手时还会跟踪每只手（离上一帧最近的就是同一只），避免两手靠近时角色来回跳
  var lastZoomHand = null, lastLightHand = null;
  function classifyHands(hs) {
    if (hs.length === 1) { lastZoomHand = null; lastLightHand = hs[0]; return { light: hs[0], zoom: null }; }
    var a = hs[0], b = hs[1], r;
    function d(p, q) { return Math.hypot(p.dx - q.dx, p.dy - q.dy); }
    if (lastZoomHand && lastLightHand && Math.abs(a.dx - b.dx) < 0.15) {
      r = d(a, lastZoomHand) + d(b, lastLightHand) <= d(a, lastLightHand) + d(b, lastZoomHand) ? { zoom: a, light: b } : { zoom: b, light: a };
    } else r = a.dx <= b.dx ? { zoom: a, light: b } : { zoom: b, light: a };
    lastZoomHand = r.zoom; lastLightHand = r.light;
    return r;
  }

  // 缩放手：张开 = 原大小 1，握拳 = 最小
  function gestureView() { return screen === 'vessel' && VES ? VES.view : VIEW; }   // 同一界面时，缩放和转向作用在右边的器物上
  function setZoomHand(h) { gestureView().tZoom = lerp(CFG.Z_MIN, 1, h.open); ex.zoomAt = performance.now(); }

  // 手电筒手：移动 = 光；张开 = 大光圈，握拳 = 聚成一束。
  // canRotate（两只手时）：捏住后拖动 = 转向，捏住期间光停在原地，松开后瓦当停在当前角度
  var sm = null;
  function setHand(h, canRotate) {
    var now = performance.now();
    // 位置平滑，减少抖动
    if (!sm || now - ex.handAt > 300) sm = { x: h.x, y: h.y, dx: h.dx, dy: h.dy };
    else { var k = CFG.SMOOTH; sm.x += (h.x - sm.x) * k; sm.y += (h.y - sm.y) * k; sm.dx += (h.dx - sm.dx) * k; sm.dy += (h.dy - sm.dy) * k; }
    // 捏住 / 松开（用两个不同的阈值防抖）
    var wasP = !!ex.pinch;
    var isP = canRotate && h.others && (wasP ? h.pinchR < CFG.PINCH_OFF : h.pinchR < CFG.PINCH_ON);
    var GV = gestureView();
    if (isP && !wasP) ex.pinch = { x0: sm.dx, y0: sm.dy, by: GV.tYaw, bp: GV.tPitch };
    if (!isP) ex.pinch = null;
    if (ex.pinch) {
      var inV = screen === 'vessel';   // 三维器物可以转一整圈
      GV.tYaw = clampA(ex.pinch.by - (sm.dx - ex.pinch.x0) * CFG.DRAG_GAIN, inV ? 1e6 : CFG.YAW_MAX);
      GV.tPitch = clampA(ex.pinch.bp + (sm.dy - ex.pinch.y0) * CFG.DRAG_GAIN, inV ? 1e6 : CFG.PITCH_MAX);   // 器物可以任意角度翻转
    } else {
      ex.hx = sm.x; ex.hy = sm.y; ex.ho += (h.open - ex.ho) * 0.5;
    }
    ex.hp = true; ex.handAt = now;
  }

  function drawHand(x, h, color, label) {
    var o = cam.ov, lm = h.lm;
    x.strokeStyle = color; x.lineWidth = 2; x.beginPath();
    HAND_LINES.forEach(function (p) { x.moveTo(lm[p[0]].x * o.width, lm[p[0]].y * o.height); x.lineTo(lm[p[1]].x * o.width, lm[p[1]].y * o.height); });
    x.stroke(); x.fillStyle = '#fff';
    lm.forEach(function (p) { x.beginPath(); x.arc(p.x * o.width, p.y * o.height, 2.4, 0, 6.2832); x.fill(); });
    x.save(); x.translate(lm[0].x * o.width, Math.min(o.height - 6, lm[0].y * o.height + 18)); x.scale(-1, 1);   // 小窗是镜像的，文字反向画回来
    x.font = 'bold 15px sans-serif'; x.textAlign = 'center'; x.fillStyle = color; x.fillText(label, 0, 0); x.restore();
  }
  function onResult(res) {
    var o = cam.ov, x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height);
    var L0 = res && res.landmarks ? res.landmarks : [], W0 = res && res.worldLandmarks ? res.worldLandmarks : [];
    var hs = L0.slice(0, 2).map(function (lm, i) { return handFromLandmarks(lm, W0[i]); });
    if (!hs.length) { ex.hp = false; ex.pinch = null; camStatus.textContent = '没有看到手，请把手放进画面'; return; }
    var r = classifyHands(hs), parts = [];
    var st = function (h) { return (h.open > 0.66 ? '张开' : h.open < 0.33 ? '握拳' : '半开') + '（比值 ' + h.ratio.toFixed(2) + '）'; };
    if (r.zoom) {
      drawHand(x, r.zoom, 'rgba(150,205,215,.95)', '缩放');
      if (ex.on || screen === 'vessel') setZoomHand(r.zoom);
      parts.push('缩放手：' + st(r.zoom) + ' · 缩放 ' + VIEW.tZoom.toFixed(2));
    }
    if (r.light) {
      if (ex.on || screen === 'vessel') setHand(r.light, !!r.zoom);
      var pin = !!ex.pinch;
      drawHand(x, r.light, pin ? 'rgba(255,240,200,1)' : 'rgba(240,214,150,.95)', r.zoom ? (pin ? '转向中' : '手电筒·转向') : '手电筒');
      // 拇指和食指之间画一个小圆点：捏住时变亮变大
      var lm = r.light.lm, mx = (lm[4].x + lm[8].x) / 2 * o.width, my = (lm[4].y + lm[8].y) / 2 * o.height;
      if (r.zoom) { x.fillStyle = pin ? '#fff2c8' : 'rgba(240,214,150,.35)'; x.beginPath(); x.arc(mx, my, pin ? 7 : 4, 0, 6.2832); x.fill(); }
      parts.push((r.zoom ? '手电筒 + 转向：' : '手电筒：') + (pin ? '捏住拖动中' : st(r.light) + ' · 光圈 ' + lerp(CFG.LIGHT_R_MIN, CFG.LIGHT_R_MAX, ex.ho).toFixed(2)) +
        (r.zoom ? ' · 偏转 ' + Math.round(VIEW.tYaw * 180 / Math.PI) + '° 前后倾 ' + Math.round(VIEW.tPitch * 180 / Math.PI) + '°' : ''));
    }
    if (!r.zoom) ex.pinch = null;
    camStatus.textContent = parts.join('　｜　');
  }
  function detectLoop() {
    if (!cam.running) return;
    var v = cam.video;
    if (cam.lm && v.readyState >= 2 && v.currentTime !== cam.last) {
      cam.last = v.currentTime;
      try { onResult(cam.lm.detectForVideo(v, performance.now())); } catch (e) { camStatus.textContent = '识别出错：' + e.message; }
    }
    requestAnimationFrame(detectLoop);
  }
  async function loadLandmarker() {
    var mod = await import(CFG.MP_BASE + '/vision_bundle.mjs');
    var fs = await mod.FilesetResolver.forVisionTasks(CFG.MP_BASE + '/wasm');
    var lastErr = null;
    for (var m = 0; m < CFG.MODELS.length; m++) {
      for (var k = 0; k < 2; k++) {
        try {
          return await mod.HandLandmarker.createFromOptions(fs, {
            baseOptions: { modelAssetPath: CFG.MODELS[m], delegate: k ? 'CPU' : 'GPU' }, runningMode: 'VIDEO', numHands: 2 });
        } catch (e) { lastErr = e; }
      }
    }
    throw lastErr || new Error('模型加载失败');
  }
  async function startCamera() {
    if (cam.running || cam.loading) return;
    cam.loading = true; el('cam-box').hidden = false; camStatus.textContent = '正在请求摄像头…';
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('当前打开方式不支持摄像头，请用 Live Server（localhost）打开');
      cam.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
      cam.video.srcObject = cam.stream; await cam.video.play();
    } catch (e) { camStatus.textContent = '无法打开摄像头：' + (e.message || e.name) + '。可以先用鼠标。'; cam.loading = false; return; }
    cam.running = true; el('b-cam').textContent = '关闭摄像头手势';
    if (!cam.lm) {
      camStatus.textContent = '正在加载手势模型…（需要联网，第一次约几秒）';
      try { cam.lm = await loadLandmarker(); }
      catch (e) { console.error(e); camStatus.textContent = '手势模型加载失败，请检查网络（需要访问 cdn.jsdelivr.net）。画面可看，但不能识别手势；可先用鼠标。'; }
    }
    cam.loading = false; if (cam.lm) camStatus.textContent = '请把手放进画面（一只手 = 手电筒；两只手 = 左边缩放，右边手电筒 + 捏住拖动转向）'; detectLoop();
  }
  function stopCamera() {
    cam.running = false; ex.hp = false; ex.pinch = null;
    if (cam.stream) cam.stream.getTracks().forEach(function (t) { t.stop(); }); cam.stream = null; cam.video.srcObject = null;
    el('cam-box').hidden = true; el('b-cam').textContent = '开启摄像头手势';
    cam.ov.getContext('2d').clearRect(0, 0, cam.ov.width, cam.ov.height);
  }
  el('b-cam').addEventListener('click', function () { cam.running ? stopCamera() : startCamera(); });
  el('cam-close').addEventListener('click', stopCamera);
  var toastT = 0;
  function toast(msg) {
    var t = el('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('on'); }, 2400);
  }

  // ---------- 10b. 导入纹样图片 → 自动拆分成纹样单元 ----------
  // 步骤：转黑白 → 找出连在一起的线条块（相近的碎块按“合并距离”合成一块）→ 丢掉噪点 → 形状相同的归为一类
  //       → 你在列表里确认、合并或手动框选 → 加入纹样单元
  var imp = { img: null, th: 50, inv: false, mg: 4, dedup: true, G: null, ink: null, cands: [], boxing: false, box: null, view: null };
  el('u-pick').addEventListener('click', function () { el('f-unit').click(); });
  el('f-unit').addEventListener('change', function () {
    var f = el('f-unit').files[0]; el('f-unit').value = ''; if (!f) return;
    if (!/^image\//.test(f.type) && !/\.(png|jpe?g|svg|webp|bmp|gif)$/i.test(f.name)) { toast('请选择图片文件（PNG / JPG / SVG）'); return; }
    var url = URL.createObjectURL(f), im = new Image();
    im.onload = function () {
      imp.img = im; imp.G = grayOf(im);
      el('u-prev').height = Math.max(260, Math.min(900, Math.round(900 * imp.G.h / imp.G.w)));   // 预览按图片比例 imp.boxing = false; el('u-box').classList.remove('on'); el('u-prev').classList.remove('boxing');
      el('u-name').value = f.name.replace(/\.[^.]+$/, '').slice(0, 12); el('u-src').value = '';
      var auto = analyzeImage(); imp.th = auto.th; imp.inv = auto.inv;
      el('u-th').value = imp.th; el('uo-th').textContent = imp.th; el('u-inv').checked = imp.inv;
      el('u-form').hidden = false; processImage(); URL.revokeObjectURL(url);
    };
    im.onerror = function () { toast('这张图片打不开'); URL.revokeObjectURL(url); };
    im.src = url;
  });
  // 读图：缩到最长边 900 像素，转灰度；透明的地方当作背景
  function grayOf(im) {
    var s = Math.min(1, 900 / Math.max(im.naturalWidth || im.width || 900, im.naturalHeight || im.height || 900));
    var w = Math.max(8, Math.round((im.naturalWidth || 900) * s)), h = Math.max(8, Math.round((im.naturalHeight || 900) * s));
    var c = document.createElement('canvas'); c.width = w; c.height = h; var x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(im, 0, 0, w, h);
    var d = x.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) g[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
    return { g: g, w: w, h: h };
  }
  // 自动找线条：大津法定阈值；线条通常是少数像素，据此判断要不要反色
  function analyzeImage() {
    var G = imp.G, hist = new Array(256).fill(0), n = G.g.length, i;
    for (i = 0; i < n; i++) hist[G.g[i]]++;
    var sum = 0; for (i = 0; i < 256; i++) sum += i * hist[i];
    var sB = 0, wB = 0, best = 0, th = 128;
    for (i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; var wF = n - wB; if (!wF) break; sB += i * hist[i]; var mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; th = i; } }
    var dark = 0; for (i = 0; i < n; i++) if (G.g[i] < th) dark++;
    return { th: Math.max(5, Math.min(95, Math.round(th / 255 * 100))), inv: dark > n * 0.5 };
  }

  // 第一步：黑白化 + 自动拆分
  function processImage() {
    var G = imp.G, W = G.w, H = G.h, T = imp.th / 100 * 255, ink = new Uint8Array(W * H), total = 0, i, x, y;
    for (i = 0; i < W * H; i++) { var v = G.g[i]; if (imp.inv ? v > T : v < T) { ink[i] = 1; total++; } }
    imp.ink = ink;
    if (total < 20) { imp.cands = []; renderSplit(); el('u-stat').textContent = '没有识别到线条，请调“线条识别”或勾选“反色”'; return; }
    // 膨胀（让相近的碎块连起来），半径 = 合并距离
    var r = Math.round(imp.mg * Math.max(W, H) / 600), dil = ink;   // 合并距离按图片大小换算
    if (r > 0) {
      var tmp = new Uint8Array(W * H); dil = new Uint8Array(W * H);
      for (y = 0; y < H; y++) { var run = -1e9; for (x = 0; x < W; x++) { if (ink[y * W + x]) run = x; if (x - run <= r) tmp[y * W + x] = 1; } run = 1e9; for (x = W - 1; x >= 0; x--) { if (ink[y * W + x]) run = x; if (run - x <= r) tmp[y * W + x] = 1; } }
      for (x = 0; x < W; x++) { var run2 = -1e9; for (y = 0; y < H; y++) { if (tmp[y * W + x]) run2 = y; if (y - run2 <= r) dil[y * W + x] = 1; } run2 = 1e9; for (y = H - 1; y >= 0; y--) { if (tmp[y * W + x]) run2 = y; if (run2 - y <= r) dil[y * W + x] = 1; } }
    }
    // 连通块编号
    var lab = new Int32Array(W * H), nl = 0, stack = new Int32Array(W * H);
    for (i = 0; i < W * H; i++) {
      if (!dil[i] || lab[i]) continue;
      nl++; var sp = 0; stack[sp++] = i; lab[i] = nl;
      while (sp) {
        var p = stack[--sp], px = p % W, py = (p / W) | 0;
        if (px > 0 && dil[p - 1] && !lab[p - 1]) { lab[p - 1] = nl; stack[sp++] = p - 1; }
        if (px < W - 1 && dil[p + 1] && !lab[p + 1]) { lab[p + 1] = nl; stack[sp++] = p + 1; }
        if (py > 0 && dil[p - W] && !lab[p - W]) { lab[p - W] = nl; stack[sp++] = p - W; }
        if (py < H - 1 && dil[p + W] && !lab[p + W]) { lab[p + W] = nl; stack[sp++] = p + W; }
      }
    }
    var groups = {};
    for (i = 0; i < W * H; i++) if (ink[i]) { var L = lab[i]; (groups[L] || (groups[L] = [])).push(i); }
    var minN = Math.max(18, total * 0.004), cands = [];
    Object.keys(groups).forEach(function (k) { var px = groups[k]; if (px.length >= minN) cands.push(makeCand(px)); });
    cands.sort(function (a, b) { return (a.y0 - b.y0) || (a.x0 - b.x0); });
    imp.cands = cands; regroup(); renderSplit();
  }
  function makeCand(px) {
    var W = imp.G.w, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, sx = 0, sy = 0;
    px.forEach(function (p) { var x = p % W, y = (p / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; sx += x; sy += y; });
    var cx = sx / px.length, cy = sy / px.length, maxR = 1, hist = new Array(8).fill(0);
    px.forEach(function (p) { var d = Math.hypot(p % W - cx, ((p / W) | 0) - cy); if (d > maxR) maxR = d; });
    px.forEach(function (p) { var d = Math.hypot(p % W - cx, ((p / W) | 0) - cy); hist[Math.min(7, Math.floor(d / maxR * 8))]++; });
    for (var k = 0; k < 8; k++) hist[k] /= px.length;
    return { px: px, x0: x0, y0: y0, x1: x1, y1: y1, cx: cx, cy: cy, maxR: maxR, hist: hist, sel: true, group: 0, rep: true, count: 1 };
  }
  // 形状相同（大小相近、线条分布相近）的归为一类；“相同的只保留一个”时，每类只加入第一个
  function regroup() {
    var C = imp.cands, g = 0;
    C.forEach(function (c) { c.group = -1; });
    C.forEach(function (c, i) {
      if (c.group >= 0) return; c.group = g; c.rep = true; c.count = 1;
      for (var j = i + 1; j < C.length; j++) {
        var d = C[j]; if (d.group >= 0) continue;
        var rr = d.maxR / c.maxR, nr = d.px.length / c.px.length, hd = 0;
        for (var k = 0; k < 8; k++) hd += Math.abs(d.hist[k] - c.hist[k]);
        if (rr > 0.8 && rr < 1.25 && nr > 0.7 && nr < 1.43 && hd < 0.3) { d.group = g; d.rep = false; c.count++; }
      }
      g++;
    });
  }
  function chosen() { return imp.cands.filter(function (c) { return c.sel && (!imp.dedup || c.rep); }); }

  // 预览：原图上标出每个单元的框和编号；下面列出缩略图
  function renderSplit() {
    var pv = el('u-prev'), px = pv.getContext('2d'), G = imp.G;
    px.fillStyle = '#100c0a'; px.fillRect(0, 0, pv.width, pv.height);
    if (!G) return;
    var sc = Math.min(pv.width / G.w, pv.height / G.h) * 0.96, ox = (pv.width - G.w * sc) / 2, oy = (pv.height - G.h * sc) / 2;
    imp.view = { sc: sc, ox: ox, oy: oy };
    if (imp.ink) {
      var id = px.createImageData(G.w, G.h);
      for (var i = 0; i < G.w * G.h; i++) { var on = imp.ink[i]; id.data[i * 4] = on ? 230 : 22; id.data[i * 4 + 1] = on ? 207 : 17; id.data[i * 4 + 2] = on ? 156 : 13; id.data[i * 4 + 3] = 255; }
      var tc = document.createElement('canvas'); tc.width = G.w; tc.height = G.h; tc.getContext('2d').putImageData(id, 0, 0);
      px.imageSmoothingEnabled = true; px.drawImage(tc, ox, oy, G.w * sc, G.h * sc);
    }
    px.font = 'bold 15px sans-serif'; px.lineWidth = 2;
    imp.cands.forEach(function (c, k) {
      var dup = imp.dedup && !c.rep;
      px.strokeStyle = !c.sel ? 'rgba(140,130,110,.6)' : dup ? 'rgba(150,205,215,.5)' : 'rgba(255,214,120,.95)';
      px.setLineDash(c.sel && !dup ? [] : [4, 4]);
      px.strokeRect(ox + c.x0 * sc - 2, oy + c.y0 * sc - 2, (c.x1 - c.x0) * sc + 4, (c.y1 - c.y0) * sc + 4);
      px.fillStyle = px.strokeStyle; px.fillText(String(k + 1), ox + c.x0 * sc, oy + c.y0 * sc - 4);
    });
    px.setLineDash([]);
    if (imp.box) { px.strokeStyle = '#96cdd7'; px.setLineDash([5, 4]); var b = imp.box; px.strokeRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0)); px.setLineDash([]); }
    // 缩略图列表
    var box = el('u-cands'); box.innerHTML = '';
    imp.cands.forEach(function (c, k) {
      var d = document.createElement('div'); d.className = 'ucand' + (c.sel ? ' sel' : '') + (imp.dedup && !c.rep ? ' dup' : '');
      var cn = document.createElement('canvas'); cn.width = 96; cn.height = 96; var x = cn.getContext('2d');
      var s2 = 40 / Math.max(1, Math.max(c.x1 - c.x0, c.y1 - c.y0) / 2), mx = (c.x0 + c.x1) / 2, my = (c.y0 + c.y1) / 2;
      x.fillStyle = '#e6cf9c';
      for (var q = 0; q < c.px.length; q += Math.max(1, Math.floor(c.px.length / 1500))) { var p = c.px[q]; x.fillRect(48 + (p % G.w - mx) * s2 - 1, 48 + (((p / G.w) | 0) - my) * s2 - 1, 2, 2); }
      d.appendChild(cn);
      var b1 = document.createElement('b'); b1.textContent = k + 1; d.appendChild(b1);
      var it = document.createElement('i'); it.textContent = imp.dedup && !c.rep ? '重复' : (c.count > 1 ? '×' + c.count : ''); d.appendChild(it);
      d.addEventListener('click', function () { c.sel = !c.sel; renderSplit(); });
      box.appendChild(d);
    });
    var ch = chosen().length;
    el('u-stat').textContent = imp.cands.length ? ('自动拆出 ' + imp.cands.length + ' 块，分成 ' + (imp.cands.length ? Math.max.apply(null, imp.cands.map(function (c) { return c.group; })) + 1 : 0) + ' 种；将加入 ' + ch + ' 个单元') : (imp.ink ? '没有拆出单元，可以调“合并距离”或用“手动框选”' : '');
    el('u-ok').disabled = ch === 0;
  }

  // 合并选中的几块
  el('u-merge').addEventListener('click', function () {
    var sel = imp.cands.filter(function (c) { return c.sel; });
    if (sel.length < 2) { toast('先选中两块或更多，再点“合并选中”'); return; }
    var px = []; sel.forEach(function (c) { px = px.concat(c.px); });
    imp.cands = imp.cands.filter(function (c) { return !c.sel; }); imp.cands.push(makeCand(px));
    imp.cands.sort(function (a, b) { return (a.y0 - b.y0) || (a.x0 - b.x0); }); regroup(); renderSplit();
  });
  el('u-all').addEventListener('click', function () {
    var all = imp.cands.every(function (c) { return c.sel; });
    imp.cands.forEach(function (c) { c.sel = !all; }); el('u-all').textContent = all ? '全选' : '全不选'; renderSplit();
  });
  // 手动框选：在预览图上拖一个框，框里的线条成为一个新单元（原来中心落在框里的块会被替换）
  el('u-box').addEventListener('click', function () {
    imp.boxing = !imp.boxing; el('u-box').classList.toggle('on', imp.boxing); el('u-prev').classList.toggle('boxing', imp.boxing);
    if (imp.boxing) toast('在上面的预览图里拖一个框');
  });
  function pvPos(e) { var pv = el('u-prev'), r = pv.getBoundingClientRect(); return [(e.clientX - r.left) * pv.width / r.width, (e.clientY - r.top) * pv.height / r.height]; }
  el('u-prev').addEventListener('pointerdown', function (e) {
    if (!imp.boxing || !imp.ink) return; var p = pvPos(e); imp.box = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
    try { el('u-prev').setPointerCapture(e.pointerId); } catch (er) {}
  });
  el('u-prev').addEventListener('pointermove', function (e) { if (!imp.box) return; var p = pvPos(e); imp.box.x1 = p[0]; imp.box.y1 = p[1]; renderSplit(); });
  el('u-prev').addEventListener('pointerup', function () {
    if (!imp.box) return; var b = imp.box, V = imp.view, G = imp.G; imp.box = null;
    var gx0 = (Math.min(b.x0, b.x1) - V.ox) / V.sc, gx1 = (Math.max(b.x0, b.x1) - V.ox) / V.sc, gy0 = (Math.min(b.y0, b.y1) - V.oy) / V.sc, gy1 = (Math.max(b.y0, b.y1) - V.oy) / V.sc;
    var px = [];
    for (var y = Math.max(0, Math.floor(gy0)); y <= Math.min(G.h - 1, Math.ceil(gy1)); y++) for (var x = Math.max(0, Math.floor(gx0)); x <= Math.min(G.w - 1, Math.ceil(gx1)); x++) if (imp.ink[y * G.w + x]) px.push(y * G.w + x);
    if (px.length < 12) { renderSplit(); toast('框里没有线条'); return; }
    imp.cands = imp.cands.filter(function (c) { return !(c.cx >= gx0 && c.cx <= gx1 && c.cy >= gy0 && c.cy <= gy1); });
    imp.cands.push(makeCand(px)); imp.cands.sort(function (a, b2) { return (a.y0 - b2.y0) || (a.x0 - b2.x0); });
    regroup(); renderSplit();
  });

  el('u-th').addEventListener('input', function () { imp.th = parseInt(el('u-th').value, 10); el('uo-th').textContent = imp.th; if (imp.G) processImage(); });
  el('u-inv').addEventListener('change', function () { imp.inv = el('u-inv').checked; if (imp.G) processImage(); });
  el('u-mg').addEventListener('input', function () { imp.mg = parseInt(el('u-mg').value, 10); el('uo-mg').textContent = imp.mg; if (imp.G) processImage(); });
  el('u-dedup').addEventListener('change', function () { imp.dedup = el('u-dedup').checked; renderSplit(); });
  el('u-cancel').addEventListener('click', function () { el('u-form').hidden = true; imp.img = null; imp.G = null; });

  // 一块像素 → 单元的点（以自身中心为原点，最大半径约 0.25，和拓片里的卷涡差不多大）
  function candPts(px) {
    var W = imp.G.w, c = makeCand(px), half = Math.max(c.x1 - c.x0, c.y1 - c.y0) / 2 || 1, mx = (c.x0 + c.x1) / 2, my = (c.y0 + c.y1) / 2;
    var stride = Math.max(1, Math.sqrt(px.length / 1500)), pts = [], seen = {};
    px.forEach(function (p) {
      var x = p % W, y = (p / W) | 0, key = Math.floor(x / stride) + ',' + Math.floor(y / stride); if (seen[key]) return; seen[key] = 1;
      pts.push(Math.round((x - mx) / half * 250), Math.round((y - my) / half * 250));
    });
    return pts;
  }
  function addUnits(list) {
    var base = el('u-name').value.trim() || '导入的纹样', src = el('u-src').value.trim(), t = Date.now().toString(36), names = [];
    list.forEach(function (px, k) {
      var nm = list.length > 1 ? (base.slice(0, 11) + ' ' + (k + 1)) : base;
      registerUserUnit({ id: 'u' + t + k, name: nm, src: src, pts: candPts(px) }); names.push(nm);
    });
    if (!saveUserUnits()) toast('浏览器不允许保存，这些单元只在本次打开时有效；导出设计文件时会一起带上');
    buildChips(); fillUnitSelect(); el('u-form').hidden = true; imp.img = null; imp.G = null;
    toast('已加入 ' + names.length + ' 个纹样单元' + (src ? '' : '（出处不详）'));
  }
  el('u-ok').addEventListener('click', function () { var c = chosen(); if (c.length) addUnits(c.map(function (x) { return x.px; })); });
  el('u-whole').addEventListener('click', function () {
    if (!imp.ink) return; var px = []; for (var i = 0; i < imp.ink.length; i++) if (imp.ink[i]) px.push(i);
    if (px.length < 20) { toast('没有识别到线条'); return; } addUnits([px]);
  });

  // 三维器物模块
  var VES = window.initVessel ? window.initVessel({
    cv: cv, ctx: ctx, VIEW: VIEW, ex: ex, CFG: CFG, el: el, toast: toast, kick: kick, lerp: lerp, download: download,
    UNITS: UNITS, SRC: SRC, design: function () { return design; }, designPts: function (d) { return designTargets(d).pts; },
    tileCanvas: cv, fitScale: function (r, n, e) { return fitScale(r, n, e); }, unitSrc: function (id) { var u = UNITS[id]; return u.user ? (u.src || '出处不详') : SRC; },
    camRunning: function () { return cam.running; }, toggleCamera: function () { cam.running ? stopCamera() : startCamera(); },
    backToEditor: backToEditor,
    ringPos: function (r, k, n, rot) { return ringPos(shapeOf(design), r, k, n, rot); },
    discFit: function () { return 1 / Math.max(1, shapeOf(design).maxR); },
    setTileColors: function (arr) { COLORS = arr ? arr.slice() : COLORS0.slice(); kick(); }
  }) : null;

  // ---------- 11. 启动 ----------
  buildChips(); renderMyList(); resize();
  setTargets(ORIG, { scatter: true, rim: true, dur: 2.6 });     // 首页背后先显示原纹样

  // 供调试 / 截图使用
  window.__demo = { imp: imp, ex: ex, VIEW: VIEW, CFG: CFG, onResult: onResult, openEditor: openEditor, design: function () { return design; },
    designTargets: designTargets, classifyHands: classifyHands, sel: function () { return sel; }, VES: VES, openVessel: openVessel };
})();
