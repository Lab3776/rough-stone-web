// ============================================================================
// Screen: Battle Screen (Req 1 shell — full 55v55 + MOBA controls in Req 4)
// ============================================================================

export function mountBattleScreen(root, app) {
  root.innerHTML = `
    <section class="panel-screen" data-screen="battle">
      <header class="top-bar">
        <div class="top-bar-group">
          <button type="button" class="btn btn-sm btn-primary" id="btn-back-field">← フィールドへ戻る</button>
          <span class="stat-chip">合戦画面（骨格フェーズ）</span>
        </div>
      </header>
      <div class="panel-body">
        <div class="card">
          <h2>合戦プレースホルダー（要求4で55対55実装）</h2>
          <p class="muted">左下（味方・青輪郭）から右上（敵・赤輪郭）へ攻めるドラゴンフォース×モバレ式合戦を要求4で実装します。</p>
        </div>
      </div>
    </section>
  `;

  root.querySelector('#btn-back-field').addEventListener('click', () => app.navigate('field'));
  return () => {};
}
