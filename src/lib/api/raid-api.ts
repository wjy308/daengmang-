import type { GoldOverrides } from "@/lib/gold-overrides";
import { DEFAULT_RAID_DEFINITIONS, type RaidDefinition, type RaidId } from "@/lib/raids";
import type {
  Character,
  CharacterRole,
  GoldPriority,
  LostArkCharacter,
  User,
} from "@/lib/types";

export async function request<T>(
  input: RequestInfo,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(input, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(body?.error ?? "요청에 실패했습니다.");
  }

  return res.json() as Promise<T>;
}

// ─── 레이드 정의 API ─────────────────────────────────────────────────────────

export async function fetchRaids(): Promise<RaidDefinition[]> {
  try {
    const data = await request<{ raids: RaidDefinition[] }>("/api/raids");
    return data.raids;
  } catch {
    return DEFAULT_RAID_DEFINITIONS;
  }
}

export async function upsertRaid(def: RaidDefinition): Promise<RaidDefinition[]> {
  const data = await request<{ raids: RaidDefinition[] }>("/api/raids", {
    method: "POST",
    body: JSON.stringify({ raid: def }),
  });
  return data.raids;
}

export async function deleteRaid(raidId: string): Promise<RaidDefinition[]> {
  const data = await request<{ raids: RaidDefinition[] }>(
    `/api/raids/${encodeURIComponent(raidId)}`,
    { method: "DELETE" },
  );
  return data.raids;
}

export async function resetRaids(): Promise<RaidDefinition[]> {
  const data = await request<{ raids: RaidDefinition[] }>("/api/raids", {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  });
  return data.raids;
}

// ─── 유저 API ────────────────────────────────────────────────────────────────

export function fetchRaidBoard() {
  return request<{ users: User[]; raids: RaidDefinition[]; dismissedPreviews: string[] }>(
    "/api/users", { cache: "no-store" },
  );
}

export async function fetchRoster(nickname: string, { refresh = false } = {}): Promise<LostArkCharacter[]> {
  const { characters } = await request<{ characters: LostArkCharacter[] }>(
    `/api/lostark?name=${encodeURIComponent(nickname)}${refresh ? "&refresh=1" : ""}`,
    { cache: "no-store" },
  );
  return characters;
}

export function refreshUserCharacters(userId: string) {
  return request<{ user: User; missing: string[] }>(`/api/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "refreshCharacters" }),
  });
}

export async function createUser(nickname: string, characterNames: string[]): Promise<User> {
  const data = await request<{ user: User }>("/api/users", {
    method: "POST",
    body: JSON.stringify({ nickname, characterNames }),
  });
  return data.user;
}

export async function deleteUser(userId: string): Promise<void> {
  await request<{ ok: true }>(`/api/users/${userId}`, {
    method: "DELETE",
  });
}

export async function createCharacter(
  userId: string,
  name: string,
  role: CharacterRole,
): Promise<Character> {
  const data = await request<{ character: Character }>(
    `/api/users/${userId}/characters`,
    {
      method: "POST",
      body: JSON.stringify({ name, role }),
    },
  );
  return data.character;
}

export async function deleteCharacter(
  userId: string,
  characterId: string,
): Promise<void> {
  await request<{ ok: true }>(
    `/api/users/${userId}/characters/${characterId}`,
    {
      method: "DELETE",
    },
  );
}

export async function updateCharacterRole(
  userId: string,
  characterId: string,
  role: CharacterRole,
): Promise<void> {
  await request<{ ok: true }>(
    `/api/users/${userId}/characters/${characterId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ role }),
    },
  );
}

export async function toggleCharacterRaid(
  userId: string,
  characterId: string,
  raidId: RaidId,
  assigned: boolean,
): Promise<void> {
  await request<{ ok: true }>(
    `/api/users/${userId}/characters/${characterId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ action: "toggleRaid", raidId, assigned }),
    },
  );
}

export async function toggleCharacterNoGold(
  userId: string,
  characterId: string,
  raidId: RaidId,
): Promise<void> {
  await request<{ ok: true }>(
    `/api/users/${userId}/characters/${characterId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ action: "toggleNoGold", raidId }),
    },
  );
}

export async function toggleCharacterBonus(
  userId: string,
  characterId: string,
  raidId: RaidId,
): Promise<void> {
  await request<{ ok: true }>(
    `/api/users/${userId}/characters/${characterId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ action: "toggleBonus", raidId }),
    },
  );
}

export async function toggleCharacterGoldIncluded(
  userId: string,
  characterId: string,
): Promise<void> {
  await request<{ ok: true }>(
    `/api/users/${userId}/characters/${characterId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ action: "toggleGoldIncluded" }),
    },
  );
}

export interface PartyClearMember {
  userId: string;
  characterId: string;
}

export async function updatePartyClears(
  raidId: RaidId, members: (PartyClearMember & { cancel: boolean })[],
): Promise<void> {
  await request<{ ok: true }>("/api/party-clear", {
    method: "POST",
    body: JSON.stringify({ raidId, members }),
  });
}

export async function reorderCharacters(
  userId: string,
  characterIds: string[],
): Promise<void> {
  await request<{ ok: true }>(`/api/users/${userId}/characters/reorder`, {
    method: "PATCH",
    body: JSON.stringify({ characterIds }),
  });
}

export async function reorderCharacterRaids(
  userId: string,
  characterId: string,
  raidIds: RaidId[],
): Promise<void> {
  await request<{ ok: true }>(
    `/api/users/${userId}/characters/${characterId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ action: "reorderRaids", raidIds }),
    },
  );
}

export async function setUserGoldPriority(
  userId: string,
  goldPriority: GoldPriority,
  goldOverrides?: GoldOverrides,
): Promise<void> {
  await request(`/api/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({
      action: "setGoldPriority",
      goldPriority,
      goldOverrides,
    }),
  });
}

export async function setUserGoldTiePreference(
  userId: string,
  goldTiePreference: RaidId[],
  goldOverrides?: GoldOverrides,
): Promise<void> {
  await request(`/api/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({
      action: "setGoldTiePreference",
      goldTiePreference,
      goldOverrides,
    }),
  });
}

export async function addUserAmajdaItem(
  userId: string,
  label: string,
  period?: string,
): Promise<void> {
  await request(`/api/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "addAmajdaItem", label, period }),
  });
}

export async function removeUserAmajdaItem(
  userId: string,
  itemId: string,
): Promise<void> {
  await request(`/api/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "removeAmajdaItem", itemId }),
  });
}

export async function toggleUserAmajdaChecked(
  userId: string,
  itemId: string,
): Promise<void> {
  await request(`/api/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "toggleAmajdaChecked", itemId }),
  });
}

export async function setUserAmajdaItemResetWeekly(
  userId: string,
  itemId: string,
  resetWeekly: boolean,
): Promise<void> {
  await request(`/api/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({
      action: "setAmajdaResetWeekly",
      itemId,
      resetWeekly,
    }),
  });
}

export async function addCharacterAmajdaItem(
  userId: string,
  characterId: string,
  label: string,
  period?: string,
): Promise<void> {
  await request(`/api/users/${userId}/characters/${characterId}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "addAmajdaItem", label, period }),
  });
}

export async function removeCharacterAmajdaItem(
  userId: string,
  characterId: string,
  itemId: string,
): Promise<void> {
  await request(`/api/users/${userId}/characters/${characterId}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "removeAmajdaItem", itemId }),
  });
}

export async function toggleCharacterAmajdaChecked(
  userId: string,
  characterId: string,
  itemId: string,
): Promise<void> {
  await request(`/api/users/${userId}/characters/${characterId}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "toggleAmajdaChecked", itemId }),
  });
}

export async function setCharacterAmajdaItemResetWeekly(
  userId: string,
  characterId: string,
  itemId: string,
  resetWeekly: boolean,
): Promise<void> {
  await request(`/api/users/${userId}/characters/${characterId}`, {
    method: "PATCH",
    body: JSON.stringify({
      action: "setAmajdaResetWeekly",
      itemId,
      resetWeekly,
    }),
  });
}
