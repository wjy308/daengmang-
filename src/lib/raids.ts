import type { Character } from "./types";

/** 레이드 ID — 커스텀 레이드 지원을 위해 string으로 확장 */
export type RaidId = string;
export const WEEKLY_RAID_LIMIT = 2;

export interface RaidDefinition {
  id: RaidId;
  group: string;
  difficulty: string;
  label: string;
  requiredLevel: number;
  requiredCombatPower: number;
  itemRewards: string;
  boundGold: number;
  normalGold: number;
  bonusCost: number;
  soloRaid?: boolean;
}

function defaultRaid(
  id: string, group: string, difficulty: string,
  requiredLevel: number, requiredCombatPower: number,
  normalGold: number, boundGold: number,
): RaidDefinition {
  return {
    id, group, difficulty, label: `${group} · ${difficulty}`,
    requiredLevel, requiredCombatPower, normalGold, boundGold,
    bonusCost: 0, itemRewards: "",
  };
}

export const DEFAULT_RAID_DEFINITIONS: RaidDefinition[] = [
  // 아이템 레벨, 전투력, 유통 골드, 귀속 골드
  defaultRaid("belgardin-hard", "벨가르딘", "하드", 1740, 3400, 25000, 25000),
  defaultRaid("belgardin-master", "벨가르딘", "마스터", 1765, 5700, 46500, 15500),
  defaultRaid("belgardin-nightmare", "벨가르딘", "나메", 1790, 8800, 75000, 0),
  defaultRaid("serca-hard", "세르카", "하드", 1715, 2650, 10500, 31500),
  defaultRaid("serca-master", "세르카", "마스터", 1740, 4400, 25000, 25000),
  defaultRaid("serca-nightmare", "세르카", "나메", 1765, 6900, 48000, 16000),
  defaultRaid("sacred-hard", "성당", "하드", 1715, 2350, 0, 40000),
  defaultRaid("sacred-master", "성당", "마스터", 1740, 3900, 0, 50000),
];

export const RAID_DEFINITIONS = DEFAULT_RAID_DEFINITIONS;

export type CharacterStats = { itemLevel?: number; combatPower?: number | null };

export function raidAccess(character: CharacterStats, raid: RaidDefinition) {
  const { itemLevel, combatPower } = character;
  const levelGap = raid.requiredLevel - (itemLevel ?? 0);
  const powerGap = raid.requiredCombatPower - (combatPower ?? 0);
  const missing: string[] = [];
  const short: string[] = [];
  if (levelGap > 0) {
    if (itemLevel == null) missing.push("아이템 레벨");
    else short.push(`레벨 +${Number(levelGap.toFixed(2))}`);
  }
  if (powerGap > 0) {
    if (combatPower == null) missing.push("전투력");
    else short.push(`전투력 +${Number(powerGap.toFixed(2)).toLocaleString("ko-KR")}`);
  }
  if (short.length) return { status: "locked", reason: short.join(" · ") } as const;
  if (missing.length) return { status: "unknown", reason: `${missing.join("·")} 확인 필요` } as const;
  return { status: "open", reason: "입장 가능" } as const;
}

/** 추가 배정과 클리어에 같은 입장 조건 및 주간 제한을 적용한다. */
export function raidBlockReason(
  character: CharacterStats, raid: RaidDefinition, used: RaidId[], raids: RaidDefinition[],
): string | null {
  const access = raidAccess(character, raid);
  if (access.status !== "open") return access.reason;
  if (used.some((id) => raids.find((r) => r.id === id)?.group === raid.group)) {
    return "같은 레이드는 한 난이도만 가능";
  }
  if (used.length >= WEEKLY_RAID_LIMIT) return "주간 2종 한도";
  return null;
}

/** 미배정 추천을 직접 체크한 경우에도 이미 사용한 주간 횟수를 반영한다. */
export function assignmentBlockReason(c: Character, raid: RaidDefinition, raids: RaidDefinition[]) {
  if (c.clearedRaids.includes(raid.id)) return "클리어 완료";
  const used = new Set([...c.assignedRaids, ...c.clearedRaids]);
  return raidBlockReason(c, raid, [...used], raids);
}

/** raids 배열에서 고유한 그룹 목록을 순서대로 반환 */
export function getRaidGroups(raids: RaidDefinition[] = DEFAULT_RAID_DEFINITIONS): string[] {
  const seen = new Set<string>();
  const groups: string[] = [];
  for (const r of raids) {
    if (!seen.has(r.group)) {
      seen.add(r.group);
      groups.push(r.group);
    }
  }
  return groups;
}

/**
 * 레이드 ID로 정의를 찾는다.
 * raids → DEFAULT_RAID_DEFINITIONS 순으로 탐색하며,
 * 어디에도 없으면 빈 더미 정의를 반환 (throw 대신).
 */
export function getRaid(
  id: RaidId,
  raids: RaidDefinition[] = DEFAULT_RAID_DEFINITIONS,
): RaidDefinition {
  return (
    raids.find((r) => r.id === id) ??
    DEFAULT_RAID_DEFINITIONS.find((r) => r.id === id) ?? {
      id,
      group: "기타",
      difficulty: "",
      label: id,
      requiredLevel: 0,
      requiredCombatPower: 0,
      itemRewards: "",
      boundGold: 0,
      normalGold: 0,
      bonusCost: 0,
    }
  );
}

export function raidsByGroup(
  group: string,
  raids: RaidDefinition[] = DEFAULT_RAID_DEFINITIONS,
): RaidDefinition[] {
  return raids.filter((r) => r.group === group);
}
