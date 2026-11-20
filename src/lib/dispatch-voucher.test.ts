import { describe, expect, it, beforeEach } from "vitest";
import { dispatchVouchers, type DispatchRepo, type VoucherRecord } from "./dispatch-voucher";
import type { NotificationSender, SendInput, SendResult } from "./notification-sender";
import type { VoucherStatus } from "./voucher-state-machine";

class FakeDispatchRepo implements DispatchRepo {
  vouchers = new Map<string, VoucherRecord>(); // key = code
  events: Array<{ voucherId: string; fromStatus: VoucherStatus; toStatus: VoucherStatus }> = [];
  dispatchedUpdates: Array<{ voucherId: string; sentAt: Date; expiresAt: Date | null }> = [];

  addVoucher(v: VoucherRecord) {
    this.vouchers.set(v.code, v);
  }

  async findVoucherByCodeForUpdate(code: string) {
    return this.vouchers.get(code) ?? null;
  }

  async updateVoucherDispatched(voucherId: string, input: { sentAt: Date; expiresAt: Date | null }) {
    this.dispatchedUpdates.push({ voucherId, ...input });
    for (const v of this.vouchers.values()) {
      if (v.id === voucherId) v.status = "ACTIVE";
    }
  }

  async insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
  }) {
    this.events.push(input);
  }
}

class FakeSender implements NotificationSender {
  calls: SendInput[] = [];
  nextResult: SendResult = { success: true, providerMessageId: "fake-msg-1" };

  async send(input: SendInput) {
    this.calls.push(input);
    return this.nextResult;
  }
}

function makeVoucher(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return {
    id: "voucher-1",
    code: "REF-0001",
    status: "IMPORTED",
    customerPhone: null,
    customerName: null,
    denomination: 50_000,
    expiresAt: null,
    campaignType: "ctkm",
    znsTemplateId: "tpl-zns-default",
    smsTemplateId: "tpl-sms-default",
    ...overrides,
  };
}

const now = new Date("2026-07-13T00:00:00Z");
const normalizePhoneFn = (phone: string) => phone.replace(/D/g, "");

describe("dispatchVouchers", () => {
  let repo: FakeDispatchRepo;
  let sender: FakeSender;

  beforeEach(() => {
    repo = new FakeDispatchRepo();
    sender = new FakeSender();
  });

  it("lỗi VOUCHER_NOT_FOUND khi mã không tồn tại", async () => {
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [{ code: "NOPE", phone: "0911111111", channel: "zns", expiresAt: now }],
      now,
    );
    expect(results[0]).toMatchObject({ ok: false, error: { code: "VOUCHER_NOT_FOUND" } });
  });

  it("lỗi ALREADY_DISPATCHED nếu voucher đã ACTIVE", async () => {
    repo.addVoucher(makeVoucher({ status: "ACTIVE" }));
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [{ code: "REF-0001", phone: "0911111111", channel: "zns" }],
      now,
    );
    expect(results[0]).toMatchObject({ ok: false, error: { code: "ALREADY_DISPATCHED" } });
  });

  it("lỗi INVALID_TRANSITION nếu voucher ở trạng thái không thể dispatch (vd VOIDED)", async () => {
    repo.addVoucher(makeVoucher({ status: "VOIDED" }));
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [{ code: "REF-0001", phone: "0911111111", channel: "zns" }],
      now,
    );
    expect(results[0]).toMatchObject({ ok: false, error: { code: "INVALID_TRANSITION" } });
  });

  it("lỗi PHONE_MISMATCH nếu SĐT truyền vào không khớp SĐT đã lưu", async () => {
    repo.addVoucher(makeVoucher({ customerPhone: "0911111111", expiresAt: now }));
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [{ code: "REF-0001", phone: "0999999999", channel: "zns" }],
      now,
    );
    expect(results[0]).toMatchObject({ ok: false, error: { code: "PHONE_MISMATCH" } });
    expect(sender.calls).toHaveLength(0); // không gửi nếu sai SĐT
  });

  it("tự tính HSD 7 ngày cho campaign loại birthday nếu chưa có expires_at", async () => {
    repo.addVoucher(makeVoucher({ campaignType: "birthday" }));
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [{ code: "REF-0001", phone: "0911111111", channel: "zns" }],
      now,
    );
    expect(results[0]).toMatchObject({ ok: true, status: "ACTIVE" });
    if (results[0].ok) {
      expect(results[0].expiresAt?.getTime()).toBe(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    }
  });

  it("lỗi EXPIRES_AT_REQUIRED nếu campaign không phải birthday và không truyền expires_at", async () => {
    repo.addVoucher(makeVoucher({ campaignType: "ctkm" }));
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [{ code: "REF-0001", phone: "0911111111", channel: "zns" }],
      now,
    );
    expect(results[0]).toMatchObject({ ok: false, error: { code: "EXPIRES_AT_REQUIRED" } });
    expect(sender.calls).toHaveLength(0);
  });

  it("lỗi TEMPLATE_NOT_CONFIGURED nếu campaign chưa cấu hình template cho kênh đang gửi", async () => {
    repo.addVoucher(makeVoucher({ znsTemplateId: null, expiresAt: now }));
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [{ code: "REF-0001", phone: "0911111111", channel: "zns" }],
      now,
    );
    expect(results[0]).toMatchObject({ ok: false, error: { code: "TEMPLATE_NOT_CONFIGURED" } });
    expect(sender.calls).toHaveLength(0);
  });

  it("dispatch thành công: gửi đúng template theo campaign + channel, tiến đủ IMPORTED→ALLOCATED→DELIVERED→ACTIVE, set sent_at/expires_at", async () => {
    repo.addVoucher(makeVoucher({ customerName: "Nguyễn Văn A", denomination: 100_000 }));
    const customExpiry = new Date("2026-08-01T00:00:00Z");
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [
        {
          code: "REF-0001",
          phone: "0911111111",
          channel: "zns",
          expiresAt: customExpiry,
          templateData: { ma_don_hang: "DH001" },
        },
      ],
      now,
    );

    expect(results[0]).toMatchObject({ ok: true, status: "ACTIVE", expiresAt: customExpiry });
    expect(sender.calls).toHaveLength(1);
    expect(sender.calls[0]).toMatchObject({
      phone: "0911111111",
      channel: "zns",
      templateId: "tpl-zns-default",
      params: {
        code: "REF-0001",
        denomination: "100000",
        customer_name: "Nguyễn Văn A",
        ma_don_hang: "DH001",
      },
    });
    expect(repo.events.map((e) => [e.fromStatus, e.toStatus])).toEqual([
      ["IMPORTED", "ALLOCATED"],
      ["ALLOCATED", "DELIVERED"],
      ["DELIVERED", "ACTIVE"],
    ]);
    expect(repo.dispatchedUpdates[0]).toMatchObject({ sentAt: now, expiresAt: customExpiry });
  });

  it("dispatch từ vị trí giữa chừng (ALLOCATED) chỉ ghi các bước còn lại", async () => {
    repo.addVoucher(makeVoucher({ status: "ALLOCATED", expiresAt: new Date("2026-08-01T00:00:00Z") }));
    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [{ code: "REF-0001", phone: "0911111111", channel: "sms" }],
      now,
    );
    expect(results[0].ok).toBe(true);
    expect(repo.events.map((e) => [e.fromStatus, e.toStatus])).toEqual([
      ["ALLOCATED", "DELIVERED"],
      ["DELIVERED", "ACTIVE"],
    ]);
  });

  it("xử lý độc lập nhiều recipient trong 1 lần gọi — 1 lỗi không chặn các mã khác", async () => {
    repo.addVoucher(makeVoucher({ id: "voucher-1", code: "REF-0001", expiresAt: now }));
    repo.addVoucher(makeVoucher({ id: "voucher-2", code: "REF-0002", status: "ACTIVE" }));
    repo.addVoucher(makeVoucher({ id: "voucher-3", code: "REF-0003", expiresAt: now }));

    const results = await dispatchVouchers(
      repo,
      sender,
      normalizePhoneFn,
      [
        { code: "REF-0001", phone: "0911111111", channel: "zns" },
        { code: "REF-0002", phone: "0922222222", channel: "zns" },
        { code: "REF-0003", phone: "0933333333", channel: "sms" },
      ],
      now,
    );

    expect(results.map((r) => r.ok)).toEqual([true, false, true]);
    expect(sender.calls).toHaveLength(2); // không gửi cho mã đã ACTIVE
  });
});
