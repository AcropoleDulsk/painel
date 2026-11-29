import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Painel Digital",
  description: "Gerenciamento local de telas e conteúdo",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const themeScript = `(function(){try{var t=localStorage.getItem('painel-interface-theme');if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t}catch(e){}})()`;
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
