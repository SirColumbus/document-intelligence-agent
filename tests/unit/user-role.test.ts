import { AppError } from "@/lib/api-error";
import { isAppAdmin, requireAppAdmin } from "@/lib/auth/user-role";

describe("user role helpers", () => {
  it("treats app_metadata.role as the only admin grant", () => {
    expect(isAppAdmin({ app_metadata: { role: "admin" } })).toBe(true);

    expect(isAppAdmin({ app_metadata: undefined })).toBe(false);
    expect(isAppAdmin({ app_metadata: { role: "member" } })).toBe(false);
    expect(isAppAdmin({ app_metadata: { role: "Admin" } })).toBe(false);
    expect(isAppAdmin({ app_metadata: { admin: true } })).toBe(false);
    expect(isAppAdmin({ app_metadata: { roles: ["admin"] } })).toBe(false);
    expect(isAppAdmin({ app_metadata: { userType: "admin" } })).toBe(false);
    expect(isAppAdmin({ app_metadata: { user_type: "admin" } })).toBe(false);
  });

  it("denies non-admin users explicitly", () => {
    expect(() => requireAppAdmin({ app_metadata: { role: "member" } })).toThrow(AppError);
    expect(() => requireAppAdmin({ app_metadata: { role: "admin" } })).not.toThrow();
  });
});
