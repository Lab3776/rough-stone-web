// ============================================================================
// Screen: Field Screen (Free-Movement Real-Time Overworld)
// Supports real mouse & touch tap-to-move, drag-to-pan, pause/speed controls.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { getProtagonistRankInfo, getFactionBaseCount, getSquadAliveCount } from '../core/state.js';
import { stepFieldSim, issueMoveOrder, findNearestBase, dist } from '../sim/fieldSim.js';
import { FieldRenderer } from '../render/fieldRenderer.js';

export function mountFieldScreen(root, app) {
  const { state } = app;
  const renderer = new FieldRenderer(app.atlas);

  root.innerHTML = `
    <section class="panel-screen" data-screen="field">
      <header class="top-bar">
        <div class="top-bar-group">
          <span class="stat-chip" id="hud-day">第 <strong>${state.day}</strong> 日</span>
          <span class="stat-chip" id="hud-bases">拠点 <strong>-</strong></span>
          <span class="stat-chip" id="hud-rank">立場 <strong>-</strong></span>
          <span class="stat-chip" id="hud-gold">個人 <strong>-</strong> / 勢力 <strong>-</strong></span>
        </div>
        <div class="top-bar-group">
          <div class="top-bar-group" id="speed-controls" aria-label="速度切替">
            <button type="button" class="btn btn-sm btn-ghost" data-speed="0" id="btn-speed-0">一時停止</button>
            <button type="button" class="btn btn-sm btn-ghost" data-speed="1" id="btn-speed-1">1x</button>
            <button type="button" class="btn btn-sm btn-ghost" data-speed="2" id="btn-speed-2">2x</button>
            <button type="button" class="btn btn-sm btn-ghost" data-speed="4" id="btn-speed-4">4x</button>
          </div>
          <button type="button" class="btn btn-sm btn-secondary" id="btn-recenter">自軍へ</button>
          <button type="button" class="btn btn-sm btn-secondary" id="nav-formation">部隊編成</button>
          <button type="button" class="btn btn-sm btn-secondary" id="nav-domestic">内政</button>
          <button type="button" class="btn btn-sm btn-primary" id="nav-battle">模擬合戦</button>
          <button type="button" class="btn btn-sm btn-ghost" id="nav-save">セーブ</button>
          <button type="button" class="btn btn-sm btn-ghost" id="nav-title">タイトル</button>
        </div>
      </header>

      <div class="canvas-stage" id="field-stage">
        <canvas id="field-canvas" class="main-canvas"></canvas>

        <div class="field-hud-left">
          <div class="hud-box" id="hud-selected-squad"></div>
          <div class="hud-box order-box hidden" id="hud-lord-order"></div>
        </div>

        <div class="field-hud-bottom">
          <div class="log-box" id="field-log-box"></div>
        </div>
      </div>
    </section>
  `;

  const stage = root.querySelector('#field-stage');
  const canvas = root.querySelector('#field-canvas');
  const ctx = canvas.getContext('2d');

  let viewW = 800;
  let viewH = 500;

  const resize = () => {
    const rect = stage.getBoundingClientRect();
    viewW = Math.max(320, Math.floor(rect.width));
    viewH = Math.max(220, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);

  // Center camera on selected squad initially
  const initSq = state.squads[state.selectedSquadId] || Object.values(state.squads)[0];
  if (initSq) renderer.centerOn(initSq.x, initSq.y, viewW, viewH);

  // HUD refresh helper
  const updateHud = () => {
    const myFaction = state.factions[state.playerFactionId];
    const rank = getProtagonistRankInfo(state);
    const totalBases = Object.keys(state.bases).length;
    const azureB = getFactionBaseCount(state, 'azure');
    const crimsonB = getFactionBaseCount(state, 'crimson');
    const verdantB = getFactionBaseCount(state, 'verdant');

    root.querySelector('#hud-day').innerHTML = `第 <strong>${state.day}</strong> 日`;
    root.querySelector('#hud-bases').innerHTML =
      `<span style="color:#5bb4ff;">蒼${azureB}</span> / <span style="color:#ff6b7a;">紅${crimsonB}</span> / <span style="color:#65e89a;">翠${verdantB}</span> (全${totalBases})`;
    root.querySelector('#hud-rank').innerHTML = `${myFaction.short}・<strong>${rank.name}</strong>`;
    root.querySelector('#hud-gold').innerHTML = `個人 <strong>${state.protagonist.personalGold}G</strong> / 勢力 <strong>${myFaction.treasury}G</strong>`;

    // Speed buttons highlight
    root.querySelectorAll('#speed-controls button').forEach((btn) => {
      btn.classList.toggle('btn-active', Number(btn.dataset.speed) === state.timeScale);
    });

    // Selected squad card
    const sq = state.squads[state.selectedSquadId];
    const sqBox = root.querySelector('#hud-selected-squad');
    if (sq) {
      const alive = getSquadAliveCount(state, sq);
      const stationed = sq.stationedBaseId ? state.bases[sq.stationedBaseId] : null;
      sqBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong>${sq.name}</strong>
          <span class="badge">${alive.generals}将 / ${alive.soldiers}兵</span>
        </div>
        <div class="muted" style="margin-top:4px;">
          現在地: (${Math.round(sq.x)}, ${Math.round(sq.y)}) ${stationed ? `／ 滞在中: ${stationed.name}` : '／ 野外行軍中'}<br>
          タップ・クリックで自由移動／ドラッグで視点移動
        </div>
      `;
    }

    // Event log
    const logBox = root.querySelector('#field-log-box');
    logBox.innerHTML = state.eventLog
      .slice(0, 8)
      .map((item) => `<div class="log-item ${item.kind || ''}">[第${item.day}日] ${item.text}</div>`)
      .join('');
  };
  updateHud();

  // Speed controls
  root.querySelectorAll('#speed-controls button').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.sfx.click();
      state.timeScale = Number(btn.dataset.speed);
      updateHud();
    });
  });

  // Top nav
  root.querySelector('#btn-recenter').addEventListener('click', () => {
    app.sfx.click();
    const sq = state.squads[state.selectedSquadId];
    if (sq) renderer.centerOn(sq.x, sq.y, viewW, viewH);
  });
  root.querySelector('#nav-formation').addEventListener('click', () => {
    app.sfx.click();
    app.navigate('formation');
  });
  root.querySelector('#nav-domestic').addEventListener('click', () => {
    app.sfx.click();
    app.navigate('domestic');
  });
  root.querySelector('#nav-battle').addEventListener('click', () => {
    app.sfx.click();
    const enemySq = Object.values(state.squads).find((s) => s.factionId !== state.playerFactionId);
    state.activeBattle = {
      allySquadId: state.selectedSquadId,
      enemySquadId: enemySq ? enemySq.id : 'sq_crimson_1',
      isMock: true,
      fillFull55: true,
    };
    app.navigate('battle');
  });
  root.querySelector('#nav-save').addEventListener('click', () => {
    app.sfx.click();
    app.openSaveModal();
  });
  root.querySelector('#nav-title').addEventListener('click', () => {
    app.sfx.click();
    app.autoSave();
    app.navigate('title');
  });

  // Keyboard Space to pause/resume
  let lastNonZeroSpeed = state.timeScale || 1;
  const onKeyDown = (e) => {
    if (e.code === 'Space' && document.activeElement?.tagName !== 'TEXTAREA') {
      e.preventDefault();
      if (state.timeScale > 0) {
        lastNonZeroSpeed = state.timeScale;
        state.timeScale = 0;
      } else {
        state.timeScale = lastNonZeroSpeed || 1;
      }
      updateHud();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  // Unified Pointer Input (Mouse & Touch) for Tap-to-Move + Drag-to-Pan
  let activePointerId = null;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  let dragged = false;

  const handleCanvasTap = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const world = renderer.screenToWorld(sx, sy);

    // In King mode, tapping another allied squad selects it
    if (state.mode === 'king') {
      for (const sq of Object.values(state.squads)) {
        if (sq.factionId === state.playerFactionId && dist(world.x, world.y, sq.x, sq.y) <= 36) {
          if (sq.id !== state.selectedSquadId) {
            state.selectedSquadId = sq.id;
            app.sfx.click();
            app.toast(`${sq.name} を選択しました`);
            updateHud();
            return;
          }
        }
      }
    }

    const nearBase = findNearestBase(state, world.x, world.y, 44);
    const targetX = nearBase ? nearBase.x : world.x;
    const targetY = nearBase ? nearBase.y : world.y;
    issueMoveOrder(state, state.selectedSquadId, targetX, targetY, nearBase ? nearBase.id : null);
    renderer.triggerPing(targetX, targetY);
    app.sfx.click();
    updateHud();
  };

  const onPointerDown = (e) => {
    if (activePointerId !== null) return;
    activePointerId = e.pointerId;
    downX = lastX = e.clientX;
    downY = lastY = e.clientY;
    dragged = false;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events without capture support
    }
  };

  const onPointerMove = (e) => {
    if (e.pointerId !== activePointerId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 10) {
      dragged = true;
    }
    if (dragged) {
      renderer.panBy(dx, dy, viewW, viewH);
    }
    lastX = e.clientX;
    lastY = e.clientY;
  };

  const onPointerUp = (e) => {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;
    if (!dragged) {
      handleCanvasTap(e.clientX, e.clientY);
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', () => { activePointerId = null; });

  // Main Field Animation Loop
  let rafId = 0;
  let lastTs = performance.now();
  let hudAccum = 0;

  const tick = (now) => {
    const dt = Math.min(0.1, (now - lastTs) / 1000);
    lastTs = now;

    const events = stepFieldSim(state, dt, {
      onBaseCaptured: (_st, base, facId) => {
        const col = state.factions[facId]?.color || '#f6c453';
        renderer.triggerCaptureBurst(base.x, base.y, col);
        if (facId === state.playerFactionId) {
          app.sfx.capture();
          app.toast(`「${base.name}」を制圧しました！（収入 +${base.income}G・補充拠点増加）`);
        }
      },
    });
    renderer.render(ctx, viewW, viewH, state, dt);

    if (events.ending) {
      app.triggerEnding(events.ending);
      return;
    }

    if (events.battleTrigger) {
      state.activeBattle = events.battleTrigger;
      app.sfx.skill();
      app.toast('敵部隊と接触！合戦へ突入！');
      app.navigate('battle');
      return;
    }

    hudAccum += dt;
    if (events.dayChanged || hudAccum >= 0.25) {
      hudAccum = 0;
      updateHud();
    }

    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', resize);
    window.removeEventListener('keydown', onKeyDown);
  };
}
