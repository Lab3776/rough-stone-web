// ============================================================================
// Rough Stone - 55 vs 55 Diagonal Battlefield Renderer
// Allies (Blue outline) bottom-left -> Enemies (Red outline) top-right.
// RS-0005 Req 4: Zoomed-in battle camera locked with Protagonist at exact
// screen center, battle vision wider than field (410px + 75px forward bias),
// enemies immediately visible on entry, rear/flank/off-screen shrouded in fog.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { ROLES } from '../data/worldData.js';

const GRASS_TUFTS = [];
for (let i = 0; i < 85; i++) {
  const s = (i * 1103515245 + 12345) >>> 0;
  GRASS_TUFTS.push({
    x: 70 + (s % (TUNING.battle.arenaWidth - 140)),
    y: 70 + (((s * 7) >>> 0) % (TUNING.battle.arenaHeight - 140)),
    size: 6 + (s % 8),
  });
}

export class BattleRenderer {
  constructor(atlas) {
    this.atlas = atlas;
    this.camera = { x: 0, y: 0 };
    this.lookDir = { x: 0.85, y: -0.52 }; // default look direction: toward top-right enemies
    this.lastFocus = { x: TUNING.battle.allySpawnOrigin.x, y: TUNING.battle.allySpawnOrigin.y };
    this.fogCanvas = null;
    this.fogCtx = null;
    this.lastRenderInfo = null;
  }

  _ensureFogCanvas(w, h) {
    if (!this.fogCanvas) {
      this.fogCanvas = document.createElement('canvas');
      this.fogCtx = this.fogCanvas.getContext('2d');
    }
    const fw = Math.max(64, Math.ceil(w));
    const fh = Math.max(64, Math.ceil(h));
    if (this.fogCanvas.width !== fw || this.fogCanvas.height !== fh) {
      this.fogCanvas.width = fw;
      this.fogCanvas.height = fh;
    }
    return this.fogCtx;
  }

  _computeZoom(viewW, viewH) {
    const vCfg = TUNING.vision;
    if (viewW < 520) return vCfg.battleZoomMobilePort ?? 0.68;
    if (viewW < 900 || viewH < 460) return vCfg.battleZoomMobileLand ?? 0.88;
    return vCfg.battleZoomDesktop ?? 1.12;
  }

  render(ctx, viewW, viewH, battle, dt) {
    const vCfg = TUNING.vision;
    const zoom = this._computeZoom(viewW, viewH);
    const effW = viewW / zoom;
    const effH = viewH / zoom;

    const protag = battle.protagonistUid
      ? battle.units.find((u) => u.uid === battle.protagonistUid && u.alive && !u.escaped)
      : null;

    let focusX = this.lastFocus.x;
    let focusY = this.lastFocus.y;

    if (protag) {
      // Exact protagonist centering (zero look-ahead offset, zero clamp, zero lag)
      focusX = protag.x;
      focusY = protag.y;
      this.lastFocus.x = focusX;
      this.lastFocus.y = focusY;

      // Smoothly track protagonist facing / movement direction for forward vision bias
      const vLen = Math.hypot(protag.vx || 0, protag.vy || 0);
      if (vLen > 12) {
        const tx = protag.vx / vLen;
        const ty = protag.vy / vLen;
        const blend = Math.min(1, dt * 4.0);
        const nx = this.lookDir.x + (tx - this.lookDir.x) * blend;
        const ny = this.lookDir.y + (ty - this.lookDir.y) * blend;
        const nLen = Math.hypot(nx, ny);
        if (nLen > 0.01) {
          this.lookDir.x = nx / nLen;
          this.lookDir.y = ny / nLen;
        }
      }
      this.camera.x = focusX - effW / 2;
      this.camera.y = focusY - effH / 2;
    } else {
      // Fallback after protagonist escaped or fell: gently hold/track remaining allies
      let sx = 0, sy = 0, cnt = 0;
      for (const u of battle.units) {
        if (!u.alive || u.escaped || u.side !== 'ally') continue;
        sx += u.x;
        sy += u.y;
        cnt++;
      }
      if (cnt > 0) {
        focusX = sx / cnt;
        focusY = sy / cnt;
        this.lastFocus.x = focusX;
        this.lastFocus.y = focusY;
      }
      const targetCamX = focusX - effW / 2;
      const targetCamY = focusY - effH / 2;
      this.camera.x += (targetCamX - this.camera.x) * Math.min(1, dt * 4.0);
      this.camera.y += (targetCamY - this.camera.y) * Math.min(1, dt * 4.0);
    }

    const visionRadius = vCfg.battleVisionRadius ?? 410;
    const forwardBias = vCfg.battleVisionForwardBias ?? 75;
    const visionCenterX = focusX + this.lookDir.x * forwardBias;
    const visionCenterY = focusY + this.lookDir.y * forwardBias;
    const isVisiblePos = (wx, wy) => Math.hypot(wx - visionCenterX, wy - visionCenterY) <= visionRadius;

    const shakeX = battle.shakeTimer > 0 ? (Math.random() - 0.5) * battle.shakeMag * 2 : 0;
    const shakeY = battle.shakeTimer > 0 ? (Math.random() - 0.5) * battle.shakeMag * 2 : 0;

    ctx.save();
    ctx.fillStyle = vCfg.battleOutOfBoundsBg || '#162219';
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.save();
    if (zoom !== 1.0) ctx.scale(zoom, zoom);
    ctx.translate(-this.camera.x + shakeX, -this.camera.y + shakeY);

    this._drawGround(ctx, battle);
    const visStats = this._drawUnits(ctx, battle, isVisiblePos, viewW, viewH, zoom);
    this._drawProjectiles(ctx, battle, isVisiblePos);
    this._drawEffects(ctx, battle, isVisiblePos);
    this._drawPopups(ctx, battle, isVisiblePos);

    ctx.restore();

    // Battle Fog of War overlay (screen space) — rear/flanks/off-screen shrouded
    this._drawBattleFog(ctx, viewW, viewH, zoom, visionCenterX, visionCenterY, visionRadius);

    ctx.restore();

    const protagScreen = protag
      ? {
          x: Number(((protag.x - this.camera.x) * zoom).toFixed(2)),
          y: Number(((protag.y - this.camera.y) * zoom).toFixed(2)),
        }
      : null;

    this.lastRenderInfo = {
      viewW,
      viewH,
      zoom,
      effW: Number(effW.toFixed(1)),
      effH: Number(effH.toFixed(1)),
      camera: { x: Number(this.camera.x.toFixed(2)), y: Number(this.camera.y.toFixed(2)) },
      protagWorld: protag ? { x: Number(protag.x.toFixed(2)), y: Number(protag.y.toFixed(2)) } : null,
      protagScreen,
      visionCenterWorld: { x: Number(visionCenterX.toFixed(1)), y: Number(visionCenterY.toFixed(1)) },
      visionRadius,
      forwardBias,
      visibleEnemyUids: visStats.visibleEnemyUids,
      hiddenEnemyUids: visStats.hiddenEnemyUids,
      visibleOnScreenEnemyUids: visStats.visibleOnScreenEnemyUids,
      visibleAllyCount: visStats.visibleAllyCount,
      hiddenAllyCount: visStats.hiddenAllyCount,
    };

    return this.lastRenderInfo;
  }

  _drawBattleFog(ctx, viewW, viewH, zoom, visionCenterX, visionCenterY, visionRadius) {
    const fCtx = this._ensureFogCanvas(viewW, viewH);
    const darkness = TUNING.vision.battleFogDarkness ?? 0.74;
    const feather = (TUNING.vision.battleFogFeatherPx ?? 64) * zoom;
    const sx = (visionCenterX - this.camera.x) * zoom;
    const sy = (visionCenterY - this.camera.y) * zoom;
    const rScreen = visionRadius * zoom;

    fCtx.save();
    fCtx.globalCompositeOperation = 'source-over';
    fCtx.clearRect(0, 0, viewW, viewH);
    fCtx.fillStyle = `rgba(8, 12, 20, ${darkness})`;
    fCtx.fillRect(0, 0, viewW, viewH);

    fCtx.globalCompositeOperation = 'destination-out';
    const rOuter = rScreen + 14;
    const rInner = Math.max(16, rScreen - feather);
    const grad = fCtx.createRadialGradient(sx, sy, rInner, sx, sy, rOuter);
    grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    grad.addColorStop(0.74, 'rgba(0, 0, 0, 0.8)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    fCtx.fillStyle = grad;
    fCtx.beginPath();
    fCtx.arc(sx, sy, rOuter, 0, Math.PI * 2);
    fCtx.fill();
    fCtx.restore();

    ctx.drawImage(this.fogCanvas, 0, 0, viewW, viewH);

    // Subtle crisp battle sight perimeter ring
    ctx.save();
    ctx.strokeStyle = 'rgba(220, 232, 255, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.arc(sx, sy, rScreen, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawGround(ctx, battle) {
    const W = TUNING.battle.arenaWidth;
    const H = TUNING.battle.arenaHeight;

    // Bright chibi-friendly diagonal battle meadow (Bottom-Left Ally -> Top-Right Enemy)
    const grad = ctx.createLinearGradient(0, H, W, 0);
    grad.addColorStop(0, '#446d40');
    grad.addColorStop(0.5, '#557d47');
    grad.addColorStop(1, '#636843');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle open-field battle path (lane-less wide valley from Bottom-Left to Top-Right)
    ctx.save();
    ctx.strokeStyle = 'rgba(205, 185, 134, 0.28)';
    ctx.lineWidth = 220;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(140, H - 140);
    ctx.lineTo(W - 140, 140);
    ctx.stroke();

    // Directional advance chevrons (visual clarity: Bottom-Left -> Top-Right)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 5;
    for (let i = 1; i <= 5; i++) {
      const t = i / 6;
      const cx = 160 + (W - 320) * t;
      const cy = H - 160 - (H - 320) * t;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-Math.atan2(H - 320, W - 320));
      ctx.beginPath();
      ctx.moveTo(-16, -24);
      ctx.lineTo(14, 0);
      ctx.lineTo(-16, 24);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // Grass tufts
    ctx.fillStyle = 'rgba(34, 65, 32, 0.35)';
    for (const g of GRASS_TUFTS) {
      ctx.beginPath();
      ctx.ellipse(g.x, g.y, g.size * 1.4, g.size * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bottom-Left Ally Escape / Retreat Edge Zone
    const m = TUNING.battle.retreat.escapeEdgeMargin;
    const retreating = battle?.order === 'retreat';
    const pulse = retreating ? 0.24 + 0.14 * Math.sin(performance.now() * 0.008) : 0.14;
    ctx.save();
    ctx.fillStyle = `rgba(246, 196, 83, ${pulse})`;
    ctx.fillRect(12, 12, m - 12, H - 24);
    ctx.fillRect(m, H - m, W - m - 12, m - 12);
    ctx.strokeStyle = retreating ? '#ffe066' : 'rgba(246, 196, 83, 0.55)';
    ctx.lineWidth = retreating ? 3.5 : 2;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.moveTo(m, 12);
    ctx.lineTo(m, H - m);
    ctx.lineTo(W - 12, H - m);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = 'bold 13px "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffe999';
    ctx.textAlign = 'left';
    ctx.fillText('◀ 撤退・離脱ライン（左端／下端へ逃げると離脱）', m + 12, H - m + 22);
    ctx.restore();

    // Top-Right Enemy Escape Zone (shown when defending enemy retreats)
    if (battle?.enemyRetreating) {
      const ePulse = 0.22 + 0.12 * Math.sin(performance.now() * 0.009);
      ctx.save();
      ctx.fillStyle = `rgba(255, 136, 86, ${ePulse})`;
      ctx.fillRect(W - m, 12, m - 12, H - 24);
      ctx.fillRect(12, 12, W - m - 12, m - 12);
      ctx.strokeStyle = '#ff9c66';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.moveTo(12, m);
      ctx.lineTo(W - m, m);
      ctx.lineTo(W - m, H - 12);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = 'bold 13px "Segoe UI", sans-serif';
      ctx.fillStyle = '#ffd1b3';
      ctx.textAlign = 'right';
      ctx.fillText('敵守備隊 撤退ライン（上端／右端へ離脱） ▶', W - m - 12, m - 10);
      ctx.restore();
    }

    // Bottom-Left Ally Banner Marker & Top-Right Enemy Banner Marker
    this._drawCampBanner(ctx, 130, H - 120, TUNING.visuals.allyOutlineColor, '味方本陣（左下）');
    this._drawCampBanner(ctx, W - 130, 120, TUNING.visuals.enemyOutlineColor, '敵本陣（右上）');

    // Arena border
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 6;
    ctx.strokeRect(12, 12, W - 24, H - 24);
  }

  _drawCampBanner(ctx, x, y, color, label) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    ctx.arc(x, y, 64, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 42, 0, Math.PI * 2);
    ctx.stroke();

    // Flag pole
    ctx.fillStyle = '#e5dcc5';
    ctx.fillRect(x - 2, y - 56, 4, 58);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + 2, y - 54);
    ctx.lineTo(x + 36, y - 42);
    ctx.lineTo(x + 2, y - 28);
    ctx.closePath();
    ctx.fill();

    ctx.font = 'bold 12px "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(label, x, y + 20);
    ctx.restore();
  }

  _drawUnits(ctx, battle, isVisiblePos, viewW, viewH, zoom) {
    const now = performance.now();
    const sorted = battle.units.filter((u) => u.alive && !u.escaped).sort((a, b) => a.y - b.y);
    const visibleEnemyUids = [];
    const hiddenEnemyUids = [];
    const visibleOnScreenEnemyUids = [];
    let visibleAllyCount = 0;
    let hiddenAllyCount = 0;

    for (const u of sorted) {
      const visible = u.isProtagonist || isVisiblePos(u.x, u.y);
      if (!visible) {
        if (u.side === 'enemy') hiddenEnemyUids.push(u.uid);
        else hiddenAllyCount++;
        continue;
      }

      if (u.side === 'enemy') {
        visibleEnemyUids.push(u.uid);
        const sx = (u.x - this.camera.x) * zoom;
        const sy = (u.y - this.camera.y) * zoom;
        if (sx >= 12 && sx <= viewW - 12 && sy >= 12 && sy <= viewH - 12) {
          visibleOnScreenEnemyUids.push(u.uid);
        }
      } else {
        visibleAllyCount++;
      }

      const outline = u.side === 'ally' ? TUNING.visuals.allyOutlineColor : TUNING.visuals.enemyOutlineColor;
      const drawH = u.isDragon
        ? TUNING.visuals.spriteDrawHeightDragon
        : u.isGeneral
        ? TUNING.visuals.spriteDrawHeightGeneral
        : TUNING.visuals.spriteDrawHeightSoldier;

      const moving = Math.abs(u.vx) > 4 || Math.abs(u.vy) > 4;
      const bob = moving ? Math.abs(Math.sin(now * 0.016 + u.uid)) * 4 : 0;

      // Ground shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
      ctx.beginPath();
      ctx.ellipse(u.x, u.y + 2, u.isGeneral || u.isDragon ? 18 : 11, u.isGeneral || u.isDragon ? 7 : 5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Special aura rings for Protagonist / Royal Guard / Dragon / Buffed
      if (u.isProtagonist) {
        ctx.strokeStyle = '#f6c453';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(u.x, u.y + 2, 24, 10, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (u.isDragon) {
        ctx.strokeStyle = '#ff7b24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(u.x, u.y + 2, 26, 11, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (u.isElite) {
        ctx.strokeStyle = 'rgba(246, 196, 83, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(u.x, u.y + 2, 15, 6, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (u.isHeavy) {
        ctx.strokeStyle = 'rgba(186, 206, 232, 0.85)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(u.x, u.y + 2, 15, 6, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (u.isMage) {
        ctx.strokeStyle = 'rgba(192, 132, 255, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(u.x, u.y + 2, 14, 5.5, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Draw sprite cropped directly from sprite-sheet.webp!
      const flipX = u.facingX > 0;
      this.atlas.drawSprite(
        ctx,
        u.spriteKey,
        'front',
        outline,
        u.x,
        u.y + 4 - bob,
        drawH,
        flipX,
        u.hitFlash > 0
      );

      // HP bar (generals always; soldiers when damaged)
      if (u.isGeneral || u.hp < u.maxHp) {
        const bw = u.isGeneral ? 44 : 24;
        const bh = u.isGeneral ? 5 : 3;
        const bx = u.x - bw / 2;
        const by = u.y - drawH - 6;
        ctx.fillStyle = 'rgba(0,0,0,0.72)';
        ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
        ctx.fillStyle = u.side === 'ally' ? '#38b6ff' : '#ff4d5e';
        ctx.fillRect(bx, by, Math.max(0, (bw * u.hp) / u.maxHp), bh);
      }

      // Shield buff ring
      if (u.shieldBuffTimer > 0) {
        ctx.strokeStyle = 'rgba(99, 230, 255, 0.85)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(u.x, u.y - drawH * 0.45, u.isGeneral ? 26 : 16, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Stun overhead indicator
      if (u.stunTimer > 0) {
        ctx.font = 'bold 11px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffe866';
        ctx.fillText('★ STUN ★', u.x, u.y - drawH - (u.isGeneral ? 26 : 12));
      }

      // General name tag, role short tag & shout bubble
      if (u.isGeneral) {
        ctx.font = 'bold 11px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        const r1 = ROLES[u.primaryRole];
        const r2 = ROLES[u.secondaryRole];
        const roleBadge = r1 ? `[${r1.short}${r2 ? '/' + r2.short : ''}]` : '';
        const rearTag = u.isProtagonist && battle.order === 'retreat' && battle.rearguardPerformed ? '【殿】' : '';
        const label = `${rearTag}${u.isProtagonist ? '★' : ''}${u.name} ${roleBadge}`;
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(12, 18, 30, 0.8)';
        ctx.fillRect(u.x - tw / 2 - 4, u.y - drawH - 22, tw + 8, 14);
        ctx.fillStyle = u.isProtagonist ? '#ffe285' : r1?.color || '#ffffff';
        ctx.fillText(label, u.x, u.y - drawH - 11);

        if (u.shoutTimer > 0 && u.shoutText) {
          ctx.font = 'bold 11px "Segoe UI", sans-serif';
          const sw = ctx.measureText(u.shoutText).width;
          ctx.fillStyle = 'rgba(255, 248, 220, 0.94)';
          ctx.fillRect(u.x - sw / 2 - 6, u.y - drawH - 42, sw + 12, 18);
          ctx.fillStyle = '#221414';
          ctx.fillText(u.shoutText, u.x, u.y - drawH - 29);
        }
      }
    }

    return {
      visibleEnemyUids,
      hiddenEnemyUids,
      visibleOnScreenEnemyUids,
      visibleAllyCount,
      hiddenAllyCount,
    };
  }

  _drawProjectiles(ctx, battle, isVisiblePos) {
    ctx.save();
    for (const p of battle.projectiles) {
      if (!isVisiblePos(p.x, p.y)) continue;
      const ang = Math.atan2(p.ty - p.y, p.tx - p.x);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(ang);
      if (p.isFire) {
        ctx.fillStyle = '#ff982b';
        ctx.beginPath();
        ctx.arc(0, 0, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff099';
        ctx.beginPath();
        ctx.arc(2, 0, 4, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.isMagic) {
        ctx.fillStyle = '#b97aff';
        ctx.beginPath();
        ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f3e3ff';
        ctx.beginPath();
        ctx.arc(1.5, 0, 3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = p.side === 'ally' ? '#c8eeff' : '#ffc2c7';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(-10, 0);
        ctx.lineTo(8, 0);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  _drawEffects(ctx, battle, isVisiblePos) {
    ctx.save();
    for (const e of battle.effects) {
      const ex = e.x ?? e.x1 ?? 0;
      const ey = e.y ?? e.y1 ?? 0;
      if (!isVisiblePos(ex, ey)) continue;
      const t = Math.max(0, e.life / e.maxLife);
      ctx.globalAlpha = t;
      if (e.type === 'ring') {
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 6 * t + 2;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius * (1.15 - t * 0.45), 0, Math.PI * 2);
        ctx.stroke();
      } else if (e.type === 'burst') {
        ctx.fillStyle = e.color;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius * (1.1 - t * 0.5), 0, Math.PI * 2);
        ctx.fill();
      } else if (e.type === 'slash') {
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 5;
        ctx.beginPath();
        const dir = e.facingX >= 0 ? 1 : -1;
        ctx.arc(e.x, e.y, 28, dir > 0 ? -1.1 : Math.PI - 1.1, dir > 0 ? 1.1 : Math.PI + 1.1);
        ctx.stroke();
      } else if (e.type === 'dash') {
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 10 * t;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(e.x1, e.y1);
        ctx.lineTo(e.x2, e.y2);
        ctx.stroke();
      } else if (e.type === 'coverLine') {
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 3.5;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(e.x1, e.y1);
        ctx.lineTo(e.x2, e.y2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (e.type === 'spark') {
        ctx.fillStyle = e.color;
        ctx.beginPath();
        ctx.arc(e.x, e.y, 7 * t + 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawPopups(ctx, battle, isVisiblePos) {
    ctx.save();
    ctx.textAlign = 'center';
    for (const p of battle.popups) {
      if (!isVisiblePos(p.x, p.y)) continue;
      const alpha = Math.min(1, (p.life / p.maxLife) * 1.4);
      ctx.globalAlpha = alpha;
      const sz = Math.round(13 * p.scale);
      ctx.font = `800 ${sz}px "Segoe UI", sans-serif`;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = 3;
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.restore();
  }
}
