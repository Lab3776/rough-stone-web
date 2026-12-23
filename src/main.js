// ============================================================================
// Rough Stone - Application Entry & Screen Router
// ============================================================================

import { createInitialState, pushLog } from './core/state.js';
import { applyBattleResultToState } from './sim/battleResolution.js';
import {
  checkStorageAvailability,
  saveToLocalStorage,
  loadFromLocalStorage,
  clearLocalStorageSave,
  serializeState,
  parseSaveJson,
} from './core/save.js';
import { sfx } from './core/sfx.js';
import { SpriteAtlas } from './render/spriteRenderer.js';
import { mountTitleScreen } from './screens/titleScreen.js';
import { mountFieldScreen } from './screens/fieldScreen.js';
import { mountFormationScreen } from './screens/formationScreen.js';
import { mountBattleScreen } from './screens/battleScreen.js';
import { mountDomesticScreen } from './screens/domesticScreen.js';
import { mountEndingScreen } from './screens/endingScreen.js';

const SCREEN_MOUNTERS = {
  title: mountTitleScreen,
  field: mountFieldScreen,
  formation: mountFormationScreen,
  battle: mountBattleScreen,
  domestic: mountDomesticScreen,
  ending: mountEndingScreen,
};

class RoughStoneApp {
  constructor() {
    this.screenRoot = document.getElementById('screen-root');
    this.toastContainer = document.getElementById('toast-container');
    this.spriteBanner = document.getElementById('sprite-error-banner');
    this.spriteBannerText = document.getElementById('sprite-error-text');
    this.saveModal = document.getElementById('save-modal');
    this.helpModal = document.getElementById('help-modal');

    this.atlas = new SpriteAtlas();
    this.sfx = sfx;
    this.state = null;
    this.currentScreen = 'title';
    this.unmountCurrent = null;

    this._bindGlobalUi();
    this._setupSpriteMonitor();
  }

  _bindGlobalUi() {
    document.getElementById('btn-sprite-retry').addEventListener('click', () => {
      this.atlas.load(true);
    });

    document.getElementById('btn-close-save-modal').addEventListener('click', () => {
      this.closeSaveModal();
    });

    this.saveModal.addEventListener('click', (e) => {
      if (e.target === this.saveModal) this.closeSaveModal();
    });

    document.getElementById('btn-close-help-modal').addEventListener('click', () => {
      this.closeHelpModal();
    });
    this.helpModal.addEventListener('click', (e) => {
      if (e.target === this.helpModal) this.closeHelpModal();
    });

    const feedback = document.getElementById('save-modal-feedback');
    const textarea = document.getElementById('save-json-textarea');

    document.getElementById('btn-modal-save').addEventListener('click', () => {
      if (!this.state) {
        feedback.textContent = '進行中のゲームがありません。先にゲームを開始してください。';
        return;
      }
      const res = saveToLocalStorage(this.state);
      if (res.ok) {
        feedback.textContent = `ローカル保存完了 (${res.bytes} bytes)`;
        this.toast('ゲームを保存しました');
        if (this.currentScreen === 'title') this.renderScreen();
      } else {
        feedback.textContent = res.error;
      }
    });

    document.getElementById('btn-modal-load').addEventListener('click', () => {
      const res = loadFromLocalStorage();
      if (res.ok) {
        this.state = res.state;
        this.sfx.muted = Boolean(this.state.sfxMuted);
        feedback.textContent = `読込成功 (v${res.version})`;
        this.closeSaveModal();
        this.navigate(this.state.screen || 'field');
        this.toast('セーブデータを読み込みました');
      } else {
        feedback.textContent = res.error;
      }
    });

    document.getElementById('btn-modal-download').addEventListener('click', () => {
      if (!this.state) {
        feedback.textContent = '書き出すゲーム状態がありません。';
        return;
      }
      const raw = serializeState(this.state);
      textarea.value = raw;
      try {
        const blob = new Blob([raw], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `rough-stone-save-day${this.state.day}.json`;
        a.click();
        URL.revokeObjectURL(url);
        feedback.textContent = 'JSONファイルを書き出しました（テキスト欄にも表示済み）。';
      } catch {
        feedback.textContent = 'テキスト欄にJSONを出力しました。コピーして保存してください。';
      }
    });

    document.getElementById('btn-modal-fill-export').addEventListener('click', () => {
      if (!this.state) {
        feedback.textContent = '進行中のゲームがありません。';
        return;
      }
      textarea.value = serializeState(this.state);
      feedback.textContent = '現在の状態をJSON欄へ出力しました。';
    });

    document.getElementById('btn-modal-import-json').addEventListener('click', () => {
      const res = parseSaveJson(textarea.value.trim());
      if (!res.ok) {
        feedback.textContent = res.error;
        return;
      }
      this.state = res.state;
      this.sfx.muted = Boolean(this.state.sfxMuted);
      saveToLocalStorage(this.state);
      feedback.textContent = `JSON読み込み成功 (v${res.version})`;
      this.closeSaveModal();
      this.navigate(this.state.screen || 'field');
      this.toast('JSONからゲーム状態を復元しました');
    });

    document.getElementById('btn-modal-clear').addEventListener('click', () => {
      const res = clearLocalStorageSave();
      feedback.textContent = res.ok ? 'ローカル保存データを削除しました。' : res.error;
      if (this.currentScreen === 'title') this.renderScreen();
    });
  }

  _setupSpriteMonitor() {
    this.atlas.onChange((status, err) => {
      if (status === 'error') {
        this.spriteBannerText.textContent = err || 'スプライト読み込みに失敗しました。';
        this.spriteBanner.classList.remove('hidden');
      } else {
        this.spriteBanner.classList.add('hidden');
      }
    });
    this.atlas.load(false);
  }

  toast(message) {
    while (this.toastContainer.children.length >= 2) {
      this.toastContainer.firstElementChild.remove();
    }
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    this.toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 2400);
  }

  openHelpModal() {
    this.helpModal.classList.remove('hidden');
  }

  closeHelpModal() {
    this.helpModal.classList.add('hidden');
  }

  openSaveModal() {
    const statusEl = document.getElementById('save-storage-status');
    const feedback = document.getElementById('save-modal-feedback');
    const textarea = document.getElementById('save-json-textarea');
    const probe = checkStorageAvailability();
    statusEl.className = `status-pill ${probe.available ? 'status-ok' : 'status-err'}`;
    statusEl.textContent = probe.available
      ? 'localStorage: 保存可能'
      : `localStorage: 保存不可 (${probe.reason})`;
    feedback.textContent = '';
    if (this.state) {
      textarea.value = serializeState(this.state);
    } else {
      textarea.value = '';
    }
    this.saveModal.classList.remove('hidden');
  }

  closeSaveModal() {
    this.saveModal.classList.add('hidden');
  }

  startNewGame(mode = 'protagonist') {
    this.state = createInitialState(mode);
    this.sfx.muted = false;
    saveToLocalStorage(this.state);
    this.navigate('field');
  }

  loadSavedGame() {
    const res = loadFromLocalStorage();
    if (!res.ok) {
      this.toast(res.error);
      return false;
    }
    this.state = res.state;
    this.sfx.muted = Boolean(this.state.sfxMuted);
    this.navigate(this.state.screen || 'field');
    this.toast(`第${this.state.day}日から再開しました`);
    return true;
  }

  autoSave() {
    if (!this.state) return;
    saveToLocalStorage(this.state);
  }

  triggerEnding(endingObj) {
    if (!this.state || this.state.ending) return;
    this.state.ending = endingObj;
    pushLog(this.state, `【終了】${endingObj.title}`, endingObj.type === 'allied_unification' ? 'good' : 'danger');
    this.autoSave();
    this.navigate('ending');
  }

  onBattleResolved(battle) {
    if (!this.state) {
      this.navigate('title');
      return;
    }
    const { ending, report } = applyBattleResultToState(this.state, battle);
    this.state.activeBattle = null;
    this.activeBattleSim = null;
    this.autoSave();
    if (ending) {
      this.triggerEnding(ending);
      return;
    }
    this.navigate('field');
    if (report && !report.isMock) {
      const bonusMsg = report.personalGoldEarned > 0 ? ` / 勝利ボーナス +${report.personalGoldEarned}G` : '';
      this.toast(`合戦終了: 味方損耗${report.casualtiesAlly}兵 / 敵損耗${report.casualtiesEnemy}兵${bonusMsg}`);
    }
  }

  navigate(screenName) {
    if (!SCREEN_MOUNTERS[screenName]) {
      throw new Error(`Unknown screen: ${screenName}`);
    }
    if (this.state && screenName !== 'title') {
      this.state.screen = screenName;
    }
    this.currentScreen = screenName;
    this.renderScreen();
  }

  renderScreen() {
    if (this.unmountCurrent) {
      try {
        this.unmountCurrent();
      } catch (err) {
        console.error('Unmount error:', err);
      }
      this.unmountCurrent = null;
    }
    this.screenRoot.innerHTML = '';
    const mounter = SCREEN_MOUNTERS[this.currentScreen];
    this.unmountCurrent = mounter(this.screenRoot, this) || null;
  }

  boot() {
    this.navigate('title');
    // Expose strictly read-only debug inspection handle (never used to cheat real-input tests)
    window.__ROUGH_STONE_APP__ = this;
  }
}

const app = new RoughStoneApp();
app.boot();
