import 'server-only';
import type { Firestore } from '@google-cloud/firestore';
import { withServerFirestore } from '@/lib/server/firestore';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';
import { getAuth } from 'firebase-admin/auth';

export const runtime = 'nodejs';
export const maxDuration = 60;

const projectId = 'techtalk-prod-32';
const supportedModels = new Set(['gpt-4', 'gpt-4o', 'gpt-4.1-mini']);
const supportedRoles = new Set(['system', 'user', 'assistant']);
const maxRequestBytes = 256 * 1024;
const maxChatTokens = 1000;
const maxInterviewQuestionTokens = 4096;
const forwardedHeaders = ['content-type', 'x-request-id', 'retry-after'];

function errorResponse(status: number, message: string) {
    return Response.json({ error: { message } }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function adminApp() {
    const existing = getApps().find(app => app.name === 'techtalk-chat-proxy');
    if (existing) return existing;

    return initializeApp({ projectId }, 'techtalk-chat-proxy');
}

async function reserveUsage(db: Firestore, uid: string) {
    const timestamp = new Date();
    const iso = timestamp.toISOString();
    const hour = db.collection('aiUsage').doc(`${uid}_h_${iso.slice(0, 13)}`);
    const day = db.collection('aiUsage').doc(`${uid}_d_${iso.slice(0, 10)}`);
    return db.runTransaction(async transaction => {
        const [hourSnapshot, daySnapshot] = await transaction.getAll(hour, day);
        const hourCount = (hourSnapshot.get('count') ?? 0) + 1;
        const dayCount = (daySnapshot.get('count') ?? 0) + 1;
        if (hourCount > 80 || dayCount > 600) return false;
        transaction.set(hour, { count: hourCount, uid, window: 'hour', updatedAt: timestamp }, { merge: true });
        transaction.set(day, { count: dayCount, uid, window: 'day', updatedAt: timestamp }, { merge: true });
        return true;
    });
}

export async function POST(request: Request) {
    const appCheckToken = request.headers.get('x-firebase-appcheck');
    const idToken = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!appCheckToken || !idToken) return errorResponse(401, 'Firebase authentication is required');

    let app: ReturnType<typeof adminApp>;
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    try {
        if (!apiKey) throw new Error('OpenAI server key is not configured');
        app = adminApp();
    } catch {
        console.error('Chat proxy server credentials are unavailable');
        return errorResponse(503, 'Chat service is temporarily unavailable');
    }

    let uid: string;
    try {
        const [, identity] = await Promise.all([
            getAppCheck(app).verifyToken(appCheckToken),
            getAuth(app).verifyIdToken(idToken),
        ]);
        uid = identity.uid;
    } catch {
        return errorResponse(401, 'Firebase authentication could not be verified');
    }

    let body: Record<string, unknown>;
    try {
        if (Number(request.headers.get('content-length')) > maxRequestBytes) {
            return errorResponse(413, 'Request is too large');
        }
        const bytes = await request.arrayBuffer();
        if (bytes.byteLength > maxRequestBytes) return errorResponse(413, 'Request is too large');
        body = JSON.parse(new TextDecoder().decode(bytes));
        if (!body || !supportedModels.has(String(body.model)) || !Array.isArray(body.messages) || !body.messages.length) {
            return errorResponse(400, 'Invalid chat request');
        }
    } catch {
        return errorResponse(400, 'Invalid chat request');
    }

    if (body.n !== undefined && body.n !== 1) return errorResponse(400, 'Only one completion is supported');
    if (body.stream !== undefined && typeof body.stream !== 'boolean') {
        return errorResponse(400, 'Invalid stream setting');
    }
    const responseFormat = body.response_format;
    const usesJsonOutput = responseFormat !== undefined;
    if (usesJsonOutput && (
        !responseFormat || typeof responseFormat !== 'object' ||
        Object.keys(responseFormat).length !== 1 ||
        !('type' in responseFormat) || responseFormat.type !== 'json_object' ||
        body.stream === true || body.model !== 'gpt-4.1-mini'
    )) {
        return errorResponse(400, 'Invalid response format');
    }
    const maxTokens = usesJsonOutput ? maxInterviewQuestionTokens : maxChatTokens;
    const tokenLimit = body.max_completion_tokens ?? body.max_tokens ?? maxChatTokens;
    if (typeof tokenLimit !== 'number' || !Number.isInteger(tokenLimit) || tokenLimit < 1 || tokenLimit > maxTokens) {
        return errorResponse(400, 'Invalid output token limit');
    }
    const temperature = body.temperature ?? 0.5;
    if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
        return errorResponse(400, 'Invalid temperature');
    }
    const messages: { role: string; content: string }[] = [];
    for (const message of body.messages as unknown[]) {
        if (!message || typeof message !== 'object' || !('role' in message) || !('content' in message) ||
            typeof message.role !== 'string' || !supportedRoles.has(message.role) ||
            typeof message.content !== 'string') {
            return errorResponse(400, 'Only text interview messages are supported');
        }
        messages.push({ role: message.role, content: message.content });
    }

    try {
        if (!await withServerFirestore(request, projectId, db => reserveUsage(db, uid))) {
            return errorResponse(429, 'Rate limit exceeded. Try again later.');
        }
    } catch (error) {
        const failure = error as Error & { code?: number | string; status?: number; response?: { status?: number } };
        const frames = failure.stack?.split('\n').filter(line => /^    at [\w.$<>]+ \(/.test(line)).slice(0, 3);
        console.error('Chat proxy could not reserve a Firestore rate limit', {
            name: failure.name,
            code: failure.code,
            status: failure.status ?? failure.response?.status,
            hasOidcHeader: request.headers.has('x-vercel-oidc-token'),
            frames,
        });
        return errorResponse(503, 'Chat service is temporarily unavailable');
    }

    try {
        const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: body.model === 'gpt-4' ? 'gpt-4.1-mini' : body.model,
                messages,
                stream: body.stream === true,
                temperature,
                max_completion_tokens: tokenLimit,
                ...(usesJsonOutput ? { response_format: { type: 'json_object' } } : {}),
                user: uid,
                store: false,
            }),
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(55_000)]),
        });
        if (!upstream.ok) {
            await upstream.body?.cancel();
            console.error('Chat generation failed', { status: upstream.status, requestId: upstream.headers.get('x-request-id') });
            if (upstream.status === 429) return errorResponse(429, 'AI request limit exceeded');
            return errorResponse(502, 'AI response could not be generated');
        }
        const headers = new Headers({ 'Cache-Control': 'no-store' });
        for (const name of forwardedHeaders) {
            const value = upstream.headers.get(name);
            if (value) headers.set(name, value);
        }
        return new Response(upstream.body, { status: upstream.status, headers });
    } catch {
        return errorResponse(502, 'AI response could not be generated');
    }
}
