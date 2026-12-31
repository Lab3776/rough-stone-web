// ============================================================================
// Rough Stone - Protagonist Career, Orders, Promotion, Loyalty & Status Logic
// Pure logic (no DOM/Canvas). Implements SPEC §1.5 & Req 9.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { RANKS } from '../data/worldData.js';
import { pushLog, getProtagonistRankInfo } from '../core/state.js';
import { issueMoveOrder, dist } from './fieldSim.js';
import { updateFieldVisionMemory } from './visionSim.js';

export function getProtagonistGeneral(state) {
  return state.generals[state.protagonist.generalId];
}

export function issueNewLordOrder(state) {
  if (state.mode !== 'protagonist') return null;
  const facId = state.playerFactionId;
  const lord = state.generals[state.protagonist.lordId];
  const lordName = lord ? lord.name : state.factions[facId]?.name || '君主';

  const nonOwned = Object.values(state.bases).filter((b) => b.owner !== facId);
  const owned = Object.values(state.bases).filter((b) => b.owner === facId);
  const protagSq = state.squads[state.selectedSquadId];

  let targetBase = null;
  let kind = 'capture';
  if (nonOwned.length > 0) {
    nonOwned.sort((a, b) => {
      const da = protagSq ? dist(a.x, a.y, protagSq.x, protagSq.y) : 0;
      const db = protagSq ? dist(b.x, b.y, protagSq.x, protagSq.y) : 0;
      return da - db;
    });
    targetBase = nonOwned[0];
  } else if (owned.length > 0) {
    targetBase = owned[0];
    kind = 'patrol';
  }

  if (!targetBase) return null;

  const order = {
    id: `ord_${state.day}_${Math.floor(Math.random() * 9999)}`,
    kind,
    title: kind === 'capture' ? `「${targetBase.name}」へ進軍・制圧せよ` : `「${targetBase.name}」を防衛せよ`,
    desc: `${lordName}の命：「${targetBase.name}」へ向かい、戦線を支えよ。`,
    targetBaseId: targetBase.id,
    choice: 'pending', // 'pending' | 'obey' | 'disobey'
    issuedDay: state.day,
    completed: false,
  };
  state.protagonist.activeOrder = order;
  pushLog(state, `【君命】${lordName}より命令：「${order.title}」`, 'warn');
  return order;
}

export function respondToLordOrder(state, choice) {
  const order = state.protagonist.activeOrder;
  const protag = getProtagonistGeneral(state);
  if (!order || order.completed || !protag) return { ok: false, error: '有効な命令がありません。' };

  order.choice = choice;
  if (choice === 'obey') {
    protag.loyalty = Math.min(100, protag.loyalty + 6);
    const targetBase = state.bases[order.targetBaseId];
    if (targetBase && state.squads[protag.squadId]) {
      issueMoveOrder(state, protag.squadId, targetBase.x, targetBase.y, targetBase.id);
    }
    pushLog(state, `【命令受諾】レンは「${order.title}」に従い進軍を開始した（忠誠+6）。`, 'good');
    return { ok: true, msg: `命令に従い「${targetBase?.name || '目標'}」へ進軍します。` };
  }

  if (choice === 'disobey') {
    protag.loyalty = Math.max(0, protag.loyalty - 16);
    state.protagonist.evaluation = Math.max(0, state.protagonist.evaluation - 12);
    order.completed = true;
    state.protagonist.orderHistory.push({ ...order, result: 'disobeyed' });
    pushLog(state, `【命令拒否】レンは君主の命令を無視した！（忠誠-16 / 評価-12）`, 'danger');
    return { ok: true, msg: '命令を拒否しました（忠誠と君主評価が低下）。' };
  }

  return { ok: false, error: '不正な選択です。' };
}

export function checkLordOrderCompletion(state) {
  if (state.mode !== 'protagonist') return false;
  const order = state.protagonist.activeOrder;
  const protag = getProtagonistGeneral(state);
  if (!order || order.completed || order.choice === 'disobey' || !protag) return false;

  const targetBase = state.bases[order.targetBaseId];
  const sq = protag.squadId ? state.squads[protag.squadId] : null;
  if (!targetBase || !sq) return false;

  const reached = dist(sq.x, sq.y, targetBase.x, targetBase.y) <= TUNING.field.baseInteractRadius + 16;
  const ownedByUs = targetBase.owner === state.playerFactionId;

  if ((order.kind === 'capture' && ownedByUs && reached) || (order.kind !== 'capture' && reached)) {
    order.completed = true;
    state.protagonist.orderHistory.push({ ...order, result: 'completed' });

    const meritGain = TUNING.growth.orderMeritGain;
    // Deliberately decoupled evaluation (merit != evaluation/promotion!)
    const politicsSwing = Math.random();
    let evalGain = 18;
    let note = '';
    if (politicsSwing < 0.35) {
      evalGain = 7;
      note = '（手柄を上官に横取りされ、評価は伸び悩んだ…）';
    } else if (politicsSwing > 0.72) {
      evalGain = 34;
      note = '（偶然にも重臣の目に留まり、実力以上の高評価を得た！）';
    }

    state.protagonist.merit += meritGain;
    state.protagonist.evaluation += evalGain;
    state.protagonist.personalGold += TUNING.growth.orderRewardGold;
    pushLog(
      state,
      `【命令達成】「${order.title}」完遂！ 功績+${meritGain} / 君主評価+${evalGain} / 褒美+${TUNING.growth.orderRewardGold}G ${note}`,
      'good'
    );
    evaluatePromotion(state);
    return true;
  }
  return false;
}

export function evaluatePromotion(state) {
  if (state.mode !== 'protagonist') return false;
  const curRank = state.protagonist.rank;
  if (curRank >= 2) return false; // Protagonist caps at 部隊長 (2) in normal career unless promoted further
  const nextRank = curRank + 1;
  const reqEval = TUNING.growth.promotionEvalThresholds[nextRank] || 50;

  if (state.protagonist.evaluation >= reqEval) {
    // Politics chance: even with high merit/eval, promotion can occasionally be delayed unless well over threshold
    if (state.protagonist.evaluation < reqEval + 18 && Math.random() < 0.3) {
      pushLog(
        state,
        `【人事評定】功績${state.protagonist.merit}・評価${state.protagonist.evaluation}に達したが、派閥の思惑で昇進は見送られた…。`,
        'warn'
      );
      return false;
    }
    state.protagonist.rank = nextRank;
    const rankInfo = RANKS[nextRank];
    pushLog(
      state,
      `【出世】レンは「${rankInfo.name}」へ昇進した！（${rankInfo.desc}）`,
      'good'
    );
    return true;
  }
  return false;
}

export function defectProtagonistToFaction(state, targetFactionId) {
  const protag = getProtagonistGeneral(state);
  const targetFac = state.factions[targetFactionId];
  if (!protag || !targetFac || targetFactionId === state.playerFactionId) {
    return { ok: false, error: '寝返り先の勢力が不正です。' };
  }

  const oldFacName = state.factions[state.playerFactionId]?.name || '旧勢力';
  state.playerFactionId = targetFactionId;
  state.protagonist.factionId = targetFactionId;
  state.protagonist.lordId = targetFac.rulerId;
  state.protagonist.defectedCount += 1;
  state.protagonist.evaluation = Math.max(0, Math.floor(state.protagonist.evaluation * 0.4));
  state.protagonist.activeOrder = null;

  protag.factionId = targetFactionId;
  protag.loyalty = 62;
  if (protag.status === 'captured') {
    protag.status = 'alive';
    protag.capturedBy = null;
    protag.hp = Math.max(Math.round(protag.maxHp * 0.6), protag.hp);
  }

  // Flip protagonist's squad allegiance to the new faction (moving to an allied base of new faction)
  const sq = protag.squadId ? state.squads[protag.squadId] : null;
  if (sq) {
    sq.factionId = targetFactionId;
    sq.name = `${targetFac.short}・外様隊（主人公所属）`;
    for (const gid of sq.generalIds) {
      const g = state.generals[gid];
      if (g) g.factionId = targetFactionId;
    }
    const newBase = Object.values(state.bases).find((b) => b.owner === targetFactionId);
    if (newBase) {
      sq.x = newBase.x;
      sq.y = newBase.y;
      sq.targetX = null;
      sq.targetY = null;
      sq.stationedBaseId = newBase.id;
    }
  }

  updateFieldVisionMemory(state);
  pushLog(
    state,
    `【寝返り】レンは${oldFacName}を見限り、${targetFac.name}へ寝返った！（敵味方輪郭色が反転）`,
    'warn'
  );
  issueNewLordOrder(state);
  return { ok: true, newFactionName: targetFac.name };
}

export function resolveProtagonistCapture(state, action) {
  const protag = getProtagonistGeneral(state);
  if (!protag || protag.status !== 'captured') {
    return { ok: false, error: '主人公は捕縛状態ではありません。' };
  }

  if (action === 'ransom') {
    const cost = TUNING.growth.captureRansomCost;
    if (state.protagonist.personalGold < cost) {
      return { ok: false, error: `個人金が不足しています（身代金 ${cost}G / 所持 ${state.protagonist.personalGold}G）` };
    }
    state.protagonist.personalGold -= cost;
    protag.status = 'alive';
    protag.capturedBy = null;
    protag.hp = Math.round(protag.maxHp * 0.7);
    pushLog(state, `【解放】身代金 ${cost}G を支払い、主人公レンは釈放された。`, 'good');
    return { ok: true, msg: '身代金を支払い解放されました。' };
  }

  if (action === 'escape') {
    if (Math.random() < TUNING.growth.captureEscapeChance) {
      protag.status = 'alive';
      protag.capturedBy = null;
      protag.hp = Math.round(protag.maxHp * 0.5);
      pushLog(state, '【脱走成功】レンは夜の隙を突いて敵陣から脱出した！', 'good');
      return { ok: true, msg: '脱走に成功し、味方陣営へ帰還しました！' };
    } else {
      protag.status = 'injured';
      protag.capturedBy = null;
      protag.injuryDays = TUNING.growth.protagonistInjuryDays;
      protag.hp = Math.round(protag.maxHp * 0.25);
      pushLog(state, '【脱走・負傷】脱出時に手傷を負ったが、辛うじて逃げ延びた（負傷状態）。', 'warn');
      return { ok: true, msg: '手傷を負いながらも逃げ延びました（負傷状態）。' };
    }
  }

  if (action === 'defect') {
    const captor = protag.capturedBy || Object.keys(state.factions).find((id) => id !== state.playerFactionId);
    return defectProtagonistToFaction(state, captor);
  }

  return { ok: false, error: '不明な行動です。' };
}

export function stepProtagonistDaily(state) {
  if (state.mode !== 'protagonist') return;
  const order = state.protagonist.activeOrder;
  if ((!order || order.completed) && state.day % TUNING.growth.orderIntervalDays === 0) {
    issueNewLordOrder(state);
  }
  evaluatePromotion(state);

  // Field-level low-loyalty defection check for non-ruler AI generals
  for (const g of Object.values(state.generals)) {
    if (g.isProtagonist || g.isRuler || !g.factionId || g.status !== 'alive') continue;
    if (g.loyalty <= TUNING.growth.fieldDefectionMaxLoyalty && Math.random() < TUNING.growth.fieldDefectionDailyChance) {
      const others = Object.keys(state.factions).filter((id) => id !== g.factionId);
      const targetFac = others[Math.floor(Math.random() * others.length)];
      if (!targetFac) continue;
      if (g.squadId && state.squads[g.squadId]) {
        const oldSq = state.squads[g.squadId];
        if (oldSq.generalIds.length > 1) {
          oldSq.generalIds = oldSq.generalIds.filter((id) => id !== g.id);
          g.squadId = null;
          g.factionId = targetFac;
          g.loyalty = 55;
          pushLog(state, `【出奔・寝返り】低忠誠の ${g.name} が ${state.factions[targetFac].name} へ寝返った！`, 'danger');
          break;
        }
      }
    }
  }
}

export function getProtagonistSummary(state) {
  const protag = getProtagonistGeneral(state);
  const rank = getProtagonistRankInfo(state);
  const lord = state.generals[state.protagonist.lordId];
  const nextEval = TUNING.growth.promotionEvalThresholds[state.protagonist.rank + 1] ?? null;
  const statusMap = {
    alive: '健在',
    injured: `負傷（残${protag?.injuryDays || 0}日）`,
    captured: '捕縛中',
    dead: '戦死',
  };
  return {
    name: protag?.name || 'レン',
    level: protag?.level || 1,
    xp: protag?.xp || 0,
    nextXp: protag?.nextXp || 100,
    loyalty: protag?.loyalty ?? 60,
    status: protag?.status || 'alive',
    statusLabel: statusMap[protag?.status || 'alive'],
    rankName: rank.name,
    lordName: lord?.name || '-',
    merit: state.protagonist.merit,
    evaluation: state.protagonist.evaluation,
    nextEval,
    canDefect: state.mode === 'protagonist' && (protag?.loyalty ?? 100) <= 52,
  };
}
