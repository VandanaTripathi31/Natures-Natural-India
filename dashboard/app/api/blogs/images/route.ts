import { NextResponse } from "next/server";
import { backendFetch, proxyBackendResponse } from "@/lib/server-api";
import { cloneFormData } from "@/lib/form-data";

export async function POST(request: Request) {
  try {
    const formData = await cloneFormData(await request.formData());
    const response = await backendFetch("/api/blogs/images", { method: "POST", body: formData });
    return proxyBackendResponse(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Image upload failed";
    return NextResponse.json({ message }, { status: 500 });
  }
}
