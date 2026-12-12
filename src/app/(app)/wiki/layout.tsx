import { connection } from "next/server";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { getResearchNavigation } from "@/modules/wiki/research-queries";
import { ResearchSidebar } from "@/modules/wiki/components/research-sidebar";

export const instant = false;

async function AuthenticatedResearchSidebar() {
  await connection();
  const currentUser = await requireUser();
  const navigation = getResearchNavigation(currentUser.id);
  return <ResearchSidebar {...navigation} />;
}

export default function WikiLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="rail-content-transition -mx-4 -mt-4 -mb-6 flex min-h-[calc(100vh-0px)] flex-col duration-[220ms] ease-out motion-reduce:transition-none sm:-mx-7 sm:-my-6 md:flex-row md:pl-[var(--research-rail-width,13rem)]" data-wiki-layout>
      <Suspense fallback={<aside data-focus-chrome className="h-14 border-b border-sidebar-border bg-sidebar md:fixed md:inset-y-0 md:left-[var(--app-rail-width,3.5rem)] md:h-dvh md:w-[var(--research-rail-width,13rem)] md:border-r md:border-b-0" />}>
        <AuthenticatedResearchSidebar />
      </Suspense>
      <section className="min-w-0 flex-1 overflow-x-clip" data-wiki-content>{children}</section>
    </div>
  );
}
