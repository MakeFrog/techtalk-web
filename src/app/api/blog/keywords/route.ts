import { prepareBlogGeneration } from '@/domains/blog/services/blogGenerationRequest';
import { NextRequest, NextResponse } from 'next/server';
import { generateBlogJson } from '@/domains/blog/services/openaiService';
import { updateAnalyzedInfo } from '@/domains/blog/services/analyzedInfoService';


export async function POST(request: NextRequest) {
    try {
        console.log('🔍 [Keywords API] 요청 시작');

        const prepared = await prepareBlogGeneration(request, 'programming_keywords');
        if (prepared instanceof Response) return prepared;
        const { title, text, documentId } = prepared;

        const keywordsJsonExample = `{
  "keywords": [
    {
      "keyword": "(키워드)",
      "description": "(키워드 설명)"
    }
  ]
}`;

        const keywordsPrompt = `
당신은 기술 블로그 전문 요약가로서, **제목과 원문**을 바탕으로 프로그래밍 개념 키워드와 설명을 추출해야 합니다.

### 🎯 목표
- 글에서 다루는 핵심 '프로그래밍' 개념(키워드)들을 식별합니다.
- 각 개념에 대해 독자가 쉽게 이해할 수 있도록 명확한 설명을 제공합니다.

### ✅ 작성 규칙
- 글에 맥락에 따라 최대 12개 까지의 핵심 프로그래밍 개념 키워드를 추출합니다.
- 각 개념은 keyword와 description으로 구성됩니다.
- keyword는 정확한 기술 용어를 사용합니다.
- description은 1-2문장으로 개념의 핵심을 명확히 설명합니다.
- 필요에 따라 글의 맥락에서 해당 개념이 어떻게 사용되는지 포함합니다.
- 프로그래밍 개념을 나타내는 키워드만 추출하였는지 재확인 합니다.

### 📝 출력 형식
아래 JSON 형식 그대로, 설명이나 주석 없이 **JSON만** 반환해주세요.
\`\`\`json
${keywordsJsonExample}
\`\`\`

### 📥 입력 데이터
제목: ${title}

원문:   
${text}

### ⚠️ 중요
- 반드시 JSON 형식으로만 응답하세요.
- 다른 설명이나 텍스트는 포함하지 마세요.
`;

        console.log('🚀 [Keywords API] OpenAI 호출 시작');
        const keywordsData = await generateBlogJson(keywordsPrompt, 2200, request.signal);
        const keywords = keywordsData.keywords;
        if (!Array.isArray(keywords) || !keywords.length || !keywords.every(item => typeof item?.keyword === 'string' && item.keyword.trim() && typeof item?.description === 'string' && item.description.trim())) {
            throw new Error('생성 응답 형식이 올바르지 않습니다.');
        }

        // documentId가 있으면 자동 저장
        if (documentId && keywordsData.keywords && Array.isArray(keywordsData.keywords)) {
            console.log('💾 [Keywords API] 자동 저장 시작');
            try {
                const saveResult = await updateAnalyzedInfo(documentId, {
                    programming_keywords: keywordsData.keywords
                });

                if (saveResult.success) {
                    console.log('✅ [Keywords API] 자동 저장 성공:', saveResult.documentPath);
                } else {
                    console.error('❌ [Keywords API] 자동 저장 실패:', saveResult.error);
                }
            } catch (saveError) {
                console.error('❌ [Keywords API] 자동 저장 오류:', saveError);
                // 저장 실패해도 응답은 정상 반환 (저장은 부가 기능)
            }
        }

        console.log('✅ [Keywords API] 성공 완료, 키워드 수:', keywords.length);

        return NextResponse.json(keywordsData);
    } catch (error) {
        console.error('❌ [Keywords API] 전체 오류:', error);
        console.error('❌ [Keywords API] 오류 상세:', {
            name: error instanceof Error ? error.name : 'Unknown',
            message: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined
        });
        return NextResponse.json(
            { error: '프로그래밍 키워드 추출 중 오류가 발생했습니다.' },
            { status: 500 }
        );
    }
} 