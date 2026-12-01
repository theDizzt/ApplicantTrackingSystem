# 테스트 품질 기록

> 이 문서는 테스트·평가를 실행할 때마다 자동으로 다시 만들어집니다. 직접 고치지 마세요.
> 생성: [`scripts/test-metrics`](../../scripts/test-metrics) · 원본 데이터: [`updates/`](updates) · [`history.json`](history.json)

- [기능 테스트](#기능-테스트) — 기능별 테스트 통과율(정확도)과 반복 실행 안정성(신뢰성), `pnpm test`
- [AI 정확도 평가](#ai-정확도-평가) — Hugging Face 검증 데이터로 실제 AI 기능을 채점, `pnpm run eval`

## 기능 테스트

| 지표 | 계산 방법 |
|---|---|
| **정확도** | 가장 최근 실행에서 통과한 테스트 ÷ 전체 테스트 (건너뛴 테스트 제외) |
| **신뢰성** | 같은 코드 상태로 반복 실행한 모든 회차에서 매번 통과한 테스트 ÷ 전체 테스트 |
| **불안정** | 같은 코드 상태에서 통과·실패가 섞여 나온 테스트 수 |
| **반복** | 같은 코드 상태에서 실행된 횟수(기능 안에서 가장 적은 값). 1회면 신뢰성은 정확도와 같으므로 `pnpm run test:metrics`로 반복 측정하세요 |

### 최신: Update 54 (커밋 전)

기준 커밋 `3881516` · 마지막 실행 2026-12-01T12:32:05.812Z

| 기능 | 테스트 | 통과 | 실패 | 정확도 | 신뢰성 | 불안정 | 반복 | 평균 시간 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 이력서 관리 | 32 | 32 | 0 | 100.0% | 100.0% | 0 | 1회 | 1.6ms |
| 음성 자기소개서·음성 인식 | 10 | 10 | 0 | 100.0% | 100.0% | 0 | 1회 | 7.4ms |
| 지원 회사·공고 수집 | 79 | 79 | 0 | 100.0% | 100.0% | 0 | 1회 | 2.1ms |
| 지원 일정 | 10 | 10 | 0 | 100.0% | 100.0% | 0 | 1회 | 0.5ms |
| AI 서류 심사 | 27 | 27 | 0 | 100.0% | 100.0% | 0 | 1회 | 0.6ms |
| AI 면접 연습 | 74 | 74 | 0 | 100.0% | 100.0% | 0 | 1회 | 3.4ms |
| AI 호출 관리 | 35 | 14 | 21 | 40.0% | 40.0% | 0 | 1회 | 18ms |
| 관리자·구독 | 33 | 33 | 0 | 100.0% | 100.0% | 0 | 1회 | 5.3ms |
| 서버 기동·분석 도구 | 4 | 4 | 0 | 100.0% | 100.0% | 0 | 1회 | 0.7ms |
| **전체** | 304 | 283 | 21 | 93.1% | 93.1% | 0 | 1회 | 4.5ms |

#### 실패·불안정 테스트

| 기능 | 테스트 | 최근 결과 | 통과/반복 | 오류 |
|---|---|---|---:|---|
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > aggregates successful, permanent, and exhausted deliveries without sensitive data | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > alerts on a configured failure threshold and omits user data and content | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > calculates the generated/fallback ratio for the configured time window | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > detects repeated channel degradation and recovery with the default operational settings | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > does not count repeated failures during one continuous degradation as health transitions | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > does not let a stale worker remove an alert reclaimed by another worker | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > does not repeat the same alert during its cooldown | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > does not retry permanent responses and records a structured operational event | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > drops events outside the time window | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > drops old health transitions and suppresses repeated flapping events during cooldown | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > emits independent channel health visibility after consecutive failures | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > emits one recovery event on the first success after degradation | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > records one flapping event when health transitions repeatedly within the configured window | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > records retry exhaustion without logging payload or user content | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > resumes an undelivered persisted alert after monitor state is reset | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > retries network errors and 5xx responses with bounded exponential backoff | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > returns an admin-safe configured status and an explicit no-history state | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > returns before webhook delivery completes | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt generation monitor > safely removes expired alerts without sending them | 실패 | 0/1 | Assignment to constant variable. |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt PostgreSQL monitor store > rolls back a PostgreSQL clock failure without leaving event or cooldown state | 실패 | 0/1 | expected [ 'SELECT clock_timestamp() AS now' ] to deeply equal [ 'BEGIN', …(3) ] |
| AI 호출 관리 | `artifacts/api-server/src/lib/guided-prompt-monitor.test.ts` › guided prompt PostgreSQL monitor store > shares concurrent counts and cooldown state without storing user or resume data | 실패 | 0/1 | promise resolved "undefined" instead of rejecting |

### 업데이트별 추이 (정확도 / 신뢰성, 최근 2개)

| 기능 | #53 | #54 |
|---|---:|---:|
| 이력서 관리 | 97.2% / 97.2% | 100.0% / 100.0% |
| 음성 자기소개서·음성 인식 | 100.0% / 100.0% | 100.0% / 100.0% |
| 지원 회사·공고 수집 | 100.0% / 100.0% | 100.0% / 100.0% |
| 지원 일정 | 100.0% / 100.0% | 100.0% / 100.0% |
| AI 서류 심사 | 100.0% / 100.0% | 100.0% / 100.0% |
| AI 면접 연습 | 100.0% / 100.0% | 100.0% / 100.0% |
| AI 호출 관리 | 92.3% / 92.3% | 40.0% / 40.0% |
| 관리자·구독 | 100.0% / 100.0% | 100.0% / 100.0% |
| 서버 기동·분석 도구 | 100.0% / 100.0% | 100.0% / 100.0% |
| **전체** | 99.4% / 99.4% | 93.1% / 93.1% |
| 테스트 수 | 328 | 304 |

## AI 정확도 평가

Hugging Face 공개 검증 데이터의 정답과 실제 AI 기능(서비스와 같은 코드·프롬프트·모델)의 결과를 비교합니다.
표본은 검증 세트 전체에서 고르게 뽑은 같은 행을 매번 쓰므로 업데이트끼리 비교할 수 있습니다. 실제 API를 호출하므로 비용이 듭니다.

| 항목 | 뜻 |
|---|---|
| **점수 [95% CI]** | 대표 지표(0~100, 높을수록 좋음)와 부트스트랩 95% 신뢰구간. 표본을 다시 뽑아도 점수가 대체로 이 범위 안에 든다는 뜻 |
| **반복 평가** | 같은 평가 설정으로 여러 번 평가한 점수의 평균 ± 표준편차 (AI 응답의 흔들림). `pnpm run eval -- --runs 3` |
| **이전 대비** | ▲/▼ 신뢰구간이 겹치지 않는 의미 있는 변화 · ≈ 구간이 겹쳐 우연일 수 있는 차이 · ⚙ 평가 설정이 바뀜 |
| **호출 성공률** | 오류 없이 결과를 낸 표본 ÷ 전체 표본과 윌슨 95% 신뢰구간 (AI 호출 신뢰성) |
| **무효 회차** | AI 서버 차단으로 중단됐거나 호출 성공률이 90% 미만인 회차. 일부 표본만으로 낸 점수라 점수·반복 통계·추이에서 빼고 횟수만 센다 |
| **설정** | 모델 · AI 서버 · 평가 대상 코드(프롬프트 포함) 해시 · 데이터 · 표본 수를 묶은 지문. 같으면 점수 차이는 AI의 흔들림, 다르면 설정 변경의 영향 |

### 평가별 최신 결과

| 기능 | 평가 | 점수 [95% CI] | 반복 평가 | 이전 대비 | 호출 성공률 | 세부 지표 | 설정 | 데이터 (표본) | 측정 |
|---|---|---:|---|---|---:|---|---|---|---|
| 이력서 관리 | 맞춤법 검토 | **66.7** <br><sub>정답 문장 일치율</sub> | 1회 | 첫 측정 | 100.0% | 교정 전 CER 0.1644, 교정 후 CER 0.0548, 오류 감소율 0.6667, 평균 ms 2211 | gemma-4-31b | [jaban/err_spelling_kor](https://huggingface.co/datasets/jaban/err_spelling_kor) val (3) | Update 54 |
| 음성 자기소개서·음성 인식 | 음성 받아쓰기 | **95.3** <br><sub>문자 정확도 (1-CER)</sub> | 1회 | 첫 측정 | 100.0% | CER 0.0467, 평균 ms 1029, 처리시간/음성길이 0.08 | whisper-large-v3-turbo | [google/fleurs (ko_kr)](https://huggingface.co/datasets/google/fleurs) validation (3) | Update 54 |
| 지원 회사·공고 수집 | 이미지 OCR | **98.5** <br><sub>문자 정확도 (1-CER)</sub> | 1회 | 첫 측정 | 100.0% | CER 0.0153, 평균 ms 1544 | qwen3-vl-32b | [Jiwon-Kang/OCR-Synthetic-Rendered-Korean-200K](https://huggingface.co/datasets/Jiwon-Kang/OCR-Synthetic-Rendered-Korean-200K) validation (3) | Update 54 |
| AI 서류 심사 | 직무 문장 유사도 | — | — | — | — | — | — | — | Update 54 건너뜀: 임베딩 모델이 설정되지 않아 건너뜀 (관리자 AI 설정 ai_embedding_model) |

### 업데이트별 추이 (점수 [95% CI], 최근 1개)

| 평가 | #54 |
|---|---:|
| 맞춤법 검토 | 66.7 |
| 음성 받아쓰기 | 95.3 |
| 이미지 OCR | 98.5 |
| 직무 문장 유사도 | — |
