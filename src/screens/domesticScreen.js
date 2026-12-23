// ============================================================================
// Screen: Domestic Screen (Req 1 shell — full economy/replenish/recruit in Req 7)
// ============================================================================

import { getProtagonistRankInfo } from '../core/state.js';

export function mountDomesticScreen(root, app) {
  const { state } = app;
  const base = state.bases[state.activeBaseId] || Object.values(state.bases)[0];
  const faction = state.factions[state.playerFactionId];
  const rank = getProtagonistRankInfo(state);

  root.innerHTML = `
    <section class="panel-screen" data-screen="domestic">
      <header class="top-bar">
        <div class="top-bar-group">
          <button type="button" class="btn btn-sm btn-primary" id="btn-back-field">← フィールドへ戻る</button>
          <span class="stat-chip">拠点内政: <strong>${base.name}</strong></span>
          <span class="stat-chip">個人金: <strong>${state.protagonist.personalGold}G</strong></span>
          <span class="stat-chip">勢力資金: <strong>${faction.treasury}G</strong></span>
        </div>
        <div class="top-bar-group">
          <button type="button" class="btn btn-sm btn-ghost" id="btn-open-save">セーブ</button>
        </div>
      </header>
      <div class="panel-body">
        <div class="card">
          <h2>${base.name}（収入 ${base.income}G / 立場: ${rank.name}）</h2>
          <p class="muted">要求7で個人の所持金・所持品と勢力資金の分離、兵の補充、在野武将の登用を実装します。</p>
        </div>
      </div>
    </section>
  `;

  root.querySelector('#btn-back-field').addEventListener('click', () => app.navigate('field'));
  root.querySelector('#btn-open-save').addEventListener('click', () => app.openSaveModal());
  return () => {};
}
