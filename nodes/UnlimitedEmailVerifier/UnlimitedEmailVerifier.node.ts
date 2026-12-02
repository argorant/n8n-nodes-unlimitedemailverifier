import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { apiRequest, BILLING_URL, readResults, waitForJob } from './shared/transport';
import { splitEmails } from './shared/input';

export const MAX_JOB_ROWS = 200_000;

const STATUS_OPTIONS = [
	{ name: 'Valid', value: 'valid', description: 'The mailbox exists and accepts mail' },
	{ name: 'Risky', value: 'risky', description: 'Catch-all domains, role addresses and answers that are not certain' },
	{ name: 'Invalid', value: 'invalid', description: 'The address cannot receive mail' },
	{ name: 'Unknown', value: 'unknown', description: 'No clear answer from the mail server right now' },
];

const show = (resource: string, operation: string[]) => ({
	displayOptions: { show: { resource: [resource], operation } },
});

const emailProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['email'] } },
		options: [
			{
				name: 'Verify',
				value: 'verify',
				action: 'Verify an email address',
				description:
					'Check one address and get status (valid, invalid, risky, unknown), a one-word reason and flags. Runs once per input item. Every plan is unlimited.',
			},
		],
		default: 'verify',
	},
	{
		displayName: 'Email',
		name: 'email',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. maya.chen@amazon.com',
		description: 'The address to check',
		...show('email', ['verify']),
	},
];

const listProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['list'] } },
		options: [
			{
				name: 'Get Job',
				value: 'getJob',
				action: 'Get the status of a list',
				description: 'Read the status and counts of a list you sent before',
			},
			{
				name: 'Get Results',
				value: 'getResults',
				action: 'Get the results of a list',
				description: 'Read the result rows of a list, one item per address',
			},
			{
				name: 'Verify',
				value: 'verify',
				action: 'Verify a list of email addresses',
				description:
					'Send the addresses of all input items as one list (up to 200,000), wait for the results and return one item per address. Every plan is unlimited.',
			},
		],
		default: 'verify',
	},
	{
		displayName: 'Emails',
		name: 'emails',
		type: 'string',
		required: true,
		default: '={{ $json.email }}',
		placeholder: 'e.g. {{ $json.email }}',
		description:
			'The address of each input item, or several addresses separated by commas or new lines. All input items are combined into one list; duplicates are checked once.',
		...show('list', ['verify']),
	},
	{
		displayName: 'List Name',
		name: 'name',
		type: 'string',
		default: '',
		placeholder: 'e.g. Webinar signups November',
		description: 'A name to find the list again in the Unlimited Email Verifier app',
		...show('list', ['verify']),
	},
	{
		displayName: 'Wait for Results',
		name: 'waitForResults',
		type: 'boolean',
		default: true,
		description:
			'Whether to wait until the list is done and return one item per address. Off returns the job at once; read it later with Get Job and Get Results.',
		...show('list', ['verify']),
	},
	{
		displayName: 'Job ID',
		name: 'jobId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 3f6c2a1e-8b4d-4e2a-9c51-7d0e5b6a9f12',
		description: 'The ID returned by List > Verify',
		...show('list', ['getJob', 'getResults']),
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: true,
		description: 'Whether to return all results or only up to a given limit',
		...show('list', ['getResults']),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: ['list'], operation: ['getResults'], returnAll: [false] } },
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add option',
		default: {},
		...show('list', ['verify', 'getResults']),
		options: [
			{
				displayName: 'Only Statuses',
				name: 'statuses',
				type: 'multiOptions',
				options: STATUS_OPTIONS,
				default: [],
				description: 'Return only addresses with these statuses. Empty returns every address.',
			},
			{
				displayName: 'Max Wait (Minutes)',
				name: 'maxWaitMinutes',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 240 },
				default: 30,
				description:
					'How long List > Verify waits for the list to finish. If it is not done by then, the node stops with the job ID so you can read it later.',
			},
			{
				displayName: 'Check Every (Seconds)',
				name: 'pollSeconds',
				type: 'number',
				typeOptions: { minValue: 5, maxValue: 300 },
				default: 10,
				description: 'How often List > Verify asks whether the list is done',
			},
		],
	},
];

const accountProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['account'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get the account',
				description: 'Your plan and its speed per minute',
			},
		],
		default: 'get',
	},
];

export function filterStatuses(rows: IDataObject[], statuses: string[] | undefined): IDataObject[] {
	if (!statuses || !statuses.length) return rows;
	const keep = new Set(statuses);
	return rows.filter((r) => keep.has(String(r.status)));
}

export class UnlimitedEmailVerifier implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Unlimited Email Verifier',
		name: 'unlimitedEmailVerifier',
		icon: { light: 'file:../../icons/unlimitedemailverifier.svg', dark: 'file:../../icons/unlimitedemailverifier.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Verify one email or a whole list with Unlimited Email Verifier. Every plan is unlimited; plans differ only in speed.',
		defaults: {
			name: 'Unlimited Email Verifier',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'unlimitedEmailVerifierApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Account', value: 'account', description: 'Plan and speed' },
					{ name: 'Email', value: 'email', description: 'Verify one address' },
					{ name: 'List', value: 'list', description: 'Verify many addresses as one job' },
				],
				default: 'email',
			},
			...accountProperties,
			...emailProperties,
			...listProperties,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;

		if (resource === 'list' && operation === 'verify') {
			try {
				return [await verifyList.call(this, items)];
			} catch (caught) {
				const error = asNodeError(this, caught);
				if (this.continueOnFail()) {
					return [items.map((_, item) => ({ json: { error: error.message }, pairedItem: { item } }))];
				}
				throw error;
			}
		}

		const out: INodeExecutionData[] = [];
		for (let i = 0; i < items.length; i++) {
			try {
				const rows = await runItem.call(this, resource, operation, i);
				for (const json of rows) out.push({ json, pairedItem: { item: i } });
			} catch (caught) {
				const error = asNodeError(this, caught, i);
				if (this.continueOnFail()) {
					out.push({ json: { error: error.message }, pairedItem: { item: i } });
					continue;
				}
				throw error;
			}
		}
		return [out];
	}
}

async function runItem(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): Promise<IDataObject[]> {
	if (resource === 'email' && operation === 'verify') {
		const email = String(this.getNodeParameter('email', i) ?? '').trim();
		if (!email) throw new NodeOperationError(this.getNode(), 'Email is empty', { itemIndex: i });
		return [await apiRequest.call(this, 'POST', '/api/v1/verify', { body: { email } })];
	}
	if (resource === 'list' && operation === 'getJob') {
		const jobId = String(this.getNodeParameter('jobId', i)).trim();
		return [await apiRequest.call(this, 'GET', `/api/v1/jobs/${encodeURIComponent(jobId)}`)];
	}
	if (resource === 'list' && operation === 'getResults') {
		const jobId = String(this.getNodeParameter('jobId', i)).trim();
		const returnAll = this.getNodeParameter('returnAll', i) as boolean;
		const options = this.getNodeParameter('options', i, {}) as IDataObject;
		const statuses = options.statuses as string[] | undefined;
		const filtered = !!(statuses && statuses.length);
		const limit = returnAll ? undefined : (this.getNodeParameter('limit', i) as number);
		const rows = filterStatuses(await readResults.call(this, jobId, filtered ? undefined : limit), statuses);
		return limit === undefined ? rows : rows.slice(0, limit);
	}
	if (resource === 'account' && operation === 'get') {
		return [await apiRequest.call(this, 'GET', '/api/v1/account')];
	}
	throw new NodeOperationError(this.getNode(), `The operation "${operation}" is not known for "${resource}"`, {
		itemIndex: i,
	});
}

/** List > Verify: all input items become one job; optionally waits and returns one item per address. */
async function verifyList(this: IExecuteFunctions, items: INodeExecutionData[]): Promise<INodeExecutionData[]> {
	const owner = new Map<string, number>();
	const emails: string[] = [];
	for (let i = 0; i < items.length; i++) {
		for (const raw of splitEmails(this.getNodeParameter('emails', i))) {
			const key = raw.toLowerCase();
			if (owner.has(key)) continue;
			owner.set(key, i);
			emails.push(raw);
		}
	}
	if (!emails.length) {
		throw new NodeOperationError(this.getNode(), 'No email addresses found in the input', {
			description: 'Set Emails to the field that holds the address, for example {{ $json.email }}.',
		});
	}
	if (emails.length > MAX_JOB_ROWS) {
		throw new NodeOperationError(this.getNode(), `The input has ${emails.length} addresses`, {
			description: 'One list takes up to 200,000 addresses. Split the input with a Loop Over Items node.',
		});
	}
	const name = String(this.getNodeParameter('name', 0, '') ?? '').trim();
	const wait = this.getNodeParameter('waitForResults', 0, true) as boolean;
	const options = this.getNodeParameter('options', 0, {}) as IDataObject;
	const body: IDataObject = { emails };
	if (name) body.name = name;
	const job = (await apiRequest.call(this, 'POST', '/api/v1/verify/bulk', { body })) as IDataObject;
	if (!wait) return [{ json: job, pairedItem: items.map((_, item) => ({ item })) }];

	const node = this.getNode();
	const later = (jobId: string) =>
		`Read it later with List > Get Job and List > Get Results, job ID ${jobId}.`;
	await waitForJob.call(
		this,
		job,
		{
			maxWaitMs: Number(options.maxWaitMinutes ?? 30) * 60_000,
			pollMs: Math.max(5, Number(options.pollSeconds ?? 10)) * 1000,
		},
		{
			notDone: (jobId) =>
				new NodeOperationError(node, `The list is not done yet (job ${jobId})`, {
					description: `It keeps running in Unlimited Email Verifier. ${later(jobId)} Or raise Max Wait.`,
				}),
			failed: (jobId) =>
				new NodeOperationError(node, `The list stopped and could not be finished (job ${jobId})`, {
					description: 'Send the list again. If it stops again, contact Unlimited Email Verifier support with the job ID.',
				}),
			waiting: (jobId, reason) =>
				new NodeOperationError(node, `The list is waiting for a plan (job ${jobId}). ${reason}`, {
					description: `Every plan is unlimited and plans differ only in speed. Choose one at ${BILLING_URL}; the list then continues by itself. ${later(jobId)}`,
				}),
		},
	);
	const jobId = String(job.id);
	const rows = filterStatuses(await readResults.call(this, jobId), options.statuses as string[] | undefined);
	return rows.map((json) => ({
		json: { ...json, job_id: jobId },
		pairedItem: { item: owner.get(String(json.email ?? '').toLowerCase()) ?? 0 },
	}));
}

function asNodeError(ctx: IExecuteFunctions, caught: unknown, itemIndex?: number) {
	if (caught instanceof NodeApiError || caught instanceof NodeOperationError) {
		if (itemIndex !== undefined) caught.context.itemIndex = itemIndex;
		return caught;
	}
	return new NodeOperationError(ctx.getNode(), caught as Error, { itemIndex });
}
