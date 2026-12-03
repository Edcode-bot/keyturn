import type { ActivityEvent } from "@/app/api/activity/route";
import { money, short } from "./format";

export interface Described {
  text: string;
  tone?: "good" | "bad";
  href?: string;
}

/** One plain sentence per contract event. */
export function describe(e: ActivityEvent): Described {
  const a = e.args;
  const order = a.orderId && { href: `/orders/${a.orderId}` };
  switch (e.name) {
    case "ListingCreated":
      return { text: `Listing #${a.listingId} created at ${money(a.price)}, deposit ${money(a.bond)} per order`, href: `/listing/${a.listingId}` };
    case "ListingUpdated":
      return { text: `Listing #${a.listingId} updated${a.active === "false" ? " (paused)" : ""}`, href: `/listing/${a.listingId}` };
    case "BondDeposited":
      return { text: `Seller ${short(a.seller)} added ${money(a.amount)} to their deposit` };
    case "BondWithdrawalRequested":
      return { text: `Seller ${short(a.seller)} asked to withdraw ${money(a.amount)} of unused deposit` };
    case "BondWithdrawalCancelled":
      return { text: `Seller ${short(a.seller)} cancelled a deposit withdrawal` };
    case "BondWithdrawn":
      return { text: `Seller ${short(a.seller)} withdrew ${money(a.amount)} of unused deposit` };
    case "OrderPaid":
      return { text: `Order #${a.orderId}: ${money(a.price)} paid into the contract${a.mandateId !== "0" ? " by an agent" : ""}`, ...order };
    case "KeyRevealed":
      return { text: `Order #${a.orderId}: seller released the key`, ...order };
    case "OrderCompleted":
      return { text: `Order #${a.orderId}: delivered, seller paid ${money(a.sellerAmount)}`, tone: "good", ...order };
    case "OrderRefunded":
      return { text: `Order #${a.orderId}: no key arrived, ${money(a.amount)} refunded`, ...order };
    case "SellerSlashed":
      return { text: `Order #${a.orderId}: fake piece proven, buyer got ${money(a.refund)} back plus the ${money(a.bond)} deposit`, tone: "bad", ...order };
    case "Deposited":
      return { text: `${short(a.owner)} put ${money(a.amount)} into their agent balance` };
    case "Withdrawn":
      return { text: `${short(a.owner)} took ${money(a.amount)} out of their agent balance` };
    case "MandateCreated":
      return { text: `Spending limit #${a.mandateId} set for agent ${short(a.agent)}: ${money(a.maxPerOrder)} per purchase, ${money(a.dailyCap)} per day`, href: "/agents" };
    case "MandateRevoked":
      return { text: `Spending limit #${a.mandateId} cancelled`, href: "/agents" };
    case "Rated":
      return { text: `Order #${a.orderId}: buyer rated the file ${a.score} of 5`, ...order };
    default:
      return { text: e.name };
  }
}
