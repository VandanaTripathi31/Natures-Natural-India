import { NextResponse } from "next/server";
import { backendFetch, proxyBackendResponse } from "@/lib/server-api";

export async function GET() {
  try {
    const response = await backendFetch("/api/blogs/categories");
    return proxyBackendResponse(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to fetch blog categories";
    return NextResponse.json({ message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const response = await backendFetch("/api/blogs/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return proxyBackendResponse(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create blog category";
    return NextResponse.json({ message }, { status: 500 });
  }
}
