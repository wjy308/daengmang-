import { NextResponse } from "next/server";
import { fetchLostArkRoster } from "@/lib/server/lostark";

export async function GET(request: Request) {
  try {
    const name = new URL(request.url).searchParams.get("name") ?? "";
    const characters = await fetchLostArkRoster(name);
    return NextResponse.json({ characters });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "캐릭터 조회에 실패했습니다." },
      { status: 400 },
    );
  }
}
