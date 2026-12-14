import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const logo = `data:image/png;base64,${await readFile(join(process.cwd(), "assets/ginnara-logo-og.png"), "base64")}`;

// The picture shown when a Ginnara link is shared on WhatsApp, Facebook, LinkedIn and others
export const alt = "Ginnara Cleaning Service London — book trusted home cleaners online";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "72px 80px", background: "#1f3f78", color: "#ffffff", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex" }}>
          <div style={{ display: "flex", padding: "14px 24px", borderRadius: 28, background: "#ffffff" }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- rendered into the share image, not the page */}
            <img src={logo} height={120} width={274} alt="" />
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ fontSize: 76, fontWeight: 800, lineHeight: 1.05 }}>Leave the dirty work to us</div>
          <div style={{ fontSize: 36, color: "#dbe4f5" }}>Trusted home &amp; office cleaners across London. Book online in minutes.</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontSize: 30, color: "#dbe4f5" }}>www.ginnaraservices.co.uk</div>
          <div style={{ display: "flex", padding: "16px 34px", borderRadius: 999, background: "#f2602b", fontSize: 32, fontWeight: 700 }}>Book a clean</div>
        </div>
      </div>
    ),
    size,
  );
}
