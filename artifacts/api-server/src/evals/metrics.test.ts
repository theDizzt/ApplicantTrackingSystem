import { describe, expect, it } from "vitest";
import { corpusCer, levenshtein, normalizeForCer, normalizeSpacing, pearson, spearman } from "./metrics";

describe("AI 평가 지표", () => {
  it("편집 거리를 글자 단위로 센다 (한글 포함)", () => {
    expect(levenshtein("", "abc")).toBe(3);
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(levenshtein("자기소개서", "자기 소개서")).toBe(1);
    expect(levenshtein("이력서", "이럭서")).toBe(1);
  });

  it("CER은 공백·문장부호·마크다운 기호를 빼고 비교한다", () => {
    expect(normalizeForCer("# 안녕하세요, 반갑습니다!")).toBe("안녕하세요반갑습니다");
    expect(corpusCer([{ reference: "안녕하세요.", hypothesis: "# 안녕 하세요" }])).toBe(0);
    // 편집 합 ÷ 정답 글자 합: (1 + 0) / (4 + 2)
    expect(corpusCer([
      { reference: "가나다라", hypothesis: "가나다마" },
      { reference: "바사", hypothesis: "바사" },
    ])).toBeCloseTo(1 / 6);
  });

  it("띄어쓰기 정규화는 공백 개수만 맞춘다", () => {
    expect(normalizeSpacing("  할 수  있나요? ")).toBe("할 수 있나요?");
  });

  it("상관계수를 계산한다", () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(pearson([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1);
    // 단조 증가지만 선형이 아니면 스피어만은 1, 피어슨은 1보다 작다
    expect(spearman([1, 2, 3, 4], [1, 4, 9, 100])).toBeCloseTo(1);
    expect(pearson([1, 2, 3, 4], [1, 4, 9, 100])).toBeLessThan(1);
    // 동점은 평균 순위
    expect(spearman([1, 1, 2], [1, 1, 2])).toBeCloseTo(1);
  });
});
