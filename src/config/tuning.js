// ============================================================================
// Rough Stone - Central Tuning File (調整数値の集約ファイル)
// All gameplay balance, timing, layout, and system constants live here.
// ============================================================================

export const TUNING = {
  meta: {
    title: 'Rough Stone',
    saveKey: 'rough_stone_save_v1',
    saveVersion: 2,
    maxEventLog: 80,
  },

  // --------------------------------------------------------------------------
  // 5-Stat Derived Combat Formulas (武力・統率・知力・魅力・体力)
  // --------------------------------------------------------------------------
  stats: {
    baseHp: 115,
    hpPerVitality: 3.6,
    hpPerMight: 0.45,
    baseAtk: 6,
    atkPerMight: 0.46,
    atkPerInt: 0.08,
    baseDef: 4,
    defPerVitality: 0.2,
    defPerLeadership: 0.14,
    magicAtkPerInt: 0.48,
    magicAtkPerCharm: 0.12,
    maxStatValue: 150,
    // Soldier combat stats scale with general's stats (primarily leadership), NOT general level
    soldierScaling: {
      baseScale: 0.65,
      hpLeadershipFactor: 0.0095,
      hpCharmFactor: 0.0025,
      atkLeadershipFactor: 0.009,
      atkMightFactor: 0.003,
      atkIntFactorForMagic: 0.005,
      defLeadershipFactor: 0.01,
      defVitalityFactor: 0.002,
    },
  },

  // --------------------------------------------------------------------------
  // Field (Overworld) Simulation
  // --------------------------------------------------------------------------
  field: {
    mapWidth: 2400,
    mapHeight: 1500,
    baseSquadSpeed: 66,         // RS-0003 Req1: 108 -> 66 px/sec at 1x speed (-38.9%)
    roadSpeedMultiplier: 1.22,  // RS-0003 Req1: 1.28 -> 1.22 (road 138.2 -> 80.5 px/sec)
    speedPresets: [0, 1, 2, 4], // Pause, 1x, 2x, 4x
    contactRadius: 42,          // distance between opposing squads to trigger battle
    baseInteractRadius: 56,     // distance to enter / capture a base
    // RS-0004 Req 1: battleCooldownSec removed; post-battle separation prevents chain battles
    // RS-0004 Req 2: Billiard-style field push (each squad pushes opponent along own advance direction by alive count)
    pushPxPerUnit: 4.0,             // px displaced per surviving unit (25v24 -> 96px & 100px, ~236px apart)
    pushMinSeparationMargin: 8,     // safety buffer above contactRadius (42+8=50px) if both survive and still overlap
    retreatPullbackDist: 140,       // explicit pullback distance when a squad retreats / leaves a base
    retreatHoldoutSec: 6.0,         // RS-0007: game-seconds a retreated AI squad avoids re-entering abandoned base (> 4.17s capture)
    aiLastBaseDefendRange: 260,     // RS-0007: hold position on faction's last base when enemy approaches within this range
    aiSkirmishGeneralChipFactor: 0.45, // RS-0007: HP damage factor on screened generals during AI skirmish
    aiSkirmishExposedGeneralDmgBase: 0.36, // RS-0007: min HP ratio damage on exposed (0-soldier) generals per AI skirmish
    // RS-0004 Req 3: Base defense pushback & defender retreat decision (personality + intelligence)
    baseDefenseFixed: 60,           // slightly above max 55: ((60 + defAlive) - atkAlive) * pushPxPerUnit (1 vs 55 -> 6*4 = 24px)
    defenseRetreat: {
      baseThreshold: 0.36,          // baseline remaining ratio to retreat when disadvantaged
      intWeight: 0.24,              // high intelligence -> retreats earlier to preserve squad
      aggWeight: 0.22,              // high aggression -> holds near annihilation
      minThreshold: 0.08,           // aggressive low-int floor (e.g. Kael/Garrick: 8%)
      maxThreshold: 0.60,           // wise calm ceiling (e.g. Shuren: ~55%)
      outnumberedOddsStart: 1.5,    // odds ratio above which wise commanders withdraw even earlier
      outnumberedIntBonusMax: 0.22, // max extra threshold for high-int commanders facing overwhelming odds
      disadvantageRatio: 1.15,      // attacker force advantage threshold for defender to consider retreat
      minBattleElapsedSec: 1.5,     // minimum combat time before AI defender evaluates retreat
    },
    aiThinkIntervalSec: 0.65,   // AI world squad decision cadence
    aiAutoBattleResolveSec: 2.2,// duration of off-screen AI-vs-AI skirmish ticks
    baseCaptureRatePerSec: 24,  // progress % per second when unopposed squad sits on enemy/neutral base
    daySeconds: 8.0,            // 1 in-game day = 8 real seconds at 1x
    incomeIntervalDays: 3,      // treasury & salary payout every N days
    garrisonRegenPerDay: 2,     // soldiers recovered per day while stationed at allied base
    maxSquadsPerFaction: 4,
    aiSpawnCooldownDays: 6,
  },

  // --------------------------------------------------------------------------
  // Battle (55 vs 55 Dragon Force + Mobile Legends Hybrid)
  // --------------------------------------------------------------------------
  battle: {
    arenaWidth: 1600,
    arenaHeight: 1000,
    // RS-0005 Req 4: Allies spawn bottom-left, enemies top-right within initial battle sight (no AoE off-vision start)
    allySpawnOrigin: { x: 525, y: 655 },
    enemySpawnOrigin: { x: 865, y: 475 },
    maxGeneralsPerSquad: 5,
    maxSoldiersPerGeneral: 10,  // 5 * (1 + 10) = 55 per side
    durationSec: 60,            // ~1 minute target per battle (SPEC §2)
    triangleAdvantage: 1.35,    // 槍 > 騎馬 > 弓 > 槍
    triangleDisadvantage: 0.75,
    heavyVsArcherResist: 0.62,  // 重装は弓に対して大幅軽減
    heavyVsPhysicalResist: 0.76,// 重装は槍・騎馬など物理に強い
    mageVsHeavyBonus: 1.62,     // 魔道は重装に強い
    cavalryVsMageBonus: 1.48,   // 騎馬は魔道に強い
    mageVsCavalryPenalty: 0.76, // 魔道は騎馬に弱い
    preferredTroopAtkBonus: 1.22,
    preferredTroopDefBonus: 1.15,
    generalMoveSpeed: 74,       // RS-0003 Req1: 118 -> 74 px/sec (-37.3%)
    soldierMoveSpeed: 78,       // RS-0003 Req1: 124 -> 78 px/sec (-37.1%)
    protagonistSpeedBonus: 1.04,
    attackRangeMelee: 44,
    attackRangeSpear: 54,
    attackRangeArcher: 235,
    attackRangeMage: 220,
    attackRangeDragon: 135,
    projectileSpeed: 420,
    arrowDamageScale: 0.92,
    hitFlashSec: 0.14,
    pushGaugeMax: 100,          // -100 (enemy pushed to bottom-left) .. +100 (ally pushed to top-right)
    rebellionCheckIntervalSec: 6.0,
    lowLoyaltyDefectionThreshold: 28,
    midBattleDefectionChance: 0.22,
    // Protagonist MOBA Skills (Fighter/Tank — 3 skills, no in-battle shop)
    skills: {
      cleave: {
        id: 'cleave',
        name: '烈風斬',
        shortLabel: '斬',
        cooldownSec: 5.5,
        radius: 112,
        damageMult: 1.9,
        knockback: 58,
      },
      dash: {
        id: 'dash',
        name: '盾突貫',
        shortLabel: '突',
        cooldownSec: 7.5,
        distance: 190,
        radius: 76,
        damageMult: 1.5,
        knockback: 75,
        stunSec: 1.4,
      },
      rally: {
        id: 'rally',
        name: '覇王の鼓舞',
        shortLabel: '必',
        cooldownSec: 12.5,
        radius: 245,
        healRatio: 0.25,
        atkBuffSec: 6.5,
        atkBuffMult: 1.32,
        shieldSec: 4.5,
        damageMult: 1.35,
      },
    },
    // AI General MOBA Representative Skills by Primary Role
    roleSkills: {
      tank: { name: '盾撃スタン', cooldownSec: 7.5, radius: 95, damageMult: 1.25, stunSec: 1.5, coverRange: 260 },
      assassin: { name: '影歩急襲', cooldownSec: 7.0, dashDist: 210, damageMult: 1.95 },
      mage: { name: '紫炎の隕星', cooldownSec: 8.0, radius: 115, damageMult: 1.7, castRange: 260 },
      support: { name: '聖光の癒やし', cooldownSec: 6.5, radius: 190, healRatio: 0.24, atkBuffSec: 5.0, atkBuffMult: 1.22 },
      marksman: { name: '疾風連射', cooldownSec: 6.5, targets: 3, damageMult: 1.15, castRange: 270 },
      fighter: { name: '烈風乱舞', cooldownSec: 7.2, radius: 105, damageMult: 1.65, knockback: 55 },
    },
    kiteMinDist: 110,           // RS-0003 Req4: 145 -> 110 (don't flee prematurely at mid-range)
    supportFollowDist: 90,      // RS-0003 Req4: 110 -> 90 (stay close behind allies)
    tankCoverTriggerDist: 175,  // RS-0003 Req4: 155 -> 175 (reliably peel for nearby backliners)
    // RS-0003 Req4: Allied AI Cohesion & Backline Positioning
    cohesionSoftDist: 140,      // soft pull toward allied group centroid
    cohesionMaxDist: 200,       // normal generals never wander solo beyond this leash
    backlineBehindDist: 80,     // target offset behind allied frontline for support/mage/marksman
    backlineMaxDist: 155,       // hard tether keeping backliners close behind allies
    assassinLeashDist: 235,     // non-outlier assassins dive enemy backline only within teamfight
    soldierLeashDist: 170,      // soldiers stay cohesive with their commanding general
    normalAttackCooldownSec: 0.52,
    autoDashMinElapsedSec: 1.8, // prevent frame-0 auto-dash solo suicide when enemies start in sight
    // AI Personality Outlier thresholds (intelligence & aggression 0..100)
    // RS-0003 Req4: Tightened to extreme outliers only (2 of 18 generals: Garrick & Kael)
    aiRecklessAggression: 88,   // 72 -> 88
    aiRecklessMaxInt: 32,       // 45 -> 32
    aiDisobeyDefendChance: 0.55,
    // Tactical Order Retreat, Rearguard (殿) & Solo Escape
    retreat: {
      escapeEdgeMargin: 86,         // px from left or bottom edge = ally escape zone
      retreatSpeedBoost: 1.12,      // RS-0003 Req1: 1.08 -> 1.12 for clean retreat cadence at calmer speed
      disobeyHighAggression: 88,    // RS-0003 Req4: 74 -> 88 (extreme outliers only)
      disobeyLowInt: 32,            // RS-0003 Req4: 42 -> 32
      disobeyHighChance: 0.85,      // extreme reckless outliers (Garrick, Kael) ignore retreat
      disobeyMedChance: 0,          // RS-0003 Req4: 0.35 -> 0 (normal generals obey orders)
      recklessOnlyFinishSec: 3.5,   // end battle shortly after all obeying units escaped
      soloEscapeMinElapsedSec: 1.0,
      soloEscapeAbandonLossRate: 0.28,
      // Penalties (代償)
      retreatMeritPenalty: 8,
      retreatEvalPenalty: 10,
      retreatLoyaltyPenalty: 4,
      rearguardMeritBonus: 10,      // 殿成功時は功績+・忠誠+・評価低下軽減
      rearguardEvalPenalty: 4,
      rearguardLoyaltyBonus: 5,
      soloEscapeMeritPenalty: 18,
      soloEscapeEvalPenalty: 22,
      soloEscapeLoyaltyPenalty: 14,
    },
  },

  // --------------------------------------------------------------------------
  // Formation & Unit Cost
  // --------------------------------------------------------------------------
  formation: {
    baseSquadCostAllowance: 10, // base plus leader's leadership/charm contribution
    leadershipCostFactor: 0.22,
    charmCostFactor: 0.14,
    dragonMaxPerGeneral: 2,
    dragonUnitCost: 9,
  },

  // --------------------------------------------------------------------------
  // Domestic Affairs & Economy (Personal vs Faction)
  // --------------------------------------------------------------------------
  domestic: {
    replenishCostPerSoldier: 12,
    replenishCostPerDragon: 120,
    recruitBaseCost: 220,
    personalDailySalaryByRank: [18, 32, 55, 95], // Paid every in-game day (personalGold only)
    personalSalaryByRank: [54, 96, 165, 285],    // Reference 3-day equivalent
    battleWinPersonalBonus: 80,
    battleKillPersonalBonus: 8,
    battleDrawPersonalBonus: 25,
    battleWinFactionBonus: 180,
    itemPrices: {
      medicine: 50,
      rations: 40,
      warhorse: 130,
    },
    equipmentMaxSlots: 4,
    equipmentDistributeLoyaltyGain: 6,
    giftLoyaltyGain: 14,
    goldGiftAmount: 40,
    goldGiftLoyaltyGain: 9,
  },

  // --------------------------------------------------------------------------
  // Growth, Loyalty, Rank & Protagonist Survival
  // --------------------------------------------------------------------------
  growth: {
    xpPerKill: 18,
    xpPerGeneralKill: 75,
    xpPerAssist: 7,
    assistXpRadius: 240,
    xpPerBattleParticipation: 25,
    xpPerWinBonus: 40,
    xpBaseToLevel: 80,
    xpLevelScale: 1.38,
    feRollStatGain: 1,
    manualStatPointGain: 1,
    levelUpHealRatio: 0.16,
    protagonistDeathHpChance: 0.25,   // lethal chance if protagonist falls in battle
    protagonistCaptureChance: 0.30,   // captured chance if not killed
    protagonistInjuryDays: 4,
    captureRansomCost: 140,
    captureEscapeChance: 0.48,
    orderIntervalDays: 4,
    orderRewardGold: 55,
    orderMeritGain: 24,
    fieldDefectionMaxLoyalty: 22,
    fieldDefectionDailyChance: 0.08,
    meritEvaluationNoise: 0.45,       // decouples merit from evaluation/promotion
    promotionEvalThresholds: [0, 45, 115, 240],
  },

  // --------------------------------------------------------------------------
  // Vision & Fog of War (RS-0005: Field Vision, Ally Share, Reports, Battle)
  // --------------------------------------------------------------------------
  vision: {
    // Req 1: Field vision (AoE3-inspired local LOS around player character)
    fieldPlayerRadius: 320,         // px (~50% of 1280px screen width; ~4.8s warning at 66px/s)
    fieldBaseRadius: 130,           // RS-0006 Req 1: narrow permanent watch vision around player-owned bases (40.6% of 320px)
    fieldBaseFogFeatherPx: 30,      // compact soft fog transition suited for narrow 130px base watch circle
    fieldFogFeatherPx: 56,          // soft radial fog edge transition
    fieldFogDarkness: 0.68,         // shroud opacity over unexplored/out-of-vision map (terrain & base spots faintly visible)
    fieldOutOfBoundsBg: '#0c131f',  // void/sea margin beyond 2400x1500 map so player stays centered near edges
    // Req 2: Allied vision sharing when nearby & coordinated
    allyLinkRange: 420,             // px from player anchor squad to maintain vision sharing
    fieldAllyRadius: 240,           // px vision radius contributed by each linked allied squad
    allyGhostFadeSec: 14.0,         // game-seconds for an unlinked ally's last-seen marker to fade out
    // Req 3: Delayed & vague reports from retainers/spies (higher volume & rough quality in King mode)
    reports: {
      maxStoredReports: 24,
      rumorMarkerDurationSec: 18.0, // faint rough-area rumor pulse after report delivery
      protagonist: {
        pollIntervalSec: 5.5,       // game-seconds between periodic distant scouting checks
        movementReportChance: 0.45, // lower volume for a frontline officer
        eventReportChance: 0.78,    // distant base attacks / captures / skirmishes
        maxPerPoll: 1,
        baseDelaySec: 4.5,          // courier travel base delay (game-seconds)
        delayPer1000Px: 4.2,        // extra delay per 1000px distance
        minDelaySec: 4.0,
        maxDelaySec: 12.0,
        areaJitterPx: 95,           // wide rumor jitter (never exact coordinates)
        cooldownSameSubjectSec: 14.0,
        includeFaction: false,
        includeRoughScale: false,
        includeDestHint: false,
      },
      king: {
        pollIntervalSec: 2.6,       // ~2x more frequent spy & retainer reports
        movementReportChance: 0.92, // spy network reliably reports distant movements
        eventReportChance: 0.98,    // nearly all distant base threats/captures reported
        maxPerPoll: 2,
        baseDelaySec: 2.6,          // faster relay couriers (still clearly delayed)
        delayPer1000Px: 2.6,
        minDelaySec: 2.5,
        maxDelaySec: 7.5,
        areaJitterPx: 60,           // rough area indicator (still never exact position)
        cooldownSameSubjectSec: 8.0,
        includeFaction: true,       // identifies enemy faction
        includeRoughScale: true,    // qualitative scale (小規模/中規模/大軍 — never exact count)
        includeDestHint: true,      // rough destination area hint
      },
    },
    // Req 4: Battle vision (zoomed-in, wider than field 320px, hides off-screen/rear/reinforcements)
    battleVisionRadius: 420,        // px (> fieldPlayerRadius 320px)
    battleVisionForwardBias: 75,    // px forward shift along facing -> 495px ahead, 345px behind
    battleFogFeatherPx: 64,         // soft battle fog radial edge
    battleFogDarkness: 0.74,        // deep shroud over unseen rear/flanks/reinforcements
    battleZoomDesktop: 1.10,        // zoomed-in feel on desktop (>= 900px)
    battleZoomMobileLand: 0.84,     // mobile landscape zoom
    battleZoomMobilePort: 0.64,     // mobile portrait zoom
    battleOutOfBoundsBg: '#162219', // perimeter background outside arena so protagonist stays centered
  },

  // --------------------------------------------------------------------------
  // Visuals & Outlines
  // --------------------------------------------------------------------------
  visuals: {
    allyOutlineColor: '#2998ff',
    enemyOutlineColor: '#ff384c',
    neutralColor: '#9aa4b8',
    outlineThickness: 2,
    spriteDrawHeightGeneral: 64,
    spriteDrawHeightSoldier: 44,
    spriteDrawHeightDragon: 78,
  },
};
