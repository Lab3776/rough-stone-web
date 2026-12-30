// ============================================================================
// Rough Stone - 55 vs 55 Diagonal Battlefield Renderer
// Allies (Blue outline) bottom-left -> Enemies (Red outline) top-right.
// Draws actual cropped sprites from sprite-sheet.webp + juicy VFX & shake.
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
    this.camera = { x: 180, y: 260 };
  }

  render(ctx, viewW, viewH, battle, dt) {
    // On narrow portrait screens, gently zoom out so both ally & enemy lines stay visible
    const zoom = viewW < 520 ? 0.72 : 1.0;
    const effW = viewW / zoom;
    const effH = viewH / zoom;

    // Camera smoothly tracks protagonist (if alive) or frontline average
    let focusX = TUNING.battle.arenaWidth * 0.5;
    let focusY = TUNING.battle.arenaHeight * 0.5;
    const protag = battle.protagonistUid
      ? battle.units.find((u) => u.uid === battle.protagonistUid && u.alive && !u.escaped)
      : null;

    if (protag) {
      focusX = protag.x + 110; // slight look-ahead toward top-right enemies
      focusY = protag.y - 60;
    } else {
      let sx = 0, sy = 0, cnt = 0;
      for (const u of battle.units) {
        if (!u.alive || u.escaped) continue;
        sx += u.x;
        sy += u.y;
        cnt++;
      }
      if (cnt > 0) {
        focusX = sx / cnt;
        focusY = sy / cnt;
      }
    }

    const maxCamX = Math.max(0, TUNING.battle.arenaWidth - effW);
    const maxCamY = Math.max(0, TUNING.battle.arenaHeight - effH);
    const targetCamX = Math.max(0, Math.min(maxCamX, focusX - effW / 2));
    const targetCamY = Math.max(0, Math.min(maxCamY, focusY - effH / 2));
    this.camera.x += (targetCamX - this.camera.x) * Math.min(1, dt * 4.5);
    this.camera.y += (targetCamY - this.camera.y) * Math.min(1, dt * 4.5);

    const shakeX = battle.shakeTimer > 0 ? (Math.random() - 0.5) * battle.shakeMag * 2 : 0;
    const shakeY = battle.shakeTimer > 0 ? (Math.random() - 0.5) * battle.shakeMag * 2 : 0;

    ctx.save();
    ctx.fillStyle = '#3d6338';
    ctx.fillRect(0, 0, viewW, viewH);
    if (zoom !== 1.0) ctx.scale(zoom, zoom);
    ctx.translate(-Math.round(this.camera.x) + shakeX, -Math.round(this.camera.y) + shakeY);

    this._drawGround(ctx, battle);
    this._drawUnits(ctx, battle);
    this._drawProjectiles(ctx, battle);
    this._drawEffects(ctx, battle);
    this._drawPopups(ctx, battle);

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

  _drawUnits(ctx, battle) {
    const now = performance.now();
    const sorted = battle.units.filter((u) => u.alive && !u.escaped).sort((a, b) => a.y - b.y);

    for (const u of sorted) {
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
      // Flip horizontally when facing right (original sprites face left/front-left)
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
  }

  _drawProjectiles(ctx, battle) {
    ctx.save();
    for (const p of battle.projectiles) {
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

  _drawEffects(ctx, battle) {
    ctx.save();
    for (const e of battle.effects) {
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

  _drawPopups(ctx, battle) {
    ctx.save();
    ctx.textAlign = 'center';
    for (const p of battle.popups) {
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
