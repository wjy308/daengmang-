import { DEFAULT_RAID_DEFINITIONS, WEEKLY_RAID_LIMIT, raidAccess, getRaid, type RaidDefinition, type RaidId } from "./raids";
import type { GoldOverrides } from "./gold-overrides";
import type { Character, GoldPriority, User } from "./types";

/** 캐릭터 1명이 주간 골드를 받을 수 있는 레이드 수 */
export const MAX_GOLD_RAIDS_PER_CHARACTER = WEEKLY_RAID_LIMIT;

export interface GoldBreakdown {
  bound: number;
  normal: number;
  total: number;
}

export interface GoldProgress {
  current: GoldBreakdown;
  max: GoldBreakdown;
}

function applyBonusCost(
  bound: number,
  normal: number,
  bonusCost: number,
): { bound: number; normal: number } {
  let nextBound = bound;
  let nextNormal = normal;
  let remainingCost = bonusCost;

  const boundDeduct = Math.min(nextBound, remainingCost);
  nextBound -= boundDeduct;
  remainingCost -= boundDeduct;

  if (remainingCost > 0) {
    const normalDeduct = Math.min(nextNormal, remainingCost);
    nextNormal -= normalDeduct;
  }

  return { bound: nextBound, normal: nextNormal };
}

export function getRaidGoldBreakdown(
  raidId: RaidId,
  withBonus: boolean,
  overrides?: GoldOverrides,
  raids?: RaidDefinition[],
): GoldBreakdown {
  const raid = getRaid(raidId, raids);
  const ov = overrides?.[raidId];
  const baseBound = ov?.boundGold ?? raid.boundGold;
  const baseNormal = ov?.normalGold ?? raid.normalGold;
  const bonusCost = ov?.bonusCost ?? raid.bonusCost;

  if (!withBonus) {
    return {
      bound: baseBound,
      normal: baseNormal,
      total: baseBound + baseNormal,
    };
  }

  const afterBonus = applyBonusCost(baseBound, baseNormal, bonusCost);
  return {
    bound: afterBonus.bound,
    normal: afterBonus.normal,
    total: afterBonus.bound + afterBonus.normal,
  };
}

export function characterReward(
  character: Character, raid: RaidDefinition, overrides?: GoldOverrides,
): RaidGoldOption {
  const gold = getRaidGoldBreakdown(raid.id, character.bonusRaids.includes(raid.id), overrides, [raid]);
  return {
    raidId: raid.id,
    label: raid.label,
    total: gold.total,
    bound: character.goldIncluded ? gold.bound : gold.total,
    normal: character.goldIncluded ? gold.normal : 0,
  };
}

export function sumGold(rewards: GoldBreakdown[]): GoldBreakdown {
  return rewards.reduce((sum, r) => ({
    total: sum.total + r.total,
    normal: sum.normal + r.normal,
    bound: sum.bound + r.bound,
  }), { total: 0, normal: 0, bound: 0 });
}

export function getCharacterGoldProgress(
  character: Character,
  overrides?: GoldOverrides,
  raids: RaidDefinition[] = DEFAULT_RAID_DEFINITIONS,
  plan: GoldPlan = { priority: "total", tiePreference: [] },
): GoldProgress {
  const picks = getWeeklyRecommendations(character, plan, overrides, raids);
  return {
    current: sumGold(picks.filter(p => character.clearedRaids.includes(p.raidId))),
    max: sumGold(picks),
  };
}

export function getUserGoldProgress(
  user: User, overrides?: GoldOverrides, raids?: RaidDefinition[],
): GoldProgress {
  const plan = userGoldPlan(user);
  const progress = user.characters.map((c) => getCharacterGoldProgress(c, overrides, raids, plan));
  return { current: sumGold(progress.map((p) => p.current)), max: sumGold(progress.map((p) => p.max)) };
}

export function getCharacterWeeklyGold(character: Character, overrides?: GoldOverrides, raids?: RaidDefinition[]) {
  return getCharacterGoldProgress(character, overrides, raids).current;
}

export function getUserWeeklyGold(user: User, overrides?: GoldOverrides, raids?: RaidDefinition[]) {
  return getUserGoldProgress(user, overrides, raids).current;
}

export function formatGold(value: number): string {
  return `${value.toLocaleString("ko-KR")}G`;
}

export interface RaidGoldOption {
  raidId: RaidId;
  label: string;
  bound: number;
  normal: number;
  total: number;
}

export interface GoldOptimizationInfo {
  byTotal: RaidGoldOption[];
  byNormal: RaidGoldOption[];
  totalSum: number;
  normalSum: number;
}

export function getGoldOptimizationInfo(
  character: Character,
  overrides?: GoldOverrides,
  raids?: RaidDefinition[],
): GoldOptimizationInfo {
  const byTotal = getWeeklyRecommendations(character, { priority: "total", tiePreference: [] }, overrides, raids);
  const byNormal = getWeeklyRecommendations(character, { priority: "normal", tiePreference: [] }, overrides, raids);
  return {
    byTotal, byNormal,
    totalSum: sumGold(byTotal).total,
    normalSum: sumGold(byNormal).normal,
  };
}

/** 골드 수급 레이드를 고를 때 쓰는 유저 설정 묶음 */
export interface GoldPlan {
  priority: GoldPriority;
  /** 골드가 같을 때 먼저 고를 레이드 (앞에 있을수록 우선) */
  tiePreference: RaidId[];
}

export function userGoldPlan(user: User): GoldPlan {
  return {
    priority: user.goldPriority,
    tiePreference: user.goldTiePreference,
  };
}

/** 유통 우선이라도 유통액이 같으면 총액을 비교한다. */
function compareByPlan(plan: GoldPlan) {
  return (a: RaidGoldOption, b: RaidGoldOption): number => {
    if (plan.priority === "normal" && a.normal !== b.normal) {
      return b.normal - a.normal;
    }
    if (a.total !== b.total) return b.total - a.total;

    // 동점은 유저의 선호 순서, 유통액, 이름 순으로 결정한다.
    const ai = plan.tiePreference.indexOf(a.raidId);
    const bi = plan.tiePreference.indexOf(b.raidId);
    if (ai !== bi) {
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    }
    return b.normal - a.normal || a.label.localeCompare(b.label, "ko");
  };
}

/** 완료 → 입장 가능한 수동 배정 → 자동 추천 순으로 각 레이드의 한 난이도만 남긴다. */
function rankByGroup(
  character: Character, plan: GoldPlan, overrides: GoldOverrides | undefined,
  raids: RaidDefinition[], assignedOnly: boolean,
) {
  const groups = new Set<string>();
  const cleared = new Set(character.clearedRaids);
  const assigned = new Set(character.assignedRaids);
  const candidates = raids.filter((r) =>
    (!assignedOnly || assigned.has(r.id)) &&
    (cleared.has(r.id) || raidAccess(character, r).status === "open"),
  ).map((r) => ({ ...characterReward(character, r, overrides), group: r.group }));
  const compare = compareByPlan(plan);
  return candidates.sort((a, b) =>
    Number(cleared.has(b.raidId)) - Number(cleared.has(a.raidId)) ||
    Number(assigned.has(b.raidId)) - Number(assigned.has(a.raidId)) ||
    compare(a, b),
  ).filter((r) => {
    if (groups.has(r.group)) return false;
    groups.add(r.group);
    return true;
  });
}

/** 무골 배정도 주간 자리는 차지하며, 보상만 합산에서 제외한다. */
export function getWeeklyRecommendations(
  character: Character, plan: GoldPlan, overrides?: GoldOverrides,
  raids: RaidDefinition[] = DEFAULT_RAID_DEFINITIONS,
): RaidGoldOption[] {
  return rankByGroup(character, plan, overrides, raids, false)
    .slice(0, WEEKLY_RAID_LIMIT)
    .map((r) => character.noGoldRaids.includes(r.raidId)
      ? { ...r, normal: 0, bound: 0, total: 0 } : r);
}

/** 실제 배정된 레이드 중 골드 수급 대상을 찾는다. */
export function getRecommendedGoldRaids(
  character: Character, plan: GoldPlan, overrides?: GoldOverrides,
  raids: RaidDefinition[] = DEFAULT_RAID_DEFINITIONS,
): RaidGoldOption[] {
  return rankByGroup(character, plan, overrides, raids, true).slice(0, WEEKLY_RAID_LIMIT);
}

export function getRecommendedGoldRaidIds(
  character: Character,
  plan: GoldPlan,
  overrides?: GoldOverrides,
  raids?: RaidDefinition[],
): Set<RaidId> {
  return new Set(
    getRecommendedGoldRaids(character, plan, overrides, raids).map((r) => r.raidId),
  );
}

/**
 * 골드가 완전히 같아서 2순위 자리를 가나다순으로 임의 결정한 레이드 묶음.
 *
 * 추천 안쪽·바깥쪽에 걸쳐 있는 묶음만 반환한다 — 전부 추천에 들었다면 고를 게 없다.
 */
export function getGoldTieGroups(
  character: Character,
  plan: GoldPlan,
  overrides?: GoldOverrides,
  raids?: RaidDefinition[],
): RaidGoldOption[][] {
  const sorted = rankByGroup(character, plan, overrides, raids ?? DEFAULT_RAID_DEFINITIONS, false);
  const pickedIds = new Set(
    sorted.slice(0, MAX_GOLD_RAIDS_PER_CHARACTER).map((o) => o.raidId),
  );

  const groups = new Map<string, RaidGoldOption[]>();
  for (const option of sorted) {
    if (character.clearedRaids.includes(option.raidId) || character.assignedRaids.includes(option.raidId)) continue;
    const key = `${option.normal}/${option.total}`;
    const group = groups.get(key);
    if (group) group.push(option);
    else groups.set(key, [option]);
  }

  return [...groups.values()].filter(
    (group) =>
      group.length > 1 &&
      group.some((o) => pickedIds.has(o.raidId)) &&
      group.some((o) => !pickedIds.has(o.raidId)),
  );
}

/**
 * 골드 기준에 맞춰 무골 표시를 다시 계산한다.
 * 배정(assignedRaids)은 건드리지 않고, 추천 2개 밖의 레이드만 무골로 표시.
 */
export function syncCharacterNoGoldRaids(
  character: Character,
  plan: GoldPlan,
  overrides?: GoldOverrides,
  raids?: RaidDefinition[],
): RaidId[] {
  if (character.assignedRaids.length <= WEEKLY_RAID_LIMIT) return character.noGoldRaids;

  const recommended = getRecommendedGoldRaidIds(character, plan, overrides, raids);
  return character.assignedRaids.filter((raidId) => !recommended.has(raidId));
}
