import { afterEach, describe, expect, it, vi } from "vitest";
import { redactEmails, resendAccepted } from "@/lib/resend";

afterEach(() => vi.restoreAllMocks());

describe("resend: respuestas", () => {
  it("acepta un 200 sin loguear nada", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await resendAccepted(new Response("{}", { status: 200 }), "alertas")).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("si Resend rechaza, loguea estado y motivo sin direcciones de email", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const body = { statusCode: 403, name: "validation_error", message: "The marucoach.com domain is not verified. Sent to ana@example.com" };
    expect(await resendAccepted(new Response(JSON.stringify(body), { status: 403 }), "radar")).toBe(false);
    const line = String(warn.mock.calls[0][0]);
    expect(line).toContain("[resend] radar: 403 validation_error: The marucoach.com domain is not verified.");
    expect(line).not.toContain("ana@example.com");
    expect(line).toContain("[email]");
  });

  it("sin respuesta (timeout o red) devuelve false", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await resendAccepted(null, "alertas")).toBe(false);
    expect(String(warn.mock.calls[0][0])).toContain("sin respuesta");
  });

  it("tapa emails con nombre y sin nombre", () => {
    expect(redactEmails("Maru <alertas@marucoach.com> a beto.perez+x@gmail.com")).toBe("Maru <[email]> a [email]");
  });
});
