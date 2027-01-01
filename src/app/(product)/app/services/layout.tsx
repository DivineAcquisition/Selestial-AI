import { ServicesGuard } from "@/components/app/services/shared";

/** Each Services page brings its own headline and way back. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <ServicesGuard>{children}</ServicesGuard>
    </div>
  );
}
