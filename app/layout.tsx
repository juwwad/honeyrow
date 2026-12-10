import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HoneyRow — A tripwire for AI agents",
  description: "Detect, contain, and recover from unsafe actions in a controlled AI agent workflow.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
