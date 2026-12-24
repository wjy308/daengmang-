import type { LostArkCharacter } from "@/lib/types";
import { recordCombatPower } from "./storage";

const API_BASE = "https://developer-lostark.game.onstove.com";
const PROFILE_BATCH_SIZE = 4;
const CACHE_MS = 5 * 60_000;
const SUPPORT_CLASSES = new Set(["바드", "홀리나이트", "도화가", "발키리"]);

function parseStat(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim().replace(/,/g, "");
  if (!text) return null;
  const stat = Number(text);
  return Number.isFinite(stat) && stat >= 0 ? stat : null;
}

export async function requestLostArk(path: string, body?: Record<string, unknown>): Promise<unknown> {
  const key = process.env.LOSTARK_API_KEY?.trim().replace(/^Bearer\s+/i, "");
  if (!key) throw new Error("로스트아크 API 키가 설정되지 않았습니다.");

  const response = await fetch(API_BASE + path, {
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      Authorization: `Bearer ${key}`, Accept: "application/json",
      ...(body && { "Content-Type": "application/json" }),
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 404 || response.status === 204) return null;
  if (response.status === 429) {
    throw new Error("로스트아크 조회 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.");
  }
  if (!response.ok) {
    throw new Error(`로스트아크 조회에 실패했습니다. (HTTP ${response.status})`);
  }
  return response.json();
}

async function fetchProfile(sibling: unknown): Promise<LostArkCharacter> {
  if (!sibling || typeof sibling !== "object" || !("CharacterName" in sibling)) {
    throw new Error("캐릭터 목록 형식이 올바르지 않습니다.");
  }
  const name = sibling.CharacterName;
  if (typeof name !== "string" || !name.trim()) {
    throw new Error("캐릭터 이름을 확인할 수 없습니다.");
  }
  const result = await requestLostArk(
    `/armories/characters/${encodeURIComponent(name)}/profiles`,
  );
  const profile = result && typeof result === "object" ? result : {};

  // 목록과 상세의 소수점이 다를 때는 전투력과 함께 받은 상세 값을 우선한다.
  const itemLevel =
    parseStat("ItemAvgLevel" in profile ? profile.ItemAvgLevel : null) ??
    parseStat("ItemAvgLevel" in sibling ? sibling.ItemAvgLevel : null);
  if (itemLevel === null) {
    throw new Error(`${name}의 아이템 레벨을 확인할 수 없습니다.`);
  }
  const combatPower = parseStat("CombatPower" in profile ? profile.CombatPower : null);
  // 기존 파티 편성에 필요한 초기 역할만 정하고 직업명은 저장하지 않는다.
  const role = "CharacterClassName" in sibling && SUPPORT_CLASSES.has(String(sibling.CharacterClassName))
    ? "support"
    : "dealer";
  return { name, itemLevel, combatPower, role };
}

async function loadRoster(name: string): Promise<LostArkCharacter[]> {
  const siblings = await requestLostArk(`/characters/${encodeURIComponent(name)}/siblings`);
  if (siblings === null) return [];
  if (!Array.isArray(siblings)) throw new Error("캐릭터 목록을 확인할 수 없습니다.");

  const silian = siblings.filter((entry) => entry?.ServerName === "실리안");
  const characters: LostArkCharacter[] = [];
  for (let i = 0; i < silian.length; i += PROFILE_BATCH_SIZE) {
    const batch = silian.slice(i, i + PROFILE_BATCH_SIZE);
    const profiles = await Promise.all(batch.map(fetchProfile));
    characters.push(...profiles);
  }
  await recordCombatPower(characters);
  return characters.sort((a, b) => b.itemLevel - a.itemLevel);
}

// 미리보기와 등록에서 같은 명단을 사용한다. 실패한 요청은 재시도할 수 있게 뺀다.
const cache = new Map<string, { expires: number; roster: Promise<LostArkCharacter[]> }>();
const inFlight = new Map<string, Promise<LostArkCharacter[]>>();

export function fetchLostArkRoster(characterName: string, { refresh = false } = {}): Promise<LostArkCharacter[]> {
  const name = characterName.trim();
  if (!/^[가-힣a-zA-Z0-9]{1,24}$/.test(name)) {
    throw new Error("대표 캐릭터 닉네임을 확인해 주세요.");
  }
  // 수동 갱신은 완료된 캐시를 건너뛰되 같은 계정의 진행 중인 요청은 공유한다.
  const pending = inFlight.get(name);
  if (pending) return pending;
  const cached = cache.get(name);
  if (!refresh && cached && cached.expires > Date.now()) return cached.roster;
  cache.delete(name);
  if (cache.size >= 32) cache.delete(cache.keys().next().value!);
  const roster = loadRoster(name).catch((error) => {
    cache.delete(name);
    throw error;
  }).finally(() => inFlight.delete(name));
  inFlight.set(name, roster);
  cache.set(name, { expires: Date.now() + CACHE_MS, roster });
  return roster;
}
