import { prepareBlogGeneration } from '@/domains/blog/services/blogGenerationRequest';
import type { ChatCompletionCreateParamsStreaming } from 'openai/resources/chat/completions';
import { streamBlogText } from '@/domains/blog/services/openaiService';
import { NextRequest, NextResponse } from 'next/server';
import { updateAnalyzedInfo } from '@/domains/blog/services/analyzedInfoService';
export async function POST(request: NextRequest) {
    try {
        console.log('🚀 [Question API] 스트림 요청 시작');

        const prepared = await prepareBlogGeneration(request, 'qna');
        if (prepared instanceof Response) return prepared;
        const { title, text: content, documentId } = prepared;

        const streamPrompt = `
아래 기술 블로그의 제목과 원문을 바탕으로 실제 기술 면접에 나올 수 있는 서로 다른 질문 5개를 한국어로 작성하세요.
원문에 등장하는 프로그래밍 개념을 묻고 각 질문에 1~2문장의 모범 답안을 작성하세요.
질문에 번호를 붙이지 마세요. questions 배열에 question, answer 순서로 JSON 객체 5개를 작성하세요.

제목: ${title}
원문: ${content}`;

        const encoder = new TextEncoder();
        const accumulatedQuestions: { question: string; answer: string }[] = [];
        const responseFormat: ChatCompletionCreateParamsStreaming['response_format'] = {
            type: 'json_schema',
            json_schema: {
                name: 'blog_interview_questions',
                strict: true,
                schema: {
                    type: 'object',
                    properties: {
                        questions: {
                            type: 'array',
                            minItems: 5,
                            maxItems: 5,
                            items: {
                                type: 'object',
                                properties: { question: { type: 'string' }, answer: { type: 'string' } },
                                required: ['question', 'answer'],
                                additionalProperties: false,
                            },
                        },
                    },
                    required: ['questions'],
                    additionalProperties: false,
                },
            },
        };

        const stream = new ReadableStream({
            async start(controller) {
                try {
                    let buffer = '';
                    // OpenAI structured outputs preserve schema key order. Match only complete JSON strings.
                    const itemPattern = /\{\s*"question"\s*:\s*"(?:[^"\\]|\\.)*"\s*,\s*"answer"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}/;
                    const seen = new Set<string>();

                    for await (const chunk of streamBlogText(streamPrompt, 2600, request.signal, responseFormat)) {
                        buffer += chunk;
                        let match: RegExpExecArray | null;
                        while ((match = itemPattern.exec(buffer)) !== null) {
                            buffer = buffer.slice(match.index + match[0].length);
                            const { question, answer } = JSON.parse(match[0]);
                            if (!question.trim() || !answer.trim() || seen.has(question.trim())) {
                                throw new Error('면접 질문 응답 형식이 올바르지 않습니다.');
                            }
                            seen.add(question.trim());
                            const item = { question, answer };
                            accumulatedQuestions.push(item);
                            controller.enqueue(encoder.encode(`data: ${JSON.stringify(item)}\n\n`));
                        }
                    }

                    if (accumulatedQuestions.length !== 5) {
                        throw new Error('면접 질문이 모두 생성되지 않았습니다.');
                    }

                    // documentId가 있으면 자동 저장
                    if (documentId && accumulatedQuestions.length > 0) {
                        console.log('💾 [Question] 자동 저장 시작');
                        try {
                            const saveResult = await updateAnalyzedInfo(documentId, {
                                qna: accumulatedQuestions
                            });

                            if (saveResult.success) {
                                console.log('✅ [Question] 자동 저장 성공:', saveResult.documentPath);
                            } else {
                                console.error('❌ [Question] 자동 저장 실패:', saveResult.error);
                            }
                        } catch (saveError) {
                            console.error('❌ [Question] 자동 저장 오류:', saveError);
                            // 저장 실패해도 스트림은 정상 완료 처리 (저장은 부가 기능)
                        }
                    }

                    controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                    controller.close();

                } catch (error: any) {
                    console.error('❌ [Question] 스트림 오류:', error);

                    // 429 에러 특별 처리
                    if (error?.status === 429) {
                        const errorData = `data: ${JSON.stringify({ error: 'API 요청 한도를 초과했습니다. 잠시 후 다시 시도해주세요.' })}\n\n`;
                        controller.enqueue(encoder.encode(errorData));
                    } else {
                        const errorData = `data: ${JSON.stringify({ error: '면접 질문 생성에 실패했습니다.' })}\n\n`;
                        controller.enqueue(encoder.encode(errorData));
                    }

                    controller.close();
                }
            }
        });

        return new Response(stream, {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });

    } catch (error: any) {
        console.error('❌ [Question API] 처리 실패:', error);

        // 429 에러 특별 처리
        if (error?.status === 429) {
            return NextResponse.json(
                {
                    error: 'API 요청 한도를 초과했습니다. 잠시 후 다시 시도해주세요.',
                    retryAfter: '60초 후 재시도 가능'
                },
                { status: 429 }
            );
        }

        return NextResponse.json(
            { error: '면접 질문 생성 실패' },
            { status: 500 }
        );
    }
} 