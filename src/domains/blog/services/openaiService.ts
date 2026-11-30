import 'server-only';
import OpenAI from 'openai';
import type { ChatCompletionCreateParamsStreaming } from 'openai/resources/chat/completions';

const model = 'gpt-4.1-mini';
let client: OpenAI | undefined;

class BlogGenerationError extends Error {
    constructor(readonly status?: number) {
        super('블로그 콘텐츠 생성에 실패했습니다.');
    }
}

function getClient() {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) throw new BlogGenerationError();
    return client ??= new OpenAI({
        apiKey,
        baseURL: 'https://api.openai.com/v1',
        logLevel: 'off',
        timeout: 45_000,
        maxRetries: 0,
    });
}

function request(prompt: string, maxCompletionTokens: number) {
    return {
        model,
        messages: [{ role: 'user' as const, content: prompt }],
        max_completion_tokens: maxCompletionTokens,
        store: false,
    };
}

export async function generateBlogJson(prompt: string, maxTokens: number, signal: AbortSignal) {
    try {
        const response = await getClient().chat.completions.create({
            ...request(prompt, maxTokens),
            response_format: { type: 'json_object' },
        }, { signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]) });
        const choice = response.choices[0];
        const text = choice?.message.content;
        if (choice?.finish_reason !== 'stop' || !text?.trim()) throw new BlogGenerationError();
        return JSON.parse(text) as Record<string, unknown>;
    } catch (error) {
        throw new BlogGenerationError(error instanceof OpenAI.APIError ? error.status : undefined);
    }
}

export async function* streamBlogText(
    prompt: string,
    maxTokens: number,
    signal: AbortSignal,
    responseFormat?: ChatCompletionCreateParamsStreaming['response_format'],
) {
    try {
        const stream = await getClient().chat.completions.create({ ...request(prompt, maxTokens), stream: true, response_format: responseFormat }, { signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]) });
        let finished = false;
        let hasText = false;
        for await (const chunk of stream) {
            const choice = chunk.choices[0];
            const text = choice?.delta.content;
            if (text) {
                hasText ||= Boolean(text.trim());
                yield text;
            }
            if (choice?.finish_reason === 'stop') finished = true;
        }
        if (!finished || !hasText) throw new BlogGenerationError();
    } catch (error) {
        throw new BlogGenerationError(error instanceof OpenAI.APIError ? error.status : undefined);
    }
}

export async function* generateInsightStream(title: string, text: string, signal: AbortSignal) {
    const prompt = `
당신은 기술 블로그 글을 소개하는 편집자입니다.
아래 기술 블로그의 '제목'과 '원문'을 바탕으로, 글에서 얻을 수 있는 핵심 인사이트를 간결하게 요약하여,
이 글을 독자가 읽어야 하는 이유를 설명해 주세요.

## 작성 기준 
- 글의 '문제 정의'나 '기술적 고민'이 잘 드러난 부분이 있다면 꼭 언급해주세요.
- 기술적으로 흥미로운 내용이 있으면 설명해주세요.
- 너무 평범하거나 상투적인 요약은 피합니다.
- 글의 마지막 문장에 이 글을 읽고 어떤 지식, 시야, 실전 노하우를 얻을 수 있는지 설명해 주세요.

## 출력 형식
- 2~3줄 내외의 간결하고 자연스러운 한국어 문장
  - 마크다운 형식을 지원합니다
  - 글의 맥락상 중요한 내용이거나 프로그래밍 키워드는 **볼드**로 강조하여 나타냅니다. (각 센션별로 최소 2개 이상) 
- 형식적인 인사말이나 불필요한 도입부 없이 곧바로 요약 내용만 작성

### 📥 입력 데이터
제목: ${title}

원문: ${text}
`;

    yield* streamBlogText(prompt, 700, signal);
}
