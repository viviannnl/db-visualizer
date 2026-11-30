import type { Metadata } from "next";
import { IBM_Plex_Mono, Instrument_Serif, Inter } from "next/font/google";
import "./tokens.css";
import "./crt.css";
import "./app.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-mono" });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", variable: "--font-instrument" });

/**
 * The bench is designed to be 820px tall. On a shorter window (a laptop with a browser toolbar)
 * it is scaled down as a whole so everything stays on one screen with no scrolling, the same as
 * zooming the browser out. It only does this when the scaled bench is still wide enough for its
 * three-part desk; narrower windows and phones scroll instead.
 */
const FIT = `(function(){var D=820,MIN=0.62,WIDE=1340;function fit(){var w=innerWidth,h=innerHeight,z=Math.min(1,h/D),r=document.documentElement;
if(w>=1024&&z>=MIN&&w/z>=WIDE){r.dataset.fit="1";r.style.setProperty("--z",z.toFixed(4));}else{delete r.dataset.fit;r.style.removeProperty("--z");}}
fit();addEventListener("resize",fit);})();`;

export const metadata: Metadata = {
  title: "Database Visualizer",
  description: "Watch a database work, one step at a time: indexes, transactions and recovery.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable} ${serif.variable}`} suppressHydrationWarning>
      <head>
        {/* Fit the bench to the window before the first paint (see FIT in app.css). */}
        <script dangerouslySetInnerHTML={{ __html: FIT }} />
      </head>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
