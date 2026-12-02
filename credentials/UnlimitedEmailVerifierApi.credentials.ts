import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class UnlimitedEmailVerifierApi implements ICredentialType {
	name = 'unlimitedEmailVerifierApi';

	displayName = 'Unlimited Email Verifier API';

	icon: Icon = { light: 'file:../icons/unlimitedemailverifier.svg', dark: 'file:../icons/unlimitedemailverifier.dark.svg' };

	documentationUrl = 'https://unlimitedemailverifier.com/docs';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			placeholder: 'uev_...',
			description:
				'Your Unlimited Email Verifier API key. Create one in Unlimited Email Verifier under API keys (app.unlimitedemailverifier.com/api-keys).',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://app.unlimitedemailverifier.com',
			url: '/api/v1/account',
			method: 'GET',
		},
	};
}
