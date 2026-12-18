// 卷云纹 · 赋予器物 —— 三维器物模块（纯 JavaScript + Canvas，不依赖外部库）
// 器物和纹样都用“粒子”表示：器物表面是暗哑的点，纹样是金色的点。
// 坐标约定：x 向右，y 向下（和屏幕一致），z 向屏幕里面；相机在 -z 方向看过来。
window.initVessel = function (A) {
  'use strict';
  var ex = A.ex, CFG = A.CFG, el = A.el;
  // 器物有自己的窗口和视角（和左边的纹样分开）
  var cv = document.getElementById('vcv'), ctx = cv.getContext('2d');
  var mcv = document.getElementById('mini'), mctx = mcv.getContext('2d');
  var VV = { yaw: 0, pitch: 0, zoom: 1, tYaw: 0, tPitch: 0, tZoom: 1 };
  var TAU = Math.PI * 2;

  // ---------- 1. 小工具 ----------
  function norm3(v) { var l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  // 平滑的器物轮廓：给几个 (y, 半径) 点，生成一条光滑曲线，可按高度查半径
  function makeProfile(pts) {
    var dense = [];
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (var k = 0; k < 24; k++) {
        var t = k / 24, t2 = t * t, t3 = t2 * t;
        var f = function (a, b, c, d) { return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3); };
        dense.push([f(p0[0], p1[0], p2[0], p3[0]), Math.max(0.001, f(p0[1], p1[1], p2[1], p3[1]))]);
      }
    }
    dense.push(pts[pts.length - 1].slice());
    // 累计“侧面积”，用来按面积均匀撒点
    var acc = [0], tot = 0;
    for (var j = 1; j < dense.length; j++) {
      var ds = Math.hypot(dense[j][0] - dense[j - 1][0], dense[j][1] - dense[j - 1][1]);
      tot += ds * (dense[j][1] + dense[j - 1][1]) / 2; acc.push(tot);
    }
    function seg(y) { var lo = 0, hi = dense.length - 1; if (y <= dense[0][0]) return 0; if (y >= dense[hi][0]) return hi - 1;
      while (hi - lo > 1) { var m = (lo + hi) >> 1; if (dense[m][0] <= y) lo = m; else hi = m; } return lo; }
    return {
      y0: dense[0][0], y1: dense[dense.length - 1][0], dense: dense, acc: acc, area: tot,
      R: function (y) { var i2 = seg(y), a = dense[i2], b = dense[i2 + 1], t = (y - a[0]) / ((b[0] - a[0]) || 1e-6); t = Math.max(0, Math.min(1, t)); return a[1] + (b[1] - a[1]) * t; },
      // 轮廓法线（在 半径-高度 平面里）：[径向分量, y 分量]
      N: function (y) { var i2 = seg(y), a = dense[i2], b = dense[i2 + 1], dy = b[0] - a[0], dr = b[1] - a[1], l = Math.hypot(dy, dr) || 1; return [dy / l, -dr / l]; }
    };
  }

  // 撒点的容器
  function Cloud() { this.p = []; this.n = []; }
  // 器物粒子加密：每撒一个点，再在它旁边的表面上多撒 BODY_EXTRA 个点（让器物形状更清楚）
  var BODY_EXTRA = 0;   // 加密改到 rebuildParticles 里按“粒子密度”滑杆做
  Cloud.prototype.add = function (p, n) {
    var m = norm3(n); this.p.push(p[0], p[1], p[2]); this.n.push(m[0], m[1], m[2]);
    for (var k = 0; k < BODY_EXTRA; k++) {
      var r = [(Math.random() - 0.5) * 0.026, (Math.random() - 0.5) * 0.026, (Math.random() - 0.5) * 0.026], dn = r[0] * m[0] + r[1] * m[1] + r[2] * m[2];
      this.p.push(p[0] + r[0] - dn * m[0], p[1] + r[1] - dn * m[1], p[2] + r[2] - dn * m[2]); this.n.push(m[0], m[1], m[2]);
    }
  };

  // 旋转体表面（罐、碗、壶）
  function sampleRevolution(C, prof, count, inward, deform) {
    for (var i = 0; i < count; i++) {
      var u = Math.random() * prof.area, lo = 0, hi = prof.acc.length - 1;
      while (hi - lo > 1) { var m = (lo + hi) >> 1; if (prof.acc[m] <= u) lo = m; else hi = m; }
      var a = prof.dense[lo], b = prof.dense[lo + 1], t = Math.random();
      var y = a[0] + (b[0] - a[0]) * t, r = a[1] + (b[1] - a[1]) * t, phi = Math.random() * TAU;
      if (deform) r += deform(y, phi);
      var nn = prof.N(y), s = inward ? -1 : 1;
      C.add([r * Math.cos(phi), y, r * Math.sin(phi)], [s * nn[0] * Math.cos(phi), s * nn[1], s * nn[0] * Math.sin(phi)]);
    }
  }
  // 圆片（瓦当正面、罐底等）：中心 c，法线 n，半径 r0~r1
  function sampleDisc(C, c, n, r0, r1, count, axis) {
    for (var i = 0; i < count; i++) {
      var r = Math.sqrt(r0 * r0 + Math.random() * (r1 * r1 - r0 * r0)), a = Math.random() * TAU;
      var x = r * Math.cos(a), y = r * Math.sin(a);
      if (axis === 'z') C.add([c[0] + x, c[1] + y, c[2]], n); else C.add([c[0] + x, c[1], c[2] + y], n);
    }
  }
  // 沿一条曲线的管子（把手、鼎足、立耳）
  function sampleTube(C, curve, rad, count) {
    for (var i = 0; i < count; i++) {
      var t = Math.random(), p = curve(t), q = curve(Math.min(1, t + 0.01)), p0 = curve(Math.max(0, t - 0.01));
      var tg = norm3([q[0] - p0[0], q[1] - p0[1], q[2] - p0[2]]);
      var ref = Math.abs(tg[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      var b1 = norm3([tg[1] * ref[2] - tg[2] * ref[1], tg[2] * ref[0] - tg[0] * ref[2], tg[0] * ref[1] - tg[1] * ref[0]]);
      var b2 = [tg[1] * b1[2] - tg[2] * b1[1], tg[2] * b1[0] - tg[0] * b1[2], tg[0] * b1[1] - tg[1] * b1[0]];
      var a = Math.random() * TAU, ca = Math.cos(a), sa = Math.sin(a);
      var nn = [b1[0] * ca + b2[0] * sa, b1[1] * ca + b2[1] * sa, b1[2] * ca + b2[2] * sa];
      C.add([p[0] + nn[0] * rad, p[1] + nn[1] * rad, p[2] + nn[2] * rad], nn);
    }
  }
  function polyCurve(P) {   // 折线 → 平滑曲线 t∈[0,1]
    return function (t) {
      var f = t * (P.length - 1), i = Math.min(P.length - 2, Math.floor(f)), u = f - i;
      var p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)], u2 = u * u, u3 = u2 * u;
      return [0, 1, 2].map(function (k) { return 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3); });
    };
  }
  // 平面四边形：原点 o，两条边 e1、e2
  function sampleQuad(C, o, e1, e2, n, count) {
    for (var i = 0; i < count; i++) { var a = Math.random(), b = Math.random(); C.add([o[0] + e1[0] * a + e2[0] * b, o[1] + e1[1] * a + e2[1] * b, o[2] + e1[2] * a + e2[2] * b], n); }
  }

  // “带”的通用接口：s 是沿一圈的距离（s = 0 在正前方），y 是高度
  function revolutionBand(prof, yTop, yBot) {
    return {
      yTop: yTop, yBot: yBot,
      circ: function (y) { return TAU * prof.R(y); },
      place: function (s, y, yc) {
        var circ = TAU * prof.R(yc), phi = s / circ * TAU - Math.PI / 2, r = prof.R(y), nn = prof.N(y);
        var n = [nn[0] * Math.cos(phi), nn[1], nn[0] * Math.sin(phi)];
        return { p: [r * Math.cos(phi), y, r * Math.sin(phi)], n: n };
      }
    };
  }

  // ---------- 2. 预设器物（示意白模，比例参考常见器形，不对应某一件具体文物） ----------
  var PRESETS = {
    wadang: { name: '瓦当', mat: 'clay', view: { yaw: 0.5, pitch: 0.15 }, center: [0, 0, 0.35], build: function () {
      var C = new Cloud();
      sampleDisc(C, [0, 0, 0], [0, 0, -1], 0, 0.88, 2600, 'z');                 // 当面
      sampleDisc(C, [0, 0, -0.06], [0, 0, -1], 0.88, 1.0, 700, 'z');             // 凸起的边轮
      for (var i = 0; i < 500; i++) { var a = Math.random() * TAU, z = -0.06 + Math.random() * 0.06; C.add([0.88 * Math.cos(a), 0.88 * Math.sin(a), z], [-Math.cos(a), -Math.sin(a), 0]); }
      for (i = 0; i < 700; i++) { a = Math.random() * TAU; z = -0.06 + Math.random() * 0.24; C.add([Math.cos(a), Math.sin(a), z], [Math.cos(a), Math.sin(a), 0]); }
      sampleDisc(C, [0, 0, 0.18], [0, 0, 1], 0, 1.0, 900, 'z');                  // 背面
      for (i = 0; i < 3200; i++) { a = Math.PI + Math.random() * Math.PI; z = 0.18 + Math.random() * 1.3; C.add([Math.cos(a), Math.sin(a), z], [Math.cos(a), Math.sin(a), 0]); }   // 后面连着的筒瓦（上半圆）
      return { cloud: C, zones: [
        { id: 'face', name: '当面', kind: 'disc', discs: [{ c: [0, 0, -0.008], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, -1], R: 0.86 }] }
      ] };
    } },
    ding: { name: '方鼎', mat: 'bronze', view: { yaw: 0.62, pitch: 0.28 }, build: function () {
      var C = new Cloud(), yT = -0.55, yB = 0.45;
      function hx(y) { return 0.8 - 0.06 * (y - yT) / (yB - yT); }
      function hz(y) { return 0.6 - 0.05 * (y - yT) / (yB - yT); }
      // 四个侧面（略向下收）
      for (var i = 0; i < 5200; i++) {
        var y = yT + Math.random() * (yB - yT), side = Math.floor(Math.random() * 4), t = Math.random() * 2 - 1, X = hx(y), Z = hz(y);
        if (side === 0) C.add([t * X, y, -Z], [0, 0.05, -1]); else if (side === 1) C.add([X, y, t * Z], [1, 0.05, 0]);
        else if (side === 2) C.add([t * X, y, Z], [0, 0.05, 1]); else C.add([-X, y, t * Z], [-1, 0.05, 0]);
      }
      sampleQuad(C, [-hx(yB), yB, -hz(yB)], [2 * hx(yB), 0, 0], [0, 0, 2 * hz(yB)], [0, 1, 0], 600);       // 底
      // 口沿：一圈向外的厚边 + 上表面
      var X0 = hx(yT) + 0.06, Z0 = hz(yT) + 0.06, Xi = hx(yT) - 0.05, Zi = hz(yT) - 0.05, yL = yT - 0.08;
      for (i = 0; i < 1500; i++) {
        var u = Math.random() * 2 - 1, w = Math.random(), s4 = Math.floor(Math.random() * 4);
        var xa = s4 < 2 ? u * X0 : (s4 === 2 ? 1 : -1) * (Xi + (X0 - Xi) * w), za = s4 < 2 ? (s4 === 0 ? -1 : 1) * (Zi + (Z0 - Zi) * w) : u * Z0;
        C.add([xa, yL, za], [0, -1, 0]);
      }
      for (i = 0; i < 700; i++) { var yy = yL + Math.random() * 0.08, sd = Math.floor(Math.random() * 4), tt = Math.random() * 2 - 1;
        if (sd === 0) C.add([tt * X0, yy, -Z0], [0, 0, -1]); else if (sd === 1) C.add([X0, yy, tt * Z0], [1, 0, 0]); else if (sd === 2) C.add([tt * X0, yy, Z0], [0, 0, 1]); else C.add([-X0, yy, tt * Z0], [-1, 0, 0]); }
      // 内壁（从上往下看时能看到）
      for (i = 0; i < 1600; i++) { y = yL + Math.random() * 0.75; sd = Math.floor(Math.random() * 4); tt = Math.random() * 2 - 1;
        if (sd === 0) C.add([tt * Xi, y, -Zi], [0, 0, 1]); else if (sd === 1) C.add([Xi, y, tt * Zi], [-1, 0, 0]); else if (sd === 2) C.add([tt * Xi, y, Zi], [0, 0, -1]); else C.add([-Xi, y, tt * Zi], [1, 0, 0]); }
      sampleQuad(C, [-Xi, yL + 0.75, -Zi], [2 * Xi, 0, 0], [0, 0, 2 * Zi], [0, -1, 0], 500);
      // 四角的扉棱
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function (sg) {
        for (var k = 0; k < 220; k++) { var y2 = yT + 0.04 + Math.random() * (yB - yT - 0.1), d = Math.random() * 0.1;
          C.add([sg[0] * (hx(y2) + d * 0.7), y2, sg[1] * (hz(y2) + d * 0.7)], [sg[0], 0, sg[1]]); }
      });
      // 四足
      [[0.55, 0.38], [-0.55, 0.38], [0.55, -0.38], [-0.55, -0.38]].forEach(function (q) {
        sampleTube(C, function (t) { return [q[0], yB + t * 0.85, q[1]]; }, 0.09, 520);
        sampleDisc(C, [q[0], yB + 0.85, q[1]], [0, 1, 0], 0, 0.09, 30);
      });
      // 两只立耳（倒 U 形，立在短边的口沿上）
      [1, -1].forEach(function (sg) {
        var xE = sg * (X0 - 0.12), P = [[xE, yL, -0.22], [xE, yL - 0.3, -0.22], [xE, yL - 0.5, -0.12], [xE, yL - 0.55, 0], [xE, yL - 0.5, 0.12], [xE, yL - 0.3, 0.22], [xE, yL, 0.22]];
        sampleTube(C, polyCurve(P), 0.05, 650);
      });
      // “带”：沿方形四周走一圈
      function boxBand(yTop, yBot) {
        return { yTop: yTop, yBot: yBot,
          circ: function (y) { return 4 * (hx(y) + hz(y)); },
          place: function (s, y) {
            var X = hx(y), Z = hz(y), P2 = 4 * (X + Z); s = ((s % P2) + P2) % P2;
            if (s < X) return { p: [s, y, -Z], n: [0, 0, -1] };
            s -= X; if (s < 2 * Z) return { p: [X, y, -Z + s], n: [1, 0, 0] };
            s -= 2 * Z; if (s < 2 * X) return { p: [X - s, y, Z], n: [0, 0, 1] };
            s -= 2 * X; if (s < 2 * Z) return { p: [-X, y, Z - s], n: [-1, 0, 0] };
            s -= 2 * Z; return { p: [-X + s, y, -Z], n: [0, 0, -1] };
          } };
      }
      var ym = (yT + yB) / 2, Rm = 0.36;
      return { cloud: C, zones: [
        { id: 'belly', name: '腹部一周', kind: 'band', band: boxBand(yT + 0.06, yB - 0.06) },
        { id: 'four', name: '四面开光', kind: 'disc', discs: [
          { c: [0, ym, -hz(ym) - 0.012], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, -1], R: Rm },
          { c: [hx(ym) + 0.012, ym, 0], u: [0, 0, 1], v: [0, 1, 0], n: [1, 0, 0], R: Rm },
          { c: [0, ym, hz(ym) + 0.012], u: [-1, 0, 0], v: [0, 1, 0], n: [0, 0, 1], R: Rm },
          { c: [-hx(ym) - 0.012, ym, 0], u: [0, 0, -1], v: [0, 1, 0], n: [-1, 0, 0], R: Rm }] },
        { id: 'front', name: '正面开光', kind: 'disc', discs: [{ c: [0, ym, -hz(ym) - 0.012], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, -1], R: 0.42 }] }
      ] };
    } },
    jar: { name: '陶罐', mat: 'clay', view: { yaw: 0.3, pitch: 0.22 }, build: function () {
      var C = new Cloud();
      var prof = makeProfile([[-1.0, 0.57], [-0.95, 0.58], [-0.9, 0.5], [-0.8, 0.47], [-0.62, 0.58], [-0.4, 0.82], [-0.15, 0.98], [0.05, 1.0], [0.3, 0.93], [0.6, 0.77], [0.9, 0.63], [1.0, 0.6]]);
      sampleRevolution(C, prof, 8200);
      sampleDisc(C, [0, 1.0, 0], [0, 1, 0], 0, 0.6, 500);
      var inner = makeProfile([[-0.98, 0.5], [-0.8, 0.43], [-0.6, 0.5]]);
      sampleRevolution(C, inner, 900, true);
      sampleDisc(C, [0, -1.0, 0], [0, -1, 0], 0.5, 0.58, 300);
      return { cloud: C, zones: [
        { id: 'shoulder', name: '肩部', kind: 'band', band: revolutionBand(prof, -0.6, -0.12) },
        { id: 'belly', name: '腹部', kind: 'band', band: revolutionBand(prof, -0.08, 0.55) }
      ] };
    } },
    bowl: { name: '陶碗', mat: 'clay', view: { yaw: 0.2, pitch: 0.38 }, build: function () {
      var C = new Cloud();
      var outer = makeProfile([[-0.5, 1.0], [-0.35, 0.98], [-0.1, 0.88], [0.15, 0.68], [0.3, 0.46], [0.35, 0.38], [0.5, 0.39]]);
      var inner = makeProfile([[-0.5, 0.95], [-0.3, 0.91], [-0.05, 0.79], [0.14, 0.58], [0.25, 0.34]]);
      sampleRevolution(C, outer, 5200);
      sampleRevolution(C, inner, 4200, true);
      sampleDisc(C, [0, 0.255, 0], [0, -1, 0], 0, 0.34, 900);       // 碗心
      sampleDisc(C, [0, -0.5, 0], [0, -1, 0], 0.95, 1.0, 500);      // 口沿
      sampleDisc(C, [0, 0.5, 0], [0, 1, 0], 0.28, 0.39, 300);       // 圈足底
      return { cloud: C, zones: [
        { id: 'wall', name: '外壁', kind: 'band', band: revolutionBand(outer, -0.42, 0.14) },
        { id: 'heart', name: '碗心', kind: 'disc', discs: [{ c: [0, 0.248, 0], u: [1, 0, 0], v: [0, 0, -1], n: [0, -1, 0], R: 0.32 }] }
      ] };
    } },
    pitcher: { name: '陶壶', mat: 'clay', view: { yaw: -0.35, pitch: 0.2 }, build: function () {
      var C = new Cloud();
      var prof = makeProfile([[-1.0, 0.52], [-0.92, 0.5], [-0.75, 0.5], [-0.5, 0.68], [-0.2, 0.88], [0.15, 0.9], [0.5, 0.78], [0.8, 0.6], [0.95, 0.55], [1.0, 0.53]]);
      var spout = Math.PI;   // 壶嘴朝左
      var deform = function (y, phi) { var d = Math.abs(((phi - spout + Math.PI) % TAU + TAU) % TAU - Math.PI); if (y > -0.82 || d > 0.45) return 0; return 0.22 * (1 - d / 0.45) * ((-0.82 - y) / 0.18); };
      sampleRevolution(C, prof, 8000, false, deform);
      sampleDisc(C, [0, 1.0, 0], [0, 1, 0], 0, 0.53, 400);
      var inner = makeProfile([[-0.98, 0.45], [-0.75, 0.44], [-0.6, 0.52]]);
      sampleRevolution(C, inner, 700, true, deform);
      sampleTube(C, polyCurve([[0.48, -0.8, 0], [0.9, -0.86, 0], [1.2, -0.58, 0], [1.2, -0.18, 0], [0.88, 0.18, 0]]), 0.075, 1100);   // 把手
      return { cloud: C, zones: [
        { id: 'belly', name: '腹部', kind: 'band', band: revolutionBand(prof, -0.35, 0.45) },
        { id: 'shoulder', name: '肩部', kind: 'band', band: revolutionBand(prof, -0.72, -0.4) }
      ] };
    } }
  };
  var ORDERV = ['wadang', 'ding', 'jar', 'bowl', 'pitcher'];
  var MATS = { clay: { name: '陶', col: [196, 178, 150] }, bronze: { name: '青铜', col: [140, 168, 150] }, white: { name: '白模', col: [215, 210, 200] } };

  // ---------- 3. 把设计好的纹样放到“区域”上 ----------
  function unitScaleK(u, hv) { return hv / u.e; }
  function wrapD(a, b, P) { var d = ((a - b) % P + P) % P; return d > P / 2 ? d - P : d; }

  function buildPattern(V, zone, d, opt) {
    var P = [], N = [], FL = [], TL = [];     // FL：展开线稿用的平面坐标；TL：这个点在左边纹样（瓦当平面）上的位置
    var curT = [0, 0];
    function push(r, fu, fv) { if (fu !== undefined) FL.push(fu, fv); TL.push(curT[0], curT[1]); var n = norm3(r.n); P.push(r.p[0] + n[0] * 0.012, r.p[1] + n[1] * 0.012, r.p[2] + n[2] * 0.012); N.push(n[0], n[1], n[2]); }
    if (zone.kind === 'disc') {
      var pts = A.designPts(d);
      var dfit = A.discFit ? A.discFit() : 1;   // 方形、三角形等外形：整体缩进圆形区域里
      zone.discs.forEach(function (D) {
        for (var i = 0; i < pts.length; i += 2) {
          var x = pts[i] * D.R * dfit, y = pts[i + 1] * D.R * dfit;
          var p = [D.c[0] + x * D.u[0] + y * D.v[0], D.c[1] + x * D.u[1] + y * D.v[1], D.c[2] + x * D.u[2] + y * D.v[2]];
          if (D.surf) { p = D.surf(p); if (!p) continue; }
          curT = [pts[i], pts[i + 1]];
          push({ p: p, n: D.n }, D === zone.discs[0] ? pts[i] : undefined, pts[i + 1]);
        }
      });
    } else {
      // 带状（二方连续）：除中心以外的每个环变成一条横带，外圈在上；每个单元按原样排一圈，不拉伸变形
      var B = zone.band, rings = d.rings.filter(function (r) { return r.unit && r.r >= 0.005; }).sort(function (a, b) { return b.r - a.r; });
      var center = d.rings.filter(function (r) { return r.unit && r.r < 0.005; })[0];
      var nS = Math.max(1, rings.length), H = (B.yBot - B.yTop) / nS, ym = (B.yTop + B.yBot) / 2;
      var med = null;
      if (opt.centerFront && center) {           // 开光：中心单元放在正前方，周围的单元让开
        var cu = A.UNITS[center.unit], hvM = Math.min((B.yBot - B.yTop) * 0.46, B.circ(ym) * 0.12), kM = unitScaleK(cu, hvM) * Math.min(1, center.size);
        med = { hw: cu.e * kM };
        for (var j = 0; j < cu.g.length; j += 2) {
          var rot = center.rot * Math.PI / 180, gx = cu.g[j] * Math.cos(rot) - cu.g[j + 1] * Math.sin(rot), gy = cu.g[j] * Math.sin(rot) + cu.g[j + 1] * Math.cos(rot);
          if (kM < 1 && Math.random() > kM * 1.2) continue;
          var scC = A.fitScale(0, 1, cu.e) * center.size; curT = [gx * scC, gy * scC];
          var cM = B.circ(ym); push(B.place(gx * kM, ym + gy * kM, ym), (((gx * kM) % cM) + cM) % cM / cM, (ym + gy * kM - B.yTop) / (B.yBot - B.yTop));
        }
      }
      rings.forEach(function (rg, si) {
        var u = A.UNITS[rg.unit], n = rg.n, yc = B.yTop + H * (si + 0.5), circ = B.circ(yc);
        var scT = A.fitScale(rg.r, n, u.e) * rg.size, rotT = rg.rot * Math.PI / 180;
        var hv = Math.min(H * 0.46, circ / n * 0.46), k = unitScaleK(u, hv) * Math.min(1, rg.size), keep = Math.min(1, k * 1.2);
        for (var c = 0; c < n; c++) {
          var s0 = (c / n + rg.rot / 360) * circ;
          if (med && Math.abs(wrapD(s0, 0, circ)) < med.hw + u.e * k * 0.9) continue;
          var rpT = A.ringPos(rg.r, c, n, rg.rot), alT = rpT[2], caT = Math.cos(alT), saT = Math.sin(alT);
          for (var j2 = 0; j2 < u.g.length; j2 += 2) {
            if (keep < 1 && ((j2 * 0.618 + c * 0.37) % 1) > keep) continue;
            var gxT = u.g[j2] * scT, gyT = u.g[j2 + 1] * scT;
            curT = [rpT[0] + gxT * caT - gyT * saT, rpT[1] + gxT * saT + gyT * caT];
            var ss = s0 + u.g[j2] * k, yy = yc + u.g[j2 + 1] * k;
            push(B.place(ss, yy, yc), ((ss % circ) + circ) % circ / circ, (yy - B.yTop) / (B.yBot - B.yTop));
          }
        }
      });
    }
    // 粒子太多就均匀抽稀
    var m = P.length / 3, CAP = 16000;
    if (m > CAP) {
      var st = m / CAP, P2 = [], N2 = [], T2 = [];
      for (var q = 0; q < CAP; q++) { var qi = Math.floor(q * st), s = qi * 3; P2.push(P[s], P[s + 1], P[s + 2]); N2.push(N[s], N[s + 1], N[s + 2]); T2.push(TL[qi * 2], TL[qi * 2 + 1]); }
      P = P2; N = N2; TL = T2;
    }
    var flat = { kind: zone.kind, pts: FL };
    if (zone.kind === 'band') { var Bm = zone.band, ymid = (Bm.yTop + Bm.yBot) / 2; flat.aspect = (Bm.yBot - Bm.yTop) / Bm.circ(ymid); }
    return { p: P, n: N, flat: flat, tl: TL };
  }

  // ---------- 4. 当前器物的状态 ----------
  var vs = { on: false, id: 'wadang', zone: null, mat: 'clay', centerFront: true, flash: false, imported: null,
             den: 3, psz: 0.75, bodyCol: null,
             imp: { mode: 'wrap', top: 30, bot: 75, cy: 50, size: 45 },
             NB: 0, NP: 0, P: null, Nrm: null, OFF: null, G: null, SEEN: null, LVL: null, SXa: null, SYa: null, ZZ: null, VIS: null,
             anim: null, lx: 0, ly: 0, lr: 0, mIn: false, mx: 0, my: 0, mr: 0.32, drag: null, last: 0 };
  var current = null;   // { name, cloud, zones, tx }

  function normalizeCloud(V) {
    var p = V.cloud.p, mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (var i = 0; i < p.length; i += 3) for (var k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[i + k]); mx[k] = Math.max(mx[k], p[i + k]); }
    var c = V.center || [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
    var half = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2 || 1;
    V.tx = { c: c, s: 0.86 / half, mn: mn, mx: mx };
  }
  function getVessel(id) {
    if (id === 'import') return vs.imported;
    var pr = PRESETS[id], V = pr.build(); V.name = pr.name; V.view = pr.view; V.mat = pr.mat; V.center = pr.center; normalizeCloud(V); return V;
  }

  function rebuildParticles(animate) {
    var V = current, z = currentZone();
    var pat = z ? buildPattern(V, z, A.design(), { centerFront: vs.centerFront }) : { p: [], n: [], flat: null };
    vs.flat = pat.flat; vs.miniDirty = true;
    // 粒子密度：器物每个点复制 den 份；纹样复制 pc 份（都在表面切向上轻微错开）
    var den = vs.den, pc = 1 + Math.floor((den - 1) / 2);
    var bp = densify(V.cloud.p, V.cloud.n, den, 0.026), bn = bp.n; bp = bp.p;
    var pd = densify(pat.p, pat.n, pc, 0.012, pat.tl), patP = pd.p, patN = pd.n;
    var NB = bp.length / 3, NP = patP.length / 3, NT = NB + NP;
    vs.NB = NB; vs.NP = NP;
    vs.P = new Float32Array(NT * 3); vs.Nrm = new Float32Array(NT * 3); vs.OFF = new Float32Array(NT * 3);
    vs.G = new Float32Array(NT); vs.SEEN = new Float32Array(NT); vs.LVL = new Uint8Array(NT);
    vs.SXa = new Float32Array(NT); vs.SYa = new Float32Array(NT); vs.ZZ = new Float32Array(NT); vs.VIS = new Uint8Array(NT);
    vs.PO = new Float32Array(NT * 2);                 // 抚摸：每个点被手推开的屏幕偏移
    vs.TL = new Float32Array(pd.tl || []);           // 每个纹样点在左边纹样上的位置
    var T = V.tx, i, k;
    for (i = 0; i < NT; i++) {
      var src = i < NB ? bp : patP, sn = i < NB ? bn : patN, j = (i < NB ? i : i - NB) * 3;
      for (k = 0; k < 3; k++) { vs.P[i * 3 + k] = (src[j + k] - T.c[k]) * T.s; vs.Nrm[i * 3 + k] = sn[j + k]; }
      // 纹样粒子“散开”时的偏移：沿法线浮起 + 一点随机
      var r = 0.05 + Math.random() * 0.16;
      vs.OFF[i * 3] = sn[j] * r + (Math.random() - 0.5) * 0.12; vs.OFF[i * 3 + 1] = sn[j + 1] * r + (Math.random() - 0.5) * 0.12; vs.OFF[i * 3 + 2] = sn[j + 2] * r + (Math.random() - 0.5) * 0.12;
    }
    vs.anim = animate ? { t0: performance.now(), dur: 1700 } : null;
    refreshPanel(); A.kick();
  }
  // 把点云按倍数加密：每个点旁边再撒 (times-1) 个点，偏移只在表面切向，不改变形状
  function densify(P, N, times, jit, tl) {
    if (times <= 1) return { p: P, n: N, tl: tl };
    var n0 = P.length / 3, op = new Array(n0 * times * 3), on = new Array(n0 * times * 3), ot = tl ? new Array(n0 * times * 2) : null, w = 0;
    // 纹样点按 i%3 分三档颜色，所以复制的点按“档”排：先放全部原点，再放副本
    for (var t = 0; t < times; t++) for (var i = 0; i < n0; i++) {
      var x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], mx = N[i * 3], my = N[i * 3 + 1], mz = N[i * 3 + 2];
      if (t > 0) {
        var r0 = (Math.random() - 0.5) * jit, r1 = (Math.random() - 0.5) * jit, r2 = (Math.random() - 0.5) * jit, dn = r0 * mx + r1 * my + r2 * mz;
        x += r0 - dn * mx; y += r1 - dn * my; z += r2 - dn * mz;
      }
      op[w * 3] = x; op[w * 3 + 1] = y; op[w * 3 + 2] = z; on[w * 3] = mx; on[w * 3 + 1] = my; on[w * 3 + 2] = mz;
      if (ot) { ot[w * 2] = tl[i * 2]; ot[w * 2 + 1] = tl[i * 2 + 1]; }
      w++;
    }
    return { p: op, n: on, tl: ot };
  }
  function currentZone() {
    if (!current || !current.zones.length) return null;
    return current.zones.filter(function (z) { return z.id === vs.zone; })[0] || current.zones[0];
  }

  // ---------- 5. 绘制（带简易深度缓冲，前面的点挡住后面的点） ----------
  var COL_G = [[255, 236, 190], [236, 207, 150], [214, 182, 120]];   // 默认纹样金色（金色线描小窗固定用这一套，不受颜色设置影响）
  var colG = COL_G;                                                     // 器物窗口和 .glb 用的纹样颜色（可改）
  function hexRgb(h) { var v = parseInt(h.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
  function rgbHex(c) { return '#' + c.map(function (x) { return ('0' + Math.round(x).toString(16)).slice(-2); }).join(''); }
  function patShades(c) {   // 一个颜色 → 亮 / 中 / 暗 三档
    return [c.map(function (x) { return Math.min(255, x + (255 - x) * 0.35); }), c.slice(), c.map(function (x) { return x * 0.86; })];
  }
  function bodyCol() { return vs.bodyCol || MATS[vs.mat].col; }
  var GRID_N = 56;   // 左边纹样同步照亮用的网格
  var BODY_BRIGHT = 1.0;   // 器物亮度（面板上可以调）
  var zb = null, zbW = 0;
  function draw(now) {
    var W = cv.width, c = W / 2, dpr = W / Math.max(1, parseFloat(cv.style.width) || W), Rp = W * 0.455, K = Rp * VV.zoom * 0.92, F = 5.0;
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, W);   // 背景透明，露出窗口的网格
    if (!vs.P) return;
    var cy = Math.cos(VV.yaw), sy = Math.sin(VV.yaw), cp = Math.cos(VV.pitch), sp = Math.sin(VV.pitch);
    var m0 = cy, m2 = sy, m3 = sp * sy, m4 = cp, m5 = -sp * cy, m6 = -cp * sy, m7 = sp, m8 = cp * cy;
    var NT = vs.NB + vs.NP, cell = Math.max(2, Math.round(3 * dpr)), cols = Math.ceil(W / cell) + 1;
    if (!zb || zbW !== cols) { zb = new Float32Array(cols * cols); zbW = cols; }
    zb.fill(1e9);
    // 动画 / 手电筒
    var animA = 0;
    if (vs.anim) { var t = (now - vs.anim.t0) / vs.anim.dur; if (t >= 1) vs.anim = null; else animA = 1 - ease(Math.max(0, t)); }
    var flash = vs.flash, Lx = c + vs.lx * Rp, Ly = c + vs.ly * Rp, Lr = vs.lr * Rp, lightOn = flash && vs.lr > 0.02;
    // 抚摸：手移动得越快，经过的粒子被推得越开；手停下或离开后慢慢弹回
    var spd = vs.pLx === undefined ? 0 : Math.hypot(Lx - vs.pLx, Ly - vs.pLy); vs.pLx = Lx; vs.pLy = Ly;
    var pushOn = vs.lr > 0.02 && !ex.pinch && spd > 0.6 * dpr, pushR = Math.max(Lr * 0.9, 40 * dpr), pushK = Math.min(spd, 40 * dpr) * 0.95, PO = vs.PO;
    var GR = vs.grid, GN = GRID_N; if (GR) GR.fill(0);
    var Lv = norm3([-0.45, -0.6, -0.65]), tsec = now / 1000;
    var P = vs.P, Nn = vs.Nrm, O = vs.OFF, SXa = vs.SXa, SYa = vs.SYa, ZZ = vs.ZZ, VIS = vs.VIS, LVL = vs.LVL, G = vs.G, SEEN = vs.SEEN;
    var seen = 0;
    for (var i = 0; i < NT; i++) {
      var i3 = i * 3, x = P[i3], y = P[i3 + 1], z = P[i3 + 2], isPat = i >= vs.NB;
      if (isPat) {
        var w = 1;
        if (flash) w = G[i] * G[i] * (3 - 2 * G[i]);
        var a = Math.max(animA * 3, 1 - w);
        if (a > 0.001) { x += O[i3] * a; y += O[i3 + 1] * a; z += O[i3 + 2] * a; }
      }
      var Xv = m0 * x + m2 * z, Yv = m3 * x + m4 * y + m5 * z, Zv = m6 * x + m7 * y + m8 * z;
      var s = F / (F + Zv), sx = c + Xv * s * K, sy2 = c + Yv * s * K;
      var i2 = i * 2;
      if (pushOn) {
        var pdx = sx - Lx, pdy = sy2 - Ly, pd = Math.sqrt(pdx * pdx + pdy * pdy);
        if (pd < pushR && pd > 0.5) { var fall = 1 - pd / pushR; fall *= fall; PO[i2] += pdx / pd * pushK * fall * (isPat ? 1 : 0.45); PO[i2 + 1] += pdy / pd * pushK * fall * (isPat ? 1 : 0.45); }
      }
      if (PO[i2] !== 0 || PO[i2 + 1] !== 0) {
        PO[i2] *= 0.9; PO[i2 + 1] *= 0.9;
        var lim = 60 * dpr, pl = Math.hypot(PO[i2], PO[i2 + 1]); if (pl > lim) { PO[i2] *= lim / pl; PO[i2 + 1] *= lim / pl; }
        if (Math.abs(PO[i2]) < 0.05 && Math.abs(PO[i2 + 1]) < 0.05) { PO[i2] = 0; PO[i2 + 1] = 0; }
        sx += PO[i2]; sy2 += PO[i2 + 1];
      }
      var nx = Nn[i3], ny = Nn[i3 + 1], nz = Nn[i3 + 2], nzv = m6 * nx + m7 * ny + m8 * nz;
      SXa[i] = sx; SYa[i] = sy2; ZZ[i] = Zv;
      var vis = nzv < 0.12 && sx >= 0 && sy2 >= 0 && sx < W && sy2 < W;
      VIS[i] = vis ? 1 : 0;
      if (vis) { var ci = ((sy2 / cell) | 0) * cols + ((sx / cell) | 0); if (Zv < zb[ci]) zb[ci] = Zv; }
      // 亮度
      var nxv = m0 * nx + m2 * nz, nyv = m3 * nx + m4 * ny + m5 * nz;
      var lam = Math.max(0, -(nxv * Lv[0] + nyv * Lv[1] + nzv * Lv[2]));
      var f = 0;
      if (lightOn) { var dx = sx - Lx, dy = sy2 - Ly, dd = Math.sqrt(dx * dx + dy * dy); if (dd < 0.55 * Lr) f = 1; else if (dd < Lr) { f = (Lr - dd) / (0.45 * Lr); f = f * f * (3 - 2 * f); } }
      var L;
      if (!isPat) {
        // 器物：没被照亮也看得见形状——基础亮度 + 受光面 + 轮廓边缘（侧面朝向屏幕外的地方更亮，勾出外形）
        var edge = 1 - Math.min(1, Math.abs(nzv)), rim = edge * edge;
        L = (flash ? 0.15 + 0.32 * lam + 0.45 * f : 0.14 + 0.5 * lam) * BODY_BRIGHT + 0.32 * rim * BODY_BRIGHT;
      }
      else if (!flash) L = 0.55 + 0.45 * lam;
      else {
        if (f > SEEN[i]) SEEN[i] = f; if (SEEN[i] > 0.5) seen++;
        if (GR && f > 0.05 && vis) {   // 告诉左边的纹样：这个位置正被照亮
          var ti = (i - vs.NB) * 2, gxi = Math.floor((vs.TL[ti] + 1.05) / 2.1 * GN), gyi = Math.floor((vs.TL[ti + 1] + 1.05) / 2.1 * GN);
          if (gxi >= 0 && gyi >= 0 && gxi < GN && gyi < GN) { var gk = gyi * GN + gxi; if (f > GR[gk]) GR[gk] = f; }
        }
        var gt = Math.max(f, SEEN[i] * 0.93); G[i] += (gt - G[i]) * (gt > G[i] ? 0.2 : 0.03);
        L = 0.04 + 0.96 * Math.max(f * (0.6 + 0.4 * lam), SEEN[i] * 0.38);
      }
      LVL[i] = Math.min(5, Math.round(L * 5));
    }
    // 光晕
    if (lightOn) {
      var g = ctx.createRadialGradient(Lx, Ly, 0, Lx, Ly, Lr * 1.15);
      g.addColorStop(0, 'rgba(255,226,160,.16)'); g.addColorStop(1, 'rgba(255,226,160,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(Lx, Ly, Lr * 1.15, 0, TAU); ctx.fill();
    }
    var d = Math.max(0.8 * dpr, K * 0.0068 * vs.psz), h = d / 2, mc = bodyCol(), alphas = [0, 0.18, 0.36, 0.56, 0.78, 0.96];
    ctx.globalCompositeOperation = 'lighter';
    for (var lv = 1; lv <= 5; lv++) {
      ctx.globalAlpha = alphas[lv];
      // 器物
      ctx.fillStyle = 'rgb(' + (mc[0] | 0) + ',' + (mc[1] | 0) + ',' + (mc[2] | 0) + ')';
      var dB = d * 0.95, hB = dB / 2;
      for (i = 0; i < vs.NB; i++) {
        if (LVL[i] !== lv || !VIS[i]) continue;
        if (ZZ[i] > zb[((SYa[i] / cell) | 0) * cols + ((SXa[i] / cell) | 0)] + 0.07) continue;
        ctx.fillRect(SXa[i] - hB, SYa[i] - hB, dB, dB);
      }
      // 纹样
      for (var b = 0; b < 3; b++) {
        var cg = colG[b]; ctx.fillStyle = 'rgb(' + (cg[0] | 0) + ',' + (cg[1] | 0) + ',' + (cg[2] | 0) + ')';
        for (i = vs.NB + b; i < NT; i += 3) {
          if (LVL[i] !== lv || !VIS[i]) continue;
          if (ZZ[i] > zb[((SYa[i] / cell) | 0) * cols + ((SXa[i] / cell) | 0)] + 0.07) continue;
          ctx.fillRect(SXa[i] - h, SYa[i] - h, d, d);
        }
      }
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }

  // 每一帧：更新光、缩放回弹，然后画
  function frame(now) {
    if (!vs.on) return false;
    var moved = false;
    ['yaw', 'pitch', 'zoom'].forEach(function (a) { var t = 't' + a[0].toUpperCase() + a.slice(1), d = VV[t] - VV[a]; if (Math.abs(d) > 1e-4) { VV[a] += d * (a === 'zoom' ? 0.15 : 0.18); moved = true; } else VV[a] = VV[t]; });
    var handOK = ex.hp && now - ex.handAt < 400, have = false, tx = vs.lx, ty = vs.ly, tr = 0;
    if (handOK) { tx = ex.hx; ty = ex.hy; tr = A.lerp(CFG.LIGHT_R_MIN, CFG.LIGHT_R_MAX, ex.ho) * 0.8; have = true; }
    else if (vs.mIn) { tx = vs.mx; ty = vs.my; tr = vs.mr; have = true; }
    vs.lx += (tx - vs.lx) * 0.3; vs.ly += (ty - vs.ly) * 0.3; vs.lr += ((have ? tr : 0) - vs.lr) * 0.2;
    if ((A.camRunning() || now - ex.handAt < 1000) && now - ex.zoomAt > CFG.ZOOM_RESET_MS && VV.tZoom !== 1) VV.tZoom = 1;
    draw(now);
    vs.fc = (vs.fc || 0) + 1;
    if (moved || vs.miniDirty || vs.anim || (vs.fc % 10) === 0) { drawMini(); vs.miniDirty = false; }
    return true;
  }

  // ---------- 5b. 小窗：金色线描贴图 ----------
  //  上身效果：器物画成实心（点画得大一些、前面的挡住后面的），纹样画成连续的金色线条，跟着上面的器物一起转
  //  展开线稿：把贴到器物上的纹样平铺展开（带状 = 一整条二方连续纹带；圆形 = 圆形纹样）
  var miniMode = 'fx', mzb = null;
  el('m-tab-a').addEventListener('click', function () { miniMode = 'fx'; el('m-tab-a').classList.add('on'); el('m-tab-b').classList.remove('on'); drawMini(); });
  el('m-tab-b').addEventListener('click', function () { miniMode = 'flat'; el('m-tab-b').classList.add('on'); el('m-tab-a').classList.remove('on'); drawMini(); });
  function drawMini() {
    var W = mcv.width, H = mcv.height; if (!W || !H) return;
    mctx.globalAlpha = 1; mctx.globalCompositeOperation = 'source-over';
    mctx.clearRect(0, 0, W, H);
    if (!vs.P) return;
    if (miniMode === 'flat') return drawFlat(W, H);
    var S = Math.min(W, H), cx = W / 2, cyy = H / 2, K = S * 0.455 * VV.zoom * 0.92, F = 5.0;
    var cy = Math.cos(VV.yaw), sy = Math.sin(VV.yaw), cp = Math.cos(VV.pitch), sp = Math.sin(VV.pitch);
    var m0 = cy, m2 = sy, m3 = sp * sy, m4 = cp, m5 = -sp * cy, m6 = -cp * sy, m7 = sp, m8 = cp * cy;
    var cell = Math.max(2, Math.round(S / 160)), cols = Math.ceil(W / cell) + 1, rows = Math.ceil(H / cell) + 1;
    if (!mzb || mzb.length !== cols * rows) mzb = new Float32Array(cols * rows);
    mzb.fill(1e9);
    var NT = vs.NB + vs.NP, P = vs.P, Nn = vs.Nrm, xs = new Float32Array(NT), ys = new Float32Array(NT), zs = new Float32Array(NT), lm = new Float32Array(NT), vis = new Uint8Array(NT);
    var Lv = norm3([-0.45, -0.6, -0.65]), i;
    for (i = 0; i < NT; i++) {
      var x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], nx = Nn[i * 3], ny = Nn[i * 3 + 1], nz = Nn[i * 3 + 2];
      var Xv = m0 * x + m2 * z, Yv = m3 * x + m4 * y + m5 * z, Zv = m6 * x + m7 * y + m8 * z, s = F / (F + Zv);
      var nzv = m6 * nx + m7 * ny + m8 * nz;
      xs[i] = cx + Xv * s * K; ys[i] = cyy + Yv * s * K; zs[i] = Zv;
      if (nzv > 0.15 || xs[i] < 0 || ys[i] < 0 || xs[i] >= W || ys[i] >= H) continue;
      vis[i] = 1;
      lm[i] = Math.max(0, -((m0 * nx + m2 * nz) * Lv[0] + (m3 * nx + m4 * ny + m5 * nz) * Lv[1] + nzv * Lv[2]));
      var ci = ((ys[i] / cell) | 0) * cols + ((xs[i] / cell) | 0); if (Zv < mzb[ci]) mzb[ci] = Zv;
    }
    var mc = MATS[vs.mat].col, dB = Math.max(2, S * 0.016), dP = Math.max(1.1, S * 0.0055);
    // 器物：按亮度分几档，画成实心
    for (var lv = 0; lv < 6; lv++) {
      var k = 0.22 + lv * 0.13;
      mctx.fillStyle = 'rgb(' + Math.round(mc[0] * k * 0.55) + ',' + Math.round(mc[1] * k * 0.55) + ',' + Math.round(mc[2] * k * 0.55) + ')';
      for (i = 0; i < vs.NB; i++) {
        if (!vis[i] || Math.min(5, Math.floor(lm[i] * 6)) !== lv) continue;
        if (zs[i] > mzb[((ys[i] / cell) | 0) * cols + ((xs[i] / cell) | 0)] + 0.06) continue;
        mctx.fillRect(xs[i] - dB / 2, ys[i] - dB / 2, dB, dB);
      }
    }
    // 纹样：金色线条
    for (lv = 0; lv < 3; lv++) {
      mctx.fillStyle = ['#b8914f', '#dcb46a', '#f6dea0'][lv];
      for (i = vs.NB; i < NT; i++) {
        if (!vis[i] || Math.min(2, Math.floor(lm[i] * 3)) !== lv) continue;
        if (zs[i] > mzb[((ys[i] / cell) | 0) * cols + ((xs[i] / cell) | 0)] + 0.06) continue;
        mctx.fillRect(xs[i] - dP / 2, ys[i] - dP / 2, dP, dP);
      }
    }
  }
  function drawFlat(W, H) {
    var f = vs.flat; if (!f || !f.pts.length) return;
    mctx.fillStyle = '#e6c983';
    var d = Math.max(1.4, Math.min(W, H) * 0.008), i;
    if (f.kind === 'band') {
      // 一整圈展开成一条横带；太长就折成两行
      var aspect = f.aspect || 0.25, rowsN = aspect * W < H * 0.32 ? 2 : 1, bw = W - 24, bh = Math.min((H - 30) / rowsN - 10, bw * rowsN * aspect);
      for (var r = 0; r < rowsN; r++) {
        var oy = 18 + r * (bh + 14) + Math.max(0, ((H - 30) / rowsN - 10 - bh) / 2);
        mctx.strokeStyle = 'rgba(165,138,92,.35)'; mctx.lineWidth = 1; mctx.strokeRect(12, oy, bw, bh);
        for (i = 0; i < f.pts.length; i += 2) {
          var u = f.pts[i] * rowsN - r; if (u < 0 || u >= 1) continue;
          mctx.fillRect(12 + u * bw - d / 2, oy + f.pts[i + 1] * bh - d / 2, d, d);
        }
      }
      mctx.fillStyle = 'rgba(165,138,92,.8)'; mctx.font = Math.round(Math.max(10, H * 0.045)) + 'px sans-serif';
      mctx.fillText(rowsN > 1 ? '器物一周展开（分两行）· 二方连续' : '器物一周展开 · 二方连续', 12, H - 6);
    } else {
      var R = Math.min(W, H) * 0.42, cx = W / 2, cy = H / 2;
      mctx.strokeStyle = 'rgba(165,138,92,.35)'; mctx.beginPath(); mctx.arc(cx, cy, R * 1.04, 0, TAU); mctx.stroke();
      for (i = 0; i < f.pts.length; i += 2) mctx.fillRect(cx + f.pts[i] * R - d / 2, cy + f.pts[i + 1] * R - d / 2, d, d);
    }
  }

  function resize() {
    var cell = el('vcv-cell'), dpr = window.devicePixelRatio || 1;
    var s = Math.max(120, Math.min(cell.clientWidth, cell.clientHeight) - 2);
    cv.style.width = s + 'px'; cv.style.height = s + 'px'; cv.width = Math.round(s * dpr); cv.height = Math.round(s * dpr);
    var mw = mcv.clientWidth || 300, mh = mcv.clientHeight || 160;
    mcv.width = Math.round(mw * dpr); mcv.height = Math.round(mh * dpr);
    vs.miniDirty = true; A.kick();
  }

  // ---------- 6. 面板 ----------
  function refreshPanel() {
    if (!vs.bodyCol) el('v-bcol').value = rgbHex(MATS[vs.mat].col);
    var list = el('v-list'); list.innerHTML = '';
    ORDERV.concat(vs.imported ? ['import'] : []).forEach(function (id) {
      var b = document.createElement('button'); b.className = 'vbtn' + (vs.id === id ? ' on' : '');
      b.textContent = id === 'import' ? vs.imported.name : PRESETS[id].name;
      b.addEventListener('click', function () { selectVessel(id); });
      list.appendChild(b);
    });
    var zs = el('v-zone'); zs.innerHTML = '';
    (current ? current.zones : []).forEach(function (z) {
      var o = document.createElement('option'); o.value = z.id;
      o.textContent = z.name + (z.kind === 'band' ? '（带状 · 二方连续）' : z.discs.length > 1 ? '（开光 · 中心式）' : '（圆形 · 中心式）');
      zs.appendChild(o);
    });
    var z = currentZone(); if (z) zs.value = z.id;
    el('v-center').parentElement.hidden = !(z && z.kind === 'band');
    el('v-center').checked = vs.centerFront;
    el('v-mat').value = vs.mat;
    el('v-imp').hidden = vs.id !== 'import';
    if (vs.id === 'import') {
      el('v-mode').value = vs.imp.mode;
      el('v-wrapctl').hidden = vs.imp.mode !== 'wrap'; el('v-frontctl').hidden = vs.imp.mode !== 'front';
      ['top', 'bot', 'cy', 'size'].forEach(function (k) { el('v-' + k).value = vs.imp[k]; el('vo-' + k).textContent = vs.imp[k] + '%'; });
    }
    var d = A.design(), zn = z ? z.name : '—';
    el('v-info').innerHTML = '<b>纹样</b>：' + esc(d.name) + '（单元取自 ' + A.SRC + '）<br><b>载体</b>：' + (current ? esc(current.name) : '—') +
      (vs.id === 'import' ? '（导入的模型）' : '（示意白模，不对应某一件具体文物）') + '<br><b>贴法</b>：' + zn +
      (z ? (z.kind === 'band' ? ' · 二方连续：每个环变成一条横带，单元绕器物一周排列' : ' · 中心式：同心环纹样原样贴在圆形区域') : '') +
      '<br>这是当代设计转译的示意，并非历史器物原貌。';
    if (vs.id !== 'import') {   // 记住这件纹样用了哪件器物（导入的模型不保存）
      var ap = d.apply || (d.apply = {}); ap.vessel = vs.id; ap.zone = z ? z.id : null; ap.mat = vs.mat; ap.centerFront = vs.centerFront;
    }
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function selectVessel(id) {
    vs.id = id; current = getVessel(id);
    vs.mat = (A.design().apply && A.design().apply.vessel === id && A.design().apply.mat) || current.mat;
    var ap = A.design().apply;
    vs.zone = ap && ap.vessel === id && ap.zone ? ap.zone : current.zones[0].id;
    VV.tYaw = current.view.yaw; VV.tPitch = current.view.pitch; VV.tZoom = 1;
    if (!vs.P) { VV.yaw = VV.tYaw; VV.pitch = VV.tPitch; VV.zoom = 1; }
    resetFlash(); rebuildParticles(true);
  }
  function resetFlash() { if (vs.SEEN) { vs.SEEN.fill(0); vs.G.fill(0); } }

  el('v-zone').addEventListener('change', function () { vs.zone = el('v-zone').value; resetFlash(); rebuildParticles(true); });
  el('v-center').addEventListener('change', function () { vs.centerFront = el('v-center').checked; rebuildParticles(true); });
  el('v-mat').addEventListener('change', function () { vs.mat = el('v-mat').value; vs.bodyCol = null; el('v-bcol').value = rgbHex(MATS[vs.mat].col); refreshPanel(); A.kick(); });
  // 粒子密度（松手后重新撒点）、粒子大小、纹样颜色、器物颜色
  el('v-den').addEventListener('input', function () { el('vo-den').textContent = '×' + el('v-den').value; });
  el('v-den').addEventListener('change', function () {
    vs.den = parseInt(el('v-den').value, 10); el('vo-den').textContent = '×' + vs.den;
    if (vs.den >= 7 && A.toast) A.toast('密度很高，电脑较慢时画面可能会卡');
    if (current) rebuildParticles(false);
  });
  el('v-psz').addEventListener('input', function () { vs.psz = parseInt(el('v-psz').value, 10) / 100; el('vo-psz').textContent = el('v-psz').value + '%'; A.kick(); });
  el('v-pcol').addEventListener('input', function () {
    var c = hexRgb(el('v-pcol').value); colG = patShades(c);
    if (A.setTileColors) A.setTileColors(colG.map(rgbHex));   // 左上的纹样同步换色
    A.kick();
  });
  el('v-bcol').addEventListener('input', function () { vs.bodyCol = hexRgb(el('v-bcol').value); A.kick(); });
  el('v-colreset').addEventListener('click', function () {
    colG = COL_G; vs.bodyCol = null; el('v-pcol').value = rgbHex(COL_G[1]); el('v-bcol').value = rgbHex(MATS[vs.mat].col);
    if (A.setTileColors) A.setTileColors(null); A.kick();
  });
  el('v-body').addEventListener('input', function () { BODY_BRIGHT = parseInt(el('v-body').value, 10) / 100; el('vo-body').textContent = el('v-body').value + '%'; A.kick(); });
  el('v-reveal').addEventListener('click', function () {
    vs.flash = !vs.flash; resetFlash();
    el('v-reveal').textContent = vs.flash ? '全部显示（不用手电筒）' : '回到手电筒探索';
    A.kick();
  });
  el('v-front').addEventListener('click', function () { if (!current) return; VV.tYaw = current.view.yaw; VV.tPitch = current.view.pitch; VV.tZoom = 1; ex.pinch = null; A.kick(); });
  el('v-back').addEventListener('click', function () { close(); A.backToEditor(); });
  // 截图：把左边的纹样、右边的器物、金色线描贴图拼成一张（方便直接放进论文）
  el('v-shot').addEventListener('click', function () {
    draw(performance.now()); drawMini();
    var T = A.tileCanvas, h = Math.max(T.height, cv.height), mw = Math.round(cv.width), mh = Math.round(mcv.height * mw / mcv.width);
    var out = document.createElement('canvas'); out.width = T.width + mw + 30; out.height = Math.max(h, cv.height + mh + 10) + 20;
    var o = out.getContext('2d'); o.fillStyle = '#0b0908'; o.fillRect(0, 0, out.width, out.height);
    o.drawImage(T, 10, 10); o.drawImage(cv, T.width + 20, 10); o.drawImage(mcv, T.width + 20, cv.height + 20, mw, mh);
    out.toBlob(function (b) { A.download(b, A.design().name + '_' + (current ? current.name : '') + '.png'); });
  });
  el('v-glb').addEventListener('click', exportGLB);
  el('v-import').addEventListener('click', function () { el('f-model').click(); });
  el('f-model').addEventListener('change', function () { var f = el('f-model').files[0]; el('f-model').value = ''; if (f) importFile(f); });
  el('v-mode').addEventListener('change', function () { vs.imp.mode = el('v-mode').value; applyImportZones(); rebuildParticles(true); });
  ['top', 'bot', 'cy', 'size'].forEach(function (k) {
    el('v-' + k).addEventListener('input', function () {
      vs.imp[k] = parseInt(el('v-' + k).value, 10);
      if (vs.imp.bot <= vs.imp.top + 5) { if (k === 'top') vs.imp.bot = Math.min(100, vs.imp.top + 5); else vs.imp.top = Math.max(0, vs.imp.bot - 5); }
      applyImportZones(); rebuildParticles(false);
    });
  });

  // ---------- 7. 鼠标：拖动 = 转动；滚轮 = 缩放；手电筒模式下鼠标移动 = 光 ----------
  function rel(e) { var r = cv.getBoundingClientRect(), s = r.width * 0.455; return [(e.clientX - r.left - r.width / 2) / s, (e.clientY - r.top - r.height / 2) / s]; }
  cv.addEventListener('pointerdown', function (e) {
    if (!vs.on || (e.button !== 0 && e.button !== 2)) return;
    vs.drag = { x: e.clientX, y: e.clientY, by: VV.tYaw, bp: VV.tPitch }; try { cv.setPointerCapture(e.pointerId); } catch (er) {}
    A.kick();
  });
  cv.addEventListener('pointermove', function (e) {
    if (!vs.on) return;
    if (vs.drag) {
      VV.tYaw = vs.drag.by - (e.clientX - vs.drag.x) * 0.008;
      VV.tPitch = vs.drag.bp + (e.clientY - vs.drag.y) * 0.006; A.kick();   // 可以任意角度翻转
    }
    if (vs.flash) { var p = rel(e); vs.mx = p[0]; vs.my = p[1]; vs.mIn = true; A.kick(); }
  });
  function endDrag() { vs.drag = null; }
  cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('pointerleave', function () { vs.mIn = false; });
  cv.addEventListener('contextmenu', function (e) { if (vs.on) e.preventDefault(); });
  cv.addEventListener('wheel', function (e) {
    if (!vs.on) return; e.preventDefault();
    var dy = e.deltaY || e.deltaX;
    if (false) vs.mr = Math.max(0.08, Math.min(0.8, vs.mr * Math.exp(-dy * 0.0012)));
    else VV.tZoom = Math.max(0.45, Math.min(1.8, VV.tZoom * Math.exp(-dy * 0.0012)));
    A.kick();
  }, { passive: false });

  // ---------- 8. 导出 .glb（点云：器物 + 纹样，带颜色） ----------
  function exportGLB() {
    if (!vs.P) return;
    var NT = vs.NB + vs.NP, pos = new Float32Array(NT * 3), col = new Float32Array(NT * 3), mc = bodyCol();
    var mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (var i = 0; i < NT; i++) {
      // 换成 glTF 的坐标：y 向上、正面朝 +z；单位：米（器物约 20 厘米高）
      var x = vs.P[i * 3] * 0.1, y = -vs.P[i * 3 + 1] * 0.1, z = -vs.P[i * 3 + 2] * 0.1;
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      mn = [Math.min(mn[0], x), Math.min(mn[1], y), Math.min(mn[2], z)]; mx = [Math.max(mx[0], x), Math.max(mx[1], y), Math.max(mx[2], z)];
      var cc = i < vs.NB ? [mc[0] * 0.55, mc[1] * 0.55, mc[2] * 0.55] : colG[(i - vs.NB) % 3];
      col[i * 3] = Math.pow(cc[0] / 255, 2.2); col[i * 3 + 1] = Math.pow(cc[1] / 255, 2.2); col[i * 3 + 2] = Math.pow(cc[2] / 255, 2.2);
    }
    var binLen = NT * 24;
    var json = {
      asset: { version: '2.0', generator: '卷云纹 · 提取与赋予' },
      scene: 0, scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, name: A.design().name + ' · ' + current.name }],
      meshes: [{ name: 'pattern_points', primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, mode: 0 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: NT, type: 'VEC3', min: mn, max: mx },
        { bufferView: 1, componentType: 5126, count: NT, type: 'VEC3' }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: NT * 12 }, { buffer: 0, byteOffset: NT * 12, byteLength: NT * 12 }],
      buffers: [{ byteLength: binLen }],
      extras: { pattern: A.design().name, vessel: current.name, zone: currentZone() ? currentZone().name : '', source: A.SRC, note: '点云：每个点是一个粒子；器物为示意白模' }
    };
    var js = new TextEncoder().encode(JSON.stringify(json)), jpad = (4 - js.length % 4) % 4, bpad = (4 - binLen % 4) % 4;
    var total = 12 + 8 + js.length + jpad + 8 + binLen + bpad, buf = new ArrayBuffer(total), dv = new DataView(buf), u8 = new Uint8Array(buf);
    dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, js.length + jpad, true); dv.setUint32(16, 0x4E4F534A, true); u8.set(js, 20);
    for (i = 0; i < jpad; i++) u8[20 + js.length + i] = 0x20;
    var o = 20 + js.length + jpad;
    dv.setUint32(o, binLen + bpad, true); dv.setUint32(o + 4, 0x004E4942, true);
    u8.set(new Uint8Array(pos.buffer), o + 8); u8.set(new Uint8Array(col.buffer), o + 8 + NT * 12);
    A.download(new Blob([buf], { type: 'model/gltf-binary' }), A.design().name + '_' + current.name + '.glb');
    A.toast('已导出 .glb（点云，' + NT + ' 个点）');
  }

  // ---------- 9. 导入模型（GLB / GLTF / OBJ） ----------
  function importFile(f) {
    var name = f.name.toLowerCase();
    if (/\.fbx$/.test(name)) { A.toast('暂不支持 FBX：请在 Blender 里“导出 → glTF 2.0 (.glb)”后再导入'); return; }
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var tri;
        if (/\.obj$/.test(name)) tri = parseOBJ(new TextDecoder().decode(rd.result));
        else if (/\.glb$/.test(name)) tri = parseGLB(rd.result);
        else if (/\.gltf$/.test(name)) tri = parseGLTF(JSON.parse(new TextDecoder().decode(rd.result)), null);
        else throw new Error('只支持 .glb / .gltf / .obj');
        if (!tri.length) throw new Error('模型里没有找到三角面');
        buildImported(tri, f.name.replace(/\.[^.]+$/, ''));
        selectVessel('import'); A.toast('已导入模型：' + vs.imported.name);
      } catch (e) { console.error(e); A.toast('导入失败：' + (e.message || e)); }
    };
    rd.readAsArrayBuffer(f);
  }
  function parseOBJ(txt) {
    var v = [], tri = [];
    txt.split(/\r?\n/).forEach(function (ln) {
      var t = ln.trim().split(/\s+/);
      if (t[0] === 'v') v.push([+t[1], +t[2], +t[3]]);
      else if (t[0] === 'f') {
        var ids = t.slice(1).map(function (s) { var k = parseInt(s.split('/')[0], 10); return k < 0 ? v.length + k : k - 1; });
        for (var i = 1; i < ids.length - 1; i++) if (v[ids[0]] && v[ids[i]] && v[ids[i + 1]]) tri.push(v[ids[0]], v[ids[i]], v[ids[i + 1]]);
      }
    });
    return tri;
  }
  function parseGLB(ab) {
    var dv = new DataView(ab);
    if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('不是有效的 .glb 文件');
    var off = 12, json = null, bin = null;
    while (off < ab.byteLength) {
      var len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
      if (type === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, off + 8, len)));
      else if (type === 0x004E4942) bin = new Uint8Array(ab, off + 8, len);
      off += 8 + len;
    }
    return parseGLTF(json, bin);
  }
  function m4mul(a, b) { var o = new Array(16); for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) { var s = 0; for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
  function trs(n) {
    if (n.matrix) return n.matrix.slice();
    var t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], x = q[0], y = q[1], z = q[2], w = q[3];
    var r = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
             2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1];
    for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) r[i * 4 + j] *= s[i];
    r[12] = t[0]; r[13] = t[1]; r[14] = t[2]; return r;
  }
  function parseGLTF(gl, bin) {
    if (!gl) throw new Error('文件里没有 glTF 数据');
    var used = (gl.extensionsUsed || []).concat(gl.extensionsRequired || []);
    if (used.some(function (e) { return /draco|meshopt/i.test(e); })) throw new Error('模型使用了压缩（Draco / meshopt），请导出时关闭压缩');
    var buffers = (gl.buffers || []).map(function (b, i) {
      if (!b.uri) { if (i === 0 && bin) return bin; throw new Error('缺少二进制数据'); }
      var m = /^data:.*?;base64,(.*)$/.exec(b.uri);
      if (!m) throw new Error('.gltf 引用了外部 .bin 文件，请改用 .glb（一个文件）');
      var s = atob(m[1]), u = new Uint8Array(s.length); for (var k = 0; k < s.length; k++) u[k] = s.charCodeAt(k); return u;
    });
    function acc(idx) {
      var a = gl.accessors[idx], bv = gl.bufferViews[a.bufferView], buf = buffers[bv.buffer];
      var nc = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], ct = a.componentType, sz = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[ct];
      var stride = bv.byteStride || nc * sz, base = (bv.byteOffset || 0) + (a.byteOffset || 0), dv = new DataView(buf.buffer, buf.byteOffset + base), out = new Float64Array(a.count * nc);
      for (var i = 0; i < a.count; i++) for (var c = 0; c < nc; c++) {
        var o = i * stride + c * sz;
        out[i * nc + c] = ct === 5126 ? dv.getFloat32(o, true) : ct === 5125 ? dv.getUint32(o, true) : ct === 5123 ? dv.getUint16(o, true) : ct === 5121 ? dv.getUint8(o) : ct === 5122 ? dv.getInt16(o, true) : dv.getInt8(o);
      }
      return out;
    }
    var tri = [], I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    function visit(ni, parent) {
      var n = gl.nodes[ni], M = m4mul(parent, trs(n));
      if (n.mesh !== undefined) gl.meshes[n.mesh].primitives.forEach(function (pr) {
        if (pr.mode !== undefined && pr.mode !== 4) return;
        var P = acc(pr.attributes.POSITION), idx = pr.indices !== undefined ? acc(pr.indices) : null, cnt = idx ? idx.length : P.length / 3;
        function V(k) { var x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2]; return [M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]]; }
        for (var t = 0; t + 2 < cnt; t += 3) tri.push(V(idx ? idx[t] : t), V(idx ? idx[t + 1] : t + 1), V(idx ? idx[t + 2] : t + 2));
      });
      (n.children || []).forEach(function (ch) { visit(ch, M); });
    }
    var sc = gl.scenes ? gl.scenes[gl.scene || 0] : { nodes: gl.nodes.map(function (_, i) { return i; }) };
    sc.nodes.forEach(function (ni) { visit(ni, I); });
    return tri;
  }

  // 导入的模型 → 表面粒子 + 两张“表面地图”（绕一圈的半径、从正面看的深度），用来贴纹样
  function buildImported(tri, name) {
    // 模型文件一般 y 向上、正面朝 +z；换成本页的坐标（y 向下、正面朝 -z）
    var T = tri.map(function (p) { return [p[0], -p[1], -p[2]]; });
    var mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    T.forEach(function (p) { for (var k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); } });
    var c = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2], half = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2 || 1, sc = 1 / half;
    T = T.map(function (p) { return [(p[0] - c[0]) * sc, (p[1] - c[1]) * sc, (p[2] - c[2]) * sc]; });
    var areas = [], tot = 0, i;
    for (i = 0; i < T.length; i += 3) {
      var a = T[i], b = T[i + 1], d = T[i + 2], e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      var cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], ar = Math.hypot(cr[0], cr[1], cr[2]) / 2;
      tot += ar; areas.push(tot);
    }
    if (tot <= 0) throw new Error('模型的面积为 0');
    function sample(n) {
      var out = [];
      for (var k = 0; k < n; k++) {
        var u = Math.random() * tot, lo = 0, hi = areas.length - 1;
        while (lo < hi) { var m = (lo + hi) >> 1; if (areas[m] < u) lo = m + 1; else hi = m; }
        var a2 = T[lo * 3], b2 = T[lo * 3 + 1], d2 = T[lo * 3 + 2], r1 = Math.random(), r2 = Math.random();
        if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
        var p = [a2[0] + (b2[0] - a2[0]) * r1 + (d2[0] - a2[0]) * r2, a2[1] + (b2[1] - a2[1]) * r1 + (d2[1] - a2[1]) * r2, a2[2] + (b2[2] - a2[2]) * r1 + (d2[2] - a2[2]) * r2];
        var e1b = [b2[0] - a2[0], b2[1] - a2[1], b2[2] - a2[2]], e2b = [d2[0] - a2[0], d2[1] - a2[1], d2[2] - a2[2]];
        var n2 = norm3([e1b[1] * e2b[2] - e1b[2] * e2b[1], e1b[2] * e2b[0] - e1b[0] * e2b[2], e1b[0] * e2b[1] - e1b[1] * e2b[0]]);
        if (n2[0] * p[0] + n2[2] * p[2] + n2[1] * p[1] * 0.3 < 0) n2 = [-n2[0], -n2[1], -n2[2]];   // 法线尽量朝外
        out.push([p, n2]);
      }
      return out;
    }
    var C = new Cloud(); sample(10000).forEach(function (s) { C.add(s[0], s[1]); });
    // 表面地图
    var map = sample(40000), NY = 90, NPH = 128, NX = 96;
    var y0 = -1, y1 = 1;
    map.forEach(function (s) { y0 = Math.min(y0, s[0][1]); y1 = Math.max(y1, s[0][1]); });
    var rad = new Float32Array(NY * NPH), front = new Float32Array(NX * NY).fill(1e9);
    map.forEach(function (s) {
      var p = s[0], yi = Math.min(NY - 1, Math.max(0, Math.floor((p[1] - y0) / (y1 - y0) * NY)));
      var ph = Math.atan2(p[2], p[0]), pi = Math.floor(((ph + Math.PI) / TAU) * NPH) % NPH, r = Math.hypot(p[0], p[2]);
      if (r > rad[yi * NPH + pi]) rad[yi * NPH + pi] = r;
      var xi = Math.min(NX - 1, Math.max(0, Math.floor((p[0] + 1) / 2 * NX))), yj = Math.min(NY - 1, Math.max(0, Math.floor((p[1] - y0) / (y1 - y0) * NY)));
      if (p[2] < front[yj * NX + xi]) front[yj * NX + xi] = p[2];
    });
    for (var pass = 0; pass < 6; pass++) for (var yy = 0; yy < NY; yy++) for (var pp = 0; pp < NPH; pp++) {   // 补空洞
      var k2 = yy * NPH + pp; if (rad[k2] > 0) continue;
      var sum = 0, n3 = 0;
      [[0, 1], [0, -1], [1, 0], [-1, 0]].forEach(function (dd) { var y2 = yy + dd[0], p2 = (pp + dd[1] + NPH) % NPH; if (y2 >= 0 && y2 < NY && rad[y2 * NPH + p2] > 0) { sum += rad[y2 * NPH + p2]; n3++; } });
      if (n3) rad[k2] = sum / n3;
    }
    function R(y, ph) { var yi2 = Math.min(NY - 1, Math.max(0, Math.floor((y - y0) / (y1 - y0) * NY))), pi2 = Math.floor(((ph % TAU + TAU + Math.PI) % TAU) / TAU * NPH) % NPH; return rad[yi2 * NPH + pi2]; }
    function Rmean(y) { var s2 = 0; for (var q = 0; q < NPH; q += 4) s2 += R(y, q / NPH * TAU - Math.PI); return s2 / (NPH / 4); }
    function Fz(x, y) { var xi2 = Math.floor((x + 1) / 2 * NX), yi2 = Math.floor((y - y0) / (y1 - y0) * NY); if (xi2 < 0 || xi2 >= NX || yi2 < 0 || yi2 >= NY) return null; var z = front[yi2 * NX + xi2]; return z > 1e8 ? null : z; }
    vs.imported = { name: name.slice(0, 16) || '导入的模型', cloud: C, view: { yaw: 0.35, pitch: 0.2 }, mat: 'white', zones: [], y0: y0, y1: y1, R: R, Rmean: Rmean, Fz: Fz };
    normalizeCloud(vs.imported);
    applyImportZones();
  }
  function applyImportZones() {
    var V = vs.imported; if (!V) return;
    var H = V.y1 - V.y0, I = vs.imp;
    if (I.mode === 'wrap') {
      var yT = V.y0 + H * I.top / 100, yB = V.y0 + H * I.bot / 100;
      V.zones = [{ id: 'wrap', name: '环绕贴', kind: 'band', band: {
        yTop: yT, yBot: yB, circ: function (y) { return TAU * Math.max(0.05, V.Rmean(y)); },
        place: function (s, y, yc) { var circ = TAU * Math.max(0.05, V.Rmean(yc)), ph = s / circ * TAU - Math.PI / 2, r = V.R(y, ph); return { p: [r * Math.cos(ph), y, r * Math.sin(ph)], n: [Math.cos(ph), 0, Math.sin(ph)] }; } } }];
    } else {
      var cy = V.y0 + H * I.cy / 100, Rr = H * I.size / 200;
      V.zones = [{ id: 'front', name: '正面贴', kind: 'disc', discs: [{ c: [0, cy, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, -1], R: Rr,
        surf: function (p) {   // 只贴在正面比较平的地方；靠近轮廓边缘（侧面）的点跳过，避免拉成散点
          var z = V.Fz(p[0], p[1]), zl = V.Fz(p[0] - 0.04, p[1]), zr = V.Fz(p[0] + 0.04, p[1]);
          if (z === null || zl === null || zr === null || Math.abs(zl - z) > 0.05 || Math.abs(zr - z) > 0.05) return null;
          return [p[0], p[1], z]; } }] }];
    }
    if (vs.id === 'import') vs.zone = V.zones[0].id;
  }

  // ---------- 10. 打开 / 关闭 ----------
  function open() {
    vs.on = true; vs.flash = true; vs.grid = new Float32Array(GRID_N * GRID_N); resize();
    var ap = A.design().apply || {};
    vs.centerFront = ap.centerFront !== undefined ? !!ap.centerFront : true;
    var id = ap.vessel && (PRESETS[ap.vessel] || (ap.vessel === 'import' && vs.imported)) ? ap.vessel : (vs.id && (PRESETS[vs.id] || vs.imported) ? vs.id : 'wadang');
    selectVessel(id);
  }
  function close() { vs.on = false; vs.drag = null; vs.mIn = false; }

  // 左边纹样的同步照亮：手电筒模式下返回网格；全部显示时返回 null（左边也全部显示）
  function grid() { return vs.flash ? vs.grid : null; }
  return { open: open, close: close, frame: frame, resize: resize, view: VV, drawMini: drawMini, grid: grid, GRID_N: GRID_N, isOn: function () { return vs.on; }, flashOn: function () { return vs.on && vs.flash; },
           _vs: vs, _select: selectVessel, _buildImported: buildImported, _parseGLB: parseGLB, _parseOBJ: parseOBJ };
};
