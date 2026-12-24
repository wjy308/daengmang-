import { NextResponse } from "next/server";
import { getRaidBoard, addUser } from "@/lib/server/raid-store";

export async function GET() {
  try {
    return NextResponse.json(await getRaidBoard(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "데이터를 불러오지 못했습니다.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { nickname, characterNames } = await request.json();
    if (typeof nickname !== "string" || !Array.isArray(characterNames) ||
      !characterNames.length || !characterNames.every((name) => typeof name === "string")) {
      throw new Error("등록할 캐릭터를 선택해 주세요.");
    }
    const user = await addUser(nickname, characterNames);
    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "유저 추가에 실패했습니다.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
