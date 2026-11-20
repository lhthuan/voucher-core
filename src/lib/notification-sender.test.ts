import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  CompositeNotificationSender,
  MockNotificationSender,
  ZaloZnsSender,
  createNotificationSender,
  type SendInput,
} from "./notification-sender";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const baseInput: SendInput = {
  phone: "0901234567",
  channel: "zns",
  templateId: "template-123",
  params: { customer_name: "Nguyễn Văn A", ma_don_hang: "DH001" },
};

describe("MockNotificationSender", () => {
  it("luôn trả success=true với providerMessageId khác nhau mỗi lần gọi", async () => {
    const sender = new MockNotificationSender();
    const a = await sender.send();
    const b = await sender.send();
    expect(a.success).toBe(true);
    expect(a.providerMessageId).not.toBe(b.providerMessageId);
  });
});

describe("ZaloZnsSender", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gọi đúng URL, header Bearer, và map phone/template_id/template_data đúng theo mô tả API", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { message_id: "msg-1" }));
    const sender = new ZaloZnsSender("secret-key");

    await sender.send(baseInput);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://zalo-zns-campaign.vercel.app/api/sendzns");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer secret-key");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({
      phone: "0901234567",
      template_id: "template-123",
      template_data: { customer_name: "Nguyễn Văn A", ma_don_hang: "DH001" },
    });
  });

  it("HTTP 200 với message_id → success=true, lấy đúng providerMessageId", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { message_id: "msg-abc" }));
    const sender = new ZaloZnsSender("secret-key");
    const result = await sender.send(baseInput);
    expect(result).toEqual({ success: true, providerMessageId: "msg-abc" });
  });

  it("response không có field id nào quen thuộc → fallback providerMessageId tự sinh", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { status: "ok" }));
    const sender = new ZaloZnsSender("secret-key");
    const result = await sender.send(baseInput);
    expect(result.success).toBe(true);
    expect(result.providerMessageId).toMatch(/^zns-/);
  });

  it("HTTP lỗi (4xx/5xx) → success=false kèm thông tin lỗi", async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { message: "invalid api key" }));
    const sender = new ZaloZnsSender("wrong-key");
    const result = await sender.send(baseInput);
    expect(result.success).toBe(false);
    expect(result.error).toContain("401");
  });

  it("lỗi mạng (fetch throw) → success=false, không ném lỗi ra ngoài", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const sender = new ZaloZnsSender("secret-key");
    const result = await sender.send(baseInput);
    expect(result.success).toBe(false);
    expect(result.error).toContain("network down");
  });
});

describe("CompositeNotificationSender", () => {
  it("định tuyến channel zns tới znsSender, sms tới smsSender", async () => {
    const znsSender = { send: vi.fn().mockResolvedValue({ success: true, providerMessageId: "from-zns" }) };
    const smsSender = { send: vi.fn().mockResolvedValue({ success: true, providerMessageId: "from-sms" }) };
    const composite = new CompositeNotificationSender(znsSender, smsSender);

    const znsResult = await composite.send({ ...baseInput, channel: "zns" });
    const smsResult = await composite.send({ ...baseInput, channel: "sms" });

    expect(znsResult.providerMessageId).toBe("from-zns");
    expect(smsResult.providerMessageId).toBe("from-sms");
    expect(znsSender.send).toHaveBeenCalledTimes(1);
    expect(smsSender.send).toHaveBeenCalledTimes(1);
  });

  it("mặc định dùng MockNotificationSender cho SMS nếu không truyền smsSender", async () => {
    const znsSender = { send: vi.fn().mockResolvedValue({ success: true, providerMessageId: "from-zns" }) };
    const composite = new CompositeNotificationSender(znsSender);
    const result = await composite.send({ ...baseInput, channel: "sms" });
    expect(result.success).toBe(true);
    expect(result.providerMessageId).toMatch(/^mock-/);
  });
});

describe("createNotificationSender", () => {
  const originalEnv = process.env.ZALO_ZNS_API_KEY;
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalEnv === undefined) delete process.env.ZALO_ZNS_API_KEY;
    else process.env.ZALO_ZNS_API_KEY = originalEnv;
  });

  it("không có ZALO_ZNS_API_KEY → dùng mock cho cả zns, KHÔNG gọi fetch thật", async () => {
    delete process.env.ZALO_ZNS_API_KEY;
    const sender = createNotificationSender();
    const result = await sender.send(baseInput);
    expect(result.success).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("có ZALO_ZNS_API_KEY → dùng ZaloZnsSender thật cho channel zns, có gọi fetch", async () => {
    process.env.ZALO_ZNS_API_KEY = "real-key";
    fetchMock.mockResolvedValue(jsonResponse(200, { message_id: "msg-1" }));
    const sender = createNotificationSender();
    await sender.send(baseInput);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
