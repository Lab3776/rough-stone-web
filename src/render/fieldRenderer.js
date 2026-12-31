// ============================================================================
// Rough Stone - Field Overworld Canvas Renderer
// RS-0005 Req 1: Player-centered scrolling camera (Vampire Survivors style),
// AoE3-scale Fog of War, terrain & base locations faintly visible as map,
// out-of-vision squads hidden, stale remembered base intel outside vision,
// no minimap.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { getSquadAliveCount } from '../core/state.js';
import {
  computeFieldVisionSnapshot,
  ensureVisionState,
  getActiveAllyGhosts,
  isPointInFieldVision,
  isSquadVisibleOnField,
  updateFieldVisionMemory,
} from '../sim/visionSim.js';
import { getActiveRumorMarkers } from '../sim/intelSim.js';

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
    this.camera = { x: 0, y: 0 };
    this.clickPing = null; // { x, y, t }
    this.captureBursts = []; // { x, y, color, t, maxT }
    this.fogCanvas = null;
    this.fogCtx = null;
    this.lastRenderInfo = null;
  }

  triggerCaptureBurst(worldX, worldY, color) {
    this.captureBursts.push({ x: worldX, y: worldY, color, t: 1.1, maxT: 1.1 });
  }

  /**
   * Vampire Survivors-style unclamped centering: puts (worldX, worldY) at exact
   * screen center (viewW/2, viewH/2) regardless of proximity to map edges.
   */
  centerOn(worldX, worldY, viewW, viewH) {
    this.camera.x = worldX - viewW / 2;
    this.camera.y = worldY - viewH / 2;
  }

  lockCameraToAnchor(state, viewW, viewH) {
    const snapshot = computeFieldVisionSnapshot(state);
    this.centerOn(snapshot.anchorX, snapshot.anchorY, viewW, viewH);
    return snapshot;
  }

  screenToWorld(sx, sy) {
    return { x: sx + this.camera.x, y: sy + this.camera.y };
  }

  worldToScreen(wx, wy) {
    return { x: wx - this.camera.x, y: wy - this.camera.y };
  }

  triggerPing(worldX, worldY) {
    this.clickPing = { x: worldX, y: worldY, t: 0.7 };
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

  render(ctx, viewW, viewH, state, dt) {
    if (this.clickPing) {
      this.clickPing.t -= dt;
      if (this.clickPing.t <= 0) this.clickPing = null;
    }

    // Ensure vision memory is fresh even when paused (e.g. initial frame or teleport)
    const snapshot = updateFieldVisionMemory(state);
    this.centerOn(snapshot.anchorX, snapshot.anchorY, viewW, viewH);

    ctx.save();
    // Out-of-bounds deep sea / parchment void so camera stays centered even near map edges
    ctx.fillStyle = TUNING.vision.fieldOutOfBoundsBg || '#0c131f';
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.save();
    ctx.translate(-this.camera.x, -this.camera.y);

    this._drawTerrain(ctx, state);
    this._drawRoads(ctx, state);
    const renderedBaseStates = this._drawBases(ctx, state, snapshot);
    this._drawAllyLinks(ctx, state, snapshot);
    this._drawMarchLines(ctx, state, snapshot);
    const squadVisibility = this._drawSquads(ctx, state, snapshot);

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
      if (!isPointInFieldVision(snapshot, b.x, b.y)) continue;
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

    // Fog of War overlay in screen space (terrain & map base landmarks show faintly underneath)
    this._drawFogOfWar(ctx, viewW, viewH, snapshot);

    // Req 2: Draw fading last-seen ghosts for allied squads that drifted out of vision link
    const allyGhosts = getActiveAllyGhosts(state, snapshot);
    this._drawAllyGhosts(ctx, allyGhosts);

    // Req 3: Draw faint rough-area rumor ripples for delivered retainer/spy reports (never exact coords)
    const rumorMarkers = getActiveRumorMarkers(state);
    this._drawRumorMarkers(ctx, rumorMarkers, snapshot);

    ctx.restore();

    const anchorScreen = this.worldToScreen(snapshot.anchorX, snapshot.anchorY);
    this.lastRenderInfo = {
      viewW,
      viewH,
      camera: { x: Number(this.camera.x.toFixed(2)), y: Number(this.camera.y.toFixed(2)) },
      anchorSquadId: snapshot.anchorSquadId,
      anchorWorld: { x: Number(snapshot.anchorX.toFixed(2)), y: Number(snapshot.anchorY.toFixed(2)) },
      anchorScreen: { x: Number(anchorScreen.x.toFixed(2)), y: Number(anchorScreen.y.toFixed(2)) },
      visionSources: snapshot.sources.map((s) => ({ ...s })),
      linkedAllyIds: [...snapshot.linkedAllyIds],
      baseVisionIds: [...(snapshot.baseVisionIds || [])],
      allyGhosts: allyGhosts.map((g) => ({ ...g })),
      rumorMarkers: rumorMarkers.map((r) => ({ ...r })),
      visibleSquadIds: squadVisibility.visibleSquadIds,
      hiddenSquadIds: squadVisibility.hiddenSquadIds,
      visibleEnemySquadIds: squadVisibility.visibleEnemySquadIds,
      hiddenEnemySquadIds: squadVisibility.hiddenEnemySquadIds,
      renderedBaseStates,
    };
  }

  _drawFogOfWar(ctx, viewW, viewH, snapshot) {
    const fCtx = this._ensureFogCanvas(viewW, viewH);
    const darkness = TUNING.vision.fieldFogDarkness ?? 0.68;
    const feather = TUNING.vision.fieldFogFeatherPx ?? 56;

    fCtx.save();
    fCtx.globalCompositeOperation = 'source-over';
    fCtx.clearRect(0, 0, viewW, viewH);
    fCtx.fillStyle = `rgba(9, 14, 24, ${darkness})`;
    fCtx.fillRect(0, 0, viewW, viewH);

    // Cut smooth vision circles for player, linked allies, and player-owned bases
    fCtx.globalCompositeOperation = 'destination-out';
    const baseFeather = TUNING.vision.fieldBaseFogFeatherPx ?? 30;
    for (const src of snapshot.sources) {
      const sx = src.x - this.camera.x;
      const sy = src.y - this.camera.y;
      const isBase = src.kind === 'base';
      const srcFeather = isBase ? baseFeather : feather;
      const rOuter = src.radius + (isBase ? 6 : 10);
      const rInner = Math.max(12, src.radius - srcFeather);
      const grad = fCtx.createRadialGradient(sx, sy, rInner, sx, sy, rOuter);
      grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
      grad.addColorStop(0.72, 'rgba(0, 0, 0, 0.78)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      fCtx.fillStyle = grad;
      fCtx.beginPath();
      fCtx.arc(sx, sy, rOuter, 0, Math.PI * 2);
      fCtx.fill();
    }
    fCtx.restore();

    ctx.drawImage(this.fogCanvas, 0, 0, viewW, viewH);

    // Subtle crisp LOS boundary ring for spatial readability
    ctx.save();
    for (const src of snapshot.sources) {
      const sx = src.x - this.camera.x;
      const sy = src.y - this.camera.y;
      ctx.strokeStyle =
        src.kind === 'player'
          ? 'rgba(166, 214, 255, 0.24)'
          : src.kind === 'ally'
          ? 'rgba(110, 232, 185, 0.22)'
          : 'rgba(246, 210, 120, 0.28)';
      ctx.lineWidth = src.kind === 'base' ? 1.4 : 1.5;
      ctx.setLineDash(src.kind === 'base' ? [5, 5] : [7, 7]);
      ctx.beginPath();
      ctx.arc(sx, sy, src.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawAllyLinks(ctx, state, snapshot) {
    if (!snapshot.linkedAllyIds.length) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 232, 185, 0.36)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    for (const aid of snapshot.linkedAllyIds) {
      const sq = state.squads[aid];
      if (!sq) continue;
      ctx.beginPath();
      ctx.moveTo(snapshot.anchorX, snapshot.anchorY);
      ctx.lineTo(sq.x, sq.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawAllyGhosts(ctx, ghosts) {
    if (!ghosts || !ghosts.length) return;
    ctx.save();
    ctx.translate(-this.camera.x, -this.camera.y);
    for (const g of ghosts) {
      ctx.save();
      ctx.globalAlpha = g.alpha;

      // Dashed fading ground ring at last known position
      ctx.strokeStyle = '#7ec8ff';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.ellipse(g.x, g.y + 4, 22, 10, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Faded sprite silhouette at last seen spot (never updates to live pos!)
      this.atlas.drawSprite(
        ctx,
        g.spriteKey,
        'front',
        '#7ec8ff',
        g.x,
        g.y + 6,
        50,
        false,
        false
      );

      // Subtle label noting last seen location
      const tag = `最終確認: ${g.name}`;
      ctx.font = 'bold 10.5px "Segoe UI", sans-serif';
      const w = Math.max(66, ctx.measureText(tag).width + 10);
      ctx.fillStyle = 'rgba(13, 19, 31, 0.82)';
      ctx.fillRect(g.x - w / 2, g.y - 60, w, 16);
      ctx.strokeStyle = 'rgba(126, 200, 255, 0.7)';
      ctx.lineWidth = 1;
      ctx.strokeRect(g.x - w / 2, g.y - 60, w, 16);
      ctx.fillStyle = '#cce8ff';
      ctx.textAlign = 'center';
      ctx.fillText(tag, g.x, g.y - 48);
      ctx.restore();
    }
    ctx.restore();
  }

  _drawRumorMarkers(ctx, markers, snapshot) {
    if (!markers || !markers.length) return;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.005);
    ctx.save();
    ctx.translate(-this.camera.x, -this.camera.y);
    for (const m of markers) {
      if (isPointInFieldVision(snapshot, m.x, m.y)) continue;
      ctx.save();
      ctx.globalAlpha = m.alpha;
      const rad = 28 + pulse * 14;
      ctx.strokeStyle = m.kind === 'base_attack' ? '#ff9f59' : '#f6c453';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(m.x, m.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = 'bold 14px "Segoe UI", sans-serif';
      ctx.fillStyle = m.kind === 'base_attack' ? '#ffc28a' : '#ffe49e';
      ctx.textAlign = 'center';
      ctx.fillText('?', m.x, m.y + 5);
      ctx.restore();
    }
    ctx.restore();
  }

  _drawTerrain(ctx, state) {
    const W = TUNING.field.mapWidth;
    const H = TUNING.field.mapHeight;

    // Base meadow inside map bounds
    ctx.fillStyle = '#2d4732';
    ctx.fillRect(0, 0, W, H);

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

  _drawBases(ctx, state, snapshot) {
    const vision = ensureVisionState(state);
    const orderTargetId = state.protagonist.activeOrder && !state.protagonist.activeOrder.completed
      ? state.protagonist.activeOrder.targetBaseId
      : null;
    const renderedBaseStates = {};

    for (const b of Object.values(state.bases)) {
      const inVision = isPointInFieldVision(snapshot, b.x, b.y);
      const intel = vision.knownBases[b.id] || null;
      const r = b.kind === 'castle' ? 34 : b.kind === 'fort' ? 27 : 23;

      // Strictly use live owner only when inside vision; otherwise stale remembered owner or unknown!
      const displayOwner = inVision ? b.owner : intel ? intel.owner : 'unknown';
      const isUnknown = displayOwner === 'unknown';
      const faction = !isUnknown && displayOwner ? state.factions[displayOwner] : null;
      const color = isUnknown
        ? '#778399'
        : faction
        ? faction.color
        : TUNING.visuals.neutralColor;

      renderedBaseStates[b.id] = {
        inVision,
        displayOwner,
        actualOwner: b.owner,
        isStale: !inVision && Boolean(intel),
        lastSeenDay: intel?.lastSeenDay ?? null,
      };

      ctx.save();
      if (!inVision) {
        ctx.globalAlpha = isUnknown ? 0.68 : 0.82;
      }

      // Territory glow (only when known)
      if (!isUnknown) {
        ctx.fillStyle = faction ? faction.bgTint : 'rgba(154, 164, 184, 0.14)';
        ctx.beginPath();
        ctx.arc(b.x, b.y, r + 24, 0, Math.PI * 2);
        ctx.fill();
      }

      // Lord order pulse ring (location on map is known)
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

      // Capture progress arc: ONLY shown when inside live vision!
      if (inVision && b.captureProgress > 0 && b.capturingFaction) {
        const capCol = state.factions[b.capturingFaction]?.color || '#f6c453';
        ctx.strokeStyle = capCol;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, r + 9, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * b.captureProgress) / 100);
        ctx.stroke();
      }

      // Base structure icon (Castle / Fort / Town)
      ctx.fillStyle = isUnknown ? '#171f2e' : '#182233';
      ctx.strokeStyle = color;
      ctx.lineWidth = inVision ? 3.5 : 2.5;
      if (!inVision) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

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

      // Unknown marker overlay on unvisited bases
      if (isUnknown) {
        ctx.font = 'bold 14px "Segoe UI", sans-serif';
        ctx.fillStyle = '#d3ddf0';
        ctx.textAlign = 'center';
        ctx.fillText('?', b.x, b.y + 5);
      }

      // Label plate
      ctx.font = 'bold 12px "Segoe UI", sans-serif';
      const subTag = inVision
        ? ''
        : isUnknown
        ? ' (?)'
        : ` (第${intel.lastSeenDay}日確認)`;
      const label = `${b.name}${subTag}`;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(13, 19, 31, 0.84)';
      ctx.fillRect(b.x - tw / 2 - 7, b.y + r + 5, tw + 14, 20);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x - tw / 2 - 7, b.y + r + 5, tw + 14, 20);
      ctx.fillStyle = inVision ? '#f3f7ff' : '#c6d2e8';
      ctx.textAlign = 'center';
      ctx.fillText(label, b.x, b.y + r + 19);
      ctx.restore();
    }

    return renderedBaseStates;
  }

  _drawMarchLines(ctx, state, snapshot) {
    for (const sq of Object.values(state.squads)) {
      const alive = getSquadAliveCount(state, sq);
      if (alive.generals <= 0 || sq.targetX === null || sq.targetY === null) continue;
      if (!isSquadVisibleOnField(state, snapshot, sq)) continue;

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

  _drawSquads(ctx, state, snapshot) {
    const now = performance.now();
    const list = Object.values(state.squads)
      .filter((sq) => getSquadAliveCount(state, sq).generals > 0)
      .sort((a, b) => a.y - b.y);

    const visibleSquadIds = [];
    const hiddenSquadIds = [];
    const visibleEnemySquadIds = [];
    const hiddenEnemySquadIds = [];

    for (const sq of list) {
      const isAlly = sq.factionId === state.playerFactionId;
      const visible = isSquadVisibleOnField(state, snapshot, sq);
      if (!visible) {
        hiddenSquadIds.push(sq.id);
        if (!isAlly) hiddenEnemySquadIds.push(sq.id);
        continue;
      }
      visibleSquadIds.push(sq.id);
      if (!isAlly) visibleEnemySquadIds.push(sq.id);

      const alive = getSquadAliveCount(state, sq);
      const leaderId = sq.generalIds.find((gid) => state.generals[gid]?.status === 'alive') || sq.generalIds[0];
      const leader = state.generals[leaderId];
      const isSelected = sq.id === state.selectedSquadId;
      const isAnchor = sq.id === snapshot.anchorSquadId;
      const outline = isAlly ? TUNING.visuals.allyOutlineColor : TUNING.visuals.enemyOutlineColor;
      const isMoving = Math.abs(sq.vx) > 1 || Math.abs(sq.vy) > 1;
      const bob = isMoving ? Math.abs(Math.sin(now * 0.012)) * 5 : 0;

      ctx.save();
      // Selection / ground ring
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.beginPath();
      ctx.ellipse(sq.x, sq.y + 4, 22, 10, 0, 0, Math.PI * 2);
      ctx.fill();

      if (isSelected || isAnchor) {
        ctx.strokeStyle = isSelected ? '#f6c453' : '#74d1ff';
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
      const isLinkedAlly = isAlly && !isAnchor && snapshot.linkedAllyIds.includes(sq.id);
      const tag = `${isAnchor ? '★' : isLinkedAlly ? '◎' : ''}${isDefendingBase ? '🛡' : ''}${alive.total}人`;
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

      // Skirmish swords indicator if AI vs AI fighting inside vision
      if (sq.inSkirmishWith) {
        ctx.fillStyle = '#f6c453';
        ctx.font = 'bold 13px sans-serif';
        ctx.fillText('⚔ 交戦中', sq.x, sq.y - 72);
      }

      ctx.restore();
    }

    return {
      visibleSquadIds,
      hiddenSquadIds,
      visibleEnemySquadIds,
      hiddenEnemySquadIds,
    };
  }
}
