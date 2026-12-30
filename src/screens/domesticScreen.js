// ============================================================================
// Screen: Domestic Affairs Screen (Req 7)
// Base income overview, personal vs faction wallet separation, troop replenish,
// item purchase & rank-gated distribution, wandering general recruitment.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { TROOP_TYPES, ITEMS, EQUIPMENT_CATALOG } from '../data/worldData.js';
import { getProtagonistRankInfo } from '../core/state.js';
import { formatGrowthSummary, getEffectiveGeneralStats, STAT_KEYS, STAT_META } from '../core/stats.js';
import {
  getFactionIncomePerCycle,
  getDailyPersonalSalary,
  isAtAlliedBase,
  getReplenishableGenerals,
  getDistributionTargets,
  getEquipManageableGenerals,
  getReplenishCost,
  tryReplenishGeneral,
  tryBuyItem,
  tryUseMedicineOnSelf,
  tryDistributeItem,
  tryDistributeGold,
  tryBuyAndEquipEquipment,
  tryEquipFromBag,
  tryUnequipToBag,
  canRecruitWanderer,
  tryRecruitGeneral,
} from '../sim/domesticSim.js';

export function mountDomesticScreen(root, app) {
  const { state } = app;
  let feedback = '';
  let feedbackErr = false;
  let selectedEquipGenId = state.protagonist.generalId;
  let pendingReplace = null; // { equipId, generalId } when target slots are full

  const render = () => {
    const rank = getProtagonistRankInfo(state);
    const faction = state.factions[state.playerFactionId];
    const alliedBases = Object.values(state.bases).filter((b) => b.owner === state.playerFactionId);
    const totalIncome = getFactionIncomePerCycle(state, state.playerFactionId);
    const atBase = isAtAlliedBase(state);
    const replenishable = getReplenishableGenerals(state);
    const distTargets = getDistributionTargets(state);
    const equipManageable = getEquipManageableGenerals(state);
    if (!equipManageable.some((g) => g.id === selectedEquipGenId) && equipManageable.length > 0) {
      selectedEquipGenId = equipManageable[0].id;
    }
    const equipTarget = state.generals[selectedEquipGenId] || equipManageable[0];
    const equipTargetEff = equipTarget ? getEffectiveGeneralStats(equipTarget) : null;
    const bag = state.protagonist.equipmentBag || [];
    const maxEqSlots = TUNING.domestic.equipmentMaxSlots || 4;
    const formatEqStats = (stObj) =>
      STAT_KEYS.filter((k) => stObj?.[k])
        .map((k) => `${STAT_META[k].short}+${stObj[k]}`)
        .join(' ');
    const wanderers = Object.values(state.generals).filter((g) => g.factionId === null);
    const canRecruit = canRecruitWanderer(state);
    const dailySalary = getDailyPersonalSalary(state);

    root.innerHTML = `
      <section class="panel-screen" data-screen="domestic">
        <header class="top-bar">
          <div class="top-bar-group">
            <button type="button" class="btn btn-sm btn-primary" id="btn-back-field">← フィールドへ戻る</button>
            <span class="stat-chip">立場: <strong>${state.mode === 'king' ? '君主（勢力資金を使用）' : `${rank.name}（個人金を使用）`}</strong></span>
            <span class="stat-chip" id="dom-personal-gold">個人財産: <strong>${state.protagonist.personalGold}G</strong></span>
            <span class="stat-chip" id="dom-faction-gold">勢力資金: <strong>${faction.treasury}G</strong></span>
            <span class="stat-chip">拠点収入: <strong>+${totalIncome}G / ${TUNING.field.incomeIntervalDays}日</strong></span>
          </div>
          <div class="top-bar-group">
            <button type="button" class="btn btn-sm btn-ghost" id="btn-open-save">セーブ</button>
          </div>
        </header>

        <div class="panel-body panel-cols-2">
          <!-- Column 1: Troop Replenishment & Allied Bases -->
          <div style="display:flex;flex-direction:column;gap:14px;">
            ${
              feedback
                ? `<div class="status-pill ${feedbackErr ? 'status-err' : 'status-ok'}" id="domestic-feedback">${feedback}</div>`
                : `<div id="domestic-feedback" class="hidden"></div>`
            }

            <div class="card">
              <h2>兵の補充 ${atBase ? '<span class="badge badge-green">拠点滞在中・補充可</span>' : '<span class="badge badge-red">野外・味方拠点で実行可</span>'}</h2>
              <p class="muted">
                ${
                  state.mode === 'king'
                    ? '君主モード: 勢力資金を使って全味方武将の兵を補充できます。'
                    : `主人公モード(${rank.name}): 個人の所持金で自分の管轄範囲（最大${rank.maxControllableGenerals}名）のみ補充できます。`
                }
              </p>
              ${replenishable
                .map((g) => {
                  const tr = TROOP_TYPES[g.troopType] || TROOP_TYPES.spear;
                  const { missing, totalCost } = getReplenishCost(g);
                  return `
                    <div class="general-row" data-rep-row="${g.id}">
                      <canvas width="40" height="50" data-portrait="${g.spriteKey}"></canvas>
                      <div class="general-meta">
                        <strong>${g.name} <span class="badge">Lv.${g.level}</span> <span class="badge">${tr.name} ${g.soldiers}/${tr.maxCount}</span></strong>
                        ${(() => {
                          const eff = getEffectiveGeneralStats(g);
                          const fmtStat = (k, cls) =>
                            `<span class="stat-tag ${cls}">${STAT_META[k].short}<strong>${eff[k]}</strong>${eff.eqStats[k] ? `<small style="color:#ffe285;">(+${eff.eqStats[k]})</small>` : ''}</span>`;
                          return `<div class="stat-five-row" data-dom-stats="${g.id}">
                            ${fmtStat('might', 'stat-might')}
                            ${fmtStat('leadership', 'stat-lead')}
                            ${fmtStat('intelligence', 'stat-int')}
                            ${fmtStat('charm', 'stat-charm')}
                            ${fmtStat('vitality', 'stat-vit')}
                          </div>`;
                        })()}
                        <div class="growth-row" data-dom-growth="${g.id}">
                          <span class="muted" style="font-size:10.5px;">成長:</span>
                          ${formatGrowthSummary(g.growthRates)
                            .map((gr) => `<span class="growth-pill" style="color:${gr.color};">${gr.short}:${gr.grade}<small>(${gr.rate}%)</small></span>`)
                            .join('')}
                        </div>
                        <div class="muted">${missing > 0 ? `不足 ${missing}体 / 補充費用 ${totalCost}G` : '満員（補充不要）'} / 好戦${g.aggression} 忠誠${g.loyalty}</div>
                      </div>
                      <button type="button" class="btn btn-sm btn-primary" data-replenish="${g.id}" ${!atBase || missing <= 0 ? 'disabled' : ''}>
                        補充 (${totalCost}G)
                      </button>
                    </div>
                  `;
                })
                .join('')}
            </div>

            <div class="card">
              <h2>支配拠点と定期収入（${alliedBases.length}拠点）</h2>
              <p class="muted">
                毎日、主人公へ個人給料 <strong>+${dailySalary}G/日</strong> が支給されます。${TUNING.field.incomeIntervalDays}日ごとに拠点合計 <strong>+${totalIncome}G</strong> が勢力資金へ入ります（個人金と勢力資金は分離）。
              </p>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${alliedBases
                  .map((b) => `<span class="stat-chip">${b.name}: <strong>+${b.income}G</strong></span>`)
                  .join('')}
              </div>
            </div>
          </div>

          <!-- Column 2: MOBA Equipment Shop/Slots, Personal Items & Recruitment -->
          <div style="display:flex;flex-direction:column;gap:14px;">
            <div class="card" id="moba-equip-card">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
                <h2>MOBA式装備（自由${maxEqSlots}枠・拠点限定）</h2>
                ${atBase ? '<span class="badge badge-green">拠点ショップ利用可</span>' : '<span class="badge badge-red">野外・購入不可</span>'}
              </div>
              <p class="muted" style="margin:0;">
                部位制限なしの自由${maxEqSlots}枠。空き枠があれば購入と同時に即装備され、満杯のときだけ入れ替え先を選択します。戦闘中は購入不可。${
                  distTargets.length > 0
                    ? '対象武将を切り替えて部下・配下へ購入即装備できます。'
                    : '足軽組頭は自分の装備のみ管理可能（小隊長以上で部下へ配布解放）。'
                }
              </p>

              <!-- Target General Selector & Equipped Slots -->
              ${
                equipTarget
                  ? `
                  <div class="equip-target-panel" id="equip-target-panel">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between;">
                      <label style="font-size:12px;color:#b8cbe8;">
                        装備対象:
                        <select class="ui-select" id="equip-target-select">
                          ${equipManageable
                            .map(
                              (g) =>
                                `<option value="${g.id}" ${g.id === equipTarget.id ? 'selected' : ''}>${g.name} (${(g.equipment || []).length}/${maxEqSlots}枠)</option>`
                            )
                            .join('')}
                        </select>
                      </label>
                      <span class="muted" id="equip-target-combat" style="font-size:11.5px;">
                        実効 HP:${equipTarget.maxHp} 攻:${equipTarget.atk} 防:${equipTarget.def}
                        （武${equipTargetEff.might} 統${equipTargetEff.leadership} 知${equipTargetEff.intelligence} 魅${equipTargetEff.charm} 体${equipTargetEff.vitality}）
                      </span>
                    </div>

                    <div class="equip-slots-row" id="equip-slots-row">
                      ${Array.from({ length: maxEqSlots }, (_, idx) => {
                        const eqId = (equipTarget.equipment || [])[idx];
                        const eq = eqId ? EQUIPMENT_CATALOG[eqId] : null;
                        if (!eq) {
                          return `<div class="equip-slot empty">枠${idx + 1}: 空き</div>`;
                        }
                        return `<div class="equip-slot filled" data-equipped-id="${eq.id}">
                          <div><strong>${eq.name}</strong> <span class="muted" style="font-size:10.5px;">${formatEqStats(eq.stats)}</span></div>
                          <div class="muted" style="font-size:10px;color:#ffe299;">${eq.effectLabel}</div>
                          <button type="button" class="btn btn-sm btn-danger" style="min-height:24px;padding:2px 7px;font-size:11px;margin-top:3px;" data-unequip-slot="${equipTarget.id}:${idx}" ${atBase ? '' : 'disabled'}>外す</button>
                        </div>`;
                      }).join('')}
                    </div>
                  </div>
                  `
                  : ''
              }

              <!-- Owned Equipment Bag -->
              <div style="border-top:1px solid var(--border-subtle);padding-top:8px;">
                <div style="font-size:12px;font-weight:700;margin-bottom:5px;">所持装備バッグ（${bag.length}個）</div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;" id="equip-bag-list">
                  ${
                    bag.length === 0
                      ? '<span class="muted" style="font-size:11.5px;">バッグに待機中の装備はありません（購入装備は空き枠へ即装備され、外した・入替した装備がここに保管されます）。</span>'
                      : bag
                          .map((eqId, idx) => {
                            const eq = EQUIPMENT_CATALOG[eqId];
                            if (!eq) return '';
                            const actionLabel = equipTarget?.isProtagonist
                              ? '装備する'
                              : `${equipTarget?.name}へ配布`;
                            return `<div class="equip-bag-chip" data-bag-item="${eq.id}" data-bag-idx="${idx}">
                              <span><strong>${eq.name}</strong> <small class="muted">${formatEqStats(eq.stats)}</small></span>
                              <button type="button" class="btn btn-sm btn-primary" style="min-height:24px;padding:2px 7px;font-size:11px;" data-equip-from-bag="${eq.id}" ${atBase ? '' : 'disabled'}>${actionLabel}</button>
                            </div>`;
                          })
                          .join('')
                  }
                </div>
              </div>

              <!-- MOBA Equipment Shop Grid -->
              <div style="border-top:1px solid var(--border-subtle);padding-top:8px;">
                <div style="font-size:12px;font-weight:700;margin-bottom:6px;">拠点装備ショップ（購入と同時に即装備／満杯時は入替選択）</div>
                <div class="equip-shop-grid" id="equip-shop-grid">
                  ${(() => {
                    const targetFull = (equipTarget?.equipment?.length || 0) >= maxEqSlots;
                    const buyBtnPrefix = targetFull ? '入替購入' : '購入・装備';
                    return Object.values(EQUIPMENT_CATALOG)
                      .map(
                        (eq) => `
                        <div class="equip-shop-item">
                          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                            <strong>${eq.name}</strong>
                            <button type="button" class="btn btn-sm btn-gold" style="min-height:26px;padding:3px 8px;font-size:11px;" data-buy-equip="${eq.id}" ${atBase ? '' : 'disabled'}>${buyBtnPrefix} ${eq.price}G</button>
                          </div>
                          <div style="font-size:11px;color:#9ed4ff;">${formatEqStats(eq.stats)}</div>
                          <div style="font-size:10.5px;color:#ffe299;">${eq.effectLabel}</div>
                        </div>
                      `
                      )
                      .join('');
                  })()}
                </div>
              </div>
            </div>

            <div class="card">
              <h2>個人の所持品と配布（忠誠アップ）</h2>
              <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
                ${Object.values(ITEMS)
                  .map((it) => {
                    const qty = state.protagonist.personalItems[it.id] || 0;
                    return `<span class="stat-chip">${it.name}: <strong>${qty}個</strong></span>`;
                  })
                  .join('')}
                <button type="button" class="btn btn-sm btn-secondary" id="btn-self-heal">自分に傷薬を使う</button>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${Object.values(ITEMS)
                  .map(
                    (it) =>
                      `<button type="button" class="btn btn-sm btn-ghost" data-buy-item="${it.id}">${it.name}購入 (${it.price}G)</button>`
                  )
                  .join('')}
              </div>

              <div style="border-top:1px solid var(--border-subtle);padding-top:10px;">
                <h3 style="margin-bottom:6px;">部下・配下への配布</h3>
                ${
                  distTargets.length === 0
                    ? `<p class="muted">現在の階級（${rank.name}）では部下への配布はできません。小隊長以上へ昇進すると仲間へ所持品や金貨を分け与え、忠誠を上げて寝返りを防げます。</p>`
                    : distTargets
                        .map(
                          (g) => `
                          <div class="general-row" style="margin-bottom:6px;">
                            <div class="general-meta">
                              <strong>${g.name}</strong>
                              <span class="muted">忠誠: <strong style="color:${g.loyalty <= 35 ? '#ff7a89' : '#89f3b4'}">${g.loyalty}</strong> / 状態: ${g.status}</span>
                            </div>
                            <div style="display:flex;gap:5px;flex-wrap:wrap;">
                              <button type="button" class="btn btn-sm btn-secondary" data-give-item="${g.id}:medicine">傷薬</button>
                              <button type="button" class="btn btn-sm btn-secondary" data-give-item="${g.id}:rations">兵糧</button>
                              <button type="button" class="btn btn-sm btn-gold" data-give-gold="${g.id}">${TUNING.domestic.goldGiftAmount}G</button>
                            </div>
                          </div>
                        `
                        )
                        .join('')
                }
              </div>
            </div>

            <div class="card">
              <h2>在野武将の登用（費用 ${TUNING.domestic.recruitBaseCost}G）</h2>
              <p class="muted">
                ${
                  canRecruit
                    ? '在野武将を登用すると自勢力の待機武将へ加わり、部隊編成画面で編入できます。'
                    : '在野武将の登用は「部隊長」以上へ昇進するか、君主モードで実行できます。'
                }
              </p>
              ${
                wanderers.length === 0
                  ? '<p class="muted">現在、登用可能な在野武将はいません。</p>'
                  : wanderers
                      .map((g) => {
                        const tr = TROOP_TYPES[g.troopType] || TROOP_TYPES.spear;
                        return `
                          <div class="general-row">
                            <canvas width="40" height="50" data-portrait="${g.spriteKey}"></canvas>
                            <div class="general-meta">
                              <strong>${g.name} <span class="badge">Lv.${g.level}</span></strong>
                              <div class="muted">${g.title} / ${tr.name}(${g.soldiers}体) / 武${g.might} 統${g.leadership} 知${g.intelligence} 魅${g.charm} 体${g.vitality}</div>
                              <div class="growth-row">
                                <span class="muted" style="font-size:10.5px;">成長:</span>
                                ${formatGrowthSummary(g.growthRates)
                                  .map((gr) => `<span class="growth-pill" style="color:${gr.color};">${gr.short}:${gr.grade}</span>`)
                                  .join('')}
                              </div>
                            </div>
                            <button type="button" class="btn btn-sm btn-gold" data-recruit="${g.id}" ${canRecruit ? '' : 'disabled'}>
                              登用 (${TUNING.domestic.recruitBaseCost}G)
                            </button>
                          </div>
                        `;
                      })
                      .join('')
              }
            </div>
          </div>
        </div>
        ${(() => {
          if (!pendingReplace) return '';
          const newEq = EQUIPMENT_CATALOG[pendingReplace.equipId];
          const repGen = state.generals[pendingReplace.generalId];
          if (!newEq || !repGen) return '';
          const slots = repGen.equipment || [];
          return `
            <div class="modal-backdrop" id="equip-replace-modal">
              <div class="modal-card" style="max-width:520px;">
                <div class="modal-header">
                  <h2>装備枠が満杯です（入れ替え選択）</h2>
                  <button type="button" class="btn btn-sm btn-ghost" id="btn-close-replace">✕</button>
                </div>
                <div class="modal-body">
                  <div class="equip-shop-item" style="border-color:var(--accent-gold);">
                    <div><strong>購入予定: ${newEq.name}</strong> <span class="badge badge-gold">${newEq.price}G</span></div>
                    <div style="font-size:11.5px;color:#9ed4ff;">${formatEqStats(newEq.stats)}</div>
                    <div style="font-size:11px;color:#ffe299;">${newEq.effectLabel}</div>
                  </div>
                  <p class="muted" style="margin:0;">
                    <strong>${repGen.name}</strong> のどの装備枠と入れ替えますか？（外した装備はバッグへ戻ります）
                  </p>
                  <div style="display:flex;flex-direction:column;gap:6px;">
                    ${slots
                      .map((oldId, idx) => {
                        const oldEq = EQUIPMENT_CATALOG[oldId];
                        return `
                          <div class="general-row" style="justify-content:space-between;">
                            <div class="general-meta">
                              <strong>枠${idx + 1}: ${oldEq?.name || oldId}</strong>
                              <span class="muted" style="font-size:11px;">${formatEqStats(oldEq?.stats)} / ${oldEq?.effectLabel || ''}</span>
                            </div>
                            <button type="button" class="btn btn-sm btn-gold" data-confirm-replace-slot="${idx}">
                              枠${idx + 1}と入替 (${newEq.price}G)
                            </button>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                  <div class="modal-actions-row">
                    <button type="button" class="btn btn-sm btn-ghost" id="btn-cancel-replace">キャンセル</button>
                  </div>
                </div>
              </div>
            </div>
          `;
        })()}
      </section>
    `;

    root.querySelectorAll('canvas[data-portrait]').forEach((c) => {
      app.atlas.renderPortraitToCanvas(c, c.dataset.portrait, TUNING.visuals.allyOutlineColor);
    });

    root.querySelector('#btn-back-field').addEventListener('click', () => {
      app.sfx.click();
      app.autoSave();
      app.navigate('field');
    });
    root.querySelector('#btn-open-save').addEventListener('click', () => app.openSaveModal());

    root.querySelectorAll('[data-replenish]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = tryReplenishGeneral(state, btn.dataset.replenish);
        feedbackErr = !res.ok;
        feedback = res.ok ? `兵を補充しました（-${res.spent}G）` : res.error;
        if (res.ok) { app.sfx.click(); app.autoSave(); }
        render();
      });
    });

    root.querySelectorAll('[data-buy-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = tryBuyItem(state, btn.dataset.buyItem);
        feedbackErr = !res.ok;
        feedback = res.ok ? `${res.item.name}を購入しました。` : res.error;
        if (res.ok) { app.sfx.click(); app.autoSave(); }
        render();
      });
    });

    root.querySelector('#btn-self-heal').addEventListener('click', () => {
      const res = tryUseMedicineOnSelf(state);
      feedbackErr = !res.ok;
      feedback = res.ok ? '傷薬を使用し全快しました。' : res.error;
      if (res.ok) { app.sfx.click(); app.autoSave(); }
      render();
    });

    root.querySelectorAll('[data-give-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [gid, itemId] = btn.dataset.giveItem.split(':');
        const res = tryDistributeItem(state, gid, itemId);
        feedbackErr = !res.ok;
        feedback = res.ok ? `配布完了！（忠誠 +${res.gain} → ${res.newLoyalty}）` : res.error;
        if (res.ok) { app.sfx.click(); app.autoSave(); }
        render();
      });
    });

    root.querySelectorAll('[data-give-gold]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = tryDistributeGold(state, btn.dataset.giveGold);
        feedbackErr = !res.ok;
        feedback = res.ok ? `金貨を支給しました！（忠誠 +${res.gain} → ${res.newLoyalty}）` : res.error;
        if (res.ok) { app.sfx.click(); app.autoSave(); }
        render();
      });
    });

    root.querySelectorAll('[data-recruit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = tryRecruitGeneral(state, btn.dataset.recruit);
        feedbackErr = !res.ok;
        feedback = res.ok ? `${res.general.name} を登用しました！` : res.error;
        if (res.ok) { app.sfx.capture(); app.autoSave(); }
        render();
      });
    });

    const targetSel = root.querySelector('#equip-target-select');
    if (targetSel) {
      targetSel.addEventListener('change', () => {
        selectedEquipGenId = targetSel.value;
        app.sfx.click();
        render();
      });
    }

    root.querySelectorAll('[data-buy-equip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = tryBuyAndEquipEquipment(state, btn.dataset.buyEquip, selectedEquipGenId);
        if (res.ok) {
          pendingReplace = null;
          feedbackErr = false;
          feedback = `「${res.equipment.name}」を購入し、${res.general.name} へ即装備しました${res.loyaltyGain ? `（配布忠誠+${res.loyaltyGain}）` : ''}！`;
          app.sfx.levelup();
          app.autoSave();
        } else if (res.needsReplace) {
          pendingReplace = { equipId: btn.dataset.buyEquip, generalId: selectedEquipGenId };
          feedbackErr = false;
          feedback = `${res.general.name} の装備枠が満杯です。入れ替える枠を選択してください。`;
          app.sfx.click();
        } else {
          feedbackErr = true;
          feedback = res.error;
        }
        render();
      });
    });

    const replaceModal = root.querySelector('#equip-replace-modal');
    if (replaceModal && pendingReplace) {
      const closeReplace = () => {
        pendingReplace = null;
        app.sfx.click();
        render();
      };
      root.querySelector('#btn-close-replace')?.addEventListener('click', closeReplace);
      root.querySelector('#btn-cancel-replace')?.addEventListener('click', closeReplace);
      replaceModal.addEventListener('click', (e) => {
        if (e.target === replaceModal) closeReplace();
      });
      root.querySelectorAll('[data-confirm-replace-slot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const slotIdx = Number(btn.dataset.confirmReplaceSlot);
          const res = tryBuyAndEquipEquipment(state, pendingReplace.equipId, pendingReplace.generalId, slotIdx);
          pendingReplace = null;
          feedbackErr = !res.ok;
          feedback = res.ok
            ? `枠${slotIdx + 1}の「${res.replacedEquipment?.name || ''}」と入れ替えて「${res.equipment.name}」を購入・装備しました${res.loyaltyGain ? `（配布忠誠+${res.loyaltyGain}）` : ''}！`
            : res.error;
          if (res.ok) {
            app.sfx.levelup();
            app.autoSave();
          }
          render();
        });
      });
    }

    root.querySelectorAll('[data-equip-from-bag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = tryEquipFromBag(state, selectedEquipGenId, btn.dataset.equipFromBag);
        feedbackErr = !res.ok;
        feedback = res.ok
          ? `${res.general.name} に「${res.equipment.name}」を装備しました${res.loyaltyGain ? `（配布忠誠+${res.loyaltyGain}）` : ''}！`
          : res.error;
        if (res.ok) { app.sfx.levelup(); app.autoSave(); }
        render();
      });
    });

    root.querySelectorAll('[data-unequip-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [gid, slotStr] = btn.dataset.unequipSlot.split(':');
        const res = tryUnequipToBag(state, gid, Number(slotStr));
        feedbackErr = !res.ok;
        feedback = res.ok ? `${res.general.name} から「${res.equipment.name}」を外しました。` : res.error;
        if (res.ok) { app.sfx.click(); app.autoSave(); }
        render();
      });
    });
  };

  render();
  const unsub = app.atlas.onChange(() => render());
  return () => unsub();
}
