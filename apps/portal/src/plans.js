// The plan table and the quota maths. This is the only module that knows what
// each plan includes.

/**
 * @typedef {'basic' | 'pro' | 'business'} PlanId
 * @typedef {object} Plan
 * @property {PlanId} id
 * @property {'count' | 'time'} kind  count = changes per month, time = minutes of work per month
 * @property {number} quota           changes (count) or minutes (time) per calendar month
 * @property {number | null} responseHours  reply within this many hours; null = same day
 */

/** @type {Readonly<Record<PlanId, Readonly<Plan>>>} */
export const PLANS = Object.freeze({
	basic: Object.freeze({ id: 'basic', kind: 'count', quota: 3, responseHours: 48 }),
	pro: Object.freeze({ id: 'pro', kind: 'count', quota: 10, responseHours: 24 }),
	business: Object.freeze({ id: 'business', kind: 'time', quota: 4 * 60, responseHours: null }),
});

export const PLAN_IDS = /** @type {PlanId[]} */ (Object.keys(PLANS));

/**
 * @param {string} id
 * @returns {Readonly<Plan>}
 */
export function getPlan(id) {
	const plan = PLANS[/** @type {PlanId} */ (id)];
	if (!plan) throw new Error(`Unknown plan: ${id}`);
	return plan;
}

/**
 * @typedef {object} Usage
 * @property {Readonly<Plan>} plan
 * @property {number} used        changes or minutes used in the period
 * @property {number} quota       changes or minutes included
 * @property {number} remaining   never negative
 * @property {boolean} over       true when used exceeds the quota
 * @property {number} doneRequests       requests marked done in the period
 * @property {number} assistantChanges   applied assistant changes not linked to a request
 * @property {number} minutes            minutes spent on requests done in the period
 */

/**
 * Pure quota maths.
 *
 * Count plans: used = requests done in the period + applied assistant changes
 * in the period that are not linked to a request (a linked change is already
 * paid for by its request). Time plans: used = minutes spent on requests done
 * in the period.
 *
 * @param {string} planId
 * @param {{ doneRequests: number, assistantChanges: number, minutes: number }} counts
 * @returns {Usage}
 */
export function computeUsage(planId, counts) {
	const plan = getPlan(planId);
	const used = plan.kind === 'count' ? counts.doneRequests + counts.assistantChanges : counts.minutes;
	return {
		plan,
		used,
		quota: plan.quota,
		remaining: Math.max(0, plan.quota - used),
		over: used > plan.quota,
		doneRequests: counts.doneRequests,
		assistantChanges: counts.assistantChanges,
		minutes: counts.minutes,
	};
}

/**
 * Usage of a site in the half-open period [start, end).
 * @param {import('./db.js').Db} db
 * @param {{ id: number, plan: string }} site
 * @param {{ start: number, end: number }} period
 * @returns {Usage}
 */
export function siteUsage(db, site, period) {
	const requests = db.get(
		`SELECT COUNT(*) AS done, COALESCE(SUM(minutes_spent), 0) AS minutes
		   FROM requests
		  WHERE site_id = ? AND status = 'done' AND done_at >= ? AND done_at < ?`,
		site.id,
		period.start,
		period.end,
	);
	const changes = db.get(
		`SELECT COUNT(*) AS n
		   FROM changes
		  WHERE site_id = ? AND channel = 'assistant' AND status = 'applied'
		    AND request_id IS NULL AND at >= ? AND at < ?`,
		site.id,
		period.start,
		period.end,
	);
	return computeUsage(site.plan, {
		doneRequests: Number(requests.done),
		assistantChanges: Number(changes.n),
		minutes: Number(requests.minutes),
	});
}
