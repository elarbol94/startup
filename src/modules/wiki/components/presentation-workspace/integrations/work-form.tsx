"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink, Plus, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { clientUUID } from "@/lib/client-uuid";
import { createPresentationProject, createPresentationTask, type presentationIntegrationOptions } from "../../../presentation-integration-actions";
import type { WorkSelection } from "../../../lib/presentation-integration-elements";

export const selectClassName = "h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm";
export type IntegrationOptions = Awaited<ReturnType<typeof presentationIntegrationOptions>>;
type WorkFormProps = {
  mode: "task" | "project";
  selection: WorkSelection;
  options: IntegrationOptions;
  presentationId: string;
  sceneId: string | null;
  canInsert: boolean;
  onWorkingChange: (working: boolean) => void;
  flush: () => Promise<boolean>;
  onLink: (label: string, href: string) => void;
};

export function WorkForm({ mode, selection, options, presentationId, sceneId, canInsert, onWorkingChange, flush, onLink }: WorkFormProps) {
  const t = useTranslations("wiki.presentations.integrations");
  const isTask = mode === "task";
  const draft = isTask ? selection.task : selection.project;
  const [requestId] = useState(clientUUID);
  const [title, setTitle] = useState(draft?.title ?? "");
  const [description, setDescription] = useState(isTask ? selection.task?.description ?? "" : "");
  const [ownerId, setOwnerId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [tasks, setTasks] = useState(() => (selection.project?.tasks ?? []).slice(0, 100).map(task => ({ ...task, key: clientUUID() })));
  const [addLink, setAddLink] = useState(canInsert);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [created, setCreated] = useState<{ href: string }>();
  const canSubmit = Boolean(draft && title.trim() && (isTask || (tasks.length && tasks.every(task => task.title.trim()))));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending || created || !canSubmit) return;
    onWorkingChange(true);
    setPending(true);
    setError(false);
    try {
      if (!await flush()) throw new Error("Presentation save failed");
      const base = { presentationId, sceneId, requestId, title, description };
      const record = isTask
        ? await createPresentationTask({ ...base, assigneeId: ownerId || null, projectId: projectId || null, dueDate: dueDate || null })
        : await createPresentationProject({ ...base, managerId: ownerId || null,
          tasks: tasks.map(({ title, description }) => ({ title, description, assigneeId: null, dueDate: null })) });
      setCreated(record);
      if (addLink && canInsert) onLink(title, record.href);
    } catch {
      setError(true);
    } finally {
      setPending(false);
      onWorkingChange(false);
    }
  }

  if (!draft) return <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{t(isTask ? "selectIdea" : "selectGroup")}</p>;
  if (created) return <div className="flex items-center justify-between gap-3 rounded-lg border p-3" role="status">
    <p className="text-sm">{t(isTask ? "taskCreated" : "projectCreated")}</p>
    <a className={buttonVariants({size:"sm",variant:"outline"})} href={created.href} target="_blank" rel="noopener noreferrer">
      {t("openRecord")} <ExternalLink className="size-3.5" />
    </a>
  </div>;

  return <form className="space-y-4" onSubmit={(event) => void submit(event)}>
    <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm font-medium sm:col-span-2">{t("name")}
        <Input required maxLength={isTask ? 300 : 200} value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className="grid gap-1 text-sm font-medium sm:col-span-2">{t("description")}
        <Textarea rows={2} maxLength={isTask ? 5000 : 2000} value={description} onChange={(event) => setDescription(event.target.value)} />
      </label>
      <label className="grid gap-1 text-sm font-medium">{t(isTask ? "owner" : "manager")}
        <select className={selectClassName} value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
          <option value="">{t("unassigned")}</option>
          {options.members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select>
      </label>
      {isTask ? <>
        <label className="grid gap-1 text-sm font-medium">{t("dueDate")}
          <Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium sm:col-span-2">{t("project")}
          <select className={selectClassName} value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">{t("standalone")}</option>
            {options.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
      </> : <div className="grid gap-2 sm:col-span-2">
        <p className="text-sm font-medium">{t("projectTasks", { count: tasks.length })}</p>
        {selection.project && selection.project.tasks.length > 100 && <p className="text-xs text-muted-foreground">{t("taskLimit")}</p>}
        <ul className="grid max-h-52 gap-1 overflow-y-auto">
          {tasks.map((task, index) => <li key={task.key} className="flex items-center gap-1.5">
            <Input required aria-label={t("taskName", { index: index + 1 })} value={task.title} maxLength={300}
              onChange={(event) => setTasks(tasks.map(item => item.key === task.key ? { ...item, title: event.target.value } : item))} />
            <Button type="button" size="icon-sm" variant="ghost" aria-label={t("removeTask", { index: index + 1 })}
              onClick={() => setTasks(tasks.filter(item => item.key !== task.key))}><X className="size-4" /></Button>
          </li>)}
        </ul>
        <Button type="button" size="sm" variant="outline" className="justify-self-start" disabled={tasks.length >= 100}
          onClick={() => setTasks([...tasks, { title: "", description: "", key: clientUUID() }])}><Plus className="size-4" /> {t("addTask")}</Button>
      </div>}
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" checked={addLink && canInsert} disabled={!canInsert} onChange={(event) => setAddLink(event.target.checked)} />
        {t("addCanvasLink")}
      </label>
    </fieldset>
    {error && <p role="alert" className="text-sm text-destructive">{t("createError")}</p>}
    <div className="flex justify-end"><Button type="submit" disabled={!canSubmit || pending}>
      {pending ? t("creating") : t(isTask ? "createTask" : "createProject")}
    </Button></div>
  </form>;
}
