"use client";

import { Fragment } from "react";
import { z } from "zod";
import { API_DOC_REGISTRY, AUTH_TYPE_LABEL, COMMON_AUTH_NOTE, type ApiDocEntry } from "@/lib/api-doc-registry";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonSchemaProp = any;

function describeType(prop: JsonSchemaProp): string {
  if (!prop) return "any";
  if (prop.enum) return `enum: ${prop.enum.join(" | ")}`;
  if (prop.type === "array") {
    const itemType = prop.items?.type === "object" ? "object (xem bảng bên dưới)" : describeType(prop.items ?? {});
    return `mảng<${itemType}>`;
  }
  if (prop.format === "date-time") return "chuỗi (ISO datetime)";
  if (prop.type === "integer") return "số nguyên";
  if (prop.type === "number") return "số";
  if (prop.type === "string") return "chuỗi";
  if (prop.type === "boolean") return "boolean";
  if (prop.type === "object") return "object";
  return prop.type ?? "any";
}

function describeConstraints(prop: JsonSchemaProp): string {
  if (!prop) return "";
  const parts: string[] = [];
  if (prop.minLength !== undefined) parts.push(`độ dài tối thiểu ${prop.minLength}`);
  if (prop.exclusiveMinimum !== undefined) parts.push(`> ${prop.exclusiveMinimum}`);
  if (prop.minimum !== undefined) parts.push(`>= ${prop.minimum}`);
  if (typeof prop.maximum === "number" && prop.maximum < 1e15) parts.push(`<= ${prop.maximum}`);
  if (prop.minItems !== undefined) parts.push(`ít nhất ${prop.minItems} phần tử`);
  return parts.join(", ");
}

function SchemaTable({ schema }: { schema: JsonSchemaProp }) {
  const props: Record<string, JsonSchemaProp> = schema?.properties ?? {};
  const required: string[] = schema?.required ?? [];
  const entries = Object.entries(props);
  if (entries.length === 0) return null;

  return (
    <table style={{ marginBottom: 8 }}>
      <thead>
        <tr>
          <th>Field</th>
          <th>Kiểu</th>
          <th>Bắt buộc</th>
          <th>Ràng buộc</th>
        </tr>
      </thead>
      <tbody>
        {entries.map(([name, prop]) => (
          <Fragment key={name}>
            <tr>
              <td className="mono">{name}</td>
              <td>{describeType(prop)}</td>
              <td>{required.includes(name) ? "Có" : "Không"}</td>
              <td className="muted">{describeConstraints(prop)}</td>
            </tr>
            {prop.type === "array" && prop.items?.type === "object" && (
              <tr>
                <td></td>
                <td colSpan={3} style={{ paddingLeft: 4 }}>
                  <SchemaTable schema={prop.items} />
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

function EndpointCard({ entry }: { entry: ApiDocEntry }) {
  const jsonSchema = z.toJSONSchema(entry.bodySchema);
  return (
    <div className="card" id={entry.path.replace(/\W+/g, "-")}>
      <div className="card-header">
        <h2 style={{ margin: 0 }}>
          <span className="badge badge-active">{entry.method}</span> <span className="mono">{entry.path}</span>
        </h2>
        <span className="badge">{AUTH_TYPE_LABEL[entry.authType]}</span>
      </div>
      <p>{entry.description}</p>
      {entry.notes && entry.notes.length > 0 && (
        <ul style={{ marginTop: 0 }}>
          {entry.notes.map((n, i) => (
            <li key={i} className="hint">
              {n}
            </li>
          ))}
        </ul>
      )}
      <div className="field-row" style={{ marginBottom: 12 }}>
        <div>
          <div className="muted" style={{ fontSize: 12 }}>
            Auth
          </div>
          <div>{AUTH_TYPE_LABEL[entry.authType]}</div>
        </div>
        <div>
          <div className="muted" style={{ fontSize: 12 }}>
            HMAC scope
          </div>
          <div className="mono">{entry.scope}</div>
        </div>
      </div>

      <h3 style={{ fontSize: 14 }}>Request body</h3>
      <SchemaTable schema={jsonSchema} />

      {entry.errorCodes.length > 0 && (
        <>
          <h3 style={{ fontSize: 14 }}>Mã lỗi nghiệp vụ</h3>
          <table>
            <thead>
              <tr>
                <th>error.code</th>
                <th>HTTP status</th>
                <th>Ý nghĩa</th>
              </tr>
            </thead>
            <tbody>
              {entry.errorCodes.map((e) => (
                <tr key={e.code}>
                  <td className="mono">{e.code}</td>
                  <td>{e.status}</td>
                  <td className="muted">{e.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

export default function ApiDocsPage() {
  const groups = [...new Set(API_DOC_REGISTRY.map((e) => e.group))];

  return (
    <div className="page">
      <h1>Tài liệu API tích hợp</h1>
      <p className="subtitle">
        Dành cho hệ thống bên thứ 3 (ERP, POS, game platform) gọi vào Core. Bảng field/kiểu/bắt buộc bên dưới{" "}
        <strong>tự sinh trực tiếp từ schema xác thực (zod) của chính route</strong> — luôn khớp với những gì server
        thực sự chấp nhận, không phải tài liệu viết tay dễ lệch theo thời gian.
      </p>

      <div className="card">
        <h2>Quy ước chung</h2>
        <ul>
          <li>
            Mọi response đều theo khuôn <span className="mono">{"{ success, data, error: { code, message } }"}</span>.
          </li>
          <li>
            Auth <strong>HMAC</strong>: {COMMON_AUTH_NOTE} Header <span className="mono">x-api-key</span> lấy từ tích
            hợp được cấp ở trang{" "}
            <a href="/portal/system/api-clients">Tích hợp API</a> — mỗi tích hợp có danh sách <span className="mono">scopes</span>{" "}
            riêng, gọi endpoint cần đúng scope đã liệt kê bên dưới mới được chấp nhận (thiếu scope → lỗi{" "}
            <span className="mono">FORBIDDEN</span>).
          </li>
          <li>
            Body sai định dạng theo bảng field bên dưới (thiếu field bắt buộc, sai kiểu, vi phạm ràng buộc) → luôn trả{" "}
            <span className="mono">VALIDATION_ERROR</span> (HTTP 422) — mã lỗi này áp dụng chung cho MỌI endpoint,
            không liệt kê lặp lại ở từng endpoint bên dưới.
          </li>
          <li>
            SĐT chỉ lưu dạng hash (NĐ13/2023/NĐ-CP) — mọi field liên quan khách hàng ở request đều nhận SĐT dạng số
            thô (server tự hash trước khi lưu), Core không bao giờ trả SĐT gốc trong response.
          </li>
        </ul>
      </div>

      {groups.map((group) => (
        <div key={group}>
          <h2 style={{ marginTop: 24 }}>{group}</h2>
          <div className="stack">
            {API_DOC_REGISTRY.filter((e) => e.group === group).map((entry) => (
              <EndpointCard key={entry.path} entry={entry} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
