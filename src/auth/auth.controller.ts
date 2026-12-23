import {
  Controller,
  ForbiddenException,
  Get,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { Response } from "express";
import { randomUUID } from "node:crypto";
import {
  clearCookie,
  origins,
  readCookie,
  setCookie,
  type AuthRequest,
} from "./session";
import { recordAnalytics } from "./analytics";
import { identity, oauthToken } from "./discogs-oauth";

function trustedOrigin(req: AuthRequest) {
  const origin = req.headers.origin;
  if (!origin || !origins().includes(origin)) throw new ForbiddenException();
  return origin;
}

@Controller("auth")
export class AuthController {
  @Post("discogs")
  async login(@Req() req: AuthRequest, @Res() res: Response) {
    const origin = trustedOrigin(req);
    try {
      const token = await oauthToken(req.catalogSignal, {
        callback: origin + "/api/v1/auth/discogs/callback",
      });
      await setCookie(res, "pending", { token, origin });
      const url = new URL("https://www.discogs.com/oauth/authorize");
      url.searchParams.set("oauth_token", token.key);
      return res.redirect(303, url.href);
    } catch {
      clearCookie(res, "pending");
      recordAnalytics({ event: "login_failed" });
      return res.redirect(303, origin + "/?auth=failed");
    }
  }

  @Get("discogs/callback")
  async callback(@Req() req: AuthRequest, @Res() res: Response) {
    const flow = await readCookie(req, "pending");
    clearCookie(res, "pending");
    if (!flow || !origins().includes(flow.data.origin)) {
      return res.redirect(303, "/?auth=expired");
    }
    const { origin, token: pending } = flow.data;
    const params = new URL(req.originalUrl, "https://localhost").searchParams;
    if (params.has("denied") || params.has("error")) {
      recordAnalytics({ event: "login_denied" });
      return res.redirect(303, origin + "/?auth=denied");
    }
    const verifier = params.get("oauth_verifier");
    if (
      !verifier ||
      params.getAll("oauth_verifier").length !== 1 ||
      params.getAll("oauth_token").length !== 1 ||
      params.get("oauth_token") !== pending.key
    )
      return res.redirect(303, origin + "/?auth=expired");
    try {
      const signal = AbortSignal.any([
        req.catalogSignal,
        AbortSignal.timeout(22000),
      ]);
      const token = await oauthToken(signal, { pending, verifier });
      const user = await identity(signal, token);
      await setCookie(res, "session", { ...user, token, scope: randomUUID() });
      recordAnalytics({
        event: "login_success",
        id: user.id,
        headers: req.headers,
      });
      return res.redirect(303, origin + "/?auth=connected");
    } catch {
      recordAnalytics({ event: "login_failed" });
      return res.redirect(303, origin + "/?auth=failed");
    }
  }

  @Get("me")
  async me(@Req() req: AuthRequest) {
    const session = await readCookie(req, "session");
    if (!session) throw new UnauthorizedException();
    const { username, id, scope } = session.data;
    recordAnalytics({ event: "session_active", id });
    return { username, id, scope, expiresAt: session.expiresAt };
  }

  @Post("logout")
  async logout(@Req() req: AuthRequest, @Res() res: Response) {
    trustedOrigin(req);
    const session = await readCookie(req, "session");
    if (session && session.data.scope !== req.headers["x-vinyl-session"])
      throw new UnauthorizedException();
    clearCookie(res, "session");
    clearCookie(res, "pending");
    return res.status(204).end();
  }
}
