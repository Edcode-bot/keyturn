import { respond } from "@/lib/seller-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = () => respond((svc) => svc.listListings());
