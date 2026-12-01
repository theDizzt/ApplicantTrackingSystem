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

/** 한 표본의 글자 편집 거리와 정답 글자 수 (전체 CER 계산·신뢰구간 재표집에 쓴다) */
export function cerCounts(
  reference: string,
  hypothesis: string,
  normalize: (s: string) => string = normalizeForCer,
): { edits: number; length: number } {
  const ref = normalize(reference);
  return { edits: levenshtein(ref, normalize(hypothesis)), length: Array.from(ref).length };
}

/** 표본별 편집 거리를 합친 전체 문자 오류율 = 편집 거리 합 ÷ 정답 글자 수 합 */
export function pooledCer(counts: Array<{ edits: number; length: number }>): number {
  let edits = 0;
  let length = 0;
  for (const c of counts) {
    edits += c.edits;
    length += c.length;
  }
  return length ? edits / length : 0;
}

/**
 * 전체 표본의 문자 오류율 = 편집 거리 합 ÷ 정답 글자 수 합 (음성 인식·OCR 표준 방식).
 * normalize를 넘기지 않으면 normalizeForCer를 쓴다.
 */
export function corpusCer(
  pairs: Array<{ reference: string; hypothesis: string }>,
  normalize: (s: string) => string = normalizeForCer,
): number {
  return pooledCer(pairs.map((p) => cerCounts(p.reference, p.hypothesis, normalize)));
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

/** 시드를 고정한 난수 (같은 표본이면 신뢰구간이 매번 같게 나오도록) */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 부트스트랩 신뢰구간: 표본을 복원 추출로 여러 번 다시 뽑아 지표를 계산하고, 그 분포의 양 끝을 자른다.
 * CER·상관계수처럼 공식으로 구간을 구하기 어려운 지표에도 쓸 수 있다. 표본이 2개 미만이면 null.
 */
export function bootstrapCi<T>(
  items: T[],
  stat: (sample: T[]) => number,
  { iterations = 2000, confidence = 0.95, seed = 20261201 }: { iterations?: number; confidence?: number; seed?: number } = {},
): [number, number] | null {
  const n = items.length;
  if (n < 2) return null;
  const rand = seededRandom(seed);
  const stats: number[] = [];
  const sample = new Array<T>(n);
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) sample[i] = items[Math.floor(rand() * n)];
    stats.push(stat(sample));
  }
  stats.sort((a, b) => a - b);
  const lo = stats[Math.floor(((1 - confidence) / 2) * iterations)];
  const hi = stats[Math.min(iterations - 1, Math.ceil(((1 + confidence) / 2) * iterations) - 1)];
  return [lo, hi];
}

/** 비율의 윌슨 신뢰구간 (성공률처럼 0/1 결과에 쓴다; 표본이 적거나 100%여도 구간이 무너지지 않는다) */
export function wilsonInterval(successes: number, total: number, z = 1.96): [number, number] | null {
  if (!total) return null;
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}
