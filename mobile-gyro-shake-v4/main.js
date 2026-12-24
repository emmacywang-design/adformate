/* M&M's 搖一搖 — Gyro Rich Media（聖誕版 v4）
 * 流程：Cut 1 mm 掉進窗口 → 點擊 → 陀螺儀授權 → Cut 2「搖三下」提示
 *      → 開始搖，提示消失 → 搖滿 3 下（mm 在窗口內晃動）→ Cut 3 影片
 * 沒有動作感測器（桌機預覽、拒絕授權）時，點一下畫面算搖一下。
 */
(() => {
  'use strict';

  // ── 可調參數 ────────────────────────────────
  const CFG = {
    shakesToCut3: 3,
    shakeThreshold: 14,     // m/s²（去除重力後的加速度）
    shakeCooldown: 550,     // ms，兩次搖動最短間隔
    gravity: 2600,          // px/s²（設計稿座標）
    radius: 46,             // mm 碰撞半徑
    restitution: 0.35,
    dropDuration: 720,
    dropStagger: 55,
    cut3Delay: 900,         // 第三下後延遲多久切 Cut 3
  };

  const stage = document.getElementById('stage');
  const cta = document.getElementById('cta');
  const prompt = document.getElementById('shakePrompt');
  const video = document.getElementById('cut3Video');
  const closeBtn = document.getElementById('closeBtn');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── 等比縮放 640×1360 到視窗 ─────────────────
  function fit() {
    const s = Math.min(innerWidth / 640, innerHeight / 1360);
    stage.style.setProperty('--scale', s);
  }
  fit();
  addEventListener('resize', fit);

  // ── 窗口（凸多邊形，順時針；取自 bg_cream 挖洞路徑） ──
  const HOLE = [
    [96, 466], [544, 464], [520, 851], [124, 859],
  ];
  const EDGES = HOLE.map((p, i) => {
    const q = HOLE[(i + 1) % HOLE.length];
    const dx = q[0] - p[0], dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    // 順時針（螢幕座標 y 向下）→ 內法向量為 (-dy, dx)
    return { px: p[0], py: p[1], nx: -dy / len, ny: dx / len };
  });

  // ── mm 物件 ─────────────────────────────────
  const R = CFG.radius;
  const balls = [...document.querySelectorAll('.mm')].map((el) => {
    const tx = +el.dataset.x + 50, ty = +el.dataset.y + 50; // 中心點
    return { el, tx, ty, x: tx, y: ty - 600, vx: 0, vy: 0, a: (Math.random() - 0.5) * 40, va: 0 };
  });

  function render() {
    for (const b of balls) {
      b.el.style.transform = `translate3d(${b.x - 50}px, ${b.y - 50}px, 0) rotate(${b.a}deg)`;
    }
  }

  // ── 1. 開場：mm 掉下來（落到設計稿位置） ─────────
  const easeOutBounce = (t) => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  };

  function intro() {
    // 底下的先落地
    const order = [...balls].sort((p, q) => q.ty - p.ty);
    order.forEach((b, i) => {
      b.delay = i * CFG.dropStagger;
      b.startY = b.ty - 520 - Math.random() * 120;
      b.startA = (Math.random() - 0.5) * 120;
      b.endA = (Math.random() - 0.5) * 16;
    });
    const total = CFG.dropDuration + CFG.dropStagger * (balls.length - 1);

    if (reduceMotion) {
      balls.forEach((b) => { b.y = b.ty; b.a = b.endA; });
      render();
      return afterIntro();
    }

    const t0 = performance.now();
    const tick = (now) => {
      const t = now - t0;
      for (const b of balls) {
        const p = Math.min(Math.max((t - b.delay) / CFG.dropDuration, 0), 1);
        const e = easeOutBounce(p);
        b.y = b.startY + (b.ty - b.startY) * e;
        b.a = b.startA + (b.endA - b.startA) * Math.min(p * 1.4, 1);
      }
      render();
      if (t < total) requestAnimationFrame(tick);
      else afterIntro();
    };
    requestAnimationFrame(tick);
  }

  function afterIntro() {
    for (const b of balls) { b.x = b.tx; b.y = b.ty; b.a = b.endA; }
    cta.classList.add('is-in');
    setTimeout(() => cta.classList.add('is-live'), 380);
    state.ready = true;
    startPhysics();
  }

  // ── 2. 物理：mm 在窗口內晃動 ───────────────────
  const state = {
    ready: false,
    shakes: 0,
    done: false,
    lastShake: 0,
    tiltX: 0,           // -1..1，左右傾斜
    ext: { x: 0, y: 0 }, // 手機加速度造成的慣性（px/s²）
    motionSeen: false,
  };

  function step(dt) {
    const gx = CFG.gravity * state.tiltX * 0.75 + state.ext.x;
    const gy = CFG.gravity + state.ext.y;
    const e = CFG.restitution;

    for (const b of balls) {
      b.vx += gx * dt;
      b.vy += gy * dt;
      b.vx *= 0.998; b.vy *= 0.998;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }

    for (let it = 0; it < 4; it++) {
      // mm 之間
      for (let i = 0; i < balls.length; i++) {
        const A = balls[i];
        for (let j = i + 1; j < balls.length; j++) {
          const B = balls[j];
          let dx = B.x - A.x, dy = B.y - A.y;
          let d = Math.hypot(dx, dy);
          const min = R * 2;
          if (d >= min) continue;
          if (d < 0.001) { dx = 0.01; dy = 0; d = 0.01; }
          const nx = dx / d, ny = dy / d;
          const push = (min - d) / 2;
          A.x -= nx * push; A.y -= ny * push;
          B.x += nx * push; B.y += ny * push;
          const vn = (B.vx - A.vx) * nx + (B.vy - A.vy) * ny;
          if (vn < 0) {
            const jImp = (-(1 + e) * vn) / 2;
            A.vx -= jImp * nx; A.vy -= jImp * ny;
            B.vx += jImp * nx; B.vy += jImp * ny;
          }
        }
      }
      // 窗口邊界
      for (const b of balls) {
        for (const E of EDGES) {
          const dist = (b.x - E.px) * E.nx + (b.y - E.py) * E.ny;
          if (dist >= R) continue;
          b.x += (R - dist) * E.nx;
          b.y += (R - dist) * E.ny;
          const vn = b.vx * E.nx + b.vy * E.ny;
          if (vn < 0) {
            b.vx -= (1 + e) * vn * E.nx;
            b.vy -= (1 + e) * vn * E.ny;
            // 摩擦 → 滾動
            const tx = -E.ny, ty = E.nx;
            const vt = b.vx * tx + b.vy * ty;
            b.vx -= vt * 0.04 * tx; b.vy -= vt * 0.04 * ty;
          }
        }
      }
    }

    for (const b of balls) {
      b.a += (b.vx * dt / R) * (180 / Math.PI) * 0.9;
    }

    // 外力衰減
    state.ext.x *= 0.86; state.ext.y *= 0.86;
  }

  let physicsOn = false;
  function startPhysics() {
    if (physicsOn) return;
    physicsOn = true;
    let last = performance.now();
    const loop = (now) => {
      if (!physicsOn) return;
      const frame = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      const sub = 4;
      for (let i = 0; i < sub; i++) step(frame / sub);
      render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // ── 3. 搖動 ─────────────────────────────────
  function kick(dirX = 0) {
    for (const b of balls) {
      b.vx += dirX * 700 + (Math.random() - 0.5) * 1100;
      b.vy -= 700 + Math.random() * 900;
      b.va = (Math.random() - 0.5) * 600;
    }
  }

  function onShake(dirX) {
    if (!state.ready || state.done || state.phase !== 'shake') return;
    const now = performance.now();
    if (now - state.lastShake < CFG.shakeCooldown) return;
    state.lastShake = now;
    state.shakes++;

    kick(dirX);
    if (navigator.vibrate) navigator.vibrate(30);

    // 第一下搖動：提示與黑遮罩淡出，讓使用者看到 mm 晃動
    if (state.shakes === 1) {
      stage.classList.add('is-shaking');
      prompt.setAttribute('aria-hidden', 'true');
    }

    if (state.shakes >= CFG.shakesToCut3) {
      state.done = true;
      // 最後一下更大力
      setTimeout(() => kick(dirX), 120);
      setTimeout(goCut3, CFG.cut3Delay);
    }
  }

  function goCut3() {
    stage.classList.add('is-cut3');
    document.getElementById('cut3').setAttribute('aria-hidden', 'false');
    cta.classList.remove('is-live');
    try { video.currentTime = 0; } catch (_) { /* noop */ }
    const p = video.play();
    if (p && p.catch) p.catch(() => {});
    setTimeout(() => { physicsOn = false; }, 700);
  }

  // ── 陀螺儀 / 加速度 ─────────────────────────
  let prevG = null;
  function onMotion(ev) {
    const a = ev.acceleration;
    const g = ev.accelerationIncludingGravity;
    let ax = 0, ay = 0, mag = 0;

    if (a && a.x != null) {
      ax = a.x; ay = a.y;
      mag = Math.hypot(a.x, a.y, a.z || 0);
    } else if (g && g.x != null) {
      // 沒有 linear acceleration 時，用前後兩次的差值估算
      if (prevG) {
        ax = g.x - prevG.x; ay = g.y - prevG.y;
        mag = Math.hypot(ax, ay, (g.z || 0) - prevG.z) * 1.6;
      }
      prevG = { x: g.x, y: g.y, z: g.z || 0 };
    } else {
      return;
    }
    state.motionSeen = true;

    if (!state.ready || state.done) return;

    // 慣性：手機往右甩，mm 相對往左
    state.ext.x += -ax * 90;
    state.ext.y += ay * 90;

    if (mag > CFG.shakeThreshold) onShake(-Math.sign(ax));
  }

  function onOrientation(ev) {
    if (ev.gamma == null) return;
    // gamma：左右傾斜 -90..90
    const angle = screen.orientation && typeof screen.orientation.angle === 'number'
      ? screen.orientation.angle : (window.orientation || 0);
    let tilt = ev.gamma;
    if (angle === 90) tilt = -ev.beta;
    else if (angle === -90 || angle === 270) tilt = ev.beta;
    state.tiltX = Math.max(-1, Math.min(1, Math.sin((tilt * Math.PI) / 180)));
  }

  function listenSensors() {
    addEventListener('devicemotion', onMotion);
    addEventListener('deviceorientation', onOrientation);
  }

  // iOS 13+ 需要使用者手勢才能要求權限
  const needsPermission =
    typeof DeviceMotionEvent !== 'undefined' &&
    typeof DeviceMotionEvent.requestPermission === 'function';
  let permissionAsked = false;

  async function requestPermission() {
    permissionAsked = true;
    try {
      const res = await DeviceMotionEvent.requestPermission();
      if (typeof DeviceOrientationEvent !== 'undefined' &&
          typeof DeviceOrientationEvent.requestPermission === 'function') {
        DeviceOrientationEvent.requestPermission().catch(() => {});
      }
      if (res === 'granted') listenSensors();
    } catch (_) { /* 拒絕 → 用點擊代替 */ }
  }

  if (!needsPermission) listenSensors();

  // ── 流程：tap（只有「點擊看更多」按鈕）→ 授權 → shake（提示搖手機） ──
  state.phase = 'tap';
  function goShakePhase() {
    if (state.phase === 'shake') return;
    state.phase = 'shake';
    state.lastShake = performance.now(); // 切換當下的點擊不要被算成一搖
    cta.classList.remove('phase-tap');
    cta.classList.add('phase-shake');
    stage.classList.add('is-shake');
    prompt.setAttribute('aria-hidden', 'false');
  }

  stage.addEventListener('pointerup', async (ev) => {
    if (ev.target.closest('#closeBtn')) return;
    if (!state.ready) return;
    if (state.phase === 'tap') {
      // iOS：點擊當下跳出陀螺儀授權；按完（允許或拒絕）再提示搖手機
      if (needsPermission && !permissionAsked) await requestPermission();
      goShakePhase();
      return;
    }
    // 搖手機階段：沒有感測器（桌機、拒絕授權）時，點一下算搖一下
    if (!state.motionSeen) onShake((Math.random() - 0.5) * 2);
  });

  // 桌機預覽：空白鍵 = 搖一下
  addEventListener('keydown', (ev) => {
    if (ev.code !== 'Space') return;
    ev.preventDefault();
    if (state.phase === 'tap') goShakePhase();
    else onShake((Math.random() - 0.5) * 2);
  });

  closeBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    physicsOn = false;
    video.pause();
    stage.classList.add('is-closed');
  });

  // 預先載入 Cut 3 影片：iOS 會忽略 preload，所以在 Cut 1 期間用 fetch 整支下載，
  // 下載完換成本機 blob，切到 Cut 3 時就能立刻播放。
  // 若還沒下載完就切卡，維持原本的網址邊下載邊播。
  function preloadVideo() {
    if (!window.fetch || !window.URL || !URL.createObjectURL) return;
    fetch(video.currentSrc || video.src)
      .then((res) => (res.ok ? res.blob() : Promise.reject(res.status)))
      .then((blob) => {
        if (stage.classList.contains('is-cut3')) return;
        video.src = URL.createObjectURL(blob);
        video.load();
        state.videoPreloaded = true;
      })
      .catch(() => {});
  }

  // 開始
  render();
  const begin = () => {
    requestAnimationFrame(() => setTimeout(intro, 250));
    preloadVideo(); // Cut 1 的圖片載完才開始下載影片，不跟首屏搶頻寬
  };
  if (document.readyState === 'complete') begin();
  else addEventListener('load', begin);

  // 方便除錯
  window.__mmAd = { state, shake: () => onShake(1), goCut3, goShakePhase };
})();
