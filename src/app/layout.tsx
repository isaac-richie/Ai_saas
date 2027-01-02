import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./cinema.css";
import "./workspace.css";
import "./look.css";
import { Archivo, Geist, Manrope } from "next/font/google";
import { LOOK_SCRIPT } from "@/interface/lib/look";
import { ThemeProvider } from "@/interface/providers/theme-provider";
import { AppShell } from "@/interface/components/layout/AppShell";
import { Toaster } from "@/interface/components/ui/sonner";
import { DeploymentRecovery } from "@/interface/components/system/DeploymentRecovery";
import { NewVersionNotice } from "@/interface/components/system/NewVersionNotice";

// Loaded with the page, so every phone and computer shows the same letters.
// Only the everyday letters load up front; accented ones follow when a page uses them.
const studioText = Geist({ subsets: ["latin"], preload: false, display: "swap", variable: "--font-studio-text" });
const studioTitle = Manrope({ subsets: ["latin"], preload: false, display: "swap", variable: "--font-studio-title" });
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], display: "swap", variable: "--font-archivo" });

// viewport-fit=cover lets the phone tab bar sit clear of the home indicator via safe-area insets.
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0f0f10" }

export const metadata: Metadata = {
  title: {
    default: "Visiowave Studios",
    template: "%s | Visiowave Studios",
  },
  description: "Prompt to cinematic video. Direct, generate, and ship AI film in one studio.",
  icons: {
    icon: "/icon.jpeg",
    apple: "/apple-icon.jpeg",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${archivo.variable} ${studioText.variable} ${studioTitle.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOOK_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <DeploymentRecovery />
          <AppShell>{children}</AppShell>
          <Toaster />
          <NewVersionNotice />
        </ThemeProvider>
      </body>
    </html>
  );
}
