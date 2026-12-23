// ============================================================================
// Screen: Ending Screen (3 End Conditions: Protagonist Death / Allied Unification / Enemy Unification)
// ============================================================================

import { getProtagonistRankInfo } from '../core/state.js';

export function mountEndingScreen(root, app) {
  const { state } = app;
  const ending = state.ending || {
    type: 'allied_unification',
    title: '戦乱の終結',
    summary: '物語は一つの結末を迎えた。',
    day: state.day,
  };
  const rank = getProtagonistRankInfo(state);
  const protag = state.generals[state.protagonist.generalId];

  const badgeClass =
    ending.type === 'allied_unification'
      ? 'badge-green'
      : ending.type === 'enemy_unification'
      ? 'badge-red'
      : 'badge-gold';

  const typeLabel =
    ending.type === 'protagonist_dead'
      ? '結末：主人公の死'
      : ending.type === 'allied_unification'
      ? '結末：仕える勢力の全国統一'
      : '結末：敵勢力の全国統一（敗北）';

  root.innerHTML = `
    <section class="title-screen" data-screen="ending" data-ending-type="${ending.type}">
      <div class="title-card">
        <span class="badge ${badgeClass}">${typeLabel}</span>
        <h1 style="margin:0;">${ending.title}</h1>
        <p class="muted" style="font-size:14px;">${ending.summary}</p>
        <div class="card">
          <h3>記録（第 ${ending.day} 日）</h3>
          <p class="muted">
            主人公: ${protag ? protag.name : '-'}（最終階級: ${rank.name} / 状態: ${protag ? protag.status : '-'}）<br>
            功績: ${state.protagonist.merit} / 君主評価: ${state.protagonist.evaluation} / 個人財産: ${state.protagonist.personalGold}G / 合戦回数: ${state.battleCount}回
          </p>
        </div>
        <div class="title-actions">
          <button type="button" class="btn btn-primary" id="btn-ending-title">タイトルへ戻る</button>
          <button type="button" class="btn btn-secondary" id="btn-ending-new">もう一度最初から</button>
        </div>
      </div>
    </section>
  `;

  root.querySelector('#btn-ending-title').addEventListener('click', () => app.navigate('title'));
  root.querySelector('#btn-ending-new').addEventListener('click', () => app.startNewGame(state.mode));
  return () => {};
}
