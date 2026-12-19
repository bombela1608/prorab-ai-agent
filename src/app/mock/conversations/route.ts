import { NextResponse } from "next/server";
import { mockEnabled, newMockConversation } from "@/mocks/api";
import { MOCK_CONVERSATIONS, type MockConversationKind } from "@/mocks/conversations";

/** Makes a new example conversation of a kind in alpha and returns its id. e2e specs of the inbox each use their own. */
export async function POST(request: Request) {
  if (!mockEnabled()) return new NextResponse(null, { status: 404 });
  const { kind } = (await request.json().catch(() => ({}))) as { kind?: string };
  if (!kind || !(kind in MOCK_CONVERSATIONS)) return new NextResponse("Unknown kind", { status: 400 });
  return NextResponse.json({ id: newMockConversation(kind as MockConversationKind) });
}
