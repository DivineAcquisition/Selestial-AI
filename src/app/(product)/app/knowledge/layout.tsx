import { KnowledgeLayout } from "@/components/app/knowledge/layout";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <KnowledgeLayout>{children}</KnowledgeLayout>;
}
