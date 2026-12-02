'use client';

import { Gap } from "@/components/gap/Gap.tsx";
import ContentHeader from "./components/ContentHeader/ContentHeader.tsx";
import { containerVariants, errorContainer, errorDetailText } from "./Content.css.ts";
import { useInsightStream } from "@/domains/blog/hooks/useInsightStream";
import { useBlogBasicInfo } from "@/domains/blog/providers/BlogBasicInfoProvider";
import { useEffect, Suspense, lazy, useState } from "react";
import { isMobileDevice } from "@/utils/clientUtils";

import { InsightSectionViewLoader } from "./components/Insight/InsightSectionView.tsx";
import SectionLoader from "@/components/loading/SectionLoader/SectionLoader.tsx";

// 비필수 컴포넌트들을 지연 로딩으로 변경 (초기 번들 크기 감소)
const InsightSectionView = lazy(() => import("./components/Insight/InsightSectionView.tsx").then(module => ({ default: module.InsightSectionView })));
const QuestionSectionView = lazy(() => import("./components/Question/QuestionSectionView.tsx").then(module => ({ default: module.QuestionSectionView })));
const SummarySectionView = lazy(() => import("./components/Summary/SummarySectionView.tsx").then(module => ({ default: module.SummarySectionView })));


export default function Content() {
    // BlogBasicInfoProvider에서 데이터와 상태 가져오기
    const { state } = useBlogBasicInfo();

    // 환경별 스타일 적용
    const [isMobile, setIsMobile] = useState(false);

    useEffect(() => {
        setIsMobile(isMobileDevice());
    }, []);

    const containerClass = isMobile ? containerVariants.mobile : containerVariants.pc;

    // 인사이트 스트림 상태
    const { state: insightState, startStreaming: startInsightStreaming } = useInsightStream();

    // 블로그 데이터가 준비되면 인사이트 스트리밍 시작
    useEffect(() => {
        if (state.status === 'success' && insightState.status === 'idle') {
            const { title, content } = state.data;

            if (process.env.NODE_ENV === 'development') {
                console.log('⚡ [Content] 인사이트 스트리밍 시작:', {
                    title: title.substring(0, 50) + '...',
                    contentLength: content.length,
                    insightState: insightState.status
                });
            }

            startInsightStreaming({
                title: title,
                text: content
            });
        }
    }, [state, insightState.status, startInsightStreaming]);

    // 로딩 상태 표시
    if (state.status === 'loading') {
        return (
            <section className={containerClass}>
                <div role="status" aria-label="블로그 불러오는 중">
                    <SectionLoader />
                </div>
            </section>
        );
    }

    // 에러 상태 표시
    if (state.status === 'error') {
        return (
            <section className={containerClass}>
                <div className={errorContainer}>
                    <span>⚠️</span>
                    <span>블로그 로딩 중 오류가 발생했습니다.</span>
                    <span className={errorDetailText}>
                        {state.error}
                    </span>
                    <button type="button" onClick={() => window.location.reload()}>다시 시도</button>
                </div>
            </section>
        );
    }

    // 정상적인 콘텐츠 렌더링 (state.status === 'success')
    return (
        <section className={containerClass}>
            <ContentHeader />
            <Gap size={24} />

            {/* 지연 로딩된 컴포넌트들을 Suspense로 감싸기 */}
            <Suspense fallback={<InsightSectionViewLoader />}>
                <InsightSectionView streamState={insightState} />
            </Suspense>

            <Gap size={20} />

            <Suspense fallback={<SectionLoader />}>
                <QuestionSectionView />
            </Suspense>

            <Gap size={24} />

            <Suspense fallback={<SectionLoader />}>
                <SummarySectionView />
            </Suspense>
        </section>
    );
}   