# My ATS — AI 서류 심사관

한국 구직자를 위한 AI 서류 심사 서비스입니다. 이력서와 지원 회사를 등록하면 AI가 서류를 심사하고, 면접 준비까지 도와줍니다.

> 핵심 컨셉: **"내가 이 회사에 얼마나 적합한가"** 를 알려주고, **왜 떨어졌는지**와 **면접 대비**에 집중합니다.

## 목차

- [주요 기능](#주요-기능)
- [사용 모델](#사용-모델)
- [페이지별 기능](#페이지별-기능)
- [기술 스택](#기술-스택)
- [실행 방법](#실행-방법)
- [추가 개발 계획](#추가-개발-계획)

## 주요 기능

| 기능 | 내용 |
|---|---|
| 이력서 관리 | 리치 텍스트 작성, PDF·Word 업로드, 맞춤법 검토, 커리어 분석(NCS 직무·수준, 연봉 가이드), 논문 정보 분석, PDF 출력 |
| 음성 자기소개서 | 녹음으로 경험을 자유롭게 말하면 STT로 받아 적어 자기소개서로 정리 |
| 지원 회사 관리 | 직접 입력, 채용 공고 URL 가져오기, 사람인 공고 자동 수집, AI 기업 추천 |
| AI 서류 심사 | 이력서와 회사를 매칭해 다차원 점수 산출, GitHub·포트폴리오 분석, 직무 문장 유사도, 다중 모델 심사 의견 |
| AI 면접 연습 | 이력서·공고·심사 결과를 바탕으로 질문 생성, 답변 피드백 반복 |

### 현재 구현 상태
- 한국어 기반으로 동작합니다.
- 스캔 PDF·이미지 공고용 **OCR 기능은 들어가 있지만 정확도가 높지 않습니다**. 약 5%의 오인식률을 감안할 때 실제로 효과가 있을지 검토 중입니다.
- 녹음으로 경험을 나열하면 자기소개서 형태로 정리되는 기능이 들어가 있습니다.

## 사용 모델

모든 텍스트 AI는 **OpenAI 호환 API** 하나(키·주소 공용)를 쓰고, 역할마다 모델만 바꿉니다. 역할 모델을 비워 두면 기본 모델을 씁니다.
모델은 [관리자 페이지](#관리자-전용)의 AI 설정에서 바꾸며, DB `settings` 테이블에 저장됩니다. 키·주소를 설정하지 않으면 `.env`의 `AI_INTEGRATIONS_OPENAI_*` 값을 씁니다 ([.env.example](.env.example)).
설정 로직은 [`lib/openai.ts`](artifacts/api-server/src/lib/openai.ts)에 있습니다.

| 역할 | 기본 모델 | 설정 키 | 쓰이는 곳 |
|---|---|---|---|
| **심사 (screening)** — 기본 모델 | `gpt-5.6-luna` | `ai_model` | [서류 심사·불합격 원인 리포트](artifacts/api-server/src/routes/analyses.ts), [커리어 분석·논문 검증](artifacts/api-server/src/routes/career-analysis.ts), [음성 자소서 작성](artifacts/api-server/src/routes/cover-letter.ts) |
| **면접 (interview)** | 기본 모델 | `ai_model_interview` | [면접 질문 생성·답변 평가·꼬리 질문·실시간 면접](artifacts/api-server/src/routes/interviews.ts) |
| **경량 (light)** | 기본 모델 | `ai_model_light` | [맞춤법 검토](artifacts/api-server/src/routes/spellcheck.ts), [이력서 파일 구조화](artifacts/api-server/src/routes/resume-upload.ts), [기업 추천·공고 수집](artifacts/api-server/src/routes/companies.ts), [공고 일정 추출](artifacts/api-server/src/lib/posting-dates.ts), [자소서 녹음용 질문](artifacts/api-server/src/routes/cover-letter.ts) |
| **비전 (vision)** | 기본 모델 | `ai_model_vision` | [이미지·스캔 공고 OCR](artifacts/api-server/src/lib/vision-ocr.ts) (이미지 입력을 지원하는 모델이어야 함) |
| **임베딩** | `text-embedding-3-small` | `ai_embedding_model` | [직무 문장 유사도](artifacts/api-server/src/lib/similarity.ts) (OpenAI가 아닌 서버에서는 설정한 경우만 사용) |
| **음성 인식 (STT)** | `gpt-4o-mini-transcribe` | `ai_stt_model` | [음성 자소서·면접 음성 답변 받아쓰기](artifacts/api-server/src/lib/audio-transcription.ts) |
| **보조 심사 모델 2·3** | 없음 (선택) | `ai2_*`, `ai3_*` | [다중 모델 심사 의견](artifacts/api-server/src/routes/analyses.ts) — 주 모델과 별도로 의견을 받아 비교 |
| **예비 모델** | 없음 (선택) | `ai_fallback_models` | 모델이 5xx를 내면 최대 3개까지 차례로 재시도 ([`openai.ts`](artifacts/api-server/src/lib/openai.ts)) |

AI 외부 서비스·브라우저 모델:

| 모델 | 용도 | 위치 |
|---|---|---|
| [Mistral OCR](https://docs.mistral.ai/capabilities/document_ai/basic_ocr/) (`mistral-ocr-latest`) | PDF·이미지 OCR 우선 사용. `MISTRAL_API_KEY`가 없거나 실패하면 비전 모델로 대체 | [`lib/mistral-ocr.ts`](artifacts/api-server/src/lib/mistral-ocr.ts) |
| [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) | 면접 중 카메라 자세·시선 분석. 영상은 브라우저에서만 처리하고 서버로 보내지 않음 | [`lib/face-tracker.ts`](artifacts/job-doc-check/src/lib/face-tracker.ts) |
| 브라우저 음성 합성 (Web Speech API) | 실시간 면접에서 면접관 질문 읽어주기 | [`lib/live-interview.ts`](artifacts/job-doc-check/src/lib/live-interview.ts) |

> **호출 제한:** AI 서버가 키당 동시 요청 한도를 넘으면 차단하므로, 모든 AI 호출은 프로세스 공용 대기열을 거쳐 동시에 `AI_MAX_CONCURRENCY`(기본 1)개까지만 보냅니다. 차단 응답(`security_policy_blocked`)을 받으면 `AI_BLOCK_COOLDOWN_MS`(기본 5분) 동안 호출을 멈춥니다. 관리자는 사이드바의 [AI 요청 모니터](#관리자-전용)에서 이 상태를 볼 수 있습니다.

## 페이지별 기능

경로를 누르면 해당 페이지 소스로 이동합니다. 왼쪽 메뉴 구성은 [`app-shell.tsx`](artifacts/job-doc-check/src/components/layout/app-shell.tsx), 라우팅은 [`App.tsx`](artifacts/job-doc-check/src/App.tsx)에 있습니다.

### 공개 페이지

| 경로 | 기능 |
|---|---|
| [`/`](artifacts/job-doc-check/src/pages/landing.tsx) | 서비스 소개 랜딩 페이지 |
| [`/login`](artifacts/job-doc-check/src/pages/login.tsx) · [`/register`](artifacts/job-doc-check/src/pages/register.tsx) | 로그인·회원가입 (소속 기관 선택) — API: [`auth.ts`](artifacts/api-server/src/routes/auth.ts) |

### 로그인 후 페이지

| 경로 | 기능 | API |
|---|---|---|
| [`/dashboard`](artifacts/job-doc-check/src/pages/dashboard.tsx) | 등록 이력서·지원 회사·심사 횟수·합격률 요약, 최근 심사·면접 | [`dashboard.ts`](artifacts/api-server/src/routes/dashboard.ts) |
| [`/resumes`](artifacts/job-doc-check/src/pages/resumes.tsx) | 이력서 목록, PDF·Word 업로드 후 AI 구조화 | [`resumes.ts`](artifacts/api-server/src/routes/resumes.ts), [`resume-upload.ts`](artifacts/api-server/src/routes/resume-upload.ts) |
| [`/resumes/:id`](artifacts/job-doc-check/src/pages/resume-detail.tsx) | 리치 텍스트 편집, 맞춤법 검토, 커리어 분석(NCS 직무·수준, 연봉 가이드, 논문 검증), PDF 출력 | [`spellcheck.ts`](artifacts/api-server/src/routes/spellcheck.ts), [`career-analysis.ts`](artifacts/api-server/src/routes/career-analysis.ts) |
| [`/profile`](artifacts/job-doc-check/src/pages/profile-items.tsx) | 자격증·프로젝트·공모전 등 이력 항목을 한 곳에서 관리하고 이력서에 골라 넣기 | [`profile-items.ts`](artifacts/api-server/src/routes/profile-items.ts) |
| [`/companies`](artifacts/job-doc-check/src/pages/companies.tsx) | 지원 회사 직접 입력, 채용 공고 URL 가져오기, 사람인 공고 수집, AI 기업 추천 | [`companies.ts`](artifacts/api-server/src/routes/companies.ts), [`company-posting.ts`](artifacts/api-server/src/routes/company-posting.ts) |
| [`/companies/:id`](artifacts/job-doc-check/src/pages/company-detail.tsx) | 회사·공고 상세, 공고에서 마감·발표·면접 일정 추출 | [`companies.ts`](artifacts/api-server/src/routes/companies.ts) |
| [`/schedule`](artifacts/job-doc-check/src/pages/schedule.tsx) | 지원 일정 캘린더, 3일 안의 일정 메뉴 배지·브라우저 알림 | [`schedule-alerts.ts`](artifacts/job-doc-check/src/lib/schedule-alerts.ts) |
| [`/analyses`](artifacts/job-doc-check/src/pages/analyses.tsx) · [`/analyses/new`](artifacts/job-doc-check/src/pages/analysis-new.tsx) | AI 서류 심사 목록·새 심사 요청 (이력서 × 회사) | [`analyses.ts`](artifacts/api-server/src/routes/analyses.ts) |
| [`/analyses/:id`](artifacts/job-doc-check/src/pages/analysis-detail.tsx) | 심사 결과 보고서: 다차원 점수와 근거, 불합격 예상 원인, 직무 유사도, 보조 모델 의견, 성장 계획 | [`analyses.ts`](artifacts/api-server/src/routes/analyses.ts), [`growth-plan.ts`](artifacts/api-server/src/lib/growth-plan.ts) |
| [`/interviews`](artifacts/job-doc-check/src/pages/interviews.tsx) · [`/interviews/new`](artifacts/job-doc-check/src/pages/interview-new.tsx) | 면접 연습 목록·새 면접 생성 (이력서·공고·심사 결과 기반 질문) | [`interviews.ts`](artifacts/api-server/src/routes/interviews.ts) |
| [`/interviews/:id`](artifacts/job-doc-check/src/pages/interview-detail.tsx) | 답변 작성·음성 답변, 피드백과 꼬리 질문, 말버릇·카메라 자세 분석, 종합 평가 | [`interviews.ts`](artifacts/api-server/src/routes/interviews.ts) |
| [`/interviews/:id/live`](artifacts/job-doc-check/src/pages/interview-live.tsx) | 실시간 대화형 AI 모의 면접 (질문 음성 읽기 + 음성 답변, 카메라 자세·시선 분석) | [`interviews.ts`](artifacts/api-server/src/routes/interviews.ts) |
| [`/cover-letter`](artifacts/job-doc-check/src/pages/cover-letter.tsx) | 음성 자기소개서: 안내 질문에 녹음으로 답하면 받아 적어 자기소개서로 정리 | [`cover-letter.ts`](artifacts/api-server/src/routes/cover-letter.ts) |
| 녹음 전 [마이크·음성 인식 테스트](artifacts/job-doc-check/src/components/audio/mic-check-dialog.tsx) | 실시간 면접·음성 자소서의 첫 녹음 전에 샘플 문장을 읽게 해 인식 정확도와 놓친 글자를 보여 줌. 건너뛰기·"다음부터 건너뛰기" 가능, 버튼으로 언제든 다시 테스트 | [`speech-check.ts`](artifacts/api-server/src/routes/speech-check.ts) |
| [`/subscription`](artifacts/job-doc-check/src/pages/subscription.tsx) | 구독 플랜(Free·베이직·프리미엄) 확인·변경, 월 심사 한도 | [`subscription.ts`](artifacts/api-server/src/routes/subscription.ts) |

### 관리자 전용

`.env`의 `ADMIN_EMAILS`에 등록된 계정으로 로그인하거나, 관리자 아이디로 [`/admin/login`](artifacts/job-doc-check/src/pages/admin/login.tsx)에서 로그인하면 쓸 수 있습니다.

| 위치 | 기능 | API |
|---|---|---|
| [`/admin`](artifacts/job-doc-check/src/pages/admin/index.tsx) | 사용자·플랜 현황, 토큰 사용량·비용, 기관 관리, AI 설정(키·주소·역할별 모델·보조 모델), AI 연결 점검, 알림 전송 상태, 최저임금 설정 | [`admin.ts`](artifacts/api-server/src/routes/admin.ts) |
| 사이드바 [AI 요청 모니터](artifacts/job-doc-check/src/components/layout/ai-usage-widget.tsx) | 10초마다 갱신: 차단 상태·남은 시간, 진행·대기 요청 수, 최근 30분 분당 요청 그래프, 최근 1시간 요청·오류·거절·평균 응답 시간·토큰 | `GET /api/admin/ai-usage` ([`ai-usage-monitor.ts`](artifacts/api-server/src/lib/ai-usage-monitor.ts)) |

## 기술 스택

- **프론트엔드**: React, Vite, Tailwind CSS, shadcn/ui, TanStack Query (`artifacts/job-doc-check`)
- **백엔드**: Express 5, express-session, node-cron (`artifacts/api-server`)
- **DB**: PostgreSQL + Drizzle ORM (`lib/db`)
- **AI**: OpenAI 호환 API (역할별 모델 + 보조 심사 모델), Mistral OCR, MediaPipe — 자세한 내용은 [사용 모델](#사용-모델)
- **모노레포**: pnpm workspace, TypeScript strict

```
artifacts/api-server/     # REST API 백엔드
artifacts/job-doc-check/  # 웹 프론트엔드
lib/db/                   # DB 스키마·클라이언트
lib/api-client-react/     # 프론트엔드 API 훅 (수동 관리)
docs/                     # 시스템·아키텍처·Docker·VS Code 문서
```

## 실행 방법

```bash
pnpm install
cp .env.example .env            # 환경 변수 설정
cd lib/db && pnpm run push      # DB 마이그레이션
pnpm --filter @workspace/api-server run dev
pnpm --filter @workspace/job-doc-check run dev
```

Windows에서 바로 실행하려면 `dev-windows.bat`을 사용하세요. 처음 설정 방법은 [docs/WINDOWS.md](docs/WINDOWS.md)에 있습니다.

Docker 실행은 [docs/DOCKER.md](docs/DOCKER.md), HTTPS 호스팅(도메인 인증서·Cloudflare Tunnel·휴대폰 녹음 테스트)은 [docs/HTTPS.md](docs/HTTPS.md), VS Code 환경은 [docs/VS_CODE.md](docs/VS_CODE.md)를 참고하세요. 자세한 구조는 [docs/SYSTEM.md](docs/SYSTEM.md)와 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)에 있습니다.

### 테스트 품질 기록

테스트를 실행하면 기능별 **정확도**(최근 실행 통과율)와 **신뢰성**(같은 코드로 반복 실행해도 매번 통과한 비율)이 업데이트 번호별로 [docs/test-metrics](docs/test-metrics/README.md)에 자동 기록됩니다. 업데이트 번호는 커밋 제목 `Update N`에서 읽고, 커밋 전 변경은 다음 번호로 기록합니다.

```bash
pnpm test                          # 한 번 실행 (자동 기록)
pnpm run test:metrics              # 3회 반복 실행해 신뢰성 측정
pnpm run test:metrics -- --runs 5 --only api-server
```

테스트 파일과 기능의 연결은 [`scripts/test-metrics/features.mjs`](scripts/test-metrics/features.mjs)에서 관리합니다. 기록을 끄려면 `TEST_METRICS=0`, CI에서 켜려면 `TEST_METRICS=1`을 설정하세요.

### AI 정확도 평가 (Hugging Face 검증 데이터)

실제 AI 기능을 Hugging Face 공개 검증 데이터의 정답과 비교해 채점하고, 같은 문서에 업데이트별로 기록합니다. 실제 API를 호출해 비용이 들기 때문에 `pnpm test`와 분리되어 있습니다.

| 기능 | 평가 대상 코드 | 데이터 | 점수 | 기본 표본 |
|---|---|---|---|---:|
| 음성 인식 | [`transcribeUploadDetailed`](artifacts/api-server/src/lib/audio-transcription.ts) | [google/fleurs](https://huggingface.co/datasets/google/fleurs) `ko_kr` validation | 문자 정확도 (1−CER) | 100 |
| 이미지 OCR | [`ocrImageBuffer`](artifacts/api-server/src/lib/vision-ocr.ts) | [Jiwon-Kang/OCR-Synthetic-Rendered-Korean-200K](https://huggingface.co/datasets/Jiwon-Kang/OCR-Synthetic-Rendered-Korean-200K) validation | 문자 정확도 (1−CER) | 100 |
| 맞춤법 검토 | [`spellcheckTexts`](artifacts/api-server/src/lib/spellcheck.ts) | [jaban/err_spelling_kor](https://huggingface.co/datasets/jaban/err_spelling_kor) val | 정답 문장 일치율, 오류 감소율 | 300 |
| 직무 문장 유사도 | [`jobSimilarityScore`](artifacts/api-server/src/lib/similarity.ts) | [klue/klue](https://huggingface.co/datasets/klue/klue) `sts` validation | 사람 평가와의 피어슨·스피어만 상관 | 519 (전체) |

```bash
pnpm run eval                      # 모든 평가 1회
pnpm run eval -- --runs 3          # 3회 반복해 점수 평균 ± 표준편차(AI 응답의 흔들림) 기록
pnpm run eval -- --only stt        # 평가 하나만 (stt, ocr, spellcheck, similarity)
EVAL_SAMPLES=20 pnpm run eval      # 표본 수를 모든 평가에 일괄 지정 (빠른 확인용)
```

**결과를 믿을 수 있게 하는 장치**
- **95% 신뢰구간**: 점수마다 부트스트랩 신뢰구간을, 호출 성공률에는 윌슨 신뢰구간을 붙입니다. 업데이트 간 점수 변화는 두 구간이 겹치지 않을 때만 ▲/▼(의미 있는 변화)로, 겹치면 ≈(우연일 수 있음)로 표시합니다.
- **평가 설정 지문**: 모델 · AI 서버 · 평가 대상 코드(프롬프트 포함) · 데이터 · 표본 수를 묶은 해시를 남깁니다. 설정이 같으면 점수 차이는 AI의 흔들림, 다르면 설정 변경의 영향(⚙)으로 구분합니다. 반복 통계는 같은 설정끼리만 모읍니다.
- **무효 회차**: AI 서버 차단으로 중단됐거나 호출 성공률이 90%(`EVAL_MIN_SUCCESS`) 미만인 회차는 점수·통계·추이에서 빼고 횟수만 남깁니다.
- **AI 서버 차단 보호**: 평가는 개발 서버와 차단 상태(쉬는 시간)를 공유합니다. 차단 중이면 시작하지 않고, 평가 중 차단되면 즉시 멈춥니다. 이 AI 서버는 키당 동시 요청이 2개가 되면 차단하므로, **평가하는 동안에는 개발 서버에서 AI 기능을 쓰지 마세요.**

- 루트 `.env`를 읽고, DB에 연결되면 관리자 AI 설정(모델)을 그대로 씁니다. 키가 없는 평가는 건너뛴 이유와 함께 기록됩니다.
- 표본은 검증 세트 전체에서 고르게 뽑은 같은 행을 매번 써서 업데이트끼리 비교할 수 있고, 받은 데이터는 `artifacts/api-server/.eval-cache/`에 저장됩니다(커밋 안 함). 비공개 데이터셋은 `HF_TOKEN`을 설정하세요.
- 평가 코드는 [`artifacts/api-server/src/evals`](artifacts/api-server/src/evals)에 있습니다.

## 추가 개발 계획

**1. 불합격 원인 분석** — 왜 떨어졌는지 예상되는 이유를 짚어주는 것을 핵심 기능으로 삼습니다.
- 불합격 예상 원인 리포트, 점수 산출 근거 시각화("왜 이 점수가 나왔나?")
- 회사가 실제로 보는 기준 반영: 논문 등급과 저자 순서(1저자/2저자) 평가, AI 작성 문장 탐지, 장기 근속 가능성 판단
- 단순히 스펙을 높이라고 하기보다, 지원자의 강점을 회사에 맞춰 어필하는 방향으로 피드백

**2. 면접 대비 강화**
- 꼬리 질문, 음성 답변 지원
- 실시간 대화형 AI 모의 면접

**3. 지원 관리 편의 기능**
- 자격증·프로젝트·공모전 항목 추가, 회사마다 다른 이력서 기재 항목 통합 관리
- 캘린더 일정 관리와 전형 결과 발표일 알림
- 영어 이력서 판독, 모바일 환경 지원

**개발 원칙**
- 토큰 비용을 고려해 모델 5개 정도를 역할별로 나눠 사용합니다.
- 클라우드 환경에 배포해 바로 테스트해 볼 수 있게 할 예정입니다.
- 코드는 자유롭게 바꿔도 되고, 기능이 겹쳐도 괜찮습니다. 불합격 원인과 면접 대비 두 가지 컨셉에 집중합니다.
