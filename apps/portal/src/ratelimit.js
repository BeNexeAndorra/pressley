// In-memory fixed-window rate limiter. State lives in this process: run one
// portal process, or put a shared limiter in the reverse proxy as well.

export class RateLimiter {
	/** @param {{ maxKeys?: number }} [options] */
	constructor({ maxKeys = 50_000 } = {}) {
		/** @type {Map<string, { count: number, resetAt: number }>} */
		this.buckets = new Map();
		this.maxKeys = maxKeys;
	}

	/**
	 * Count one hit against `key`.
	 * @param {string} key
	 * @param {{ limit: number, windowMs: number }} rule
	 * @param {number} now
	 * @returns {{ ok: boolean, retryAfter: number }} retryAfter in seconds
	 */
	hit(key, rule, now) {
		let bucket = this.buckets.get(key);
		if (!bucket || bucket.resetAt <= now) {
			if (this.buckets.size >= this.maxKeys) this.prune(now);
			bucket = { count: 0, resetAt: now + rule.windowMs };
			this.buckets.set(key, bucket);
		}
		bucket.count += 1;
		return { ok: bucket.count <= rule.limit, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
	}

	/** @param {number} now */
	prune(now) {
		for (const [key, bucket] of this.buckets) {
			if (bucket.resetAt <= now) this.buckets.delete(key);
		}
		// Still full of live buckets: drop the oldest half rather than grow without bound.
		if (this.buckets.size >= this.maxKeys) {
			let drop = Math.ceil(this.buckets.size / 2);
			for (const key of this.buckets.keys()) {
				if (drop <= 0) break;
				this.buckets.delete(key);
				drop -= 1;
			}
		}
	}
}

/** Default rules; tests may override them through createApp({ limits }). */
export const DEFAULT_LIMITS = Object.freeze({
	loginPerIp: { limit: 10, windowMs: 15 * 60_000 },
	loginPerEmail: { limit: 3, windowMs: 15 * 60_000 },
	verifyPerIp: { limit: 30, windowMs: 15 * 60_000 },
	requestsPerUser: { limit: 30, windowMs: 60 * 60_000 },
	apiPerIp: { limit: 120, windowMs: 60_000 },
	licensePerIp: { limit: 30, windowMs: 60_000 },
	ordersPerIp: { limit: 5, windowMs: 60 * 60_000 },
	ordersPerEmail: { limit: 3, windowMs: 24 * 60 * 60_000 },
});
