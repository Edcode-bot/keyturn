import { respond } from "@/lib/seller-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const indices = (new URL(req.url).searchParams.get("indices") ?? "").split(",").filter(Boolean).map(Number);
  return respond((svc) => svc.samples(id, indices));
}
