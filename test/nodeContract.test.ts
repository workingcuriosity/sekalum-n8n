import { describe, expect, it } from 'vitest';
import { NodeHelpers, type IExecuteSingleFunctions, type INode, type INodeParameters } from 'n8n-workflow';
import variantA from '../examples/sekalum-variant-a-targeted-provider.json';
import variantB from '../examples/sekalum-variant-b-discover-select.json';
import { CredentialHubApi } from '../credentials/CredentialHubApi.credentials';
import {
	CredentialHub,
	filterDiscoveryCredentials,
	mapDiscoveryCredentials,
} from '../nodes/CredentialHub/CredentialHub.node';

describe('Sekalum n8n package contract', () => {
	const credential = new CredentialHubApi();
	const description = new CredentialHub().description;
	const properties = description.properties ?? [];
	const operation = properties.find((property) => property.name === 'operation');

	it('stores only Base URL and Consumer API Token in the credential', () => {
		expect(credential.displayName).toBe('Sekalum API');
		expect(credential.properties.map((property) => property.name)).toEqual([
			'baseUrl',
			'consumerApiToken',
		]);
		expect(credential.authenticate.properties.headers?.Authorization).toBe(
			'=Bearer {{$credentials.consumerApiToken}}',
		);
		expect(credential.test.request.url).toBe('/api/v1/consumer/credentials');
	});

	it('uses Consumer Discovery for the credential test', () => {
		expect(credential.test.request.method).toBe('GET');
		expect(credential.test.request.baseURL).toBe('={{$credentials.baseUrl}}');
	});

	it('routes Discover and Resolve only through the public Consumer API', () => {
		expect(description.displayName).toBe('Sekalum');
		expect(description.defaults?.name).toBe('Sekalum');
		expect(description.description).toContain('Credential HUB Consumer API');
		const options = operation?.options ?? [];
		const discover = options.find((option) => option.value === 'discover');
		const resolve = options.find((option) => option.value === 'resolve');

		expect(discover?.routing?.request).toEqual({
			method: 'GET',
			url: '/api/v1/consumer/credentials',
		});
		expect(resolve?.routing?.request).toEqual({
			method: 'POST',
			url: '=/api/v1/consumer/credentials/{{$parameter.credentialKey}}/resolve',
		});
		expect(discover?.routing?.output?.postReceive).toHaveLength(1);
		expect(JSON.stringify(description)).not.toContain('/api/v1/management/');
	});

	it('maps each discovered credential to its own n8n item', () => {
		expect(
			mapDiscoveryCredentials({
				success: true,
				data: {
					credentials: [
						{ credentialKey: 'first', metadata: { displayName: 'First' } },
						{ credentialKey: 'second', runtimePublic: { host: 'example.test' } },
					],
				},
			}),
		).toEqual([
			{ json: { credentialKey: 'first', metadata: { displayName: 'First' } } },
			{ json: { credentialKey: 'second', runtimePublic: { host: 'example.test' } } },
		]);
	});

	it('keeps all Discover items when the Provider Filter is empty', () => {
		const items = mapDiscoveryCredentials({
			data: {
				credentials: [
					{ credentialKey: 'twitch', metadata: { displayName: 'Twitch API n8n' } },
					{ credentialKey: 'openai', metadata: { displayName: 'Open AI API n8n' } },
				],
			},
		});

		expect(filterDiscoveryCredentials(items, '')).toHaveLength(2);
	});

	it('filters Discover items locally by provider metadata', () => {
		const items = mapDiscoveryCredentials({
			data: {
				credentials: [
					{ credentialKey: 'twitch', metadata: { displayName: 'Twitch API n8n' } },
					{ credentialKey: 'openai', metadata: { displayName: 'Open AI API n8n' } },
					{ credentialKey: 'github', providerKey: 'github', metadata: { displayName: 'GitHub' } },
				],
			},
		});

		expect(filterDiscoveryCredentials(items, 'Twitch').map(({ json }) => json.credentialKey)).toEqual(['twitch']);
		expect(filterDiscoveryCredentials(items, 'OpenAI API').map(({ json }) => json.credentialKey)).toEqual([
			'openai',
		]);
		expect(filterDiscoveryCredentials(items, 'github').map(({ json }) => json.credentialKey)).toEqual(['github']);
		expect(filterDiscoveryCredentials(items, 'not-a-provider')).toEqual([]);
	});

	it('does not depend on provider order or a fixed provider list', () => {
		const items = mapDiscoveryCredentials({
			data: {
				credentials: [
					{ credentialKey: 'future', providerKey: 'future-provider', metadata: { displayName: 'Future Provider' } },
					{ credentialKey: 'openai', metadata: { displayName: 'Open AI API n8n' } },
					{ credentialKey: 'twitch', metadata: { displayName: 'Twitch API n8n' } },
				],
			},
		});

		expect(filterDiscoveryCredentials(items, 'future-provider').map(({ json }) => json.credentialKey)).toEqual([
			'future',
		]);
		expect(filterDiscoveryCredentials(items, '').map(({ json }) => json.credentialKey)).toEqual([
			'future',
			'openai',
			'twitch',
		]);
	});

	it('returns no items for an invalid discovery shape', () => {
		expect(mapDiscoveryCredentials({ success: true, data: { credentials: 'invalid' } })).toEqual([]);
	});

	it('sends field names in Resolve without exposing token fields as node parameters', () => {
		const fieldNames = properties.find((property) => property.name === 'fieldNames');

		expect(fieldNames?.routing?.send).toMatchObject({
			type: 'body',
			property: 'secretNames',
		});
		expect(properties.map((property) => property.name)).not.toContain('consumerApiToken');
		expect(fieldNames?.description).toContain('Values are never entered here');
	});

	it('keeps Resolve explicit because Discovery does not authorize every secret field', () => {
		const fieldNames = properties.find((property) => property.name === 'fieldNames');

		expect(fieldNames?.required).toBe(true);
		expect(fieldNames?.routing?.send?.value).toContain('normalizeSecretNames');
		expect(JSON.stringify(description)).not.toMatch(/secret:\s*true.*resolve|resolve.*secret:\s*true/i);
	});

	it('exposes an optional local Provider Filter in Additional Options only for Discover', () => {
		const additionalOptions = properties.find((property) => property.name === 'additionalOptions');
		expect(additionalOptions).toMatchObject({
			displayName: 'Additional Options',
			type: 'collection',
			default: {},
			displayOptions: { show: { resource: ['credential'], operation: ['discover'] } },
		});
		const providerFilter = (additionalOptions?.options as typeof properties | undefined)?.find(
			(property) => property.name === 'providerFilter',
		);
		expect(providerFilter).toMatchObject({ displayName: 'Provider Filter', type: 'string', default: '' });
		expect(providerFilter?.required).not.toBe(true);
		expect(providerFilter?.description).toContain('Consumer API remains unchanged');
		expect(properties.find((property) => property.name === 'providerFilter')).toMatchObject({
			type: 'hidden',
			default: '',
		});
	});

	async function discoverWith(parameters: INodeParameters) {
		const node: INode = {
			id: 'discover-test', name: 'Discover', type: 'n8n-nodes-sekalum.credentialHub',
			typeVersion: 1, position: [0, 0],
			parameters: { resource: 'credential', operation: 'discover', ...parameters },
		};
		// Use the same parameter normalization as the n8n Workflow constructor.
		const normalized = NodeHelpers.getNodeParameters(properties, node.parameters, true, false, node, description);
		const getNodeParameter = (name: string, fallback: unknown) => {
			let value: unknown = normalized;
			for (const part of name.split('.')) {
				value = (value as Record<string, unknown> | undefined)?.[part];
			}
			return value ?? fallback;
		};
		const discover = operation?.options?.find((option) => option.value === 'discover');
		const postReceive = discover?.routing?.output?.postReceive?.[0];
		if (typeof postReceive !== 'function') throw new Error('Discover callback missing');
		const items = await postReceive.call({ getNodeParameter } as IExecuteSingleFunctions, [], {
			body: { data: { credentials: [
				{ credentialKey: 'twitch', providerKey: 'twitch' },
				{ credentialKey: 'openai', providerKey: 'openai' },
			] } },
			headers: {}, statusCode: 200,
		});
		return items.map(({ json }) => json.credentialKey);
	}

	it.each([
		['no filter', {}, ['twitch', 'openai']],
		['new filter', { additionalOptions: { providerFilter: 'openai' } }, ['openai']],
		['legacy filter', { providerFilter: 'twitch' }, ['twitch']],
		['legacy filter with empty collection', { providerFilter: 'twitch', additionalOptions: {} }, ['twitch']],
		['new filter takes precedence', { providerFilter: 'twitch', additionalOptions: { providerFilter: 'openai' } }, ['openai']],
		['explicit empty new filter takes precedence', { providerFilter: 'twitch', additionalOptions: { providerFilter: '' } }, ['twitch', 'openai']],
	] as const)('runs Discover with %s after n8n parameter normalization', async (_name, parameters, expected) => {
		expect(await discoverWith(parameters)).toEqual(expected);
	});

	it('preserves the parameters of the existing exported workflows', async () => {
		for (const workflow of [variantA, variantB]) {
			const node = workflow.nodes.find((entry) => entry.parameters.operation === 'discover') as INode;
			const original = structuredClone(node.parameters);
			const normalized = NodeHelpers.getNodeParameters(properties, node.parameters, true, false, node, description);
			expect(normalized?.providerFilter).toBe(original.providerFilter);
			expect(node.parameters).toEqual(original);
			const resolve = workflow.nodes.find((entry) => entry.parameters.operation === 'resolve') as INode;
			const resolveParameters = NodeHelpers.getNodeParameters(properties, resolve.parameters, true, false, resolve, description);
			expect(resolveParameters).toEqual(resolve.parameters);
		}
	});

	it('uses declarative routing so n8n owns item linking and standard errors', () => {
		expect(description.inputs).toEqual(['main']);
		expect(description.outputs).toEqual(['main']);
		expect('execute' in new CredentialHub()).toBe(false);
	});
});
