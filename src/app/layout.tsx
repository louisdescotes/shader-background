import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Shader Background",
  description: "Shader playground for generating wallpapers",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
