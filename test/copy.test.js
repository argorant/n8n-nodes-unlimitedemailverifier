'use strict';
// Copy rules for every text a user or an AI agent reads: no long dashes, no supplier, data source or sister-brand
// names, no credit or quota talk, no per-day or per-month numbers, no durations, no "Label: text" sentences,
// unlimited-first. Checks the node, the credential, README, CHANGELOG and templates.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { BRAND, node, credential } = require('./helpers');

function strings(value, out = []) {
	if (typeof value === 'string') out.push(value);
	else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
	else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, out));
	return out;
}

const root = path.join(__dirname, '..');
const templates = fs.readdirSync(path.join(root, 'templates')).filter((f) => f.endsWith('.json'));
const nodeTexts = strings(node().description);
const texts = {
	node: nodeTexts.join('\n'),
	credential: strings(credential().properties).join('\n'),
	readme: fs.readFileSync(path.join(root, 'README.md'), 'utf8'),
	changelog: fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'),
	...Object.fromEntries(templates.map((f) => [f, fs.readFileSync(path.join(root, 'templates', f), 'utf8')])),
};

const BANNED = [
	'neverbounce', 'zerobounce', 'millionverifier', 'bouncer', 'kickbox', 'debounce', 'emailable', 'reoon',
	'myemailverifier', 'clearout', 'hunter', 'snov', 'apollo api', 'voila norbert', 'findymail', 'prospeo',
	'dropcontact', 'overage', 'per day', 'a day', 'daily', 'per month', 'a month', 'monthly cap', 'smtp', 'mx record',
	'cache', 'quota',
];
// Company, brand and supplier names this package must never print. Kept as SHA-256 so this public file
// does not spell them out; every one- and two-word phrase of a text is hashed and looked up.
const HIDDEN = new Set([
	'34e47f78d7ac17b915c38f2c5addbb0f28187c10c79d69abc9558b29fd186da1',
	'b96b3af05b38f00b4f65880f6dba987867134ce791de04975067cbc9742f9004',
	'a422b05a81b9fa6b52eba7d7f67f8f0afde60c191f9f30636692172feb615c28',
	'f14f00693d360a564b50da14b758839fc3d7ae6653ece71ed52bd1929473a322',
	'bc9a73ba340f98d3e2ebdb2e675344b47b4e0dda95c7f336d0ac63fc6e7543ae',
	'ff17a044de83de5529afb13af695eedbfcf12f552b55c9f4338467b5fa0360f1',
	'676f7735542ca282c6107a3964f71cab5cb17ab499291eba11ad002d1ba1e804',
	'2db66b5a13e8f96512bf41047a1a1540830da1b081cf13e351a6a2cf1f2ba790',
	'812254f35da85b1aa3f663c0ab7610e0f7ea2e2dd3a567bf785b0ed19321f514',
	'868bf831c705eb3f9dc27ee73c793781dd57c254c76cb97059946f083cc976ae',
	'ff3ed7cbf694b9da51b7617e827def2dfaf824596500228573f4cd5857793b33',
	'7b7a5d83f6960f04d0922a34bd16ea727babb62029c00a63859e8b51b8e89a21',
	'2f934b37bf18abd13ee7fb522b20675d16c8ddeb27d3723f51c5b5573cee566b',
]);
function hiddenHits(lower) {
	const words = lower.split(/[^a-z0-9]+/).filter(Boolean);
	const hits = [];
	for (let n = 1; n <= 2; n++) {
		for (let i = 0; i + n <= words.length; i++) {
			const phrase = words.slice(i, i + n).join(' ');
			if (HIDDEN.has(createHash('sha256').update(phrase).digest('hex'))) hits.push(phrase);
		}
	}
	return hits;
}
const DURATIONS = [
	/\bin (about |under |less than )?(a|one|two|\d+) (second|minute|hour)s?\b/i,
	/\bwithin (a|one|\d+) (second|minute|hour)s?\b/i,
	/\btakes? a while\b/i,
	/\binstantly\b/i,
	/\bin real time\b/i,
];
const CLAIMS = [/\bthe only\b/i, /\bthe first\b(?! name)/i, /\bfirst (email )?(verifier|finder)\b/i, /\bfirst public\b/i];

test('at least four templates ship', () => {
	assert.ok(templates.length >= 4, templates.join(','));
});

/** Prose only: drops code blocks, inline code, JSON keys, URLs and n8n expressions. */
function prose(text) {
	return text
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/`[^`]*`/g, ' ')
		.replace(/\{\{[\s\S]*?\}\}/g, ' ')
		.replace(/https?:\/\/\S+/g, ' ');
}

for (const [name, text] of Object.entries(texts)) {
	test(`${name}: no long dashes`, () => {
		assert.ok(!/[\u2013\u2014]/.test(text), 'long dash found');
	});
	test(`${name}: no banned names or internals`, () => {
		const lower = text.toLowerCase();
		for (const word of BANNED) assert.ok(!new RegExp(`\\b${word}\\b`).test(lower), `"${word}" found`);
		assert.deepEqual(hiddenHits(lower), [], 'hidden name found');
	});
	test(`${name}: credits only as "no credits"`, () => {
		const hits = text.toLowerCase().match(/[a-z]+ credits?\b/g) ?? [];
		for (const h of hits) assert.ok(/^no credits?$/.test(h), `"${h}"`);
	});
	test(`${name}: never says how long anything takes, no first or only claims`, () => {
		const p = prose(name.endsWith('.json') ? strings(JSON.parse(text)).join('\n') : text);
		for (const re of [...DURATIONS, ...CLAIMS]) assert.ok(!re.test(p), `${re} found: ${(p.match(re) ?? [])[0]}`);
	});
}

test('node texts have no "Label: text" sentences', () => {
	for (const s of nodeTexts) {
		if (s.startsWith('=') || s.startsWith('file:')) continue;
		assert.ok(!/(^|\. )[A-Z][A-Za-z ]{0,30}: [A-Za-z]/.test(s), `colon sentence in "${s}"`);
	}
});

test('README prose has no "Label: text" sentences', () => {
	const lines = prose(texts.readme).split('\n').filter((l) => !l.startsWith('|') && !l.startsWith('#'));
	for (const l of lines) {
		const clean = l.replace(/^\s*([-*]|\d+\.)\s+/, '').replace(/\*\*/g, '');
		assert.ok(!/(^|\. )[A-Z][A-Za-z ]{0,30}: [A-Za-z]/.test(clean), `colon sentence in "${l}"`);
	}
});

test('templates carry no keys, credential ids or pinned data and use the node', () => {
	const keyLike = new RegExp(`${BRAND.keyPrefix}[A-Za-z0-9_-]{10,}`);
	for (const f of templates) {
		const wf = JSON.parse(texts[f]);
		assert.ok(!keyLike.test(texts[f]), `key-like value in ${f}`);
		assert.deepEqual(wf.pinData ?? {}, {}, `pinData in ${f}`);
		for (const n of wf.nodes) assert.ok(!n.credentials, `credentials on ${n.name} in ${f}`);
		assert.ok(wf.nodes.some((n) => n.name === 'Overview' && n.type === 'n8n-nodes-base.stickyNote'), `overview note in ${f}`);
		const working = wf.nodes.filter((n) => n.type !== 'n8n-nodes-base.stickyNote');
		assert.ok(working.length >= 5, `${f} has only ${working.length} working nodes`);
		assert.ok(working.some((n) => n.type.startsWith(`${BRAND.pkg}.`)), `${f} uses no ${BRAND.name} node`);
		const defaultName = new RegExp(`^(Code|If|Set|HTTP Request|${BRAND.name})\\d*$`);
		for (const n of working) {
			assert.ok(!defaultName.test(n.name), `default node name ${n.name} in ${f}`);
			assert.ok(!n.name.includes(':'), `colon in node name ${n.name} in ${f}`);
		}
		assert.ok(!wf.name.includes(':'), `colon in workflow name ${wf.name}`);
		// every connection points to a node of the workflow
		const names = new Set(wf.nodes.map((n) => n.name));
		for (const [src, kinds] of Object.entries(wf.connections)) {
			assert.ok(names.has(src), `${src} in ${f}`);
			for (const outs of Object.values(kinds)) for (const o of outs) for (const c of o) assert.ok(names.has(c.node), `${c.node} in ${f}`);
		}
	}
});

test('README says every plan is unlimited and names the package', () => {
	assert.match(texts.readme, /Every plan is unlimited/);
	assert.match(texts.readme, new RegExp(BRAND.pkg));
});
