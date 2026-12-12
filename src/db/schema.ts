// Central schema file: re-exports every module's tables so Drizzle and
// drizzle-kit see the whole database. Adding a module = add a re-export here.
export * from "./core-schema";
export * from "@/modules/settings/schema";
export * from "@/modules/accounting/schema";
export * from "@/modules/calendar/schema";
export * from "@/modules/funding/schema";
export * from "@/modules/projects/schema";
export * from "@/modules/projects/bugs/schema";
export * from "@/modules/personnel/schema";
export * from "@/modules/wiki/schema";
export * from "@/modules/wiki/pdf-schema";
export * from "@/modules/wiki/figure-schema";
export * from "@/modules/wiki/presentation-schema";
export * from "@/modules/wiki/presentation-workshop-schema";
export * from "@/modules/context/schema";
export * from "@/modules/municipalities/schema";
export * from "@/modules/wiki/collaboration/schema";
export * from "@/modules/wiki/office/schema";
export * from "@/modules/settings/version-control/schema";
export * from "@/modules/time/schema";
export * from "@/modules/network/schema";
export * from "@/modules/meetings/schema";
export * from "@/modules/push/schema";
export * from "@/modules/mail/schema";
