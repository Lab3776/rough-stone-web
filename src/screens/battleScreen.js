// ============================================================================
// Screen: Battle Screen (Req 3 contact transition bridge — full 55v55 in Req 4)
// ============================================================================

import { applyFieldKnockback } from '../sim/fieldSim.js';

export function mountBattleScreen(root, app) {
  const { state } = app;
  const b = state.activeBattle || {
    allySquadId: state.selectedSquadId,
    enemySquadId: 'sq_crimson_1',
    isMock: true,
  };
  const ally = state.squads[b.allySquadId];
  const enemy = state.squads[b.enemySquadId];

  root.innerHTML = `
    <section class="panel-screen" data-screen="battle">
      <header class="top-bar">
        <div class="top-bar-group">
          <button type="button" class="btn btn-sm btn-primary" id="btn-back-field">← フィールドへ戻る</button>
          <span class="stat-chip">合戦: <strong>${ally?.name || '味方'}</strong> vs <strong>${enemy?.name || '敵'}</strong></span>
        </div>
      </header>
      <div class="panel-body">
        <div class="card">
          <h2>敵部隊と接触し合戦へ遷移しました</h2>
          <p class="muted">
            味方: ${ally?.name || '-'} ／ 敵: ${enemy?.name || '-'}<br>
            次の要求4で55対55リアルタイム合戦・左下→右上進軍・三すくみ・モバレ式操作を実装します。
          </p>
        </div>
      </div>
    </section>
  `;

  root.querySelector('#btn-back-field').addEventListener('click', () => {
    if (ally && enemy && !b.isMock) {
      applyFieldKnockback(ally, enemy, 0.2);
    }
    state.activeBattle = null;
    app.navigate('field');
  });
  return () => {};
}
