'use strict';
// A small stand-in for the n8n execute context: parameters per item, recorded HTTP calls, scripted answers.
// Tests never reach the network: outgoing sockets throw, and waits are skipped.
const path = require('node:path');
const net = require('node:net');

net.Socket.prototype.connect = function () {
	throw new Error('tests must not open network connections');
};
globalThis.fetch = async () => {
	throw new Error('tests must not call fetch');
};
const dist = (p) => require(path.join(__dirname, '..', 'dist', p));

const BRAND = {
	name: 'Unlimited Email Verifier',
	pkg: 'n8n-nodes-unlimitedemailverifier',
	node: 'unlimitedEmailVerifier',
	cls: 'UnlimitedEmailVerifier',
	credential: 'unlimitedEmailVerifierApi',
	app: 'https://app.unlimitedemailverifier.com',
	appHost: 'app.unlimitedemailverifier.com',
	keyPrefix: 'uev_',
	maxRowsFmt: '200,000',
};

const waits = [];
dist(`nodes/${BRAND.cls}/shared/transport.js`).timing.sleep = async (ms) => {
	waits.push(ms);
};

function fakeNode() {
	return { id: 'test', name: BRAND.name, type: `${BRAND.pkg}.${BRAND.node}`, typeVersion: 1, position: [0, 0], parameters: {} };
}

/**
 * params: object of parameter values (same for every item) or a function (name, itemIndex) => value.
 * answer: function (options, callNumber) => { statusCode, body, headers } for each HTTP call.
 */
function fakeContext({ params, items = [{ json: {} }], answer, continueOnFail = false }) {
	const calls = [];
	const get = typeof params === 'function' ? params : (name) => params[name];
	return {
		calls,
		getInputData: () => items,
		getNode: fakeNode,
		continueOnFail: () => continueOnFail,
		getNodeParameter(name, itemIndex, fallback) {
			const value = get(name, itemIndex);
			return value === undefined ? fallback : value;
		},
		helpers: {
			async httpRequestWithAuthentication(credential, options) {
				calls.push({ credential, ...options });
				return answer(options, calls.length);
			},
		},
	};
}

const ok = (body, headers = {}) => ({ statusCode: 200, body, headers });
const fail = (statusCode, code, message, headers = {}) => ({ statusCode, body: { error: { code, message } }, headers });
const node = () => {
	const Cls = dist(`nodes/${BRAND.cls}/${BRAND.cls}.node.js`)[BRAND.cls];
	return new Cls();
};
const credential = () => {
	const Cls = dist(`credentials/${BRAND.cls}Api.credentials.js`)[`${BRAND.cls}Api`];
	return new Cls();
};

module.exports = { BRAND, dist, fakeContext, ok, fail, waits, node, credential };
