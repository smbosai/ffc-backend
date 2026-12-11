import { clientMeta } from "../session";

export const trustFrom = (req: Request) => ({ userAgent: clientMeta(req).userAgent, secure: new URL(req.url).protocol === "https:" || process.env.NODE_ENV === "production" });
export function withCookie(res: Response, cookie?: string): Response {
  if (cookie) res.headers.append("set-cookie", cookie);
  return res;
}
