import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Hugging Face 데이터셋 뷰어 API(datasets-server)로 검증 데이터의 행을 받아 온다.
// Python·datasets 라이브러리 없이 동작하며, 받은 행과 음성·이미지 파일은 .eval-cache 에 저장해
// 두 번째부터는 네트워크 없이 같은 표본으로 평가한다(업데이트끼리 결과를 비교할 수 있도록).
// 비공개·동의가 필요한 데이터셋은 HF_TOKEN 환경 변수가 있으면 그 토큰으로 받는다.

const API = "https://datasets-server.huggingface.co";
const CACHE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.eval-cache");

export interface HfSplitRef {
  dataset: string;
  config: string;
  split: string;
}

export interface HfRow<T> {
  rowIdx: number;
  row: T;
}

/** 데이터셋 페이지 주소 (보고서 링크용) */
export const hfDatasetUrl = (ref: HfSplitRef) => `https://huggingface.co/datasets/${ref.dataset}`;

const slug = (ref: HfSplitRef) => `${ref.dataset}__${ref.config}__${ref.split}`.replace(/[^\w.-]+/g, "_");
const cacheDir = (ref: HfSplitRef) => path.join(CACHE_ROOT, slug(ref));

async function getJson<T>(url: string): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (process.env.HF_TOKEN) headers.Authorization = `Bearer ${process.env.HF_TOKEN}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
      if (res.ok) return (await res.json()) as T;
      lastError = new Error(`Hugging Face 응답 오류 HTTP ${res.status}: ${url}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
  throw lastError;
}

async function readCache<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeCache(file: string, data: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data));
}

/** 분할(split)의 전체 행 수 */
export async function hfSplitSize(ref: HfSplitRef): Promise<number> {
  const file = path.join(cacheDir(ref), "size.json");
  const cached = await readCache<{ rows: number }>(file);
  if (cached) return cached.rows;
  const data = await getJson<{ size: { splits: Array<{ config: string; split: string; num_rows: number }> } }>(
    `${API}/size?dataset=${encodeURIComponent(ref.dataset)}&config=${encodeURIComponent(ref.config)}`,
  );
  const found = data.size.splits.find((s) => s.config === ref.config && s.split === ref.split);
  if (!found) throw new Error(`${ref.dataset} 에 ${ref.config}/${ref.split} 분할이 없습니다`);
  await writeCache(file, { rows: found.num_rows });
  return found.num_rows;
}

async function fetchRow<T>(ref: HfSplitRef, rowIdx: number, refresh = false): Promise<T> {
  const file = path.join(cacheDir(ref), "rows", `${rowIdx}.json`);
  if (!refresh) {
    const cached = await readCache<T>(file);
    if (cached) return cached;
  }
  const q = new URLSearchParams({ dataset: ref.dataset, config: ref.config, split: ref.split, offset: String(rowIdx), length: "1" });
  const data = await getJson<{ rows: Array<{ row_idx: number; row: T }> }>(`${API}/rows?${q}`);
  const row = data.rows[0]?.row;
  if (!row) throw new Error(`${ref.dataset} ${rowIdx}번 행이 없습니다`);
  await writeCache(file, row);
  return row;
}

/**
 * 분할 전체에서 고르게 떨어진 count개 행을 고른다(항상 같은 행 → 업데이트 간 비교 가능).
 * 앞쪽만 고르면 출처·주제가 몰려 있을 수 있어 간격을 두고 뽑는다.
 */
export async function hfSampleRows<T>(ref: HfSplitRef, count: number): Promise<HfRow<T>[]> {
  const size = await hfSplitSize(ref);
  const n = Math.min(count, size);
  const indices = Array.from({ length: n }, (_, i) => Math.floor((i * size) / n));
  const out: HfRow<T>[] = new Array(n);
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < n) {
        const i = next++;
        out[i] = { rowIdx: indices[i], row: await fetchRow<T>(ref, indices[i]) };
      }
    }),
  );
  return out;
}

type AssetCell = Array<{ src: string }> | { src: string } | null | undefined;
const assetSrc = (cell: AssetCell) => (Array.isArray(cell) ? cell[0]?.src : cell?.src);

/**
 * 행의 음성·이미지 칸(field)을 내려받는다. 뷰어 API의 파일 주소는 서명이 있어 시간이 지나면 만료되므로,
 * 받은 파일은 캐시에 두고 주소가 만료됐으면 행을 다시 받아 새 주소로 받는다.
 */
export async function hfAsset(ref: HfSplitRef, sample: HfRow<unknown>, field: string): Promise<Buffer> {
  const first = assetSrc((sample.row as Record<string, unknown>)[field] as AssetCell);
  const ext = first ? path.extname(new URL(first).pathname) || ".bin" : ".bin";
  const file = path.join(cacheDir(ref), "assets", `${sample.rowIdx}-${field}${ext}`);
  if (existsSync(file)) return readFile(file);

  for (const refresh of [false, true]) {
    const row = (refresh ? await fetchRow(ref, sample.rowIdx, true) : sample.row) as Record<string, unknown>;
    const src = assetSrc(row[field] as AssetCell);
    if (!src) break;
    const res = await fetch(src, { signal: AbortSignal.timeout(60_000) });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      await writeCache(file, buf);
      return buf;
    }
  }
  throw new Error(`${ref.dataset} ${sample.rowIdx}번 행의 ${field} 파일을 받지 못했습니다`);
}
