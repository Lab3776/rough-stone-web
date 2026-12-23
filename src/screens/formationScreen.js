// ============================================================================
// Screen: Squad Formation Screen (Req 6)
// 5 general slots, troop swap, cost cap display/validation, rank vs king scope.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { TROOP_TYPES, EQUIPMENT_CATALOG, ROLES } from '../data/worldData.js';
import { getSquadCostCap, getSquadCurrentCost, getProtagonistRankInfo } from '../core/state.js';
import {
  formatGrowthSummary,
  applyManualStatAllocation,
  computeSoldierStatsForGeneral,
  getEffectiveGeneralStats,
  STAT_KEYS,
  STAT_META,
} from '../core/stats.js';
import {
  getEditableSquadIds,
  canEditGeneralInSquad,
  canModifySquadRoster,
  tryChangeGeneralTroop,
  tryRemoveGeneralFromSquad,
  tryAddGeneralToSquad,
} from '../sim/formationSim.js';

export function mountFormationScreen(root, app) {
  const { state } = app;
  const editableIds = getEditableSquadIds(state);
  let viewingSquadId = editableIds.includes(state.selectedSquadId)
    ? state.selectedSquadId
    : editableIds[0] || Object.keys(state.squads)[0];
  let feedbackMsg = '';
  let feedbackIsErr = false;

  const render = () => {
    const rank = getProtagonistRankInfo(state);
    const alliedSquads = Object.values(state.squads).filter((s) => s.factionId === state.playerFactionId);
    const squad = state.squads[viewingSquadId] || alliedSquads[0];
    const cost = getSquadCurrentCost(state, squad);
    const cap = getSquadCostCap(state, squad);
    const isOver = cost > cap;
    const canRoster = canModifySquadRoster(state, squad);

    const reserveGenerals = Object.values(state.generals).filter(
      (g) => g.factionId === state.playerFactionId && !g.squadId && g.status === 'alive'
    );

    root.innerHTML = `
      <section class="panel-screen" data-screen="formation">
        <header class="top-bar">
          <div class="top-bar-group">
            <button type="button" class="btn btn-sm btn-primary" id="btn-back-field">← フィールドへ戻る</button>
            <span class="stat-chip">モード: <strong>${state.mode === 'king' ? '君主（全軍編成可）' : `主人公（${rank.name}）`}</strong></span>
            <span class="stat-chip" id="formation-cost-chip">
              コスト: <strong style="color:${isOver ? '#ff6b7a' : '#7ef3b0'}">${cost} / ${cap}</strong>
            </span>
            <span class="stat-chip">武将枠: <strong>${squad.generalIds.length} / ${TUNING.battle.maxGeneralsPerSquad}</strong></span>
          </div>
          <div class="top-bar-group">
            <button type="button" class="btn btn-sm btn-ghost" id="btn-open-save">セーブ</button>
          </div>
        </header>

        <div class="panel-body panel-cols-2">
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <h2>部隊選択・所属武将（最大5枠）</h2>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${alliedSquads
                  .map((s) => {
                    const editable = editableIds.includes(s.id);
                    return `<button type="button" class="btn btn-sm ${s.id === squad.id ? 'btn-active' : 'btn-ghost'}" data-select-squad="${s.id}">
                      ${s.name}${editable ? '' : ' 🔒'}
                    </button>`;
                  })
                  .join('')}
              </div>
            </div>

            <p class="muted" style="margin:0;">
              ${rank.desc}（コスト上限は部隊最高の統率力・魅力で決定。相性: 槍＞騎馬＞弓＞槍 ／ 重装は物理・弓に強く魔道に弱 ／ 魔道は重装に強く騎馬に弱）
            </p>

            ${
              feedbackMsg
                ? `<div class="status-pill ${feedbackIsErr ? 'status-err' : 'status-ok'}" id="formation-feedback">${feedbackMsg}</div>`
                : `<div id="formation-feedback" class="hidden"></div>`
            }

            <div style="display:flex;flex-direction:column;gap:8px;">
              ${squad.generalIds
                .map((gid, idx) => {
                  const g = state.generals[gid];
                  const tr = TROOP_TYPES[g.troopType] || TROOP_TYPES.spear;
                  const pref = TROOP_TYPES[g.preferredTroop] || TROOP_TYPES.spear;
                  const rPrimary = ROLES[g.primaryRole] || ROLES.fighter;
                  const rSecondary = ROLES[g.secondaryRole] || ROLES.tank;
                  const soldierStats = computeSoldierStatsForGeneral(g, tr);
                  const editable = canEditGeneralInSquad(state, squad, gid, idx);
                  const matched = g.troopType === g.preferredTroop;
                  const statusLabel =
                    g.status === 'alive'
                      ? ''
                      : g.status === 'injured'
                      ? `<span class="badge badge-red">負傷(${g.injuryDays}日)</span>`
                      : `<span class="badge badge-red">${g.status === 'captured' ? '捕縛中' : '戦死'}</span>`;

                  return `
                    <div class="general-row ${g.isProtagonist ? 'protagonist' : ''} ${editable ? '' : 'locked'}" data-general-id="${gid}">
                      <canvas width="44" height="54" data-portrait="${g.spriteKey}"></canvas>
                      <div class="general-meta">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <strong>${g.name}</strong>
                          <span class="badge">Lv.${g.level}</span>
                          ${g.isProtagonist ? '<span class="badge badge-gold">主人公</span>' : ''}
                          <span class="role-chip-pair" data-role-tags="${gid}" title="主ロール: ${rPrimary.desc} / 副ロール: ${rSecondary.desc}">
                            <span class="role-tag" style="border-color:${rPrimary.color};color:${rPrimary.color};">主:${rPrimary.name}</span>
                            <span class="role-tag role-sub" style="border-color:${rSecondary.color};color:${rSecondary.color};">副:${rSecondary.name}</span>
                          </span>
                          ${matched ? '<span class="badge badge-green">得意一致!</span>' : `<span class="badge">得意:${pref.name}</span>`}
                          ${statusLabel}
                        </div>
                        ${(() => {
                          const eff = getEffectiveGeneralStats(g);
                          const fmt = (k, cls) =>
                            `<span class="stat-tag ${cls}">${STAT_META[k].short}<strong>${eff[k]}</strong>${eff.eqStats[k] ? `<small style="color:#ffe285;">(+${eff.eqStats[k]})</small>` : ''}</span>`;
                          return `<div class="stat-five-row" data-stats-5="${gid}">
                            ${fmt('might', 'stat-might')}
                            ${fmt('leadership', 'stat-lead')}
                            ${fmt('intelligence', 'stat-int')}
                            ${fmt('charm', 'stat-charm')}
                            ${fmt('vitality', 'stat-vit')}
                            <span class="muted" style="font-size:11px;">兵${g.soldiers}/${tr.maxCount} | 好戦${g.aggression} 忠誠${g.loyalty}</span>
                          </div>`;
                        })()}
                        ${
                          (g.equipment || []).length > 0
                            ? `<div class="growth-row" data-formation-equip="${gid}">
                                <span class="muted" style="font-size:10.5px;">装備(${g.equipment.length}/${TUNING.domestic.equipmentMaxSlots}):</span>
                                ${g.equipment
                                  .map((eid) => `<span class="badge badge-gold">${EQUIPMENT_CATALOG[eid]?.name || eid}</span>`)
                                  .join('')}
                              </div>`
                            : ''
                        }
                        <div class="growth-row" data-growth-rates="${gid}" title="レベルアップ時の能力成長率（FE式）">
                          <span class="muted" style="font-size:11px;">成長傾向:</span>
                          ${formatGrowthSummary(g.growthRates)
                            .map(
                              (gr) =>
                                `<span class="growth-pill" style="color:${gr.color};" title="${gr.name}成長率 ${gr.rate}%">${gr.short}:${gr.grade}<small>(${gr.rate}%)</small></span>`
                            )
                            .join('')}
                        </div>
                        <div class="muted" style="font-size:11px;">性格: ${g.personality} / 武将 HP:${g.maxHp} 攻:${g.atk} 防:${g.def}</div>
                        <div class="muted" style="font-size:11px;color:#9ed4ff;" data-soldier-stats="${gid}">
                          指揮兵(${tr.name}・統率連動): HP ${soldierStats.hp} / 攻 ${soldierStats.atk} / 防 ${soldierStats.def}
                        </div>
                        ${
                          g.isProtagonist && (g.unspentStatPoints || 0) > 0
                            ? `<div class="alloc-inline-box" data-formation-alloc="${gid}">
                                <span class="badge badge-gold">未割り振り ${g.unspentStatPoints}pt</span>
                                ${STAT_KEYS.map(
                                  (k) =>
                                    `<button type="button" class="btn btn-sm btn-gold" data-form-alloc="${k}">${STAT_META[k].short}+1</button>`
                                ).join('')}
                              </div>`
                            : ''
                        }
                      </div>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <select class="ui-select" data-troop-select="${gid}" ${editable ? '' : 'disabled'}>
                          ${Object.values(TROOP_TYPES)
                            .map(
                              (t) =>
                                `<option value="${t.id}" ${t.id === g.troopType ? 'selected' : ''}>${t.name} (コスト${t.cost}/上限${t.maxCount})</option>`
                            )
                            .join('')}
                        </select>
                        ${
                          !editable
                            ? '<span class="badge">階級制限🔒</span>'
                            : canRoster && !(state.mode === 'protagonist' && g.isProtagonist)
                            ? `<button type="button" class="btn btn-sm btn-danger" data-remove-gen="${gid}">外す</button>`
                            : ''
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>

          <div class="card">
            <h2>待機中の自勢力武将（${reserveGenerals.length}名）</h2>
            <p class="muted">
              ${
                canRoster
                  ? '空き枠（最大5名）とコスト上限の範囲内で部隊へ編入できます。'
                  : '現在の階級（足軽組頭）では部隊への武将編入・解任はできません。小隊長以上へ昇進するか、君主モードで操作可能です。'
              }
            </p>
            ${
              reserveGenerals.length === 0
                ? '<p class="muted">現在、待機中の自勢力武将はいません（内政の「登用」で在野武将を仲間にできます）。</p>'
                : reserveGenerals
                    .map((g) => {
                      const tr = TROOP_TYPES[g.troopType] || TROOP_TYPES.spear;
                      return `
                        <div class="general-row">
                          <canvas width="42" height="52" data-portrait="${g.spriteKey}"></canvas>
                          <div class="general-meta">
                            <strong>${g.name} <span class="badge">Lv.${g.level}</span></strong>
                            <div class="muted">${tr.name} (コスト${tr.cost}) / 兵${g.soldiers}/${tr.maxCount} / 武${g.might} 統${g.leadership} 知${g.intelligence} 魅${g.charm} 体${g.vitality}</div>
                            <div class="growth-row">${formatGrowthSummary(g.growthRates)
                              .map((gr) => `<span class="growth-pill" style="color:${gr.color};">${gr.short}:${gr.grade}</span>`)
                              .join('')}</div>
                          </div>
                          <button type="button" class="btn btn-sm btn-primary" data-add-gen="${g.id}" ${canRoster ? '' : 'disabled'}>
                            部隊へ編入
                          </button>
                        </div>
                      `;
                    })
                    .join('')
            }

            <div class="card" id="troop-matchup-chart" style="background:rgba(12,18,30,0.65);margin-top:8px;">
              <h3>兵種5種・相性表とコスト一覧</h3>
              <div class="matchup-summary">
                <span><strong>基本三すくみ:</strong> 槍 ＞ 騎馬 ＞ 弓 ＞ 槍</span>
                <span><strong>重装兵:</strong> 物理・弓に強（被ダメ軽減） ／ 魔道に弱</span>
                <span><strong>魔道兵:</strong> 重装に大ダメージ（1.62倍） ／ 騎馬に弱</span>
              </div>
              <div class="muted" style="line-height:1.65;">
                ${Object.values(TROOP_TYPES)
                  .map((t) => `<strong>${t.name}</strong> (コスト${t.cost}, 最大${t.maxCount}体): ${t.desc}`)
                  .join('<br>')}
              </div>
              <div style="border-top:1px solid var(--border-subtle);padding-top:6px;">
                <strong style="font-size:12px;">ロール6種（主＋副の複合タグ）</strong>
                <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;">
                  ${Object.values(ROLES)
                    .map(
                      (r) =>
                        `<span class="role-tag" style="border-color:${r.color};color:${r.color};" title="${r.desc}">${r.name}</span>`
                    )
                    .join('')}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    `;

    // Render cropped portraits from sprite-sheet.webp
    root.querySelectorAll('canvas[data-portrait]').forEach((c) => {
      app.atlas.renderPortraitToCanvas(c, c.dataset.portrait, TUNING.visuals.allyOutlineColor);
    });

    // Events
    root.querySelector('#btn-back-field').addEventListener('click', () => {
      app.sfx.click();
      app.autoSave();
      app.navigate('field');
    });
    root.querySelector('#btn-open-save').addEventListener('click', () => app.openSaveModal());

    root.querySelectorAll('[data-select-squad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.sfx.click();
        viewingSquadId = btn.dataset.selectSquad;
        if (editableIds.includes(viewingSquadId)) {
          state.selectedSquadId = viewingSquadId;
        }
        feedbackMsg = '';
        render();
      });
    });

    root.querySelectorAll('[data-troop-select]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const gid = sel.dataset.troopSelect;
        const res = tryChangeGeneralTroop(state, squad.id, gid, sel.value);
        if (res.ok) {
          app.sfx.click();
          feedbackIsErr = false;
          feedbackMsg = `兵種を変更しました（コスト ${res.cost} / ${res.cap}${res.matchedPreferred ? '・得意兵種ボーナス!' : ''}）`;
          app.autoSave();
        } else {
          app.sfx.hit();
          feedbackIsErr = true;
          feedbackMsg = res.error;
        }
        render();
      });
    });

    root.querySelectorAll('[data-remove-gen]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = tryRemoveGeneralFromSquad(state, squad.id, btn.dataset.removeGen);
        feedbackIsErr = !res.ok;
        feedbackMsg = res.ok ? '武将を待機へ外しました。' : res.error;
        if (res.ok) { app.sfx.click(); app.autoSave(); }
        render();
      });
    });

    root.querySelectorAll('[data-add-gen]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = tryAddGeneralToSquad(state, squad.id, btn.dataset.addGen);
        feedbackIsErr = !res.ok;
        feedbackMsg = res.ok ? `武将を編入しました（コスト ${res.cost} / ${res.cap}）` : res.error;
        if (res.ok) { app.sfx.click(); app.autoSave(); }
        render();
      });
    });

    root.querySelectorAll('[data-form-alloc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const protag = state.generals[state.protagonist.generalId];
        const res = applyManualStatAllocation(protag, btn.dataset.formAlloc);
        feedbackIsErr = !res.ok;
        feedbackMsg = res.ok
          ? `${protag.name} の ${res.statName} を +${res.gain} 伸ばしました（現在 ${res.newValue}）`
          : res.error;
        if (res.ok) { app.sfx.levelup(); app.autoSave(); }
        render();
      });
    });
  };

  render();
  const unsub = app.atlas.onChange(() => render());
  return () => unsub();
}
