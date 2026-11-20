import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db";
import { vouchers, voucherEvents } from "@/db/schema";
import { eq, or } from "drizzle-orm";
import { normalizePhone } from "@/lib/phone-format";

export async function POST(req: NextRequest) {
  try {
    const body: any = await req.json();
    const phone = body.phone || "";
    if (!phone) {
      return NextResponse.json({ success: false, error: "Thiếu SĐT" }, { status: 400 });
    }

    const normalized = normalizePhone(phone);
    const db = getDb();

    const userVouchers = await db
      .select({ id: vouchers.id, code: vouchers.code })
      .from(vouchers)
      .where(or(eq(vouchers.customerPhone, normalized), eq(vouchers.customerPhone, phone)));

    for (const v of userVouchers) {
      await db.delete(voucherEvents).where(eq(voucherEvents.voucherId, v.id));
      await db.delete(vouchers).where(eq(vouchers.id, v.id));
    }

    return NextResponse.json({ success: true, deleted: userVouchers });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
