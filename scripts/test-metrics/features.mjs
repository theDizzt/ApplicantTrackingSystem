// 테스트 파일 → 기능 분류표.
// 경로는 저장소 루트 기준(슬래시 구분)으로 비교하며, 위에서부터 처음 맞는 기능으로 분류한다.
// 새 테스트 파일이 어느 기능에도 맞지 않으면 "기타"로 기록되므로, 새 기능을 만들면 여기에 추가한다.

/** @type {{ name: string; patterns: RegExp[] }[]} */
export const FEATURES = [
  {
    name: "이력서 관리",
    patterns: [
      /\/resume-(language|split-prompt|text|upload)\.test\./,
      /\/spellcheck-prompt\.test\./,
      /\/career-analysis(-panel)?\.test\./,
      /\/min-wage\.test\./,
      /\/profile-items\.test\./,
      /\/evals\/spellcheck\.eval\./,
    ],
  },
  {
    name: "음성 자기소개서·음성 인식",
    patterns: [
      /\/cover-letter(-client)?\.test\./,
      /\/audio-transcription\.test\./,
      /\/speech-check\.test\./,
      /\/mic-check\.test\./,
      /\/evals\/stt\.eval\./,
    ],
  },
  {
    name: "지원 회사·공고 수집",
    patterns: [/\/job-scrapers\.test\./, /\/company-posting\.test\./, /\/mistral-ocr\.test\./, /\/safe-fetch\.test\./, /\/evals\/ocr\.eval\./],
  },
  {
    name: "지원 일정",
    patterns: [/\/posting-dates\.test\./, /\/application-schedule\.test\./, /\/schedule\.test\./],
  },
  {
    name: "AI 서류 심사",
    patterns: [/\/score-evidence\.test\./, /\/rejection-report\.test\./, /\/growth-plan(-card)?\.test\./, /\/evals\/similarity\.eval\./],
  },
  {
    name: "AI 면접 연습",
    patterns: [
      /\/interview(s|-prep|-followups)\.test\./,
      /\/live-interview\.test\./,
      /\/camera-(posture|analysis|devices)\.test\./,
      /\/speech-habits\.test\./,
    ],
  },
  {
    name: "AI 호출 관리",
    patterns: [/\/openai-(limit|roles)\.test\./, /\/ai-usage-monitor\.test\./, /\/guided-prompt-monitor\.test\./],
  },
  {
    name: "관리자·구독",
    patterns: [/\/admin(-emails)?\.test\./, /\/admin\/index\.test\./, /\/subscription(-limits)?\.test\./],
  },
  {
    name: "서버 기동·분석 도구",
    patterns: [/\/smoke-start\.test\./, /\/analytics\.test\./, /\/evals\/(metrics|record)\.test\./],
  },
];

export const OTHER_FEATURE = "기타";

/** @param {string} repoRelativePath */
export function featureOf(repoRelativePath) {
  const p = "/" + repoRelativePath.replace(/\\/g, "/");
  for (const f of FEATURES) {
    if (f.patterns.some((re) => re.test(p))) return f.name;
  }
  return OTHER_FEATURE;
}
