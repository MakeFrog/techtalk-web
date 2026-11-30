import { prepareBlogGeneration } from '@/domains/blog/services/blogGenerationRequest';
import { NextRequest, NextResponse } from 'next/server';
import { generateBlogJson } from '@/domains/blog/services/openaiService';
import { updateAnalyzedInfo } from '@/domains/blog/services/analyzedInfoService';


export async function POST(request: NextRequest) {
    try {
        console.log('🔍 [TOC API] 요청 시작');

        const prepared = await prepareBlogGeneration(request, 'toc');
        if (prepared instanceof Response) return prepared;
        const { title, text, documentId } = prepared;

        const jsonExample = `{
  "toc": [
    "(이모지) (목차1)",
    "(이모지) (목차2)"
  ]
}`;

        const tocPrompt = `
당신은 프로그래밍 강사입니다.
주어진 기술 블로그의 '제목'과 '원문' 내용'을 바탕으로 학생들이 쉽게 학습할 수 있도록 최종 출력 형식에 맞게 **목차**를 생성해야 합니다.

### 목차
- 원문 글의 내용의 흐름과 상관없이 학생이 글을 체계적으로 학습할 수 있도록 논리적인 순서로 목차를 구성합니다.
- 각 목차는 필요에 따라 원문 글에서 다루고 있는 **문제 정의**, **기술적인 고민**, **해결 방법**에 대한 흐름을 적절히 포함할 수 있도록 합니다.
- 각 목차는 핵심 내용과 프로그래밍 개념을 명확히 드러내야 합니다.
- 아래와 같은 내용을 포함하지만 구분자('.' ':' 등)같은 구분자를 절대 사용하지 않습니다.


### 작성 규칙   
- 원문을 학습하기 좋은 구조로 재배열한 **새 목차(3~6개)** 를 만든다.
- 각 목차는은 '🏷️ 제목' 형식으로 반환한다.(이모지) (제목) 
  - 🏷️은 글 맥락에 맞는 단일 이모지(🎯🖱️⚙️📱 등)  


### 출력 형식
아래 JSON 형식 그대로, 설명이나 주석 없이 **JSON만** 반환해주세요.
\`\`\`json
${jsonExample}
\`\`\`

### 📥 입력 데이터
제목: ${title}
        
원문:   
${text}

### ⚠️ 중요
- 반드시 JSON 형식으로만 응답하세요.
- 다른 설명이나 텍스트는 포함하지 마세요.
`;

        console.log('🚀 [TOC API] OpenAI 호출 시작');
        const tocData = await generateBlogJson(tocPrompt, 1200, request.signal);
        const toc = tocData.toc;
        if (!Array.isArray(toc) || !toc.length || !toc.every(item => typeof item === 'string' && item.trim())) {
            throw new Error('생성 응답 형식이 올바르지 않습니다.');
        }

        // documentId가 있으면 자동 저장 (string[] 형태로 저장)
        if (documentId && tocData.toc && Array.isArray(tocData.toc)) {
            console.log('💾 [TOC API] 자동 저장 시작');
            try {
                const saveResult = await updateAnalyzedInfo(documentId, {
                    toc: toc // string[] 형태로 저장
                });

                if (saveResult.success) {
                    console.log('✅ [TOC API] 자동 저장 성공:', saveResult.documentPath);
                } else {
                    console.error('❌ [TOC API] 자동 저장 실패:', saveResult.error);
                }
            } catch (saveError) {
                console.error('❌ [TOC API] 자동 저장 오류:', saveError);
                // 저장 실패해도 응답은 정상 반환 (저장은 부가 기능)
            }
        }

        console.log('✅ [TOC API] 성공 완료, 목차 수:', toc.length);

        return NextResponse.json(tocData);
    } catch (error) {
        console.error('❌ [TOC API] 전체 오류:', error);
        console.error('❌ [TOC API] 오류 상세:', {
            name: error instanceof Error ? error.name : 'Unknown',
            message: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined
        });
        return NextResponse.json(
            { error: '목차 생성 중 오류가 발생했습니다.' },
            { status: 500 }
        );
    }
} 