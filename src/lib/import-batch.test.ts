import { describe, expect, it, beforeEach } from "vitest";
import {
  importBatch,
  type ImportRepo,
  type BatchRecord,
  type ImportVoucherInput,
  type InsertedVoucherRecord,
  type DeclaredPrizeTier,
} from "./import-batch";
import { computeBatchChecksum } from "./batch-checksum";
import type { VoucherStatus } from "./voucher-state-machine";

interface StoredVoucher extends ImportVoucherInput {
  id: string;
  batchId: string;
  initialStatus: VoucherStatus;
}

interface StoredEvent {
  voucherId: string;
  fromStatus: VoucherStatus;
  toStatus: VoucherStatus;
  actorType: "system";
  actorId: string;
}

class FakeImportRepo implements ImportRepo {
  batches = new Map<string, BatchRecord>(); // key = erpBatchRef
  existingVoucherCodes = new Set<string>();
  insertedVouchers: StoredVoucher[] = [];
  events: StoredEvent[] = [];
  insertBatchCalls = 0;
  prizeTiersByCampaign = new Map<string, DeclaredPrizeTier[]>();
  private nextVoucherId = 1;

  async findBatchByErpRef(erpBatchRef: string) {
    return this.batches.get(erpBatchRef) ?? null;
  }

  async findExistingCodes(codes: readonly string[]) {
    return new Set(codes.filter((c) => this.existingVoucherCodes.has(c)));
  }

  async listPrizeTiersForCampaign(campaignId: string) {
    return this.prizeTiersByCampaign.get(campaignId) ?? [];
  }

  async insertBatch(input: {
    erpBatchRef: string;
    checksum: string;
    totalCount: number;
    importedCount: number;
  }) {
    this.insertBatchCalls += 1;
    const record: BatchRecord = {
      id: `batch-${this.insertBatchCalls}`,
      erpBatchRef: input.erpBatchRef,
      checksum: input.checksum,
      totalCount: input.totalCount,
      importedCount: input.importedCount,
      reconcileStatus: "pending",
    };
    this.batches.set(input.erpBatchRef, record);
    return record;
  }

  async insertVouchers(
    input: readonly (ImportVoucherInput & { batchId: string; initialStatus: VoucherStatus })[],
  ): Promise<InsertedVoucherRecord[]> {
    const rows: InsertedVoucherRecord[] = [];
    for (const v of input) {
      const id = `voucher-${this.nextVoucherId++}`;
      this.insertedVouchers.push({ ...v, id });
      this.existingVoucherCodes.add(v.code);
      rows.push({ id, code: v.code });
    }
    return rows;
  }

  async insertVoucherEvent(input: StoredEvent) {
    this.events.push(input);
  }
}

describe("importBatch", () => {
  let repo: FakeImportRepo;

  beforeEach(() => {
    repo = new FakeImportRepo();
  });

  it("lỗi EMPTY_VOUCHER_LIST khi danh sách rỗng", async () => {
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("EMPTY_VOUCHER_LIST");
  });

  it("import thành công toàn bộ mã mới, checksum khớp danh sách mã gửi lên", async () => {
    const vouchers = [
      { code: "A001", denomination: 50_000 },
      { code: "A002", denomination: 50_000 },
    ];
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.totalCount).toBe(2);
    expect(result.data.importedCount).toBe(2);
    expect(result.data.skipped).toHaveLength(0);
    expect(result.data.checksum).toBe(computeBatchChecksum(["A001", "A002"]));
    expect(repo.insertedVouchers).toHaveLength(2);
  });

  it("dedup theo code trong cùng payload — chỉ giữ lần xuất hiện đầu tiên", async () => {
    const vouchers = [
      { code: "A001", denomination: 50_000 },
      { code: "A001", denomination: 50_000 },
      { code: "A002", denomination: 30_000 },
    ];
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.totalCount).toBe(3);
    expect(result.data.importedCount).toBe(2);
    expect(result.data.skipped).toContainEqual({ code: "A001", reason: "DUPLICATE_IN_PAYLOAD" });
    expect(repo.insertedVouchers.map((v) => v.code)).toEqual(["A001", "A002"]);
  });

  it("bỏ qua mã đã tồn tại sẵn trong hệ thống (từ batch khác)", async () => {
    repo.existingVoucherCodes.add("A001");
    const vouchers = [
      { code: "A001", denomination: 50_000 },
      { code: "A002", denomination: 30_000 },
    ];
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.importedCount).toBe(1);
    expect(result.data.skipped).toContainEqual({ code: "A001", reason: "CODE_ALREADY_EXISTS" });
    expect(repo.insertedVouchers.map((v) => v.code)).toEqual(["A002"]);
  });

  it("idempotent: import lại đúng erp_batch_ref trả kết quả cũ, không insert lại", async () => {
    const vouchers = [{ code: "A001", denomination: 50_000 }];
    const first = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
    expect(first.ok).toBe(true);
    expect(repo.insertBatchCalls).toBe(1);
    expect(repo.insertedVouchers).toHaveLength(1);

    const second = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.idempotentReplay).toBe(true);
    expect(repo.insertBatchCalls).toBe(1); // không tạo batch mới
    expect(repo.insertedVouchers).toHaveLength(1); // không import lại
  });

  it("mỗi voucher gắn đúng batch_id vừa tạo", async () => {
    const vouchers = [{ code: "A001", denomination: 50_000 }];
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(repo.insertedVouchers[0].batchId).toBe(result.data.batchId);
  });

  it("import nghiêm ngặt dừng cả file nếu một dòng sai mệnh giá hoặc thiếu khách hàng", async () => {
    repo.prizeTiersByCampaign.set("campaign-1", [
      { codePrefix: "DD38-", denomination: 38_000, requiresCustomerId: true, minBasketValue: null },
    ]);
    const result = await importBatch(repo, {
      erpBatchRef: "ERP-1", strict: true,
      vouchers: [
        { code: "DD38-1", denomination: 38_000, customerId: "KH1", campaignId: "campaign-1" },
        { code: "DD38-2", denomination: 68_000, campaignId: "campaign-1" },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("IMPORT_VALIDATION_FAILED");
      expect(result.error.message).toContain("Dòng dữ liệu 2");
      expect(result.error.message).toContain("mệnh giá phải là 38000");
      expect(result.error.message).toContain("thiếu mã khách hàng");
    }
    expect(repo.insertBatchCalls).toBe(0);
    expect(repo.insertedVouchers).toHaveLength(0);
  });

  it("import nghiêm ngặt từ chối lô cũ thay vì báo thành công với dữ liệu cũ", async () => {
    const vouchers = [{ code: "DD38-1", denomination: 38_000, campaignId: "campaign-1" }];
    repo.prizeTiersByCampaign.set("campaign-1", [{ codePrefix: "DD38-", denomination: 38_000, requiresCustomerId: false, minBasketValue: null }]);
    expect((await importBatch(repo, { erpBatchRef: "ERP-1", strict: true, vouchers })).ok).toBe(true);
    const second = await importBatch(repo, { erpBatchRef: "ERP-1", strict: true, vouchers });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe("BATCH_ALREADY_EXISTS");
    expect(repo.insertedVouchers).toHaveLength(1);
  });

  it("import nghiêm ngặt phát hiện mã trùng và mã không khớp nhóm mà không ghi lô", async () => {
    repo.existingVoucherCodes.add("DD38-EXISTS");
    repo.prizeTiersByCampaign.set("campaign-1", [{ codePrefix: "DD38-", denomination: 38_000, requiresCustomerId: false, minBasketValue: null }]);
    const result = await importBatch(repo, {
      erpBatchRef: "ERP-1", strict: true,
      vouchers: [
        { code: "DD38-EXISTS", denomination: 38_000, campaignId: "campaign-1" },
        { code: "OTHER-1", denomination: 38_000, campaignId: "campaign-1" },
        { code: "OTHER-1", denomination: 38_000, campaignId: "campaign-1" },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain("mã đã tồn tại");
      expect(result.error.message).toContain("không khớp đầu mã");
      expect(result.error.message).toContain("mã trùng trong file");
    }
    expect(repo.insertBatchCalls).toBe(0);
    expect(repo.insertedVouchers).toHaveLength(0);
  });

  it("cho phép import nghiêm ngặt vào campaign chưa chia nhóm khi được chọn, nhưng vẫn từ chối file có mã trùng", async () => {
    const input = { erpBatchRef: "ERP-1", strict: true, allowUnclassified: true, vouchers: [
      { code: "FREE-1", denomination: 5000, campaignId: "campaign-1" },
      { code: "FREE-1", denomination: 5000, campaignId: "campaign-1" },
    ] };
    const duplicate = await importBatch(repo, input);
    expect(duplicate.ok).toBe(false);
    expect(repo.insertBatchCalls).toBe(0);
    const valid = await importBatch(repo, { ...input, vouchers: input.vouchers.slice(0, 1) });
    expect(valid.ok).toBe(true);
    expect(repo.insertedVouchers).toHaveLength(1);
  });

  it("kiểm tra và nhập đủ lô 20.000 mã hợp lệ", async () => {
    repo.prizeTiersByCampaign.set("campaign-1", [{ codePrefix: "CP5K-", denomination: 5000, requiresCustomerId: false, minBasketValue: null }]);
    const vouchers = Array.from({ length: 20_000 }, (_, i) => ({ code: `CP5K-${i}`, denomination: 5000, campaignId: "campaign-1" }));
    const result = await importBatch(repo, { erpBatchRef: "ERP-LARGE", strict: true, vouchers });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.importedCount).toBe(20_000);
    expect(repo.insertedVouchers).toHaveLength(20_000);
  });

  it("truyền nguyên vẹn các trường mở rộng (khách hàng, HSD, min basket, chi nhánh, ngành hàng) tới repo", async () => {
    const expiresAt = new Date("2026-08-01T00:00:00Z");
    const vouchers: ImportVoucherInput[] = [
      {
        code: "SNKHT7VIP-0001",
        denomination: 100_000,
        expiresAt,
        customerId: "KH00019281",
        customerName: "Nguyen Van A",
        customerPhone: "0912345678",
        minBasketValue: 300_000,
        allowedStoreIds: ["CT01", "CT02"],
        applicableIndustries: ["MY_PHAM", "TPCN"],
      },
    ];
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
    expect(result.ok).toBe(true);

    const inserted = repo.insertedVouchers[0];
    expect(inserted).toMatchObject({
      code: "SNKHT7VIP-0001",
      expiresAt,
      customerId: "KH00019281",
      customerName: "Nguyen Van A",
      customerPhone: "0912345678",
      minBasketValue: 300_000,
      allowedStoreIds: ["CT01", "CT02"],
      applicableIndustries: ["MY_PHAM", "TPCN"],
    });
  });

  it("không có sent_at → status IMPORTED, không ghi event nào", async () => {
    const vouchers = [{ code: "A001", denomination: 50_000 }];
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
    expect(result.ok).toBe(true);
    expect(repo.insertedVouchers[0].initialStatus).toBe("IMPORTED");
    expect(repo.events).toHaveLength(0);
  });

  it("có sent_at (ZNS đã gửi trước khi import) → status ACTIVE ngay, ghi đủ 3 event trung gian", async () => {
    const sentAt = new Date("2026-07-01T00:00:00Z");
    const vouchers: ImportVoucherInput[] = [
      { code: "SNKHT7VIP-0001", denomination: 100_000, sentAt, tier: "vip" },
    ];
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
    expect(result.ok).toBe(true);

    expect(repo.insertedVouchers[0].initialStatus).toBe("ACTIVE");
    expect(repo.events).toHaveLength(3);
    expect(repo.events.map((e) => [e.fromStatus, e.toStatus])).toEqual([
      ["IMPORTED", "ALLOCATED"],
      ["ALLOCATED", "DELIVERED"],
      ["DELIVERED", "ACTIVE"],
    ]);
    expect(repo.events.every((e) => e.actorType === "system")).toBe(true);
    const voucherId = repo.insertedVouchers[0].id;
    expect(repo.events.every((e) => e.voucherId === voucherId)).toBe(true);
  });

  it("mã trùng với batch khác (CODE_ALREADY_EXISTS) dù có sent_at cũng không ghi event", async () => {
    repo.existingVoucherCodes.add("A001");
    const vouchers: ImportVoucherInput[] = [
      { code: "A001", denomination: 50_000, sentAt: new Date() },
    ];
    const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.skipped).toContainEqual({ code: "A001", reason: "CODE_ALREADY_EXISTS" });
    expect(repo.events).toHaveLength(0);
  });

  describe("validate theo prefix đã khai báo (phase 3, 2026-07-31)", () => {
    it("campaign CHƯA khai báo tier nào (mảng rỗng) → import tự do như cũ, không validate prefix", async () => {
      const vouchers: ImportVoucherInput[] = [{ code: "BAT-KY-GI-CUNG-DUOC", denomination: 10_000, campaignId: "campaign-1" }];
      const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data.skipped).toHaveLength(0);
      expect(result.data.importedCount).toBe(1);
    });

    it("mã không khớp prefix nào đã khai báo → skip PREFIX_NOT_DECLARED", async () => {
      repo.prizeTiersByCampaign.set("campaign-1", [{ codePrefix: "DD38-", requiresCustomerId: false, minBasketValue: null }]);
      const vouchers: ImportVoucherInput[] = [{ code: "XX99-AAAAA", denomination: 38_000, campaignId: "campaign-1" }];
      const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data.skipped).toContainEqual({ code: "XX99-AAAAA", reason: "PREFIX_NOT_DECLARED" });
      expect(result.data.importedCount).toBe(0);
    });

    it("prefix bắt buộc customer_id mà dòng thiếu → skip MISSING_REQUIRED_CUSTOMER_ID", async () => {
      repo.prizeTiersByCampaign.set("campaign-1", [{ codePrefix: "DD38-", requiresCustomerId: true, minBasketValue: null }]);
      const vouchers: ImportVoucherInput[] = [{ code: "DD38-AAAAA", denomination: 38_000, campaignId: "campaign-1" }];
      const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data.skipped).toContainEqual({ code: "DD38-AAAAA", reason: "MISSING_REQUIRED_CUSTOMER_ID" });
      expect(result.data.importedCount).toBe(0);
    });

    it("khớp prefix + đủ customer_id bắt buộc → import bình thường", async () => {
      repo.prizeTiersByCampaign.set("campaign-1", [{ codePrefix: "DD38-", requiresCustomerId: true, minBasketValue: null }]);
      const vouchers: ImportVoucherInput[] = [
        { code: "DD38-AAAAA", denomination: 38_000, campaignId: "campaign-1", customerId: "KH001" },
      ];
      const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data.skipped).toHaveLength(0);
      expect(result.data.importedCount).toBe(1);
    });

    it("nhiều dòng, nhiều campaign khác nhau trong CÙNG 1 lô — mỗi dòng validate đúng theo campaign của chính nó", async () => {
      repo.prizeTiersByCampaign.set("campaign-1", [{ codePrefix: "DD38-", requiresCustomerId: false, minBasketValue: null }]);
      repo.prizeTiersByCampaign.set("campaign-2", [{ codePrefix: "EV99-", requiresCustomerId: false, minBasketValue: null }]);
      const vouchers: ImportVoucherInput[] = [
        { code: "DD38-AAAAA", denomination: 38_000, campaignId: "campaign-1" },
        { code: "EV99-BBBBB", denomination: 50_000, campaignId: "campaign-2" },
        { code: "DD38-CCCCC", denomination: 38_000, campaignId: "campaign-2" }, // sai prefix cho campaign-2
      ];
      const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data.importedCount).toBe(2);
      expect(result.data.skipped).toContainEqual({ code: "DD38-CCCCC", reason: "PREFIX_NOT_DECLARED" });
    });

    it("min_basket_value: ưu tiên giá trị dòng tự mang, chỉ rơi về giá trị nền của tier nếu dòng không có", async () => {
      repo.prizeTiersByCampaign.set("campaign-1", [{ codePrefix: "DD38-", requiresCustomerId: false, minBasketValue: 200_000 }]);
      const vouchers: ImportVoucherInput[] = [
        { code: "DD38-AAAAA", denomination: 38_000, campaignId: "campaign-1" }, // không tự mang -> rơi về 200_000
        { code: "DD38-BBBBB", denomination: 38_000, campaignId: "campaign-1", minBasketValue: 999_000 }, // tự mang -> giữ nguyên
      ];
      const result = await importBatch(repo, { erpBatchRef: "ERP-1", vouchers });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(repo.insertedVouchers.find((v) => v.code === "DD38-AAAAA")?.minBasketValue).toBe(200_000);
      expect(repo.insertedVouchers.find((v) => v.code === "DD38-BBBBB")?.minBasketValue).toBe(999_000);
    });
  });
});
