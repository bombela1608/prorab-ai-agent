import { NextResponse } from "next/server";
import { mockEnabled } from "@/mocks/api";
import { mockFile, putMockFile } from "@/mocks/files";

// The file store of the mock: takes the content of an upload link and gives it back as a download. Exists only with
// MOCK_API=1. The type must be the one that was declared, as with the real upload links.

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!mockEnabled()) return new NextResponse(null, { status: 404 });
  const { id } = await params;
  const content = new Uint8Array(await request.arrayBuffer());
  return new NextResponse(null, { status: putMockFile(id, content, request.headers.get("content-type") ?? "") ? 200 : 403 });
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!mockEnabled()) return new NextResponse(null, { status: 404 });
  const file = mockFile((await params).id);
  if (!file) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Blob([file.content.slice()]), { headers: { "Content-Type": file.mimeType } });
}
