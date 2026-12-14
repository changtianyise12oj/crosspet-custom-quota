// Multi-provider quota adapters for CrossPet Custom Quota.
// Zero external dependencies; pure parser & fetcher helpers so every adapter is unit-testable.

const CURRENCY_SYMBOL = {
	CNY: "¥",
	RMB: "¥",
	USD: "$",
	EUR: "€",
	JPY: "¥",
};

export function normalizeBaseUrl(rawUrl) {
	let u = String(rawUrl || "").trim().replace(/\/+$/, "");
	u = u.replace(/\/v1$/i, "");
	return u;
}

export function formatCurrency(currency, amount) {
	const code = String(currency || "USD").toUpperCase();
	const sym = CURRENCY_SYMBOL[code] ?? `${code} `;
	return `${sym}${Number(amount).toFixed(2)}`;
}

export function round2(n) {
	return Math.round(Number(n) * 100) / 100;
}

export function getByPath(obj, dotPath) {
	if (!obj || !dotPath) return undefined;
	return String(dotPath)
		.split(".")
		.reduce((acc, key) => (acc && typeof acc === "object" ? acc[key] : undefined), obj);
}

export function computeLow({ balance, limit, lowThreshold }) {
	if (typeof lowThreshold === "number" && Number.isFinite(lowThreshold)) {
		return balance < lowThreshold;
	}
	if (balance < 0.05) return true;
	if (typeof limit === "number" && Number.isFinite(limit) && limit >= 1 && balance < 1) return true;
	return false;
}

export function normalizeMatchProviders(provider) {
	if (Array.isArray(provider.matchProviders)) {
		const cleaned = provider.matchProviders.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);
		if (cleaned.length > 0) return Array.from(new Set(cleaned));
	}
	const fallback = [];
	if (provider.id) fallback.push(String(provider.id).trim().toLowerCase());
	if (provider.name) fallback.push(String(provider.name).trim().toLowerCase());
	return Array.from(new Set(fallback.filter(Boolean)));
}

export function matchesProviderName(activeProvider, patterns) {
	const p = String(activeProvider || "").trim().toLowerCase();
	if (!p || !Array.isArray(patterns) || patterns.length === 0) return false;
	for (const raw of patterns) {
		const pat = String(raw || "").trim().toLowerCase();
		if (!pat) continue;
		if (p === pat) return true;
		if (pat.endsWith("*")) {
			const prefix = pat.slice(0, -1);
			if (prefix && p.startsWith(prefix)) return true;
		} else if (p.startsWith(`${pat}-`) || p.startsWith(`${pat}_`) || p.startsWith(`${pat}/`) || p.includes(pat)) {
			return true;
		}
	}
	return false;
}

export function buildQuotaEntry(provider, { balance, limit = null, used = null, currency }) {
	const cur = String(currency || provider.currency || "USD").toUpperCase();
	const bal = round2(balance);
	const lim = typeof limit === "number" && Number.isFinite(limit) ? round2(limit) : null;
	const usd = typeof used === "number" && Number.isFinite(used) ? Math.round(used * 10000) / 10000 : null;
	const label = String(provider.name || provider.id || "API").trim();
	const low = computeLow({ balance: bal, limit: lim, lowThreshold: provider.lowThreshold });
	return {
		id: String(provider.id || label.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")),
		name: label,
		text: `${label} ${formatCurrency(cur, bal)}`,
		balance: bal,
		limit: lim,
		used: usd,
		currency: cur,
		low,
		matchProviders: normalizeMatchProviders(provider),
		onlyWhenActiveDefault: provider.onlyWhenActive === true,
		ts: Math.floor(Date.now() / 1000),
	};
}

export function parseSub2Api(provider, body) {
	if (!body || body.isValid === false || typeof body.remaining !== "number") return null;
	const currency = body.unit || body.quota?.unit || provider.currency || "CNY";
	return buildQuotaEntry(provider, {
		balance: body.remaining,
		limit: typeof body.quota?.limit === "number" ? body.quota.limit : null,
		used: typeof body.quota?.used === "number" ? body.quota.used : null,
		currency,
	});
}

export function parseNewApiToken(provider, body) {
	const data = body?.data;
	if (!data || typeof data !== "object") return null;
	const perUnit = Number(provider.quotaPerUnit || 500000);
	if (!Number.isFinite(perUnit) || perUnit <= 0) return null;

	const useUserQuota = data.unlimited_quota === true && data.user_quota && typeof data.user_quota.total_available === "number";
	const rawAvail = useUserQuota ? data.user_quota.total_available : data.total_available;
	const rawUsed = useUserQuota ? data.user_quota.total_used : data.total_used;
	if (typeof rawAvail !== "number") return null;

	const balance = rawAvail / perUnit;
	const used = typeof rawUsed === "number" ? rawUsed / perUnit : null;
	const limit = used !== null ? balance + used : null;
	return buildQuotaEntry(provider, {
		balance,
		limit,
		used,
		currency: provider.currency || "USD",
	});
}

export function parseOpenAiBilling(provider, subBody, usageBody) {
	const limit = Number(subBody?.hard_limit_usd ?? subBody?.system_hard_limit_usd);
	const usageCents = Number(usageBody?.total_usage);
	if (!Number.isFinite(limit) || limit <= 0 || limit >= 99999999) return null;
	const used = Number.isFinite(usageCents) ? usageCents / 100 : 0;
	return buildQuotaEntry(provider, {
		balance: Math.max(0, limit - used),
		limit,
		used,
		currency: provider.currency || "USD",
	});
}

export function parseOpenRouter(provider, body) {
	const data = body?.data;
	if (!data || typeof data.total_credits !== "number") return null;
	const used = typeof data.total_usage === "number" ? data.total_usage : 0;
	return buildQuotaEntry(provider, {
		balance: Math.max(0, data.total_credits - used),
		limit: data.total_credits,
		used,
		currency: provider.currency || "USD",
	});
}

export function parseCustom(provider, body) {
	if (!body || typeof body !== "object") return null;
	const rawVal = getByPath(body, provider.valuePath || "remaining");
	const num = Number(rawVal);
	if (!Number.isFinite(num)) return null;
	const divisor = Number(provider.divisor || 1);
	const balance = Number.isFinite(divisor) && divisor > 0 ? num / divisor : num;
	const rawLimit = provider.limitPath ? Number(getByPath(body, provider.limitPath)) : NaN;
	const rawUsed = provider.usedPath ? Number(getByPath(body, provider.usedPath)) : NaN;
	return buildQuotaEntry(provider, {
		balance,
		limit: Number.isFinite(rawLimit) ? rawLimit / (divisor || 1) : null,
		used: Number.isFinite(rawUsed) ? rawUsed / (divisor || 1) : null,
		currency: provider.currency || "USD",
	});
}

export async function queryProviderQuota(provider, apiKey, requestJson) {
	const base = normalizeBaseUrl(provider.baseUrl);
	if (!base || !apiKey) return null;
	const type = String(provider.type || "auto").toLowerCase();
	const headers = {
		Authorization: `Bearer ${apiKey}`,
		Accept: "application/json",
		...(provider.headers && typeof provider.headers === "object" ? provider.headers : {}),
	};

	const trySub2Api = async () => {
		const res = await requestJson(`${base}/v1/usage`, headers);
		return res ? parseSub2Api(provider, res) : null;
	};

	const tryNewApi = async () => {
		const res = await requestJson(`${base}/api/usage/token/`, headers);
		return res ? parseNewApiToken(provider, res) : null;
	};

	const tryOpenAiBilling = async () => {
		const [sub, usage] = await Promise.all([
			requestJson(`${base}/v1/dashboard/billing/subscription`, headers),
			requestJson(`${base}/v1/dashboard/billing/usage`, headers),
		]);
		return sub ? parseOpenAiBilling(provider, sub, usage) : null;
	};

	const tryOpenRouter = async () => {
		const res = await requestJson(`${base}/api/v1/credits`, headers);
		return res ? parseOpenRouter(provider, res) : null;
	};

	const tryCustom = async () => {
		const ep = String(provider.endpoint || "/v1/usage");
		const url = /^https?:\/\//i.test(ep) ? ep : `${base}${ep.startsWith("/") ? ep : `/${ep}`}`;
		const res = await requestJson(url, headers);
		return res ? parseCustom(provider, res) : null;
	};

	if (type === "sub2api") return trySub2Api();
	if (type === "newapi" || type === "oneapi") return tryNewApi();
	if (type === "openai-billing") return tryOpenAiBilling();
	if (type === "openrouter") return tryOpenRouter();
	if (type === "custom") return tryCustom();

	// auto detection order
	for (const fn of [trySub2Api, tryNewApi, tryOpenRouter, tryOpenAiBilling]) {
		try {
			const hit = await fn();
			if (hit) return hit;
		} catch {
			// try next adapter
		}
	}
	return null;
}
