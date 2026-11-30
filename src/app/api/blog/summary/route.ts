import { prepareBlogGeneration } from '@/domains/blog/services/blogGenerationRequest';
import { NextRequest, NextResponse } from 'next/server';
import { streamBlogText } from '@/domains/blog/services/openaiService';
import { updateAnalyzedInfo } from '@/domains/blog/services/analyzedInfoService';
export async function POST(request: NextRequest) {
    console.log('🚨🚨🚨 [Summary API] ===== API 호출 시작 =====');

    try {
        const prepared = await prepareBlogGeneration(request, 'summary');
        if (prepared instanceof Response) return prepared;
        const { title, text, toc, keywords, documentId } = prepared;

        // Older cached articles may store TOC entries as { id, title }.
        const tocTitles = toc.map((entry: string | { title: string }, index) =>
            `${index + 1}. ${typeof entry === 'string' ? entry : entry.title}`);

        const summaryPrompt = `
당신은 프로그래밍 강사 입니다.
기술 블로그의 '제목', '원문', '목차', '프로그래밍 키워드'를 바탕으로 학습에 최적화된 요약을 생성해야 합니다.

#### 📋 내용 구성
- 제공된 목차 구조를 정확히 따라 각 섹션별로 요약하여 학생이 핵심 내용을 쉽게 이해할 수 있도록 'contents(요약문 리스트)'를 작성합니다.
- 아래 제공된 **목차 순서**를 정확히 따라 **모든 목차**를 다뤄야 합니다.
- contents는 리스트로 구성되어 있지만 각 항목은 **이어지는 문장**으로 구성되어 단계별로 유저가 핵심 내용을 이해할 수 있는 서술현 문장으로 구성하니다.
  + 단순한 나열식("첫 번째 문장, 두 번째 문장...")이 아니라 설명 흐름이 자연스럽게 이어지도록 **앞뒤 맥락을 자연스럽게 이어** 지도록 구성합니다.
  + 각 내용은 경어체(존댓말)을 사용해 하되, **바로 학생에게 설명**한는듯이 설명하는 주체가 되어 1-2문장으로 서술 합니다.
  + 다시 강조하지만 contents 리스트의 각 문장들을 서로 설명의 흐름이 이어지는 맥락으로 구성하여 프로그래밍 개념을 설명해야됩니다.
  
- 각 목차 내용은 3-7개의 핵심 포인트로 구성합니다.



#### 📝 마크다운 형식
- 각 목차는 \`##(목차제목)\` 형식의 헤더로 시작합니다.
- 목차 아래 내용은 \`- 항목\` 형식의 리스트로 구성합니다.
- 글의 맥락상 중요한 내용이거나 프로그래밍 키워드는 **볼드**로 강조하여 나타냅니다. (각 센션별로 최소 2개 이상) 
- 필요 시 \`\`\`dart / \`\`\`ts 등의 마크다운 코드 스니펫을 적극 사용합니다.
- 목차별로 하단 부분에는 아래와 같은 형식이 필요에 따라 구성될 수 있습니다.
   - 주의사항: 글에서 독자에게 경고하는 부분이 있으면 \`> **⚠️ 주의** : (관련 내용)\` 형태로 강조
   - 팁: 글에서 강조하거나 추가적으로 알아두면 좋은 내용이 있으면 \`> **💡 팁** : (관련 내용)\` 형태로 강조

#### 🔗 키워드 연결
- 요약 내용에 '프로그래밍 키워'드 목록에 있는 단어가 있으면 동일한 용어로 \`[키워드]\` 형식으로 표기합니다.
- 전달 받은 '프로그래밍 키워드'와 동일한 문자열로 구성합니다.
- 전달 받지 않는 '프로그래밍 키워드'는 해당 형식으로 표기를 하지 않습니다.

### 📥 입력 데이터

**제목:** ${title}

**📋 목차 (이 순서대로 섹션을 구성하세요):**
${tocTitles.join('\n')}

**🔑 프로그래밍 키워드 :**
${keywords && keywords.length > 0
                ? keywords.map((keyword: { keyword: string; description: string }) => `- [${keyword.keyword}]: ${keyword.description}`).join('\n')
                : '키워드가 제공되지 않았습니다.'
            }

**📄 원문:**
${text}

### 📤 출력 형식
위 목차 순서를 정확히 따라 구조화된 마크다운 형식으로 응답해주세요. 
**모든 목차 항목을 빠뜨리지 말고 포함해야 합니다.**

**예시 형식:**
\`\`\`
## 🎯 첫 번째 목차

- [핵심키워드]는 **중요한 개념**으로서 시스템의 성능을 좌우합니다.
- \`\`\`ts코드예시\`\`\`를 통해 실제 구현 방법을 확인할 수 있습니다.
- [다른키워드]와의 연관성을 이해하는 것이 중요합니다.
.... 

## (두 번째 목차)
....
\`\`\`
`;

        console.log('📋 [Summary API] 원본 목차:', toc);
        console.log('📋 [Summary API] 처리된 목차:', tocTitles);
        console.log('🔑 [Summary API] 사용된 키워드:', keywords.map((k: { keyword: string }) => k.keyword));

        // 목차 처리 과정 상세 로그
        console.log('🔄 [Summary API] 목차 처리 과정:');
        tocTitles.forEach((title: string, index: number) => {
            console.log(`   ${index + 1}. ${title}`);
        });

        // 키워드 처리 과정 상세 로그
        console.log('🔄 [Summary API] 키워드 처리 과정:');
        keywords.forEach((keyword: { keyword: string; description: string }, index: number) => {
            console.log(`   ${index + 1}. [${keyword.keyword}]: ${keyword.description}`);
        });

        // 프롬프트 전문을 로그로 출력 (디버깅용)

        console.log('🚀 [Full Summary] 전체 요약 스트리밍 시작');

        // 스트리밍 응답 생성
        const encoder = new TextEncoder();
        let accumulatedContent = ''; // 전체 요약 내용을 누적하기 위한 변수

        const stream = new ReadableStream({
            async start(controller) {
                try {
                    console.log('🔄 [Full Summary] 스트림 처리 시작');

                    // 스트림 처리
                    for await (const chunkText of streamBlogText(summaryPrompt, 4500, request.signal)) {
                        if (chunkText) {
                            console.log('📨 [Full Summary] 청크 수신:', {
                                chunkLength: chunkText.length
                            });

                            // 전체 내용 누적
                            accumulatedContent += chunkText;

                            controller.enqueue(encoder.encode(chunkText));
                        }
                    }

                    console.log('✅ [Full Summary] 스트림 완료');

                    // documentId가 있으면 자동 저장
                    if (documentId && accumulatedContent.trim()) {
                        console.log('💾 [Summary API] 자동 저장 시작');
                        try {
                            const saveResult = await updateAnalyzedInfo(documentId, {
                                summary: accumulatedContent.trim()
                            });

                            if (saveResult.success) {
                                console.log('✅ [Summary API] 자동 저장 성공:', saveResult.documentPath);
                            } else {
                                console.error('❌ [Summary API] 자동 저장 실패:', saveResult.error);
                            }
                        } catch (saveError) {
                            console.error('❌ [Summary API] 자동 저장 오류:', saveError);
                            // 저장 실패해도 스트림은 정상 완료 처리 (저장은 부가 기능)
                        }
                    }

                    controller.close();
                } catch (error: any) {
                    console.error('❌ [Full Summary] 스트림 오류:', error);

                    controller.error(error);
                }
            },
        });

        return new Response(stream, {
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });

    } catch (error) {
        console.error('❌ [Full Summary API] 오류:', error);
        return NextResponse.json(
            { error: '요약 생성 중 오류가 발생했습니다.' },
            { status: 500 }
        );
    }
} 