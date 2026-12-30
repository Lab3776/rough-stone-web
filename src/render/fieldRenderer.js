// ============================================================================
// Rough Stone - Field Overworld Canvas Renderer
// Renders terrain, roads, 11 bases, marching squads (using sprite-sheet.webp),
// destination markers, capture rings, and camera pan.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { getSquadAliveCount } from '../core/state.js';

const TREES = [];
// Deterministic scenic forest clusters
for (let i = 0; i < 95; i++) {
  const seed = (i * 2654435761) >>> 0;
  const x = 120 + (seed % 2160);
  const y = 90 + (((seed * 13) >>> 0) % 1320);
  const r = 16 + (seed % 18);
  TREES.push({ x, y, r });
}

export class FieldRenderer {
  constructor(atlas) {
    this.atlas = atlas;
    this.camera = { x: 240, y: 520 };
    this.clickPing = null; // { x, y, t }
    this.captureBursts = []; // { x, y, color, t, maxT }
  }

  triggerCaptureBurst(worldX, worldY, color) {
    this.captureBursts.push({ x: worldX, y: worldY, color, t: 1.1, maxT: 1.1 });
  }

  centerOn(worldX, worldY, viewW, viewH) {
    this.camera.x = Math.max(0, Math.min(TUNING.field.mapWidth - viewW, worldX - viewW / 2));
    this.camera.y = Math.max(0, Math.min(TUNING.field.mapHeight - viewH, worldY - viewH / 2));
  }

  panBy(dx, dy, viewW, viewH) {
    this.camera.x = Math.max(0, Math.min(Math.max(0, TUNING.field.mapWidth - viewW), this.camera.x - dx));
    this.camera.y = Math.max(0, Math.min(Math.max(0, TUNING.field.mapHeight - viewH), this.camera.y - dy));
  }

  screenToWorld(sx, sy) {
    return { x: sx + this.camera.x, y: sy + this.camera.y };
  }

  triggerPing(worldX, worldY) {
    this.clickPing = { x: worldX, y: worldY, t: 0.7 };
  }

  render(ctx, viewW, viewH, state, dt) {
    if (this.clickPing) {
      this.clickPing.t -= dt;
      if (this.clickPing.t <= 0) this.clickPing = null;
    }

    ctx.save();
    // Base meadow background
    ctx.fillStyle = '#2d4732';
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.translate(-this.camera.x, -this.camera.y);

    this._drawTerrain(ctx, state);
    this._drawRoads(ctx, state);
    this._drawBases(ctx, state);
    this._drawMarchLines(ctx, state);
    this._drawSquads(ctx, state);

    if (this.clickPing) {
      const p = this.clickPing;
      const alpha = Math.max(0, p.t / 0.7);
      const radius = 14 + (1 - alpha) * 28;
      ctx.save();
      ctx.strokeStyle = `rgba(246, 196, 83, ${alpha})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = this.captureBursts.length - 1; i >= 0; i--) {
      const b = this.captureBursts[i];
      b.t -= dt;
      if (b.t <= 0) {
        this.captureBursts.splice(i, 1);
        continue;
      }
      const prog = 1 - b.t / b.maxT;
      ctx.save();
      ctx.globalAlpha = 1 - prog;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 6 * (1 - prog) + 2;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 28 + prog * 92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  _drawTerrain(ctx, state) {
    const W = TUNING.field.mapWidth;
    const H = TUNING.field.mapHeight;

    // Subtle elevation patches
    ctx.fillStyle = '#335238';
    ctx.beginPath();
    ctx.ellipse(650, 950, 520, 340, -0.2, 0, Math.PI * 2);
    ctx.ellipse(1750, 820, 560, 400, 0.15, 0, Math.PI * 2);
    ctx.fill();

    // Northern mountain highlands (Verdant zone)
    ctx.fillStyle = '#3b5145';
    ctx.beginPath();
    ctx.ellipse(1220, 260, 620, 230, 0, 0, Math.PI * 2);
    ctx.fill();

    // Western coastline sea
    ctx.fillStyle = '#1e3e5c';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(140, 0);
    ctx.quadraticCurveTo(210, 420, 110, 820);
    ctx.quadraticCurveTo(60, 1150, 180, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();

    // Central winding river
    ctx.save();
    ctx.strokeStyle = '#295d82';
    ctx.lineWidth = 36;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(1540, 0);
    ctx.bezierCurveTo(1320, 420, 1520, 760, 1280, 1080);
    ctx.bezierCurveTo(1160, 1250, 1240, 1390, 1180, H);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(130, 200, 240, 0.25)';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();

    // Soft grid lines for scale
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 200) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += 200) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Forest clumps (skip near bases)
    const bases = Object.values(state.bases);
    for (const t of TREES) {
      let tooClose = false;
      for (const b of bases) {
        if (Math.hypot(t.x - b.x, t.y - b.y) < 115) {
          tooClose = true;
          break;
        }
      }
      if (tooClose || t.x < 210) continue;
      ctx.fillStyle = '#1f3624';
      ctx.beginPath();
      ctx.arc(t.x, t.y + 4, t.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#294a30';
      ctx.beginPath();
      ctx.arc(t.x - 2, t.y - 2, t.r * 0.82, 0, Math.PI * 2);
      ctx.fill();
    }

    // Map border frame
    ctx.strokeStyle = 'rgba(246, 196, 83, 0.35)';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, W - 8, H - 8);
  }

  _drawRoads(ctx, state) {
    const bases = state.bases;
    ctx.save();
    ctx.lineCap = 'round';
    for (const b of Object.values(bases)) {
      for (const nid of b.neighbors) {
        if (nid < b.id) continue;
        const nb = bases[nid];
        if (!nb) continue;
        ctx.strokeStyle = 'rgba(163, 139, 98, 0.42)';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(nb.x, nb.y);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(218, 198, 154, 0.48)';
        ctx.lineWidth = 5;
        ctx.setLineDash([12, 10]);
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(nb.x, nb.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  _drawBases(ctx, state) {
    const orderTargetId = state.protagonist.activeOrder && !state.protagonist.activeOrder.completed
      ? state.protagonist.activeOrder.targetBaseId
      : null;

    for (const b of Object.values(state.bases)) {
      const faction = b.owner ? state.factions[b.owner] : null;
      const color = faction ? faction.color : TUNING.visuals.neutralColor;
      const r = b.kind === 'castle' ? 34 : b.kind === 'fort' ? 27 : 23;

      ctx.save();
      // Territory glow
      ctx.fillStyle = faction ? faction.bgTint : 'rgba(154, 164, 184, 0.14)';
      ctx.beginPath();
      ctx.arc(b.x, b.y, r + 24, 0, Math.PI * 2);
      ctx.fill();

      // Lord order pulse ring
      if (orderTargetId === b.id) {
        const pulse = 1 + 0.12 * Math.sin(performance.now() * 0.006);
        ctx.strokeStyle = '#f6c453';
        ctx.lineWidth = 3;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(b.x, b.y, (r + 16) * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Capture progress arc
      if (b.captureProgress > 0 && b.capturingFaction) {
        const capCol = state.factions[b.capturingFaction]?.color || '#f6c453';
        ctx.strokeStyle = capCol;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, r + 9, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * b.captureProgress) / 100);
        ctx.stroke();
      }

      // Base structure icon (Castle / Fort / Town)
      ctx.fillStyle = '#182233';
      ctx.strokeStyle = color;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner architectural silhouette
      ctx.fillStyle = color;
      if (b.kind === 'castle') {
        ctx.fillRect(b.x - 14, b.y - 6, 28, 16);
        ctx.fillRect(b.x - 16, b.y - 14, 8, 12);
        ctx.fillRect(b.x - 4, b.y - 18, 8, 16);
        ctx.fillRect(b.x + 8, b.y - 14, 8, 12);
      } else if (b.kind === 'fort') {
        ctx.fillRect(b.x - 12, b.y - 8, 24, 16);
        ctx.fillRect(b.x - 12, b.y - 14, 6, 6);
        ctx.fillRect(b.x + 6, b.y - 14, 6, 6);
      } else {
        ctx.beginPath();
        ctx.moveTo(b.x, b.y - 13);
        ctx.lineTo(b.x + 12, b.y - 2);
        ctx.lineTo(b.x - 12, b.y - 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(b.x - 9, b.y - 2, 18, 11);
      }

      // Label plate
      ctx.font = 'bold 12px "Segoe UI", sans-serif';
      const label = b.name;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(13, 19, 31, 0.84)';
      ctx.fillRect(b.x - tw / 2 - 7, b.y + r + 5, tw + 14, 20);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x - tw / 2 - 7, b.y + r + 5, tw + 14, 20);
      ctx.fillStyle = '#f3f7ff';
      ctx.textAlign = 'center';
      ctx.fillText(label, b.x, b.y + r + 19);
      ctx.restore();
    }
  }

  _drawMarchLines(ctx, state) {
    for (const sq of Object.values(state.squads)) {
      const alive = getSquadAliveCount(state, sq);
      if (alive.generals <= 0 || sq.targetX === null || sq.targetY === null) continue;
      const isSelected = sq.id === state.selectedSquadId;
      const isAlly = sq.factionId === state.playerFactionId;
      ctx.save();
      ctx.strokeStyle = isSelected
        ? '#f6c453'
        : isAlly
        ? 'rgba(59, 158, 255, 0.55)'
        : 'rgba(255, 71, 87, 0.35)';
      ctx.lineWidth = isSelected ? 3 : 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(sq.x, sq.y);
      ctx.lineTo(sq.targetX, sq.targetY);
      ctx.stroke();
      ctx.setLineDash([]);

      if (isSelected) {
        ctx.fillStyle = '#f6c453';
        ctx.beginPath();
        ctx.arc(sq.targetX, sq.targetY, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawSquads(ctx, state) {
    const now = performance.now();
    const list = Object.values(state.squads)
      .filter((sq) => getSquadAliveCount(state, sq).generals > 0)
      .sort((a, b) => a.y - b.y);

    for (const sq of list) {
      const alive = getSquadAliveCount(state, sq);
      const leaderId = sq.generalIds.find((gid) => state.generals[gid]?.status === 'alive') || sq.generalIds[0];
      const leader = state.generals[leaderId];
      const isAlly = sq.factionId === state.playerFactionId;
      const isSelected = sq.id === state.selectedSquadId;
      const outline = isAlly ? TUNING.visuals.allyOutlineColor : TUNING.visuals.enemyOutlineColor;
      const isMoving = Math.abs(sq.vx) > 1 || Math.abs(sq.vy) > 1;
      const bob = isMoving ? Math.abs(Math.sin(now * 0.012)) * 5 : 0;

      ctx.save();
      // Selection / ground ring
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.beginPath();
      ctx.ellipse(sq.x, sq.y + 4, 22, 10, 0, 0, Math.PI * 2);
      ctx.fill();

      if (isSelected) {
        ctx.strokeStyle = '#f6c453';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(sq.x, sq.y + 4, 29, 14, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Draw leader sprite from sprite-sheet.webp!
      const flipX = sq.vx > 5;
      this.atlas.drawSprite(
        ctx,
        leader ? leader.spriteKey : 'silver_knight',
        'front',
        outline,
        sq.x,
        sq.y + 6 - bob,
        54,
        flipX,
        false
      );

      // Troop count + faction pill (with 🛡 badge when holding own base with no move target)
      const faction = state.factions[sq.factionId];
      const stBase = sq.stationedBaseId ? state.bases[sq.stationedBaseId] : null;
      const isDefendingBase = Boolean(stBase && stBase.owner === sq.factionId && sq.targetX === null && sq.targetY === null);
      const tag = `${sq.isPlayerSquad ? '★' : ''}${isDefendingBase ? '🛡' : ''}${alive.total}人`;
      ctx.font = 'bold 11px "Segoe UI", sans-serif';
      const w = Math.max(46, ctx.measureText(tag).width + 12);
      ctx.fillStyle = 'rgba(13, 19, 31, 0.88)';
      ctx.fillRect(sq.x - w / 2, sq.y - 66, w, 17);
      ctx.strokeStyle = faction ? faction.color : outline;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sq.x - w / 2, sq.y - 66, w, 17);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.fillText(tag, sq.x, sq.y - 53);

      // Skirmish swords indicator if AI vs AI fighting
      if (sq.inSkirmishWith) {
        ctx.fillStyle = '#f6c453';
        ctx.font = 'bold 13px sans-serif';
        ctx.fillText('⚔ 交戦中', sq.x, sq.y - 72);
      }

      ctx.restore();
    }
  }

  renderMinimap(miniCtx, mw, mh, viewW, viewH, state) {
    const W = TUNING.field.mapWidth;
    const H = TUNING.field.mapHeight;
    const sx = mw / W;
    const sy = mh / H;

    miniCtx.save();
    miniCtx.fillStyle = '#182b1e';
    miniCtx.fillRect(0, 0, mw, mh);

    // Western sea strip
    miniCtx.fillStyle = '#1c3e5e';
    miniCtx.fillRect(0, 0, Math.round(140 * sx), mh);

    // Roads
    miniCtx.strokeStyle = 'rgba(204, 185, 140, 0.35)';
    miniCtx.lineWidth = 1;
    for (const b of Object.values(state.bases)) {
      for (const nid of b.neighbors) {
        if (nid < b.id) continue;
        const nb = state.bases[nid];
        if (!nb) continue;
        miniCtx.beginPath();
        miniCtx.moveTo(b.x * sx, b.y * sy);
        miniCtx.lineTo(nb.x * sx, nb.y * sy);
        miniCtx.stroke();
      }
    }

    // Bases
    for (const b of Object.values(state.bases)) {
      const fac = b.owner ? state.factions[b.owner] : null;
      miniCtx.fillStyle = fac ? fac.color : TUNING.visuals.neutralColor;
      miniCtx.beginPath();
      miniCtx.arc(b.x * sx, b.y * sy, b.kind === 'castle' ? 4.5 : 3.4, 0, Math.PI * 2);
      miniCtx.fill();
    }

    // Squads
    for (const sq of Object.values(state.squads)) {
      if (getSquadAliveCount(state, sq).generals <= 0) continue;
      const isPlayer = sq.id === state.selectedSquadId;
      miniCtx.fillStyle = isPlayer
        ? '#f6c453'
        : sq.factionId === state.playerFactionId
        ? '#67c2ff'
        : '#ff5263';
      miniCtx.beginPath();
      miniCtx.arc(sq.x * sx, sq.y * sy, isPlayer ? 3.8 : 2.6, 0, Math.PI * 2);
      miniCtx.fill();
    }

    // Viewport rectangle
    miniCtx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
    miniCtx.lineWidth = 1.5;
    miniCtx.strokeRect(
      this.camera.x * sx,
      this.camera.y * sy,
      Math.min(mw, viewW * sx),
      Math.min(mh, viewH * sy)
    );

    miniCtx.restore();
  }
}
