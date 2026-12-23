// ============================================================================
// Screen: Formation Screen (Req 1 shell — full logic in Req 6)
// ============================================================================

import { getSquadCostCap, getSquadCurrentCost, getProtagonistRankInfo } from '../core/state.js';
import { TROOP_TYPES } from '../data/worldData.js';

export function mountFormationScreen(root, app) {
  const { state } = app;
  const squad = state.squads[state.selectedSquadId] || Object.values(state.squads)[0];
  const rank = getProtagonistRankInfo(state);
  const cost = getSquadCurrentCost(state, squad);
  const cap = getSquadCostCap(state, squad);

  root.innerHTML = `
    <section class="panel-screen" data-screen="formation">
      <header class="top-bar">
        <div class="top-bar-group">
          <button type="button" class="btn btn-sm btn-primary" id="btn-back-field">← フィールドへ戻る</button>
          <span class="stat-chip">部隊編成: <strong>${squad.name}</strong></span>
          <span class="stat-chip">コスト: <strong>${cost} / ${cap}</strong></span>
          <span class="stat-chip">権限: <strong>${rank.name}</strong></span>
        </div>
        <div class="top-bar-group">
          <button type="button" class="btn btn-sm btn-ghost" id="btn-open-save">セーブ</button>
        </div>
      </header>
      <div class="panel-body">
        <div class="card">
          <h2>所属武将 (${squad.generalIds.length} / 5)</h2>
          <p class="muted">${rank.desc}</p>
          ${squad.generalIds
            .map((gid) => {
              const g = state.generals[gid];
              const tr = TROOP_TYPES[g.troopType];
              return `<div class="general-row">
                <strong>${g.name}</strong>
                <span class="badge">${tr.name} ${g.soldiers}/${tr.maxCount}</span>
                <span class="muted">得意: ${TROOP_TYPES[g.preferredTroop].name} / コスト ${tr.cost}</span>
              </div>`;
            })
            .join('')}
        </div>
      </div>
    </section>
  `;

  root.querySelector('#btn-back-field').addEventListener('click', () => app.navigate('field'));
  root.querySelector('#btn-open-save').addEventListener('click', () => app.openSaveModal());
  return () => {};
}
