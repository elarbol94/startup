"use server";

import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getTranslations } from "next-intl/server";
import { db } from "@/db";
import { contextLinks, projects, tasks, user } from "@/db/schema";
import { requireUserOrThrow } from "@/lib/auth";
import { canonicalEntityHref, canonicalTaskHref } from "@/modules/context/routes";
import { canManagePersonnel } from "@/modules/personnel/queries";
import { assertProjectEditable } from "@/modules/projects/guards";
import { revalidateTaskViews } from "@/modules/projects/project-action-helpers";
import { createProjectInTransaction, defaultProjectColumnNames } from "@/modules/projects/project-create";
import { listMembers, listProjects } from "@/modules/projects/queries";
import { createTaskInTransaction } from "@/modules/projects/task-domain";
import { syncProjectBounds } from "@/modules/projects/task-sync";
import { requirePresentationAccess } from "./presentation-access";
import { integrationKinds } from "./lib/presentation-integration-model";
import { findPresentationReferences } from "./presentation-integration-queries";

const id = z.string().trim().min(1).max(128);
const taskFields = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(5000),
  assigneeId: id.nullable(),
  dueDate: z.iso.date().nullable(),
});
const operation = z.object({
  presentationId: id,
  requestId: z.uuid(),
  sceneId: id.nullable(),
});
const taskInput = operation.extend({
  ...taskFields.shape,
  projectId: id.nullable(),
});
const projectInput = operation.extend({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000),
  managerId: id.nullable(),
  tasks: taskFields.array().min(1).max(100),
});
const searchInput = z.object({ presentationId: id, kind: z.enum(integrationKinds), query: z.string().trim().max(150) });

type Operation = z.output<typeof operation>;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function origin(input: Operation, label: string) {
  const path = `/wiki/presentations/${encodeURIComponent(input.presentationId)}`;
  return {
    route: input.sceneId ? `${path}?scene=${encodeURIComponent(input.sceneId)}` : path,
    label,
    entityId: `${input.presentationId}:${input.requestId}`,
  };
}

function previousCreation(tx: Transaction, ownerType: "task" | "project", entityId: string, actorId: string) {
  return tx.select({ id: contextLinks.ownerId }).from(contextLinks).where(and(
    eq(contextLinks.ownerType, ownerType), eq(contextLinks.targetType, "app"),
    eq(contextLinks.targetId, entityId), eq(contextLinks.relation, "origin"), eq(contextLinks.createdBy, actorId),
  )).get()?.id;
}

export async function presentationIntegrationOptions(presentationId: string) {
  const actor = await requireUserOrThrow();
  requirePresentationAccess(id.parse(presentationId), actor, "edit");
  return {
    projects: listProjects().map(({ id, name }) => ({ id, name })),
    members: listMembers(),
    accounting: canManagePersonnel(actor),
    employees: canManagePersonnel(actor),
  };
}

export async function searchPresentationReferences(input: z.input<typeof searchInput>) {
  const actor = await requireUserOrThrow();
  const data = searchInput.parse(input);
  requirePresentationAccess(data.presentationId, actor, "edit");
  return findPresentationReferences(actor, data.kind, data.query);
}

export async function createPresentationTask(input: z.input<typeof taskInput>) {
  const actor = await requireUserOrThrow();
  const data = taskInput.parse(input);
  const t = await getTranslations("wiki.presentations.integrations");
  requirePresentationAccess(data.presentationId, actor, "edit");
  const source = origin(data, t("sourcePresentation"));
  const task = db.transaction((tx) => {
    const previous = previousCreation(tx, "task", source.entityId, actor.id);
    if (previous) {
      const row = tx.select({ id: tasks.id, projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, previous)).get();
      if (row) return row;
    }
    assertProjectEditable(data.projectId);
    const task = createTaskInTransaction(tx, {
      title: data.title,
      description: data.description,
      projectId: data.projectId,
      assigneeIds: data.assigneeId ? [data.assigneeId] : [],
      dueDate: data.dueDate,
      origin: source,
    }, actor.id);
    if (task.projectId) syncProjectBounds(task.projectId);
    return task;
  });
  revalidateTaskViews(task.projectId);
  return { href: canonicalTaskHref(task.id, task.projectId), id: task.id };
}

export async function createPresentationProject(input: z.input<typeof projectInput>) {
  const actor = await requireUserOrThrow();
  const data = projectInput.parse(input);
  const [columns, t] = await Promise.all([defaultProjectColumnNames(), getTranslations("wiki.presentations.integrations")]);
  requirePresentationAccess(data.presentationId, actor, "edit");
  const source = origin(data, t("sourcePresentation"));
  const projectId = db.transaction((tx) => {
    const previous = previousCreation(tx, "project", source.entityId, actor.id);
    if (previous && tx.select({ id: projects.id }).from(projects).where(eq(projects.id, previous)).get()) return previous;
    if (data.managerId && !tx.select({ id: user.id }).from(user)
      .where(and(eq(user.id, data.managerId), isNull(user.removedAt))).get()) throw new Error("Manager not found");
    const project = createProjectInTransaction(tx, {
      name: data.title, description: data.description, managerId: data.managerId,
    }, columns, actor.id);
    tx.insert(contextLinks).values({
      ownerType: "project", ownerId: project.id, targetType: "app", targetId: source.entityId,
      relation: "origin", route: source.route, label: source.label, createdBy: actor.id,
    }).run();
    for (const draft of data.tasks) {
      createTaskInTransaction(tx, {
        title: draft.title, description: draft.description, projectId: project.id,
        assigneeIds: draft.assigneeId ? [draft.assigneeId] : [], dueDate: draft.dueDate, origin: source,
      }, actor.id);
    }
    syncProjectBounds(project.id);
    return project.id;
  });
  revalidateTaskViews(projectId);
  return { href: canonicalEntityHref("project", projectId), id: projectId };
}
