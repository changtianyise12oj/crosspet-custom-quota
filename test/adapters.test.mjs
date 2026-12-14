import assert from "node:assert/strict";
import test from "node:test";
import {
	matchesProviderName,
	normalizeBaseUrl,
	parseCustom,
	parseNewApiToken,
	parseOpenAiBilling,
	parseOpenRouter,
	parseSub2Api,
	queryProviderQuota,
} from "../daemon/adapters.mjs";

test("normalizeBaseUrl strips trailing slash and /v1", () => {
	assert.equal(normalizeBaseUrl("https://api.example.com/v1/"), "https://api.example.com");
	assert.equal(normalizeBaseUrl("https://api.example.com/"), "https://api.example.com");
	assert.equal(normalizeBaseUrl("https://api.example.com/v1"), "https://api.example.com");
});

test("parseSub2Api parses remaining CNY balance", () => {
	const res = parseSub2Api(
		{ id: "sub2", name: "Sub2API", currency: "CNY", lowThreshold: 1 },
		{ isValid: true, remaining: 10.261, unit: "CNY", quota: { limit: 10.3, used: 0.039 } },
	);
	assert.equal(res.text, "Sub2API ¥10.26");
	assert.equal(res.balance, 10.26);
	assert.equal(res.low, false);
});

test("parseNewApiToken handles unlimited_quota user_quota fallback", () => {
	const res = parseNewApiToken(
		{ id: "newapi", name: "NewAPI", currency: "CNY", quotaPerUnit: 500000 },
		{
			code: true,
			data: {
				unlimited_quota: true,
				total_available: -2149,
				user_quota: { total_available: 147851, total_used: 2149 },
			},
		},
	);
	assert.equal(res.text, "NewAPI ¥0.30");
	assert.equal(res.balance, 0.3);
	assert.equal(res.low, false);
});

test("parseOpenAiBilling computes remaining USD and skips sentinel limits", () => {
	const ok = parseOpenAiBilling(
		{ id: "oai", name: "MyAPI", currency: "USD" },
		{ hard_limit_usd: 20 },
		{ total_usage: 525 },
	);
	assert.equal(ok.text, "MyAPI $14.75");
	assert.equal(ok.balance, 14.75);

	const sentinel = parseOpenAiBilling(
		{ id: "oai", name: "MyAPI", currency: "USD" },
		{ hard_limit_usd: 100000000 },
		{ total_usage: 42 },
	);
	assert.equal(sentinel, null);
});

test("parseOpenRouter computes credits minus usage", () => {
	const res = parseOpenRouter(
		{ id: "or", name: "OpenRouter", currency: "USD", lowThreshold: 2 },
		{ data: { total_credits: 10, total_usage: 8.5 } },
	);
	assert.equal(res.text, "OpenRouter $1.50");
	assert.equal(res.low, true);
});

test("parseCustom resolves dot path and divisor", () => {
	const res = parseCustom(
		{ id: "custom", name: "CustomAPI", valuePath: "wallet.remain_cents", divisor: 100, currency: "CNY" },
		{ wallet: { remain_cents: 1234 } },
	);
	assert.equal(res.text, "CustomAPI ¥12.34");
	assert.equal(res.balance, 12.34);
});

test("queryProviderQuota auto falls back across adapters", async () => {
	const calls = [];
	const mockFetch = async (url) => {
		calls.push(url);
		if (url.endsWith("/api/v1/credits")) {
			return { data: { total_credits: 25, total_usage: 5 } };
		}
		return null;
	};
	const res = await queryProviderQuota(
		{ id: "auto-or", name: "OR", baseUrl: "https://openrouter.ai/v1", type: "auto" },
		"sk-test-dummy",
		mockFetch,
	);
	assert.equal(res.text, "OR $20.00");
	assert.ok(calls.some((u) => u.endsWith("/v1/usage")));
	assert.ok(calls.some((u) => u.endsWith("/api/v1/credits")));
});

test("matchesProviderName matches exact, prefixed and wildcard provider ids", () => {
	assert.equal(matchesProviderName("pixel", ["pixel"]), true);
	assert.equal(matchesProviderName("pixel-openai", ["pixel"]), true);
	assert.equal(matchesProviderName("pixel-anthropic", ["pixel-*"]), true);
	assert.equal(matchesProviderName("deepseek-official", ["pixel", "openrouter"]), false);
	assert.equal(matchesProviderName("", ["pixel"]), false);
});
