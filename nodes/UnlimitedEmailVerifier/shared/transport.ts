import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';

export const BASE_URL = 'https://app.unlimitedemailverifier.com';
export const API_KEYS_URL = 'https://app.unlimitedemailverifier.com/api-keys';
export const BILLING_URL = 'https://app.unlimitedemailverifier.com/billing';
export const CREDENTIAL = 'unlimitedEmailVerifierApi';

export interface ApiRequestOptions {
	qs?: IDataObject;
	body?: IDataObject;
	/** Most retries on a busy answer (429 rate_limited, 502, 503, 504). */
	maxRetries?: number;
}

interface FullResponse {
	statusCode: number;
	headers: Record<string, string | string[] | undefined>;
	body: unknown;
}

/** Waits go through this object so the unit tests can skip them. */
export const timing = { sleep };

const RETRY_STATUS = new Set([502, 503, 504]);
const MAX_WAIT_MS = 60_000;

function header(headers: FullResponse['headers'], name: string): string | undefined {
	const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
	const value = key === undefined ? undefined : headers[key];
	return Array.isArray(value) ? value[0] : value;
}

/** How long to wait before the next try: Retry-After in seconds, else 1, 2, 4, 8 and 16 seconds. */
export function retryDelayMs(headers: FullResponse['headers'], attempt: number): number {
	const retryAfter = Number(header(headers, 'retry-after'));
	if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, MAX_WAIT_MS);
	return Math.min(1000 * 2 ** attempt, MAX_WAIT_MS);
}

function errorObject(body: unknown): IDataObject {
	if (body && typeof body === 'object' && !Buffer.isBuffer(body)) {
		const err = (body as IDataObject).error;
		if (err && typeof err === 'object') return err as IDataObject;
		if (typeof err === 'string') return { message: err };
	}
	if (typeof body === 'string' && body.trim()) {
		try {
			return errorObject(JSON.parse(body));
		} catch {
			return { message: body.slice(0, 300) };
		}
	}
	return {};
}

/** Plain-English message and fix for an error answer of the API. Exported for the unit tests. */
export function describeError(
	statusCode: number,
	body: unknown,
): { code: string; message: string; description: string } {
	const err = errorObject(body);
	const code = String(err.code ?? '');
	const apiMessage = String(err.message ?? '').trim();

	if (statusCode === 401) {
		return {
			code: code || 'unauthorized',
			message: 'The Unlimited Email Verifier API key is missing, wrong or revoked',
			description: `Create a key in Unlimited Email Verifier under API keys (${API_KEYS_URL}) and paste it into the Unlimited Email Verifier credential.`,
		};
	}
	if (statusCode === 402) {
		return {
			code: code || 'payment_required',
			message: apiMessage || 'This account has no active plan',
			description: `Every plan is unlimited and plans differ only in speed. Choose one at ${BILLING_URL}.`,
		};
	}
	if (statusCode === 429 && code === 'too_many_jobs') {
		return {
			code,
			message: apiMessage || 'Too many lists are in progress',
			description:
				'Wait for a list to finish (List > Get Job shows its status), then send the next one.',
		};
	}
	if (statusCode === 429) {
		return {
			code: code || 'rate_limited',
			message: 'The speed of your plan was reached for this minute',
			description:
				'The node already waited and tried again. Send a whole list with List > Verify instead of one item at a time, or move to a faster plan. Every plan is unlimited.',
		};
	}
	if (statusCode === 503) {
		return {
			code: code || 'busy',
			message: apiMessage || 'Unlimited Email Verifier is busy right now',
			description: 'The node already waited and tried again. Run the workflow again later.',
		};
	}
	if (statusCode === 404) {
		return {
			code: code || 'not_found',
			message: apiMessage || 'Not found in your Unlimited Email Verifier account',
			description: 'Only lists of your own account can be read. Check the job ID.',
		};
	}
	if (statusCode === 413) {
		return {
			code: code || 'too_large',
			message: apiMessage || 'The list is too large for one job',
			description: 'Split the list into parts of up to 200,000 addresses.',
		};
	}
	return {
		code: code || `http_${statusCode}`,
		message: apiMessage || `Unlimited Email Verifier answered with HTTP ${statusCode}`,
		description: '',
	};
}

/** One call to the API with the node's credential, retries on busy answers and readable errors. */
export async function apiRequest(
	this: IExecuteFunctions,
	method: IHttpRequestMethods,
	path: string,
	options: ApiRequestOptions = {},
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
	const request: IHttpRequestOptions = {
		method,
		url: `${BASE_URL}${path}`,
		headers: { Accept: 'application/json' },
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		json: true,
		timeout: 120_000,
	};
	if (options.qs && Object.keys(options.qs).length) request.qs = options.qs;
	if (options.body !== undefined) request.body = options.body;

	const maxRetries = options.maxRetries ?? 5;
	for (let attempt = 0; ; attempt++) {
		const response = (await this.helpers.httpRequestWithAuthentication.call(
			this,
			CREDENTIAL,
			request,
		)) as FullResponse;
		const status = response.statusCode;
		if (status >= 200 && status < 300) return response.body ?? {};
		const code = String(errorObject(response.body).code ?? '');
		const busy = (status === 429 && code !== 'too_many_jobs') || RETRY_STATUS.has(status);
		if (busy && attempt < maxRetries) {
			await timing.sleep(retryDelayMs(response.headers ?? {}, attempt));
			continue;
		}
		const described = describeError(status, response.body);
		const errorBody =
			response.body && typeof response.body === 'object' && !Buffer.isBuffer(response.body)
				? (response.body as JsonObject)
				: ({ message: described.message } as JsonObject);
		throw new NodeApiError(this.getNode(), errorBody, {
			message: described.message,
			description: described.description,
			httpCode: String(status),
		});
	}
}

/** Reads every result page of a job (pages of 1,000, following next_after). Stops at max rows when given. */
export async function readResults(
	this: IExecuteFunctions,
	jobId: string,
	max?: number,
): Promise<IDataObject[]> {
	const out: IDataObject[] = [];
	let after: number | undefined;
	for (let page = 0; page < 1000; page++) {
		const qs: IDataObject = { format: 'json' };
		if (after !== undefined) qs.after = after;
		const answer = (await apiRequest.call(
			this,
			'GET',
			`/api/v1/jobs/${encodeURIComponent(jobId)}/results`,
			{ qs },
		)) as IDataObject;
		const rows = (answer.results as IDataObject[] | undefined) ?? [];
		out.push(...rows);
		if (max !== undefined && out.length >= max) return out.slice(0, max);
		const next = answer.next_after as number | null | undefined;
		if (!rows.length || next === null || next === undefined || next === after) break;
		after = next;
	}
	return out;
}

export interface WaitOptions {
	maxWaitMs: number;
	pollMs: number;
}

/**
 * Polls a job until it is done. Stops with a readable error when it failed, when it waits for a plan (free use is
 * over), or when Max Wait is over; the job ID is in every message so the list can be read later.
 */
export async function waitForJob(
	this: IExecuteFunctions,
	first: IDataObject,
	{ maxWaitMs, pollMs }: WaitOptions,
	errors: { notDone: (jobId: string) => Error; failed: (jobId: string) => Error; waiting: (jobId: string, reason: string) => Error },
): Promise<IDataObject> {
	let job = first;
	const started = Date.now();
	const jobId = String(job.id);
	while (job.status !== 'done') {
		if (job.status === 'failed') throw errors.failed(jobId);
		if (job.status === 'waiting' && job.waiting_reason) throw errors.waiting(jobId, String(job.waiting_reason));
		if (Date.now() - started >= maxWaitMs) throw errors.notDone(jobId);
		await timing.sleep(pollMs);
		job = (await apiRequest.call(this, 'GET', `/api/v1/jobs/${encodeURIComponent(jobId)}`)) as IDataObject;
	}
	return job;
}
