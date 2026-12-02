'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { BRAND, dist, fakeContext, ok, fail, waits, node: makeNode, credential } = require('./helpers');

const { splitEmails } = dist(`nodes/${BRAND.cls}/shared/input.js`);
const node = makeNode();
const run = (ctx) => node.execute.call(ctx);

const RESULT = {
	email: 'maya.chen@amazon.com', status: 'valid', sub_status: 'accepted', reason: 'accepted',
	disposable: false, role: false, free: false, catch_all: false,
};

test('splitEmails takes strings, separators and arrays', () => {
	assert.deepEqual(splitEmails('a@x.com, b@x.com;c@x.com\nd@x.com'), ['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com']);
	assert.deepEqual(splitEmails(['a@x.com', ['b@x.com'], '', null]), ['a@x.com', 'b@x.com']);
	assert.deepEqual(splitEmails(undefined), []);
	assert.deepEqual(splitEmails('not an email'), []);
});

test('Email > Verify posts each item and returns the result', async () => {
	const items = [{ json: { email: 'maya.chen@amazon.com' } }, { json: { email: 'j.ortiz@salesforce.com' } }];
	const ctx = fakeContext({
		items,
		params: (name, i) => ({ resource: 'email', operation: 'verify', email: items[i].json.email })[name],
		answer: (o) => ok({ ...RESULT, email: o.body.email }),
	});
	const [out] = await run(ctx);
	assert.equal(out.length, 2);
	assert.equal(ctx.calls[0].method, 'POST');
	assert.equal(ctx.calls[0].url, `${BRAND.app}/api/v1/verify`);
	assert.deepEqual(ctx.calls[1].body, { email: 'j.ortiz@salesforce.com' });
	assert.equal(out[1].json.email, 'j.ortiz@salesforce.com');
	assert.deepEqual(out[1].pairedItem, { item: 1 });
});

test('Email > Verify with an empty address fails before any call', async () => {
	const ctx = fakeContext({ params: { resource: 'email', operation: 'verify', email: '  ' }, answer: () => ok(RESULT) });
	await assert.rejects(run(ctx), /Email is empty/);
	assert.equal(ctx.calls.length, 0);
});

test('Email > Verify with Continue On Fail keeps going', async () => {
	const ctx = fakeContext({
		items: [{ json: {} }, { json: {} }],
		continueOnFail: true,
		params: (name, i) => ({ resource: 'email', operation: 'verify', email: i === 0 ? 'bad' : 'maya.chen@amazon.com' })[name],
		answer: (o) => (o.body.email === 'bad' ? fail(400, 'invalid_email', 'That is not a valid email address.') : ok(RESULT)),
	});
	const [out] = await run(ctx);
	assert.match(out[0].json.error, /not a valid email/);
	assert.equal(out[1].json.status, 'valid');
});

test('Email > Verify without Continue On Fail throws a readable error', async () => {
	const ctx = fakeContext({
		params: { resource: 'email', operation: 'verify', email: 'priya.n@hubspot.com' },
		answer: () => fail(401, 'unauthorized', 'x'),
	});
	await assert.rejects(run(ctx), /API key is missing, wrong or revoked/);
});

function listCtx({ items, extra = {}, statusSeq = ['running', 'done'], jobExtra = {} }) {
	let polls = 0;
	const results = items.flatMap((it) => [].concat(it.json.email)).flatMap((e) => String(e ?? '').split(',')).map((e) => e.trim()).filter(Boolean);
	return fakeContext({
		items,
		params: (name, i) => ({ resource: 'list', operation: 'verify', emails: items[i].json.email, name: 'Webinar signups', waitForResults: true, options: {}, ...extra })[name],
		answer: (o) => {
			if (o.method === 'POST') return { statusCode: 202, headers: {}, body: { id: 'job-1', status: 'queued', total: o.body.emails.length, skipped: 0 } };
			if (o.url.endsWith('/results')) {
				const unique = [...new Set(results.map((e) => e.toLowerCase()))];
				const page = o.qs.after === undefined ? 0 : 1;
				const rows = unique.slice(page * 2, page * 2 + 2).map((email, k) => ({ ...RESULT, email, status: k % 2 ? 'invalid' : 'valid' }));
				return ok({ results: rows, next_after: page === 0 && unique.length > 2 ? 1 : null });
			}
			return ok({ id: 'job-1', status: statusSeq[Math.min(polls++, statusSeq.length - 1)], ...jobExtra });
		},
	});
}

test('List > Verify combines items into one job, dedupes, polls and pages results', async () => {
	waits.length = 0;
	const items = [
		{ json: { email: 'maya.chen@amazon.com' } },
		{ json: { email: 'Maya.Chen@amazon.com' } },
		{ json: { email: 'j.ortiz@salesforce.com, priya.n@hubspot.com' } },
	];
	const ctx = listCtx({ items });
	const [out] = await run(ctx);
	const post = ctx.calls.find((c) => c.method === 'POST');
	assert.equal(post.url, `${BRAND.app}/api/v1/verify/bulk`);
	assert.deepEqual(post.body, { emails: ['maya.chen@amazon.com', 'j.ortiz@salesforce.com', 'priya.n@hubspot.com'], name: 'Webinar signups' });
	assert.equal(out.length, 3);
	assert.equal(out[0].json.job_id, 'job-1');
	assert.deepEqual(out[0].pairedItem, { item: 0 });
	assert.deepEqual(out[2].pairedItem, { item: 2 });
	assert.ok(waits.length >= 2, 'polled at least twice');
	assert.equal(waits[0], 10000);
});

test('List > Verify can return only chosen statuses', async () => {
	const items = [{ json: { email: ['a@amazon.com', 'b@amazon.com', 'c@amazon.com'] } }];
	const ctx = listCtx({ items, extra: { options: { statuses: ['valid'] } } });
	const [out] = await run(ctx);
	assert.ok(out.length > 0);
	assert.ok(out.every((o) => o.json.status === 'valid'));
});

test('List > Verify without waiting returns the job', async () => {
	const ctx = listCtx({ items: [{ json: { email: 'maya.chen@amazon.com' } }], extra: { waitForResults: false } });
	const [out] = await run(ctx);
	assert.equal(out.length, 1);
	assert.equal(out[0].json.id, 'job-1');
	assert.equal(ctx.calls.length, 1);
});

test('List > Verify stops with the job id when Max Wait is over', async () => {
	const realNow = Date.now;
	let t = 0;
	Date.now = () => (t += 61_000);
	try {
		const ctx = listCtx({ items: [{ json: { email: 'maya.chen@amazon.com' } }], extra: { options: { maxWaitMinutes: 1 } }, statusSeq: ['running'] });
		await assert.rejects(run(ctx), /not done yet \(job job-1\)/);
	} finally {
		Date.now = realNow;
	}
});

test('List > Verify stops at once when the list waits for a plan', async () => {
	const ctx = listCtx({
		items: [{ json: { email: 'maya.chen@amazon.com' } }],
		statusSeq: ['waiting'],
		jobExtra: { waiting_reason: 'Free checks used up. Choose a plan to finish this list.' },
	});
	await assert.rejects(run(ctx), (e) => /waiting for a plan \(job job-1\)/.test(e.message) && /Every plan is unlimited/.test(e.description));
});

test('List > Verify with no addresses fails before any call', async () => {
	const ctx = listCtx({ items: [{ json: { email: '' } }] });
	await assert.rejects(run(ctx), /No email addresses/);
	assert.equal(ctx.calls.length, 0);
});

test('List > Verify with Continue On Fail returns the error on every item', async () => {
	const items = [{ json: { email: 'maya.chen@amazon.com' } }, { json: { email: 'j.ortiz@salesforce.com' } }];
	const ctx = fakeContext({
		items,
		continueOnFail: true,
		params: (name, i) => ({ resource: 'list', operation: 'verify', emails: items[i].json.email, waitForResults: true, options: {} })[name],
		answer: () => fail(429, 'too_many_jobs', 'You already have 5 lists in progress.'),
	});
	const [out] = await run(ctx);
	assert.equal(out.length, 2);
	assert.match(out[1].json.error, /5 lists in progress/);
	assert.deepEqual(out[1].pairedItem, { item: 1 });
});

test('List > Get Job and Get Results with a limit', async () => {
	let ctx = fakeContext({ params: { resource: 'list', operation: 'getJob', jobId: 'job-9' }, answer: () => ok({ id: 'job-9', status: 'done' }) });
	let [out] = await run(ctx);
	assert.equal(ctx.calls[0].url, `${BRAND.app}/api/v1/jobs/job-9`);
	assert.equal(out[0].json.status, 'done');

	ctx = fakeContext({
		params: { resource: 'list', operation: 'getResults', jobId: 'job-9', returnAll: false, limit: 1, options: {} },
		answer: () => ok({ results: [RESULT, { ...RESULT, email: 'x@amazon.com' }], next_after: null }),
	});
	[out] = await run(ctx);
	assert.equal(out.length, 1);
	assert.equal(ctx.calls[0].url, `${BRAND.app}/api/v1/jobs/job-9/results`);
});

test('Account > Get reads the account', async () => {
	const ctx = fakeContext({ params: { resource: 'account', operation: 'get' }, answer: () => ok({ plan: 'pro', limits: { per_minute: 25 } }) });
	const [out] = await run(ctx);
	assert.equal(ctx.calls[0].url, `${BRAND.app}/api/v1/account`);
	assert.equal(out[0].json.plan, 'pro');
});

test('the node is usable as an AI tool and the credential tests /api/v1/account', () => {
	assert.equal(node.description.usableAsTool, true);
	assert.equal(node.description.name, BRAND.node);
	assert.equal(node.description.credentials[0].name, BRAND.credential);
	const cred = credential();
	assert.equal(cred.name, BRAND.credential);
	assert.equal(cred.test.request.baseURL, BRAND.app);
	assert.equal(cred.test.request.url, '/api/v1/account');
	assert.equal(cred.authenticate.properties.headers.Authorization, '=Bearer {{$credentials.apiKey}}');
	assert.equal(cred.properties[0].placeholder, `${BRAND.keyPrefix}...`);
});
