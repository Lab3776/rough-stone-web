// ============================================================================
// Screen: Field Screen (Free-Movement Real-Time Overworld)
// Supports real mouse & touch tap-to-move, drag-to-pan, pause/speed controls.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { getProtagonistRankInfo, getSquadAliveCount } from '../core/state.js';
import { stepFieldSim, issueMoveOrder, findNearestBase, dist } from '../sim/fieldSim.js';
import {
  computeFieldVisionSnapshot,
  getFieldCameraAnchorSquad,
  getKnownFactionBaseSummary,
  isSquadVisibleOnField,
  updateFieldVisionMemory,
} from '../sim/visionSim.js';
import {
  getProtagonistSummary,
  respondToLordOrder,
  defectProtagonistToFaction,
  resolveProtagonistCapture,
} from '../sim/protagonistSim.js';
import { tryUseMedicineOnSelf, getDailyPersonalSalary } from '../sim/domesticSim.js';
import { applyManualStatAllocation, STAT_KEYS, STAT_META } from '../core/stats.js';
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
          ${state.mode === 'king' ? '<button type="button" class="btn btn-sm btn-secondary" id="btn-select-king">王様選択</button>' : ''}
          <button type="button" class="btn btn-sm btn-secondary" id="nav-formation">部隊編成</button>
          <button type="button" class="btn btn-sm btn-secondary" id="nav-domestic">内政</button>
          <button type="button" class="btn btn-sm btn-primary" id="nav-battle">模擬合戦</button>
          <button type="button" class="btn btn-sm btn-ghost" id="nav-help">ヒント</button>
          <button type="button" class="btn btn-sm btn-ghost" id="nav-sfx">${state.sfxMuted ? '音:OFF' : '音:ON'}</button>
          <button type="button" class="btn btn-sm btn-ghost" id="nav-save">セーブ</button>
          <button type="button" class="btn btn-sm btn-ghost" id="nav-title">タイトル</button>
        </div>
      </header>

      <div class="canvas-stage" id="field-stage">
        <canvas id="field-canvas" class="main-canvas"></canvas>

        <div class="field-hud-left">
          <div class="hud-box" id="hud-selected-squad"></div>
          <div class="hud-box order-box hidden" id="hud-lord-order"></div>
          <div class="hud-box order-box hidden" id="hud-capture-box"></div>
        </div>

        <div class="field-hud-bottom">
          <div class="log-box" id="field-log-box"></div>
          <div class="intel-box" id="field-intel-box" aria-label="家臣・密偵報告"></div>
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

  // Lock camera immediately onto the player character (Protagonist or King)
  updateFieldVisionMemory(state);
  renderer.lockCameraToAnchor(state, viewW, viewH);

  // HUD refresh helper (diffs HTML before writing so buttons never detach mid-tap!)
  const setHtmlIfChanged = (el, html) => {
    if (el.dataset.lastHtml !== html) {
      el.dataset.lastHtml = html;
      el.innerHTML = html;
    }
  };

  const updateHud = () => {
    const myFaction = state.factions[state.playerFactionId];
    const rank = getProtagonistRankInfo(state);
    const knownBases = getKnownFactionBaseSummary(state);

    root.querySelector('#hud-day').innerHTML = `第 <strong>${state.day}</strong> 日`;
    root.querySelector('#hud-bases').innerHTML =
      `把握 <span style="color:#5bb4ff;">蒼${knownBases.azure}</span> / <span style="color:#ff6b7a;">紅${knownBases.crimson}</span> / <span style="color:#65e89a;">翠${knownBases.verdant}</span> / <span style="color:#9eb0cf;">不明${knownBases.unknown}</span>`;
    root.querySelector('#hud-rank').innerHTML = `${myFaction.short}・<strong>${rank.name}</strong>`;
    const dailySalary = getDailyPersonalSalary(state);
    root.querySelector('#hud-gold').innerHTML =
      `個人 <strong>${state.protagonist.personalGold}G</strong><span style="color:#7ef3b0;font-size:10.5px;">(+${dailySalary}/日)</span> / 勢力 <strong>${myFaction.treasury}G</strong>`;

    // Speed buttons highlight
    root.querySelectorAll('#speed-controls button').forEach((btn) => {
      btn.classList.toggle('btn-active', Number(btn.dataset.speed) === state.timeScale);
    });

    // Selected squad & protagonist status card
    const sq = state.squads[state.selectedSquadId];
    const sqBox = root.querySelector('#hud-selected-squad');
    const pSum = getProtagonistSummary(state);
    if (sq) {
      const alive = getSquadAliveCount(state, sq);
      const stationed = sq.stationedBaseId ? state.bases[sq.stationedBaseId] : null;
      const otherFactions = Object.values(state.factions).filter((f) => f.id !== state.playerFactionId);
      const defectHtml = pSum.canDefect
        ? `<div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
            <span class="badge badge-red">低忠誠(${pSum.loyalty})</span>
            ${otherFactions
              .map(
                (f) =>
                  `<button type="button" class="btn btn-sm btn-danger" data-defect-to="${f.id}">${f.short}へ寝返る</button>`
              )
              .join('')}
           </div>`
        : '';
      const healHtml =
        pSum.status === 'injured' && (state.protagonist.personalItems.medicine || 0) > 0
          ? `<button type="button" class="btn btn-sm btn-secondary" id="btn-hud-heal" style="margin-top:5px;">傷薬で治療(残${state.protagonist.personalItems.medicine})</button>`
          : '';
      const protagGen = state.generals[state.protagonist.generalId];
      const eqCount = protagGen?.equipment?.length || 0;
      const unspentPts = protagGen?.unspentStatPoints || 0;
      const allocHudHtml =
        unspentPts > 0
          ? `<div class="alloc-inline-box" id="field-hud-alloc" style="margin-top:5px;">
              <span class="badge badge-gold">能力割振 ${unspentPts}pt</span>
              ${STAT_KEYS.map(
                (k) => `<button type="button" class="btn btn-sm btn-gold" style="min-height:24px;padding:2px 6px;font-size:11px;" data-field-alloc="${k}">${STAT_META[k].short}+1</button>`
              ).join('')}
             </div>`
          : '';

      const linkedCount = state.vision?.linkedAllyIds?.length || 0;
      const linkText = linkedCount > 0 ? `視界連携: ${linkedCount}部隊` : '視界連携: なし（単独）';
      setHtmlIfChanged(sqBox, `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong>${sq.name}</strong>
          <span class="badge">${alive.generals}将 / ${alive.soldiers}兵</span>
        </div>
        <div class="muted" style="margin-top:3px;font-size:11px;">
          Lv.${pSum.level} (${pSum.xp}/${pSum.nextXp}XP) [戦/盾] 装備${eqCount}/${TUNING.domestic.equipmentMaxSlots} / <strong style="color:${pSum.status === 'alive' ? '#89f3b4' : '#ff8a96'}">${pSum.statusLabel}</strong><br>
          主君:${pSum.lordName} / 忠誠:${pSum.loyalty} / 功績:${pSum.merit} / 評価:${pSum.evaluation}${pSum.nextEval ? ` (昇進目安${pSum.nextEval})` : ''}<br>
          ${stationed ? `滞在: ${stationed.name}` : '野外行軍中'} / <span id="hud-vision-link" style="color:${linkedCount > 0 ? '#7ef3b0' : '#9eb0cf'};">${linkText}</span>
        </div>
        ${allocHudHtml}
        ${healHtml}
        ${defectHtml}
      `);
    }

    // Lord Order Box (Protagonist Mode)
    const orderBox = root.querySelector('#hud-lord-order');
    const order = state.protagonist.activeOrder;
    if (state.mode === 'protagonist' && order && !order.completed) {
      orderBox.classList.remove('hidden');
      setHtmlIfChanged(orderBox, `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="color:#ffe08c;">君主の命令</strong>
          <span class="badge badge-gold">${order.choice === 'obey' ? '受諾済' : '未回答'}</span>
        </div>
        <div class="muted" style="margin:4px 0;color:#f4e6c0;">${order.desc}</div>
        ${
          order.choice === 'pending'
            ? `<div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm btn-primary" id="btn-order-obey">従う</button>
                <button type="button" class="btn btn-sm btn-danger" id="btn-order-disobey">従わない</button>
              </div>`
            : `<div class="muted" style="font-size:11px;">目標拠点へ到達・制圧すると命令達成</div>`
        }
      `);
    } else {
      orderBox.classList.add('hidden');
    }

    // Protagonist Captured Box
    const capBox = root.querySelector('#hud-capture-box');
    if (pSum.status === 'captured') {
      capBox.classList.remove('hidden');
      setHtmlIfChanged(capBox, `
        <strong style="color:#ff8a96;">主人公は敵軍に捕縛されています！</strong>
        <div class="muted" style="margin:4px 0;">解放・脱走・寝返りのいずれかを選択してください。</div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-gold" id="btn-cap-ransom">身代金(${TUNING.growth.captureRansomCost}G)</button>
          <button type="button" class="btn btn-sm btn-secondary" id="btn-cap-escape">脱走する</button>
          <button type="button" class="btn btn-sm btn-danger" id="btn-cap-defect">敵へ寝返る</button>
        </div>
      `);
    } else {
      capBox.classList.add('hidden');
    }

    // Event log
    const logBox = root.querySelector('#field-log-box');
    const logHtml = state.eventLog
      .slice(0, 8)
      .map((item) => `<div class="log-item ${item.kind || ''}">[第${item.day}日] ${item.text}</div>`)
      .join('');
    setHtmlIfChanged(logBox, logHtml);

    // Delayed & vague retainer / spy reports feed (Req 3)
    const intelBox = root.querySelector('#field-intel-box');
    if (intelBox) {
      const reports = state.intel?.reports || [];
      const pendingCount = state.intel?.pendingReports?.length || 0;
      const isKing = state.mode === 'king';
      const headerLabel = isKing ? '密偵・家臣報告網（王様）' : '家臣の伝令・噂';
      const itemsHtml = reports.length
        ? reports
            .slice(0, 4)
            .map(
              (r) =>
                `<div class="intel-item" data-report-id="${r.id}">
                  <span class="intel-meta">[第${r.deliveredDay ?? r.createdDay}日 / 遅延約${Math.round(r.delaySec)}秒]</span> ${r.text}
                </div>`
            )
            .join('')
        : `<div class="muted" style="font-size:11px;">遠方からの伝令待ち…（視界外の状況は遅れて大雑把に届きます）</div>`;
      setHtmlIfChanged(
        intelBox,
        `<div class="intel-header">
           <strong>${headerLabel}</strong>
           <span class="badge ${isKing ? 'badge-gold' : ''}">${pendingCount > 0 ? `伝令移動中 ${pendingCount}` : `受信 ${reports.length}`}</span>
         </div>
         <div class="intel-list">${itemsHtml}</div>`
      );
    }
  };
  updateHud();

  // Delegated clicks for dynamic HUD controls (Lord orders, Defection, Capture, Heal)
  root.querySelector('.field-hud-left').addEventListener('click', (e) => {
    const target = e.target.closest('button');
    if (!target) return;
    if (target.id === 'btn-order-obey') {
      const res = respondToLordOrder(state, 'obey');
      if (res.ok) { app.sfx.click(); app.toast(res.msg); app.autoSave(); updateHud(); }
    } else if (target.id === 'btn-order-disobey') {
      const res = respondToLordOrder(state, 'disobey');
      if (res.ok) { app.sfx.defect(); app.toast(res.msg); app.autoSave(); updateHud(); }
    } else if (target.dataset.defectTo) {
      const res = defectProtagonistToFaction(state, target.dataset.defectTo);
      if (res.ok) {
        app.sfx.defect();
        app.toast(`${res.newFactionName}へ寝返りました！`);
        const sq = state.squads[state.selectedSquadId];
        if (sq) renderer.centerOn(sq.x, sq.y, viewW, viewH);
        app.autoSave();
        updateHud();
      }
    } else if (target.dataset.fieldAlloc) {
      const protagGen = state.generals[state.protagonist.generalId];
      const res = applyManualStatAllocation(protagGen, target.dataset.fieldAlloc);
      if (res.ok) {
        app.sfx.levelup();
        app.toast(`${res.statName} +${res.gain} → ${res.newValue}`);
        app.autoSave();
        updateHud();
      }
    } else if (target.id === 'btn-hud-heal') {
      const res = tryUseMedicineOnSelf(state);
      app.toast(res.ok ? '傷薬で治療しました！' : res.error);
      if (res.ok) { app.sfx.click(); app.autoSave(); updateHud(); }
    } else if (target.id === 'btn-cap-ransom') {
      const res = resolveProtagonistCapture(state, 'ransom');
      app.toast(res.ok ? res.msg : res.error);
      if (res.ok) { app.sfx.click(); app.autoSave(); updateHud(); }
    } else if (target.id === 'btn-cap-escape') {
      const res = resolveProtagonistCapture(state, 'escape');
      app.toast(res.ok ? res.msg : res.error);
      if (res.ok) { app.sfx.click(); app.autoSave(); updateHud(); }
    } else if (target.id === 'btn-cap-defect') {
      const res = resolveProtagonistCapture(state, 'defect');
      app.toast(res.ok ? `${res.newFactionName}へ寝返り解放されました！` : res.error);
      if (res.ok) {
        app.sfx.defect();
        const sq = state.squads[state.selectedSquadId];
        if (sq) renderer.centerOn(sq.x, sq.y, viewW, viewH);
        app.autoSave();
        updateHud();
      }
    }
  });

  // Speed controls
  root.querySelectorAll('#speed-controls button').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.sfx.click();
      state.timeScale = Number(btn.dataset.speed);
      updateHud();
    });
  });

  // Top nav
  const selectKingBtn = root.querySelector('#btn-select-king');
  if (selectKingBtn) {
    selectKingBtn.addEventListener('click', () => {
      app.sfx.click();
      const anchor = getFieldCameraAnchorSquad(state);
      if (anchor) {
        state.selectedSquadId = anchor.id;
        app.toast(`${anchor.name} を選択しました`);
        updateHud();
      }
    });
  }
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
  root.querySelector('#nav-help').addEventListener('click', () => {
    app.sfx.click();
    app.openHelpModal();
  });
  root.querySelector('#nav-sfx').addEventListener('click', (e) => {
    state.sfxMuted = !state.sfxMuted;
    app.sfx.muted = state.sfxMuted;
    e.currentTarget.textContent = state.sfxMuted ? '音:OFF' : '音:ON';
    if (!state.sfxMuted) app.sfx.click();
    app.autoSave();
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

  // Unified Pointer Input (Mouse & Touch) for Tap-to-Move.
  // RS-0005: Camera stays permanently centered on player character (no free camera pan, no minimap).
  let activePointerId = null;
  let downX = 0;
  let downY = 0;
  let dragged = false;

  const handleCanvasTap = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const world = renderer.screenToWorld(sx, sy);

    // In King mode, tapping a VISIBLE allied squad selects it (camera remains locked on King!)
    if (state.mode === 'king') {
      const visSnap = computeFieldVisionSnapshot(state);
      for (const sq of Object.values(state.squads)) {
        if (
          sq.factionId === state.playerFactionId &&
          isSquadVisibleOnField(state, visSnap, sq) &&
          dist(world.x, world.y, sq.x, sq.y) <= 36
        ) {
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
    downX = e.clientX;
    downY = e.clientY;
    dragged = false;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events without capture support
    }
  };

  const onPointerMove = (e) => {
    if (e.pointerId !== activePointerId) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 12) {
      dragged = true;
    }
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
      onBaseCaptured: (_st, base, facId, _prevOwner, _capturingSquad, inVision) => {
        if (!inVision) return;
        const col = state.factions[facId]?.color || '#f6c453';
        renderer.triggerCaptureBurst(base.x, base.y, col);
        if (facId === state.playerFactionId) {
          app.sfx.capture();
          app.toast(`「${base.name}」を制圧しました！（収入 +${base.income}G・補充拠点増加）`);
        }
      },
    });
    renderer.render(ctx, viewW, viewH, state, dt);
    app.activeFieldRenderer = renderer;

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
