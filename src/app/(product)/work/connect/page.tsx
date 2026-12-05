import { MyWorkConnect } from "@/components/cleaner/my-work";

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <MyWorkConnect token={typeof token === "string" ? token : null} />;
}
