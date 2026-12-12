import "server-only";

import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { employees, meetingProtocols, meetings, wikiPages } from "@/db/schema";
import type { SessionUser } from "@/lib/auth";
import { monthlySummary } from "@/modules/accounting/queries";
import { canonicalEntityHref } from "@/modules/context/routes";
import { visibleMeetingCondition } from "@/modules/meetings/access";
import { parseProtocolContent } from "@/modules/meetings/protocol-content";
import { canManagePersonnel } from "@/modules/personnel/queries";
import type { AccountingPoint, AccountingSource, IntegrationKind, IntegrationReference } from "./lib/presentation-integration-model";

const LIMIT = 40;

export function findPresentationReferences(viewer: SessionUser, kind: IntegrationKind, query: string): IntegrationReference[] {
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  if (kind === "document") {
    return db.select({ id: wikiPages.id, title: wikiPages.title, slug: wikiPages.slug }).from(wikiPages)
      .where(and(isNull(wikiPages.deletedAt), sql`${wikiPages.title} LIKE ${pattern} ESCAPE '\\'`))
      .orderBy(asc(wikiPages.title)).limit(LIMIT).all()
      .map(({ id, title, slug }) => ({ href: canonicalEntityHref("wikiPage", id, { slug }), title }));
  }
  if (kind === "employee") {
    if (!canManagePersonnel(viewer)) return [];
    return db.select({ id: employees.id, title: employees.name }).from(employees)
      .where(sql`${employees.name} LIKE ${pattern} ESCAPE '\\'`)
      .orderBy(asc(employees.name)).limit(LIMIT).all()
      .map(({ id, title }) => ({ href: `/personnel?employee=${encodeURIComponent(id)}`, title }));
  }
  const visible = visibleMeetingCondition(viewer.id);
  if (kind === "meeting") {
    return db.select({ id: meetings.id, title: meetings.title }).from(meetings)
      .where(and(visible, sql`${meetings.title} LIKE ${pattern} ESCAPE '\\'`)).orderBy(desc(meetings.startsAt)).limit(LIMIT).all()
      .map(({ id, title }) => ({ href: `/meetings/${encodeURIComponent(id)}`, title }));
  }
  const protocols = db.select({ id: meetings.id, title: meetings.title, content: meetingProtocols.content })
    .from(meetings).innerJoin(meetingProtocols, eq(meetings.approvedProtocolId, meetingProtocols.id))
    .where(and(visible, query ? sql`(${meetings.title} LIKE ${pattern} ESCAPE '\\' OR ${meetingProtocols.content} LIKE ${pattern} ESCAPE '\\')` : undefined))
    .orderBy(desc(meetings.startsAt)).limit(200).all();
  const needle = query.toLocaleLowerCase();
  const references: IntegrationReference[] = [];
  for (const meeting of protocols) {
    for (const decision of parseProtocolContent(meeting.content).decisions) {
      if (!decision.text.toLocaleLowerCase().includes(needle) && !meeting.title.toLocaleLowerCase().includes(needle)) continue;
      references.push({
        href: `/meetings/${encodeURIComponent(meeting.id)}?decision=${encodeURIComponent(decision.key)}`,
        title: decision.text.slice(0, 250),
        context: meeting.title,
      });
      if (references.length === LIMIT) return references;
    }
  }
  return references;
}

export function presentationAccountingData(source: AccountingSource, locale: string): AccountingPoint[] {
  const formatter = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  return monthlySummary(source.year).map(({ month, incomeGross, expenseGross }) => ({
    label: formatter.format(new Date(Date.UTC(source.year, month - 1, 1))),
    value: (source.metric === "income" ? incomeGross : source.metric === "expenses" ? expenseGross : incomeGross - expenseGross) / 100,
  }));
}
