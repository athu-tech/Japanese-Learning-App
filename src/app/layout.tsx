import type { Metadata } from "next";
import "./globals.css";
import Navbar from "./components/navbar";

export const metadata: Metadata = {
  title: "Japanese Study — Learn with a steady rhythm",
  description: "Practice Japanese vocabulary, grammar, and kanji with a personal learning path.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="app-body">
        <Navbar />
        <div className="app-main">{children}</div>
      </body>
    </html>
  );
}


