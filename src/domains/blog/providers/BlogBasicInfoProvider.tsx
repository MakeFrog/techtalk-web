'use client';

import { createContext, useContext, ReactNode } from 'react';

// 블로그 기본 정보 데이터 타입
interface BlogBasicInfoData {
    title: string;
    content: string;
    thumbnailUrl?: string;
    linkUrl?: string;
    skillIds: string[];
    jobGroupIds: string[];
}

// 블로그 기본 정보 상태 타입 (Discriminated Union)
export type BlogBasicInfoState =
    | { status: 'loading' }
    | { status: 'success'; data: BlogBasicInfoData }
    | { status: 'error'; error: string };

// Context 값 타입
interface BlogBasicInfoContextValue {
    state: BlogBasicInfoState;
    documentId: string;
}

// Provider Props 타입
interface BlogBasicInfoProviderProps {
    children: ReactNode;
    state: BlogBasicInfoState;
    documentId: string;
}

// Context 생성
const BlogBasicInfoContext = createContext<BlogBasicInfoContextValue | null>(null);

export function BlogBasicInfoProvider({ children, documentId, state }: BlogBasicInfoProviderProps) {
    const contextValue: BlogBasicInfoContextValue = {
        state,
        documentId
    };

    return (
        <BlogBasicInfoContext.Provider value={contextValue}>
            {children}
        </BlogBasicInfoContext.Provider>
    );
}

/**
 * BlogBasicInfoProvider에서 제공하는 값을 사용하는 Hook
 * 
 * toss-frontend 가이드라인 준수:
 * - 불필요한 추상화 제거
 * - 단일 데이터 소스에서 직접 접근
 * - 성능 최적화 (단일 context 구독)
 */
export function useBlogBasicInfo(): BlogBasicInfoContextValue {
    const context = useContext(BlogBasicInfoContext);
    if (!context) {
        throw new Error('useBlogBasicInfo는 BlogBasicInfoProvider 내부에서만 사용할 수 있습니다.');
    }
    return context;
} 