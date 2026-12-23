// ============================================================================
// Screen: Field Screen (Req 1 skeleton — upgraded with live free-movement Canvas in Req 2)
// ============================================================================

import { getProtagonistRankInfo, getFactionBaseCount } from '../core/state.js';

export function mountFieldScreen(root, app) {
  const { state } = app;
  const rank = getProtagonistRankInfo(state);
  const myFaction = state.factions[state.playerFactionId];
  const myBases = getFactionBaseCount(state, state.playerFactionId);
  const totalBases = Object.keys(state.bases).length;

  root.innerHTML = `
    <section class="panel-screen" data-screen="field">
      <header class="top-bar">
        <div class="top-bar-group">
          <span class="stat-chip">第 <strong>${state.day}</strong> 日</span>
          <span class="stat-chip">勢力: <strong>${myFaction.name}</strong> (${myBases}/${totalBases}拠点)</span>
          <span class="stat-chip">立場: <strong>${rank.name}</strong></span>
          <span class="stat-chip">個人金: <strong>${state.protagonist.personalGold}G</strong></span>
          <span class="stat-chip">勢力資金: <strong>${myFaction.treasury}G</strong></span>
        </div>
        <div class="top-bar-group">
          <button type="button" class="btn btn-sm btn-secondary" id="nav-formation">部隊編成</button>
          <button type="button" class="btn btn-sm btn-secondary" id="nav-domestic">内政</button>
          <button type="button" class="btn btn-sm btn-primary" id="nav-battle">模擬合戦</button>
          <button type="button" class="btn btn-sm btn-ghost" id="nav-save">セーブ</button>
          <button type="button" class="btn btn-sm btn-ghost" id="nav-title">タイトル</button>
        </div>
      </header>
      <div class="panel-body">
        <div class="card">
          <h2>フィールド（骨格・画面遷移フェーズ）</h2>
          <p class="muted">
            現在のモード: <strong>${state.mode === 'king' ? '君主モード' : '主人公モード'}</strong>。
            ここから各画面（部隊編成・内政・合戦・セーブ管理・タイトル）へ遷移できます。
            次の要求2でリアルタイム自由移動マップを実装します。
          </p>
        </div>
      </div>
    </section>
  `;

  root.querySelector('#nav-formation').addEventListener('click', () => app.navigate('formation'));
  root.querySelector('#nav-domestic').addEventListener('click', () => app.navigate('domestic'));
  root.querySelector('#nav-battle').addEventListener('click', () => app.navigate('battle'));
  root.querySelector('#nav-save').addEventListener('click', () => app.openSaveModal());
  root.querySelector('#nav-title').addEventListener('click', () => app.navigate('title'));

  return () => {};
}
