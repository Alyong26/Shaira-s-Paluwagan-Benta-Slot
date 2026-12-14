import type { Metadata, Viewport } from "next";
import { Roboto } from "next/font/google";
import { ServiceWorker } from "@/components/pwa/service-worker";
import { ToastProvider } from "@/components/ui/toast";
import { StoreProvider } from "@/lib/store";
import { THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

const roboto = Roboto({
  variable: "--font-roboto",
  subsets: ["latin"],
  weight: ["300", "400", "500", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Shaira's Paluwagan and Benta Slot", template: "%s · Shaira's Paluwagan" },
  description: "Admin-only Paluwagan and Benta Slot management.",
  applicationName: "Shaira's Paluwagan and Benta Slot",
  appleWebApp: { capable: true, title: "Shaira's", statusBarStyle: "default" },
  robots: { index: false, follow: false },
  // Icons come from the files in src/app: favicon.ico (browser tab), icon.png and apple-icon.png (home screen)
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#55BCEB" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1220" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${roboto.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* Applies dark mode before the first paint (no white flash) */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full">
        <ToastProvider>
          <StoreProvider>
            {children}
            <ServiceWorker />
          </StoreProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
