import { randomUUID } from "crypto";
import { MEMBERS } from "@/lib/members";
import { fetchLostArkRoster } from "@/lib/server/lostark";
import { syncCharacterNoGoldRaids, userGoldPlan } from "@/lib/gold";
import type { GoldOverrides } from "@/lib/gold-overrides";
import { DEFAULT_RAID_DEFINITIONS, assignmentBlockReason, raidBlockReason, type RaidDefinition, type RaidId } from "@/lib/raids";
import { sameIdSet } from "@/lib/reorder";
import {
  getEffectiveRaids,
  loadStoredData,
  saveStoredData,
} from "@/lib/server/storage";
import type {
  AmajdaItem,
  Character,
  ClearPanelOrder,
  CharacterRole,
  GoldPriority,
  LostArkCharacter,
  User,
} from "@/lib/types";

const MAX_GOLD_CHARACTERS = 6;

function includedGoldCharacterCount(user: User): number {
  return user.characters.filter((c) => c.goldIncluded).length;
}

export async function getRaidBoard() {
  const data = await loadStoredData();
  return { users: data.users, raids: getEffectiveRaids(data), dismissedPreviews: data.dismissedPreviews ?? [] };
}

// ─── 레이드 정의 CRUD ────────────────────────────────────────────────────────

export async function getRaidDefinitions(): Promise<RaidDefinition[]> {
  const data = await loadStoredData();
  return getEffectiveRaids(data);
}

/** 레이드 하나를 추가하거나 업데이트한다 (id 기준). */
export async function upsertRaidDefinition(def: RaidDefinition): Promise<RaidDefinition[]> {
  const data = await loadStoredData();
  const base = data.customRaids ?? [...DEFAULT_RAID_DEFINITIONS];
  if (base.some((r) => r.id !== def.id && r.group === def.group && r.difficulty === def.difficulty)) {
    throw new Error("이미 등록된 난이도입니다.");
  }
  const idx = base.findIndex((r) => r.id === def.id);
  if (idx >= 0) {
    base[idx] = def;
  } else {
    base.push(def);
  }
  data.customRaids = base;
  await saveStoredData(data);
  return base;
}

/** 레이드 하나를 삭제한다. customRaids가 없으면 defaults에서 복사 후 삭제. */
export async function deleteRaidDefinition(raidId: string): Promise<RaidDefinition[]> {
  const data = await loadStoredData();
  const base = data.customRaids ?? [...DEFAULT_RAID_DEFINITIONS];
  data.customRaids = base.filter((r) => r.id !== raidId);
  await saveStoredData(data);
  return data.customRaids;
}

/** 커스텀 레이드를 초기화 (기본값으로 되돌린다). */
export async function resetRaidDefinitions(): Promise<RaidDefinition[]> {
  const data = await loadStoredData();
  data.customRaids = undefined;
  await saveStoredData(data);
  return DEFAULT_RAID_DEFINITIONS;
}

// ─── 직접 클리어 체크 표시 순서 ──────────────────────────────────────────────

const EMPTY_CLEAR_PANEL_ORDER: ClearPanelOrder = { raidIds: [], userIds: [] };
/** 순서 목록 길이 상한 — 잘못된 요청으로 저장본이 부풀지 않게 */
const MAX_ORDER_IDS = 500;

function cleanOrderIds(raw: unknown, field: string): string[] {
  if (!Array.isArray(raw) || !raw.every((v) => typeof v === "string")) {
    throw new Error(`${field}는 문자열 배열이어야 합니다.`);
  }
  if (raw.length > MAX_ORDER_IDS) throw new Error("순서 목록이 너무 깁니다.");
  return [...new Set(raw as string[])];
}

export async function getClearPanelOrder(): Promise<ClearPanelOrder> {
  const data = await loadStoredData();
  return data.clearPanelOrder ?? EMPTY_CLEAR_PANEL_ORDER;
}

/** 넘겨준 쪽(레이드/유저)만 바꾸고 나머지는 그대로 둔다. */
export async function setClearPanelOrder(input: {
  raidIds?: unknown;
  userIds?: unknown;
}): Promise<ClearPanelOrder> {
  const data = await loadStoredData();
  const current = data.clearPanelOrder ?? EMPTY_CLEAR_PANEL_ORDER;
  const next: ClearPanelOrder = {
    raidIds:
      input.raidIds === undefined ? current.raidIds : cleanOrderIds(input.raidIds, "raidIds"),
    userIds:
      input.userIds === undefined ? current.userIds : cleanOrderIds(input.userIds, "userIds"),
  };
  data.clearPanelOrder = next;
  await saveStoredData(data);
  return next;
}

function updateStats(character: Character, entry: LostArkCharacter) {
  character.itemLevel = entry.itemLevel;
  if (entry.combatPower != null && entry.combatPower > (character.combatPower ?? -1)) {
    character.combatPower = entry.combatPower;
  }
}

export async function refreshUserCharacters(userId: string) {
  const account = (await loadStoredData()).users.find(u => u.id === userId);
  if (!account) throw new Error("유저를 찾을 수 없습니다.");
  if (!account.characters.length) throw new Error("등록된 캐릭터가 없어요.");
  const roster = await fetchLostArkRoster(account.nickname, { refresh: true });
  const byName = new Map(roster.map(c => [c.name, c]));

  // 외부 조회 중 바뀐 배정·클리어·등록 상태를 보존하고, 삭제된 유저를 다시 만들지 않는다.
  const data = await loadStoredData();
  const user = data.users.find(u => u.id === userId);
  if (!user) throw new Error("유저를 찾을 수 없습니다.");
  const missing: string[] = [];
  for (const character of user.characters) {
    const entry = byName.get(character.name);
    if (entry) updateStats(character, entry);
    if (!entry || entry.combatPower == null) missing.push(character.name);
  }
  if (!user.characters.some(c => byName.has(c.name))) {
    throw new Error("실리안에서 등록된 캐릭터를 찾지 못했어요. 대표 닉네임을 확인해 주세요.");
  }
  await saveStoredData(data);
  return { user, missing };
}

export async function addUser(nickname: string, characterNames: string[]): Promise<User> {
  const trimmed = nickname.trim();
  const roster = await fetchLostArkRoster(trimmed);
  const names = new Set(characterNames);
  const selected = roster.filter((c) => names.has(c.name));
  if (!selected.length || selected.length !== names.size) {
    throw new Error("실리안 캐릭터 목록을 다시 확인해 주세요.");
  }

  // 외부 조회가 끝난 뒤 최신 저장본을 읽고, 선택한 캐릭터를 한 번에 저장한다.
  const data = await loadStoredData();
  const existing = data.users.find((u) => u.nickname.toLowerCase() === trimmed.toLowerCase());
  const user: User = existing ?? {
    id: randomUUID(),
    nickname: trimmed,
    characters: [],
    goldPriority: "total",
    goldTiePreference: [],
    amajdaItems: [],
    amajdaChecked: [],
  };
  for (const entry of selected) {
    const owner = data.users.find((u) => u.characters.some((c) => c.name === entry.name));
    if (owner && owner.id !== user.id) {
      throw new Error(`${entry.name} 캐릭터는 이미 ${owner.nickname}에 등록돼 있어요.`);
    }
    const current = user.characters.find((c) => c.name === entry.name);
    if (current) {
      updateStats(current, entry);
    } else {
      user.characters.push({
        ...createCharacter(user, entry.name, entry.role),
        itemLevel: entry.itemLevel,
        combatPower: entry.combatPower,
      });
    }
  }
  if (!existing) data.users.push(user);
  data.dismissedPreviews = data.dismissedPreviews?.filter(name =>
    name !== user.nickname && !user.characters.some(c => c.name === name)
  );
  await saveStoredData(data);
  return user;
}

export async function removeUser(userId: string): Promise<void> {
  const data = await loadStoredData();
  const removed = data.users.find(u => u.id === userId);
  if (!removed) return;
  const dismissed = new Set(data.dismissedPreviews);
  for (const name of MEMBERS) {
    if (removed.nickname === name || removed.characters.some(c => c.name === name)) dismissed.add(name);
  }
  data.dismissedPreviews = [...dismissed];
  if (data.clearPanelOrder) {
    data.clearPanelOrder.userIds = data.clearPanelOrder.userIds.filter(id => id !== userId);
  }
  data.users = data.users.filter((u) => u.id !== userId);
  await saveStoredData(data);
}

export async function addCharacter(
  userId: string,
  name: string,
  role: CharacterRole,
): Promise<Character> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("캐릭터 이름을 입력해 주세요.");
  }

  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }

  const character = createCharacter(user, trimmed, role);
  user.characters.push(character);
  await saveStoredData(data);
  return character;
}

function createCharacter(user: User, name: string, role: CharacterRole): Character {
  return {
    id: randomUUID(),
    name,
    role,
    goldIncluded: includedGoldCharacterCount(user) < MAX_GOLD_CHARACTERS,
    assignedRaids: [],
    noGoldRaids: [],
    bonusRaids: [],
    clearedRaids: [],
    amajdaItems: [],
    amajdaChecked: [],
  };
}

export async function removeCharacter(
  userId: string,
  characterId: string,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  user.characters = user.characters.filter((c) => c.id !== characterId);
  await saveStoredData(data);
}

export async function setCharacterRole(
  userId: string,
  characterId: string,
  role: CharacterRole,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }
  character.role = role;
  await saveStoredData(data);
}

export async function toggleCharacterRaid(
  userId: string,
  characterId: string,
  raidId: Character["assignedRaids"][number],
  nextAssigned?: boolean,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }

  const assigned = character.assignedRaids.includes(raidId);
  // 새 클라이언트는 원하는 상태를 보낸다. 동일한 요청이 반복돼도 배정이 뒤집히지 않는다.
  if (nextAssigned === assigned) return;
  if (assigned) {
    character.assignedRaids = character.assignedRaids.filter(
      (r) => r !== raidId,
    );
    character.noGoldRaids = character.noGoldRaids.filter((r) => r !== raidId);
    character.bonusRaids = character.bonusRaids.filter((r) => r !== raidId);
    character.clearedRaids = character.clearedRaids.filter((r) => r !== raidId);
  } else {
    const raids = getEffectiveRaids(data);
    const raid = raids.find((r) => r.id === raidId);
    if (!raid) throw new Error("등록되지 않은 레이드입니다.");
    const blocked = assignmentBlockReason(character, raid, raids);
    if (blocked) throw new Error(blocked);
    character.assignedRaids.push(raidId);
  }
  await saveStoredData(data);
}

export interface PartyClearMember {
  userId: string;
  characterId: string;
}

// 수동 배정은 다음 주에도 남으므로 직접 체크한 추천은 이번 주 클리어에만 기록한다.
// 체크와 취소가 섞인 파티도 한 번만 읽고 저장한다.
export async function updatePartyClears(
  raidId: RaidId, members: (PartyClearMember & { cancel: boolean })[],
): Promise<void> {
  const data = await loadStoredData();
  const raids = getEffectiveRaids(data);
  const raid = raids.find(r => r.id === raidId);
  if (new Set(members.map(m => m.userId)).size !== members.length) {
    throw new Error("계정별로 한 캐릭터만 선택해 주세요.");
  }
  for (const member of members) {
    const user = data.users.find(u => u.id === member.userId);
    const character = user?.characters.find(c => c.id === member.characterId);
    if (!character) throw new Error("등록된 캐릭터를 찾을 수 없습니다.");
    if (member.cancel) {
      character.clearedRaids = character.clearedRaids.filter(id => id !== raidId);
    } else if (!character.clearedRaids.includes(raidId)) {
      if (!raid) throw new Error("등록되지 않은 레이드입니다.");
      const blocked = raidBlockReason(character, raid, character.clearedRaids, raids);
      if (blocked) throw new Error(`${character.name} · ${blocked}`);
      character.clearedRaids.push(raidId);
    }
  }
  await saveStoredData(data);
}

export async function reorderCharacters(
  userId: string,
  characterIds: string[],
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }

  const existingIds = user.characters.map((c) => c.id);
  if (!sameIdSet(characterIds, existingIds)) {
    throw new Error("캐릭터 목록이 일치하지 않습니다.");
  }

  const byId = new Map(user.characters.map((c) => [c.id, c]));
  user.characters = characterIds.map((id) => {
    const character = byId.get(id);
    if (!character) throw new Error("캐릭터를 찾을 수 없습니다.");
    return character;
  });
  await saveStoredData(data);
}

export async function reorderCharacterRaids(
  userId: string,
  characterId: string,
  raidIds: RaidId[],
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }

  if (!sameIdSet(raidIds, character.assignedRaids)) {
    throw new Error("레이드 목록이 일치하지 않습니다.");
  }

  character.assignedRaids = [...raidIds];
  await saveStoredData(data);
}

export async function toggleCharacterNoGold(
  userId: string,
  characterId: string,
  raidId: Character["noGoldRaids"][number],
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }
  if (!character.assignedRaids.includes(raidId)) {
    return;
  }

  const noGold = character.noGoldRaids.includes(raidId);
  if (noGold) {
    character.noGoldRaids = character.noGoldRaids.filter((r) => r !== raidId);
  } else {
    character.noGoldRaids = [...character.noGoldRaids, raidId];
    character.bonusRaids = character.bonusRaids.filter((r) => r !== raidId);
  }
  await saveStoredData(data);
}

export async function toggleCharacterBonus(
  userId: string,
  characterId: string,
  raidId: Character["assignedRaids"][number],
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }
  if (!character.assignedRaids.includes(raidId)) {
    return;
  }

  const bonus = character.bonusRaids.includes(raidId);
  character.bonusRaids = bonus
    ? character.bonusRaids.filter((r) => r !== raidId)
    : [...character.bonusRaids, raidId];
  await saveStoredData(data);
}

export async function toggleCharacterGoldIncluded(
  userId: string,
  characterId: string,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }

  if (character.goldIncluded) {
    character.goldIncluded = false;
    await saveStoredData(data);
    return;
  }

  const included = includedGoldCharacterCount(user);
  if (included >= MAX_GOLD_CHARACTERS) {
    throw new Error("유통 골드 수급은 유저당 최대 6명까지 선택할 수 있습니다.");
  }

  character.goldIncluded = true;
  await saveStoredData(data);
}

/** 골드 기준이 바뀌면 무골 표시도 따라간다 (레이드 배정은 유지) */
function resyncNoGoldRaids(user: User, goldOverrides?: GoldOverrides, raids?: RaidDefinition[]): void {
  const plan = userGoldPlan(user);
  for (const character of user.characters) {
    character.noGoldRaids = syncCharacterNoGoldRaids(
      character,
      plan,
      goldOverrides,
      raids,
    );
  }
}

export async function setUserGoldPriority(
  userId: string,
  priority: GoldPriority,
  goldOverrides?: GoldOverrides,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }

  user.goldPriority = priority;
  resyncNoGoldRaids(user, goldOverrides, getEffectiveRaids(data));
  await saveStoredData(data);
}

export async function setUserGoldTiePreference(
  userId: string,
  tiePreference: RaidId[],
  goldOverrides?: GoldOverrides,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }

  user.goldTiePreference = tiePreference;
  resyncNoGoldRaids(user, goldOverrides, getEffectiveRaids(data));
  await saveStoredData(data);
}

function normalizeAmajdaLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) {
    throw new Error("항목 이름을 입력해 주세요.");
  }
  return trimmed;
}

function normalizeAmajdaPeriod(period?: string): string | undefined {
  const trimmed = period?.trim();
  return trimmed ? trimmed : undefined;
}

export async function addUserAmajdaItem(
  userId: string,
  label: string,
  period?: string,
): Promise<AmajdaItem> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }

  const item: AmajdaItem = {
    id: randomUUID(),
    label: normalizeAmajdaLabel(label),
    period: normalizeAmajdaPeriod(period),
    resetWeekly: true,
  };
  user.amajdaItems.push(item);
  await saveStoredData(data);
  return item;
}

export async function removeUserAmajdaItem(
  userId: string,
  itemId: string,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }

  user.amajdaItems = user.amajdaItems.filter((item) => item.id !== itemId);
  user.amajdaChecked = user.amajdaChecked.filter((id) => id !== itemId);
  await saveStoredData(data);
}

export async function toggleUserAmajdaChecked(
  userId: string,
  itemId: string,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  if (!user.amajdaItems.some((item) => item.id === itemId)) {
    throw new Error("체크리스트 항목을 찾을 수 없습니다.");
  }

  const checked = user.amajdaChecked.includes(itemId);
  user.amajdaChecked = checked
    ? user.amajdaChecked.filter((id) => id !== itemId)
    : [...user.amajdaChecked, itemId];
  await saveStoredData(data);
}

export async function addCharacterAmajdaItem(
  userId: string,
  characterId: string,
  label: string,
  period?: string,
): Promise<AmajdaItem> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }

  const item: AmajdaItem = {
    id: randomUUID(),
    label: normalizeAmajdaLabel(label),
    period: normalizeAmajdaPeriod(period),
    resetWeekly: true,
  };
  character.amajdaItems.push(item);
  await saveStoredData(data);
  return item;
}

export async function removeCharacterAmajdaItem(
  userId: string,
  characterId: string,
  itemId: string,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }

  character.amajdaItems = character.amajdaItems.filter(
    (item) => item.id !== itemId,
  );
  character.amajdaChecked = character.amajdaChecked.filter((id) => id !== itemId);
  await saveStoredData(data);
}

export async function toggleCharacterAmajdaChecked(
  userId: string,
  characterId: string,
  itemId: string,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }
  if (!character.amajdaItems.some((item) => item.id === itemId)) {
    throw new Error("체크리스트 항목을 찾을 수 없습니다.");
  }

  const checked = character.amajdaChecked.includes(itemId);
  character.amajdaChecked = checked
    ? character.amajdaChecked.filter((id) => id !== itemId)
    : [...character.amajdaChecked, itemId];
  await saveStoredData(data);
}

export async function setUserAmajdaItemResetWeekly(
  userId: string,
  itemId: string,
  resetWeekly: boolean,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const item = user.amajdaItems.find((entry) => entry.id === itemId);
  if (!item) {
    throw new Error("체크리스트 항목을 찾을 수 없습니다.");
  }
  item.resetWeekly = resetWeekly;
  await saveStoredData(data);
}

export async function setCharacterAmajdaItemResetWeekly(
  userId: string,
  characterId: string,
  itemId: string,
  resetWeekly: boolean,
): Promise<void> {
  const data = await loadStoredData();
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("유저를 찾을 수 없습니다.");
  }
  const character = user.characters.find((c) => c.id === characterId);
  if (!character) {
    throw new Error("캐릭터를 찾을 수 없습니다.");
  }
  const item = character.amajdaItems.find((entry) => entry.id === itemId);
  if (!item) {
    throw new Error("체크리스트 항목을 찾을 수 없습니다.");
  }
  item.resetWeekly = resetWeekly;
  await saveStoredData(data);
}
