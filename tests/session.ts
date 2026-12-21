import { randomBytes } from "node:crypto";
import type { Response } from "express";
import { setCookie, type Session } from "../src/auth/session";

export const account: Session = {
  id: 101,
  username: "usuario.1",
  scope: "session-one",
  token: { key: "access-test", secret: "access-secret" },
};
export async function sessionHeader() {
  process.env.SESSION_SECRET = randomBytes(32).toString("base64url");
  let cookie = "";
  await setCookie(
    {
      append(_name: string, value: string) {
        cookie = value.split(";")[0];
      },
    } as Response,
    "session",
    account,
  );
  return cookie;
}
