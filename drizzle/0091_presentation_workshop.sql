CREATE TABLE `wiki_presentation_workshop_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`presentation_id` text NOT NULL,
	`round_id` text,
	`author_id` text NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`reviewed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`presentation_id`) REFERENCES `wiki_presentations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`round_id`) REFERENCES `wiki_presentation_workshop_rounds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `wiki_presentation_workshop_entry_round_idx` ON `wiki_presentation_workshop_entries` (`round_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `wiki_presentation_workshop_entry_deck_idx` ON `wiki_presentation_workshop_entries` (`presentation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `wiki_presentation_workshop_rounds` (
	`id` text PRIMARY KEY NOT NULL,
	`presentation_id` text NOT NULL,
	`prompt` text NOT NULL,
	`phase` text NOT NULL,
	`dot_limit` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`presentation_id`) REFERENCES `wiki_presentations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `wiki_presentation_workshop_round_deck_idx` ON `wiki_presentation_workshop_rounds` (`presentation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `wiki_presentation_workshop_timers` (
	`presentation_id` text PRIMARY KEY NOT NULL,
	`ends_at` integer,
	`paused_ms` integer,
	FOREIGN KEY (`presentation_id`) REFERENCES `wiki_presentations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `wiki_presentation_workshop_votes` (
	`round_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`voter_id` text NOT NULL,
	`dots` integer NOT NULL,
	PRIMARY KEY(`round_id`, `voter_id`, `entry_id`),
	FOREIGN KEY (`round_id`) REFERENCES `wiki_presentation_workshop_rounds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`entry_id`) REFERENCES `wiki_presentation_workshop_entries`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`voter_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `wiki_presentation_access` ADD `public_snapshot_json` text;--> statement-breakpoint
ALTER TABLE `wiki_presentation_revisions` ADD `label` text;