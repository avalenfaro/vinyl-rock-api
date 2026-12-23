import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { parse, serialize } from "cookie";
import { EncryptJWT, jwtDecrypt } from "jose";
import type { Request, Response } from "express";

export type Credentials = { key: string; secret: string };
export type Session = {
  token: Credentials;
  username: string;
  id: number;
  scope: string;
};
export type AuthRequest = Request & {
  account: Session;
  catalogSignal: AbortSignal;
};
type Flow = { token: Credentials; origin: string };
type Contents = { pending: Flow; session: Session };
type Kind = keyof Contents;

export function origins() {
  const local = "http://localhost:3000,http://127.0.0.1:3000";
  const list = process.env.FRONTEND_ORIGINS ?? (production() ? "" : local);
  return list
    .split(",")
    .map((s) => s.trim())
    .filter((s) => {
      try {
        const url = new URL(s);
        return (
          url.origin === s &&
          (url.protocol === "https:" ||
            (!production() &&
              url.protocol === "http:" &&
              ["localhost", "127.0.0.1"].includes(url.hostname)))
        );
      } catch {
        return false;
      }
    });
}

function production() {
  return (
    process.env.NODE_ENV === "production" ||
    !!process.env.AWS_LAMBDA_FUNCTION_NAME
  );
}

function key() {
  const secret = process.env.SESSION_SECRET?.trim() ?? "";
  const bytes = Buffer.from(secret, "base64url");
  if (bytes.length !== 32 || bytes.toString("base64url") !== secret)
    throw new ServiceUnavailableException("Configuración de sesión incompleta");
  return bytes;
}

const ttl = { pending: 10 * 60, session: 30 * 24 * 60 * 60 };
const issuer = "vinyl-rock-api";
function name(kind: Kind) {
  return (production() ? "__Host-" : "") + "vr_" + kind;
}

export function clearCookie(res: Response, kind: Kind) {
  res.append(
    "Set-Cookie",
    serialize(name(kind), "", {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: production(),
      maxAge: 0,
    }),
  );
}

export async function setCookie<K extends Kind>(
  res: Response,
  kind: K,
  contents: Contents[K],
) {
  const value = await new EncryptJWT({ data: contents })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setIssuer(issuer)
    .setAudience(kind)
    .setExpirationTime(Math.floor(Date.now() / 1000) + ttl[kind])
    .encrypt(key());
  res.append(
    "Set-Cookie",
    serialize(name(kind), value, {
      httpOnly: true,
      sameSite: "lax",
      secure: production(),
      path: "/",
      maxAge: ttl[kind],
    }),
  );
}

export async function readCookie<K extends Kind>(req: Request, kind: K) {
  const value = parse(req.headers.cookie ?? "")[name(kind)];
  if (!value || value.length > 4096) return;
  const secret = key();
  try {
    const { payload } = await jwtDecrypt(value, secret, {
      issuer,
      audience: kind,
      requiredClaims: ["exp", "iat"],
      maxTokenAge: ttl[kind],
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    return {
      data: payload.data as Contents[K],
      expiresAt: payload.exp! * 1000,
    };
  } catch {
    return;
  }
}

@Injectable()
export class SessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const session = await readCookie(req, "session");
    // The scope is a public tab/account binding, never a replacement for the cookie.
    if (!session || req.headers["x-vinyl-session"] !== session.data.scope)
      throw new UnauthorizedException();
    req.account = session.data;
    return true;
  }
}
