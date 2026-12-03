import { SellerError } from "@keyturn/sdk";
import { respond } from "@/lib/seller-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return respond(async (svc) => {
    const body = await req.json().catch(() => {
      throw new SellerError("Body must be JSON");
    });
    return svc.createOrder(String(body.listingId), body.buyer);
  });
}
