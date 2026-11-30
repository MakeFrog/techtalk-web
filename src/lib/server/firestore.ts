import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Firestore } from '@google-cloud/firestore';
import { getVercelOidcToken } from '@vercel/oidc';
import { GoogleAuth, OAuth2Client } from 'google-auth-library';

const requestOidcToken = new AsyncLocalStorage<string>();
const databases = new Map<string, Firestore>();

function getServerFirestore(projectId: string) {
    const existing = databases.get(projectId);
    if (existing) return existing;

    const audience = process.env.TECHTALK_FIRESTORE_OIDC_AUDIENCE;
    if (!audience) {
        if (process.env.VERCEL) throw new Error('Firestore OIDC audience is not configured');
        // Local development uses Application Default Credentials or the Firestore emulator.
        const database = new Firestore({ projectId, preferRest: true });
        databases.set(projectId, database);
        return database;
    }
    const credentials = new OAuth2Client();
    credentials.refreshHandler = async () => {
        const subjectToken = requestOidcToken.getStore() || await getVercelOidcToken();
        const response = await fetch('https://sts.googleapis.com/v1/token', {
            method: 'POST',
            body: new URLSearchParams({
                audience,
                grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
                requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
                scope: 'https://www.googleapis.com/auth/datastore',
                subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
                subject_token: subjectToken,
            }),
            signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) {
            await response.body?.cancel();
            throw Object.assign(new Error('Google STS exchange failed'), { code: 'STS_EXCHANGE', status: response.status });
        }
        const { access_token, expires_in } = await response.json();
        if (typeof access_token !== 'string' || !Number.isFinite(expires_in)) {
            throw Object.assign(new Error('Invalid Google STS response'), { code: 'STS_RESPONSE' });
        }
        return { access_token, expiry_date: Date.now() + expires_in * 1000 };
    };
    const database = new Firestore({
        projectId,
        auth: new GoogleAuth({ projectId, authClient: credentials }),
        preferRest: true,
    });
    databases.set(projectId, database);
    return database;
}

export function withServerFirestore<T>(request: Request, projectId: string, run: (db: Firestore) => Promise<T>) {
    const token = request.headers.get('x-vercel-oidc-token') ?? '';
    return requestOidcToken.run(token, () => run(getServerFirestore(projectId)));
}
