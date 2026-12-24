import type { RaidId } from "./raids";

export interface GoldOverride {
  boundGold: number;
  normalGold: number;
  bonusCost: number;
}

export type GoldOverrides = Partial<Record<RaidId, GoldOverride>>;

const STORAGE_KEY = "daengmang-gold-overrides";
const REWARD_VERSION_KEY = "daengmang-gold-overrides-version";

export function loadGoldOverrides(): GoldOverrides {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const overrides: GoldOverrides = raw ? JSON.parse(raw) : {};
    // 이전 골드표는 한 칸만 수정해도 당시 값(귀속 0 포함)을 전부 저장했다.
    // 기존 벨가르딘 하드의 0 보정만 해제하고 이후 직접 입력한 0은 존중한다.
    if (localStorage.getItem(REWARD_VERSION_KEY) !== "2" && overrides["belgardin-hard"]?.boundGold === 0) {
      delete overrides["belgardin-hard"];
      saveGoldOverrides(overrides);
    }
    return overrides;
  } catch {
    return {};
  }
}

export function saveGoldOverrides(overrides: GoldOverrides): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
    localStorage.setItem(REWARD_VERSION_KEY, "2");
  } catch {}
}
