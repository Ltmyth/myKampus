import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { ToastProvider } from "@/context/ToastContext";
import NetworkStatusNotifier from "@/components/NetworkStatusNotifier";

export const metadata = {
  title: "My Kampus Portal",
  description: "One-stop portal for course applications, autograded exams, course contents, and attendance.",
  icons: {
    icon: "/favicon.ico",
  }
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full bg-slate-50 text-slate-900 custom-scrollbar selection:bg-brand-emerald/30 selection:text-brand-dark flex flex-col" suppressHydrationWarning>
        <AuthProvider>
          <ToastProvider>
            <NetworkStatusNotifier />
            {children}
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
