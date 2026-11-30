import { z } from "zod";
import { Opt } from "./schemas.js";

export const SEARCHABLE_APPS = ["tasks", "issues", "discussions", "wikis", "milestones"];

export const SearchItemsSchema = z.object({
    project_id: z.string().describe("Project to search (from fc_get_groups_projects)."),
    query: z
        .string()
        .min(2)
        .describe(
            "Case-insensitive text to find in titles and descriptions. All words must appear (in any order)."
        ),
    apps: Opt(z.array(z.enum(SEARCHABLE_APPS)).min(1)).describe(
        `Which apps to search. Default: all of ${SEARCHABLE_APPS.join(", ")}.`
    ),
    max_scan: Opt(z.number().int().min(200).max(5000)).describe(
        "Max items to scan per app (default 1000). Results say if an app was not fully scanned."
    ),
    max_results: Opt(z.number().int().min(1).max(200)).describe("Max hits to return (default 50).")
});
