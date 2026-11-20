// Interface gửi ZNS/SMS (mục 5.2 SPEC). MockNotificationSender dùng khi
// chưa cấu hình provider thật (test/dev), ZaloZnsSender gọi provider ZNS
// thật (quyết định 2026-07-14, theo mô tả API do user cung cấp). SMS
// KHÔNG có provider thật (chưa được cung cấp thông tin) — vẫn dùng mock.
export interface SendInput {
  phone: string;
  channel: "zns" | "sms";
  templateId: string;
  params: Record<string, string>;
}

export interface SendResult {
  success: boolean;
  providerMessageId: string;
  error?: string;
}

export interface NotificationSender {
  send(input: SendInput): Promise<SendResult>;
}

export class MockNotificationSender implements NotificationSender {
  async send(): Promise<SendResult> {
    return { success: true, providerMessageId: `mock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  }
}

// Provider ZNS thật — theo mô tả API do user cung cấp (2026-07-14):
//   POST https://zalo-zns-campaign.vercel.app/api/sendzns
//   Authorization: Bearer <key>
//   Body: { phone, template_id, template_data }
// LƯU Ý: mô tả API không nói rõ response THÀNH CÔNG trả về field gì — coi
// mọi HTTP 2xx là thành công, thử lấy id từ vài field phổ biến
// (id/message_id/messageId), fallback về id tự sinh nếu provider không trả
// gì phù hợp. CẦN xác nhận lại response shape thật khi có tài khoản test —
// tìm chỗ này (đánh dấu "response shape giả định") nếu provider trả khác.
export class ZaloZnsSender implements NotificationSender {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = "https://zalo-zns-campaign.vercel.app/api/sendzns",
  ) {}

  async send(input: SendInput): Promise<SendResult> {
    let res: Response;
    try {
      res = await fetch(this.baseUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          phone: input.phone,
          template_id: input.templateId,
          template_data: input.params,
        }),
      });
    } catch (err) {
      return {
        success: false,
        providerMessageId: "",
        error: `Không gọi được Zalo ZNS: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const json: unknown = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        success: false,
        providerMessageId: "",
        error: `Zalo ZNS trả về HTTP ${res.status}: ${json ? JSON.stringify(json) : ""}`,
      };
    }

    // response shape giả định — xem ghi chú ở đầu file.
    const record = (json ?? {}) as Record<string, unknown>;
    const providerMessageId = record.message_id ?? record.messageId ?? record.id ?? `zns-${Date.now()}`;
    return { success: true, providerMessageId: String(providerMessageId) };
  }
}

// Định tuyến theo channel: ZNS dùng provider thật (nếu có API key), SMS
// dùng provider được truyền vào (mặc định mock — chưa có SMS provider thật).
export class CompositeNotificationSender implements NotificationSender {
  constructor(
    private readonly znsSender: NotificationSender,
    private readonly smsSender: NotificationSender = new MockNotificationSender(),
  ) {}

  async send(input: SendInput): Promise<SendResult> {
    const sender = input.channel === "zns" ? this.znsSender : this.smsSender;
    return sender.send(input);
  }
}

// Lazy factory (giống getPhoneHashPepper/getDb): không đòi hỏi
// ZALO_ZNS_API_KEY khi build/test, chỉ cần lúc thực sự dispatch. Thiếu key
// → rơi về mock (an toàn cho dev/staging chưa cấu hình).
export function createNotificationSender(): NotificationSender {
  const apiKey = process.env.ZALO_ZNS_API_KEY;
  const znsSender: NotificationSender = apiKey ? new ZaloZnsSender(apiKey) : new MockNotificationSender();
  return new CompositeNotificationSender(znsSender);
}
