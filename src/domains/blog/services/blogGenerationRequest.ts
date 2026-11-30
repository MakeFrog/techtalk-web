import 'server-only';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { doc, getDocFromServer } from 'firebase/firestore';
import { NextResponse } from 'next/server';
import { firestore } from '@/lib/firebase';
import { withServerFirestore } from '@/lib/server/firestore';
import type { AnalyzedInfo } from './analyzedInfoService';

const responseKeys = {
    insight: 'data', qna: 'data', programming_keywords: 'keywords', toc: 'toc', summary: 'summary',
} as const;
type GenerationField = keyof typeof responseKeys;

function cachedResponse(field: GenerationField, analyzed?: AnalyzedInfo) {
    const value = analyzed?.[field];
    if (typeof value === 'string' ? value.trim() : Array.isArray(value) && value.length) {
        return NextResponse.json({ useExisting: true, [responseKeys[field]]: value });
    }
}

// Several devices can open the same article before any analysis has been saved.
const leaseMs = 90_000;
const maxDailyAttemptsPerField = 3;

export async function prepareBlogGeneration(request: Request, field: GenerationField) {
    const body = await request.json().catch(() => null);
    const documentId: unknown = body?.documentId;
    if (typeof documentId !== 'string' || !documentId.trim() || documentId.includes('/') ||
        documentId === '.' || documentId === '..' || Buffer.byteLength(documentId) > 1500) {
        return NextResponse.json({ error: '유효한 블로그 문서 ID가 필요합니다.' }, { status: 400 });
    }

    const blogRef = doc(firestore, 'Blogs', documentId);
    const analyzedRef = doc(blogRef, 'AnalyzedInfo', documentId);
    const [blog, snapshot] = await Promise.all([getDocFromServer(blogRef), getDocFromServer(analyzedRef)]);
    if (!blog.exists()) return NextResponse.json({ error: '글을 찾을 수 없습니다.' }, { status: 404 });
    const analyzed = snapshot.data() as AnalyzedInfo | undefined;
    const cached = cachedResponse(field, analyzed);
    if (cached) return cached;

    const title: unknown = blog.get('title');
    const content = await getDocFromServer(doc(blogRef, 'Content', 'content'));
    const text: unknown = content.get('text');
    if (typeof title !== 'string' || !title.trim() || typeof text !== 'string' || !text.trim()) {
        return NextResponse.json({ error: '글의 원문을 찾을 수 없습니다.' }, { status: 422 });
    }
    const toc = analyzed?.toc ?? [];
    const keywords = analyzed?.programming_keywords ?? [];
    if (field === 'summary' && (!toc.length || !keywords.length)) {
        return NextResponse.json({ error: '목차와 키워드를 먼저 생성해주세요.' }, { status: 409 });
    }

    const articleKey = createHash('sha256').update(documentId).digest('hex');
    const projectId = firestore.app.options.projectId!;
    const reservation = await withServerFirestore(request, projectId, db => db.runTransaction(async tx => {
        const ref = db.collection('aiUsage').doc(`blog_${articleKey}_${field}`);
        const previous = await tx.get(ref);
        const now = Date.now();
        if (previous.get('leaseUntil') > now) return 'busy';
        const day = new Date(now).toISOString().slice(0, 10);
        const attempts = previous.get('day') === day ? previous.get('attempts') : 0;
        if (attempts >= maxDailyAttemptsPerField) return 'limited';
        tx.set(ref, { day, attempts: attempts + 1, leaseUntil: now + leaseMs });
        return 'reserved';
    }));
    if (reservation === 'busy') {
        // Reuse the winning request's result, including for clients expecting an SSE response.
        for (const waitMs of [1000, 2000, 4000, 5000, 5000, 5000, 5000, 5000, 5000]) {
            await delay(waitMs, undefined, { signal: request.signal });
            const result = cachedResponse(field, (await getDocFromServer(analyzedRef)).data());
            if (result) return result;
        }
    }
    if (reservation !== 'reserved') {
        return NextResponse.json({ error: '잠시 후 다시 시도해주세요.' }, { status: 429 });
    }

    return { documentId, title, text, toc, keywords };
}
