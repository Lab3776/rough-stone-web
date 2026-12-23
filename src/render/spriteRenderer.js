// ============================================================================
// Rough Stone - Sprite Sheet Loader & Blue/Red Outlined Sprite Cache
// NEVER hides missing sprites: renders visible error badge + retry button.
// ============================================================================

import { SPRITE_SHEET_PATH, SPRITE_RECTS } from '../data/sprites.js';
import { TUNING } from '../config/tuning.js';

export class SpriteAtlas {
  constructor() {
    this.image = null;
    this.status = 'idle'; // 'idle' | 'loading' | 'loaded' | 'error'
    this.errorMessage = '';
    this.cache = new Map(); // key: `${spriteKey}:${pose}:${outlineColor}` -> Offscreen/HTMLCanvas
    this.listeners = new Set();
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    for (const fn of this.listeners) fn(this.status, this.errorMessage);
  }

  load(cacheBust = false) {
    this.status = 'loading';
    this.errorMessage = '';
    this._emit();

    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth < 100 || img.naturalHeight < 100) {
          this.status = 'error';
          this.errorMessage = `スプライト画像サイズが異常です (${img.naturalWidth}x${img.naturalHeight})`;
          this._emit();
          resolve(false);
          return;
        }
        this.image = img;
        this.cache.clear();
        this.status = 'loaded';
        this._emit();
        resolve(true);
      };
      img.onerror = () => {
        this.image = null;
        this.status = 'error';
        this.errorMessage = `スプライト読み込み失敗: ${SPRITE_SHEET_PATH}`;
        this._emit();
        resolve(false);
      };
      img.src = cacheBust ? `${SPRITE_SHEET_PATH}?retry=${Date.now()}` : SPRITE_SHEET_PATH;
    });
  }

  getOutlinedSprite(spriteKey, pose = 'front', outlineColor = null) {
    if (this.status !== 'loaded' || !this.image) return null;
    const entry = SPRITE_RECTS[spriteKey] || SPRITE_RECTS.silver_knight;
    const rect = entry[pose] || entry.front;
    const cacheKey = `${spriteKey}:${pose}:${outlineColor || 'none'}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    const pad = outlineColor ? TUNING.visuals.outlineThickness + 2 : 1;
    const cw = rect.w + pad * 2;
    const ch = rect.h + pad * 2;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    if (outlineColor) {
      // Build solid silhouette offscreen canvas for crisp colored outline
      const sil = document.createElement('canvas');
      sil.width = rect.w;
      sil.height = rect.h;
      const sctx = sil.getContext('2d');
      sctx.imageSmoothingEnabled = false;
      sctx.drawImage(this.image, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
      sctx.globalCompositeOperation = 'source-in';
      sctx.fillStyle = outlineColor;
      sctx.fillRect(0, 0, rect.w, rect.h);

      const t = TUNING.visuals.outlineThickness;
      const offsets = [
        [-t, 0], [t, 0], [0, -t], [0, t],
        [-t, -t], [t, -t], [-t, t], [t, t],
      ];
      for (const [ox, oy] of offsets) {
        ctx.drawImage(sil, pad + ox, pad + oy);
      }
    }

    ctx.drawImage(this.image, rect.x, rect.y, rect.w, rect.h, pad, pad, rect.w, rect.h);
    this.cache.set(cacheKey, canvas);
    return canvas;
  }

  /**
   * Draws sprite centered horizontally at (cx, bottomY) with specified drawHeight.
   * If sprite atlas failed to load, draws an explicit visible error box (never invisible!).
   */
  drawSprite(ctx, spriteKey, pose, outlineColor, cx, bottomY, drawHeight, flipX = false, flashWhite = false) {
    const spr = this.getOutlinedSprite(spriteKey, pose, outlineColor);
    if (!spr) {
      // Visible error placeholder — NEVER hide failures
      const w = Math.round(drawHeight * 0.72);
      const h = drawHeight;
      ctx.save();
      ctx.fillStyle = '#ff00aa';
      ctx.strokeStyle = outlineColor || '#ffffff';
      ctx.lineWidth = 2;
      ctx.fillRect(cx - w / 2, bottomY - h, w, h);
      ctx.strokeRect(cx - w / 2, bottomY - h, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NO IMG', cx, bottomY - h / 2);
      ctx.restore();
      return;
    }

    const scale = drawHeight / spr.height;
    const dw = spr.width * scale;
    const dh = drawHeight;

    ctx.save();
    ctx.translate(cx, bottomY);
    if (flipX) ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(spr, -dw / 2, -dh, dw, dh);
    if (flashWhite) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.55;
      ctx.drawImage(spr, -dw / 2, -dh, dw, dh);
    }
    ctx.restore();
  }

  /**
   * Renders a small portrait thumbnail data URL or onto a canvas element for UI cards.
   */
  renderPortraitToCanvas(canvas, spriteKey, outlineColor = null) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.drawSprite(ctx, spriteKey, 'front', outlineColor, canvas.width / 2, canvas.height - 2, canvas.height - 4, false, false);
  }
}
