// ============================================================================
// Screen: Real-Time 55 vs 55 Battle Screen
// Dragon Force mass melee + Mobile Legends (モバレ) Left Stick / Right Skills.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import {
  createBattleInstance,
  stepBattleSim,
  allocateProtagonistBattleStat,
} from '../sim/battleSim.js';
import { STAT_KEYS, STAT_META } from '../core/stats.js';
import { BattleRenderer } from '../render/battleRenderer.js';
import { applyFieldPush } from '../sim/fieldSim.js';
import { computeBattleGoldBonus, computeRetreatConsequences } from '../sim/battleResolution.js';

export function mountBattleScreen(root, app) {
  const { state } = app;
  const meta = state.activeBattle || {
    allySquadId: state.selectedSquadId,
    enemySquadId: Object.values(state.squads).find((s) => s.factionId !== state.playerFactionId)?.id || 'sq_crimson_1',
    isMock: true,
    fillFull55: true,
  };

  const battle = createBattleInstance(state, meta.allySquadId, meta.enemySquadId, {
    isMock: meta.isMock,
    fillFull55: meta.fillFull55,
    allyIntent: meta.allyIntent || null,
    enemyIntent: meta.enemyIntent || null,
  });
  // Attach for read-only inspection / FPS verification
  app.activeBattleSim = battle;

  const renderer = new BattleRenderer(app.atlas);
  app.activeBattleRenderer = renderer;

  root.innerHTML = `
    <section class="panel-screen" data-screen="battle">
      <div class="canvas-stage" id="battle-stage">
        <canvas id="battle-canvas" class="main-canvas"></canvas>

        <!-- Top Center Score + Push Gauge + Timer -->
        <div class="battle-top-hud">
          <div class="battle-score-row">
            <span style="color:#69bfff;" id="battle-ally-count">味方: 0</span>
            <span id="battle-timer" style="color:#ffe28a;">60秒</span>
            <span style="color:#ff7e8a;" id="battle-enemy-count">敵: 0</span>
          </div>
          <div class="push-bar" title="押し込みゲージ（左下→右上）">
            <div class="push-bar-fill" id="battle-push-fill" style="width:50%;"></div>
            <div class="push-bar-center"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#b6c7e2;gap:8px;flex-wrap:wrap;">
            <span class="battle-side-hint">← 味方（左下・青輪郭）</span>
            <span id="battle-protag-lv" style="color:#ffe285;font-weight:700;">主人公 Lv.1 (0/80 XP)</span>
            <span id="battle-fps-readout">FPS: --</span>
            <span class="battle-side-hint">敵（右上・赤輪郭） →</span>
          </div>
        </div>

        <!-- Tactical Orders (RS-0002: まかせる / 攻撃 / 守る / 撤退 — NO instant-end button) -->
        <div class="battle-orders-bar">
          <button type="button" class="btn btn-sm btn-ghost btn-active" data-order="auto" id="ord-auto">まかせる</button>
          <button type="button" class="btn btn-sm btn-ghost" data-order="attack" id="ord-attack">攻撃</button>
          <button type="button" class="btn btn-sm btn-ghost" data-order="defend" id="ord-defend">守る</button>
          <button type="button" class="btn btn-sm btn-danger" data-order="retreat" id="ord-retreat">撤退</button>
          <button type="button" class="btn btn-sm btn-secondary btn-active" id="btn-toggle-auto">主人公オート: ON</button>
          <button type="button" class="btn btn-sm btn-ghost" id="btn-battle-help">?</button>
        </div>

        <div class="battle-event-banner hidden" id="battle-event-banner"></div>

        <!-- Non-blocking MOBA-style In-Battle Level-Up Stat Allocation Bar -->
        <div class="battle-levelup-bar hidden" id="battle-levelup-bar" aria-live="polite">
          <div class="levelup-bar-title" id="levelup-bar-title">LEVEL UP! 割り振り +1pt（戦闘続行中）</div>
          <div class="levelup-bar-btns" id="levelup-bar-btns">
            ${STAT_KEYS.map(
              (k) =>
                `<button type="button" class="btn btn-sm btn-gold levelup-alloc-btn" data-alloc-stat="${k}" id="btn-alloc-${k}">
                  ${STAT_META[k].short} <span data-alloc-val="${k}">0</span> <strong>+1</strong>
                </button>`
            ).join('')}
          </div>
        </div>

        <!-- Mobile Legends Style Left Virtual Joystick -->
        <div class="battle-moba-left">
          <div class="joystick-base" id="moba-joystick" aria-label="主人公移動スティック">
            <div class="joystick-knob" id="moba-knob"></div>
          </div>
        </div>

        <!-- Mobile Legends Style Right Normal Attack + 3 Skills (Fighter/Tank, No Shop) -->
        <div class="battle-moba-right">
          <button type="button" class="moba-btn moba-attack" id="btn-moba-attack">攻撃</button>
          <button type="button" class="moba-btn moba-skill-1" id="btn-skill-cleave">
            <span>斬</span>
            <span class="moba-cd-text" id="cd-cleave">烈風</span>
          </button>
          <button type="button" class="moba-btn moba-skill-2" id="btn-skill-dash">
            <span>突</span>
            <span class="moba-cd-text" id="cd-dash">盾突</span>
          </button>
          <button type="button" class="moba-btn moba-skill-3" id="btn-skill-rally">
            <span>必</span>
            <span class="moba-cd-text" id="cd-rally">必殺</span>
          </button>
        </div>

        <!-- Battle Result Overlay -->
        <div class="modal-backdrop hidden" id="battle-result-modal">
          <div class="modal-card">
            <h2 id="battle-result-title">合戦終了</h2>
            <div id="battle-result-body" class="muted" style="font-size:13.5px;line-height:1.6;"></div>
            <div class="modal-actions-row">
              <button type="button" class="btn btn-primary" id="btn-battle-finish">結果を受け入れてフィールドへ戻る</button>
            </div>
          </div>
        </div>
      </div>
    </section>
  `;

  const stage = root.querySelector('#battle-stage');
  const canvas = root.querySelector('#battle-canvas');
  const ctx = canvas.getContext('2d');

  let viewW = 900;
  let viewH = 540;
  const resize = () => {
    const rect = stage.getBoundingClientRect();
    viewW = Math.max(320, Math.floor(rect.width));
    viewH = Math.max(240, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);

  // Order buttons (まかせる / 攻撃 / 守る / 撤退 — retreat moves squad to edge under pursuit!)
  const orderBtns = root.querySelectorAll('[data-order]');
  orderBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      app.sfx.click();
      battle.order = btn.dataset.order;
      orderBtns.forEach((b) => b.classList.toggle('btn-active', b === btn));
      if (battle.order === 'retreat') {
        app.toast('撤退命令！味方が左下の離脱ラインへ向かいます（主人公手動で殿も可能）');
      }
    });
  });

  // Auto toggle
  const autoBtn = root.querySelector('#btn-toggle-auto');
  autoBtn.addEventListener('click', () => {
    app.sfx.click();
    battle.autoProtagonist = !battle.autoProtagonist;
    autoBtn.textContent = `主人公オート: ${battle.autoProtagonist ? 'ON' : 'OFF'}`;
    autoBtn.classList.toggle('btn-active', battle.autoProtagonist);
  });

  // Help button
  root.querySelector('#btn-battle-help').addEventListener('click', () => {
    app.sfx.click();
    app.openHelpModal();
  });

  // MOBA Virtual Joystick (works with both real mouse drag and real touch drag!)
  const joyBase = root.querySelector('#moba-joystick');
  const joyKnob = root.querySelector('#moba-knob');
  let joyPointerId = null;

  const updateJoystick = (clientX, clientY) => {
    const rect = joyBase.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.38;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const d = Math.hypot(dx, dy);
    const clamped = Math.min(d, maxR);
    const nx = d > 0.01 ? dx / d : 0;
    const ny = d > 0.01 ? dy / d : 0;
    joyKnob.style.transform = `translate(${nx * clamped}px, ${ny * clamped}px)`;
    battle.input.moveX = (nx * clamped) / maxR;
    battle.input.moveY = (ny * clamped) / maxR;
  };

  const resetJoystick = () => {
    joyPointerId = null;
    joyKnob.style.transform = 'translate(0px, 0px)';
    battle.input.moveX = 0;
    battle.input.moveY = 0;
  };

  joyBase.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    joyPointerId = e.pointerId;
    try { joyBase.setPointerCapture(e.pointerId); } catch {}
    updateJoystick(e.clientX, e.clientY);
  });
  joyBase.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyPointerId) return;
    updateJoystick(e.clientX, e.clientY);
  });
  joyBase.addEventListener('pointerup', (e) => {
    if (e.pointerId === joyPointerId) resetJoystick();
  });
  joyBase.addEventListener('pointercancel', resetJoystick);

  // Keyboard WASD / Arrow support
  const keys = new Set();
  const syncKeys = () => {
    if (joyPointerId !== null) return;
    let kx = 0, ky = 0;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) kx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) kx += 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) ky -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) ky += 1;
    battle.input.moveX = kx;
    battle.input.moveY = ky;
  };
  const onKeyDown = (e) => {
    keys.add(e.code);
    syncKeys();
    if (e.code === 'KeyJ') battle.input.attackRequested = true;
    if (e.code === 'KeyU' || e.code === 'Digit1') battle.input.skillRequested = 'cleave';
    if (e.code === 'KeyI' || e.code === 'Digit2') battle.input.skillRequested = 'dash';
    if (e.code === 'KeyO' || e.code === 'Digit3') battle.input.skillRequested = 'rally';
  };
  const onKeyUp = (e) => {
    keys.delete(e.code);
    syncKeys();
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  // MOBA Attack & 3 Skill buttons (pointerdown for crisp instant mobile response + click fallback)
  const bindActionBtn = (id, fn) => {
    const el = root.querySelector(id);
    let lastFire = 0;
    const fire = (e) => {
      const now = performance.now();
      if (now - lastFire < 80) return;
      lastFire = now;
      fn(e);
    };
    el.addEventListener('pointerdown', fire);
    el.addEventListener('click', fire);
  };

  bindActionBtn('#btn-moba-attack', () => { battle.input.attackRequested = true; });
  bindActionBtn('#btn-skill-cleave', () => { battle.input.skillRequested = 'cleave'; });
  bindActionBtn('#btn-skill-dash', () => { battle.input.skillRequested = 'dash'; });
  bindActionBtn('#btn-skill-rally', () => { battle.input.skillRequested = 'rally'; });

  // Non-blocking in-battle stat allocation buttons
  root.querySelectorAll('[data-alloc-stat]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const statKey = btn.dataset.allocStat;
      const res = allocateProtagonistBattleStat(battle, statKey);
      if (res.ok) {
        app.sfx.levelup();
        app.toast(`${res.statName} +${res.gain} → ${res.newValue}（即時反映）`);
      }
    });
  });

  // Result modal handler
  let resultShown = false;
  const resultModal = root.querySelector('#battle-result-modal');
  const resultTitle = root.querySelector('#battle-result-title');
  const resultBody = root.querySelector('#battle-result-body');

  root.querySelector('#btn-battle-finish').addEventListener('click', () => {
    app.sfx.click();
    if (app.onBattleResolved) {
      app.onBattleResolved(battle);
    } else {
      const ally = state.squads[meta.allySquadId];
      const enemy = state.squads[meta.enemySquadId];
      if (ally && enemy && !battle.isMock) {
        applyFieldPush(state, ally, enemy, {
          aliveA: battle.outcome?.allyAlive ?? 0,
          aliveB: battle.outcome?.enemyAlive ?? 0,
          intentA: battle.fieldIntentAlly,
          intentB: battle.fieldIntentEnemy,
          retreatA:
            battle.outcome?.reason === 'retreat' ||
            battle.outcome?.reason === 'rearguard_retreat' ||
            battle.outcome?.reason === 'solo_escape',
          retreatB: battle.outcome?.reason === 'enemy_retreat',
        });
      }
      state.activeBattle = null;
      app.activeBattleSim = null;
      app.navigate('field');
    }
  });

  // Main Battle Loop + Real FPS Tracker
  let rafId = 0;
  let lastTs = performance.now();
  let fpsFrames = 0;
  let fpsAccum = 0;
  let currentFps = 60;
  const fpsSamples = [];

  const allyCountEl = root.querySelector('#battle-ally-count');
  const enemyCountEl = root.querySelector('#battle-enemy-count');
  const timerEl = root.querySelector('#battle-timer');
  const pushFillEl = root.querySelector('#battle-push-fill');
  const fpsEl = root.querySelector('#battle-fps-readout');
  const protagLvEl = root.querySelector('#battle-protag-lv');
  const levelUpBar = root.querySelector('#battle-levelup-bar');
  const levelUpTitle = root.querySelector('#levelup-bar-title');
  const allocValEls = Object.fromEntries(
    STAT_KEYS.map((k) => [k, root.querySelector(`[data-alloc-val="${k}"]`)])
  );
  const cdCleave = root.querySelector('#cd-cleave');
  const cdDash = root.querySelector('#cd-dash');
  const cdRally = root.querySelector('#cd-rally');
  const btnCleave = root.querySelector('#btn-skill-cleave');
  const btnDash = root.querySelector('#btn-skill-dash');
  const btnRally = root.querySelector('#btn-skill-rally');
  const eventBanner = root.querySelector('#battle-event-banner');
  let shownDefects = 0;
  let shownLevelUps = 0;
  let shownRetreatIgnores = 0;
  let shownRearguard = false;
  let shownEnemyRetreat = false;
  let bannerTimer = 0;

  const tick = (now) => {
    const dt = Math.min(0.08, (now - lastTs) / 1000);
    lastTs = now;

    stepBattleSim(battle, dt);
    const renderInfo = renderer.render(ctx, viewW, viewH, battle, dt);

    if (battle.defectedGenerals.length > shownDefects) {
      const latest = battle.defectedGenerals[battle.defectedGenerals.length - 1];
      shownDefects = battle.defectedGenerals.length;
      eventBanner.textContent = `【寝返り発生】${latest.name} が ${latest.toSide === 'ally' ? '味方（青輪郭）' : '敵（赤輪郭）'} へ寝返った！`;
      eventBanner.classList.remove('hidden');
      bannerTimer = 3.2;
    }
    if (battle.levelUpEvents.length > shownLevelUps) {
      const latestLv = battle.levelUpEvents[battle.levelUpEvents.length - 1];
      shownLevelUps = battle.levelUpEvents.length;
      if (latestLv.isProtagonist) {
        eventBanner.textContent = `【LEVEL UP!】${latestLv.name} Lv.${latestLv.level}（${latestLv.gainsText}）＋割り振り1pt！`;
        eventBanner.classList.remove('hidden');
        bannerTimer = 3.4;
      }
    }
    if (battle.retreatIgnoredGenerals.length > shownRetreatIgnores) {
      const ignored = battle.retreatIgnoredGenerals[battle.retreatIgnoredGenerals.length - 1];
      shownRetreatIgnores = battle.retreatIgnoredGenerals.length;
      eventBanner.textContent = `【撤退無視】${ignored.name} が撤退命令を無視して敵陣へ突っ込んだ！`;
      eventBanner.classList.remove('hidden');
      bannerTimer = 3.6;
    } else if (battle.rearguardPerformed && !shownRearguard) {
      shownRearguard = true;
      eventBanner.textContent = '【殿（しんがり）】主人公が最後尾で追撃を引き付け、味方の離脱を援護！';
      eventBanner.classList.remove('hidden');
      bannerTimer = 3.4;
    } else if (battle.enemyRetreating && !shownEnemyRetreat) {
      shownEnemyRetreat = true;
      const dec = battle.enemyRetreatDecision;
      eventBanner.textContent = `【敵守備撤退】${dec?.commanderName || '敵守備隊'} が戦力温存のため拠点放棄・撤退を決断！`;
      eventBanner.classList.remove('hidden');
      bannerTimer = 3.6;
    }
    if (bannerTimer > 0) {
      bannerTimer -= dt;
      if (bannerTimer <= 0) eventBanner.classList.add('hidden');
    }

    // Sound triggers
    for (const ev of battle.soundEvents) {
      if (ev === 'hit') app.sfx.hit();
      else if (ev === 'skill') app.sfx.skill();
      else if (ev === 'defect') app.sfx.defect();
      else if (ev === 'levelup') app.sfx.levelup();
    }

    // FPS tracking
    fpsFrames++;
    fpsAccum += dt;
    if (fpsAccum >= 0.5) {
      currentFps = Math.round(fpsFrames / fpsAccum);
      fpsSamples.push(currentFps);
      if (fpsSamples.length > 40) fpsSamples.shift();
      battle.measuredFps = currentFps;
      battle.fpsSamples = fpsSamples;
      fpsEl.textContent = `FPS: ${currentFps}`;
      fpsFrames = 0;
      fpsAccum = 0;
    }

    // Update HUD numbers (RS-0005 Req 4: only show enemies currently visible inside battle vision!)
    let aField = 0, aEsc = 0;
    for (const u of battle.units) {
      if (!u.alive || u.side !== 'ally') continue;
      if (u.escaped) aEsc++;
      else aField++;
    }
    const visEnemyCount = renderInfo ? renderInfo.visibleEnemyUids.length : 0;
    allyCountEl.textContent = aEsc > 0
      ? `${battle.allyName}: 戦場${aField} / 離脱${aEsc}`
      : `${battle.allyName}: ${aField}体`;
    enemyCountEl.textContent = `${battle.enemyName}: 視認${visEnemyCount}体`;
    timerEl.textContent = `${Math.ceil(battle.timeRemaining)}秒`;
    pushFillEl.style.width = `${Math.round((battle.pushGauge + 100) * 0.5)}%`;

    // Protagonist live level, XP, and non-blocking stat allocation bar
    const protagUnit = battle.protagonistUid
      ? battle.units.find((u) => u.uid === battle.protagonistUid)
      : null;
    if (protagUnit) {
      protagLvEl.textContent = `主人公 Lv.${protagUnit.level} (${protagUnit.xp}/${protagUnit.nextXp}XP) 武${protagUnit.might} 体${protagUnit.vitality}`;
      if ((protagUnit.unspentStatPoints || 0) > 0 && !battle.finished) {
        levelUpBar.classList.remove('hidden');
        levelUpTitle.textContent = `LV.${protagUnit.level} 能力割り振り（残 ${protagUnit.unspentStatPoints}pt / 戦闘続行中）`;
        for (const k of STAT_KEYS) {
          if (allocValEls[k]) allocValEls[k].textContent = String(protagUnit[k]);
        }
      } else {
        levelUpBar.classList.add('hidden');
      }
    }

    // Skill cooldown indicators
    const updateSkillBtn = (btn, labelEl, cd, defaultText) => {
      if (cd > 0.05) {
        btn.classList.add('cooldown');
        labelEl.textContent = `${cd.toFixed(1)}s`;
      } else {
        btn.classList.remove('cooldown');
        labelEl.textContent = defaultText;
      }
    };
    updateSkillBtn(btnCleave, cdCleave, battle.skillCooldowns.cleave, '烈風');
    updateSkillBtn(btnDash, cdDash, battle.skillCooldowns.dash, '盾突');
    updateSkillBtn(btnRally, cdRally, battle.skillCooldowns.rally, '必殺');

    // Show result modal on completion
    if (battle.finished && !resultShown) {
      resultShown = true;
      const out = battle.outcome;
      const winText =
        out.reason === 'solo_escape'
          ? '主人公単独逃走（味方を置いて離脱）'
          : out.reason === 'rearguard_retreat'
          ? '撤退完了（主人公が殿を務めた！）'
          : out.reason === 'retreat'
          ? '部隊撤退（自陣へ離脱）'
          : out.reason === 'enemy_retreat'
          ? '敵守備隊が撤退（拠点放棄）！'
          : out.winner === 'ally'
          ? '味方勝利！'
          : out.winner === 'enemy'
          ? '敗北（押し返された）'
          : '引き分け（時間切れ）';
      resultTitle.textContent = winText;
      const defectLines = out.defectedGenerals.length
        ? `<br>寝返り発生: ${out.defectedGenerals.map((d) => `${d.name}(${d.toSide === 'ally' ? '味方へ' : '敵へ'})`).join('、')}`
        : '';
      const retreatConseq = computeRetreatConsequences(out);
      const retreatLine = retreatConseq
        ? `<div id="battle-result-retreat" style="margin-top:6px;padding:6px 8px;border-radius:7px;background:${
            retreatConseq.kind === 'rearguard_retreat' ? 'rgba(59,158,255,0.16)' : 'rgba(255,71,87,0.16)'
          };border:1px solid ${
            retreatConseq.kind === 'rearguard_retreat' ? 'rgba(59,158,255,0.5)' : 'rgba(255,71,87,0.5)'
          };">
            <strong>${retreatConseq.label}</strong><br>
            離脱成功: <strong>${out.escapedAllyCount}体</strong> ／ 追撃損耗: <strong>${out.pursuitCasualties}体</strong>
            ${out.retreatIgnoredGenerals?.length ? `<br>撤退無視して突撃: <strong>${out.retreatIgnoredGenerals.map((g) => g.name).join('、')}</strong>` : ''}
            <br>代償/評価: 功績 <strong>${retreatConseq.meritDelta >= 0 ? '+' : ''}${retreatConseq.meritDelta}</strong> ／ 君主評価 <strong>${retreatConseq.evalDelta >= 0 ? '+' : ''}${retreatConseq.evalDelta}</strong> ／ 忠誠 <strong>${retreatConseq.loyaltyDelta >= 0 ? '+' : ''}${retreatConseq.loyaltyDelta}</strong>
          </div>`
        : '';
      const bonus = computeBattleGoldBonus(state, battle);
      const bonusLine = battle.isMock
        ? `<div id="battle-result-bonus" style="margin-top:6px;color:#b6c7e2;">模擬戦のため金貨ボーナスの加算はありません</div>`
        : bonus.personalBonus > 0
        ? `<div id="battle-result-bonus" style="margin-top:6px;padding:6px 8px;border-radius:7px;background:rgba(46,213,115,0.14);border:1px solid rgba(46,213,115,0.45);color:#89f3b4;">
            <strong>勝利ボーナス:</strong> 個人金 <strong>+${bonus.personalBonus}G</strong>（基本${bonus.basePersonal}G + 撃破${bonus.killBonus}G）
            ${bonus.factionBonus > 0 ? ` ／ 勢力資金 <strong>+${bonus.factionBonus}G</strong>` : ''}
          </div>`
        : `<div id="battle-result-bonus" style="margin-top:6px;color:#ffb2ba;">勝利ボーナスなし（個人金 +0G）</div>`;
      const intentALabel = battle.fieldIntentAlly?.isBaseDefending
        ? '拠点防衛'
        : (battle.fieldIntentAlly?.intent || 0) > 0.1
        ? '進軍'
        : '待機';
      const intentBLabel = battle.fieldIntentEnemy?.isBaseDefending
        ? '拠点防衛'
        : (battle.fieldIntentEnemy?.intent || 0) > 0.1
        ? '進軍'
        : '待機';
      const enemyRetreatNote = out.enemyRetreatDecision
        ? `<br>敵守備撤退判断: <strong>${out.enemyRetreatDecision.commanderName}</strong>（知力${out.enemyRetreatDecision.intelligence}・好戦${out.enemyRetreatDecision.aggression} / 閾値${Math.round(out.enemyRetreatDecision.threshold * 100)}%）が戦力温存で撤退`
        : '';
      const fieldPushNote = !battle.isMock
        ? `<br>フィールド態勢: 味方(<strong>${intentALabel}</strong>・残${out.allyAlive}) vs 敵(<strong>${intentBLabel}</strong>・残${out.enemyAlive})${enemyRetreatNote}`
        : '';
      resultBody.innerHTML = `
        残存兵力: 味方 <strong>${out.allyAlive}体</strong> vs 敵 <strong>${out.enemyAlive}体</strong>${fieldPushNote}<br>
        押し込み度: <strong>${Math.round(out.pushRatio * 100)}%</strong> ／ 戦闘時間: ${out.durationSec}秒<br>
        実測フレームレート: <strong>${currentFps} fps</strong>${defectLines}${retreatLine}${bonusLine}
      `;
      resultModal.classList.remove('hidden');
    }

    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(rafId);
    app.activeBattleRenderer = null;
    window.removeEventListener('resize', resize);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
  };
}
