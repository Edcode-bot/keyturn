import { SellerError } from "@keyturn/sdk";
import { respond } from "@/lib/seller-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // sends a transaction and waits for it

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return respond(async (svc) => {
    const body = await req.json().catch(() => {
      throw new SellerError("Body must be JSON");
    });
    if (!/^\d+$/.test(id) || !/^\d+$/.test(String(body.nonce))) throw new SellerError("Invalid order or nonce");
    return svc.releaseKey(id, String(body.nonce));
  });
}
