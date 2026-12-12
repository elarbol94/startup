import { getLocale } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { getPersonnelWorkspace } from "@/modules/personnel/queries";
import { PersonnelWorkspace } from "@/modules/personnel/components/personnel-workspace";

export default async function PersonnelPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; employee?: string }>;
}) {
  const viewer = await requireUser();
  const params = await searchParams;
  const requestedYear = Number(params.year);
  const year = [2025, 2026, 2027].includes(requestedYear) ? requestedYear : 2026;
  const data = getPersonnelWorkspace(viewer, year);
  const locale = await getLocale();
  const employeeId = data.fullAccess && data.people.some((person) => person.id === params.employee) ? params.employee : undefined;
  return <PersonnelWorkspace data={data} locale={locale} employeeId={employeeId} />;
}
