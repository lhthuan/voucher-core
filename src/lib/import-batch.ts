// Orchestrator thuần cho POST /api/v1/batches/import (mục 5.1 SPEC, mức cơ
// bản): nhận danh sách mã, validate, dedup theo code, ghi batch + checksum.
// Lô lớn chia qua QStash — CHƯA làm ở Phase 1 (xem mục 2, mục 7 SPEC).
import { computeBatchChecksum } from "./batch-checksum";
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";

export interface BatchRecord {
  id: string;
  erpBatchRef: string;
  checksum: string;
  totalCount: number;
  importedCount: number;
  reconcileStatus: string;
}

// Các trường ngoài SPEC gốc (quyết định 2026-07-14): chỉ LƯU để tra cứu/báo
// cáo, orchestrator KHÔNG diễn giải hay thực thi ý nghĩa nghiệp vụ của
// chúng — nhận sao lưu vậy. `customerPhone` phải được chuẩn hoá trước khi
// gọi vào đây (route layer gọi normalizePhone(), giống validate-voucher.ts).
export interface ImportVoucherInput {
  code: string;
  denomination: number;
  campaignId?: string | null;
  tier?: string | null;
  expiresAt?: Date | null;
  sentAt?: Date | null;
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  // Thuộc tính KHÔNG bắt buộc tuỳ ý (địa chỉ, ngày sinh, giới tính...) — JSON
  // tự do, quyết định 2026-08-01 phần 2 (thay cho cột customerAddress cũ).
  customerExtra?: unknown | null;
  referrerCustomerId?: string | null; // chương trình giới thiệu (case 2026-07-13)
  minBasketValue?: number | null;
  allowedStoreIds?: string[] | null;
  applicableIndustries?: string[] | null;
}

export interface InsertedVoucherRecord {
  id: string;
  code: string;
}

export interface DeclaredPrizeTier {
  codePrefix: string;
  denomination?: number;
  requiresCustomerId: boolean;
  // Giá trị bill tối thiểu NỀN cho tier này (quyết định 2026-07-31) — dùng
  // làm fallback khi dòng import KHÔNG tự mang min_basket_value riêng. Ưu
  // tiên: giá trị per-row > giá trị của tier khớp prefix > null.
  minBasketValue: number | null;
}

export interface ImportRepo {
  findBatchByErpRef(erpBatchRef: string): Promise<BatchRecord | null>;
  // Trả về tập con các code đã tồn tại sẵn trong bảng vouchers (từ batch khác).
  findExistingCodes(codes: readonly string[]): Promise<Set<string>>;
  // Danh sách prefix đã khai báo qua POST /campaigns/:id/prize-tiers cho 1
  // campaign (phase 3, 2026-07-31). Mảng RỖNG nghĩa là campaign này CHƯA
  // dùng tính năng khai báo prefix — khi đó KHÔNG áp validate prefix/
  // customer_id bắt buộc (giữ nguyên hành vi cũ, không phá tích hợp ERP đã
  // import theo kiểu tự do từ trước tới nay).
  listPrizeTiersForCampaign(campaignId: string): Promise<DeclaredPrizeTier[]>;
  insertBatch(input: {
    erpBatchRef: string;
    checksum: string;
    totalCount: number;
    importedCount: number;
  }): Promise<BatchRecord>;
  insertVouchers(
    input: readonly (ImportVoucherInput & { batchId: string; initialStatus: VoucherStatus })[],
  ): Promise<InsertedVoucherRecord[]>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: "system";
    actorId: string;
    payload: unknown;
  }): Promise<void>;
}

export interface ImportBatchInput {
  erpBatchRef: string;
  vouchers: readonly ImportVoucherInput[];
  strict?: boolean;
  allowUnclassified?: boolean;
}

export interface SkippedEntry {
  code: string;
  reason: "DUPLICATE_IN_PAYLOAD" | "CODE_ALREADY_EXISTS" | "PREFIX_NOT_DECLARED" | "MISSING_REQUIRED_CUSTOMER_ID";
}

export interface ImportBatchOutput {
  batchId: string;
  erpBatchRef: string;
  checksum: string;
  totalCount: number;
  importedCount: number;
  skipped: SkippedEntry[];
  idempotentReplay: boolean;
}

export type ImportBatchError = { code: "EMPTY_VOUCHER_LIST" | "IMPORT_VALIDATION_FAILED" | "BATCH_ALREADY_EXISTS"; message: string };

export type ImportBatchResult =
  | { ok: true; data: ImportBatchOutput }
  | { ok: false; error: ImportBatchError };

// ERP+ZNS đã gửi XONG rồi mới import (case thực tế 2026-07-14, khác với
// luồng gốc SPEC mục 5.2 nơi Core tự allocate/dispatch): nếu voucher đã có
// sent_at nghĩa là ALLOCATED→DELIVERED→ACTIVE đã xảy ra ở ngoài Core, nên
// import thẳng vào ACTIVE — nhưng vẫn phải ghi đủ 3 event trung gian vào sổ
// cái (CLAUDE.md: không bao giờ đổi trạng thái mà không ghi event), actor
// "system" vì đây là hệ quả của việc import theo lô, không phải POS/admin.
const AUTO_ACTIVATE_CHAIN: ReadonlyArray<[VoucherStatus, VoucherStatus]> = [
  ["IMPORTED", "ALLOCATED"],
  ["ALLOCATED", "DELIVERED"],
  ["DELIVERED", "ACTIVE"],
];

export async function importBatch(
  repo: ImportRepo,
  input: ImportBatchInput,
): Promise<ImportBatchResult> {
  if (input.vouchers.length === 0) {
    return {
      ok: false,
      error: { code: "EMPTY_VOUCHER_LIST", message: "Danh sách voucher trống" },
    };
  }

  // Idempotent: batch đã import trước đó (retry do mạng chập chờn từ ERP)
  // → trả lại kết quả cũ, không import lại.
  const existingBatch = await repo.findBatchByErpRef(input.erpBatchRef);
  if (existingBatch) {
    if (input.strict) {
      return { ok: false, error: { code: "BATCH_ALREADY_EXISTS", message: `Mã lô '${input.erpBatchRef}' đã tồn tại. Hãy kiểm tra lô cũ hoặc dùng mã lô mới.` } };
    }
    return {
      ok: true,
      data: {
        batchId: existingBatch.id,
        erpBatchRef: existingBatch.erpBatchRef,
        checksum: existingBatch.checksum,
        totalCount: existingBatch.totalCount,
        importedCount: existingBatch.importedCount,
        skipped: [],
        idempotentReplay: true,
      },
    };
  }

  if (input.strict) {
    const existingCodes = await repo.findExistingCodes(input.vouchers.map((v) => v.code));
    const campaignIds = new Set(input.vouchers.map((v) => v.campaignId).filter((id): id is string => !!id));
    const tiersByCampaign = new Map<string, DeclaredPrizeTier[]>();
    for (const id of campaignIds) tiersByCampaign.set(id, await repo.listPrizeTiersForCampaign(id));
    const seen = new Set<string>();
    const errors: string[] = [];
    for (const [index, voucher] of input.vouchers.entries()) {
      const problems: string[] = [];
      if (seen.has(voucher.code)) problems.push("mã trùng trong file");
      seen.add(voucher.code);
      if (existingCodes.has(voucher.code)) problems.push("mã đã tồn tại trong hệ thống");
      const tiers = voucher.campaignId ? tiersByCampaign.get(voucher.campaignId) ?? [] : [];
      const matches = tiers.filter((tier) => voucher.code.startsWith(tier.codePrefix));
      if (matches.length === 0 && !(input.allowUnclassified && tiers.length === 0)) problems.push("không khớp đầu mã đã lưu");
      else if (matches.length > 1) problems.push("khớp nhiều đầu mã; cần sửa cấu hình nhóm mã");
      else if (matches.length === 1) {
        const tier = matches[0];
        if (tier.denomination !== voucher.denomination) problems.push(`mệnh giá phải là ${tier.denomination ?? "giá trị của nhóm đã lưu"}`);
        if (tier.requiresCustomerId && !voucher.customerId) problems.push("thiếu mã khách hàng");
      }
      if (problems.length) errors.push(`Dòng dữ liệu ${index + 1} (${voucher.code}): ${problems.join("; ")}`);
    }
    if (errors.length) {
      return { ok: false, error: { code: "IMPORT_VALIDATION_FAILED", message: `Chưa import mã nào. Vui lòng sửa file:\n${errors.join("\n")}` } };
    }
  }

  const checksum = computeBatchChecksum(input.vouchers.map((v) => v.code));

  const skipped: SkippedEntry[] = [];
  const seen = new Set<string>();
  const deduped: ImportVoucherInput[] = [];

  for (const voucher of input.vouchers) {
    if (seen.has(voucher.code)) {
      skipped.push({ code: voucher.code, reason: "DUPLICATE_IN_PAYLOAD" });
      continue;
    }
    seen.add(voucher.code);
    deduped.push(voucher);
  }

  const existingCodes = await repo.findExistingCodes(deduped.map((v) => v.code));
  const afterExistingCheck = deduped.filter((v) => {
    if (existingCodes.has(v.code)) {
      skipped.push({ code: v.code, reason: "CODE_ALREADY_EXISTS" });
      return false;
    }
    return true;
  });

  // Validate theo prefix đã khai báo (phase 3, 2026-07-31) — chỉ áp dụng cho
  // campaign ĐÃ khai báo ít nhất 1 tier; campaign chưa dùng tính năng này
  // (mảng rỗng) thì bỏ qua hoàn toàn, giữ nguyên hành vi import tự do cũ.
  const tiersByCampaign = new Map<string, DeclaredPrizeTier[]>();
  for (const campaignId of new Set(afterExistingCheck.map((v) => v.campaignId).filter((c): c is string => !!c))) {
    tiersByCampaign.set(campaignId, await repo.listPrizeTiersForCampaign(campaignId));
  }

  const toInsert: ImportVoucherInput[] = [];
  for (const v of afterExistingCheck) {
    const tiers = v.campaignId ? (tiersByCampaign.get(v.campaignId) ?? []) : [];
    if (tiers.length === 0) {
      toInsert.push(v);
      continue;
    }

    const matchedTier = tiers.find((t) => v.code.startsWith(t.codePrefix));
    if (!matchedTier) {
      skipped.push({ code: v.code, reason: "PREFIX_NOT_DECLARED" });
      continue;
    }
    if (matchedTier.requiresCustomerId && !v.customerId) {
      skipped.push({ code: v.code, reason: "MISSING_REQUIRED_CUSTOMER_ID" });
      continue;
    }
    // Ưu tiên min_basket_value dòng tự mang (ERP tự khai riêng) — chỉ rơi về
    // giá trị nền của tier khớp prefix nếu dòng không tự khai.
    toInsert.push({ ...v, minBasketValue: v.minBasketValue ?? matchedTier.minBasketValue });
  }

  const batch = await repo.insertBatch({
    erpBatchRef: input.erpBatchRef,
    checksum,
    totalCount: input.vouchers.length,
    importedCount: toInsert.length,
  });

  if (toInsert.length > 0) {
    const inserted = await repo.insertVouchers(
      toInsert.map((v) => ({
        ...v,
        batchId: batch.id,
        initialStatus: v.sentAt ? "ACTIVE" : "IMPORTED",
      })),
    );

    const insertedByCode = new Map(inserted.map((row) => [row.code, row]));
    for (const v of toInsert) {
      if (!v.sentAt) continue;
      const row = insertedByCode.get(v.code);
      if (!row) continue;

      for (const [from, to] of AUTO_ACTIVATE_CHAIN) {
        if (!validateTransition({ from, to, actorType: "system" }).ok) {
          throw new Error(`Đồ thị state machine không còn cho phép ${from}→${to} (actor system)`);
        }
        await repo.insertVoucherEvent({
          voucherId: row.id,
          fromStatus: from,
          toStatus: to,
          actorType: "system",
          actorId: "batch-import",
          payload: { reason: "erp_already_sent", erp_batch_ref: input.erpBatchRef },
        });
      }
    }
  }

  return {
    ok: true,
    data: {
      batchId: batch.id,
      erpBatchRef: batch.erpBatchRef,
      checksum: batch.checksum,
      totalCount: batch.totalCount,
      importedCount: batch.importedCount,
      skipped,
      idempotentReplay: false,
    },
  };
}
