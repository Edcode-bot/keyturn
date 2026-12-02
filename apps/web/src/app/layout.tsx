import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Keyturn — stablecoin checkout for digital goods",
  description: "A stablecoin checkout for digital goods, for people and AI agents. Payment completes only when delivery is proven.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
