import { NextResponse } from "next/server";
import {
  CRAFT_ITEMS, ITEM_KEYS, marketDate, summarizeVolume,
  type ItemKey, type MarketSnapshot, type Prices, type TradeVolume,
} from "@/lib/crafting";
import { requestLostArk } from "@/lib/server/lostark";

const searches = [
  { category: 90000, name: "생명의 결정", keys: ["crystal"] },
  { category: 50000, name: "마력핵", keys: ["accessory", "relic"] },
  { category: 50000, name: "루멘테르 융화 재료", keys: ["fusion"] },
  { category: 60000, name: "정령의 회복약", keys: ["healing"] },
  { category: 60000, name: "물약", keys: ["atropine", "awakening"] },
  { category: 70000, name: "명인의 쫄깃한 꼬치구이", keys: ["skewer"] },
] as const;

async function search(category: number, name: string, keys: readonly ItemKey[]) {
  const result = await requestLostArk("/markets/items", {
    CategoryCode: category, ItemName: name, Sort: "GRADE", SortCondition: "DESC", PageNo: 1,
  });
  const prices: Prices = {};
  if (!result || typeof result !== "object" || !("Items" in result) || !Array.isArray(result.Items)) return prices;
  for (const key of keys) {
    const { id, bundle } = CRAFT_ITEMS[key];
    const item = result.Items.find(row => row?.Id === id && row.BundleCount === bundle);
    const price = item?.CurrentMinPrice;
    if (Number.isSafeInteger(price) && price > 0) prices[key] = price;
  }
  return prices;
}

// 거래량은 품목마다 별도 호출이 필요해 1분간 재사용한다. 날짜는 한국 자정에 바뀐다.
const volumeCache = new Map<ItemKey, { expires: number; day: string; volume: TradeVolume }>();
async function loadVolume(key: ItemKey, now: number) {
  const today = marketDate(now);
  const cached = volumeCache.get(key);
  if (cached && cached.day === today && cached.expires > now) return cached.volume;

  const { id, bundle } = CRAFT_ITEMS[key];
  const data = await requestLostArk(`/markets/items/${id}`);
  const stats: unknown = Array.isArray(data) ? data.find(row => row?.BundleCount === bundle)?.Stats : null;
  if (!Array.isArray(stats)) return;
  const volume = summarizeVolume(stats, now);
  if (volume.today !== null) volumeCache.set(key, { expires: now + 60_000, day: today, volume });
  return volume;
}

async function loadMarket(): Promise<MarketSnapshot> {
  const checkedAt = Date.now();
  const volumes: MarketSnapshot["volumes"] = {};
  const [results] = await Promise.all([
    Promise.allSettled(searches.map(q => search(q.category, q.name, q.keys))),
    Promise.allSettled(ITEM_KEYS.map(async key => {
      volumes[key] = await loadVolume(key, checkedAt);
    })),
  ]);
  const prices: Prices = {};
  for (const result of results) {
    if (result.status === "fulfilled") Object.assign(prices, result.value);
  }
  if (!Object.keys(prices).length) {
    const failure = results.find(r => r.status === "rejected");
    throw failure?.reason ?? new Error("현재 거래소 매물이 없어요.");
  }
  return { prices, volumes, checkedAt };
}

// 동시에 들어온 요청만 합치고, 다음에 열 때는 최저가를 다시 조회한다.
let pending: Promise<MarketSnapshot> | undefined;
export async function GET() {
  try {
    pending ??= loadMarket().finally(() => { pending = undefined; });
    return NextResponse.json(await pending, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const error = e instanceof Error && /^(로스트아크|현재 거래소)/.test(e.message)
      ? e.message : "거래소에 연결하지 못했어요.";
    return NextResponse.json({ error }, { status: 502 });
  }
}
