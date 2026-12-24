import { Redis } from "@upstash/redis";
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { applyWeeklyAmajdaResetToUser } from "@/lib/amajda";
import { parseLeaderToolsData, type LeaderToolsData } from "@/lib/leader-tools";
import { migrateUsers } from "@/lib/migrate";
import { DEFAULT_RAID_DEFINITIONS, type RaidDefinition } from "@/lib/raids";
import type { ClearPanelOrder, LostArkCharacter, User } from "@/lib/types";

const REDIS_KEY = "daengmang:raid-data";
const localPreview = process.env.NODE_ENV === "development" && process.env.DAENGMANG_LOCAL_PREVIEW === "1";
const DATA_DIR = path.join(process.cwd(), "data", localPreview ? "preview" : "");
const DATA_FILE = path.join(DATA_DIR, "raid-data.json");

export interface StoredData {
  users: User[];
  /** 삭제한 고정 멤버를 미등록 미리보기로 다시 불러오지 않는다. */
  dismissedPreviews?: string[];
  /** KST 기준 마지막 주간 리셋 기준키 (YYYY-MM-DD) */
  weeklyResetKey?: string;
  /**
   * 커스텀 레이드 정의 목록.
   * 설정되면 DEFAULT_RAID_DEFINITIONS 전체를 대체한다.
   * undefined = 기본값 사용.
   */
  customRaids?: RaidDefinition[];
  /** 직접 클리어 체크 패널의 표시 순서 (공용). 다른 화면 순서에는 영향 없음 */
  clearPanelOrder?: ClearPanelOrder;
}

function parseIdList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
}

function parseClearPanelOrder(raw: unknown): ClearPanelOrder | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  return { raidIds: parseIdList(r.raidIds), userIds: parseIdList(r.userIds) };
}

function hasRedisConfig(): boolean {
  if (localPreview) return false;
  return !!(
    process.env.UPSTASH_REDIS_REST_URL &&
    process.env.UPSTASH_REDIS_REST_TOKEN
  );
}

function getRedis(): Redis {
  return new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL!,
    token: process.env.UPSTASH_REDIS_REST_TOKEN!,
  });
}

function parseCustomRaids(raw: unknown): RaidDefinition[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const raids: RaidDefinition[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.group !== "string") continue;
    raids.push({
      id: r.id,
      group: r.group,
      difficulty: typeof r.difficulty === "string" ? r.difficulty : "",
      label: typeof r.label === "string" ? r.label : r.id,
      requiredLevel: typeof r.requiredLevel === "number" ? r.requiredLevel : 0,
      requiredCombatPower: typeof r.requiredCombatPower === "number"
        ? r.requiredCombatPower
        : DEFAULT_RAID_DEFINITIONS.find((raid) => raid.id === r.id)?.requiredCombatPower ?? 0,
      itemRewards: typeof r.itemRewards === "string" ? r.itemRewards : "",
      boundGold: typeof r.boundGold === "number" ? r.boundGold : 0,
      normalGold: typeof r.normalGold === "number" ? r.normalGold : 0,
      bonusCost: typeof r.bonusCost === "number" ? r.bonusCost : 0,
      soloRaid: r.soloRaid === true,
    });
  }
  return raw.length === 0 || raids.length > 0 ? normalizeBelgardinLabels(raids) : undefined;
}

function normalizeBelgardinLabels(raids: RaidDefinition[]): RaidDefinition[] {
  return raids.map((raid) => {
    if (!raid.id.toLowerCase().includes("belgardin") || raid.label !== "벨가르딘") {
      return raid;
    }
    const difficulty = raid.id.endsWith("-hard")
      ? "하드"
      : raid.id.endsWith("-normal")
        ? "노말"
        : "";
    return difficulty
      ? { ...raid, difficulty, label: `벨가르딘 · ${difficulty}` }
      : raid;
  });
}

/**
 * v1 주간 리셋 버그로 customRaids가 누락된 저장본을 화면에서 복구한다.
 * 레이드 보상 등 원래 입력값은 유실되어 알 수 없지만, 이미 캐릭터에 배정된
 * 레이드는 다시 선택·클리어할 수 있어야 한다.
 */
function recoverAssignedCustomRaids(users: User[]): RaidDefinition[] | undefined {
  const defaultIds = new Set(DEFAULT_RAID_DEFINITIONS.map((raid) => raid.id));
  // 이전 기본 레이드는 유실된 커스텀 레이드로 복원하지 않는다.
  for (const id of ["serca-normal", "end-hard", "end-normal", "act4-hard", "act4-normal", "sacred-1", "sacred-2", "sacred-3"]) {
    defaultIds.add(id);
  }
  const recoveredIds = new Set<string>();

  for (const user of users) {
    for (const character of user.characters) {
      for (const raidId of character.assignedRaids) {
        if (!defaultIds.has(raidId)) recoveredIds.add(raidId);
      }
    }
  }

  if (recoveredIds.size === 0) return undefined;

  return [
    ...DEFAULT_RAID_DEFINITIONS,
    ...[...recoveredIds].map((id) => {
      const isBelgardin = id.toLowerCase().includes("belgardin");
      const difficulty = id.endsWith("-hard")
        ? "하드"
        : id.endsWith("-normal")
          ? "노말"
          : "";
      return {
        id,
        group: isBelgardin ? "벨가르딘" : "복구된 레이드",
        difficulty: isBelgardin ? difficulty : "",
        label: isBelgardin
          ? difficulty
            ? `벨가르딘 · ${difficulty}`
            : "벨가르딘"
          : id,
        requiredLevel: 0,
        requiredCombatPower: 0,
        itemRewards: "",
        boundGold: 0,
        normalGold: 0,
        bonusCost: 0,
      };
    }),
  ];
}

function parseStoredData(raw: unknown): StoredData {
  if (!raw || typeof raw !== "object") {
    return { users: [] };
  }
  const record = raw as Record<string, unknown>;
  const users = migrateUsers(record.users);
  const customRaids = parseCustomRaids(record.customRaids);
  return {
    users,
    weeklyResetKey:
      typeof record.weeklyResetKey === "string" ? record.weeklyResetKey : undefined,
    customRaids: customRaids ?? recoverAssignedCustomRaids(users),
    dismissedPreviews: parseIdList(record.dismissedPreviews),
    clearPanelOrder: parseClearPanelOrder(record.clearPanelOrder),
  };
}

function hasRecoveredCustomRaids(raw: unknown, data: StoredData): boolean {
  if (!raw || typeof raw !== "object" || !data.customRaids) return false;
  return !parseCustomRaids((raw as Record<string, unknown>).customRaids);
}

/** 현재 저장된 레이드 정의 반환 (customRaids 우선, 없으면 기본값) */
export function getEffectiveRaids(data: StoredData): RaidDefinition[] {
  return data.customRaids ?? DEFAULT_RAID_DEFINITIONS;
}

function toKstPseudoDate(now: Date): Date {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000);
}

function toResetKeyInKst(now: Date): string {
  const kstNow = toKstPseudoDate(now);
  const day = kstNow.getUTCDay(); // 0:Sun ~ 6:Sat
  const hour = kstNow.getUTCHours();

  let diffDays = (day - 3 + 7) % 7; // Wednesday=3
  const beforeResetTime = day === 3 && hour < 10;
  if (beforeResetTime) diffDays = 7;

  const resetPoint = new Date(
    Date.UTC(
      kstNow.getUTCFullYear(),
      kstNow.getUTCMonth(),
      kstNow.getUTCDate(),
      10,
      0,
      0,
      0,
    ),
  );
  resetPoint.setUTCDate(resetPoint.getUTCDate() - diffDays);

  const year = resetPoint.getUTCFullYear();
  const month = String(resetPoint.getUTCMonth() + 1).padStart(2, "0");
  const date = String(resetPoint.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${date}`;
}

function applyWeeklyRaidReset(users: User[]): User[] {
  return users.map((user) => {
    const withAmajda = applyWeeklyAmajdaResetToUser(user);
    return {
      ...withAmajda,
      characters: withAmajda.characters.map((character) => ({
        ...character,
        clearedRaids: [],
      })),
    };
  });
}

function applyWeeklyReset(data: StoredData): { normalized: StoredData; changed: boolean } {
  const currentKey = toResetKeyInKst(new Date());
  if (!data.weeklyResetKey) {
    return {
      normalized: { ...data, weeklyResetKey: currentKey },
      changed: true,
    };
  }
  if (data.weeklyResetKey === currentKey) {
    return { normalized: data, changed: false };
  }
  return {
    normalized: {
      // 나머지 필드(커스텀 레이드, 클리어 패널 순서 등)는 주간 숙제 상태가 아닌
      // 공유 설정이다. 필드를 골라 담으면 새 필드를 빠뜨려 리셋 때 날아가므로
      // 전부 펼쳐 두고 리셋 대상만 덮어쓴다.
      ...data,
      users: applyWeeklyRaidReset(data.users),
      weeklyResetKey: currentKey,
    },
    changed: true,
  };
}

// ─── 로컬 JSON 파일 (개발용) ─────────────────────────────────────────────────
// 예전엔 읽기 실패를 전부 "파일 없음"으로 보고 빈 데이터로 덮어썼다. 저장(파일을 비우고
// 다시 씀)과 5초 폴링 읽기가 겹치면 반쯤 쓰인 파일을 읽어 파싱에 실패했고, 그 순간
// 로컬 데이터가 통째로 지워졌다. 그래서
//   1) 저장은 임시 파일에 다 쓴 뒤 rename으로 바꿔치기 (읽는 쪽은 항상 온전한 파일)
//   2) 빈 데이터로 시작하는 건 파일이 정말 없을 때(ENOENT)만. 그 밖의 실패는 요청을
//      실패시키고 파일은 건드리지 않는다

async function readJsonFile(file: string): Promise<unknown | null> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return JSON.parse(raw) as unknown;
}

async function writeJsonFile(file: string, data: unknown): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 2), "utf8");
  await rename(temp, file);
}

async function loadFromFile(): Promise<{ raw: unknown; parsed: StoredData }> {
  const raw = await readJsonFile(DATA_FILE);
  if (raw === null) {
    const empty: StoredData = { users: [] };
    await writeJsonFile(DATA_FILE, empty);
    return { raw: empty, parsed: empty };
  }
  return { raw, parsed: parseStoredData(raw) };
}

async function saveToFile(data: StoredData): Promise<void> {
  await writeJsonFile(DATA_FILE, data);
}

async function loadRaidData(): Promise<StoredData> {
  if (hasRedisConfig()) {
    const redis = getRedis();
    const raw = await redis.get<StoredData>(REDIS_KEY);
    if (!raw) {
      const initial: StoredData = {
        users: [],
        weeklyResetKey: toResetKeyInKst(new Date()),
      };
      await redis.set(REDIS_KEY, initial);
      return initial;
    }
    const parsed = parseStoredData(raw);
    const recoveredCustomRaids = hasRecoveredCustomRaids(raw, parsed);
    const { normalized, changed } = applyWeeklyReset(parsed);
    if (changed || recoveredCustomRaids) {
      await redis.set(REDIS_KEY, normalized);
    }
    return normalized;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "배포 환경에서는 UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN 환경 변수가 필요합니다.",
    );
  }

  const { raw, parsed } = await loadFromFile();
  const recoveredCustomRaids = hasRecoveredCustomRaids(raw, parsed);
  const { normalized, changed } = applyWeeklyReset(parsed);
  if (changed || recoveredCustomRaids) {
    await saveToFile(normalized);
  }
  return normalized;
}

// 주간 리셋과 캐릭터 등록 여부에 관계없이 실리안 닉네임별 최고 기록만 유지한다.
const POWER_KEY = "daengmang:silian:combat-power";
const POWER_FILE = path.join(DATA_DIR, "combat-power.json");
let powerWrites = Promise.resolve();

async function readLocalPowers() {
  const raw = await readJsonFile(POWER_FILE);
  const records = new Map<string, number>();
  if (raw && typeof raw === "object") {
    for (const [name, power] of Object.entries(raw)) {
      if (typeof power === "number" && Number.isFinite(power)) records.set(name, power);
    }
  }
  return records;
}

async function applyPowerRecords(characters: { name: string; combatPower?: number | null }[]) {
  if (!characters.length) return;
  const records = hasRedisConfig()
    ? await getRedis().zmscore(POWER_KEY, characters.map(c => c.name))
    : await readLocalPowers().then(local => characters.map(c => local.get(c.name)));
  characters.forEach((c, i) => {
    const peak = records?.[i];
    if (peak != null && Number.isFinite(Number(peak)) && Number(peak) > (c.combatPower ?? -1)) {
      c.combatPower = Number(peak);
    }
  });
}

export async function loadStoredData(): Promise<StoredData> {
  const data = await loadRaidData();
  await applyPowerRecords(data.users.flatMap(u => u.characters));
  return data;
}

export async function recordCombatPower(roster: LostArkCharacter[]) {
  if (!roster.length) return;
  // 이력 기능 도입 전 등록된 전투력도 첫 조회에서 보존한다.
  const data = await loadRaidData();
  const previous = new Map(data.users.flatMap(u => u.characters.map(c => [c.name, c.combatPower] as const)));
  const scores = roster.flatMap(c => {
    const score = Math.max(previous.get(c.name) ?? -1, c.combatPower ?? -1);
    return score < 0 ? [] : [{ member: c.name, score }];
  });
  if (scores.length && hasRedisConfig()) {
    // 동시 조회도 Redis에서 원자적으로 더 큰 값만 반영한다.
    const [first, ...rest] = scores;
    await getRedis().zadd(POWER_KEY, { gt: true }, first, ...rest);
  } else if (scores.length) {
    // 여러 고정 멤버의 조회가 동시에 끝나도 로컬 기록이 덮어써지지 않도록 직렬화한다.
    const update = powerWrites.then(async () => {
      const records = await readLocalPowers();
      let changed = false;
      for (const { member, score } of scores) {
        if (score <= (records.get(member) ?? -1)) continue;
        records.set(member, score);
        changed = true;
      }
      if (changed) await writeJsonFile(POWER_FILE, Object.fromEntries(records));
    });
    powerWrites = update.catch(() => {});
    await update;
  }
  await applyPowerRecords(roster);
}

export async function saveStoredData(data: StoredData): Promise<void> {
  if (hasRedisConfig()) {
    const redis = getRedis();
    await redis.set(REDIS_KEY, data);
    return;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "배포 환경에서는 UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN 환경 변수가 필요합니다.",
    );
  }

  await saveToFile(data);
}

/** 로컬 JSON → Redis 일회성 업로드용 */
export async function importStoredData(data: StoredData): Promise<void> {
  if (!hasRedisConfig()) {
    throw new Error("Redis 환경 변수가 설정되어 있지 않습니다.");
  }
  const normalized = parseStoredData(data);
  const withResetKey = normalized.weeklyResetKey
    ? normalized
    : { ...normalized, weeklyResetKey: toResetKeyInKst(new Date()) };
  const redis = getRedis();
  await redis.set(REDIS_KEY, withResetKey);
}

// ─── 공대장 도구 ─────────────────────────────────────────────────────────────
// 레이드 데이터와 키를 나눠 둔다. 같은 묶음에 넣으면 주간 리셋 저장 때
// 필드를 빠뜨려 통째로 날아가는 사고(customRaids)가 다시 날 수 있다.

const LEADER_TOOLS_REDIS_KEY = "daengmang:leader-tools";
const LEADER_TOOLS_FILE = path.join(DATA_DIR, "leader-tools.json");

export async function loadLeaderTools(): Promise<LeaderToolsData> {
  if (hasRedisConfig()) {
    const raw = await getRedis().get<LeaderToolsData>(LEADER_TOOLS_REDIS_KEY);
    return parseLeaderToolsData(raw);
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "배포 환경에서는 UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN 환경 변수가 필요합니다.",
    );
  }

  // 파일이 없으면 빈 목록. 깨진 파일은 빈 목록으로 보지 않는다 — 그러면 다음 저장이
  // 기존 문구를 전부 덮어쓴다 (위 로컬 JSON 설명 참고)
  return parseLeaderToolsData(await readJsonFile(LEADER_TOOLS_FILE));
}

export async function saveLeaderTools(data: LeaderToolsData): Promise<void> {
  if (hasRedisConfig()) {
    await getRedis().set(LEADER_TOOLS_REDIS_KEY, data);
    return;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "배포 환경에서는 UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN 환경 변수가 필요합니다.",
    );
  }

  await writeJsonFile(LEADER_TOOLS_FILE, data);
}
