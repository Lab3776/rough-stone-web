// ============================================================================
// Screen: Title Screen
// Mode selection (Protagonist / King), Continue, New Game, Save status badge.
// ============================================================================

import { checkStorageAvailability, hasSavedGame } from '../core/save.js';
import { TUNING } from '../config/tuning.js';

export function mountTitleScreen(root, app) {
  let selectedMode = 'protagonist';
  const storage = checkStorageAvailability();
  const hasSave = hasSavedGame();

  root.innerHTML = `
    <section class="title-screen" data-screen="title">
      <div class="title-card">
        <div class="title-hero">
          <div class="title-heading">
            <h1>Rough Stone</h1>
            <p class="title-sub">
              55対55リアルタイム合戦 × 自由移動フィールド × 無名の一武将の生存記
            </p>
          </div>
          <div class="sprite-strip" id="title-sprite-strip" title="見本スプライト（sprite-sheet.webp 切り抜き）">
            <canvas width="46" height="58" data-spr="silver_knight" data-outline="ally"></canvas>
            <canvas width="46" height="58" data-spr="blonde_lancer" data-outline="ally"></canvas>
            <canvas width="46" height="58" data-spr="soldier_cavalry" data-outline="ally"></canvas>
            <canvas width="46" height="58" data-spr="dark_knight" data-outline="enemy"></canvas>
            <canvas width="46" height="58" data-spr="viking_axe" data-outline="enemy"></canvas>
          </div>
        </div>

        <div class="mode-grid">
          <button type="button" class="mode-card selected" id="mode-protagonist" data-mode="protagonist">
            <h3>
              <span>主人公モード</span>
              <span class="badge badge-gold">推奨</span>
            </h3>
            <p>
              名もなき雑魚の一武将として戦争に駆り出される。個人の所持金・所持品・階級制約のもとで生き延びよ。終了条件は「主人公の死」か「全国統一」。
            </p>
          </button>
          <button type="button" class="mode-card" id="mode-king" data-mode="king">
            <h3>
              <span>君主モード</span>
              <span class="badge">全体統括</span>
            </h3>
            <p>
              蒼鉄王国の君主として全部隊・勢力資金・全拠点の内政と編成を直接指揮する王道スタイル。
            </p>
          </button>
        </div>

        <div class="title-actions">
          <button type="button" class="btn btn-primary" id="btn-new-game">新しく始める</button>
          <button type="button" class="btn btn-gold" id="btn-continue-game" ${hasSave ? '' : 'disabled'}>
            続きから再開
          </button>
          <button type="button" class="btn btn-secondary" id="btn-title-save-mgr">
            セーブ管理（書き出し/読込）
          </button>
        </div>

        <div class="title-footer">
          <span class="status-pill ${storage.available ? 'status-ok' : 'status-err'}" id="title-storage-badge">
            ${storage.available ? '保存可 (localStorage)' : '保存不可: ' + storage.reason}
          </span>
          <span>Save Format v${TUNING.meta.saveVersion} / PCマウス・スマホタッチ対応</span>
        </div>
      </div>
    </section>
  `;

  const renderSprites = () => {
    const canvases = root.querySelectorAll('#title-sprite-strip canvas');
    canvases.forEach((c) => {
      const key = c.dataset.spr;
      const color = c.dataset.outline === 'ally' ? TUNING.visuals.allyOutlineColor : TUNING.visuals.enemyOutlineColor;
      app.atlas.renderPortraitToCanvas(c, key, color);
    });
  };
  renderSprites();
  const unsubAtlas = app.atlas.onChange(() => renderSprites());

  const modeBtns = root.querySelectorAll('.mode-card');
  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      app.sfx.click();
      selectedMode = btn.dataset.mode;
      modeBtns.forEach((b) => b.classList.toggle('selected', b === btn));
    });
  });

  root.querySelector('#btn-new-game').addEventListener('click', () => {
    app.sfx.click();
    app.startNewGame(selectedMode);
  });

  root.querySelector('#btn-continue-game').addEventListener('click', () => {
    app.sfx.click();
    app.loadSavedGame();
  });

  root.querySelector('#btn-title-save-mgr').addEventListener('click', () => {
    app.sfx.click();
    app.openSaveModal();
  });

  return () => {
    unsubAtlas();
  };
}
