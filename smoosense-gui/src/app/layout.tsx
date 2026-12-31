import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import StoreProvider from '@/components/providers/StoreProvider';
import { ThemeProvider } from '@/components/providers/ThemeProvider';
import { ToasterProvider } from '@/components/providers/ToasterProvider';
import { TAB_IMPORTS } from '@/kit/imports';

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script type="importmap" dangerouslySetInnerHTML={{ __html: JSON.stringify(TAB_IMPORTS) }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <StoreProvider>
            {children}
          </StoreProvider>
          <ToasterProvider />
        </ThemeProvider>
      </body>
    </html>
  );
}
