// AI 정확도 평가 지표 계산 (정답 데이터와 비교).

/**
 * 문자 오류율(CER) 계산용 정규화: 유니코드 정규화(NFC), 소문자화, 공백·문장부호·기호(마크다운 # * 등) 제거.
 * 띄어쓰기·문장부호 차이가 아니라 "글자를 맞게 읽었는지"를 본다.
 */
export function normalizeForCer(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}

/** 띄어쓰기는 남기고 공백 개수만 맞춘다(맞춤법 교정처럼 띄어쓰기도 정답의 일부인 경우). */
export function normalizeSpacing(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** 글자(코드 포인트) 단위 편집 거리 */
export function levenshtein(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  let cur = new Array<number>(y.length + 1);
  for (let i = 1; i <= x.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[y.length];
}

/**
 * 전체 표본의 문자 오류율 = 편집 거리 합 ÷ 정답 글자 수 합 (음성 인식·OCR 표준 방식).
 * normalize를 넘기지 않으면 normalizeForCer를 쓴다.
 */
export function corpusCer(
  pairs: Array<{ reference: string; hypothesis: string }>,
  normalize: (s: string) => string = normalizeForCer,
): number {
  let edits = 0;
  let length = 0;
  for (const { reference, hypothesis } of pairs) {
    const ref = normalize(reference);
    edits += levenshtein(ref, normalize(hypothesis));
    length += Array.from(ref).length;
  }
  return length ? edits / length : 0;
}

export function mean(values: number[]): number {
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
}

/** 피어슨 상관계수 */
export function pearson(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  const mx = mean(x.slice(0, n));
  const my = mean(y.slice(0, n));
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** 같은 값은 평균 순위를 주는 순위 변환 */
function ranks(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(values.length);
  for (let k = 0; k < order.length; ) {
    let end = k;
    while (end + 1 < order.length && order[end + 1].v === order[k].v) end++;
    const avg = (k + end) / 2 + 1;
    for (let t = k; t <= end; t++) out[order[t].i] = avg;
    k = end + 1;
  }
  return out;
}

/** 스피어만 순위 상관계수 */
export function spearman(x: number[], y: number[]): number {
  return pearson(ranks(x), ranks(y));
}

export const round = (v: number, digits = 4) => Math.round(v * 10 ** digits) / 10 ** digits;
