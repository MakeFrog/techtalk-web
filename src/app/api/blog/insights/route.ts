import { prepareBlogGeneration } from '@/domains/blog/services/blogGenerationRequest';
import { NextRequest, NextResponse } from 'next/server';
import { updateAnalyzedInfo } from '@/domains/blog/services/analyzedInfoService';
import { generateInsightStream } from '@/domains/blog/services/openaiService';
export async function POST(request: NextRequest): Promise<NextResponse> {
    try {
        const prepared = await prepareBlogGeneration(request, 'insight');
        if (prepared instanceof Response) return prepared;
        const { title, text, documentId } = prepared;

        // ReadableStream 생성
        const stream = new ReadableStream({
            async start(controller) {
                let accumulatedContent = '';

                try {
                    console.log('🤖 [Insights API] OpenAI 스트림 시작');

                    // OpenAI 서비스에서 스트림 생성 및 처리
                    for await (const chunk of generateInsightStream(title, text, request.signal)) {
                        accumulatedContent += chunk;

                        // 클라이언트로 청크 전송
                        const encoder = new TextEncoder();
                        controller.enqueue(encoder.encode(chunk));

                        console.log('📨 [Insights API] 청크 전송:', {
                            chunkLength: chunk.length,
                            totalLength: accumulatedContent.length
                        });
                    }

                    console.log('✅ [Insights API] 스트림 완료');

                    // documentId가 있으면 Firestore에 저장
                    if (documentId && accumulatedContent.trim()) {
                        console.log('💾 [Insights API] Firestore 저장 시작:', documentId);

                        const saveResult = await updateAnalyzedInfo(documentId, {
                            insight: accumulatedContent.trim()
                        });

                        if (saveResult.success) {
                            console.log('✅ [Insights API] Firestore 저장 성공');
                        } else {
                            console.error('❌ [Insights API] Firestore 저장 실패:', saveResult.error);
                        }
                    }

                } catch (error) {
                    console.error('❌ [Insights API] 스트림 생성 오류:', error);

                    controller.error(error);
                    return;
                }
                controller.close();
            }
        });

        // 스트리밍 응답 반환
        return new NextResponse(stream, {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });

    } catch (error) {
        console.error('❌ [Insights API] 전체 오류:', error);

        return NextResponse.json(
            { error: '인사이트 생성에 실패했습니다.' },
            { status: 500 }
        );
    }
} 