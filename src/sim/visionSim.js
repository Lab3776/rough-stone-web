// ============================================================================
// Rough Stone - Vision & Fog of War Simulation (Pure Logic, No DOM/Canvas)
// RS-0005: Player-only knowledge, player-centered camera anchor (Protagonist
// or King), field vision circles, allied vision sharing & last-seen ghosts,
// stale remembered base intel.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { getSquadAliveCount } from '../core/state.js';

function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * Returns the player character's general ID:
 * - protagonist mode: gen_protag
 * - king mode: ruler of playerFactionId (e.g. gen_aldric)
 */
export function getPlayerCharacterGeneralId(state) {
  if (!state) return null;
  if (state.mode === 'king') {
    const fac = state.factions?.[state.playerFactionId];
    if (fac?.rulerId && state.generals?.[fac.rulerId]) {
      return fac.rulerId;
    }
  }
  return state.protagonist?.generalId || null;
}

/**
 * Returns the squad that anchors the field camera (always centered on screen).
 * In King mode this is the King's own squad; in Protagonist mode the protagonist's squad.
 */
export function getFieldCameraAnchorSquad(state) {
  if (!state?.squads) return null;
  const charId = getPlayerCharacterGeneralId(state);
  const charGen = charId ? state.generals?.[charId] : null;
  if (charGen?.squadId && state.squads[charGen.squadId]) {
    return state.squads[charGen.squadId];
  }
  const playerSq = Object.values(state.squads).find(
    (s) => s.isPlayerSquad && s.factionId === state.playerFactionId && getSquadAliveCount(state, s).generals > 0
  );
  if (playerSq) return playerSq;
  const sel = state.squads[state.selectedSquadId];
  if (sel) return sel;
  return (
    Object.values(state.squads).find(
      (s) => s.factionId === state.playerFactionId && getSquadAliveCount(state, s).generals > 0
    ) || Object.values(state.squads)[0] || null
  );
}

export function createInitialVisionState() {
  return {
    knownBases: {}, // baseId -> { owner, garrisonCount, hasDefender, defendingSquadName, lastSeenDay, lastSeenSec }
    linkedAllyIds: [],
    allyLastSeen: {}, // squadId -> { squadId, name, x, y, seenAtSec, seenDay, spriteKey, linked }
  };
}

export function ensureVisionState(state) {
  if (!state.vision || typeof state.vision !== 'object') {
    state.vision = createInitialVisionState();
  }
  if (!state.vision.knownBases || typeof state.vision.knownBases !== 'object') {
    state.vision.knownBases = {};
  }
  if (!Array.isArray(state.vision.linkedAllyIds)) {
    state.vision.linkedAllyIds = [];
  }
  if (!state.vision.allyLastSeen || typeof state.vision.allyLastSeen !== 'object') {
    state.vision.allyLastSeen = {};
  }
  return state.vision;
}

/**
 * Computes active field vision circles for the player:
 * - RS-0005 Req 1: Player anchor squad's own vision circle (fieldPlayerRadius).
 * - RS-0005 Req 2: Nearby coordinated allied squads within allyLinkRange contribute
 *          their own vision circle (fieldAllyRadius).
 * - RS-0006 Req 1: Each player-owned base contributes a narrow watch vision circle
 *          (fieldBaseRadius, strictly player-owned only; disappears if captured).
 */
export function computeFieldVisionSnapshot(state) {
  ensureVisionState(state);
  const anchor = getFieldCameraAnchorSquad(state);
  const sources = [];
  const linkedAllyIds = [];
  const baseVisionIds = [];

  if (anchor) {
    sources.push({
      squadId: anchor.id,
      x: anchor.x,
      y: anchor.y,
      radius: TUNING.vision.fieldPlayerRadius,
      kind: 'player',
    });

    const linkRange = TUNING.vision.allyLinkRange ?? 420;
    const allyRadius = TUNING.vision.fieldAllyRadius ?? 240;

    for (const sq of Object.values(state.squads || {})) {
      if (sq.id === anchor.id) continue;
      if (sq.factionId !== state.playerFactionId) continue;
      if (getSquadAliveCount(state, sq).generals <= 0) continue;

      const d = dist(anchor.x, anchor.y, sq.x, sq.y);
      if (d <= linkRange) {
        linkedAllyIds.push(sq.id);
        sources.push({
          squadId: sq.id,
          x: sq.x,
          y: sq.y,
          radius: allyRadius,
          kind: 'ally',
        });
      }
    }
  }

  // RS-0006 Req 1: Narrow permanent vision around each player-owned base only
  const baseRadius = TUNING.vision.fieldBaseRadius ?? 130;
  for (const base of Object.values(state.bases || {})) {
    if (base.owner !== state.playerFactionId) continue;
    baseVisionIds.push(base.id);
    sources.push({
      baseId: base.id,
      x: base.x,
      y: base.y,
      radius: baseRadius,
      kind: 'base',
    });
  }

  return {
    anchorSquadId: anchor?.id || null,
    anchorX: anchor?.x ?? TUNING.field.mapWidth * 0.5,
    anchorY: anchor?.y ?? TUNING.field.mapHeight * 0.5,
    sources,
    linkedAllyIds,
    baseVisionIds,
  };
}

export function isPointInFieldVision(snapshot, x, y) {
  if (!snapshot || !snapshot.sources?.length) return false;
  for (const src of snapshot.sources) {
    if (dist(src.x, src.y, x, y) <= src.radius) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether (x, y) is inside direct squad vision (player or linked ally),
 * excluding remote player-owned base watch circles. Used by delayed courier/spy
 * reports so distant off-screen player bases still dispatch attack warnings.
 */
export function isPointInSquadVision(snapshot, x, y) {
  if (!snapshot || !snapshot.sources?.length) return false;
  for (const src of snapshot.sources) {
    if (src.kind === 'base') continue;
    if (dist(src.x, src.y, x, y) <= src.radius) {
      return true;
    }
  }
  return false;
}

/**
 * Determines whether a squad is currently visible on the field.
 * - Anchor squad: always visible.
 * - Linked allied squads (within allyLinkRange): visible.
 * - Unlinked allied squads & enemy squads: visible ONLY if inside an active vision circle.
 */
export function isSquadVisibleOnField(state, snapshot, squad) {
  if (!squad) return false;
  if (snapshot?.anchorSquadId && squad.id === snapshot.anchorSquadId) return true;
  if (
    squad.factionId === state.playerFactionId &&
    snapshot?.linkedAllyIds?.includes(squad.id)
  ) {
    return true;
  }
  return isPointInFieldVision(snapshot, squad.x, squad.y);
}

/**
 * Returns fading last-seen ghost markers for allied squads that recently lost
 * vision link (outside allyLinkRange and outside active vision).
 */
export function getActiveAllyGhosts(state, snapshot) {
  const vision = ensureVisionState(state);
  const nowSec = state.totalElapsedSec || 0;
  const fadeSec = TUNING.vision.allyGhostFadeSec ?? 14.0;
  const ghosts = [];

  for (const entry of Object.values(vision.allyLastSeen)) {
    const sq = state.squads?.[entry.squadId];
    if (!sq || sq.factionId !== state.playerFactionId || getSquadAliveCount(state, sq).generals <= 0) {
      continue;
    }
    if (isSquadVisibleOnField(state, snapshot, sq)) continue;

    const ageSec = Math.max(0, nowSec - (entry.seenAtSec ?? 0));
    if (ageSec >= fadeSec) continue;

    const alpha = Math.max(0, Math.min(0.75, 0.75 * (1 - ageSec / fadeSec)));
    ghosts.push({
      squadId: entry.squadId,
      name: entry.name,
      x: entry.x,
      y: entry.y,
      spriteKey: entry.spriteKey || 'silver_knight',
      seenDay: entry.seenDay ?? state.day,
      ageSec: Number(ageSec.toFixed(2)),
      alpha: Number(alpha.toFixed(3)),
    });
  }
  return ghosts;
}

/**
 * Updates remembered base intel and allied last-seen ghost memory.
 */
export function updateFieldVisionMemory(state) {
  const vision = ensureVisionState(state);
  const snapshot = computeFieldVisionSnapshot(state);
  vision.linkedAllyIds = snapshot.linkedAllyIds;

  const nowSec = state.totalElapsedSec || 0;
  const fadeSec = TUNING.vision.allyGhostFadeSec ?? 14.0;
  const aliveSquads = Object.values(state.squads || {}).filter(
    (s) => getSquadAliveCount(state, s).generals > 0
  );

  // 1) Update remembered base ownership & garrison ONLY inside active vision
  for (const base of Object.values(state.bases || {})) {
    if (!isPointInFieldVision(snapshot, base.x, base.y)) continue;

    let defendingSquad = null;
    for (const sq of aliveSquads) {
      if (
        sq.factionId === base.owner &&
        dist(sq.x, sq.y, base.x, base.y) <= TUNING.field.baseInteractRadius
      ) {
        defendingSquad = sq;
        break;
      }
    }
    const garrisonCount = defendingSquad ? getSquadAliveCount(state, defendingSquad).total : 0;
    vision.knownBases[base.id] = {
      owner: base.owner,
      garrisonCount,
      hasDefender: Boolean(defendingSquad),
      defendingSquadName: defendingSquad ? defendingSquad.name : null,
      lastSeenDay: state.day,
      lastSeenSec: Number(nowSec.toFixed(2)),
    };
  }

  // 2) Track allied squads' last-seen positions & expire stale ghosts
  const seenIds = new Set();
  for (const sq of aliveSquads) {
    if (sq.factionId !== state.playerFactionId || sq.id === snapshot.anchorSquadId) continue;
    seenIds.add(sq.id);
    const visible = isSquadVisibleOnField(state, snapshot, sq);
    if (visible) {
      const leaderId = sq.generalIds.find((gid) => state.generals[gid]?.status === 'alive') || sq.generalIds[0];
      const leader = state.generals[leaderId];
      vision.allyLastSeen[sq.id] = {
        squadId: sq.id,
        name: sq.name,
        x: sq.x,
        y: sq.y,
        seenAtSec: nowSec,
        seenDay: state.day,
        spriteKey: leader?.spriteKey || 'silver_knight',
        linked: snapshot.linkedAllyIds.includes(sq.id),
      };
    } else if (vision.allyLastSeen[sq.id]) {
      vision.allyLastSeen[sq.id].linked = false;
      const ageSec = nowSec - (vision.allyLastSeen[sq.id].seenAtSec ?? 0);
      if (ageSec >= fadeSec) {
        delete vision.allyLastSeen[sq.id];
      }
    }
  }

  // Clean up entries for dead or defected squads
  for (const sid of Object.keys(vision.allyLastSeen)) {
    if (!seenIds.has(sid)) {
      delete vision.allyLastSeen[sid];
    }
  }

  // In King mode, if selected squad lost contact/vision, return selection to the King
  if (
    state.mode === 'king' &&
    snapshot.anchorSquadId &&
    state.selectedSquadId &&
    state.selectedSquadId !== snapshot.anchorSquadId
  ) {
    const selSq = state.squads[state.selectedSquadId];
    if (!selSq || !isSquadVisibleOnField(state, snapshot, selSq)) {
      state.selectedSquadId = snapshot.anchorSquadId;
    }
  }

  return snapshot;
}

/**
 * Computes base counts strictly from player-known (remembered) base intel.
 * Never reveals omniscient live ownership of unvisited/unobserved bases.
 */
export function getKnownFactionBaseSummary(state) {
  const vision = ensureVisionState(state);
  const counts = { azure: 0, crimson: 0, verdant: 0, neutral: 0, unknown: 0 };
  for (const base of Object.values(state.bases || {})) {
    const intel = vision.knownBases[base.id];
    if (!intel) {
      counts.unknown += 1;
    } else if (intel.owner && counts[intel.owner] !== undefined) {
      counts[intel.owner] += 1;
    } else {
      counts.neutral += 1;
    }
  }
  return counts;
}
