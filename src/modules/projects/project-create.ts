import type { db } from "@/db";
import { projectColumns, projectDependencies, projects } from "@/db/schema";
import { SORT_GAP } from "./task-sync";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ProjectDetails = Omit<typeof projects.$inferInsert, "createdBy">;
type Predecessor = { type: "project" | "task"; id: string } | null;

/** Creates the project and its normal board columns in the calling transaction. */
export function createProjectInTransaction(
  tx: Transaction,
  details: ProjectDetails,
  columnNames: string[],
  actorId: string,
  predecessor?: Predecessor,
) {
  const created = tx.insert(projects).values({ ...details, createdBy: actorId }).returning({ id: projects.id }).get();
  if (predecessor) {
    tx.insert(projectDependencies).values({
      predecessorType: predecessor.type, predecessorId: predecessor.id, successorProjectId: created.id,
    }).run();
  }
  tx.insert(projectColumns).values(columnNames.map((name, index) => ({
    projectId: created.id,
    name,
    sortOrder: (index + 1) * SORT_GAP,
    isCompleted: index === columnNames.length - 1,
    workflowStage: index === 0 ? "todo" as const : "in_progress" as const,
  }))).run();
  return created;
}

/** Default board columns in the requesting user's language. */
export async function defaultProjectColumnNames(): Promise<string[]> {
  try {
    const { getTranslations } = await import("next-intl/server");
    const t = await getTranslations("projects");
    return [t("colOpen"), t("colInProgress"), t("colDone")];
  } catch {
    return ["Offen", "In Arbeit", "Erledigt"];
  }
}
