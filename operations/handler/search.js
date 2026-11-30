import { excerpt, stripHtml } from "../../common/slim.js";
import { SEARCHABLE_APPS } from "../search.js";

const PAGE = 200;

// Freedcamp has no search endpoint, so search pages through each app's list
// endpoint (bounded) and matches title + description locally.
export class SearchMethods {
    async searchItems({ project_id, query, apps = SEARCHABLE_APPS, max_scan = 1000, max_results = 50 }) {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        const matches = (item) => {
            const hay = `${item.title ?? ""} ${stripHtml(item.description)}`.toLowerCase();
            return words.every((w) => hay.includes(w));
        };

        const hits = [];
        const scanned = {};
        for (const app of apps) {
            const { count, complete } = await this._scanApp(app, project_id, max_scan, (item) => {
                if (hits.length < max_results && matches(item)) {
                    hits.push({
                        app,
                        id: item.id,
                        title: item.title,
                        excerpt: excerpt(item.description, 200),
                        created_ts: item.created_ts,
                        url: item.url
                    });
                }
            });
            scanned[app] = { items: count, complete };
            if (hits.length >= max_results) break;
        }
        return { query, project_id, hits, hit_limit_reached: hits.length >= max_results, scanned };
    }

    async _scanApp(app, project_id, max_scan, visit) {
        let offset = 0;
        while (offset < max_scan) {
            const res = await this.request("GET", `/${app}`, {
                params: { project_id, limit: PAGE, offset }
            });
            const items = res?.data?.[app] ?? [];
            items.forEach(visit);
            offset += items.length;
            // Some list endpoints (discussions, wikis) return no meta: a short
            // page means the end.
            const hasMore = res?.data?.meta ? res.data.meta.has_more === true : items.length === PAGE;
            if (!hasMore || items.length === 0) return { count: offset, complete: true };
        }
        return { count: offset, complete: false };
    }
}
