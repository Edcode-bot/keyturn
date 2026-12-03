import { respond } from "@/lib/seller-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Titles and file facts change rarely; price, deposit and fingerprint are always re-read from the chain by the buyer.
export const GET = () => respond((svc) => svc.listListings(), "public, s-maxage=30, stale-while-revalidate=600");
