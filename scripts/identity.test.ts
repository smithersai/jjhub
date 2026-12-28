import { expect, test } from "bun:test";
import { UserService } from "../packages/sdk/src/services/user";
import { deliverNextVerification, isValidDeliveryAddress, verificationHash } from "../packages/sdk/src/lib/email-verification";

type Database = ConstructorParameters<typeof UserService>[0];

test("a delegated token can narrow scopes and cannot acquire new permissions", async () => {
  let inserts = 0;
  const db = {
    unsafe(query: string, args: unknown[]) {
      expect(query).toContain("CreateAccessToken");
      inserts++;
      return { values: async () => [["7", ...args]] };
    },
  } as unknown as Database;
  const user = new UserService(db);
  const parent = "user,read:repository";
  for (const [scope, status] of [
    ["repo", 403], ["write:organization", 403], ["all", 403], ["invalid", 422],
  ] as const) {
    const denied = await user.createToken(1, { name: "child", scopes: [scope] }, parent);
    expect(denied.isErr() && denied.error.status).toBe(status);
  }
  expect(inserts).toBe(0);
  const allowed = await user.createToken(1, { name: "child", scopes: ["read:user", "read:repository"] }, parent);
  expect(allowed.isOk() && allowed.value.scopes).toEqual(["read:repository", "read:user"]);
  expect(inserts).toBe(1);
});

test("the delivery address must name a single mailbox", () => {
  expect(isValidDeliveryAddress("test+alias@example.com")).toBe(true);
  for (const value of ["", "@", "a@b,c@d.io", "a@b.io\r\nBcc: b@c.io", "a b@c.io"]) {
    expect(isValidDeliveryAddress(value)).toBe(false);
  }
});

test("verification delivery hands off one code and persists only the hash", async () => {
  const writes: unknown[][] = [];
  const tx = async (sql: TemplateStringsArray, ...args: unknown[]) => {
    if (sql[0]?.includes("SELECT")) {
      return [{ id: "7", user_id: "1", email: "alice@example.com", is_activated: false }];
    }
    writes.push(args);
    return [];
  };
  const db = { begin: (run: (tx: unknown) => Promise<boolean>) => run(tx) } as unknown as Database;
  let delivered = "";
  expect(await deliverNextVerification(db, async (recipient, code) => {
    expect(recipient).toBe("alice@example.com");
    delivered = code;
  })).toBe(true);
  expect(delivered).toHaveLength(64);
  expect(writes.flat()).toContain(verificationHash(delivered));
  expect(writes.flat()).not.toContain(delivered);

  await expect(deliverNextVerification(db, async () => {
    throw new Error("delivery failed");
  })).rejects.toThrow("delivery failed");
});
