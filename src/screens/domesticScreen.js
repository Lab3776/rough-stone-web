// ============================================================================
// Screen: Domestic Affairs Screen (Req 7)
// Base income overview, personal vs faction wallet separation, troop replenish,
// item purchase & rank-gated distribution, wandering general recruitment.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { TROOP_TYPES, ITEMS } from '../data/worldData.js';
import { getProtagonistRankInfo } from '../core/state.js';
import { formatGrowthSummary } from '../core/stats.js';
import {
  getFactionIncomePerCycle,
  isAtAlliedBase,
  getReplenishableGenerals,
  getDistributionTargets,
  getReplenishCost,
  tryReplenishGeneral,
  tryBuyItem,
  tryUseMedicineOnSelf,
  tryDistributeItem,
  tryDistributeGold,
  canRecruitWanderer,
  tryRecruitGeneral,
} from '../sim/domesticSim.js';

export function mountDomesticScreen(root, app) {
  const { state } = app;
  let feedback = '';
  let feedbackErr = false;

  const render = () => {
    const rank = getProtagonistRankInfo(state);
    const faction = state.factions[state.playerFactionId];
    const alliedBases = Object.values(state.bases).filter((b) => b.owner === state.playerFactionId);
    const totalIncome = getFactionIncomePerCycle(state, state.playerFactionId);
    const atBase = isAtAlliedBase(state);
    const replenishable = getReplenishableGenerals(state);
    const distTargets = getDistributionTargets(state);
    const wanderers = Object.values(state.generals).filter((g) => g.factionId === null);
    const canRecruit = canRecruitWanderer(state);
    const salary = TUNING.domestic.personalSalaryByRank[Math.max(0, Math.min(3, state.protagonist.rank))] || 35;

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
                        <div class="stat-five-row" data-dom-stats="${g.id}">
                          <span class="stat-tag stat-might">武<strong>${g.might}</strong></span>
                          <span class="stat-tag stat-lead">統<strong>${g.leadership}</strong></span>
                          <span class="stat-tag stat-int">知<strong>${g.intelligence}</strong></span>
                          <span class="stat-tag stat-charm">魅<strong>${g.charm}</strong></span>
                          <span class="stat-tag stat-vit">体<strong>${g.vitality}</strong></span>
                        </div>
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
                ${TUNING.field.incomeIntervalDays}日ごとに拠点合計 <strong>+${totalIncome}G</strong> が勢力資金へ、主人公へ個人俸禄 <strong>+${salary}G</strong> が支給されます。拠点を制圧すると収入と補充拠点が増えます。
              </p>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${alliedBases
                  .map((b) => `<span class="stat-chip">${b.name}: <strong>+${b.income}G</strong></span>`)
                  .join('')}
              </div>
            </div>
          </div>

          <!-- Column 2: Personal Items, Distribution & Wandering General Recruitment -->
          <div style="display:flex;flex-direction:column;gap:14px;">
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
  };

  render();
  const unsub = app.atlas.onChange(() => render());
  return () => unsub();
}
