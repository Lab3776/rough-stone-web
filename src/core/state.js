// ============================================================================
// Rough Stone - Core Game State Factory & Helpers
// Pure data state (no DOM / Canvas references) for easy Unity/Godot porting.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { FACTIONS, BASES, GENERALS_TEMPLATE, TROOP_TYPES, RANKS } from '../data/worldData.js';
import { syncGeneralDerivedStats } from './stats.js';
import { createInitialVisionState, updateFieldVisionMemory } from '../sim/visionSim.js';
import { createInitialIntelState } from '../sim/intelSim.js';

export function cloneData(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function createInitialState(mode = 'protagonist') {
  const isKingMode = mode === 'king';
  const playerFactionId = 'azure';

  const factions = {};
  for (const f of FACTIONS) {
    factions[f.id] = {
      ...cloneData(f),
      treasury: f.startingTreasury,
      aiSpawnTimer: 0,
    };
  }

  const bases = {};
  for (const b of BASES) {
    bases[b.id] = {
      ...cloneData(b),
      captureProgress: 0,
      capturingFaction: null,
      garrisonPower: b.kind === 'castle' ? 100 : b.kind === 'fort' ? 60 : 35,
    };
  }

  const generals = {};
  for (const g of GENERALS_TEMPLATE) {
    const startLv = Math.max(1, g.level || 1);
    const scaledNextXp = Math.round(
      TUNING.growth.xpBaseToLevel * Math.pow(TUNING.growth.xpLevelScale, startLv - 1)
    );
    generals[g.id] = syncGeneralDerivedStats(
      {
        ...cloneData(g),
        xp: 0,
        nextXp: scaledNextXp,
        unspentStatPoints: 0,
        equipment: [],
        status: 'alive', // 'alive' | 'injured' | 'captured' | 'dead'
        injuryDays: 0,
        capturedBy: null,
        squadId: null,
        kills: 0,
      },
      { fullHeal: true }
    );
  }

  // Build initial squads (2 per faction, with protagonist in Azure's Vanguard squad)
  const squads = {};

  // Player's primary squad (Azure Vanguard — starts near White Birch Town / Blue Capital)
  squads['sq_azure_1'] = createSquadObject({
    id: 'sq_azure_1',
    name: isKingMode ? '蒼鉄第一軍' : '蒼鉄・先遣隊（主人公所属）',
    factionId: 'azure',
    isPlayerSquad: !isKingMode,
    x: 560,
    y: 840,
    generalIds: ['gen_protag', 'gen_claire', 'gen_garrick', 'gen_mira', 'gen_doran'],
    baseId: 'base_west_town',
  });

  // Azure Royal Guard squad (King Aldric's own squad — camera anchor in King mode)
  squads['sq_azure_2'] = createSquadObject({
    id: 'sq_azure_2',
    name: isKingMode ? '蒼鉄王城近衛軍（王様）' : '蒼鉄王城近衛軍',
    factionId: 'azure',
    isPlayerSquad: isKingMode,
    x: 410,
    y: 1120,
    generalIds: ['gen_aldric'],
    baseId: 'base_blue_cap',
  });

  // Crimson Vanguard squad (active on eastern front)
  squads['sq_crimson_1'] = createSquadObject({
    id: 'sq_crimson_1',
    name: '紅蓮先鋒隊',
    factionId: 'crimson',
    isPlayerSquad: false,
    x: 1580,
    y: 850,
    generalIds: ['gen_kael', 'gen_shuren', 'gen_barga'],
    baseId: 'base_east_fort',
  });

  // Crimson Empress squad
  squads['sq_crimson_2'] = createSquadObject({
    id: 'sq_crimson_2',
    name: '紅蓮女帝親衛軍',
    factionId: 'crimson',
    isPlayerSquad: false,
    x: 1990,
    y: 940,
    generalIds: ['gen_valeria', 'gen_nyx'],
    baseId: 'base_red_cap',
  });

  // Verdant Border squad
  squads['sq_verdant_1'] = createSquadObject({
    id: 'sq_verdant_1',
    name: '翠嶺遊撃隊',
    factionId: 'verdant',
    isPlayerSquad: false,
    x: 1020,
    y: 480,
    generalIds: ['gen_sylph', 'gen_freya', 'gen_renji'],
    baseId: 'base_nw_fort',
  });

  // Verdant Marshal squad
  squads['sq_verdant_2'] = createSquadObject({
    id: 'sq_verdant_2',
    name: '翠嶺本軍',
    factionId: 'verdant',
    isPlayerSquad: false,
    x: 1260,
    y: 290,
    generalIds: ['gen_orin'],
    baseId: 'base_green_cap',
  });

  // Link generals to their squads
  for (const sq of Object.values(squads)) {
    for (const gid of sq.generalIds) {
      if (generals[gid]) generals[gid].squadId = sq.id;
    }
  }

  const state = {
    version: TUNING.meta.saveVersion,
    mode, // 'protagonist' | 'king'
    screen: 'field', // 'title' | 'field' | 'formation' | 'battle' | 'domestic' | 'ending'
    playerFactionId,
    selectedSquadId: isKingMode ? 'sq_azure_2' : 'sq_azure_1',
    activeBaseId: isKingMode ? 'base_blue_cap' : 'base_west_town',
    day: 1,
    dayProgressSec: 0,
    timeScale: 1, // 0, 1, 2, 4
    totalElapsedSec: 0,
    battleCount: 0,
    factions,
    bases,
    generals,
    squads,
    protagonist: {
      generalId: 'gen_protag',
      rank: isKingMode ? 3 : 0, // 0=足軽組頭 .. 3=大将軍/君主
      lordId: 'gen_aldric',
      factionId: 'azure',
      merit: 0,
      evaluation: 0,
      personalGold: isKingMode ? 300 : 120,
      personalItems: {
        medicine: 2,
        rations: 2,
        warhorse: 0,
      },
      equipmentBag: [],
      activeOrder: isKingMode
        ? null
        : {
            id: 'ord_init_1',
            title: '十字路の古砦へ進軍せよ',
            desc: 'アルドリック王の命：中央の「十字路の古砦」へ向かい、敵情を偵察・制圧せよ。',
            targetBaseId: 'base_center_fort',
            choice: 'pending', // 'pending' | 'obey' | 'disobey'
            issuedDay: 1,
            completed: false,
          },
      orderHistory: [],
      defectedCount: 0,
    },
    activeBattle: null, // Serialized battle context when in battle
    lastBattleReport: null,
    ending: null, // { type: 'protagonist_dead' | 'allied_unification' | 'enemy_unification', title, summary, day }
    eventLog: [
      {
        day: 1,
        text: isKingMode
          ? '君主モード開始：蒼鉄王国の全軍を率いて大陸統一を目指せ。'
          : '主人公モード開始：名もなき一武将レンとして戦場へ駆り出された。生き延び、この戦乱の果てを見届けよ。',
        kind: 'info',
      },
    ],
    uiHintsSeen: false,
    sfxMuted: false,
    vision: createInitialVisionState(),
    intel: createInitialIntelState(),
  };

  // Seed initial vision memory ONLY for bases currently inside starting vision
  updateFieldVisionMemory(state);

  return state;
}

export function createSquadObject({ id, name, factionId, isPlayerSquad, x, y, generalIds, baseId = null }) {
  return {
    id,
    name,
    factionId,
    isPlayerSquad: Boolean(isPlayerSquad),
    x,
    y,
    vx: 0,
    vy: 0,
    targetX: null,
    targetY: null,
    targetBaseId: null,
    targetSquadId: null,
    stationedBaseId: baseId,
    generalIds: [...generalIds],
    order: 'auto', // 'auto' | 'attack' | 'defend'
    aiTimerSec: 0.4,
    inSkirmishWith: null,
    skirmishTimerSec: 0,
    retreatCooldownSec: 0,
    retreatedFromBaseId: null,
  };
}

export function pushLog(state, text, kind = 'info') {
  state.eventLog.unshift({
    day: state.day,
    text,
    kind,
  });
  if (state.eventLog.length > TUNING.meta.maxEventLog) {
    state.eventLog.length = TUNING.meta.maxEventLog;
  }
}

export function getProtagonistRankInfo(state) {
  if (state.mode === 'king') return RANKS[3];
  const r = Math.max(0, Math.min(RANKS.length - 1, state.protagonist.rank));
  return RANKS[r];
}

export function getSquadCostCap(state, squad) {
  let maxLead = 40;
  let maxCharm = 40;
  for (const gid of squad.generalIds) {
    const g = state.generals[gid];
    if (!g || g.status === 'dead') continue;
    if (g.leadership > maxLead) maxLead = g.leadership;
    if (g.charm > maxCharm) maxCharm = g.charm;
  }
  return Math.round(
    TUNING.formation.baseSquadCostAllowance +
      maxLead * TUNING.formation.leadershipCostFactor +
      maxCharm * TUNING.formation.charmCostFactor
  );
}

export function getSquadCurrentCost(state, squad) {
  let total = 0;
  for (const gid of squad.generalIds) {
    const g = state.generals[gid];
    if (!g || g.status === 'dead') continue;
    const troop = TROOP_TYPES[g.troopType] || TROOP_TYPES.spear;
    total += troop.cost;
  }
  return total;
}

export function getSquadAliveCount(state, squad) {
  let gens = 0;
  let soldiers = 0;
  for (const gid of squad.generalIds) {
    const g = state.generals[gid];
    if (!g || g.status !== 'alive') continue;
    gens += 1;
    soldiers += Math.max(0, g.soldiers);
  }
  return { generals: gens, soldiers, total: gens + soldiers };
}

export function getFactionBaseCount(state, factionId) {
  return Object.values(state.bases).filter((b) => b.owner === factionId).length;
}
