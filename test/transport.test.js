'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { BRAND, dist, fakeContext, ok, fail, waits } = require('./helpers');

const { describeError, retryDelayMs, apiRequest, readResults, waitForJob, BASE_URL } = dist(
	`nodes/${BRAND.cls}/shared/transport.js`,
);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('the base URL is the app host of the brand', () => {
	assert.equal(BASE_URL, BRAND.app);
});

test('401 says where to create a key', () => {
	const d = describeError(401, { error: { code: 'unauthorized', message: 'x' } });
	assert.match(d.message, /API key/);
	assert.match(d.description, new RegExp(esc(`${BRAND.appHost}/api-keys`)));
});

test('402 points to billing and stays unlimited-first', () => {
	const d = describeError(402, { error: { code: 'payment_required', message: 'Choose a plan to keep going.' } });
	assert.equal(d.message, 'Choose a plan to keep going.');
	assert.match(d.description, /Every plan is unlimited/);
	assert.match(d.description, new RegExp(esc(`${BRAND.appHost}/billing`)));
});

test('rate limit, open lists, busy and not found read differently', () => {
	assert.match(describeError(429, { error: { code: 'rate_limited', message: 'x' } }).message, /speed of your plan/);
	assert.equal(describeError(429, { error: { code: 'too_many_jobs', message: 'You already have 5 lists in progress.' } }).code, 'too_many_jobs');
	assert.match(describeError(503, { error: { code: 'busy', message: '' } }).message, /busy/);
	assert.match(describeError(404, { error: { code: 'not_found', message: 'No job with this id.' } }).message, /No job/);
	assert.match(describeError(413, { error: { code: 'too_many', message: '' } }).description, new RegExp(esc(BRAND.maxRowsFmt)));
	assert.match(describeError(500, 'oops').message, /oops/);
	assert.match(describeError(500, '').message, /HTTP 500/);
});

test('retry waits follow Retry-After, capped, then backoff', () => {
	assert.equal(retryDelayMs({ 'retry-after': '3' }, 0), 3000);
	assert.equal(retryDelayMs({ 'Retry-After': '999' }, 0), 60000);
	assert.equal(retryDelayMs({}, 0), 1000);
	assert.equal(retryDelayMs({}, 3), 8000);
	assert.equal(retryDelayMs({ 'retry-after': ['4'] }, 0), 4000);
});

test('a 429 is retried after Retry-After, then succeeds', async () => {
	waits.length = 0;
	const ctx = fakeContext({
		params: {},
		answer: (_, n) => (n === 1 ? fail(429, 'rate_limited', 'slow down', { 'retry-after': '2' }) : ok({ ok: true })),
	});
	const body = await apiRequest.call(ctx, 'GET', '/api/v1/account');
	assert.equal(body.ok, true);
	assert.equal(ctx.calls.length, 2);
	assert.deepEqual(waits, [2000]);
	assert.equal(ctx.calls[0].credential, BRAND.credential);
	assert.equal(ctx.calls[0].url, `${BRAND.app}/api/v1/account`);
	assert.equal(ctx.calls[0].returnFullResponse, true);
	assert.equal(ctx.calls[0].ignoreHttpStatusErrors, true);
});

test('503 busy is retried; too_many_jobs is not', async () => {
	let ctx = fakeContext({ params: {}, answer: (_, n) => (n < 3 ? fail(503, 'busy', 'busy', { 'retry-after': '1' }) : ok({ ok: 1 })) });
	assert.deepEqual(await apiRequest.call(ctx, 'GET', '/api/v1/account'), { ok: 1 });
	assert.equal(ctx.calls.length, 3);
	ctx = fakeContext({ params: {}, answer: () => fail(429, 'too_many_jobs', 'You already have 5 lists in progress.') });
	await assert.rejects(apiRequest.call(ctx, 'POST', '/api/v1/jobs', { body: {} }), /5 lists in progress/);
	assert.equal(ctx.calls.length, 1);
});

test('502 and 504 are retried with backoff when there is no Retry-After', async () => {
	waits.length = 0;
	const ctx = fakeContext({ params: {}, answer: (_, n) => (n === 1 ? { statusCode: 502, body: 'Bad gateway', headers: {} } : n === 2 ? { statusCode: 504, body: '', headers: {} } : ok({})) });
	await apiRequest.call(ctx, 'GET', '/api/v1/account');
	assert.deepEqual(waits, [1000, 2000]);
});

test('retries stop after maxRetries', async () => {
	const ctx = fakeContext({ params: {}, answer: () => fail(503, 'busy', 'busy') });
	await assert.rejects(apiRequest.call(ctx, 'GET', '/api/v1/account', { maxRetries: 2 }), /busy/);
	assert.equal(ctx.calls.length, 3);
});

test('a 400 is not retried and keeps the API message', async () => {
	const ctx = fakeContext({ params: {}, answer: () => fail(400, 'invalid_request', 'Enter the company domain, like amazon.com.') });
	await assert.rejects(apiRequest.call(ctx, 'POST', '/api/v1/jobs', { body: {} }), /like amazon\.com/);
	assert.equal(ctx.calls.length, 1);
});

test('readResults follows next_after and stops at max', async () => {
	const pages = { '-': { results: [{ id: 'a' }, { id: 'b' }], next_after: 1 }, 1: { results: [{ id: 'c' }], next_after: null } };
	const ctx = fakeContext({ params: {}, answer: (o) => ok(pages[o.qs.after ?? '-']) });
	assert.deepEqual((await readResults.call(ctx, 'job1')).map((r) => r.id), ['a', 'b', 'c']);
	assert.equal(ctx.calls[0].qs.format, 'json');
	assert.equal(ctx.calls[0].url, `${BRAND.app}/api/v1/jobs/job1/results`);
	assert.equal(ctx.calls[1].qs.after, 1);
	const ctx2 = fakeContext({ params: {}, answer: (o) => ok(pages[o.qs.after ?? '-']) });
	assert.equal((await readResults.call(ctx2, 'job1', 1)).length, 1);
	assert.equal(ctx2.calls.length, 1);
});

const errs = {
	notDone: (id) => new Error(`not done ${id}`),
	failed: (id) => new Error(`failed ${id}`),
	waiting: (id, reason) => new Error(`waiting ${id} ${reason}`),
};

test('waitForJob polls until done', async () => {
	waits.length = 0;
	let n = 0;
	const ctx = fakeContext({ params: {}, answer: () => ok({ id: 'j', status: ++n < 2 ? 'running' : 'done' }) });
	const job = await waitForJob.call(ctx, { id: 'j', status: 'queued' }, { maxWaitMs: 600000, pollMs: 7000 }, errs);
	assert.equal(job.status, 'done');
	assert.deepEqual(waits, [7000, 7000]);
});

test('waitForJob stops on failed and on waiting with a reason', async () => {
	let ctx = fakeContext({ params: {}, answer: () => ok({ id: 'j', status: 'failed' }) });
	await assert.rejects(waitForJob.call(ctx, { id: 'j', status: 'running' }, { maxWaitMs: 600000, pollMs: 5000 }, errs), /failed j/);
	ctx = fakeContext({ params: {}, answer: () => ok({ id: 'j', status: 'waiting', waiting_reason: 'Choose a plan to finish this list.' }) });
	await assert.rejects(waitForJob.call(ctx, { id: 'j', status: 'running' }, { maxWaitMs: 600000, pollMs: 5000 }, errs), /waiting j Choose a plan/);
	// waiting without a reason keeps polling
	let k = 0;
	ctx = fakeContext({ params: {}, answer: () => ok({ id: 'j', status: ++k < 3 ? 'waiting' : 'done' }) });
	assert.equal((await waitForJob.call(ctx, { id: 'j', status: 'waiting' }, { maxWaitMs: 600000, pollMs: 5000 }, errs)).status, 'done');
});
